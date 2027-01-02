package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// largerMap is a route planner that knows shorter roads between the cities. With
// an older map, it has no road in the new part.
type largerMap struct {
	detourRouter
	isOld bool
	fails func(asked int) error
	mu    sync.Mutex
	asked int
}

func (r *largerMap) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	r.mu.Lock()
	r.asked++
	asked := r.asked
	r.mu.Unlock()
	if r.fails != nil {
		if err := r.fails(asked); err != nil {
			return routing.Route{}, err
		}
	}
	if r.isOld && from.Lon > 16.7 && from.Lat > 50.9 {
		return routing.Route{}, routing.ErrNoRoute
	}
	took := drive * 2 / 3
	return routing.Route{Meters: 420_000, Drive: took, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: took}}}, nil
}

const gameSeason = sim.DaysInSeason * day / 4 // real time at 4x

var anyRoute = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}`)

// everything returns all that both companies can see of what they have: trips,
// next loads, offers, reports, messages, trouble, films, records and money. The
// random ids of the roads get numbers in the order in which they appear.
func (w *world) everything() (list []string) {
	w.t.Helper()
	add := func(what string, v any, err error) {
		data, e := json.Marshal(v)
		if err := errors.Join(err, e); err != nil {
			w.t.Fatalf("%s: %v", what, err)
		}
		list = append(list, what+" "+string(data))
	}
	ctx := w.t.Context()
	for _, company := range []int64{w.ours, w.rival} {
		trucks, err := w.Trucks(ctx, company)
		add("trucks", trucks, err)
		offers, err := w.Market(ctx, company)
		add("market", offers, err)
		messages, err := w.Messages(ctx, company)
		add("messages", messages, err)
		money, err := w.Finance(ctx, company)
		add("money", money, err)
		for _, f := range w.films(company) {
			film, err := w.Film(ctx, company, f.Season)
			add("film", film, err)
		}
		records, err := w.Records(ctx, company)
		add("records", records, err)
		notes, err := w.Notebook(ctx, company)
		add("notebook", notes, err)
		trips, err := w.FinishedTrips(ctx, company)
		add("trips", trips, err)
		for _, trip := range trips {
			report, err := w.TripReport(ctx, company, trip.ID)
			add("report", report, err)
		}
	}
	add("trouble", w.Trouble(), nil)
	return list
}

func numbered(list []string) (out []string) {
	numbers := map[string]string{}
	for _, text := range list {
		out = append(out, anyRoute.ReplaceAllStringFunc(text, func(id string) string {
			if numbers[id] == "" {
				numbers[id] = fmt.Sprintf("road-%d", len(numbers)+1)
			}
			return numbers[id]
		}))
	}
	return out
}

func compare(t *testing.T, when string, got, want []string) {
	t.Helper()
	if len(got) != len(want) {
		t.Fatalf("%s: %d things, want %d", when, len(got), len(want))
	}
	for i := range want {
		if got[i] != want[i] {
			at := 0
			for at < min(len(got[i]), len(want[i])) && got[i][at] == want[i][at] {
				at++
			}
			from := max(at-200, 0)
			t.Errorf("%s: %.8s is ...%.400s, want ...%.400s", when, got[i], got[i][from:], want[i][from:])
		}
	}
}

// busy is a world of the version before, with everything that has a road: a trip
// that is over, one with freight that has decided for a way around, one that
// waits for the answer of the player and will break down, two next loads of which
// one waits at another place, and open offers. It has not learned of the update.
func busy(t *testing.T) (w *world, offers []int64) {
	w = newWholeWorld(t)
	along := w.addStops(25 * time.Minute)
	w.onlyRoadsOf("prague", "hamburg", "kiel", "berlin", "ostrava")
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.dispatch(keyA)
	w.arrive()
	w.wantIn("hamburg")
	w.park(1, "prague")

	dispatch := func(company, truck, freight int64, k int) {
		t.Helper()
		if err := w.Dispatch(t.Context(), company, Order{TruckID: truck, FreightID: freight}, key(k)); err != nil {
			t.Fatal(err)
		}
	}
	dispatch(w.ours, 1, w.offer("prague", "hamburg", 1_111*sim.Euro, day, 3*day), 1)
	dispatch(w.rival, 2, w.offer("hamburg", "prague", 987*sim.Euro, day, 3*day), 2)
	other := w.atlas["hamburg"].placesFor(sim.Truck)[1].ID
	w.book(w.offerAt(other, w.main("kiel"), 1_002*sim.Euro, 2*day, 6*day), key(3)) // a short drive first
	w.book(w.offer("kiel", "berlin", 1_003*sim.Euro, 3*day, 9*day), key(4))
	offers = []int64{w.offer("hamburg", "ostrava", 1_234*sim.Euro, 20*day, 21*day), w.offerAt(other, w.main("berlin"), 777*sim.Euro, 20*day, 21*day),
		w.offer("prague", "kiel", 888*sim.Euro, 20*day, 21*day), w.offer("berlin", "prague", 999*sim.Euro, 20*day, 21*day)}
	w.offer("berlin", "kiel", 500*sim.Euro, 20*day, 21*day) // or the market would replace the last one

	w.putTrouble(along[7].ID, 40*time.Hour, time.Hour)
	if err := w.findWays(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := w.Answer(t.Context(), w.ours, w.question().ID, goAround); err != nil {
		t.Fatal(err)
	}
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT departed_at + interval '100 minutes', $1, jsonb_build_object('tripId', id, 'leg', 0, 'at', 23000000, 'cause', 'belt')
		FROM trip WHERE state = 'active' AND truck_id = 2`, breakDown)
	w.exec(`UPDATE freight SET road_id = NULL`)
	return w, offers
}

// onlyRoadsOf forgets the roads of all other cities, to save time.
func (w *world) onlyRoadsOf(cities ...string) {
	w.t.Helper()
	w.exec(`DELETE FROM route_cache WHERE from_city <> ALL ($1) OR to_city <> ALL ($1)`, cities)
}

// update starts the new version on the database of the old one.
func (w *world) update(r Router) {
	w.t.Helper()
	w.start(w.db)
	w.router = r
}

// Two worlds do the same. One gets the larger map in the middle, and no trip,
// booking, offer, report or cent may be different because of it, neither at that
// moment nor when everything has arrived.
func TestLargerMapChangesNothingThatIsThere(t *testing.T) {
	first, offers := busy(t)
	run := func(hasLargerMap bool) (steps [][]string) {
		w := &world{t: t, clock: &fakeClock{t: first.clock.now()}, Game: first.Game, ours: first.ours, rival: first.rival, cities: first.cities}
		steps = append(steps, first.everything())
		w.start(testdb.Copy(t, first.db))
		w.router, w.rng = &largerMap{isOld: !hasLargerMap}, rand.New(rand.NewPCG(1, 2))
		w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`) // new offers may be different
		compare(t, "after the start of the new version", w.everything(), steps[0])
		roads := w.count(`SELECT count(*) FROM route_cache`)
		if err := w.renewRoads(t.Context()); err != nil {
			t.Fatal(err)
		}
		if n := w.count(`SELECT count(*) FROM route_cache`) - roads; hasLargerMap != (n > 100) || !hasLargerMap && n != 0 {
			t.Fatalf("%d new roads", n)
		}
		compare(t, "after the roads became shorter", w.everything(), steps[0])
		if n := w.count(`SELECT count(*) FROM freight f JOIN route_cache r ON r.id = f.road_id WHERE f.company_id IS NULL AND r.map_level = 0 AND r.meters = 650000`); n < len(offers) {
			t.Errorf("%d offers know their road, want at least %d", n, len(offers))
		}
		for range 14 { // everything arrives, and the truck leaves with an old offer of the last city
			w.clock.advance(3 * time.Hour)
			w.events()
			steps = append(steps, w.everything())
		}
		if k := w.truck(); k.CityID == nil || *k.CityID != "berlin" {
			t.Fatalf("truck = %+v, want it in Berlin", k)
		}
		q := w.quote(Order{TruckID: 1, FreightID: offers[3]})
		if q.Meters != 650_000 {
			t.Errorf("an old offer has %d km, want its old road", q.Meters/1000)
		}
		if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: offers[3]}, key(9)); err != nil {
			t.Fatal(err)
		}
		if k := w.truck(); k.Trip.ArrivesAt != q.ArrivesAt {
			t.Errorf("it arrives at %d, want %d as quoted", k.Trip.ArrivesAt, q.ArrivesAt)
		}
		w.arrive()
		w.wantBooksInOrder()
		steps = append(steps, w.everything())
		w.clock.advance(gameSeason) // now there is a film
		w.events()
		if len(w.films(w.ours)) == 0 {
			t.Error("there is no film")
		}
		return append(steps, w.everything())
	}
	with, without := run(true), run(false)
	for i := range without {
		compare(t, fmt.Sprintf("step %d", i), numbered(with[i]), numbered(without[i]))
	}
}

// Whatever is new uses the shorter roads, everywhere.
func TestNewTripsUseShorterRoads(t *testing.T) {
	w, _ := busy(t)
	r := &largerMap{}
	w.update(r)
	old := w.count(`SELECT count(*) FROM route_cache WHERE from_place IS NOT NULL`)
	if err := w.renewRoads(t.Context()); err != nil {
		t.Fatal(err)
	}
	asked := r.asked
	if err := w.renewRoads(t.Context()); err != nil || r.asked != asked+len(growths) {
		t.Errorf("it asks %d more times, %v; want only for the map", r.asked-asked, err)
	}
	if n := w.count(`SELECT count(*) FROM (SELECT FROM route_cache WHERE NOT is_replaced AND from_place IS NOT NULL GROUP BY from_place, to_place, vehicle_class)`); n != old || old != len(w.plan().known) {
		t.Errorf("%d pairs of places have a road, the plan knows %d, want all %d", n, len(w.plan().known), old)
	}
	if n := w.count(`SELECT count(*) FROM route_cache r WHERE is_replaced AND NOT EXISTS (SELECT FROM route_cache n WHERE NOT n.is_replaced AND n.from_place = r.from_place
		AND n.to_place = r.to_place AND n.vehicle_class = r.vehicle_class AND n.meters < r.meters AND n.map_level = ` + strconv.Itoa(len(growths)) + ` AND n.stops IS NOT NULL)`); n != 0 {
		t.Errorf("%d replaced roads have no better one with stops", n)
	}
	if n := w.count(`SELECT count(*) FROM route_cache WHERE NOT is_replaced AND from_place IS NOT NULL AND map_level = 0`); n != 0 {
		t.Errorf("%d roads are not done", n)
	}

	_, legs, err := roadsFrom(t.Context(), w.db, "prague", false, routing.Artic40)
	if err != nil {
		t.Fatal(err)
	}
	pairs := map[string]bool{}
	for _, l := range legs {
		pair := *l.FromPlace + " " + *l.ToPlace
		if pairs[pair] || l.Meters != 420_000 {
			t.Errorf("the market knows a road of %d km for %s, twice: %v", l.Meters/1000, pair, pairs[pair])
		}
		pairs[pair] = true
	}

	truck := w.anotherTruck("prague")
	if q := w.quote(Order{TruckID: truck, To: "hamburg"}); q.Meters != 420_000 {
		t.Errorf("an empty trip has %d km", q.Meters/1000)
	}
	// An offer from now, with the old and the new road in sight.
	w.exec(`UPDATE city_character SET loads = 8 WHERE city_id = 'prague'`)
	if err := w.stock(t.Context(), "prague", true); err != nil {
		t.Fatal(err)
	}
	offers, err := w.Market(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	fresh := 0
	seen := map[int64]bool{}
	for _, f := range offers {
		if seen[f.ID] {
			t.Errorf("offer %d is there twice", f.ID)
		}
		seen[f.ID] = true
		if f.From != "prague" {
			continue
		}
		var meters int64
		w.scan(&meters, `SELECT meters FROM route_cache WHERE public_id = $1`, *f.RouteID)
		if q := w.quote(Order{TruckID: truck, FreightID: f.ID}); meters != f.Meters || q.Legs[len(q.Legs)-1].RouteID != *f.RouteID || q.Legs[len(q.Legs)-1].Meters != f.Meters {
			t.Errorf("offer %+v has a road of %d m, and the trip %+v", f, meters, q.Legs)
		}
		if f.Meters == 420_000 {
			fresh++
		}
	}
	if fresh == 0 {
		t.Error("no offer uses a shorter road")
	}

	// The dispatcher sees the same roads as the player, and every load once that is not
	// too heavy.
	if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		at, err := locate(t.Context(), tx, w.ours, truck)
		if err != nil {
			return err
		}
		plans, err := w.possible(t.Context(), tx, w.ours, at, sim.DispatchRules{})
		if len(plans) != len(slices.DeleteFunc(offers, func(f Freight) bool { return f.From != "prague" || f.TooHeavy > 0 })) {
			t.Errorf("the dispatcher can choose from %d loads", len(plans))
		}
		for _, p := range plans {
			i := slices.IndexFunc(offers, func(f Freight) bool { return f.ID == p.freight.id })
			if i < 0 || p.legs[len(p.legs)-1].RouteID != *offers[i].RouteID {
				t.Errorf("the dispatcher plans %+v with %+v", p.freight, p.legs)
			}
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}

	// A next load that somebody gives back returns to the market with its road.
	next := w.vehicle(1).Next
	if next == nil {
		t.Fatal("there is no next load")
	}
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.parkAt(truck, *next.Legs[len(next.Legs)-1].FromPlace)
	if q := w.quote(Order{TruckID: truck, FreightID: next.FreightID}); q.Legs[0].RouteID != next.Legs[len(next.Legs)-1].RouteID || q.Meters != 650_000 {
		t.Errorf("the load has the road %+v, want %+v", q.Legs, next.Legs)
	}
}

// The search can stop at any moment and goes on where it was. One broken road
// does not hold up the others.
func TestRenewingSurvivesARestart(t *testing.T) {
	w := newWholeWorld(t)
	w.quiet()
	w.onlyRoadsOf("prague", "hamburg", "kiel", "berlin", "ostrava")
	want := len(w.wantedAgain())
	if want < 100 {
		t.Fatalf("only %d roads can be shorter", want)
	}
	ctx, cancel := context.WithCancel(t.Context())
	first := &largerMap{fails: func(asked int) error {
		if asked == 60 {
			cancel()
		}
		return nil
	}}
	w.router = first
	if err := w.renewRoads(ctx); !errors.Is(err, context.Canceled) {
		t.Fatalf("it ends with %v", err)
	}
	// The first questions are for the map, and the last one was too late.
	done := 59 - len(growths)
	if left := len(w.wantedAgain()); left != want-done && left != want-done-1 {
		t.Errorf("%d of %d roads are left after %d", left, want, done)
	}

	// If the planner does not answer a question about the map, no road counts as done.
	left := len(w.wantedAgain())
	w.update(&largerMap{fails: func(asked int) error {
		if asked == len(growths) {
			return routing.ErrUnavailable
		}
		return nil
	}})
	if err := w.renewRoads(t.Context()); !errors.Is(err, routing.ErrUnavailable) || len(w.wantedAgain()) != left {
		t.Errorf("after a failed look at the map: %v and %d roads are left, want %d", err, len(w.wantedAgain()), left)
	}

	w.update(&largerMap{fails: func(asked int) error {
		if asked == len(growths)+1 { // the first road after the questions about the map
			return routing.ErrUnavailable
		}
		return nil
	}})
	if err := w.renewRoads(t.Context()); !errors.Is(err, routing.ErrUnavailable) {
		t.Errorf("a failure is lost: %v", err)
	}
	if n := len(w.wantedAgain()); n != 1 {
		t.Errorf("%d roads are left, want the one that failed", n)
	}
	down := &largerMap{fails: func(int) error { return routing.ErrUnavailable }}
	w.router = down
	if err := w.renewRoads(t.Context()); err == nil || down.asked != 1 {
		t.Errorf("without the route planner: %v after %d questions", err, down.asked)
	}
	w.router = &largerMap{}
	if err := w.renewRoads(t.Context()); err != nil || len(w.wantedAgain()) != 0 {
		t.Errorf("%d roads are left, %v", len(w.wantedAgain()), err)
	}
}

func (w *world) wantedAgain() []oldRoad {
	w.t.Helper()
	list, err := w.oldRoads(w.t.Context(), len(growths))
	if err != nil {
		w.t.Fatal(err)
	}
	return list
}

// With the old map in the route planner, nothing happens. When the new one comes
// while the server runs, the roads get shorter.
func TestRoadsWaitForTheLargerMap(t *testing.T) {
	w := newWholeWorld(t)
	r := &largerMap{isOld: true}
	w.router = r
	roads := w.count(`SELECT count(*) FROM route_cache`)
	if err := w.renewRoads(t.Context()); err != nil || r.asked != 1 || w.count(`SELECT count(*) FROM route_cache WHERE is_replaced OR map_level > 0`) != 0 {
		t.Errorf("%v after %d questions, want only one for the map", err, r.asked)
	}
	r.isOld = false
	if err := w.renewRoads(t.Context()); err != nil || w.count(`SELECT count(*) FROM route_cache`) < roads+100 {
		t.Errorf("no shorter roads with the larger map: %v", err)
	}
}

// The map grows more than once. A road that has been asked for with the first new
// part only counts with those that came later.
func TestMapGrowsAgain(t *testing.T) {
	w := newWholeWorld(t)
	last := len(growths)
	for _, gr := range growths {
		for _, id := range gr.inside {
			if _, ok := w.atlas.place(id); !ok {
				t.Errorf("there is no place %s, so nobody can ask for that part of the map", id)
			}
		}
	}
	w.router = &largerMap{}
	if level, err := w.mapOf(t.Context()); err != nil || level != last {
		t.Errorf("the map has the level %d, %v, want %d", level, err, last)
	}
	// With real lengths. The knowRoads of the tests are all equally long.
	w.exec(`UPDATE route_cache r SET meters = 1.3 * 111200 * sqrt(((a.lon - b.lon) * cos(radians(a.lat))) ^ 2 + (a.lat - b.lat) ^ 2)
		FROM place a, place b WHERE a.id = r.from_place AND b.id = r.to_place`)
	for _, tc := range []struct {
		level int
		want  map[string]bool
	}{
		{0, map[string]bool{"berlin szczecin": true, "goettingen chemnitz": true, "brno katowice": true, "hamburg kiel": false}},
		{1, map[string]bool{"berlin szczecin": false, "goettingen chemnitz": true, "leipzig goettingen": true, "brno katowice": true, "wroclaw opole": true}},               // the last one through Greater Poland
		{2, map[string]bool{"goettingen chemnitz": true, "brno katowice": true, "prague plzen": false, "hamburg kiel": false}},                                              // the first one now through Franconia
		{3, map[string]bool{"plzen dresden": true, "erfurt prague": true, "brno bratislava": true, "ostrava katowice": true, "poprad kosice": true, "hamburg kiel": false}}, // two of them now through Lesser Poland
		{4, map[string]bool{"szczecin katowice": true, "ostrava kosice": true, "berlin poprad": true, "plzen dresden": false, "munich vienna": false, "hamburg kiel": false}},
	} {
		w.exec(`UPDATE route_cache SET map_level = $1`, tc.level)
		again := map[string]bool{}
		for _, r := range w.wantedAgain() {
			again[w.atlas.cityOf(r.way.from)+" "+w.atlas.cityOf(r.way.to)] = true
		}
		for pair, want := range tc.want {
			if again[pair] != want {
				t.Errorf("the roads from %s, known since level %d, are asked for again: %v, want %v", pair, tc.level, again[pair], want)
			}
		}
	}
}

// Roads that cannot lead through Poland are never asked for, and all others are.
func TestOnlySomeRoadsCanBeShorter(t *testing.T) {
	w := newRegion(t)
	at := func(place string) routing.LonLat { return w.position(place) }
	poland := growths[0]
	for _, tc := range []struct {
		from, to string
		atLeast  float64 // km through Poland, as the crow flies
		atMost   float64
	}{
		{"hamburg-altenwerder", "kiel-melsdorf", 500, 600},
		{"prague-malesice", "plzen-borska-pole", 230, 300},
		{"ostrava-kuncice", "berlin-grossbeeren", 430, 470}, // the straight line
		{"dresden-alberthafen", "berlin-grossbeeren", 190, 260},
	} {
		if km := poland.ways().shortest(at(tc.from), at(tc.to)) / 1000; km < tc.atLeast || km > tc.atMost {
			t.Errorf("from %s to %s it is %.0f km through Poland, want %.0f to %.0f", tc.from, tc.to, km, tc.atLeast, tc.atMost)
		}
	}
	if km := asTheCrowFlies(routing.LonLat{Lon: 14.42, Lat: 50.09}, routing.LonLat{Lon: 9.99, Lat: 53.55}) / 1000; math.Abs(km-493) > 5 {
		t.Errorf("from Prague to Hamburg it is %.0f km", km)
	}
	old := oldRoad{meters: 400_000, drive: 5 * time.Hour}
	for _, tc := range []struct {
		km   int64
		more time.Duration
		want bool
	}{{390, 0, true}, {397, 0, false}, {390, -time.Hour, true}, {410, -time.Hour, false}, {390, 9 * time.Minute, true}, {390, 11 * time.Minute, false}, {280, time.Hour, true}} {
		if got := old.isWorse(routing.Route{Meters: tc.km * 1000, Drive: old.drive + tc.more}); got != tc.want {
			t.Errorf("a road of %d km that takes %v longer: better %v, want %v", tc.km, tc.more, got, tc.want)
		}
	}
	if !slices.IsSortedFunc(w.wantedAgain(), func(a, b oldRoad) int { return int(b.saving - a.saving) }) {
		t.Error("the largest savings must come first")
	}
}

// growing is a route planner whose map ends at the Oder until it has grown. Like
// the real one, it moves a point behind the end to the last road that it knows.
type growing struct {
	hasGrown atomic.Bool
	asked    atomic.Int64
	fails    func(asked int64, from, to routing.LonLat) error
}

func (r *growing) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	if n := r.asked.Add(1); r.fails != nil {
		if err := r.fails(n, from, to); err != nil {
			return routing.Route{}, err
		}
	}
	if end := (routing.LonLat{Lon: 14.4, Lat: 53.3}); !r.hasGrown.Load() {
		for _, p := range []*routing.LonLat{&from, &to} {
			if p.Lon > 16.7 && p.Lat > 50.9 { // Wrocław is too far away
				return routing.Route{}, routing.ErrNoRoute
			}
			if p.Lon > end.Lon && p.Lat > 53 { // Szczecin
				*p = end
			}
		}
	}
	return fakeRouter{drive: drive}.Route(ctx, from, to, class)
}

func (w *world) roadsOf(city string, level int) (n int) {
	w.t.Helper()
	w.scan(&n, `SELECT count(*) FROM route_cache WHERE $1 IN (from_city, to_city) AND from_place IS NOT NULL AND NOT is_replaced AND map_level = $2`, city, level)
	return n
}

// The new version runs, and its new map comes later.
func TestNewCitiesOpenWhenTheirMapComes(t *testing.T) {
	w := newEarth(t)
	w.knowRoads()
	for _, city := range []string{"wroclaw", "szczecin"} {
		w.exec(`DELETE FROM route_cache WHERE $1 IN (from_city, to_city)`, city)
	}
	r := &growing{}
	w.router = r
	early := w.found("Early Bird", "wroclaw")
	w.LearnRoads(t.Context())
	if err := w.followMap(t.Context()); err != nil {
		t.Fatal(err)
	}
	// No road may end in Germany and call itself a road to Szczecin.
	if a, b := w.roadsOf("wroclaw", 0), w.roadsOf("szczecin", 0); a+b != 0 {
		t.Fatalf("%d roads of Wrocław and %d of Szczecin on a map without them", a, b)
	}
	if _, err := w.road(t.Context(), way{"berlin-westhafen", "szczecin-police", routing.Artic40}); !errors.Is(err, routing.ErrNoRoute) {
		t.Errorf("a road that ends elsewhere: %v, want ErrNoRoute", err)
	}
	// Players and admins hear why. This map ends before most of the new cities in Poland, too, and before Finland.
	waiting := []string{"Białystok", "Bydgoszcz", "Gdańsk", "Helsinki", "Jyväskylä", "Kuopio", "Lahti", "Łódź", "Lublin", "Olsztyn", "Oulu", "Poznań", "Rovaniemi", "Szczecin", "Tampere", "Toruń", "Turku", "Vaasa", "Warsaw", "Wrocław"}
	if s := w.MapState(); s.IsOld == nil || !*s.IsOld || !slices.Equal(s.NotOpen, waiting) {
		t.Errorf("map = %+v", s)
	}
	truck := w.count(`SELECT id FROM truck WHERE type = 'truck' ORDER BY id LIMIT 1`)
	w.exec(`UPDATE truck SET city_id = 'berlin', place_id = 'berlin-westhafen' WHERE id = $1`, truck)
	quote := func(to string) error {
		_, err := w.Quote(t.Context(), early, Order{TruckID: int64(truck), To: to})
		return err
	}
	if err := quote("wroclaw"); !errors.Is(err, ErrNotOpen) {
		t.Errorf("a trip to a city that is not on the map: %v, want ErrNotOpen", err)
	}

	r.hasGrown.Store(true)
	if err := w.followMap(t.Context()); err != nil {
		t.Fatal(err)
	}
	if n := len(w.plan().missing()); n != 0 {
		t.Errorf("%d roads are still missing", n)
	}
	if s := w.MapState(); s.IsOld == nil || *s.IsOld || len(s.NotOpen) != 0 {
		t.Errorf("map = %+v", s)
	}
	if err := quote("wroclaw"); err != nil {
		t.Errorf("a trip to a city that is open now: %v", err)
	}
	if old, now := w.roadsOf("wroclaw", 0), w.roadsOf("wroclaw", len(growths)); old != 0 || now == 0 {
		t.Errorf("%d new roads count as old, and %d as new", old, now)
	}
	if offers, err := w.Market(t.Context(), early); err != nil || len(offers) == 0 {
		t.Errorf("a company in Wrocław sees %d offers, %v", len(offers), err)
	}
}

// ending is a route planner whose map has only some of the parts. Outside of them, no
// road is near enough.
type ending struct {
	fakeRouter
	level   atomic.Int32
	parts   map[routing.LonLat]int // the first map with that place
	missing atomic.Int64           // questions for a road that is not there
}

func (r *ending) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	if max(r.parts[from], r.parts[to]) > int(r.level.Load()) {
		r.missing.Add(1)
		return routing.Route{}, routing.ErrNoRoute
	}
	return r.fakeRouter.Route(ctx, from, to, class)
}

// A server with two more parts of the map starts while the route planner still has
// the map of the version before. One world has never seen that one either.
func TestTwoPartsComeAtOnce(t *testing.T) {
	for _, before := range []struct{ cities, level int }{{24, 0}, {31, 1}, {39, 3}, {51, 4}, {62, 5}} {
		t.Run(fmt.Sprint(before.cities, " cities"), func(t *testing.T) {
			w := newEarth(t)
			r := &ending{fakeRouter: fakeRouter{drive: drive}, parts: map[routing.LonLat]int{}}
			for i, c := range StartCities {
				for _, p := range w.atlas[c.ID].places {
					switch {
					case i >= 62:
						r.parts[p.position()] = 6 // Finland
					case i >= 51:
						r.parts[p.position()] = 5 // middle and eastern Poland
					case i >= 39:
						r.parts[p.position()] = 4 // Bavaria and Austria
					case i >= 34:
						r.parts[p.position()] = 3 // Slovakia
					case i >= 31:
						r.parts[p.position()] = 2 // Thuringia
					case c.Country == "PL":
						r.parts[p.position()] = 1
					}
				}
			}
			var newer []string
			for _, c := range StartCities[before.cities:] {
				newer = append(newer, c.ID)
			}
			w.forget(StartCities[before.cities:])
			w.knowRoads()
			// As short as possible, so that only the roads of one pair of cities can get
			// shorter.
			w.exec(`UPDATE route_cache r SET meters = least(600000, 111200 * sqrt(((a.lon - b.lon) * cos(radians(a.lat))) ^ 2 + (a.lat - b.lat) ^ 2))
				FROM place a, place b WHERE a.id = r.from_place AND b.id = r.to_place AND r.from_city <> r.to_city`)
			w.exec(`UPDATE route_cache SET map_level = $1`, before.level)
			w.exec(`UPDATE route_cache SET meters = 900000 WHERE from_city = 'goettingen' AND to_city = 'chemnitz'`) // through Thuringia, or through Upper Franconia
			company := w.found("Old Company", "prague")

			r.level.Store(int32(before.level))
			w.start(w.db)
			w.router = r
			w.LearnRoads(t.Context())
			if err := w.followMap(t.Context()); err != nil {
				t.Fatal(err)
			}
			// It asks for the cities, and not for every road that they could have.
			if n := r.missing.Load(); n > 600 {
				t.Errorf("it asked for %d roads that are not on the map", n)
			}
			for _, c := range StartCities {
				roads := w.count(`SELECT count(*) FROM route_cache WHERE '` + c.ID + `' IN (from_city, to_city) AND from_city <> to_city`)
				if isThere := r.parts[w.atlas[c.ID].places[0].position()] <= before.level; isThere != (roads > 0) {
					t.Errorf("with the old map, %s has %d roads", c.Name, roads)
				}
			}
			if n := w.count(`SELECT count(*) FROM route_cache WHERE is_replaced`); n != 0 {
				t.Errorf("%d roads are replaced without a new map", n)
			}
			if offers, err := w.Market(t.Context(), company); err != nil || len(offers) == 0 {
				t.Errorf("the old company sees %d offers, %v", len(offers), err)
			}
			// Nobody can begin where no road leads.
			nobody := func(pgx.Tx, int64) error { t.Error("somebody has founded a company in Rovaniemi"); return nil }
			if err := w.FoundCompany(t.Context(), "Early Bird", "rovaniemi", nobody); !errors.Is(err, ErrNotOpen) {
				t.Errorf("a company in a city that is not on the map: %v, want ErrNotOpen", err)
			}
			world, err := w.World(t.Context())
			must(t, err)
			for _, c := range world.Cities {
				if isThere := r.parts[c.Places[0].position()] <= before.level; c.IsOpen != isThere {
					t.Errorf("open is %v for %s", c.IsOpen, c.Name)
				}
			}

			r.level.Store(int32(len(growths)))
			if err := w.followMap(t.Context()); err != nil {
				t.Fatal(err)
			}
			if n := len(w.plan().missing()); n != 0 {
				t.Errorf("%d roads are still missing", n)
			}
			var old int
			w.scan(&old, `SELECT count(*) FROM route_cache WHERE from_place IS NOT NULL AND NOT is_replaced AND map_level < $1`, len(growths))
			if old != 0 {
				t.Errorf("%d roads still count as those of an older map", old)
			}
			for _, city := range newer {
				if w.open(city) == 0 {
					t.Errorf("%s has no loads", city)
				}
			}
			early := w.found("Early Bird", "rovaniemi")
			if n := w.count(`SELECT count(*) FROM route_cache WHERE is_replaced AND from_city = 'goettingen' AND to_city = 'chemnitz'`); (n > 0) != (before.level < 5) || n != w.count(`SELECT count(*) FROM route_cache WHERE is_replaced`) {
				t.Errorf("%d roads from Göttingen to Chemnitz are replaced, want them and no others, and none through Finland", n)
			}
			if offers, err := w.Market(t.Context(), early); err != nil || len(offers) == 0 {
				t.Errorf("a company in Rovaniemi sees %d offers, %v", len(offers), err)
			}
		})
	}
}

// The route planner has the whole map, but the border to the last part is still closed in this
// world. That is the same as if this part was missing, until somebody opens it.
func TestABorderCanStayClosed(t *testing.T) {
	w := newEarth(t)
	last := growths[len(growths)-1]
	w.forget(StartCities[len(StartCities)-len(last.cities):])
	w.knowRoads()
	w.exec(`UPDATE route_cache SET map_level = $1`, len(growths)-1)
	router := w.router
	w.start(w.db)
	w.router = router
	closed := []string{last.id}
	w.regions = func(context.Context) ([]string, error) { return closed, nil }
	w.LearnRoads(t.Context())
	must(t, w.followMap(t.Context()))
	s := w.MapState()
	if *s.IsOld || len(s.NotOpen) != 0 || len(s.Closed) != len(last.cities) {
		t.Errorf("the map is %+v, want one that is not old, with %d closed cities", s, len(last.cities))
	}
	roads := func() int {
		n := 0
		for _, c := range last.cities {
			n += w.count(`SELECT count(*) FROM route_cache WHERE '` + c + `' IN (from_city, to_city)`)
		}
		return n
	}
	if n := roads(); n != 0 || w.count(`SELECT count(*) FROM route_cache WHERE is_replaced`) != 0 || w.count(`SELECT count(*) FROM route_cache WHERE map_level >= `+fmt.Sprint(len(growths))) != 0 {
		t.Errorf("%d roads lead behind the border, want none, and no other road through it", n)
	}
	nobody := func(pgx.Tx, int64) error { t.Error("somebody has founded a company behind the border"); return nil }
	if err := w.FoundCompany(t.Context(), "Early Bird", last.cities[0], nobody); !errors.Is(err, ErrBorder) {
		t.Errorf("a company behind the border: %v, want ErrBorder", err)
	}

	closed = nil
	w.lookAtBorders()
	must(t, w.followMap(t.Context()))
	if s := w.MapState(); *s.IsOld || len(s.NotOpen)+len(s.Closed) != 0 || roads() == 0 {
		t.Errorf("after the opening, the map is %+v with %d new roads", s, roads())
	}
	w.found("Early Bird", last.cities[0])
}

// The ids of the cities have to be right, and every city is in one part at most.
func TestPartsOfTheMapHaveTheirCities(t *testing.T) {
	seen, ids := map[string]bool{}, map[string]bool{}
	for _, gr := range growths {
		if gr.id == "" || ids[gr.id] || len(gr.cities) == 0 {
			t.Errorf("the part %q needs a name of its own and cities", gr.id)
		}
		ids[gr.id] = true
		for _, id := range gr.cities {
			if seen[id] || !slices.ContainsFunc(StartCities, func(c StartCity) bool { return c.ID == id }) {
				t.Errorf("%s in %s is no city, or it is in two parts", id, gr.id)
			}
			seen[id] = true
		}
		for _, place := range gr.inside {
			if city, _, _ := strings.Cut(place, "-"); !slices.Contains(gr.cities, city) {
				t.Errorf("%s is not in %s", place, gr.id)
			}
		}
	}
}

// The route planner often starts more slowly than the server.
func TestRoutePlannerIsLate(t *testing.T) {
	w := newEarth(t)
	w.knowRoads()
	w.exec(`DELETE FROM route_cache WHERE 'liberec' IN (from_city, to_city)`)
	r := &growing{fails: func(asked int64, _, _ routing.LonLat) error {
		if asked == 1 {
			return routing.ErrUnavailable
		}
		return nil
	}}
	r.hasGrown.Store(true)
	w.router = r
	w.LearnRoads(t.Context())
	if old, now := w.roadsOf("liberec", 0), w.roadsOf("liberec", len(growths)); old != 0 || now == 0 {
		t.Errorf("%d new roads count as old, and %d as new", old, now)
	}
}

func TestOneBrokenRoadHoldsNothingUp(t *testing.T) {
	w := newEarth(t)
	w.knowRoads()
	w.knowSeaRoads()
	from, to := w.position("prague-malesice"), w.position("usti-predlice")
	w.exec(`DELETE FROM route_cache WHERE from_place = 'prague-malesice' AND to_place = 'usti-predlice'`)
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points, stops, has_looked)
		SELECT a.city_id, a.city_id, a.id, b.id, 'van35', 15000, 1200000, '[]', '[]', true FROM place a JOIN place b ON b.city_id = a.city_id AND b.id <> a.id`)
	// Nobody has to look for stops, or for shorter roads to other cities. That would
	// take most of the time.
	w.exec(`UPDATE route_cache SET stops = '[]', stop_ids = '{}', has_looked = true, map_level = $1`, len(growths))
	w.exec(`UPDATE route_cache SET meters = 900000, map_level = 0 WHERE from_city = 'ostrava' AND to_city = 'cottbus'`)
	r := &growing{fails: func(_ int64, a, b routing.LonLat) error {
		if a == from && b == to {
			return routing.ErrUnavailable
		}
		return nil
	}}
	r.hasGrown.Store(true)
	w.router = r
	ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
	defer cancel()
	done := make(chan struct{})
	go func() { defer close(done); w.LearnRoads(ctx) }()
	for ctx.Err() == nil && w.count(`SELECT count(*) FROM route_cache WHERE is_replaced`) == 0 {
		time.Sleep(200 * time.Millisecond)
	}
	if ctx.Err() != nil {
		t.Error("nobody has looked for shorter roads, because one road is broken")
	}
	cancel()
	<-done
}
