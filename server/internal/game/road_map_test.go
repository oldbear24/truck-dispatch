package game

import (
	"math"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// draws works through everything that is not on the maps yet.
func (w *world) draws() {
	w.t.Helper()
	for n := 1; n > 0; {
		var err error
		if n, err = w.drawSome(w.t.Context()); err != nil {
			w.t.Fatal(err)
		}
	}
	if n := w.count(`SELECT count(*) FROM (SELECT company_id, unnest(squares) FROM driven_road GROUP BY 1, 2 HAVING count(*) > 1)`); n != 0 {
		w.t.Errorf("%d squares count twice", n)
	}
}

func (w *world) roadMap(company int64) RoadMap {
	w.t.Helper()
	w.draws()
	m, err := w.RoadMap(w.t.Context(), company)
	must(w.t, err)
	return m
}

// straight lets the roads between the main places of the cities, and all within a city, lead
// straight from one to the other. The rest stays without a line.
func (w *world) straight() {
	w.t.Helper()
	var mains []string
	for city := range w.atlas {
		mains = append(mains, w.main(city))
	}
	w.exec(`UPDATE route_cache r SET points = format('[[%s,%s,0],[%s,%s,%s]]', a.lon, a.lat, b.lon, b.lat, r.drive_ms)::jsonb FROM place a, place b WHERE a.id = r.from_place AND b.id = r.to_place AND (a.city_id = b.city_id OR a.id = ANY ($1) AND b.id = ANY ($1))`, mains)
}

// far is the distance between the main places of two cities.
func (w *world) far(a, b string) float64 {
	return routing.Distance(w.atlas[a].places[0].position(), w.atlas[b].places[0].position())
}

func (m RoadMap) of(country string) float64 {
	i := slices.IndexFunc(m.Percent.Countries, func(c CountryPercent) bool { return c.Country == country })
	return m.Percent.Countries[i].Percent
}

func isAbout(got int64, want float64) bool { return math.Abs(float64(got)-want) < 0.03*want+2_000 }

func TestDrivenRoadsLightUp(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.straight()
	empty := w.roadMap(w.ours)
	if empty.Percent.All != 0 || len(empty.Percent.Countries) != 5 || empty.Meters != 0 || empty.Lines == nil || len(empty.Lines) != 0 {
		t.Fatalf("before the first trip: %+v", empty)
	}
	squares := w.count(`SELECT count(*) FROM road_square`)

	w.dispatch(keyA)
	if m := w.roadMap(w.ours); m.Meters != 0 {
		t.Errorf("a trip on the road counts already: %+v", m)
	}
	w.arrive()
	there := w.roadMap(w.ours)
	if !isAbout(there.Meters, w.far("prague", "hamburg")) || len(there.Lines) != 1 || there.Percent.All <= 0 || there.of("CZ") <= 0 || there.of("DE") <= there.of("CZ") || there.of("PL") != 0 {
		t.Errorf("after a trip to Hamburg: %+v", there)
	}
	if m := w.roadMap(w.rival); m.Meters != 0 || m.Percent.All != 0 || len(m.Lines) != 0 {
		t.Errorf("the rival sees %+v", m)
	}
	// The way back is the same road, and so is the same trip again.
	for i, to := range []string{"prague", "hamburg"} {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: to}, key(1+i)))
		w.arrive()
		if m := w.roadMap(w.ours); m.Percent.All != there.Percent.All || m.Meters != there.Meters || len(m.Lines) != 1 {
			t.Errorf("after driving the same road to %s: %+v", to, m)
		}
	}
	// Berlin is new. The new line begins where the old one is.
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, key(3)))
	w.arrive()
	if m := w.roadMap(w.ours); m.Percent.All <= there.Percent.All || !isAbout(m.Meters-there.Meters, w.far("hamburg", "berlin")) {
		t.Errorf("after a trip to Berlin: %+v", m)
	}
	if n := w.count(`SELECT count(*) FROM road_square`); n != squares {
		t.Errorf("the whole is %d squares, and it was %d", n, squares)
	}
	if n := w.count(`SELECT count(*) FROM trip WHERE state = 'done' AND NOT is_on_map`) + w.count(`SELECT count(*) FROM route_cache WHERE NOT is_on_grid`); n != 0 {
		t.Errorf("%d roads and trips are missing", n)
	}
	w.start(w.db)
	if again := w.roadMap(w.ours); again.Percent.All <= there.Percent.All {
		t.Errorf("after a restart: %+v", again)
	}
}

// Whoever has driven every road has 100 percent, also with a break in the middle of a square.
func TestAllRoadsAreHundredPercent(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.straight()
	w.dispatch(keyA)
	w.exec(`UPDATE route_cache r SET is_replaced = true WHERE NOT EXISTS (SELECT FROM trip_leg l WHERE l.route_id = r.id)`)
	if n := len(w.truck().Trip.Segments); n < 5 {
		t.Fatalf("only %d stages", n)
	}
	w.arrive()
	if m := w.roadMap(w.ours); m.Percent.All != 100 || m.of("DE") != 100 || m.of("CZ") != 100 {
		t.Errorf("map = %+v", m.Percent)
	}
}

func TestAStoppedTripCountsToItsStop(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.straight()
	w.dispatch(keyA)
	w.steps(time.Hour)
	q := w.stop(stopHere, 1)
	if m := w.roadMap(w.ours); m.Meters != 0 {
		t.Errorf("it is not there yet: %+v", m)
	}
	w.untilThere(q)
	w.wantAtStop(q.Stop.ID)
	part := w.roadMap(w.ours)
	if want := w.far("prague", "hamburg") * (75 * time.Minute).Seconds() / drive.Seconds(); !isAbout(part.Meters, want) {
		t.Errorf("%d m, want about %.0f", part.Meters, want)
	}
	if part.of("CZ") <= 0 || part.Percent.All >= 100 {
		t.Errorf("map = %+v", part.Percent)
	}
}

// On a way around, a truck drives that road and not the part that it leaves out.
func TestAWayAroundCounts(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.straight()
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.dispatch(keyA)
	w.putTrouble(along[7].ID, 12*time.Hour, 60*time.Minute)
	must(t, w.findWays(t.Context()))
	w.clock.advance(30 * time.Minute)
	w.events()
	must(t, w.Answer(t.Context(), w.ours, w.question().ID, goAround))
	if n := len(w.truck().Trip.Detours); n != 1 {
		t.Fatalf("%d ways around", n)
	}
	// Let it lead over a point far away from the road.
	far := routing.LonLat{Lon: 15.5, Lat: 52.2045}
	w.exec(`UPDATE route_cache SET points = jsonb_build_array(points->0, '[15.5, 52.2045, 1200000]'::jsonb, points->1) WHERE detour_to = 'around'`)
	w.arrive()
	w.draws()
	var squares []int32
	w.scan(&squares, `SELECT squares FROM driven_road`)
	if !slices.Contains(squares, routing.Cells([]routing.LonLat{far, {Lon: far.Lon, Lat: far.Lat + 0.0001}})[0].Square) {
		t.Error("the way around is not on the map")
	}
	at := pointAt([]routing.Point{{LonLat: w.position(w.main("prague"))}, {LonLat: w.position(w.main("hamburg")), Drive: drive}}, 200*time.Minute) // where the trouble is
	if slices.Contains(squares, routing.Cells([]routing.LonLat{at, {Lon: at.Lon + 0.0001, Lat: at.Lat}})[0].Square) {
		t.Error("the truck has not been at the trouble")
	}
}

// Two vehicles of a company light up the same map, also vans in their city.
func TestVansLightUpRoadsToo(t *testing.T) {
	w := newVanWorld(t)
	w.quiet()
	w.straight()
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: w.errand(w.main("prague"), kladno, 60*sim.Euro, day, 2*day)}, keyA))
	w.comes(van)
	if m := w.roadMap(w.ours); !isAbout(m.Meters, routing.Distance(w.position(w.main("prague")), w.position(kladno))) || m.of("CZ") <= 0 || m.of("DE") != 0 {
		t.Errorf("map = %+v", m)
	}
}

func TestPercentOfRoads(t *testing.T) {
	for _, x := range []struct {
		part, whole int
		want        float64
	}{{0, 0, 0}, {0, 50, 0}, {1, 100_000, 0.1}, {124, 1_000, 12.4}, {1, 3, 33.3}, {99_999, 100_000, 99.9}, {7, 7, 100}} {
		if got := percentOf(x.part, x.whole); got != x.want {
			t.Errorf("%d of %d are %v, want %v", x.part, x.whole, got, x.want)
		}
	}
}
