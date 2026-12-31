package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Some stops are closed for some time. Everybody may know where, why and until when, so
// a new plan leaves them out. When one closes while a vehicle is on its way, the driver
// hears of it only if his plan leads there, or if something else makes him plan again.
// He hears of it at that moment and not before, so what has happened already stays as it
// was. A trip notes what its driver has heard, and that never changes: when somebody
// opens the stop again, those who have another plan keep it.

const (
	nextClosure  = "next_closure"  // closes a stop somewhere, and decides when the one after it does
	closureHits  = "closure_hits"  // a trip wants to go there
	closureAgain = "closure_again" // looks for trips once more, a moment later

	// lookLater is when nobody can still send away a vehicle with a plan from before a
	// stop has closed.
	lookLater = 15 * time.Second

	// nearCity is how far a stop is at most that an admin closes, in metres.
	nearCity = 50_000
)

type closurePayload struct {
	TripID    int64 `json:"tripId,omitempty"`
	ClosureID int64 `json:"closureId"`
}

// ClosureView is a closed stop as everybody sees it.
type ClosureView struct {
	ID       int64    `json:"id"`
	Stop     *StopRef `json:"stop"`
	Reason   string   `json:"reason"`
	OnlyFuel bool     `json:"onlyFuel"` // one can still take a break there
	StartsAt int64    `json:"startsAt"`
	EndsAt   int64    `json:"endsAt"`
	ByAdmin  bool     `json:"-"`
}

// shut is a closed stop that the driver of a trip knows of.
type shut struct {
	ID       int64      `json:"id"` // of the closure
	Stop     string     `json:"stop"`
	Reason   string     `json:"reason"`
	From     time.Time  `json:"from"`
	Until    time.Time  `json:"until"`
	OnlyFuel bool       `json:"onlyFuel"`
	Heard    *time.Time `json:"heard"` // on the way. Null if it was known at the departure.
}

func (x shut) isAt(t time.Time) bool { return !t.Before(x.From) && t.Before(x.Until) }

// openClosures has everything that is closed now, because every plan asks for it.
type openClosures struct {
	mu     sync.RWMutex
	byStop map[string][]shut
	news   int64
	// changed are the stops that have closed or opened, until those with a next load past
	// them have heard of it. See watchNextLoads.
	changed []string
}

// closureNews is a number that gets larger with every stop that closes, and with every
// one that somebody opens before its time. It is not the last id: of two that begin at
// the same moment, the one with the lower id can be there later.
const closureNews = `SELECT count(*) + count(opened_at) FROM closure`

// loadClosures reports whether there is something new.
func (g *Game) loadClosures(ctx context.Context) (isNew bool, err error) {
	var news int64
	if err := g.db.QueryRow(ctx, closureNews).Scan(&news); err != nil {
		return false, err
	}
	rows, err := g.db.Query(ctx, `SELECT `+shutColumns+` FROM closure WHERE ends_at > $1 ORDER BY id`, g.now())
	if err != nil {
		return false, err
	}
	list, err := pgx.CollectRows(rows, scanShut)
	if err != nil {
		return false, err
	}
	byStop := map[string][]shut{}
	for _, x := range list {
		byStop[x.Stop] = append(byStop[x.Stop], x)
	}
	g.shut.mu.Lock()
	defer g.shut.mu.Unlock()
	if news < g.shut.news {
		return false, nil // somebody else has read something newer in the meantime
	}
	if isNew = news > g.shut.news; isNew {
		g.shut.changed = append(g.shut.changed, g.shut.changes(byStop, g.now())...)
	}
	g.shut.byStop, g.shut.news = byStop, news
	if isNew {
		g.loadsChanged()
	}
	return isNew, nil
}

// changes compares a new list with the old one. A stop that opens at the time that
// everybody knew is no news.
func (o *openClosures) changes(byStop map[string][]shut, now time.Time) (stops []string) {
	isIn := func(list []shut, x shut) bool {
		return slices.ContainsFunc(list, func(y shut) bool { return x.ID == y.ID && x.Until.Equal(y.Until) })
	}
	for stop, list := range byStop {
		if slices.ContainsFunc(list, func(x shut) bool { return !isIn(o.byStop[stop], x) }) {
			stops = append(stops, stop)
		}
	}
	for stop, list := range o.byStop {
		if slices.ContainsFunc(list, func(x shut) bool { return x.Until.After(now) && !isIn(byStop[stop], x) }) {
			stops = append(stops, stop)
		}
	}
	return stops
}

func (o *openClosures) noteChanged(stops ...string) {
	o.mu.Lock()
	defer o.mu.Unlock()
	o.changed = append(o.changed, stops...)
}

// takeChanged returns the stops that have closed or opened since the last time.
func (o *openClosures) takeChanged() []string {
	o.mu.Lock()
	defer o.mu.Unlock()
	list := o.changed
	o.changed = nil
	return list
}

const shutColumns = `id, stop_id, reason, starts_at, ends_at, only_fuel`

func scanShut(row pgx.CollectableRow) (x shut, err error) {
	err = row.Scan(&x.ID, &x.Stop, &x.Reason, &x.From, &x.Until, &x.OnlyFuel)
	return x, err
}

// ClosureNews changes when a stop has closed, or was opened before its time. The page
// asks for the whole list then.
func (g *Game) ClosureNews() int64 {
	g.shut.mu.RLock()
	defer g.shut.mu.RUnlock()
	return g.shut.news
}

// Closures returns all stops that are closed now.
func (g *Game) Closures(ctx context.Context) ([]ClosureView, error) {
	rows, err := g.db.Query(ctx, `SELECT `+shutColumns+`, by_admin FROM closure WHERE ends_at > $1 ORDER BY id`, g.now())
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v ClosureView, err error) {
		var x shut
		if err := row.Scan(&x.ID, &x.Stop, &x.Reason, &x.From, &x.Until, &x.OnlyFuel, &v.ByAdmin); err != nil {
			return v, err
		}
		return x.view(v.ByAdmin), nil
	})
	// A newer map does not have every stop any more.
	return slices.DeleteFunc(list, func(v ClosureView) bool { return v.Stop == nil }), err
}

func (x shut) view(byAdmin bool) ClosureView {
	return ClosureView{x.ID, stopRef(x.Stop), x.Reason, x.OnlyFuel, x.From.UnixMilli(), x.Until.UnixMilli(), byAdmin}
}

// shutOn returns the stops on some roads that are closed now. It never returns nil.
func (g *Game) shutOn(legs []leg) []shut {
	g.shut.mu.RLock()
	defer g.shut.mu.RUnlock()
	now, list := g.now(), []shut{}
	if len(g.shut.byStop) == 0 {
		return list
	}
	for _, l := range legs {
		for _, s := range l.Stops {
			for _, x := range g.shut.byStop[s.ID] {
				if x.Until.After(now) && !knows(list, x.ID) {
					list = append(list, x)
				}
			}
		}
	}
	return list
}

func knows(list []shut, id int64) bool {
	return slices.ContainsFunc(list, func(x shut) bool { return x.ID == id })
}

// closedOn returns what closed on the road of a trip since it began, without what its
// driver knows already.
func closedOn(ctx context.Context, q querier, f facts, departed time.Time) ([]shut, error) {
	var ids []string
	for _, l := range f.Legs {
		for _, s := range l.Stops {
			ids = append(ids, s.ID)
		}
	}
	if len(ids) == 0 {
		return nil, nil
	}
	rows, err := q.Query(ctx, `SELECT `+shutColumns+` FROM closure WHERE ends_at > $1 AND stop_id = ANY ($2) ORDER BY id`, departed, ids)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, scanShut)
	return slices.DeleteFunc(list, func(x shut) bool { return knows(f.Shut, x.ID) }), err
}

// close puts the closed stops into the legs of a trip, as the driver knows them.
func (g *Game) close(p plan, work []sim.Leg) {
	departs := g.clock.Game(p.departs)
	for _, x := range p.shut {
		s := sim.Shut{From: g.clock.Game(x.From).Sub(departs), Until: g.clock.Game(x.Until).Sub(departs), OnlyFuel: x.OnlyFuel}
		if x.Heard != nil {
			s.Heard = g.clock.Game(*x.Heard).Sub(departs)
		}
		if s.Until <= 0 {
			continue // open again before the departure
		}
		for i, l := range p.legs {
			for n, stop := range l.Stops {
				if stop.ID == x.Stop {
					s.Stop = n + 1
					work[i].Shut = append(work[i].Shut, s)
				}
			}
		}
	}
}

// isShut reports whether there will be no fuel at a stop at some moment, as far as the
// driver knows.
func (p plan) isShut(stop string, at time.Time) bool {
	return slices.ContainsFunc(p.shut, func(x shut) bool { return x.Stop == stop && x.isAt(at) })
}

// again works out a trip on the road with what happens to it at some moment. The driver
// hears then of every stop on his road that is closed. If there is no fuel any more
// where he wanted to fill up, he takes another station.
func (g *Game) again(r running, list []happening, by time.Time) (facts, plan) {
	f := r.facts
	for _, x := range r.closed {
		if x.isAt(by) && !knows(f.Shut, x.ID) {
			x.Heard = &by
			f.Shut = append(slices.Clip(f.Shut), x)
		}
	}
	p := g.withHappenings(f, r.departed, list)
	for range 5 { // when the vehicle gets there, that one can be closed, too
		next := g.nextPump(p, by)
		if next == nil {
			break
		}
		fuel := *f.Fuel
		fuel.Moves = append(slices.Clip(fuel.Moves), fuelMove{by, *next})
		f.Fuel = &fuel
		p = g.withHappenings(f, r.departed, list)
	}
	return f, p
}

// nextPump returns where the driver of a trip on the road can fill up instead, if the
// station where he wants to is closed when he gets there, or if he goes around it and the
// tank is not enough without it. That is the next open one after it that he reaches with
// what is in the tank, or else the last one before it. It costs what it costs now. Nil
// means that there is nothing to change, or no other one.
func (g *Game) nextPump(p plan, by time.Time) *fuelStop {
	if p.fuel == nil || p.fuel.Stop == nil || p.filled != nil {
		return nil
	}
	s := *p.fuel.last()
	if s.Leg >= len(p.legs) {
		return nil // the player has stopped it before that
	}
	i := slices.IndexFunc(p.legs[s.Leg].Stops, func(x roadStop) bool { return x.ID == s.At && x.In == 0 })
	if i < 0 {
		return nil
	}
	place := ms(p.legs[s.Leg].Stops[i].At)
	if at, comes := g.leaves(p, s.Leg, place); comes && (at.Before(by) || !p.isShut(s.At, at)) || !comes && (!p.goesAround(s.Leg, place) || p.use().IsEnough()) {
		return nil
	}
	var next *fuelStop
	for _, x := range g.pumps(p, by) {
		if x.at == inTheCity || x.at == inTheYard || x.at == whereItIs {
			continue // where the trip has begun
		}
		if at, ok := g.leaves(p, x.Leg, x.At); !ok || !at.After(by) {
			continue // behind the vehicle, or on a part of the road that it skips
		}
		ml := p.amountAt(x, s.Amount)
		if ml <= 0 {
			continue
		}
		next = &fuelStop{At: x.at, Leg: x.Leg, Price: x.Price, Amount: s.Amount, Ml: ml, TakesMs: s.TakesMs}
		if x.Leg > s.Leg || x.Leg == s.Leg && x.At > place {
			break
		}
	}
	return next
}

// goesAround reports whether the way around a trouble or a check skips a point of a leg.
func (p plan) goesAround(legNo int, at time.Duration) bool {
	return slices.ContainsFunc(p.happenings, func(h happening) bool {
		return h.leg == legNo && h.choice == goAround && h.around != nil && h.around.RoadID != 0 && ms(h.around.AtMs) < at && at < ms(h.around.BackMs)
	})
}

// scheduleClosure decides when the next stop closes. A new world and one from before begin
// without any closed stop.
func (g *Game) scheduleClosure(ctx context.Context, tx pgx.Tx) error {
	all, withFuel := g.stopsForTrucks(), 0
	for _, s := range all {
		if s.Fuel {
			withFuel++
		}
	}
	pause := time.Duration(g.rng.ExpFloat64() * float64(sim.PauseBetweenClosures(len(all), withFuel)))
	at := g.now().Add(g.clock.Real(min(max(pause, time.Minute), 12*time.Hour)))
	return schedule(ctx, tx, at, nextClosure, nextTroublePayload{at.UnixMilli()})
}

// forTrucks are the stops that chance can close.
var forTrucks = sync.OnceValue(func() (list []stops.Stop) {
	for _, s := range stops.All() {
		if s.Trucks {
			list = append(list, s)
		}
	}
	return list
})

// stopsForTrucks leaves out those behind a closed border.
func (g *Game) stopsForTrucks() []stops.Stop {
	return slices.DeleteFunc(slices.Clone(forTrucks()), func(s stops.Stop) bool { return g.IsStopBehind(s.ID) })
}

// beginNextClosure closes a stop somewhere. It reports whether it has found one.
func (g *Game) beginNextClosure(ctx context.Context, tx pgx.Tx) (bool, error) {
	if err := g.scheduleClosure(ctx, tx); err != nil || !g.chances {
		return false, err
	}
	closed, err := closedNow(ctx, tx, g.now())
	if err != nil {
		return false, err
	}
	all := g.stopsForTrucks()
	for range 30 {
		why, lasts := sim.PickClosing(g.rng)
		s := all[g.rng.IntN(len(all))]
		if _, isClosed := closed[s.ID]; isClosed || why.OnlyFuel && !s.Fuel {
			continue
		}
		if !why.OnlyFuel {
			if ok, err := hasOthers(ctx, tx, s.ID, closed); err != nil {
				return false, err
			} else if !ok {
				continue
			}
		}
		id, err := g.beginClosure(ctx, tx, why, s.ID, lasts, false)
		return id != 0, err
	}
	return false, nil
}

// closedNow has all stops that are closed, and whether one can take a break there.
func closedNow(ctx context.Context, q querier, now time.Time) (map[string]bool, error) {
	rows, err := q.Query(ctx, `SELECT stop_id, bool_and(only_fuel) FROM closure WHERE ends_at > $1 GROUP BY stop_id`, now)
	if err != nil {
		return nil, err
	}
	closed := map[string]bool{}
	var id string
	var onlyFuel bool
	_, err = pgx.ForEachRow(rows, []any{&id, &onlyFuel}, func() error { closed[id] = onlyFuel; return nil })
	return closed, err
}

// hasOthers reports whether every road that passes a stop still has another place soon
// before or after it, when that one is closed, too. A road begins and ends at a place.
func hasOthers(ctx context.Context, q querier, stopID string, closed map[string]bool) (bool, error) {
	rows, err := q.Query(ctx, `SELECT drive_ms, stops FROM route_cache WHERE jsonb_path_query_array(stops, '$[*].id') @> jsonb_build_array($1::text) AND from_place IS NOT NULL AND NOT is_replaced`, stopID)
	if err != nil {
		return false, err
	}
	var drive int64
	var list []roadStop
	ok := true
	_, err = pgx.ForEachRow(rows, []any{&drive, &list}, func() error {
		ok = ok && !leavesGap(ms(drive), list, stopID, closed)
		list = nil
		return nil
	})
	return ok, err
}

func leavesGap(drive time.Duration, list []roadStop, stopID string, closed map[string]bool) bool {
	last, passes := time.Duration(0), false
	for _, s := range list { // in the order of the road
		onlyFuel, isClosed := closed[s.ID]
		if s.ID == stopID {
			passes = true
		}
		if s.ID == stopID || isClosed && !onlyFuel {
			continue
		}
		if passes && ms(s.At)-last > sim.WithoutPlace {
			return true
		}
		last, passes = ms(s.At), false
	}
	return passes && drive-last > sim.WithoutPlace
}

// beginClosure closes a stop, unless it is closed already, and returns 0 then. Every trip
// that wants to go there gets an event of its own.
func (g *Game) beginClosure(ctx context.Context, tx pgx.Tx, why sim.Closing, stopID string, lasts time.Duration, byAdmin bool) (id int64, err error) {
	// Somebody else could close the same one at the same moment, and nobody would see that.
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock(hashtextextended('closure ' || $1, 0))`, stopID); err != nil {
		return 0, err
	}
	now := g.now()
	err = tx.QueryRow(ctx, `INSERT INTO closure (stop_id, reason, only_fuel, starts_at, ends_at, by_admin) SELECT $1, $2, $3, $4, $5, $6
		WHERE NOT EXISTS (SELECT FROM closure WHERE stop_id = $1 AND ends_at > $4) RETURNING id`,
		stopID, why.ID, why.OnlyFuel, now, now.Add(g.clock.Real(lasts)).Truncate(time.Millisecond), byAdmin).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	if err := g.tellWhoGoesThere(ctx, tx, id); err != nil {
		return 0, err
	}
	// Somebody may be sending a vehicle away at this moment, who does not know yet.
	return id, schedule(ctx, tx, now.Add(lookLater), closureAgain, closurePayload{ClosureID: id})
}

// tellWhoGoesThere makes an event for each trip on the road that still wants to stand at
// a closed stop, or to fill up there.
func (g *Game) tellWhoGoesThere(ctx context.Context, tx pgx.Tx, closureID int64) error {
	rows, err := tx.Query(ctx, `SELECT DISTINCT t.id FROM closure c JOIN trip_segment s ON s.stop_id = c.stop_id AND s.starts_at > $2 AND s.starts_at < c.ends_at AND (s.kind = 'refuel' OR NOT c.only_fuel)
		JOIN trip t ON t.id = s.trip_id AND t.state = 'active' AND t.plan IS NOT NULL WHERE c.id = $1 AND c.ends_at > $2 ORDER BY t.id`, closureID, g.now())
	if err != nil {
		return err
	}
	trips, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, trip := range trips {
		if err := schedule(ctx, tx, g.now(), closureHits, closurePayload{trip, closureID}); err != nil {
			return err
		}
	}
	return nil
}

// checkPlaces makes an event for a trip that has just begun if it goes to a stop that
// another server has closed a moment ago.
func (g *Game) checkPlaces(ctx context.Context, tx pgx.Tx, tripID int64, p plan) error {
	var ids []string
	for _, s := range p.segments {
		if id := p.stopOf(s); id != "" && !slices.Contains(ids, id) {
			ids = append(ids, id)
		}
	}
	if len(ids) == 0 {
		return nil
	}
	known := []int64{}
	for _, x := range p.shut {
		known = append(known, x.ID)
	}
	rows, err := tx.Query(ctx, `SELECT id FROM closure WHERE ends_at > $1 AND stop_id = ANY ($2) AND NOT id = ANY ($3) ORDER BY id`, g.now(), ids, known)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range list {
		if err := schedule(ctx, tx, g.now(), closureHits, closurePayload{tripID, id}); err != nil {
			return err
		}
	}
	return nil
}

// meetClosure lets the driver of a trip hear that a stop is closed where he wants to go.
func (g *Game) meetClosure(ctx context.Context, tx pgx.Tx, e closurePayload) (changed int64, err error) {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	now := g.now()
	i := slices.IndexFunc(r.closed, func(x shut) bool { return x.ID == e.ClosureID })
	if i < 0 || !r.closed[i].isAt(now) {
		return 0, nil // the driver knows, or it is open again
	}
	if _, p := g.again(r, r.plan.happenings, now); slices.Equal(p.segments, r.plan.segments) {
		return 0, nil // nothing changes for this one
	}
	return g.change(ctx, tx, r, now, func(pgx.Tx) error { return nil })
}

// writeAboutClosed lets the driver tell that he has another plan because a stop is
// closed: if he fills up somewhere else, or if he takes a break much earlier.
func (g *Game) writeAboutClosed(ctx context.Context, tx pgx.Tx, r running, p plan, by time.Time) error {
	if len(p.shut) == 0 || r.driverID == nil {
		return nil
	}
	pauses := func(p plan) (list []sim.Segment) {
		for _, s := range p.segments {
			if s.Kind == sim.Break || s.Kind == sim.Rest {
				list = append(list, s)
			}
		}
		return list
	}
	isAhead := func(s sim.Segment) bool { return !r.departed.Add(g.clock.Real(s.Start)).Before(by) }
	was, is := pauses(r.plan), pauses(p)
	for _, x := range p.shut {
		var where *sim.Segment // that has changed
		for i, s := range was {
			if r.plan.stopOf(s) == x.Stop && !x.OnlyFuel && isAhead(s) && i < len(is) && p.stopOf(is[i]) != x.Stop && s.Start-is[i].Start > sim.MuchEarlier {
				where = &was[i]
				break
			}
		}
		if f := r.plan.filled; f != nil && f.At == x.Stop && (p.filled == nil || p.filled.At != x.Stop) {
			if i := slices.IndexFunc(r.plan.segments, func(s sim.Segment) bool { return s.Kind == sim.Refuel }); isAhead(r.plan.segments[i]) {
				where = &r.plan.segments[i]
			}
		}
		if where == nil {
			continue
		}
		var id int64
		err := tx.QueryRow(ctx, `INSERT INTO incident (trip_id, kind, cause, closure_id, leg, at_ms, happened_at, hold_ms) VALUES ($1, 'closed', $2, $3, $4, $5, $6, 0)
			ON CONFLICT (trip_id, closure_id) DO NOTHING RETURNING id`, r.id, x.Reason, x.ID, where.Leg, where.DriveFrom.Milliseconds(), by).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		} else if err != nil {
			return err
		}
		if err := g.write(ctx, tx, r, id, story.Closed+x.Reason, nearStop(x.Stop), by, by); err != nil {
			return err
		}
	}
	return nil
}

// ClosingReasons are all that an admin can choose.
func ClosingReasons() (list []string) {
	for _, c := range sim.Closings {
		list = append(list, c.ID)
	}
	return list
}

// StartClosure closes a busy stop near a city, also if there is no other one near it.
// The function also runs in the same transaction.
func (g *Game) StartClosure(ctx context.Context, reason, city string, hours int, also func(tx pgx.Tx, c ClosureView) error) error {
	t := g.atlas[city]
	n := slices.IndexFunc(sim.Closings, func(c sim.Closing) bool { return c.ID == reason })
	switch {
	case n < 0:
		return Invalid("choose a reason from the list")
	case t == nil:
		return fmt.Errorf("city: %w", ErrNotFound)
	case g.isBehind(city):
		return ErrBorder
	case hours < 1 || hours > sim.ClosureHours:
		return Invalid(fmt.Sprintf("it can last from 1 to %d game hours", sim.ClosureHours))
	}
	why := sim.Closings[n]
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		// The busiest of the places that are on roads from and to this city, and near it.
		rows, err := tx.Query(ctx, `SELECT stop FROM route_cache, unnest(stop_ids) AS stop WHERE (from_city = $1 OR to_city = $1) AND from_place IS NOT NULL AND NOT is_replaced
			AND NOT EXISTS (SELECT FROM closure WHERE stop_id = stop AND ends_at > $2) GROUP BY stop ORDER BY count(*) DESC, stop`, city, g.now())
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		for _, id := range ids {
			s, ok := stops.ByID(id)
			if !ok || !s.Trucks || why.OnlyFuel && !s.Fuel || routing.Distance(routing.LonLat{Lon: s.Lon, Lat: s.Lat}, routing.LonLat{Lon: t.lon, Lat: t.lat}) >= nearCity {
				continue
			}
			closure, err := g.beginClosure(ctx, tx, why, id, time.Duration(hours)*time.Hour, true)
			if err != nil {
				return err
			}
			if closure != 0 { // or somebody has closed it at this moment
				return also(tx, ClosureView{ID: closure, Stop: stopRef(id), Reason: reason})
			}
		}
		return Invalid("no road near this city has an open stop for it now")
	})
	return g.closuresChanged(ctx, err)
}

// EndClosure opens a stop before its time. Trips that have another plan already keep it.
func (g *Game) EndClosure(ctx context.Context, id int64, also func(tx pgx.Tx, c ClosureView) error) error {
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		c := ClosureView{ID: id}
		var stop string
		err := tx.QueryRow(ctx, `UPDATE closure SET ends_at = greatest($2, starts_at), opened_at = $2 WHERE id = $1 AND ends_at > $2 RETURNING reason, stop_id`, id, g.now()).Scan(&c.Reason, &stop)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrEventEnded
		} else if err != nil {
			return err
		}
		c.Stop = stopRef(stop)
		return also(tx, c)
	})
	return g.closuresChanged(ctx, err)
}

// closuresChanged tells everybody after a command has worked.
func (g *Game) closuresChanged(ctx context.Context, err error) error {
	if err != nil {
		return err
	}
	if _, err := g.loadClosures(ctx); err != nil {
		return err
	}
	g.OnTruckChange(0)
	g.wakeWorker()
	return nil
}

// refreshClosures finds what another server on the same database has closed or opened.
func (g *Game) refreshClosures(ctx context.Context) {
	isNew, err := g.loadClosures(ctx)
	if err != nil {
		if ctx.Err() == nil {
			slog.Warn("load the closed stops", "error", err)
		}
		return
	}
	if isNew {
		g.OnTruckChange(0)
	}
}
