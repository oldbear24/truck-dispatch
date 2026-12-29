package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The police stands at a real rest area for some hours and weighs every truck that
// comes by. It is in the table of the trouble, but it is a secret: it is in no list,
// no plan and no message, and other companies do not see that a truck was there. The
// owner of a truck finds out when it happens, and whoever hears it on the radio, see
// radio.go. An admin sees them all.
//
// All others must not even notice when it happens. So they see the trip as before until
// the truck stands still there for another reason, and nobody sends them a message. From
// then on, it seems to have stood at that place for some minutes longer. The same goes
// for a truck that takes another road around a check: they see it on the road of its leg.
//
// Whether a truck meets one is decided when it is there. Until then, that is only in
// the events that wait, see moveSecrets.

// WeightCheck is the kind that a check has among the trouble.
const WeightCheck = "weight_check"

const (
	// Kinds of happenings. The second one follows the first if the truck was too heavy,
	// and lasts until another truck has taken the rest.
	check    = "check"
	tooHeavy = "too_heavy"

	nextCheck  = "next_check"  // begins one somewhere, and decides when the one after it comes
	checkAhead = "check_ahead" // a trip may come by a new one
	weighTruck = "weigh_truck"

	mostChecks = 25 // at once
)

type weighPayload struct {
	TripID  int64 `json:"tripId"`
	Leg     int   `json:"leg"`
	AtMs    int64 `json:"at"`
	CheckID int64 `json:"checkId"`
}

// checkRate is how many checks there should be. It follows from all roads, so nobody
// works it out for every check again.
type checkRate struct {
	mu     sync.Mutex
	until  time.Time
	atOnce float64
}

const rateLasts = time.Hour // a new world still learns its roads

// checksAtOnce works out how many checks make the promise of the plan come true. One
// begins where busyPlace says, so busy motorways have it more often. How likely a trip
// between two cities passes that place follows from all roads that do.
func (g *Game) checksAtOnce(ctx context.Context, q querier) (float64, error) {
	g.checks.mu.Lock()
	defer g.checks.mu.Unlock()
	now := g.now()
	if g.checks.atOnce > 0 && now.Before(g.checks.until) {
		return g.checks.atOnce, nil
	}
	rows, err := q.Query(ctx, `SELECT meters, stop_ids, from_city <> to_city FROM route_cache WHERE stop_ids <> '{}' AND vehicle_class = $1 AND from_place IS NOT NULL AND NOT is_replaced`, routing.Artic40)
	if err != nil {
		return 0, err
	}
	var roads, trips, meters float64
	often, passing := map[string]float64{}, map[string]float64{} // by stop: how often one begins there, and how many roads between cities pass it
	var length int64
	var ids []string
	var isTrip bool
	if _, err := pgx.ForEachRow(rows, []any{&length, &ids, &isTrip}, func() error {
		places := slices.DeleteFunc(ids, func(id string) bool { return !canHaveTrouble(id) })
		if roads++; isTrip {
			trips, meters = trips+1, meters+float64(length)
		}
		for _, id := range places {
			if often[id] += 1 / float64(len(places)); isTrip {
				passing[id]++
			}
		}
		ids = nil // or the next row would be written into the same memory
		return nil
	}); err != nil {
		return 0, err
	}
	passes := 0.0
	for id, n := range often {
		passes += n * passing[id]
	}
	if trips > 0 {
		meters, passes = meters/trips, passes/roads/trips
	}
	g.checks.atOnce, g.checks.until = sim.ChecksAtOnce(meters, passes), now.Add(rateLasts)
	return g.checks.atOnce, nil
}

// scheduleCheck decides when the next one begins somewhere.
func (g *Game) scheduleCheck(ctx context.Context, tx pgx.Tx) error {
	n, err := g.checksAtOnce(ctx, tx)
	if err != nil {
		return err
	}
	hours := float64(sim.CheckHours[0]+sim.CheckHours[1]) / 2
	pause := time.Duration(g.rng.ExpFloat64() * hours / n * float64(time.Hour))
	at := g.now().Add(g.clock.Real(min(pause, 48*time.Hour)))
	return schedule(ctx, tx, at, nextCheck, nextTroublePayload{at.UnixMilli()})
}

func (g *Game) beginNextCheck(ctx context.Context, tx pgx.Tx) error {
	if err := g.scheduleCheck(ctx, tx); err != nil || !g.chances {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM trouble WHERE ends_at > $1 AND kind = $2`, g.now(), WeightCheck).Scan(&open); err != nil || open >= mostChecks {
		return err
	}
	stopID, err := g.busyPlace(ctx, tx)
	if err != nil || stopID == "" {
		return err
	}
	hours := sim.CheckHours[0] + g.rng.IntN(sim.CheckHours[1]-sim.CheckHours[0]+1)
	_, err = g.beginTrouble(ctx, tx, WeightCheck, stopID, time.Duration(hours)*time.Hour, sim.CheckTakes, false)
	return err
}

// passesCheck is a condition for trip t of a truck whose road leads past the check in
// $1. Vans are never weighed, and nothing happens on the first trip of a company.
const passesCheck = `NOT EXISTS (SELECT FROM freight f WHERE f.id = t.freight_id AND f.training_for IS NOT NULL) AND EXISTS (SELECT FROM trip_leg l JOIN route_cache r ON r.id = l.route_id
	WHERE l.trip_id = t.id AND r.vehicle_class = 'artic40' AND r.stop_ids @> ARRAY[(SELECT stop_id FROM trouble WHERE id = $1)])`

// comeToCheck finds out when a trip on the road will be at a check that has just
// begun.
func (g *Game) comeToCheck(ctx context.Context, tx pgx.Tx, e troublePayload) error {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return nil
	} else if err != nil {
		return err
	}
	var stop string
	if err := tx.QueryRow(ctx, `SELECT stop_id FROM trouble WHERE id = $1`, e.TroubleID).Scan(&stop); err != nil {
		return err
	}
	return g.expectCheck(ctx, tx, r.id, r.plan, e.TroubleID, stop)
}

// meetChecks does the same for a trip that has just begun, with all checks that stand
// somewhere now. It reads them from the database, because no list in the memory has
// them.
func (g *Game) meetChecks(ctx context.Context, tx pgx.Tx, tripID int64, p plan) error {
	if p.vehicle.ID != sim.Truck.ID {
		return nil
	}
	var ids []string
	for _, l := range p.legs {
		for _, s := range l.Stops {
			if s.In == 0 {
				ids = append(ids, s.ID)
			}
		}
	}
	rows, err := tx.Query(ctx, `SELECT id, stop_id FROM trouble WHERE kind = $1 AND ends_at > $2 AND stop_id = ANY ($3) ORDER BY id`, WeightCheck, g.now(), ids)
	if err != nil {
		return err
	}
	type standing struct {
		ID   int64
		Stop string
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[standing])
	if err != nil {
		return err
	}
	for _, c := range list {
		if err := g.expectCheck(ctx, tx, tripID, p, c.ID, c.Stop); err != nil {
			return err
		}
	}
	return nil
}

// expectCheck makes an event for the moment at which a trip will leave a place where
// the police stands. If the driver takes a break there, that comes first.
func (g *Game) expectCheck(ctx context.Context, tx pgx.Tx, tripID int64, p plan, checkID int64, stop string) error {
	for i, l := range p.legs {
		for _, s := range l.Stops {
			if s.In != 0 || s.ID != stop || s.At <= 0 {
				continue // where a leg begins, nobody is on the road yet
			}
			if at, ok := g.leaves(p, i, ms(s.At)); ok && at.After(g.now()) {
				return schedule(ctx, tx, at, weighTruck, weighPayload{tripID, i, s.At, checkID})
			}
		}
	}
	return nil
}

// weigh stops a truck at a check, if the police is still there. It waits for some
// minutes. If it is too heavy, it pays a fine and waits until another truck has taken
// the rest. The plan counts at once with what happens if nobody answers.
//
// If the truck goes on as if nothing had happened, only its owner may know, who is
// returned then. Its driver warns the others on the radio.
func (g *Game) weigh(ctx context.Context, tx pgx.Tx, e weighPayload) (changed, owner int64, err error) {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, 0, nil
	} else if err != nil {
		return 0, 0, err
	}
	at, ok := g.leaves(r.plan, e.Leg, ms(e.AtMs))
	if !ok {
		return 0, 0, nil // it has another way now
	}
	if s, ok := r.now(); !ok || r.current > 0 && s.StartsAt > at.UnixMilli() {
		return 0, 0, nil // too late, the truck has gone on
	}
	if at.After(g.now()) {
		return 0, 0, schedule(ctx, tx, at, weighTruck, e) // something else came first
	}
	var stop string
	var isThere bool
	if err := tx.QueryRow(ctx, `SELECT stop_id, starts_at <= $2 AND ends_at > $2 FROM trouble WHERE id = $1`, e.CheckID, at).Scan(&stop, &isThere); err != nil || !isThere {
		return 0, 0, err
	}
	seen, err := g.coverOf(ctx, tx, r, at)
	if err != nil {
		return 0, 0, err
	}
	isWeighed, isHeavy := false, r.isTooHeavy(e.Leg)
	changed, err = g.change(ctx, tx, r, at, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO incident (trip_id, kind, cause, trouble_id, leg, at_ms, happened_at, hold_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
			ON CONFLICT (trip_id, trouble_id, kind) DO NOTHING`, r.id, check, WeightCheck, e.CheckID, e.Leg, e.AtMs, at, sim.CheckTakes.Milliseconds())
		if isWeighed = err == nil && tag.RowsAffected() > 0; !isWeighed || !isHeavy {
			return err
		}
		// The driver asks as soon as the police has looked at the scale.
		weighed := at.Add(g.clock.Real(sim.CheckTakes)).Truncate(time.Millisecond)
		hold := g.gameTime(sim.DecideWithin) + sim.CheapHelp.Comes
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO incident (trip_id, kind, cause, leg, at_ms, happened_at, hold_ms, price, fine) VALUES ($1, $2, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
			r.id, tooHeavy, e.Leg, e.AtMs, weighed, hold.Milliseconds(), int64(sim.CheapHelp.Price), int64(sim.Fine(r.facts.Tonnes))).Scan(&id); err != nil {
			return err
		}
		return g.write(ctx, tx, r, id, tooHeavy, nearStop(stop), at, weighed.Add(sim.DecideWithin))
	})
	if err != nil || changed == 0 || !isWeighed {
		return changed, r.companyID, err
	}
	if !isHeavy {
		owner = r.companyID
		if err := seen.keep(ctx, tx, r.id); err != nil {
			return 0, 0, err
		}
	}
	return changed, owner, g.warn(ctx, tx, r, e.CheckID, at)
}

// isTooHeavy reports whether a truck has too much on it on a leg. That ends when
// another truck has taken the rest.
func (r running) isTooHeavy(leg int) bool {
	return r.facts.Legs[leg].Loaded && sim.TooHeavy(r.facts.Tonnes) > 0 && !slices.ContainsFunc(r.plan.happenings, func(h happening) bool { return h.kind == tooHeavy })
}

// Checks returns where the police stands now. It is only for admins.
func (g *Game) Checks(ctx context.Context) ([]TroubleView, error) {
	rows, err := g.db.Query(ctx, `SELECT id, kind, stop_id, lon, lat, starts_at, ends_at, delay_ms, by_admin FROM trouble WHERE ends_at > $1 AND kind = $2 ORDER BY id`, g.now(), WeightCheck)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanTrouble)
}

// seenTonnes is the weight of freight f as other companies see it. If it is too heavy,
// they see one that is as good as any legal one of this cargo, and always the same for
// the same load. Together with a long break, the real one would tell them where the
// police stands, and so would the highest legal one, because it would be there too often.
var seenTonnes = func() string {
	var legal []string
	for _, c := range sim.Truck.Cargoes {
		if sim.CanBeTooHeavy(c.ID) {
			legal = append(legal, fmt.Sprintf("('%s', %d, %d)", c.ID, int(c.MinTonnes), int(c.MaxTonnes-c.MinTonnes)+1))
		}
	}
	return fmt.Sprintf(`(CASE WHEN f.tonnes <= %d THEN f.tonnes ELSE
		(SELECT c.least + f.id * 7919 %% 1009 %% c.many FROM (VALUES %s) AS c (cargo, least, many) WHERE c.cargo = f.cargo) END)`, sim.MaxTonnes, strings.Join(legal, ", "))
}()

// cover is a trip as others see it until some moment, because something secret has
// changed it since then.
type cover struct {
	Until    int64         `json:"until"`
	Segments []SegmentView `json:"segments"`
	Detours  []DetourView  `json:"detours"`
	Extra    int64         `json:"extra"` // metres of the detours
}

// coverOf returns how others see a trip now, before something secret changes it. They go
// on seeing that until the vehicle stands still somewhere. If it stands now for another
// reason, that is the next time.
func (g *Game) coverOf(ctx context.Context, tx pgx.Tx, r running, now time.Time) (*cover, error) {
	var c *cover
	var detours []storedDetour
	var extra int64
	if err := tx.QueryRow(ctx, `SELECT t.cover, `+tripDetours+`, t.extra_meters FROM trip t WHERE t.id = $1`, r.id).Scan(&c, &detours, &extra); err != nil {
		return nil, err
	}
	if c != nil && c.Until > now.UnixMilli() {
		return c, nil
	}
	seen := seenByOthers(r.stages, detours, extra)
	for _, s := range seen.Segments {
		seen.Until = s.EndsAt
		if s.StartsAt > now.UnixMilli() && s.Kind != string(sim.Drive) && s.Kind != string(sim.Refuel) {
			seen.Until = s.StartsAt
			break
		}
	}
	return &seen, nil
}

// keep stores it. Nil changes nothing.
func (c *cover) keep(ctx context.Context, tx pgx.Tx, tripID int64) error {
	if c == nil {
		return nil
	}
	_, err := tx.Exec(ctx, `UPDATE trip SET cover = $2 WHERE id = $1`, tripID, c)
	return err
}

// storedDetour is one as the database gives it.
type storedDetour struct {
	DetourView
	Skips *skipped `json:"skips"` // null if everybody may see it
}

// seenByOthers hides all that is secret about the stages of a trip, and the roads that
// it takes because of that.
func seenByOthers(stages []SegmentView, detours []storedDetour, extra int64) cover {
	c := cover{Detours: []DetourView{}, Extra: extra}
	index := make([]int, len(detours))
	for i, d := range detours {
		if d.Skips != nil {
			c.Extra -= d.Meters
			continue
		}
		index[i] = len(c.Detours)
		c.Detours = append(c.Detours, d.DetourView)
	}
	list := make([]SegmentView, 0, len(stages)+1)
	for _, s := range stages {
		if s.Detour == nil || *s.Detour >= len(detours) {
			list = append(list, s)
			continue
		}
		d := detours[*s.Detour]
		if d.Skips == nil {
			s.Detour = &index[*s.Detour]
			list = append(list, s)
			continue
		}
		// It seems to be on the road of the leg, as fast as everybody. What the other road
		// takes longer is like a check at the end.
		length := d.Skips.ToMs - d.Skips.FromMs
		from, to, end := min(s.DriveFrom, length), min(s.DriveTo, length), s.EndsAt
		if s.DriveTo > s.DriveFrom {
			end = s.StartsAt + int64(math.Round(float64(s.EndsAt-s.StartsAt)*float64(to-from)/float64(s.DriveTo-s.DriveFrom)))
		}
		at := s
		at.Detour, at.DriveFrom, at.DriveTo, at.EndsAt = nil, d.Skips.FromMs+from, d.Skips.FromMs+to, end
		if at.EndsAt > at.StartsAt {
			list = append(list, at)
		}
		if end < s.EndsAt {
			at.Kind, at.StartsAt, at.EndsAt, at.DriveFrom = string(sim.Check), end, s.EndsAt, at.DriveTo
			list = append(list, at)
		}
	}
	c.Segments = asOthersSee(list)
	return c
}

// asOthersSee hides where the police stands from everybody but the owner of a truck.
// A truck that waits for another one seems to take a break at the rest area. If it was
// only weighed, it seems to drive on, and to stand a few minutes longer at its next
// stop. It changes the list.
func asOthersSee(stages []SegmentView) []SegmentView {
	is := func(i int, kind sim.SegmentKind) bool { return i < len(stages) && stages[i].Kind == string(kind) }
	list := make([]SegmentView, 0, len(stages))
	for i := 0; i < len(stages); i++ {
		s, last := stages[i], len(list)-1
		if !is(i, sim.Check) {
			if last >= 0 && is(i, sim.Drive) && list[last].Kind == s.Kind && list[last].Leg == s.Leg && list[last].Detour == nil && s.Detour == nil && list[last].DriveTo == s.DriveFrom {
				list[last].EndsAt, list[last].DriveTo = s.EndsAt, s.DriveTo // nothing was between them
			} else {
				list = append(list, s)
			}
			continue
		}
		isHelped := is(i+1, sim.UnloadRest)
		if isHelped {
			i++
		}
		switch {
		case isHelped && last >= 0 && list[last].Kind != string(sim.Drive) && list[last].Kind != string(sim.Refuel):
			list[last].EndsAt = stages[i].EndsAt // it stands there already
		case isHelped || last < 0: // nobody is weighed before the departure, but a mistake here would stop the map of all players
			list = append(list, SegmentView{Kind: string(sim.Break), Leg: s.Leg, StartsAt: s.StartsAt, EndsAt: stages[i].EndsAt, DriveFrom: s.DriveFrom, DriveTo: s.DriveTo, Stop: s.Stop})
		case i+1 < len(stages):
			earlier(stages[i+1:], s.EndsAt-s.StartsAt)
		default:
			list[last].EndsAt = s.EndsAt
		}
	}
	return list
}

// earlier lets all stages seem to be so much earlier until the vehicle stands still. It
// seems to stand there for longer. Filling up always takes the same time, so that cannot
// take longer, either.
func earlier(stages []SegmentView, by int64) {
	for i := range stages {
		s := &stages[i]
		s.StartsAt -= by
		if i == len(stages)-1 || s.Kind != string(sim.Drive) && s.Kind != string(sim.Refuel) {
			return
		}
		s.EndsAt -= by
	}
}

// movesInSecret looks at a trip that has just come to its next stage. If others may not
// know that something has begun or ended there, it returns the company.
func (g *Game) movesInSecret(ctx context.Context, tx pgx.Tx, p segmentEndPayload) (companyID int64, err error) {
	rows, err := tx.Query(ctx, `SELECT k.company_id, s.kind, s.kind = 'check' OR s.kind = 'drive' AND d.skips_from_ms IS NOT NULL
		FROM trip t JOIN truck k ON k.id = t.truck_id JOIN trip_segment s ON s.trip_id = t.id AND s.seq IN ($2, $2 + 1) LEFT JOIN trip_detour d ON d.trip_id = t.id AND d.seq = s.detour
		WHERE t.id = $1 AND t.state = 'active' ORDER BY s.seq`, p.TripID, p.Seq)
	if err != nil {
		return 0, err
	}
	type stage struct {
		Company  int64
		Kind     string
		IsSecret bool
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[stage])
	if err != nil || len(list) < 2 {
		return 0, err
	}
	if was, is := list[0], list[1]; is.IsSecret || was.IsSecret && (is.Kind == string(sim.Drive) || is.Kind == string(sim.UnloadRest)) {
		return is.Company, nil
	}
	return 0, nil
}
