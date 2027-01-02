package game

import (
	"cmp"
	"context"
	"errors"
	"math/rand/v2"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// The CB radio: short lines from the road around a vehicle, from drivers of the game and from
// other players. It is called cb everywhere, because the radio is the one with the warnings of
// weight checks, and the two have nothing to do with each other.
//
// A line may only tell what the company of the listener may know already. So nothing here asks the
// database what is going on. cbNear only reads what the page of that company gets anyway: Trucks as it
// sees them, Trouble, Closures, Outside and Borders. Weight checks, breakdowns that are still to come,
// loads and money of others and the character of a city are not in those. Whoever adds a line has to
// stay with that.
//
// The lines also have a source of chance of their own, so a world goes on in the same way whether
// somebody listens or not.

const (
	cbReach = 40_000.0    // metres, as the crow flies
	cbLasts = time.Minute // how long a line is there for somebody who asks
	cbPause = time.Minute // between two sentences of a company
	cbBrief = 6           // lines that a vehicle does not hear again at once
)

// cbEvery is how long it takes until the next line of a driver.
var cbEvery = [2]time.Duration{20 * time.Second, 40 * time.Second}

var (
	ErrCBTooSoon = errors.New("you have just said something, wait a moment")
	ErrCBNotTrue = errors.New("that is not true here any more")
)

// CBView is what somebody hears in a vehicle.
type CBView struct {
	Lines   []CBLine `json:"lines"`   // of the last minute and the next seconds, the oldest first
	NextAt  *int64   `json:"nextAt"`  // when it is worth to ask again. Null if there is nothing to hear.
	Say     []CBSay  `json:"say"`     // what the player can say, always in the same order
	SayAt   *int64   `json:"sayAt"`   // the company can talk again from then on. Null for now.
	Thanked int      `json:"thanked"` // true warnings of the company, of all time
}

type CBLine struct {
	ID   string    `json:"id"`
	At   int64     `json:"at"`
	From CBSpeaker `json:"from"`
	Text string    `json:"text"`
}

type CBSpeaker struct {
	Kind  string `json:"kind"` // "driver" of the game, "company" of another player, or "own"
	Name  string `json:"name"`
	Plate *Plate `json:"plate"`
}

type CBSay struct {
	ID     string `json:"id"`
	Text   string `json:"text"`
	CanSay bool   `json:"canSay"` // false for a warning that is not true here
}

// cbSentence is what a player can say, and what a driver answers.
type cbSentence struct {
	id           string
	says, answer story.CBLine
}

const (
	cbJam    = "jam"
	cbBroken = "brokenDown"
)

var cbSentences = []cbSentence{
	{"thanks", story.CBSayThanks, story.CBYouToo},
	{"goodTrip", story.CBSayGoodTrip, story.CBYouToo},
	{cbJam, story.CBSayJam, story.CBSlowly},
	{cbBroken, story.CBSayBroken, story.CBSlowly},
	{"niceTruck", story.CBSayNiceTruck, story.CBThankYou},
	{"goodNight", story.CBSayGoodNight, story.CBParkWell},
}

// cbRadio remembers what the drivers of the game have said to each vehicle. After a restart, they
// begin again.
type cbRadio struct {
	mu   sync.Mutex
	rng  *rand.Rand
	ears map[int64]*cbEar // by vehicle
}

type cbEar struct {
	lines []CBLine
	told  []string // the last texts
	next  time.Time
}

// cbAround is what a company knows about the road around one of its vehicles.
type cbAround struct {
	at     routing.LonLat
	city   string // the nearest one
	goal   string // the name of the city where it goes, or of the nearest one
	truck  string
	hour   int               // of the game, 0 to 23
	facts  []string          // what a driver can say about the road
	warns  map[string]string // what a warning is about, for those that are true
	ground []string          // cities from which the other drivers come
}

// CB returns what one hears in an own vehicle, and brings the next line if it is time. Without a
// vehicle, it only counts the warnings.
func (g *Game) CB(ctx context.Context, companyID, vehicle int64) (v CBView, err error) {
	v.Lines, v.Say = []CBLine{}, []CBSay{}
	var last *time.Time
	if err := g.db.QueryRow(ctx, `SELECT count(*) FILTER (WHERE is_thanked), max(at) FROM cb_sentence WHERE company_id = $1`, companyID).Scan(&v.Thanked, &last); err != nil {
		return v, err
	}
	now := g.now()
	if last != nil && last.Add(cbPause).After(now) {
		v.SayAt = new(last.Add(cbPause).UnixMilli())
	}
	if vehicle == 0 {
		return v, nil
	}
	trucks, err := g.Trucks(ctx, companyID)
	if err != nil {
		return v, err
	}
	a, err := g.cbNear(ctx, companyID, vehicle, trucks)
	if err != nil || a == nil {
		return v, err
	}
	for _, s := range cbSentences {
		_, isTrue := a.warns[s.id]
		v.Say = append(v.Say, CBSay{s.id, s.says.Text(""), isTrue || s.id != cbJam && s.id != cbBroken})
	}
	lines, next, err := g.cbDrivers(ctx, vehicle, *a, now)
	if err != nil {
		return v, err
	}
	said, err := g.cbSaid(ctx, companyID, vehicle, now)
	if err != nil {
		return v, err
	}
	v.Lines, v.NextAt = append(append(v.Lines, lines...), said...), new(next.UnixMilli())
	slices.SortStableFunc(v.Lines, func(a, b CBLine) int { return cmp.Compare(a.At, b.At) })
	return v, nil
}

// cbNear looks around an own vehicle. It returns nil for one that hears nothing, because it stands in
// the museum. The trucks are those that the company sees.
func (g *Game) cbNear(ctx context.Context, companyID, vehicle int64, trucks []TruckView) (*cbAround, error) {
	i := slices.IndexFunc(trucks, func(k TruckView) bool { return k.ID == vehicle && k.CompanyID == companyID })
	if i < 0 {
		return nil, ErrNotFound
	}
	me, now := trucks[i], g.now()
	if me.IsShown {
		return nil, nil
	}
	at, err := g.cbPosition(ctx, me, now)
	if err != nil {
		return nil, err
	}
	around := g.nearestCities(StopRef{Lon: at.Lon, Lat: at.Lat})
	if len(around) == 0 {
		return nil, nil
	}
	a := cbAround{at: at, city: around[0], goal: g.atlas[around[0]].name, truck: me.Name, hour: g.clock.Game(now).UTC().Hour(), warns: map[string]string{}, ground: around[:min(len(around), 5)]}
	if me.Trip != nil {
		if t := g.atlas[me.Trip.To]; t != nil {
			a.goal = t.name
		}
	}
	isNear := func(lon, lat float64) bool { return asTheCrowFlies(at, routing.LonLat{Lon: lon, Lat: lat}) <= cbReach }
	isNearCity := func(id string) bool { t := g.atlas[id]; return t != nil && isNear(t.lon, t.lat) }
	tell := func(l story.CBLine, word string) { a.facts = append(a.facts, l.Text(word)) }
	here := g.atlas[a.city].name

	for _, t := range g.Trouble() {
		if t.Kind != "jam" || t.StartsAt > now.UnixMilli() || !isNear(t.Lon, t.Lat) {
			continue
		}
		near := cmp.Or(t.Near, here)
		tell(story.CBJam, near)
		tell(story.CBInJam, near)
		a.warns[cbJam] = "trouble " + strconv.FormatInt(t.ID, 10)
	}
	for _, k := range trucks {
		s := k.stageAt(now)
		if s == nil || s.Kind != string(sim.Repair) {
			continue
		}
		where, err := g.cbPosition(ctx, k, now)
		if err != nil {
			return nil, err
		}
		if isNear(where.Lon, where.Lat) {
			tell(story.CBBroken, g.atlas[g.nearestCities(StopRef{Lon: where.Lon, Lat: where.Lat})[0]].name)
			a.warns[cbBroken] = "trip " + strconv.FormatInt(k.Trip.ID, 10) + " " + strconv.FormatInt(s.StartsAt, 10)
		}
	}
	closed, err := g.Closures(ctx)
	if err != nil {
		return nil, err
	}
	for _, c := range closed {
		if !c.OnlyFuel && c.StartsAt <= now.UnixMilli() && isNear(c.Stop.Lon, c.Stop.Lat) {
			tell(story.CBClosed, cmp.Or(c.Stop.Name, "near "+c.Stop.Near))
		}
	}
	o, err := g.Outside(ctx, companyID)
	if err != nil {
		return nil, err
	}
	for _, r := range o.Regions {
		if !slices.Contains(r.Cities, a.city) {
			continue
		}
		if r.Today.Fog > 0 {
			tell(story.CBFog, here)
		}
		if r.Today.Snowfall > 0 {
			tell(story.CBSnow, here)
		}
		if r.Today.Rain > 0 {
			tell(story.CBRain, here)
		}
	}
	for _, e := range o.Events {
		for _, city := range e.Cities {
			if e.State == eventActive && isNearCity(city) {
				tell(story.CBWater, g.atlas[city].name)
			}
		}
	}
	borders, err := g.Borders(ctx, companyID)
	if err != nil {
		return nil, err
	}
	for _, b := range borders {
		isThere := slices.ContainsFunc(b.Towns, isNearCity) || slices.ContainsFunc(b.Line, func(p [2]float64) bool { return isNear(p[0], p[1]) })
		if b.State == borderBuilds && b.Tonnes < b.GoalTonnes && isThere {
			tell(story.CBBorder, strconv.Itoa(b.GoalTonnes-b.Tonnes))
		}
	}
	for _, s := range g.sights() {
		if isNear(s.Lon, s.Lat) {
			tell(story.CBSight, s.Name)
		}
	}
	return &a, nil
}

// stageAt is what a vehicle does at some moment on its trip, as far as the viewer can see. Nil without
// a trip.
func (v TruckView) stageAt(now time.Time) (s *SegmentView) {
	if v.Trip == nil {
		return nil
	}
	for i := range v.Trip.Segments {
		if s == nil || v.Trip.Segments[i].StartsAt <= now.UnixMilli() {
			s = &v.Trip.Segments[i]
		}
	}
	return s
}

// cbPosition is where a vehicle is, as the viewer sees it on the map.
func (g *Game) cbPosition(ctx context.Context, v TruckView, now time.Time) (at routing.LonLat, err error) {
	if v.At != nil {
		return routing.LonLat{Lon: v.At.Stop.Lon, Lat: v.At.Stop.Lat}, nil
	}
	s := v.stageAt(now)
	if s == nil {
		if v.CityID == nil || g.atlas[*v.CityID] == nil {
			return at, ErrNotFound // it has just left, and the next look finds it on its trip
		}
		t := g.atlas[*v.CityID]
		if v.PlaceID != nil {
			if p, ok := g.atlas.place(*v.PlaceID); ok {
				return p.position(), nil
			}
		}
		return routing.LonLat{Lon: t.lon, Lat: t.lat}, nil
	}
	road := v.Trip.Legs[s.Leg].RouteID
	if s.Detour != nil {
		road = v.Trip.Detours[*s.Detour].RouteID
	}
	var points []routing.Point
	if err := g.db.QueryRow(ctx, `SELECT points FROM route_cache WHERE public_id = $1`, road).Scan(&points); err != nil {
		return at, err
	}
	if len(points) == 0 {
		return at, ErrNotFound // nobody can say where on such a road it is
	}
	share := 0.0
	if s.EndsAt > s.StartsAt {
		share = min(max(float64(now.UnixMilli()-s.StartsAt)/float64(s.EndsAt-s.StartsAt), 0), 1)
	}
	return pointAt(points, ms(s.DriveFrom+int64(share*float64(s.DriveTo-s.DriveFrom)))), nil
}

// cbDrivers returns what the drivers of the game have said to a vehicle, with a new line if it is time.
func (g *Game) cbDrivers(ctx context.Context, vehicle int64, a cbAround, now time.Time) ([]CBLine, time.Time, error) {
	if lines, next, isDue := g.cb.hear(vehicle, now, nil); !isDue {
		return lines, next, nil
	}
	speaker, err := g.cbSpeaker(ctx, a)
	if err != nil {
		return nil, now, err
	}
	lines, next, _ := g.cb.hear(vehicle, now, func(rng *rand.Rand, told []string) CBLine {
		at := now.Add(time.Duration(rng.IntN(3000)) * time.Millisecond).UnixMilli()
		return CBLine{"d" + strconv.FormatInt(vehicle, 10) + "-" + strconv.FormatInt(at, 10), at, speaker, a.pick(rng, told)}
	})
	return lines, next, nil
}

// hear returns the lines of the last minute. If it is time for another one, it takes that from the
// function, or only says so without one.
func (r *cbRadio) hear(vehicle int64, now time.Time, say func(rng *rand.Rand, told []string) CBLine) (lines []CBLine, next time.Time, isDue bool) {
	r.mu.Lock()
	defer r.mu.Unlock()
	for id, e := range r.ears {
		if e.next.Add(10 * cbLasts).Before(now) {
			delete(r.ears, id) // nobody listens there any more
		}
	}
	e := r.ears[vehicle]
	if e == nil {
		e = &cbEar{}
		r.ears[vehicle] = e
	}
	if isDue = !e.next.After(now); isDue && say == nil {
		return nil, now, true
	}
	if isDue {
		l := say(r.rng, e.told)
		e.lines, e.told = append(e.lines, l), append(e.told, l.Text)
		e.told = e.told[max(len(e.told)-cbBrief, 0):]
		e.next = now.Add(cbEvery[0] + time.Duration(r.rng.Int64N(int64(cbEvery[1]-cbEvery[0])))).Truncate(time.Millisecond)
	}
	e.lines = slices.DeleteFunc(e.lines, func(l CBLine) bool { return l.At <= now.Add(-cbLasts).UnixMilli() })
	return slices.Clone(e.lines), e.next, isDue
}

// pick chooses what a driver says. If there is something to say about the road, that is the most common.
func (a cbAround) pick(rng *rand.Rand, told []string) string {
	isNew := func(list []string) []string {
		return slices.DeleteFunc(slices.Clone(list), func(t string) bool { return slices.Contains(told, t) })
	}
	hello := []string{story.CBNiceTruck.Text(a.truck)}
	switch {
	case a.hour >= 5 && a.hour < 10:
		hello = append(hello, story.CBMorning.Text(a.goal))
	case a.hour >= 18 && a.hour < 23:
		hello = append(hello, story.CBEvening.Text(a.goal))
	}
	var jokes []string
	for i := range story.CBLine(story.CBJokes) {
		jokes = append(jokes, (story.CBJoke + i).Text(""))
	}
	first := [][]string{hello, jokes}
	if rng.IntN(3) > 0 {
		slices.Reverse(first)
	}
	if rng.IntN(5) < 3 {
		first = slices.Insert(first, 0, a.facts)
	} else {
		first = append(first, a.facts)
	}
	for _, list := range first {
		if list = isNew(list); len(list) > 0 {
			return list[rng.IntN(len(list))]
		}
	}
	return jokes[rng.IntN(len(jokes))]
}

// cbSpeaker invents a driver of the game from somewhere around. His plate belongs to nobody, or he
// would put words into the mouth of a real player.
func (g *Game) cbSpeaker(ctx context.Context, a cbAround) (s CBSpeaker, err error) {
	for {
		city := ""
		var p Plate
		g.cb.mu.Lock()
		city = a.ground[g.cb.rng.IntN(len(a.ground))]
		s.Kind, s.Name, p = "driver", story.CBName(g.cb.rng), usualPlate(g.cb.rng, g.countryOf(city), city)
		g.cb.mu.Unlock()
		var isTaken bool
		if err := g.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM plate WHERE plain = $1)`, plain(p.Text)).Scan(&isTaken); err != nil {
			return s, err
		}
		if s.Plate = &p; !isTaken {
			return s, nil
		}
	}
}

// cbSaid returns what players have said near a vehicle, and what a driver has answered to its own
// company.
func (g *Game) cbSaid(ctx context.Context, companyID, vehicle int64, now time.Time) ([]CBLine, error) {
	rows, err := g.db.Query(ctx, `SELECT s.id, s.say, s.at, c.name, `+plateFor(PlateOfTruck, "s.truck_id")+`, s.company_id = $1, CASE WHEN s.truck_id = $2 THEN s.answer END
		FROM cb_sentence s JOIN company c ON c.id = s.company_id
		WHERE s.at > $3 AND (s.truck_id = $2 OR EXISTS (SELECT FROM cb_hears h WHERE h.sentence_id = s.id AND h.truck_id = $2)) ORDER BY s.id`, companyID, vehicle, now.Add(-cbLasts))
	if err != nil {
		return nil, err
	}
	var lines []CBLine
	var id int64
	var say string
	var at time.Time
	var isOwn bool
	var s CBSpeaker
	var answer *CBLine
	_, err = pgx.ForEachRow(rows, []any{&id, &say, &at, &s.Name, &s.Plate, &isOwn, &answer}, func() error {
		i := slices.IndexFunc(cbSentences, func(x cbSentence) bool { return x.id == say })
		if i < 0 {
			return nil // from a later version
		}
		if s.Kind = "company"; isOwn {
			s.Kind = "own"
		}
		lines = append(lines, CBLine{"s" + strconv.FormatInt(id, 10), at.UnixMilli(), s, cbSentences[i].says.Text("")})
		if answer != nil {
			answer.ID = "a" + strconv.FormatInt(id, 10)
			lines = append(lines, *answer)
		}
		s, answer = CBSpeaker{}, nil
		return nil
	})
	return lines, err
}

// SayOnCB says one of the sentences. Everybody with a vehicle near by hears it, and a driver of the
// game answers. A warning has to be true.
func (g *Game) SayOnCB(ctx context.Context, companyID, vehicle int64, say, key string) (v CBView, err error) {
	i := slices.IndexFunc(cbSentences, func(x cbSentence) bool { return x.id == say })
	if i < 0 {
		return v, Invalid("there is no such sentence")
	}
	same := func(q querier) (bool, error) {
		return repeated(q.QueryRow(ctx, `SELECT company_id = $2 AND truck_id = $3 AND say = $4 FROM cb_sentence WHERE key = $1`, key, companyID, vehicle, say))
	}
	if is, err := same(g.db); err != nil {
		return v, err
	} else if is {
		return g.CB(ctx, companyID, vehicle)
	}
	trucks, err := g.Trucks(ctx, companyID)
	if err != nil {
		return v, err
	}
	a, err := g.cbNear(ctx, companyID, vehicle, trucks)
	if err != nil {
		return v, err
	}
	if a == nil {
		return v, ErrNotFound
	}
	var about *string
	if x, isTrue := a.warns[say]; isTrue {
		about = &x
	} else if say == cbJam || say == cbBroken {
		return v, ErrCBNotTrue
	}
	now := g.now()
	hears, companies, err := g.cbHearers(ctx, trucks, vehicle, a.at, now)
	if err != nil {
		return v, err
	}
	speaker, err := g.cbSpeaker(ctx, *a)
	if err != nil {
		return v, err
	}
	g.cb.mu.Lock()
	answer := CBLine{At: now.Add(3*time.Second + time.Duration(g.cb.rng.IntN(3000))*time.Millisecond).UnixMilli(), From: speaker, Text: cbSentences[i].answer.Text("")}
	g.cb.mu.Unlock()
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := holdCompany(ctx, tx, companyID); err != nil { // for the minute, also in two windows
			return err
		}
		if is, err := same(tx); err != nil || is {
			return err
		}
		var isSoon, isOld bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM cb_sentence WHERE company_id = $1 AND at > $2), EXISTS (SELECT FROM cb_sentence WHERE company_id = $1 AND about = $3 AND is_thanked)`,
			companyID, now.Add(-cbPause), about).Scan(&isSoon, &isOld); err != nil {
			return err
		}
		if isSoon {
			return ErrCBTooSoon
		}
		isThanked := about != nil && !isOld // one warning about each thing is enough
		if isThanked {
			answer.Text = story.CBThankYou.Text("")
		}
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO cb_sentence (key, company_id, truck_id, say, at, about, is_thanked, answer) VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
			key, companyID, vehicle, say, now, about, isThanked, answer).Scan(&id); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `INSERT INTO cb_hears (sentence_id, truck_id, company_id) SELECT $1, k, c FROM unnest($2::bigint[], $3::bigint[]) x (k, c)`, id, hears, companies)
		return err
	})
	if err != nil {
		return v, err
	}
	slices.Sort(companies)
	for _, id := range slices.Compact(companies) {
		if id != companyID {
			g.OnNextChange(id, 0)
		}
	}
	return g.CB(ctx, companyID, vehicle)
}

// cbHearers returns all vehicles near a point with their companies, but not the one that talks. Where
// one is goes by what the company that talks sees.
func (g *Game) cbHearers(ctx context.Context, trucks []TruckView, talks int64, from routing.LonLat, now time.Time) (vehicles, companies []int64, err error) {
	for _, k := range trucks {
		if k.ID == talks || k.IsShown {
			continue
		}
		at, err := g.cbPosition(ctx, k, now)
		if errors.Is(err, ErrNotFound) {
			continue
		} else if err != nil {
			return nil, nil, err
		}
		if asTheCrowFlies(from, at) <= cbReach {
			vehicles, companies = append(vehicles, k.ID), append(companies, k.CompanyID)
		}
	}
	return vehicles, companies, nil
}

// CBNews changes when another company has said something that a vehicle of this one can hear.
func (g *Game) CBNews(ctx context.Context, companyID int64) (news int64, err error) {
	err = g.db.QueryRow(ctx, `SELECT coalesce(max(h.sentence_id), 0) FROM cb_hears h JOIN cb_sentence s ON s.id = h.sentence_id WHERE h.company_id = $1 AND s.company_id <> $1`, companyID).Scan(&news)
	return news, err
}
