package game

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// motorway is a routing engine for one straight motorway between two places. The
// stops along it are the real ones. A junction every 5 km leads to those that
// are near, and has a way back on the other side of the road.
type motorway struct {
	from, to  routing.LonLat
	junctions []routing.LonLat // the ends are the first and the last

	mu     sync.Mutex
	asked  [][2]routing.LonLat // only about ways to stops and back
	broken func(stop routing.LonLat) error
	slow   bool // the last part of the way to a stop takes half an hour
}

const metresPerSecond = 22 // about 80 km/h

func newMotorway(from, to routing.LonLat) *motorway {
	m := &motorway{from: from, to: to}
	n := int(routing.Distance(from, to)/5_000) + 1
	for i := range n + 1 {
		share := float64(i) / float64(n)
		m.junctions = append(m.junctions, routing.LonLat{Lon: from.Lon + share*(to.Lon-from.Lon), Lat: from.Lat + share*(to.Lat-from.Lat)})
	}
	return m
}

func routeAlong(places ...routing.LonLat) (r routing.Route) {
	var metres float64
	for i, p := range places {
		if i > 0 {
			metres += routing.Distance(places[i-1], p)
		}
		r.Points = append(r.Points, routing.Point{LonLat: p, Drive: time.Duration(metres / metresPerSecond * float64(time.Second))})
	}
	r.Meters, r.Drive = int64(metres), r.Points[len(places)-1].Drive
	return r
}

// next returns the junction that is closest to a place.
func (m *motorway) next(p routing.LonLat) (best int) {
	for i, j := range m.junctions {
		if routing.Distance(j, p) < routing.Distance(m.junctions[best], p) {
			best = i
		}
	}
	return best
}

func (m *motorway) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	m.mu.Lock()
	defer m.mu.Unlock()
	if from == m.from && to == m.to {
		return routeAlong(m.junctions...), nil
	}
	a, b := m.next(from), m.next(to)
	stop, isOut := to, false
	if routing.Distance(from, m.junctions[a]) > routing.Distance(to, m.junctions[b]) {
		stop, isOut = from, true
	}
	m.asked = append(m.asked, [2]routing.LonLat{from, to})
	if m.broken != nil {
		if err := m.broken(stop); err != nil {
			return routing.Route{}, err
		}
	}
	way := []routing.LonLat{from}
	if isOut {
		way = append(way, m.junctions[min(a, b):b]...)
	} else {
		way = append(way, m.junctions[a+1:max(a, b)+1]...)
	}
	r := routeAlong(append(way, to)...)
	if m.slow {
		r.Drive += 30 * time.Minute
		r.Points[len(r.Points)-1].Drive = r.Drive
	}
	return r, nil
}

// newRoadWorld has a motorway from Prague to Hamburg. Another road joins it on
// the way.
func newRoadWorld(t *testing.T) (w *world, m *motorway, long, joins way) {
	t.Helper()
	w = newRegion(t)
	long, joins = way{"prague-malesice", "hamburg-altenwerder", routing.Artic40}, way{"prague-uhrineves", "hamburg-altenwerder", routing.Artic40}
	m = newMotorway(w.position(long.from), w.position(long.to))
	w.router = m
	return w, m, long, joins
}

// know stores a road that shares the motorway from a junction on, as an older
// version did, without its stops.
func (w *world) know(m *motorway, r way, from int) int64 {
	w.t.Helper()
	road := routeAlong(append([]routing.LonLat{w.position(r.from)}, m.junctions[from:]...)...)
	var id int64
	w.scan(&id, `INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`, w.atlas.cityOf(r.from), w.atlas.cityOf(r.to), r.from, r.to, r.class, road.Meters, road.Drive.Milliseconds(), road.Points)
	return id
}

func (w *world) stopsOf(road int64) (list []roadStop, ids []string, hasLooked bool) {
	w.t.Helper()
	if err := w.db.QueryRow(w.t.Context(), `SELECT stops, stop_ids, has_looked FROM route_cache WHERE id = $1`, road).Scan(&list, &ids, &hasLooked); err != nil {
		w.t.Fatal(err)
	}
	return list, ids, hasLooked
}

// search looks for all detours, without a pause after a failure.
func (w *world) search() (s *stopSearch, failures int) {
	w.t.Helper()
	s, err := w.newStopSearch(w.t.Context())
	if err != nil {
		w.t.Fatal(err)
	}
	for more := true; more; {
		if more, err = s.step(w.t.Context()); err != nil {
			failures++
		}
	}
	return s, failures
}

func longestGap(list []roadStop, drive int64) time.Duration {
	gap, last := int64(0), int64(0)
	for _, s := range append(slices.Clone(list), roadStop{At: drive}) {
		gap, last = max(gap, s.At-last), max(last, s.At)
	}
	return time.Duration(gap) * time.Millisecond
}

func TestNewRoadGetsItsStops(t *testing.T) {
	w, m, long, _ := newRoadWorld(t)
	l, err := w.road(t.Context(), long)
	if err != nil {
		t.Fatal(err)
	}
	list, ids, done := w.stopsOf(l.RoadID)
	if len(list) == 0 || len(ids) != len(list) || done || len(m.asked) > 0 {
		t.Fatalf("a new road has %d stops with %d ids, done: %v, after %d questions, want some and no questions yet", len(list), len(ids), done, len(m.asked))
	}
	for i, s := range list {
		if s != (roadStop{ID: ids[i], At: s.At}) || s.At <= 0 || s.At >= l.DriveMs {
			t.Errorf("stop %+v with the id %s", s, ids[i])
		}
		if p, ok := stops.ByID(s.ID); !ok || !p.Trucks {
			t.Errorf("%+v is not for trucks", p)
		}
	}
	before := longestGap(list, l.DriveMs)

	if s, failures := w.search(); s.done != 1 || failures > 0 {
		t.Fatalf("%d roads done, %d failures", s.done, failures)
	}
	all, now, done := w.stopsOf(l.RoadID)
	if !done || !slices.Equal(now, ids) {
		t.Errorf("done: %v, and the stops at the road are %v, want %v", done, now, ids)
	}
	if after := longestGap(all, l.DriveMs); before < time.Hour || after > before*2/3 {
		t.Errorf("the longest gap went from %v to %v", before, after)
	}
	line := routeAlong(m.junctions...).Points
	away := 0
	for i, s := range all {
		if i > 0 && s.At < all[i-1].At {
			t.Errorf("%+v comes after %+v", s, all[i-1])
		}
		if s.In == 0 {
			if s.Back != 0 || !slices.Contains(ids, s.ID) {
				t.Errorf("%+v is not at the road", s)
			}
			continue
		}
		away++
		p, _ := stops.ByID(s.ID)
		place := routing.LonLat{Lon: p.Lon, Lat: p.Lat}
		if !p.Trucks || s.Back < s.At || s.InMs <= 0 || s.OutMs <= 0 || s.Meters < 0 || max(s.InMs, s.OutMs) > longestWay.Milliseconds() || slices.Contains(ids, s.ID) {
			t.Errorf("the detour %+v to %+v", s, p)
		}
		for _, side := range []struct {
			id, ms, at int64
			route      string
			ends       func([]routing.Point) (road, stop routing.LonLat)
		}{
			{s.In, s.InMs, s.At, s.InRoute, func(p []routing.Point) (a, b routing.LonLat) { return p[0].LonLat, p[len(p)-1].LonLat }},
			{s.Out, s.OutMs, s.Back, s.OutRoute, func(p []routing.Point) (a, b routing.LonLat) { return p[len(p)-1].LonLat, p[0].LonLat }},
		} {
			var ms int64
			var route, to string
			var fromPlace *string
			var points []routing.Point
			var looked bool
			if err := w.db.QueryRow(t.Context(), `SELECT drive_ms, public_id::text, detour_to, from_place, points, has_looked FROM route_cache WHERE id = $1`, side.id).
				Scan(&ms, &route, &to, &fromPlace, &points, &looked); err != nil {
				t.Fatal(err)
			}
			road, stop := side.ends(points)
			if ms != side.ms || route != side.route || to != s.ID || fromPlace != nil || !looked || points[0].Drive != 0 || points[len(points)-1].Drive.Milliseconds() != ms {
				t.Errorf("side road %d of %+v: %d ms, %s to %s, %v, %v", side.id, s, ms, route, to, looked, points)
			}
			if routing.Distance(stop, place) > 2 {
				t.Errorf("side road %d ends %.0f m from the stop", side.id, routing.Distance(stop, place))
			}
			i, _ := slices.BinarySearchFunc(line, time.Duration(side.at)*time.Millisecond, func(p routing.Point, at time.Duration) int { return int(p.Drive - at) })
			if d := min(routing.Distance(road, line[i].LonLat), routing.Distance(road, line[max(i-1, 0)].LonLat)); d > 60 {
				t.Errorf("side road %d meets the road %.0f m from where the vehicle is then", side.id, d)
			}
		}
	}
	if away < 3 {
		t.Errorf("%d stops away from the road, want some", away)
	}

	// The same for a van, which can use nearly every fuel station.
	van, err := w.road(t.Context(), way{long.from, long.to, routing.Van35})
	if err != nil {
		t.Fatal(err)
	}
	if list, _, _ := w.stopsOf(van.RoadID); len(list) <= len(ids) {
		t.Errorf("a van finds %d stops at the road, and a truck %d", len(list), len(ids))
	}
}

// Many roads share the same motorway, and the routing engine needs time for each
// question.
func TestRoadsShareDetours(t *testing.T) {
	w, m, long, joins := newRoadWorld(t)
	look := func() (questions int) {
		t.Helper()
		m.asked = nil
		if err := w.lookForStops(t.Context()); err != nil {
			t.Fatal(err)
		}
		seen := map[[2]routing.LonLat]bool{}
		for _, q := range m.asked {
			if seen[q] {
				t.Errorf("asked twice: %v", q)
			}
			seen[q] = true
		}
		return len(m.asked)
	}
	first := w.know(m, long, 1)
	alone := look()
	a, _, _ := w.stopsOf(first)

	// Another one from Prague, and the server has been restarted.
	second := w.know(m, joins, 2)
	w.start(w.db)
	w.router = m
	more := look()
	b, _, done := w.stopsOf(second)
	shared := 0
	for _, s := range b {
		if s.In > 0 && slices.ContainsFunc(a, func(o roadStop) bool {
			return o.In == s.In && o.Out == s.Out && o.InRoute == s.InRoute && o.Meters-s.Meters < 50
		}) {
			shared++
		}
	}
	if !done || shared < 3 || alone == 0 || more > alone/2 {
		t.Errorf("the second road is done: %v, shares %d detours and needs %d questions, the first one needed %d", done, shared, more, alone)
	}
	if n := look(); n != 0 {
		t.Errorf("everything is known, but it asks %d questions", n)
	}
	// Both at once, without anything from before.
	w.exec(`DELETE FROM route_cache WHERE detour_to IS NOT NULL`)
	w.exec(`UPDATE route_cache SET has_looked = false`)
	if n := look(); n >= alone+more || n < alone {
		t.Errorf("both roads together need %d questions, one after the other %d and %d", n, alone, more)
	}
}

// Without the routing engine, the roads still get the stops at them. One stop
// that always fails must not keep the other roads from their detours.
func TestRoutingEngineFailsForStops(t *testing.T) {
	w, m, long, joins := newRoadWorld(t)
	roads := []int64{w.know(m, long, 1), w.know(m, joins, 40)}
	m.broken = func(routing.LonLat) error { return routing.ErrUnavailable }
	if err := w.lookAtRoads(t.Context()); err != nil {
		t.Fatal(err)
	}
	var before [2][]roadStop
	if s, failures := w.search(); failures != 2 || s.done != 0 || s.questions != 2 {
		t.Errorf("%d failures and %d roads done after %d questions, want one question for each road", failures, s.done, s.questions)
	}
	for i, id := range roads {
		list, _, done := w.stopsOf(id)
		if before[i] = list; done || list == nil {
			t.Errorf("road %d has %d stops, done: %v", id, len(list), done)
		}
	}
	// Now only the first question of the first road fails, which the second one
	// does not need.
	bad := m.asked[0][1]
	m.broken = func(stop routing.LonLat) error {
		if stop == bad {
			return routing.ErrUnavailable
		}
		return nil
	}
	if s, failures := w.search(); failures != 1 || s.done != 1 {
		t.Errorf("%d failures and %d roads done, want one of each", failures, s.done)
	}
	if list, _, done := w.stopsOf(roads[1]); !done || len(list) <= len(before[1]) {
		t.Errorf("the other road has %d stops, done: %v", len(list), done)
	}
	m.broken = nil
	if _, failures := w.search(); failures != 0 {
		t.Errorf("%d failures", failures)
	}
	if list, _, done := w.stopsOf(roads[0]); !done || len(list) <= len(before[0]) {
		t.Errorf("the first road has %d stops, done: %v", len(list), done)
	}
}

// What was found before a failure or a stop of the server is not lost.
func TestLookingForStopsGoesOnAfterARestart(t *testing.T) {
	w, m, long, _ := newRoadWorld(t)
	id := w.know(m, long, 1)
	if err := w.lookAtRoads(t.Context()); err != nil {
		t.Fatal(err)
	}
	ctx, cancel := context.WithCancel(t.Context())
	m.broken = func(routing.LonLat) error {
		if len(m.asked) == 5 {
			cancel()
			return ctx.Err()
		}
		return nil
	}
	if err := w.lookForStops(ctx); err == nil {
		t.Fatal("the server did not stop in the middle")
	}
	rows, err := w.db.Query(t.Context(), `SELECT DISTINCT detour_to FROM route_cache WHERE detour_to IS NOT NULL`)
	if err != nil {
		t.Fatal(err)
	}
	found, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if _, _, done := w.stopsOf(id); err != nil || done || len(found) != 2 {
		t.Fatalf("done: %v, with detours to %v, want two: %v", done, found, err)
	}
	w.start(w.db)
	w.router, m.broken, m.asked = m, nil, nil
	if _, failures := w.search(); failures > 0 {
		t.Errorf("%d failures", failures)
	}
	list, _, done := w.stopsOf(id)
	for _, stop := range found {
		if !done || !slices.ContainsFunc(list, func(s roadStop) bool { return s.ID == stop && s.In > 0 }) {
			t.Errorf("done: %v, without the detour to %s from before", done, stop)
		}
		p, _ := stops.ByID(stop)
		if slices.ContainsFunc(m.asked, func(q [2]routing.LonLat) bool { return q[0] == position(p) || q[1] == position(p) }) {
			t.Errorf("it asks for the way to %s again", stop)
		}
	}
	if n := w.count(`SELECT count(*) FROM (SELECT detour_to, points->0, points->-1 FROM route_cache WHERE detour_to IS NOT NULL GROUP BY 1, 2, 3 HAVING count(*) > 1) twice`); n != 0 {
		t.Errorf("%d side roads are there twice", n)
	}
}

// A stop that no vehicle can reach, or only by a long way, is not used.
func TestUselessStopsAreRefused(t *testing.T) {
	w, m, long, _ := newRoadWorld(t)
	id := w.know(m, long, 1)
	want := func(what string) {
		t.Helper()
		if err := w.lookForStops(t.Context()); err != nil {
			t.Fatal(err)
		}
		list, ids, done := w.stopsOf(id)
		if !done || len(list) != len(ids) || w.count(`SELECT count(*) FROM route_cache WHERE detour_to IS NOT NULL`) != 0 {
			t.Errorf("%s: done: %v, %d stops, %d at the road", what, done, len(list), len(ids))
		}
		w.exec(`UPDATE route_cache SET has_looked = false`)
	}
	m.broken = func(routing.LonLat) error { return routing.ErrNoRoute }
	want("no road")
	asked := map[routing.LonLat]int{}
	for _, q := range m.asked {
		if asked[q[1]]++; asked[q[1]] > 1 {
			t.Errorf("it asks for the way to %v again, but nobody can get there", q[1])
		}
	}
	m.broken, m.slow = nil, true
	want("a long way")
}

// A world from before there were stops has thousands of roads. Those with trips
// come first, and some have no points or belong to an older map.
func TestExistingWorldGetsStops(t *testing.T) {
	w := newWorld(t)
	w.knowVanRoads()
	w.dispatch(keyA)
	var used int64
	w.scan(&used, `SELECT route_id FROM trip_leg`)
	queue, err := w.unseen(t.Context(), `r.stops IS NULL`)
	if err != nil || len(queue) != w.count(`SELECT count(*) FROM route_cache`) || queue[0] != used {
		t.Fatalf("%d roads to look at, first %d, want that of the trip, %d: %v", len(queue), queue[0], used, err)
	}
	m := newMotorway(w.position("prague-malesice"), w.position("hamburg-altenwerder"))
	w.router = m
	road := routeAlong(m.junctions...)
	w.exec(`UPDATE route_cache SET points = $2, drive_ms = $3, meters = $4 WHERE id = $1`, used, road.Points, road.Drive.Milliseconds(), road.Meters)
	w.exec(`INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points)
		SELECT from_city, to_city, 'artic40-0.2.0', meters, drive_ms, points FROM route_cache WHERE id = $1`, used)
	w.exec(`UPDATE route_cache SET stops = '[]', has_looked = true WHERE id > 100 AND id <> $1 AND from_place IS NOT NULL`, used) // to save time

	w.LearnRoads(t.Context()) // nothing to learn, but it finds the stops at the roads
	if n := w.count(`SELECT count(*) FROM route_cache WHERE stops IS NULL`); n != 0 {
		t.Errorf("%d roads have no stops", n)
	}
	if n := w.count(`SELECT count(*) FROM route_cache WHERE has_looked AND id <= 100`); n < 99 {
		t.Errorf("%d of 100 roads without points are done", n)
	}
	list, ids, done := w.stopsOf(used)
	if done || len(ids) == 0 || len(list) != len(ids) || len(m.asked) != 0 {
		t.Errorf("the long road has %d stops with %d ids, done: %v, after %d questions", len(list), len(ids), done, len(m.asked))
	}
	if err := w.lookForStops(t.Context()); err != nil {
		t.Fatal(err)
	}
	all, _, _ := w.stopsOf(used)
	if n := w.count(`SELECT count(*) FROM route_cache WHERE NOT has_looked`); n != 0 || len(all) <= len(list) {
		t.Errorf("%d roads are not done, and the long one has %d stops", n, len(all))
	}
	if n := w.count(`SELECT count(*) FROM route_cache WHERE vehicle_class = 'artic40-0.2.0' AND jsonb_array_length(stops) = cardinality(stop_ids) AND stop_ids <> '{}'`); n != 1 {
		t.Error("a road of an older map must only have the stops at it, because nobody can ask for that vehicle any more")
	}
	// Nothing mistakes the side roads for others.
	if p := w.plan(); len(p.known) != w.count(`SELECT count(*) FROM route_cache WHERE from_place IS NOT NULL`) || len(p.missing()) != 0 {
		t.Errorf("the plan knows %d roads and misses %d", len(p.known), len(p.missing()))
	}
	for _, class := range []string{routing.Artic40, routing.Van35} {
		_, legs, err := roadsFrom(t.Context(), w.db, "prague", false, class)
		if err != nil || slices.ContainsFunc(legs, func(l leg) bool { return *l.FromPlace == "" }) {
			t.Errorf("roads from Prague: %v", err)
		}
	}
}

// One road that nobody can read must not keep the others from their stops.
func TestBrokenRoadHasNoStops(t *testing.T) {
	w, m, long, joins := newRoadWorld(t)
	bad, good := w.know(m, long, 1), w.know(m, joins, 2)
	w.exec(`UPDATE route_cache SET points = '[["here", 50, 0]]' WHERE id = $1`, bad)
	if err := w.lookForStops(t.Context()); err == nil {
		t.Error("nobody hears about the broken road")
	}
	if list, _, done := w.stopsOf(good); !done || len(list) == 0 {
		t.Errorf("the other road has %d stops, done: %v", len(list), done)
	}
}

// The server does all that by itself, also for roads that come later.
func TestRunLooksForStops(t *testing.T) {
	w := newWorld(t)
	w.knowVanRoads()
	w.exec(`UPDATE route_cache SET stops = '[]', has_looked = true, map_level = $1`, len(growths)) // no road can be shorter
	m := newMotorway(w.position("prague-malesice"), w.position("hamburg-altenwerder"))
	w.router = m
	road := routeAlong(m.junctions...)
	w.exec(`UPDATE route_cache SET stops = NULL, has_looked = false, points = $1, drive_ms = $2, meters = $3 WHERE from_place = 'prague-malesice' AND to_place = 'hamburg-altenwerder'`,
		road.Points, road.Drive.Milliseconds(), road.Meters)
	ctx, cancel := context.WithCancel(t.Context())
	var server sync.WaitGroup
	server.Go(func() { w.Run(ctx) })
	defer server.Wait()
	defer cancel()
	for deadline := time.Now().Add(30 * time.Second); w.count(`SELECT count(*) FROM route_cache WHERE NOT has_looked`) > 0; time.Sleep(20 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("nobody looks for stops")
		}
	}
	if n := w.count(`SELECT count(*) FROM route_cache WHERE detour_to IS NOT NULL`); n == 0 {
		t.Error("there are no detours")
	}
}
