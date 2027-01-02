package game

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// roadStop is a place to stop along a stored road. Times are driving time on
// that road in milliseconds.
type roadStop struct {
	ID string `json:"id"`
	At int64  `json:"at"` // where the vehicle leaves the road, or passes the stop

	// Only for a stop away from the road.
	Back     int64  `json:"back,omitempty"`    // where it is on the road again
	In       int64  `json:"in,omitempty"`      // id in route_cache of the road to the stop
	InRoute  string `json:"inRoute,omitempty"` // its public id, for the page
	InMs     int64  `json:"inMs,omitempty"`
	Out      int64  `json:"out,omitempty"`
	OutRoute string `json:"outRoute,omitempty"`
	OutMs    int64  `json:"outMs,omitempty"`
	Meters   int64  `json:"meters,omitempty"` // that the whole way is longer than the skipped part of the road, never negative
}

const (
	// farApart is how much driving may lie between two stops before it is worth to
	// look for one away from the road. The drivers think the same, see sim.
	farApart = 30 * time.Minute

	// A detour is looked for in this part of the driving time after the last stop.
	// As late as possible is best, because drivers want to use their hours.
	gapFrom, gapTo = 10 * time.Minute, 30 * time.Minute
	// Shortly before the next stop, nobody needs another one.
	gapEnd = 5 * time.Minute

	tries      = 4                // candidates for each part of a gap
	goodDetour = 8 * time.Minute  // so much longer that nobody looks for a better one
	askFrom    = 8 * time.Minute  // on the road, before and after a stop, for the routing engine
	leaveFrom  = 15 * time.Minute // the same for a detour that is known already
	longestWay = 15 * time.Minute // from the road to a stop, and back

	lookAgain = time.Minute      // for roads that players have caused
	restAfter = 10 * time.Minute // when some roads have failed
)

// stopsAtRoad returns the stops that a vehicle passes on a road, and their ids.
// Both lists are empty and not nil, if there are none.
func stopsAtRoad(points []routing.Point, class string) (list []roadStop, ids []string) {
	list, ids = []roadStop{}, []string{}
	for i, part := range routing.OnLand(points) {
		if i > 0 { // the sea, with a port on both sides
			list = append(list, portsBeside(part[0])...)
		}
		for _, p := range stops.AtRoad(part, class != routing.Van35) {
			list, ids = append(list, roadStop{ID: p.ID, At: p.At.Milliseconds()}), append(ids, p.ID)
		}
	}
	return list, ids
}

// hasLongGap reports whether a driver on this road may need a stop away from it.
func hasLongGap(points []routing.Point, class string, list []roadStop) bool {
	if len(points) < 2 || class != routing.Artic40 && class != routing.Van35 { // nobody can plan for an older class any more
		return false
	}
	last := time.Duration(0) // the vehicle loads or stands at the beginning
	for _, s := range list {
		at := time.Duration(s.At) * time.Millisecond
		if at-last > farApart {
			return true
		}
		last = at
	}
	return points[len(points)-1].Drive-last > farApart
}

// keepLookingForStops looks for the stops of all roads and then, from time to
// time, for those of new ones.
func (g *Game) keepLookingForStops(ctx context.Context) {
	ctx = inBackground(ctx)
	var askedMap time.Time
	isRenewed, isTold := false, false
	for ctx.Err() == nil {
		pause := lookAgain
		// The shorter roads come first, because they need stops, too.
		if isTold || !isRenewed || int(g.mapLevel.Load()) < len(growths) && time.Since(askedMap) >= askMapAgain {
			askedMap, isTold = time.Now(), false
			err := g.followMap(ctx)
			isRenewed = err == nil
			if err != nil && ctx.Err() == nil {
				slog.Warn("look for shorter roads", "error", err)
			}
		}
		if err := g.lookForStops(ctx); err != nil && ctx.Err() == nil {
			slog.Warn("look for stops", "error", err)
			pause = restAfter
		}
		select {
		case <-ctx.Done():
		case <-g.borders:
			isTold = true
		case <-time.After(pause):
		}
	}
}

func wait(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}

// lookForStops works through all roads that nobody has looked at yet, those with
// the most trips first. It stores what it finds after every road, so it can end
// at any time. A road that fails has to wait for the next call.
func (g *Game) lookForStops(ctx context.Context) error {
	failure := g.lookAtRoads(ctx)
	s, err := g.newStopSearch(ctx)
	if err != nil {
		return err
	}
	started := time.Now()
	for more := true; more; {
		if more, err = s.step(ctx); err != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			slog.Warn("look for detours", "error", err)
			failure = err
			wait(ctx, retryDelay)
		}
	}
	if s.done > 0 {
		slog.Info("looked for stops away from the roads", "roads", s.done, "detours", s.found, "asked", s.questions, "took", time.Since(started).Round(time.Second))
	}
	return failure
}

// unseen lists the roads that still need something, the most used first. The
// condition is about route_cache r.
func (g *Game) unseen(ctx context.Context, condition string) ([]int64, error) {
	// Mostly there are none, and then nobody has to count trips.
	var some bool
	if err := g.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM route_cache r WHERE NOT r.has_looked AND r.detour_to IS NULL AND `+condition+`)`).Scan(&some); err != nil || !some {
		return nil, err
	}
	rows, err := g.db.Query(ctx, `SELECT r.id FROM route_cache r LEFT JOIN (SELECT id, count(*) AS trips FROM (SELECT route_id AS id FROM trip_leg
			UNION ALL SELECT route_id FROM booking UNION ALL SELECT approach_id FROM booking UNION ALL SELECT fetch_id FROM booking) u GROUP BY id) used ON used.id = r.id
		WHERE NOT r.has_looked AND r.detour_to IS NULL AND `+condition+` ORDER BY used.trips DESC NULLS LAST, r.id`)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[int64])
}

// lookAtRoads finds the stops right at the roads from before there were any. It
// needs only a moment for each road, and no routing engine. A road that fails
// does not stop the others.
func (g *Game) lookAtRoads(ctx context.Context) error {
	ids, err := g.unseen(ctx, `r.stops IS NULL`)
	if err != nil || len(ids) == 0 {
		return err
	}
	started, failed := time.Now(), 0
	for _, id := range ids {
		if e := g.lookAtRoad(ctx, id); e != nil {
			if ctx.Err() != nil {
				return ctx.Err()
			}
			err = fmt.Errorf("road %d: %w", id, e)
			failed++
		}
	}
	slog.Info("found the stops at the roads", "roads", len(ids)-failed, "failed", failed, "took", time.Since(started).Round(time.Second))
	return err
}

func (g *Game) lookAtRoad(ctx context.Context, id int64) error {
	var class string
	var points []routing.Point
	if err := g.db.QueryRow(ctx, `SELECT vehicle_class, points FROM route_cache WHERE id = $1`, id).Scan(&class, &points); err != nil {
		return err
	}
	list, ids := stopsAtRoad(points, class)
	_, err := g.db.Exec(ctx, `UPDATE route_cache SET stops = $2, stop_ids = $3, has_looked = $4 WHERE id = $1 AND stops IS NULL`,
		id, list, ids, !hasLongGap(points, class, list))
	return err
}

// stopSearch looks for stops away from the roads, one road after the other. Many
// roads share the same motorway, so it remembers what the routing engine said.
type stopSearch struct {
	g      *Game
	queue  []int64
	known  map[aim][]sideRoad
	asked  map[aim][]answer
	closed map[aim]bool // no vehicle of this class can get there

	done, found, questions int
}

// aim is what a side road is for: a stop, a class of vehicle and a direction.
type aim struct {
	stop, class string
	back        bool // from the stop to the road
}

// sideRoad is a stored way between a road and a stop. The first point is that on
// the road, and the next one shows the direction.
type sideRoad struct {
	id         int64
	routeID    string
	edge, next routing.LonLat
	drive      time.Duration
	meters     int64

	route routing.Route // only as long as it is not stored
}

// answer is one of the routing engine, about a way that begins or ends at a point
// of a road.
type answer struct {
	point routing.LonLat
	route routing.Route
}

func (g *Game) newStopSearch(ctx context.Context) (*stopSearch, error) {
	s := &stopSearch{g: g, known: map[aim][]sideRoad{}, asked: map[aim][]answer{}, closed: map[aim]bool{}}
	var err error
	if s.queue, err = g.unseen(ctx, `r.stops IS NOT NULL`); err != nil || len(s.queue) == 0 {
		return s, err
	}
	rows, err := g.db.Query(ctx, `SELECT id, public_id::text, detour_to, vehicle_class, drive_ms, meters, points->0, points->1, points->-2, points->-1
		FROM route_cache WHERE detour_to IS NOT NULL AND jsonb_array_length(points) > 1`)
	if err != nil {
		return nil, err
	}
	var r sideRoad
	var stop, class string
	var ms int64
	var ends [4]routing.Point
	_, err = pgx.ForEachRow(rows, []any{&r.id, &r.routeID, &stop, &class, &ms, &r.meters, &ends[0], &ends[1], &ends[2], &ends[3]}, func() error {
		p, ok := stopByID(stop)
		if !ok {
			return nil // it has disappeared from the map
		}
		r.drive = time.Duration(ms) * time.Millisecond
		// A way around a trouble does not lead to the stop.
		switch place := position(p); {
		case routing.Distance(ends[3].LonLat, place) <= stops.OnRoad:
			r.edge, r.next = ends[0].LonLat, ends[1].LonLat
			s.remember(aim{stop, class, false}, r)
		case routing.Distance(ends[0].LonLat, place) <= stops.OnRoad:
			r.edge, r.next = ends[3].LonLat, ends[2].LonLat
			s.remember(aim{stop, class, true}, r)
		}
		return nil
	})
	return s, err
}

func position(s stops.Stop) routing.LonLat { return routing.LonLat{Lon: s.Lon, Lat: s.Lat} }

func (s *stopSearch) remember(a aim, r sideRoad) { s.known[a] = append(s.known[a], r) }

// step looks at one road. It returns false when there is nothing left to do.
func (s *stopSearch) step(ctx context.Context) (bool, error) {
	if len(s.queue) == 0 {
		return false, nil
	}
	id := s.queue[0]
	s.queue = s.queue[1:]
	r := mainRoad{id: id}
	var points []routing.Point
	var meters int64
	if err := s.g.db.QueryRow(ctx, `SELECT from_city, to_city, vehicle_class, points, meters FROM route_cache WHERE id = $1`, id).
		Scan(&r.from, &r.to, &r.class, &points, &meters); err != nil {
		return true, fmt.Errorf("road %d: %w", id, err)
	}
	list, ids := stopsAtRoad(points, r.class)
	var failure error
	if hasLongGap(points, r.class, list) {
		r.line, r.near = stops.NewLine(points, meters), stops.NearRoad(points, r.class != routing.Van35)
		var more []roadStop
		more, failure = s.fillGaps(ctx, r, list)
		for _, stop := range more {
			if list = append(list, stop); stop.In == 0 {
				ids = append(ids, stop.ID)
			}
		}
		slices.SortStableFunc(list, func(a, b roadStop) int { return cmp.Compare(a.At, b.At) })
		s.found += len(more)
	}
	// What it has found before a failure is good for the drivers already.
	if _, err := s.g.db.Exec(ctx, `UPDATE route_cache SET stops = $2, stop_ids = $3, has_looked = $4 WHERE id = $1`, id, list, ids, failure == nil); err != nil {
		return true, fmt.Errorf("road %d: %w", id, err)
	}
	if failure != nil {
		return true, fmt.Errorf("road %d: %w", id, failure)
	}
	s.done++
	return true, nil
}

// mainRoad is the one that needs more stops.
type mainRoad struct {
	id       int64
	from, to string
	class    string
	line     stops.Line
	near     []stops.Passed
}

// fillGaps looks for stops away from a road where those at the road are far
// apart. It also returns what it has found before an error.
func (s *stopSearch) fillGaps(ctx context.Context, r mainRoad, list []roadStop) (found []roadStop, err error) {
	last := time.Duration(0)
	for i := range len(list) + 1 {
		next := r.line.Drive()
		if i < len(list) {
			next = time.Duration(list[i].At) * time.Millisecond
		}
		for from := last + gapFrom; next-last > farApart && from < next-gapEnd; {
			to := min(from+gapTo-gapFrom, next-gapEnd)
			stop, at, err := s.bestStop(ctx, r, from, to)
			if err != nil {
				return found, err
			}
			from = to
			if stop != nil {
				found = append(found, *stop)
				last = max(last, time.Duration(stop.At)*time.Millisecond)
				from = max(last+gapFrom, at+time.Millisecond) // and never the same one again
			}
		}
		last = next
	}
	return found, nil
}

// bestStop tries the most promising stops of a part of a road, until it finds a
// good one, and returns when the road passes it. Without any, it returns nil.
func (s *stopSearch) bestStop(ctx context.Context, r mainRoad, from, to time.Duration) (*roadStop, time.Duration, error) {
	var list []stops.Passed
	for _, p := range r.near {
		if p.At >= from && p.At < to && !s.closed[aim{stop: p.ID, class: r.class}] {
			list = append(list, p)
		}
	}
	// Driving time that a driver gives away is not as bad as a longer way.
	loss := func(p stops.Passed, longer time.Duration) time.Duration { return longer + (to-p.At)/2 }
	slices.SortStableFunc(list, func(a, b stops.Passed) int { return cmp.Compare(loss(a, a.Costs()), loss(b, b.Costs())) })
	var best *detour
	for _, p := range list[:min(len(list), tries)] {
		d, err := s.detour(ctx, r, p)
		if err != nil {
			return nil, 0, err
		}
		if d != nil && (best == nil || loss(p, d.longer()) < loss(best.stop, best.longer())) {
			best = d
		}
		if d != nil && d.longer() <= goodDetour {
			break
		}
	}
	if best == nil {
		return nil, 0, nil
	}
	stop, err := s.keep(ctx, r, *best)
	return stop, best.stop.At, err
}

// detour is a way from a road to a stop and back. Without the two roads, the
// stop is right at the road.
type detour struct {
	stop     stops.Passed
	in, out  *sideRoad
	at, back time.Duration // on the main road
}

func (d detour) longer() time.Duration {
	if d.in == nil {
		return 0
	}
	return d.in.drive + d.out.drive - (d.back - d.at)
}

// detour returns nil if there is no short way.
func (s *stopSearch) detour(ctx context.Context, r mainRoad, p stops.Passed) (*detour, error) {
	in, at, err := s.wayIn(ctx, r, p)
	if err != nil || in == nil {
		return nil, err
	}
	if in.drive == 0 {
		return &detour{stop: p, at: at}, nil // on the left of a road where one can just turn in
	}
	out, back, err := s.wayOut(ctx, r, p, at)
	if err != nil || out == nil {
		return nil, err
	}
	return &detour{p, in, out, at, back}, nil
}

// keep stores the roads of a detour, unless they belong to another one already.
func (s *stopSearch) keep(ctx context.Context, r mainRoad, d detour) (*roadStop, error) {
	stop := &roadStop{ID: d.stop.ID, At: d.at.Milliseconds()}
	if d.in == nil {
		return stop, nil
	}
	for _, way := range []*sideRoad{d.in, d.out} {
		if way.id == 0 {
			if err := s.store(ctx, r, aim{d.stop.ID, r.class, way == d.out}, way); err != nil {
				return nil, err
			}
		}
	}
	stop.In, stop.InRoute, stop.InMs = d.in.id, d.in.routeID, d.in.drive.Milliseconds()
	stop.Out, stop.OutRoute, stop.OutMs = d.out.id, d.out.routeID, d.out.drive.Milliseconds()
	stop.Back, stop.Meters = d.back.Milliseconds(), max(d.in.meters+d.out.meters-r.line.Meters(d.at, d.back), 0)
	return stop, nil
}

// wayIn finds the way from a road to a stop, and the driving time where it
// begins. If that way takes no time, the stop is at the road.
func (s *stopSearch) wayIn(ctx context.Context, r mainRoad, p stops.Passed) (way *sideRoad, at time.Duration, err error) {
	a := aim{p.ID, r.class, false}
	soonest := time.Duration(math.MaxInt64)
	for _, known := range s.known[a] {
		if t, ok := r.line.Leaves(known.edge, known.next, p.At-leaveFrom, p.At+leaveFrom); ok && t > 0 && t+known.drive < soonest {
			way, at, soonest = &known, t, t+known.drive
		}
	}
	if way != nil {
		return way, at, nil
	}
	route, begin, err := s.ask(ctx, r, a, p, r.line.Before(p.At-askFrom), max(p.At-leaveFrom, 0), p.At)
	if err != nil || len(route.Points) == 0 {
		return nil, 0, err
	}
	rest, at, ok := r.line.Leave(route, begin)
	if !ok || at <= 0 || rest.Drive > longestWay || routing.Distance(route.Points[len(route.Points)-1].LonLat, position(p.Stop)) > stops.OnRoad {
		return nil, 0, nil
	}
	return &sideRoad{drive: rest.Drive, meters: rest.Meters, route: rest}, at, nil
}

// wayOut is the same for the way back, which must not end before the vehicle has
// left the road.
func (s *stopSearch) wayOut(ctx context.Context, r mainRoad, p stops.Passed, left time.Duration) (way *sideRoad, back time.Duration, err error) {
	a := aim{p.ID, r.class, true}
	soonest := time.Duration(math.MaxInt64)
	for _, known := range s.known[a] {
		if t, ok := r.line.Joins(known.next, known.edge, left, p.At+leaveFrom); ok && known.drive-t < soonest {
			way, back, soonest = &known, t, known.drive-t
		}
	}
	if way != nil {
		return way, back, nil
	}
	route, end, err := s.ask(ctx, r, a, p, r.line.After(p.At+askFrom), p.At, p.At+leaveFrom)
	if err != nil || len(route.Points) == 0 {
		return nil, 0, err
	}
	rest, back, ok := r.line.Join(route, end, left)
	if !ok || rest.Drive <= 0 || rest.Drive > longestWay {
		return nil, 0, nil
	}
	return &sideRoad{drive: rest.Drive, meters: rest.Meters, route: rest}, back, nil
}

// ask returns a route between a stop and a point of a road, and the driving time
// there. If the road passes a point between two driving times that it has asked
// for already, it does not ask again. A route without points means that there is
// none.
func (s *stopSearch) ask(ctx context.Context, r mainRoad, a aim, p stops.Passed, point routing.Point, from, to time.Duration) (routing.Route, time.Duration, error) {
	for _, old := range s.asked[a] {
		if at, ok := r.line.Passes(old.point, from, to); ok {
			return old.route, at, nil
		}
	}
	begin, end := point.LonLat, position(p.Stop)
	if a.back {
		begin, end = end, begin
	}
	s.questions++
	route, err := s.g.planner.ask(ctx, func() (routing.Route, error) { return s.g.router.Route(ctx, begin, end, r.class) })
	if errors.Is(err, routing.ErrNoRoute) {
		// The point is on a road that is good for this vehicle, so it is the stop.
		s.closed[aim{stop: a.stop, class: a.class}] = true
		return routing.Route{}, 0, nil
	}
	if err != nil {
		return routing.Route{}, 0, fmt.Errorf("way to stop %s: %w", a.stop, err)
	}
	s.asked[a] = append(s.asked[a], answer{point.LonLat, route})
	return route, point.Drive, nil
}

// store saves a side road at once. If the server stops before the main road is
// done, it finds this one again.
func (s *stopSearch) store(ctx context.Context, r mainRoad, a aim, way *sideRoad) error {
	if err := s.g.db.QueryRow(ctx, `INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points, detour_to, has_looked)
		VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING id, public_id::text`,
		r.from, r.to, r.class, way.meters, way.drive.Milliseconds(), way.route.Points, a.stop).Scan(&way.id, &way.routeID); err != nil {
		return err
	}
	points := way.route.Points
	way.edge, way.next = points[0].LonLat, points[1].LonLat
	if a.back {
		way.edge, way.next = points[len(points)-1].LonLat, points[len(points)-2].LonLat
	}
	way.route = routing.Route{}
	s.remember(a, *way)
	return nil
}
