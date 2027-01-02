package game

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// When the map of an old world gets a new part, its border is still closed. The cities behind it
// are only grey points, and the world goes on as if they did not exist. As soon as the route
// planner has the new map, the news tells about it. Then the old cities near the border send for
// building material, and it opens when enough has arrived, or by itself some days later.
//
// The help is an event like a drought, see drought.go: the tonnes are the sum of the loads that
// have arrived. The table border says which borders are closed, and closedRegions asks it.

const (
	opening   = "border"      // the kind of the event
	borderDue = "border_step" // the first loads come, or it opens
)

// borderRules are what the game has to know about a border besides the map, see growths.
type borderRules struct {
	name  string       // as a player reads it
	towns []string     // old cities near it, which send for what it needs. The first ones are in the news.
	quay  [][2]float64 // instead of a border, where the first ferry waits for its ramp, as [lon, lat]
}

var bordersOf = map[string]borderRules{
	"eastern-poland": {"middle and eastern Poland", []string{"wroclaw", "katowice", "poprad", "opole", "szczecin", "zielonagora", "zilina", "kosice"}, nil},
	"finland":        {"Finland", []string{"luebeck", "hamburg", "kiel", "rostock", "stralsund", "szczecin", "bremen", "hanover"}, [][2]float64{{10.846, 53.934}, {10.862, 53.946}}}, // Travemünde
}

// wordsOf returns what one reads while a part of the map opens: a barrier goes up, or the ramp of a
// ferry goes down.
func wordsOf(region string) *story.Opening {
	if slices.ContainsFunc(growths, func(gr growth) bool { return gr.id == region && gr.land != "" }) {
		return &story.Sea
	}
	return &story.Border
}

const townsInTheNews = 3

// BorderTowns returns the cities near the border of a part of the map.
func BorderTowns(region string) []string { return slices.Clone(bordersOf[region].towns) }

var (
	ErrNoBorder    = errors.New("there is no such border in this world")
	ErrBorderOpen  = errors.New("this border is open already")
	ErrBorderNoMap = errors.New("the route planner does not have this part of the map yet, so nothing can begin")
	ErrBorderRuns  = errors.New("the cities are sending for material already")
)

// behind is what nobody can reach yet, with the part of the map to which it belongs.
type behind struct {
	parts  map[string]bool
	cities map[string]string
	places map[string]bool
}

// readBorders returns the parts of the map whose border is closed.
func (g *Game) readBorders(ctx context.Context) ([]string, error) {
	rows, err := g.db.Query(ctx, `SELECT region FROM border WHERE opened_at IS NULL ORDER BY region`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// setBehind keeps the closed parts at hand. If one of them has just opened, also because of another
// server, the numbers that have waited for it count from now on.
func (g *Game) setBehind(ctx context.Context, closed []string) error {
	b := &behind{map[string]bool{}, map[string]string{}, map[string]bool{}}
	for _, gr := range growths {
		if !slices.Contains(closed, gr.id) {
			continue
		}
		b.parts[gr.id] = true
		for _, city := range gr.cities {
			b.cities[city] = gr.id
			if t := g.atlas[city]; t != nil {
				for _, p := range t.places {
					b.places[p.ID] = true
				}
			}
		}
	}
	if old := g.behind.Swap(b); old != nil && len(old.parts) > len(b.parts) {
		return g.loadPrices(ctx)
	}
	return nil
}

// isBehind reports whether a city is behind a border that is still closed. This is certain from the
// start of the server on, also without a route planner.
func (g *Game) isBehind(city string) bool {
	b := g.behind.Load()
	return b != nil && b.cities[city] != ""
}

func (g *Game) citiesBehind() []string {
	list := []string{}
	if b := g.behind.Load(); b != nil {
		for city := range b.cities {
			list = append(list, city)
		}
	}
	slices.Sort(list)
	return list
}

// IsStopBehind is the same for a stop on the road.
func (g *Game) IsStopBehind(id string) bool {
	b := g.behind.Load()
	return b != nil && len(b.parts) > 0 && b.parts[stops.Later()[id]]
}

// ClosedParts returns the names of the parts of the map that nobody can reach yet.
func (g *Game) ClosedParts() (list []string) {
	if b := g.behind.Load(); b != nil {
		list = slices.Sorted(maps.Keys(b.parts))
	}
	return list
}

// othersOf returns the other cities of the same land that one can reach some day without waiting for a
// border, the nearest first.
func (g *Game) othersOf(city string) []string {
	t := g.atlas[city]
	return slices.DeleteFunc(slices.Clone(t.others), func(other string) bool { return g.atlas[other].land != t.land || g.isBehind(other) })
}

// isBeforePoland reports whether the numbers from before the rest of Poland came still count. They
// had to change because of it, and an old world gets the new ones when its border opens.
func (g *Game) isBeforePoland() bool {
	b := g.behind.Load()
	return b != nil && b.parts["eastern-poland"]
}

// lookAfterNow is lookAfter, or what that was before.
func (g *Game) lookAfterNow() time.Duration {
	if g.isBeforePoland() {
		return 60 * time.Minute
	}
	return lookAfter
}

func (g *Game) betweenBreakdowns() time.Duration {
	if g.isBeforePoland() {
		return sim.BetweenBreakdownsBefore
	}
	return sim.BetweenBreakdowns()
}

type borderStepPayload struct {
	Region string `json:"region"`
	Opens  bool   `json:"opens"` // otherwise the first loads come
	At     int64  `json:"at"`    // when it is due, so that an event counts only once
}

// beginBorders lets the news tell about closed borders as soon as the route planner has the map
// behind them. Before that, nothing happens.
func (g *Game) beginBorders(ctx context.Context) error {
	for _, gr := range growths {
		if _, isThere := g.waits.Load(gr.id); !isThere {
			continue
		}
		if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
			b, err := g.lockBorder(ctx, tx, gr.id)
			if err != nil || b.openedAt != nil || b.event != nil {
				return err
			}
			return g.beginBorder(ctx, tx, gr.id, sim.BorderWarning)
		}); err != nil && !errors.Is(err, ErrNoBorder) {
			return fmt.Errorf("border to %s: %w", gr.id, err)
		}
	}
	return nil
}

type borderRow struct {
	event    *worldEvent
	openedAt *time.Time
}

// lockBorder reads a border and keeps everybody else away from it.
func (g *Game) lockBorder(ctx context.Context, tx pgx.Tx, region string) (b borderRow, err error) {
	var id *int64
	if err := tx.QueryRow(ctx, `SELECT event_id, opened_at FROM border WHERE region = $1 FOR UPDATE`, region).Scan(&id, &b.openedAt); errors.Is(err, pgx.ErrNoRows) {
		return b, ErrNoBorder
	} else if err != nil || id == nil {
		return b, err
	}
	rows, err := tx.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE id = $1 FOR NO KEY UPDATE`, *id)
	if err != nil {
		return b, err
	}
	e, err := pgx.CollectExactlyOneRow(rows, scanEvent)
	b.event = &e
	return b, err
}

// beginBorder starts the event, some game days before the first loads come. The caller has locked
// the border.
func (g *Game) beginBorder(ctx context.Context, tx pgx.Tx, region string, warning int) error {
	now := g.now()
	starts := now
	if warning > 0 {
		starts = g.gameDays(now, warning)
	}
	ends := g.gameDays(starts, sim.BorderDays)
	var trucks int
	if err := tx.QueryRow(ctx, `SELECT count(DISTINCT t.truck_id) FROM trip t JOIN truck k ON k.id = t.truck_id
		WHERE k.type = 'truck' AND k.gone_at IS NULL AND t.state <> 'cancelled' AND t.departed_at > $1`, g.gameDays(now, -sim.DaysInSeason)).Scan(&trucks); err != nil {
		return err
	}
	var id int64 // it gets no number, because that would change those of the droughts
	if err := tx.QueryRow(ctx, `INSERT INTO world_event (kind, cities, warns_at, starts_at, ends_at, over_at, goal, is_end_known)
		VALUES ($1, $2, $3, $4, $5, $5, $6, true) RETURNING id`,
		opening, bordersOf[region].towns, now, starts, ends, sim.BorderGoal(trucks)).Scan(&id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE border SET event_id = $2 WHERE region = $1`, region, id); err != nil {
		return err
	}
	if warning > 0 {
		if err := g.tell(ctx, tx, story.PartsOfTheMap[region].Before, now, ends); err != nil {
			return err
		}
		if err := g.tell(ctx, tx, g.atBorder(wordsOf(region).Soon, region), now, starts); err != nil {
			return err
		}
	}
	if err := schedule(ctx, tx, starts, borderDue, borderStepPayload{region, false, starts.UnixMilli()}); err != nil {
		return err
	}
	return schedule(ctx, tx, ends, borderDue, borderStepPayload{region, true, ends.UnixMilli()})
}

func (g *Game) atBorder(text, region string) string {
	b := bordersOf[region]
	var towns []string
	for _, id := range b.towns[:min(len(b.towns), townsInTheNews)] {
		if t := g.atlas[id]; t != nil {
			towns = append(towns, t.name)
		}
	}
	return story.AtBorder(text, b.name, towns)
}

// tell puts a message into the news of everybody, if there is one. Of two at the same moment, the
// later one stands above the other.
func (g *Game) tell(ctx context.Context, tx pgx.Tx, text string, from, until time.Time) error {
	if text == "" {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO news (text, starts_at, ends_at) VALUES ($1, $2, $3)`, text, from, until)
	return err
}

// untell takes such messages away, because they are not true any more.
func untell(ctx context.Context, tx pgx.Tx, texts ...string) error {
	_, err := tx.Exec(ctx, `DELETE FROM news WHERE company_id IS NULL AND text = ANY ($1)`, texts)
	return err
}

// openedNewsLast is how many game days everybody can read that a border has opened.
const openedNewsLast = 12

// stepAtBorder does what is due at a border. It reports whether that has opened now.
func (g *Game) stepAtBorder(ctx context.Context, tx pgx.Tx, p borderStepPayload) (hasOpened bool, err error) {
	b, err := g.lockBorder(ctx, tx, p.Region)
	if errors.Is(err, ErrNoBorder) || err == nil && (b.openedAt != nil || b.event == nil) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	now, e := g.now(), b.event
	if !p.Opens {
		if e.starts.UnixMilli() != p.At || !now.Before(e.ends) {
			return false, nil
		}
		if err := untell(ctx, tx, g.atBorder(wordsOf(p.Region).Soon, p.Region)); err != nil { // an admin can begin earlier
			return false, err
		}
		if err := g.tell(ctx, tx, g.atBorder(wordsOf(p.Region).Begins, p.Region), now, e.ends); err != nil {
			return false, err
		}
		return false, g.loadsAtOnce(ctx, tx, now)
	}
	if e.ends.UnixMilli() != p.At {
		return false, nil // it has another end by now
	}
	if _, err := tx.Exec(ctx, `UPDATE border SET opened_at = $2 WHERE region = $1`, p.Region, now); err != nil {
		return false, err
	}
	help, err := helpIn(ctx, tx, e.id)
	if err != nil {
		return false, err
	}
	text := wordsOf(p.Region).Opened
	if len(help) == 0 {
		text = wordsOf(p.Region).OpenedAlone
	}
	if err := untell(ctx, tx, g.atBorder(wordsOf(p.Region).Soon, p.Region), g.atBorder(wordsOf(p.Region).Begins, p.Region), story.PartsOfTheMap[p.Region].Before); err != nil {
		return false, err
	}
	until := g.gameDays(now, openedNewsLast)
	if err := g.tell(ctx, tx, story.PartsOfTheMap[p.Region].OnTheDay, now, until); err != nil {
		return false, err
	}
	return true, g.tell(ctx, tx, g.atBorder(text, p.Region), now, until)
}

// afterOpening lets the new cities live: they get a market and weather, and the server learns
// their roads. If it stops before that, it does the same at its next start.
func (g *Game) afterOpening(ctx context.Context) error {
	if _, err := g.closedRegions(ctx); err != nil {
		return err
	}
	if err := errors.Join(g.openMarkets(ctx), g.startDays(ctx)); err != nil {
		return err
	}
	g.lookAtBorders()
	if g.HasLines() { // one over the sea can begin now
		if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.beginOffers(ctx, tx) }); err != nil {
			return err
		}
		g.tellLines(0)
	}
	return nil
}

// loadsAtOnce puts the first loads into all markets, so that nobody has to wait for their next hour.
func (g *Game) loadsAtOnce(ctx context.Context, tx pgx.Tx, now time.Time) error {
	var cities []string
	for city := range g.atlas {
		if !g.isBehind(city) {
			cities = append(cities, city)
		}
	}
	slices.Sort(cities)
	for _, city := range cities {
		if err := lockMarket(ctx, tx, city); err != nil {
			return err
		}
		if err := g.offerForBorder(ctx, tx, city, now); err != nil {
			return err
		}
	}
	return nil
}

// offerForBorder puts loads for a border on the market of a city, on top of all others. They have
// luck of their own, so the usual market does not notice them. The caller has locked the market.
func (g *Game) offerForBorder(ctx context.Context, tx pgx.Tx, city string, now time.Time) error {
	var event int64
	var towns []string
	err := tx.QueryRow(ctx, `SELECT id, cities FROM world_event e WHERE kind = $1 AND starts_at <= $2 AND ends_at > $2 ORDER BY id LIMIT 1`, opening, now).Scan(&event, &towns)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE event_id = $1 AND from_city = $2 AND company_id IS NULL AND expires_at > $3`, event, city, now).Scan(&open); err != nil {
		return err
	}
	if open >= sim.BorderLoads {
		return nil
	}
	l, err := g.lanesFrom(ctx, tx, city)
	if err != nil {
		return err
	}
	var roads []sim.Road
	var legs []leg
	for i, r := range l.roads {
		if slices.Contains(towns, r.City) && slices.ContainsFunc(sim.BorderGoods, func(c sim.Good) bool { return c.Carries(r.From, r.To) }) {
			roads, legs = append(roads, r), append(legs, l.legs[i])
		}
	}
	l.from, l.goods, l.cities = sim.BorderPay(l.from), sim.BorderGoods, nil
	for _, id := range towns {
		l.cities = append(l.cities, sim.City{ID: id, Character: sim.Ordinary})
	}
	l.roads, l.legs = roads, legs
	var offers []invention
	for range sim.RestockBorder(g.gates, open) {
		if o, ok := l.invent(g.gates, sim.NewOffer); ok {
			offers = append(offers, o)
		}
	}
	return g.publishFor(ctx, tx, &event, city, now, offers)
}

// openSoon lets a border open now, or at another time than planned. The caller has locked its
// event.
func (g *Game) openSoon(ctx context.Context, tx pgx.Tx, event int64, at time.Time) error {
	var region string
	if err := tx.QueryRow(ctx, `SELECT region FROM border WHERE event_id = $1`, event).Scan(&region); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE world_event SET starts_at = least(starts_at, $2), ends_at = $2, over_at = $2, warns_at = least(warns_at, $2) WHERE id = $1`, event, at); err != nil {
		return err
	}
	return schedule(ctx, tx, at, borderDue, borderStepPayload{region, true, at.UnixMilli()})
}

type borderState string

const (
	borderWaits  borderState = "waiting"  // for the new map, or for its first loads
	borderSoon   borderState = "soon"     // the news tells about it
	borderBuilds borderState = "building" // the cities send for material
	borderIsOpen borderState = "open"
)

// BorderView is a border as everybody sees it.
type BorderView struct {
	Region string       `json:"region"`
	Name   string       `json:"name"` // such as "middle and eastern Poland"
	State  borderState  `json:"state"`
	Cities []string     `json:"cities"` // behind it
	Towns  []string     `json:"towns"`  // that send for material
	Line   [][2]float64 `json:"line"`   // where it is, as [lon, lat]
	IsSea  bool         `json:"isSea"`  // a ferry goes there, and the line is its quay

	StartsAt   *int64   `json:"startsAt"`   // when the first loads come, null while the server waits for the map
	OpensAt    *int64   `json:"opensAt"`    // by itself, if nobody helps. Null before it begins and after it has opened.
	OpenedAt   *int64   `json:"openedAt"`   // null as long as it is closed
	GoalTonnes int      `json:"goalTonnes"` // 0 while the server waits for the map
	Tonnes     int      `json:"tonnes"`     // that have arrived, of all companies
	OwnTonnes  int      `json:"ownTonnes"`
	Helpers    []Helper `json:"helpers"` // the best ones

	Sign *BorderSign `json:"sign"` // null as long as it is closed
}

// BorderSign stands at the border for ever.
type BorderSign struct {
	Title     string   `json:"title"`
	Text      string   `json:"text"`
	Companies []string `json:"companies"` // all that have helped, those that brought the most first
}

// Borders returns all borders that this world has or had to open, in the order of the map.
func (g *Game) Borders(ctx context.Context, companyID int64) ([]BorderView, error) {
	rows, err := g.db.Query(ctx, `SELECT region, event_id, opened_at FROM border`)
	if err != nil {
		return nil, err
	}
	type row struct {
		Region   string
		Event    *int64
		OpenedAt *time.Time
	}
	stored, err := pgx.CollectRows(rows, pgx.RowToStructByPos[row])
	if err != nil {
		return nil, err
	}
	list, now := []BorderView{}, g.now()
	for _, gr := range growths {
		i := slices.IndexFunc(stored, func(r row) bool { return r.Region == gr.id })
		if i < 0 {
			continue
		}
		b := bordersOf[gr.id]
		v := BorderView{Region: gr.id, Name: b.name, State: borderWaits, Cities: slices.Clone(gr.cities), Towns: slices.Clone(b.towns), Line: slices.Clone(b.quay), IsSea: gr.land != "", OpenedAt: milli(stored[i].OpenedAt), Helpers: []Helper{}}
		for _, p := range gr.border {
			v.Line = append(v.Line, [2]float64{p.Lon, p.Lat})
		}
		if stored[i].Event != nil {
			if err := g.addEvent(ctx, &v, *stored[i].Event, companyID, now); err != nil {
				return nil, err
			}
		}
		if v.OpenedAt != nil {
			v.State, v.OpensAt = borderIsOpen, nil
		}
		list = append(list, v)
	}
	return list, nil
}

func (g *Game) addEvent(ctx context.Context, v *BorderView, event, companyID int64, now time.Time) error {
	rows, err := g.db.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE id = $1`, event)
	if err != nil {
		return err
	}
	e, err := pgx.CollectExactlyOneRow(rows, scanEvent)
	if err != nil {
		return err
	}
	help, err := helpIn(ctx, g.db, event)
	if err != nil {
		return err
	}
	v.StartsAt, v.OpensAt, v.GoalTonnes = new(e.starts.UnixMilli()), new(e.ends.UnixMilli()), whole(e.goal)
	v.Tonnes, v.OwnTonnes, v.Helpers = whole(help.total()), whole(help.of(companyID)), help.best()
	if v.State = borderBuilds; now.Before(e.starts) {
		v.State = borderSoon
	}
	if v.OpenedAt != nil {
		words := wordsOf(v.Region)
		s := BorderSign{story.AtBorder(words.SignTitle, v.Name, nil), words.Sign, []string{}}
		if len(help) == 0 {
			s.Text = words.SignAlone
		}
		for _, h := range help {
			s.Companies = append(s.Companies, h.name)
		}
		v.Sign = &s
	}
	return nil
}

// changeBorder lets an admin change a border, and tells how it was before and is now.
func (g *Game) changeBorder(ctx context.Context, region string, change func(tx pgx.Tx, b borderRow, now time.Time) error, also func(tx pgx.Tx, before, after BorderForAdmin) error) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		b, err := g.lockBorder(ctx, tx, region)
		if err != nil {
			return err
		}
		if b.openedAt != nil {
			return ErrBorderOpen
		}
		before, err := g.borderForAdmin(ctx, tx, region)
		if err != nil {
			return err
		}
		if err := change(tx, b, g.now()); err != nil {
			return err
		}
		after, err := g.borderForAdmin(ctx, tx, region)
		if err != nil {
			return err
		}
		return also(tx, before, after)
	})
}

// BorderForAdmin is what the log says about a border.
type BorderForAdmin struct {
	Region     string `json:"region"`
	StartsAt   *int64 `json:"startsAt"`
	OpensAt    *int64 `json:"opensAt"`
	GoalTonnes *int   `json:"goalTonnes"`
	Tonnes     int    `json:"tonnes"`
}

func (g *Game) borderForAdmin(ctx context.Context, q querier, region string) (BorderForAdmin, error) {
	v := BorderForAdmin{Region: region}
	var id *int64
	var starts, ends *time.Time
	var goal *float64
	if err := q.QueryRow(ctx, `SELECT e.id, e.starts_at, e.ends_at, e.goal FROM border b LEFT JOIN world_event e ON e.id = b.event_id WHERE b.region = $1`, region).Scan(&id, &starts, &ends, &goal); err != nil || id == nil {
		return v, err
	}
	help, err := helpIn(ctx, q, *id)
	v.StartsAt, v.OpensAt, v.GoalTonnes, v.Tonnes = milli(starts), milli(ends), new(whole(*goal)), whole(help.total())
	return v, err
}

// StartBorder lets the cities send for material now, without waiting for the news.
func (g *Game) StartBorder(ctx context.Context, region string, also func(tx pgx.Tx, before, after BorderForAdmin) error) error {
	err := g.changeBorder(ctx, region, func(tx pgx.Tx, b borderRow, now time.Time) error {
		if b.event == nil {
			if _, isThere := g.waits.Load(region); !isThere {
				return ErrBorderNoMap
			}
			return g.beginBorder(ctx, tx, region, 0)
		}
		if !now.Before(b.event.starts) {
			return ErrBorderRuns
		}
		if _, err := tx.Exec(ctx, `UPDATE world_event SET starts_at = $2 WHERE id = $1`, b.event.id, now); err != nil {
			return err
		}
		return schedule(ctx, tx, now, borderDue, borderStepPayload{region, false, now.UnixMilli()})
	}, also)
	g.wakeWorker()
	return err
}

const mostTonnesByAdmin = 100_000

// SetBorderGoal changes how much is needed. If that has arrived already, the border opens.
func (g *Game) SetBorderGoal(ctx context.Context, region string, tonnes int, also func(tx pgx.Tx, before, after BorderForAdmin) error) error {
	if tonnes < 1 || tonnes > mostTonnesByAdmin {
		return Invalid(fmt.Sprintf("the goal is from 1 to %d tonnes", mostTonnesByAdmin))
	}
	err := g.changeBorder(ctx, region, func(tx pgx.Tx, b borderRow, now time.Time) error {
		if b.event == nil {
			return ErrBorderNoMap
		}
		if _, err := tx.Exec(ctx, `UPDATE world_event SET goal = $2 WHERE id = $1`, b.event.id, tonnes); err != nil {
			return err
		}
		help, err := helpIn(ctx, tx, b.event.id)
		if err != nil || help.total() < float64(tonnes) || !now.Before(b.event.ends) {
			return err
		}
		return g.openSoon(ctx, tx, b.event.id, now)
	}, also)
	g.wakeWorker()
	return err
}

// OpenBorder opens it at once.
func (g *Game) OpenBorder(ctx context.Context, region string, also func(tx pgx.Tx, before, after BorderForAdmin) error) error {
	err := g.changeBorder(ctx, region, func(tx pgx.Tx, b borderRow, now time.Time) error {
		if b.event == nil {
			// Without the new map, the cities would still have no roads.
			if _, isThere := g.waits.Load(region); !isThere {
				return ErrBorderNoMap
			}
			if err := g.beginBorder(ctx, tx, region, 0); err != nil {
				return err
			}
			var err error
			if b, err = g.lockBorder(ctx, tx, region); err != nil {
				return err
			}
		}
		return g.openSoon(ctx, tx, b.event.id, now)
	}, also)
	g.wakeWorker()
	return err
}
