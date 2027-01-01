package game

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Trouble is on the road at a real place, where everybody sees it and everybody
// who comes by has to wait. It stands next to a rest area or somewhere between two of
// them, see spots.go. A breakdown stops only one vehicle. What will happen later is
// secret: it is only in the events that wait.

const (
	nextTrouble = "next_trouble" // starts one somewhere, and decides when the one after it comes
	troubleHits = "trouble_hits" // a trip will come by
	troubleOver = "trouble_over" // an admin has ended it earlier
	breakDown   = "break_down"

	// mostTrouble is how many there can be at once by chance.
	mostTrouble = 9
)

type nextTroublePayload struct {
	At int64 `json:"at"`
}

type troublePayload struct {
	TripID    int64 `json:"tripId"`
	TroubleID int64 `json:"troubleId"`
}

type breakDownPayload struct {
	TripID int64  `json:"tripId"`
	Leg    int    `json:"leg"`
	AtMs   int64  `json:"at"`
	Cause  string `json:"cause"`
}

// TroubleView is trouble on the road as everybody sees it.
type TroubleView struct {
	ID           int64   `json:"id"`
	Kind         string  `json:"kind"`
	Lon          float64 `json:"lon"`
	Lat          float64 `json:"lat"`
	Near         string  `json:"near"`
	StartsAt     int64   `json:"startsAt"`
	EndsAt       int64   `json:"endsAt"`
	DelayMinutes int     `json:"delayMinutes"` // of the game
	ByAdmin      bool    `json:"-"`

	spot
	starts, ends time.Time
	delay        time.Duration
}

// openTrouble has everything that is on the roads now, because every plan asks
// for it.
type openTrouble struct {
	mu   sync.RWMutex
	list []TroubleView
}

func (g *Game) loadTrouble(ctx context.Context) error {
	rows, err := g.db.Query(ctx, `SELECT `+troubleColumns+` FROM trouble WHERE ends_at > $1 AND kind <> $2 ORDER BY id`, g.now(), WeightCheck)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, scanTrouble)
	if err != nil {
		return err
	}
	g.roads.mu.Lock()
	defer g.roads.mu.Unlock()
	g.roads.list = list
	return nil
}

const troubleColumns = `id, kind, stop_id, coalesce(next_stop_id, ''), coalesce(share, 0), coalesce(between_ms, 0), lon, lat, near, starts_at, ends_at, delay_ms, by_admin`

func scanTrouble(row pgx.CollectableRow) (t TroubleView, err error) {
	var delay, between int64
	var near *string
	s := &t.spot
	err = row.Scan(&t.ID, &t.Kind, &s.stop, &s.next, &s.share, &between, &s.lon, &s.lat, &near, &t.starts, &t.ends, &delay, &t.ByAdmin)
	t.StartsAt, t.EndsAt, t.delay, t.DelayMinutes = t.starts.UnixMilli(), t.ends.UnixMilli(), ms(delay), int(ms(delay).Minutes())
	if s.between = ms(between); near != nil {
		s.near = *near
	} else if x, ok := stops.ByID(s.stop); ok {
		s.near = x.Near
	}
	t.Lon, t.Lat, t.Near = s.lon, s.lat, s.near
	return t, err
}

func troubleByID(ctx context.Context, q querier, id int64) (TroubleView, error) {
	rows, err := q.Query(ctx, `SELECT `+troubleColumns+` FROM trouble WHERE id = $1`, id)
	if err != nil {
		return TroubleView{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanTrouble)
}

// Trouble returns what is on the roads now, as everybody may see it.
func (g *Game) Trouble() []TroubleView {
	g.roads.mu.RLock()
	defer g.roads.mu.RUnlock()
	now, list := g.now(), []TroubleView{}
	for _, t := range g.roads.list {
		if t.ends.After(now) {
			list = append(list, t)
		}
	}
	return list
}

// troubleOn returns the trouble that some roads pass. Whether a vehicle comes by
// while it is there depends on the plan. It never returns nil.
func (g *Game) troubleOn(v sim.VehicleType, legs []leg) []happening {
	list := []happening{}
	for _, t := range g.Trouble() {
		for i, l := range legs {
			for _, at := range t.spot.on(l, v) {
				list = append(list, t.on(i, at))
			}
		}
	}
	return list
}

func (t TroubleView) on(leg int, at time.Duration) happening {
	return happening{kind: trouble, cause: t.Kind, trouble: t.ID, leg: leg, at: at, hold: t.delay, from: t.starts, until: t.ends}
}

// startTrouble makes sure that trouble comes and goes, if chance may decide that.
func (g *Game) startTrouble(ctx context.Context) error {
	if err := g.loadTrouble(ctx); err != nil {
		return err
	}
	if _, err := g.loadClosures(ctx); err != nil {
		return err
	}
	g.shut.takeChanged() // whoever connects from now on sees these already
	if !g.chances {
		return nil
	}
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		// Only one at a time, also when two servers start together. Each event makes the
		// next one, so two of a kind would go on for ever, and there would be twice as many.
		// Before version 0.13.0, that was possible.
		if _, err := tx.Exec(ctx, `SELECT FROM world FOR NO KEY UPDATE`); err != nil {
			return err
		}
		for _, chain := range []struct {
			kind  string
			start func(context.Context, pgx.Tx) error
		}{{nextTrouble, g.scheduleTrouble}, {nextCheck, g.scheduleCheck}, {nextClosure, g.scheduleClosure}, {nextAd, g.startAds}, {nextFinds, g.startFinds}} {
			if _, err := tx.Exec(ctx, `DELETE FROM game_event WHERE kind = $1 AND done_at IS NULL
				AND id <> (SELECT id FROM game_event WHERE kind = $1 AND done_at IS NULL ORDER BY run_at, id LIMIT 1)`, chain.kind); err != nil {
				return err
			}
			var waits bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM game_event WHERE kind = $1 AND done_at IS NULL)`, chain.kind).Scan(&waits); err != nil {
				return err
			}
			if !waits {
				if err := chain.start(ctx, tx); err != nil {
					return err
				}
			}
		}
		return nil
	})
}

// scheduleTrouble decides when the next one comes somewhere.
func (g *Game) scheduleTrouble(ctx context.Context, tx pgx.Tx) error {
	hours, weights := 0.0, 0.0
	for _, t := range sim.Troubles {
		hours, weights = hours+float64(t.Often*(t.Hours[0]+t.Hours[1]))/2, weights+float64(t.Often)
	}
	pause := time.Duration(g.rng.ExpFloat64() * hours / weights / sim.TroublesAtOnce * float64(time.Hour))
	at := g.now().Add(g.clock.Real(min(max(pause, 10*time.Minute), 12*time.Hour)))
	return schedule(ctx, tx, at, nextTrouble, nextTroublePayload{at.UnixMilli()})
}

func (g *Game) beginNextTrouble(ctx context.Context, tx pgx.Tx) error {
	if err := g.scheduleTrouble(ctx, tx); err != nil || !g.chances {
		return err
	}
	s, ok, err := g.busySpot(ctx, tx)
	if err != nil || !ok {
		return err
	}
	return g.beginByChance(ctx, tx, s)
}

// canHaveTrouble says whether every road that passes a stop knows it. The others
// are left out where there are many.
func canHaveTrouble(id string) bool {
	s, ok := stops.ByID(id)
	return ok && s.Trucks && (s.Kind == "services" || s.Kind == "rest_area")
}

func (g *Game) beginByChance(ctx context.Context, tx pgx.Tx, s spot) error {
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM trouble WHERE ends_at > $1 AND kind <> $2`, g.now(), WeightCheck).Scan(&open); err != nil || open >= mostTrouble {
		return err
	}
	t := pickTrouble(g.rng)
	between := func(r [2]int) int { return r[0] + g.rng.IntN(r[1]-r[0]+1) }
	_, err := g.beginAt(ctx, tx, t.ID, s, time.Duration(between(t.Hours))*time.Hour, time.Duration(between(t.Minutes))*time.Minute, false)
	return err
}

func pickTrouble(rng *rand.Rand) sim.Trouble {
	sum := 0
	for _, t := range sim.Troubles {
		sum += t.Often
	}
	n := rng.IntN(sum)
	for _, t := range sim.Troubles {
		if n -= t.Often; n < 0 {
			return t
		}
	}
	return sim.Troubles[0]
}

// beginTrouble puts trouble on the road next to a stop.
func (g *Game) beginTrouble(ctx context.Context, tx pgx.Tx, kind, stopID string, lasts, delay time.Duration, byAdmin bool) (id int64, err error) {
	s, ok := atStop(stopID)
	if !ok {
		return 0, fmt.Errorf("stop: %w", ErrNotFound)
	}
	return g.beginAt(ctx, tx, kind, s, lasts, delay, byAdmin)
}

// beginAt puts trouble somewhere on the road, unless there is some already on the same
// stretch. Every trip that will come by gets an event of its own.
func (g *Game) beginAt(ctx context.Context, tx pgx.Tx, kind string, s spot, lasts, delay time.Duration, byAdmin bool) (id int64, err error) {
	now := g.now()
	var next, near *string
	var share *float64
	var between *int64
	if s.next != "" {
		next, near, share, between = &s.next, &s.near, &s.share, new(s.between.Milliseconds())
	}
	err = tx.QueryRow(ctx, `INSERT INTO trouble (kind, stop_id, lon, lat, starts_at, ends_at, delay_ms, by_admin, next_stop_id, share, between_ms, near) SELECT $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12
		WHERE NOT EXISTS (SELECT FROM trouble WHERE stop_id = $2 AND next_stop_id IS NOT DISTINCT FROM $9 AND ends_at > $5) RETURNING id`,
		kind, s.stop, s.lon, s.lat, now, now.Add(g.clock.Real(lasts)).Truncate(time.Millisecond), delay.Milliseconds(), byAdmin, next, share, between, near).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	if kind == WeightCheck {
		return id, g.tellTrips(ctx, tx, checkAhead, id, passesCheck)
	}
	return id, g.tellTrips(ctx, tx, troubleHits, id, `EXISTS (SELECT FROM trip_leg l JOIN route_cache r ON r.id = l.route_id
		WHERE l.trip_id = t.id AND r.stop_ids @> (SELECT array_remove(ARRAY[stop_id, next_stop_id], NULL) FROM trouble WHERE id = $1))`)
}

// tellTrips makes an event for each trip on the road that has to do with a
// trouble, so that each one has a transaction of its own.
func (g *Game) tellTrips(ctx context.Context, tx pgx.Tx, kind string, troubleID int64, which string) error {
	rows, err := tx.Query(ctx, `SELECT t.id FROM trip t WHERE t.state = 'active' AND t.plan IS NOT NULL AND `+which+` ORDER BY t.id`, troubleID)
	if err != nil {
		return err
	}
	trips, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, trip := range trips {
		if err := schedule(ctx, tx, g.now(), kind, troublePayload{trip, troubleID}); err != nil {
			return err
		}
	}
	return nil
}

// setOut decides in secret what will happen to a trip that has just begun, and
// tells the player about the trouble that it will meet for sure.
func (g *Game) setOut(ctx context.Context, tx pgx.Tx, companyID, truckID, tripID int64, p plan) error {
	r := running{id: tripID, truckID: truckID, companyID: companyID, driverID: p.driverID, departed: p.departs, plan: p}
	for i, h := range p.happenings {
		if h.kind != trouble {
			continue
		}
		if err := g.addTrouble(ctx, tx, r, h, g.meets(p, i)); err != nil {
			return err
		}
	}
	if err := g.checkPlaces(ctx, tx, tripID, p); err != nil {
		return err
	}
	if p.freight != nil && p.freight.isTraining {
		return nil
	}
	if err := g.meetChecks(ctx, tx, tripID, p); err != nil || !g.chances {
		return err
	}
	var drive time.Duration
	for _, l := range p.legs {
		drive += ms(l.DriveMs)
	}
	b, at, ok := sim.PickBreakdownIn(g.rng, drive, g.betweenBreakdowns())
	if ok && p.protection > 0 && sim.Workshop.Level(p.protection).IsAvoided(g.own) {
		ok = false // because of the last service, and nobody ever learns that
	}
	if ok && p.care != nil && p.wear().IsSpared(g.worn) {
		ok = false // because of good parts, and nobody learns that either
	}
	if !ok && p.care != nil {
		b, at, ok = sim.PickWornBreakdownIn(g.worn, p.wear(), drive, g.betweenBreakdowns())
	}
	if ok {
		n := 0
		for at >= ms(p.legs[n].DriveMs) {
			at, n = at-ms(p.legs[n].DriveMs), n+1
		}
		if when, _, ok := g.when(p, n, at); ok {
			if err := schedule(ctx, tx, when, breakDown, breakDownPayload{tripID, n, at.Milliseconds(), b.ID}); err != nil {
				return err
			}
		}
	}
	return nil
}

// meets reports whether a plan has a stage in which the vehicle stands still for
// one of its happenings.
func (g *Game) meets(p plan, i int) bool {
	return slices.ContainsFunc(p.segments, func(s sim.Segment) bool { return s.Hold > 0 && p.firstOf[s.Leg]+s.Hold-1 == i })
}

// addTrouble notes that there is trouble on the road of a trip. The driver writes
// only if it will still be there. If something else brings the vehicle there
// earlier, it waits without a question.
func (g *Game) addTrouble(ctx context.Context, tx pgx.Tx, r running, h happening, meets bool) error {
	now := g.now()
	var id int64
	err := tx.QueryRow(ctx, `INSERT INTO incident (trip_id, kind, cause, trouble_id, leg, at_ms, happened_at, hold_ms) VALUES ($1, 'trouble', $2, $3, $4, $5, $6, $7)
		ON CONFLICT DO NOTHING RETURNING id`, r.id, h.cause, h.trouble, h.leg, h.at.Milliseconds(), now, h.hold.Milliseconds()).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) || err == nil && !meets {
		return nil
	} else if err != nil {
		return err
	}
	until, _, ok := g.when(r.plan, h.leg, h.at)
	if !ok {
		until = now
	}
	t, err := troubleByID(ctx, tx, h.trouble)
	if err != nil {
		return err
	}
	if err := g.write(ctx, tx, r, id, h.cause, cmp.Or(t.Near, "here"), now, until); err != nil {
		return err
	}
	g.lookAround()
	return nil
}

func nearStop(id string) string {
	if s, ok := stops.ByID(id); ok && s.Near != "" {
		return s.Near
	}
	return "here"
}

// write lets the driver of a trip send a message about an incident.
func (g *Game) write(ctx context.Context, tx pgx.Tx, r running, incident int64, cause, near string, at, until time.Time) error {
	if r.driverID == nil {
		return nil
	}
	_, err := tx.Exec(ctx, `INSERT INTO driver_message (company_id, incident_id, truck_id, driver_id, at, until, near, text) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		r.companyID, incident, r.truckID, *r.driverID, at, until, near, story.FromTheRoad(g.rng, cause, near, sim.TruckTonnes+r.facts.Tonnes))
	return err
}

// hit lets a trip on the road meet a trouble that has just begun.
func (g *Game) hit(ctx context.Context, tx pgx.Tx, e troublePayload) (changed int64, err error) {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	t, err := troubleByID(ctx, tx, e.TroubleID)
	if err != nil {
		return 0, err
	}
	for i, l := range r.plan.legs {
		for _, place := range t.spot.on(l, r.plan.vehicle) {
			// Only what is still in front of the vehicle, and really passes it.
			at, point, ok := g.when(r.plan, i, place)
			if !ok || point != place || !at.After(g.now()) {
				continue
			}
			return g.change(ctx, tx, r, g.now(), func(tx pgx.Tx) error { return g.addTrouble(ctx, tx, r, t.on(i, place), at.Before(t.ends)) })
		}
	}
	return 0, nil
}

// goOn works out a trip again after an admin has ended a trouble. That counts from that
// moment, although the server gets here a little later: a vehicle that has come there since then
// has not waited. One that waited already goes on as planned.
func (g *Game) goOn(ctx context.Context, tx pgx.Tx, e troublePayload) (changed int64, err error) {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	t, err := troubleByID(ctx, tx, e.TroubleID)
	if err != nil {
		return 0, err
	}
	by := t.ends
	if s, ok := r.now(); ok && r.current > 0 && s.StartsAt > by.UnixMilli() {
		by = time.UnixMilli(s.StartsAt)
	}
	if now := g.now(); by.After(now) {
		by = now
	}
	if _, err := g.replan(ctx, tx, r, by); errors.Is(err, errPast) {
		slog.Warn("a trip goes on as planned, although its trouble is over", "reason", err)
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	return r.truckID, nil
}

// breakVehicle lets a vehicle stand still with a defect. The plan counts at once
// with what happens if nobody answers, so the arrival can only get earlier.
func (g *Game) breakVehicle(ctx context.Context, tx pgx.Tx, e breakDownPayload) (changed int64, err error) {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		// It can have begun to wait in this very moment, see arriveAtStop.
		_, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $2, $3, $4 FROM trip WHERE id = $1 AND state = 'paused'`, e.TripID, afterTheWait(g.now()), breakDown, e)
		return 0, err
	} else if err != nil {
		return 0, err
	}
	at, point, ok := g.when(r.plan, e.Leg, ms(e.AtMs))
	if !ok {
		return 0, nil // it has another way now
	}
	if s, ok := r.now(); !ok || r.current > 0 && s.StartsAt > at.UnixMilli() {
		return 0, nil // too late, the vehicle has gone on
	}
	if at.After(g.now()) {
		e.AtMs = point.Milliseconds()
		return 0, schedule(ctx, tx, at, breakDown, e) // something else came first
	}
	i := slices.IndexFunc(sim.Breakdowns, func(b sim.Breakdown) bool { return b.ID == e.Cause })
	if i < 0 {
		return 0, fmt.Errorf("unknown breakdown %q", e.Cause)
	}
	hold := g.gameTime(g.decideWithin) + sim.CheapService.Comes + sim.Breakdowns[i].Takes
	near, err := g.nearRoad(ctx, tx, r.plan.legs[e.Leg], point)
	if err != nil {
		return 0, err
	}
	g.lookAround() // for a service truck that could come
	return g.change(ctx, tx, r, at, func(tx pgx.Tx) error {
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO incident (trip_id, kind, cause, leg, at_ms, happened_at, hold_ms, price) VALUES ($1, 'breakdown', $2, $3, $4, $5, $6, $7) RETURNING id`,
			r.id, e.Cause, e.Leg, point.Milliseconds(), at, hold.Milliseconds(), int64(sim.CheapService.Price)).Scan(&id); err != nil {
			return err
		}
		if err := g.write(ctx, tx, r, id, e.Cause, near, at, at.Add(g.decideWithin)); err != nil {
			return err
		}
		return send(ctx, tx, r.companyID, story.FirstBreakdown, at)
	})
}

// change lets something happen to a trip and works it out again. In the rare case
// that this would change the past, nothing happens at all.
func (g *Game) change(ctx context.Context, tx pgx.Tx, r running, by time.Time, happen func(tx pgx.Tx) error) (changed int64, err error) {
	// Two servers that are behind can handle two things of a trip at once, the later one
	// first. The stages do not show that before the trip has come to them.
	if slices.ContainsFunc(r.plan.happenings, func(h happening) bool { return (h.kind == breakdown || h.kind == check) && h.happened.After(by) }) {
		slog.Warn("nothing happens on the road", "reason", errPast)
		return 0, nil
	}
	err = pgx.BeginFunc(ctx, tx, func(tx pgx.Tx) error { // a savepoint
		if err := happen(tx); err != nil {
			return err
		}
		_, err := g.replan(ctx, tx, r, by)
		return err
	})
	if errors.Is(err, errPast) {
		slog.Warn("nothing happens on the road", "reason", err)
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	return r.truckID, nil
}

// nearRoad names a village or town near a point of a road.
func (g *Game) nearRoad(ctx context.Context, q querier, l leg, at time.Duration) (string, error) {
	points, err := pointsOf(ctx, q, l.RoadID)
	if err != nil || len(points) == 0 {
		return "here", err
	}
	return g.nearPoint(pointAt(points, at)), nil
}

func pointsOf(ctx context.Context, q querier, road int64) (points []routing.Point, err error) {
	err = q.QueryRow(ctx, `SELECT points FROM route_cache WHERE id = $1`, road).Scan(&points)
	return points, err
}

// pointAt returns where a vehicle is after some driving time.
func pointAt(points []routing.Point, at time.Duration) routing.LonLat {
	i, _ := slices.BinarySearchFunc(points, at, func(p routing.Point, at time.Duration) int { return int(max(-1, min(1, p.Drive-at))) })
	if i == 0 {
		return points[0].LonLat
	}
	if i == len(points) {
		return points[len(points)-1].LonLat
	}
	a, b := points[i-1], points[i]
	share := 1.0
	if b.Drive > a.Drive {
		share = float64(at-a.Drive) / float64(b.Drive-a.Drive)
	}
	return routing.LonLat{Lon: a.Lon + share*(b.Lon-a.Lon), Lat: a.Lat + share*(b.Lat-a.Lat)}
}

// avoider is a route planner that can leave out a point.
type avoider interface {
	RouteAvoiding(ctx context.Context, from, to, avoid routing.LonLat, class string) (routing.Route, error)
}

const (
	// A way around a trouble leaves the road about this much driving time before
	// it, and comes back as much after it.
	besideTrouble = 14 * time.Minute
	// The vehicle has to be able to leave the road after the player has decided.
	timeToDecide  = 5 * time.Minute
	longestAround = 90 * time.Minute
)

// lookForWays finds other roads around the trouble that vehicles will meet,
// until ctx ends. It asks the routing engine, so it is no timed event.
func (g *Game) lookForWays(ctx context.Context) {
	for {
		if err := g.findWays(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("look for a way around a trouble", "error", err)
		}
		g.lookForHelp(ctx)
		// Another server on the same database can have started some.
		if err := g.loadTrouble(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("load the trouble on the roads", "error", err)
		}
		g.refreshClosures(ctx)
		timer := time.NewTimer(maxSleep)
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-g.look:
			// The incident is there only when its transaction has ended.
			wait(ctx, 300*time.Millisecond)
		case <-timer.C:
		}
		timer.Stop()
	}
}

func (g *Game) findWays(ctx context.Context) error {
	planner, ok := g.router.(avoider)
	if !ok {
		return nil
	}
	rows, err := g.db.Query(ctx, `SELECT i.id, i.trip_id, m.company_id FROM incident i JOIN driver_message m ON m.incident_id = i.id JOIN trip t ON t.id = i.trip_id
		WHERE i.kind IN ('trouble', 'radio') AND i.choice IS NULL AND i.around IS NULL AND t.state = 'active' AND m.until > $1 ORDER BY i.id`, g.now())
	if err != nil {
		return err
	}
	type task struct{ ID, Trip, Company int64 }
	tasks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[task])
	if err != nil {
		return err
	}
	for _, t := range tasks {
		way, err := g.findWay(ctx, planner, t.Trip, t.ID)
		if errors.Is(err, routing.ErrUnavailable) {
			return err // later
		} else if err != nil {
			return fmt.Errorf("trip %d: %w", t.Trip, err)
		}
		if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
			// The trip may have changed while the route planner was thinking.
			if _, err := g.lockTrip(ctx, tx, t.Trip); errors.Is(err, errNotRunning) {
				return nil
			} else if err != nil {
				return err
			}
			if tag, err := tx.Exec(ctx, `UPDATE incident SET around = $2 WHERE id = $1 AND choice IS NULL AND around IS NULL`, t.ID, way); err != nil || tag.RowsAffected() == 0 {
				return err
			}
			r, err := g.readTrip(ctx, tx, t.Trip, "active")
			if err != nil {
				return err
			}
			return g.moveQuestions(ctx, tx, r.id, r.plan, g.now())
		}); err != nil {
			return err
		}
		g.OnNextChange(t.Company, 0)
	}
	return nil
}

// findWay asks for a road around one trouble. The zero value means that there is
// none, and nobody has to ask again.
func (g *Game) findWay(ctx context.Context, planner avoider, tripID, incident int64) (way wayAround, err error) {
	var r running
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
		r, err = g.lockTrip(ctx, tx, tripID)
		return err
	})
	if errors.Is(err, errNotRunning) {
		return way, nil
	} else if err != nil {
		return way, err
	}
	i := slices.IndexFunc(r.plan.happenings, func(h happening) bool { return h.id == incident })
	if i < 0 || slices.ContainsFunc(r.plan.happenings, func(h happening) bool { return h.leg == r.plan.happenings[i].leg && h.choice == goAround }) {
		return way, nil // one other road for a leg is enough
	}
	h := r.plan.happenings[i]
	if h.leg >= len(r.plan.legs) {
		return way, nil // the player has stopped it before that
	}
	l := r.plan.legs[h.leg]
	// Where the vehicle can still leave the road.
	from := max(h.at-besideTrouble, 0)
	soon := g.now().Add(g.clock.Real(timeToDecide))
	if at, _, ok := g.when(r.plan, h.leg, from); !ok || at.Before(soon) {
		from = 0
		for _, s := range r.plan.segments {
			if s.Leg != h.leg || s.Kind != sim.Drive || s.Way != sim.Main {
				continue
			}
			start, end := r.departed.Add(g.clock.Real(s.Start)), r.departed.Add(g.clock.Real(s.End))
			if !soon.Before(start) && soon.Before(end) {
				from = s.DriveFrom + g.gameTime(soon.Sub(start))
			}
		}
	}
	back := min(h.at+besideTrouble, ms(l.DriveMs)-time.Minute)
	if from <= 0 || h.at-from < 2*time.Minute || back-h.at < 2*time.Minute {
		return way, nil
	}
	points, err := pointsOf(ctx, g.db, l.RoadID)
	if err != nil || len(points) == 0 {
		return way, err
	}
	t, err := troubleByID(ctx, g.db, h.trouble)
	if err != nil {
		return way, err
	}
	a, b := pointAt(points, from), pointAt(points, back)
	class := roadClass[r.plan.vehicle.ID]
	road, err := g.planner.ask(ctx, func() (routing.Route, error) { return planner.RouteAvoiding(ctx, a, b, pointAt(points, h.at), class) })
	if errors.Is(err, routing.ErrNoRoute) {
		return way, nil
	} else if err != nil {
		return way, err
	}
	// Sometimes the only other way leads through the rest area next to the trouble, or
	// over the same point.
	if _, passes := stopsAtRoad(road.Points, class); t.spot.next == "" && slices.Contains(passes, t.spot.stop) || t.spot.next != "" && leadsOver(road.Points, points, h.at) {
		return way, nil
	}
	if len(road.Points) == 0 {
		return way, nil
	}
	first, last := road.Points[0].LonLat, road.Points[len(road.Points)-1].LonLat
	if routing.Distance(a, first) > 150 || routing.Distance(b, last) > 150 || road.Drive > back-from+longestAround {
		return way, nil
	}
	takes := road.Drive
	if h.kind == warned {
		takes = max(takes, back-from) // or others would see that the truck saves time somehow
	}
	way = wayAround{AtMs: from.Milliseconds(), BackMs: back.Milliseconds(), TakeMs: takes.Milliseconds(),
		Meters: max(road.Meters-int64(float64(l.Meters)*float64(back-from)/float64(ms(l.DriveMs))), 0)}
	if err := g.db.QueryRow(ctx, `INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points, stops, has_looked, detour_to)
		SELECT from_city, to_city, vehicle_class, $2, $3, $4, '[]', true, 'around' FROM route_cache WHERE id = $1 RETURNING id, public_id::text`,
		l.RoadID, road.Meters, way.TakeMs, road.Points).Scan(&way.RoadID, &way.Route); err != nil {
		return wayAround{}, err
	}
	return way, nil
}

// TroubleKinds are all that an admin can start.
func TroubleKinds() (list []string) {
	for _, t := range sim.Troubles {
		list = append(list, t.ID)
	}
	return list
}

// StartTrouble puts trouble on a busy road near a city, or a weight check, which
// always takes the same time. The function also runs in the same transaction.
func (g *Game) StartTrouble(ctx context.Context, kind, city string, hours, minutes int, also func(tx pgx.Tx, t TroubleView) error) error {
	t := g.atlas[city]
	switch {
	case kind != WeightCheck && !slices.Contains(TroubleKinds(), kind):
		return Invalid("choose a kind of trouble from the list")
	case t == nil:
		return fmt.Errorf("city: %w", ErrNotFound)
	case hours < 1 || hours > 12:
		return Invalid("it can last from 1 to 12 game hours")
	case kind != WeightCheck && (minutes < 5 || minutes > 120):
		return Invalid("each vehicle can wait from 5 to 120 game minutes")
	}
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		// The busiest of the places that are on roads from and to this city, and near it.
		rows, err := tx.Query(ctx, `SELECT stop FROM route_cache, unnest(stop_ids) AS stop WHERE (from_city = $1 OR to_city = $1) AND from_place IS NOT NULL AND NOT is_replaced
			AND NOT EXISTS (SELECT FROM trouble WHERE stop_id = stop AND ends_at > $2) GROUP BY stop ORDER BY count(*) DESC, stop`, city, g.now())
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		i := slices.IndexFunc(ids, func(id string) bool {
			s, _ := stops.ByID(id)
			return canHaveTrouble(id) && routing.Distance(routing.LonLat{Lon: s.Lon, Lat: s.Lat}, routing.LonLat{Lon: t.lon, Lat: t.lat}) < 50_000
		})
		if i < 0 {
			return Invalid("no road near this city has a free place for it now")
		}
		delay, lasts := time.Duration(minutes)*time.Minute, time.Duration(hours)*time.Hour
		if kind == WeightCheck {
			delay = sim.CheckTakes
		}
		s, _ := atStop(ids[i])
		if kind != WeightCheck {
			// It stands on one of these roads, beside this stop or somewhere behind it. If only
			// vans come by here, it is beside the stop, because a spot has the times of trucks.
			var road int64
			var list []roadStop
			err := tx.QueryRow(ctx, `SELECT id, stops FROM route_cache WHERE (from_city = $1 OR to_city = $1) AND vehicle_class = $3 AND from_place IS NOT NULL AND NOT is_replaced AND stop_ids @> ARRAY[$2::text] ORDER BY random() LIMIT 1`,
				city, ids[i], routing.Artic40).Scan(&road, &list)
			if err != nil && !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			list = known(list)
			if at := slices.IndexFunc(list, func(x roadStop) bool { return x.ID == ids[i] }); at >= 0 {
				if s, err = g.spotOn(ctx, tx, road, list, at); err != nil {
					return err
				}
			}
		}
		id, err := g.beginAt(ctx, tx, kind, s, lasts, delay, true)
		if err != nil {
			return err
		}
		return also(tx, TroubleView{ID: id, Kind: kind, Near: s.near})
	})
	return g.troubleChanged(ctx, kind, err)
}

// EndTrouble takes trouble or a weight check off the road before its time.
func (g *Game) EndTrouble(ctx context.Context, id int64, also func(tx pgx.Tx, t TroubleView) error) error {
	var t TroubleView
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE trouble SET ends_at = greatest($2, starts_at) WHERE id = $1 AND ends_at > $2`, id, g.now())
		if err != nil {
			return err
		} else if tag.RowsAffected() == 0 {
			return ErrEventEnded
		}
		if t, err = troubleByID(ctx, tx, id); err != nil {
			return err
		}
		if t.Kind == WeightCheck {
			return also(tx, t) // whoever is there goes on as planned
		}
		if err := g.tellTrips(ctx, tx, troubleOver, id, `EXISTS (SELECT FROM incident i WHERE i.trip_id = t.id AND i.trouble_id = $1)`); err != nil {
			return err
		}
		return also(tx, t)
	})
	return g.troubleChanged(ctx, t.Kind, err)
}

// troubleChanged tells everybody after a command has worked. Nobody may notice that
// there is something new about a check.
func (g *Game) troubleChanged(ctx context.Context, kind string, err error) error {
	if err != nil {
		return err
	}
	if kind == WeightCheck {
		g.wakeWorker()
		return nil
	}
	if err := g.loadTrouble(ctx); err != nil {
		return err
	}
	g.OnTruckChange(0)
	g.wakeWorker()
	return nil
}

// causes joins the ids for a check in the tests.
func causes() string {
	var list []string
	for _, b := range sim.Breakdowns {
		list = append(list, b.ID)
	}
	for _, c := range ClosingReasons() {
		list = append(list, story.Closed+c)
	}
	return strings.Join(append(list, append(TroubleKinds(), tooHeavy, story.Warned)...), " ")
}
