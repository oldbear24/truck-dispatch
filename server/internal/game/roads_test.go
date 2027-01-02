package game

import (
	"context"
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func (w *world) plan() *roadPlan {
	w.t.Helper()
	p, err := w.newRoadPlan(w.t.Context())
	if err != nil {
		w.t.Fatal(err)
	}
	return p
}

// work finishes a road plan.
func (w *world) work(p *roadPlan) {
	w.t.Helper()
	for more := true; more; {
		var err error
		if more, err = p.step(w.t.Context()); err != nil {
			w.t.Fatal(err)
		}
	}
}

// openAll follows a road plan until every market has all its offers.
func (w *world) openAll(p *roadPlan) {
	w.t.Helper()
	for slices.ContainsFunc(p.cities, func(city string) bool { return !p.open[city] }) {
		if more, err := p.step(w.t.Context()); err != nil || !more {
			w.t.Fatalf("the plan ends before all markets are open: %v", err)
		}
	}
}

// oldCities are the first twelve, and all that older worlds have. A world with
// only those is enough for most tests, and learns its roads in a quarter of the
// time.
var oldCities = StartCities[:12]

func newRegion(t *testing.T) *world {
	t.Helper()
	w := newEarth(t)
	w.forget(StartCities[len(oldCities):])
	return w
}

// forget takes cities out of a world, as if they had not been added yet.
func (w *world) forget(cities []StartCity) {
	w.t.Helper()
	for _, c := range cities {
		w.exec(`DELETE FROM game_event WHERE payload->>'city' = $1`, c.ID)
		for _, table := range []string{"freight WHERE from_city", "city_character WHERE city_id", "place WHERE city_id", "city WHERE id"} {
			w.exec(`DELETE FROM `+table+` = $1`, c.ID)
		}
	}
	var err error
	if w.atlas, err = readAtlas(w.t.Context(), w.db); err != nil {
		w.t.Fatal(err)
	}
}

// learn does what the server does in the background when it starts.
func (w *world) learn() {
	w.t.Helper()
	w.work(w.plan())
}

// wantSuitablePlaces checks that the cargo of every open offer suits both ends,
// except for the given kinds, which test offers use anywhere.
func (w *world) wantSuitablePlaces(except ...string) {
	w.t.Helper()
	rows, err := w.db.Query(w.t.Context(), `SELECT f.cargo, a.kind, a.city_id = f.from_city, b.kind, b.city_id = f.to_city
		FROM freight f JOIN place a ON a.id = f.from_place JOIN place b ON b.id = f.to_place WHERE f.company_id IS NULL AND f.training_for IS NULL`)
	if err != nil {
		w.t.Fatal(err)
	}
	defer rows.Close()
	n := 0
	for rows.Next() {
		var cargo string
		var from, to sim.PlaceKind
		var here, there bool
		if err := rows.Scan(&cargo, &from, &here, &to, &there); err != nil {
			w.t.Fatal(err)
		}
		if c := sim.CargoByID(cargo); !slices.Contains(except, cargo) && (!c.Suits(from) || !c.Suits(to)) || !here || !there {
			w.t.Errorf("%s goes from a place of the kind %s (in the right city: %v) to %s (%v)", cargo, from, here, to, there)
		}
		n++
	}
	if n == 0 {
		w.t.Error("there are no offers to check")
	}
}

// countingRouter remembers what it was asked for.
type countingRouter struct {
	mapRouter
	mu    *sync.Mutex
	asked *[]routing.LonLat // from and to, one after the other
}

func (c countingRouter) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	*c.asked = append(*c.asked, from, to)
	return c.mapRouter.Route(ctx, from, to, class)
}

// The first start on a small server, where the routing engine needs half a
// second for a road: every city has a load as soon as the server has asked for one
// road for each, and all of them after 10 roads for each, a few minutes in all. The
// rest comes in the background. Each step of the map makes that longer, because
// every city has a road to every other one. The plan asks for two roads at the same
// time, see TestTheServerAsksForTwoRoadsAtOnce. So with 62 cities, it takes 77 minutes,
// and otherwise it would be 155. The limit was 75 minutes with 51 cities. Nobody waits for
// the last roads, so what a player feels has limits of its own: the first load in every city,
// and full markets.
func TestFirstLoadsComeSoon(t *testing.T) {
	const perRoad = time.Second / 2
	w := newEarth(t)
	var asked []routing.LonLat
	var mu sync.Mutex
	count := func() time.Duration { // roads
		mu.Lock()
		defer mu.Unlock()
		return time.Duration(len(asked) / 2)
	}
	w.router = countingRouter{mu: &mu, asked: &asked}
	w.process(0) // the markets are due at once, but there are no roads yet
	if len(asked) != 0 {
		t.Fatalf("the markets asked for %d roads", len(asked)/2)
	}
	var first, full time.Duration
	plan := w.plan()
	for more := true; more; {
		var err error
		if more, err = plan.step(t.Context()); err != nil {
			t.Fatal(err)
		}
		took := count() * perRoad / learnAtOnce
		with, all := 0, 0
		if full == 0 {
			for _, c := range StartCities {
				switch n := w.open(c.ID); {
				case n == w.character(c.ID).Loads:
					with, all = with+1, all+1
				case n > 0:
					with++
				}
			}
		}
		if first == 0 && with == len(StartCities) {
			first = took
		}
		if full == 0 && all == len(StartCities) {
			full = took
		}
	}
	whole := count() * perRoad / learnAtOnce
	t.Logf("at %v for each of %d roads: a load in every city after %v, full markets after %v, all roads after %v", perRoad, len(asked)/2, first, full, whole)
	if first == 0 || first > time.Duration(len(StartCities))*perRoad || full == 0 || full > time.Duration(10*len(StartCities))*perRoad || whole > 90*time.Minute {
		t.Error("that takes too long")
	}
	if first > time.Minute || full > 5*time.Minute {
		t.Error("players wait too long for loads")
	}
	w.wantFullMarkets()
	w.wantSuitablePlaces()
	if n := w.count(`SELECT count(*) FROM route_cache r JOIN place p ON p.id IN (r.from_place, r.to_place) WHERE p.kind = 'town' AND r.vehicle_class = 'artic40'`); n != 0 {
		t.Errorf("%d roads for trucks lead to a town", n)
	}
	pairs := 0
	for _, c := range StartCities {
		pairs += len(w.othersOf(c.ID)) // of the same land
	}
	if n := w.count(`SELECT count(DISTINCT (from_city, to_city)) FROM route_cache WHERE from_city <> to_city AND sea IS NULL`); n != pairs || pairs != 62*61+9*8 {
		t.Errorf("%d pairs of cities have a road, want all %d", n, pairs)
	}
	for _, c := range StartCities { // whatever a city sends can go everywhere, and trucks can reach it
		l, err := w.lanesFrom(t.Context(), w.db, c.ID)
		if err != nil {
			t.Fatal(err)
		}
		for _, id := range slices.Concat(c.Sends, c.Seasonal) {
			reached := map[string]bool{}
			for _, r := range l.roads {
				if sim.CargoByID(id).Carries(r.From, r.To) {
					reached[r.City] = true
					if n := w.count(fmt.Sprintf(`SELECT count(*) FROM route_cache WHERE from_city = '%s' AND to_place = '%s' AND vehicle_class = 'artic40'`, c.ID, r.From.ID)); n != len(w.atlas[c.ID].placesFor(sim.Truck)) { // from the others and from the customer
						t.Fatalf("%d short roads lead to %s", n, r.From.ID)
					}
				}
			}
			if len(reached) != len(w.othersOf(c.ID)) || len(reached) != 8 && len(reached) != 61 {
				t.Errorf("%s from %s can go to %d cities", id, c.Name, len(reached))
			}
		}
	}

	before := len(asked)
	w.start(w.db)
	w.router = countingRouter{mu: &mu, asked: &asked}
	offers := w.count(`SELECT count(*) FROM freight`)
	w.learn()
	if len(asked) != before || w.count(`SELECT count(*) FROM freight`) != offers {
		t.Errorf("a restart asked for %d roads again and changed %d offers to %d", (len(asked)-before)/2, offers, w.count(`SELECT count(*) FROM freight`))
	}
}

// Near cities get every road that freight can use, and far ones a road for each
// cargo that can ever go there, also in a drought.
func TestFarCitiesGetFewRoads(t *testing.T) {
	w := newEarth(t)
	planned := map[[2]string][]way{} // by city
	for _, r := range w.plan().missing() {
		pair := [2]string{w.atlas.cityOf(r.from), w.atlas.cityOf(r.to)}
		planned[pair] = append(planned[pair], r)
	}
	places := map[string]Place{}
	for _, c := range w.atlas {
		for _, p := range c.places {
			places[p.ID] = p
		}
	}
	for city, c := range w.atlas {
		for i, other := range w.othersOf(city) {
			ways, all := planned[[2]string{city, other}], 0
			for _, from := range c.places {
				for _, to := range w.atlas[other].places {
					if w.atlas.useful(city, from, to) {
						all++
					}
				}
			}
			switch {
			case i < nearCities && len(ways) != all:
				t.Errorf("%d roads from %s to %s, want all %d", len(ways), city, other, all)
			case i >= nearCities && len(ways) > len(c.sends)+len(c.seasonal)+len(c.more)+1:
				t.Errorf("%d roads from %s to %s, which is far", len(ways), city, other)
			}
			for _, cargo := range c.allGoods() {
				if !slices.ContainsFunc(c.places, func(from Place) bool {
					return slices.ContainsFunc(w.atlas[other].places, func(to Place) bool { return cargo.carries(from, to) })
				}) {
					if _, special := sim.Split([]string{cargo.ID}); special == nil {
						t.Errorf("%s cannot go from %s to %s at all", cargo.ID, city, other)
					}
					continue // sea goods between two cities without a port
				}
				if !slices.ContainsFunc(ways, func(r way) bool { return cargo.carries(places[r.from], places[r.to]) }) {
					t.Errorf("no road for %s from %s to %s (from ships: %v)", cargo.ID, city, other, cargo.fromShips)
				}
			}
		}
	}
}

// When the map grows, no city needs other roads to the far ones than before. Only
// the nearest city may change, which gets all roads.
func TestRoadsStayWhenTheMapGrows(t *testing.T) {
	large := newEarth(t)
	small := &world{t: t, clock: large.clock}
	small.start(testdb.New(t))
	small.forget(StartCities[len(oldCities):])
	for city, c := range small.atlas {
		for _, other := range c.others[1:] {
			if other == large.atlas[city].others[0] {
				continue
			}
			if before, after := small.waysTo(city, other, c.allGoods()), large.waysTo(city, other, c.allGoods()); !slices.Equal(before, after) {
				t.Errorf("from %s to %s: %v before and %v after", city, other, before, after)
			}
		}
	}
}

// Which roads are known at a moment must not depend on anything secret. So the
// plan is the same in all worlds, apart from the order of the cities.
func TestRoadPlanTellsNothing(t *testing.T) {
	w := newEarth(t)
	var order []string
	for _, c := range StartCities {
		order = append(order, c.ID)
	}
	slices.Sort(order)
	first := func() string {
		w.start(w.db)
		p := w.plan()
		if slices.Equal(p.cities, order) {
			t.Error("everybody can know in which order the markets open")
		}
		p.cities = order
		return fmt.Sprint(p.missing())
	}
	before := first()
	w.exec(`UPDATE city_character SET loads = 9 - loads, pay = 2 - pay, needs = '{steel}'`)
	if after := first(); after != before {
		t.Errorf("other characters lead to another plan:\n%s\n%s", before, after)
	}
}

// The ids of roads count up on the server. Players get others.
func TestRouteIDsCannotBeGuessed(t *testing.T) {
	w := newWholeWorld(t)
	w.process(0)
	offers, err := w.Market(t.Context(), w.ours)
	if err != nil || len(offers) == 0 {
		t.Fatalf("market = %v, %v", offers, err)
	}
	if n := w.count(`SELECT count(*) FROM route_cache WHERE public_id::text !~ '^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'`); n != 0 {
		t.Errorf("%d ids are not random", n)
	}
	if points, err := w.RoutePoints(t.Context(), *offers[0].RouteID); err != nil || len(points) == 0 {
		t.Errorf("points = %s, %v", points, err)
	}
	if _, err := w.RoutePoints(t.Context(), "00000000-0000-4000-8000-000000000001"); !errors.Is(err, ErrNotFound) {
		t.Errorf("a guess leads to %v, want ErrNotFound", err)
	}
}

// brokenRouter fails for one place and works for all others.
type brokenRouter struct {
	fakeRouter
	at  routing.LonLat
	err error
}

func (b brokenRouter) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	if from == b.at || to == b.at {
		return routing.Route{}, b.err
	}
	return b.fakeRouter.Route(ctx, from, to, class)
}

func (w *world) position(place string) routing.LonLat {
	for _, t := range w.atlas {
		for _, p := range t.places {
			if p.ID == place {
				return routing.LonLat{Lon: p.Lon, Lat: p.Lat}
			}
		}
	}
	w.t.Fatalf("there is no %s", place)
	return routing.LonLat{}
}

// Prague sends most of its freight from this place, and Plzeň, the next city,
// has another one that suits only some cargo. Neither may stop a market.
func TestPlaceWithoutARoad(t *testing.T) {
	for _, island := range []string{"prague-malesice", "plzen-nyrany"} {
		t.Run(island, func(t *testing.T) {
			w := newRegion(t)
			w.router = fakeRouter{drive: drive, islands: []routing.LonLat{w.position(island)}}
			w.process(0)
			company := w.found("Early Bird", w.atlas.cityOf(island))
			w.learn()
			w.wantFullMarkets(w.atlas.cityOf(island)) // which got a welcome too
			if n := w.count(`SELECT count(*) FROM freight WHERE '` + island + `' IN (from_place, to_place)`); n != 0 {
				t.Errorf("%d offers for a place without a road", n)
			}
			if n := w.open(w.atlas.cityOf(island)); n < 3 {
				t.Errorf("%d offers in the city around it", n)
			}
			// The first truck must not start where it can never leave.
			trucks, err := w.Trucks(t.Context(), company)
			if err != nil || *trucks[0].PlaceID == island {
				t.Fatalf("trucks = %+v, %v", trucks, err)
			}
			offers, err := w.Market(t.Context(), company)
			if err != nil {
				t.Fatal(err)
			}
			for _, f := range offersFor(sim.Truck, offers) {
				if _, err := w.Quote(t.Context(), company, Order{TruckID: trucks[0].ID, FreightID: f.ID}); err != nil {
					t.Errorf("the truck cannot reach %+v: %v", f, err)
				}
			}
		})
	}
}

// The routing engine fails again and again for one place, for example because
// of an error in the map. All others must get their roads.
func TestBrokenRoadDoesNotStopThePlan(t *testing.T) {
	w := newRegion(t)
	const broken = "kiel-melsdorf"
	w.router = brokenRouter{fakeRouter{drive: drive}, w.position(broken), routing.ErrUnavailable}
	w.process(0)
	plan := w.plan()
	others := func(ways []way) int {
		return len(slices.DeleteFunc(slices.Clone(ways), func(w way) bool { return w.from == broken || w.to == broken }))
	}
	for steps := 0; steps%20 > 0 || others(plan.missing()) > 0; steps++ {
		if more, _ := plan.step(t.Context()); !more || steps > 2_500 {
			t.Fatalf("after %d steps the plan has stopped (%v), but roads are missing", steps, !more)
		}
	}
	if len(plan.missing()) == 0 {
		t.Error("nothing is missing, so this proves nothing")
	}
	for city := range w.atlas {
		if w.open(city) == 0 {
			t.Errorf("%s has no loads", city)
		}
	}
	// Most freight from Kiel starts at that place, but a new company can live there.
	w.found("Unlucky", "kiel")
	w.process(0)
	if n := w.open("kiel"); n < 3 {
		t.Errorf("a new company in Kiel finds %d loads", n)
	}
	w.router = fakeRouter{drive: drive}
	w.work(plan)
	w.wantFullMarkets("kiel") // which has more than usual, because of the new company
}

// If the last roads fail again and again, the server goes on to look for stops
// away from the others.
func TestBrokenRoadsLeaveTimeForOthers(t *testing.T) {
	w := newWholeWorld(t)
	w.exec(`INSERT INTO border (region) VALUES ('finland')`) // or the roads over the sea would be missing, too
	w.start(w.db)
	w.knowVanRoads()
	w.exec(`DELETE FROM route_cache WHERE from_place = 'prague-malesice' AND to_place = 'usti-predlice' OR from_place = 'usti-predlice' AND to_place = 'prague-malesice'`)
	w.router = mapRouter{routing.ErrUnavailable}
	plan := w.plan()
	for i := range 3 {
		if missing := len(plan.missing()); missing != 2 || plan.onlyFailures() != (i == 2) {
			t.Errorf("after %d failures %d roads are missing, only failures: %v", i, missing, plan.onlyFailures())
		}
		if more, err := plan.step(t.Context()); !more || err == nil {
			t.Fatalf("the plan goes on: %v, %v", more, err)
		}
	}
}

// A routing engine that never answers must not hold up trips, markets and
// players whose roads are known.
func TestHangingRoutingEngineHoldsNothingUp(t *testing.T) {
	w := newWholeWorld(t)
	w.exec(`DELETE FROM route_cache WHERE from_city NOT IN ('prague', 'hamburg')`)
	w.exec(`DELETE FROM freight`) // what waited for the two new companies
	w.router = hangingRouter{}
	ctx, cancel := context.WithCancel(t.Context())
	var server sync.WaitGroup
	server.Go(func() { w.Run(ctx) })
	defer server.Wait()
	defer cancel()
	soon := func(what string, done func() bool) {
		t.Helper()
		for deadline := time.Now().Add(10 * time.Second); !done(); time.Sleep(10 * time.Millisecond) {
			if time.Now().After(deadline) {
				t.Fatalf("%s: nothing happens", what)
			}
		}
	}
	soon("markets", func() bool { return w.open("prague") == w.character("prague").Loads })
	w.dispatch(keyA)
	w.book(w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day), keyB)
	w.clock.advance(tripTime)
	w.wakeWorker()
	soon("trips", func() bool { k := w.truck(); return k.Trip != nil && k.Trip.To == "kiel" })
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events failed", n)
	}
}

func TestRunLearnsRoads(t *testing.T) {
	w := newEarth(t)
	ctx, cancel := context.WithCancel(t.Context())
	var server sync.WaitGroup
	server.Go(func() { w.Run(ctx) })
	for deadline := time.Now().Add(30 * time.Second); w.count(`SELECT count(*) FROM freight`) == 0; time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("no market opened")
		}
	}
	cancel()
	server.Wait() // also in the middle of the plan
}

func TestEmptyTripEndsAtTheMainPlace(t *testing.T) {
	w := newWholeWorld(t)
	q := w.quote(Order{TruckID: 1, To: "hamburg"})
	if len(q.Legs) != 1 || *q.Legs[0].FromPlace != "prague-malesice" || *q.Legs[0].ToPlace != "hamburg-altenwerder" || q.Legs[0].Loaded {
		t.Errorf("legs = %+v", q.Legs)
	}
	// It must not follow the offers there, which the player cannot see.
	w.quiet()
	w.offerAt("hamburg-allermoehe", "kiel-melsdorf", 5_000*sim.Euro, day, 5*day)
	if again := w.quote(Order{TruckID: 1, To: "hamburg"}); *again.Legs[0].ToPlace != "hamburg-altenwerder" {
		t.Errorf("legs = %+v, want the same as before", again.Legs)
	}
	w.dispatch(keyA)
	w.arrive()
	w.wantIn("hamburg")
	if k := w.truck(); *k.PlaceID != "hamburg-altenwerder" {
		t.Errorf("truck = %+v, want it at the main place", k)
	}
}

func TestEmptyTripWithoutARoadToTheMainPlace(t *testing.T) {
	w := newWholeWorld(t)
	ends := func(city string) string {
		t.Helper()
		q, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: city})
		if err != nil {
			t.Fatalf("to %s: %v", city, err)
		}
		return *q.Legs[0].ToPlace
	}
	places := w.atlas["hamburg"].places
	w.exec(`DELETE FROM route_cache WHERE to_city = 'hamburg'`)
	w.router = brokenRouter{fakeRouter{drive: drive}, w.position(places[0].ID), routing.ErrNoRoute}
	if got := ends("hamburg"); got != places[1].ID {
		t.Errorf("without a road to %s it ends at %s, want %s", places[0].ID, got, places[1].ID)
	}

	// Without the routing engine, a road that is known already has to do.
	other := w.atlas["berlin"].placesFor(sim.Truck)[3].ID
	w.exec(`DELETE FROM route_cache WHERE to_city = 'berlin' AND to_place <> $1`, other)
	w.exec(`DELETE FROM route_cache WHERE to_city = 'kiel'`)
	w.router = mapRouter{routing.ErrUnavailable}
	if got := ends("berlin"); got != other {
		t.Errorf("it ends at %s, want the only known place", got)
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: "kiel"}); !errors.Is(err, routing.ErrUnavailable) {
		t.Errorf("without any road: %v, want ErrUnavailable", err)
	}
}

func TestWorldShowsPlaces(t *testing.T) {
	w := newWholeWorld(t)
	v, err := w.World(t.Context())
	if err != nil || len(v.Cities) != len(StartCities) {
		t.Fatalf("world = %+v, %v", v, err)
	}
	var names []string
	for _, c := range v.Cities {
		names = append(names, c.Name)
	}
	if got := strings.Join(names[:6], ", ") + ", ..., " + strings.Join(names[len(names)-3:], ", "); got != "Augsburg, Banská Bystrica, Berlin, Białystok, Bratislava, Braunschweig, ..., Würzburg, Zielona Góra, Žilina" {
		t.Errorf("the cities are in the order %s", got)
	}
	for _, c := range v.Cities {
		if len(c.Places) < 3 || c.Places[0].ID != w.main(c.ID) {
			t.Errorf("%s has the places %+v", c.Name, c.Places)
		}
		for _, p := range c.Places {
			if p.Name == "" || p.Kind == "" || p.Lon == 0 || !strings.HasPrefix(p.ID, c.ID+"-") {
				t.Errorf("%s has the place %+v", c.Name, p)
			}
		}
	}
}

// While an older world learns the roads to new cities, the markets of the old
// ones go on as always, and nothing in the world is lost.
func TestOlderWorldGetsMoreCities(t *testing.T) {
	w, first := newRegion(t), len(oldCities)
	w.knowRoads()
	w.knowVanRoads()
	w.ours = w.found("Old Company", "prague")
	hour := w.Game.clock.Real(marketInterval)
	for range 6 { // the markets are not full any more, as in every world
		w.clock.advance(hour)
		w.process(0)
	}
	market, err := w.Market(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: offersFor(sim.Truck, market)[0].ID}, keyA); err != nil {
		t.Fatal(err)
	}
	truck, characters := w.vehicle(1), w.characters()
	things := map[string]string{
		"places":  `SELECT p::text FROM place p WHERE city_id = ANY ($1) ORDER BY id`,
		"roads":   `SELECT r.id::text || r.public_id FROM route_cache r WHERE from_city = ANY ($1) AND to_city = ANY ($1) ORDER BY id`,
		"offers":  `SELECT f::text FROM freight f WHERE from_city = ANY ($1) ORDER BY id`,
		"markets": `SELECT e::text FROM game_event e WHERE payload->>'city' = ANY ($1) AND done_at IS NULL ORDER BY id`,
		"weather": `SELECT w::text FROM weather w WHERE $1::text[] IS NOT NULL ORDER BY region, day`,
	}
	var old []string
	for _, c := range oldCities {
		old = append(old, c.ID)
	}
	read := func(sql string) []string {
		rows, err := w.db.Query(t.Context(), sql, old)
		if err != nil {
			t.Fatal(err)
		}
		list, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		return list
	}
	before := map[string][]string{}
	for name, sql := range things {
		if before[name] = read(sql); len(before[name]) == 0 {
			t.Fatalf("no %s to compare", name)
		}
	}

	w.start(w.db)
	w.router = fakeRouter{drive: drive}
	for name, sql := range things {
		if after := read(sql); !slices.Equal(after, before[name]) {
			t.Errorf("%s: %d before and %d after the update, or others", name, len(before[name]), len(after))
		}
	}
	if k := w.vehicle(1); !reflect.DeepEqual(k, truck) {
		t.Errorf("truck = %+v, want %+v", k, truck)
	}
	good := 0
	for city, c := range w.characters() {
		if was, isOld := characters[city]; isOld && !reflect.DeepEqual(c, was) {
			t.Errorf("%s was %+v and is %+v", city, was, c)
		} else if !isOld && c.Loads >= 5 {
			good++
		}
	}
	if added := len(StartCities) - first; good != added/2 && good != (added+1)/2 {
		t.Errorf("%d of %d new cities have many loads, want one half", good, added)
	}

	// An hour of the game passes with every 40 roads. Nothing disappears from an
	// old market before its time. All markets are full after ten roads for each city, as in
	// TestFirstLoadsComeSoon.
	plan := w.plan()
	for steps := 1; steps <= 10*len(StartCities); steps++ {
		if _, err := plan.step(t.Context()); err != nil {
			t.Fatal(err)
		}
		if steps == len(StartCities) {
			for _, c := range StartCities[first:] {
				if w.open(c.ID) == 0 {
					t.Errorf("%s has no load after %d roads", c.Name, steps)
				}
			}
		}
		if steps%40 > 0 {
			continue
		}
		open := read(`SELECT id::text FROM freight WHERE from_city = ANY ($1) AND company_id IS NULL AND training_for IS NULL AND expires_at > '` + w.clock.now().Add(hour).Format(time.RFC3339Nano) + `'`)
		w.clock.advance(hour)
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		still := read(`SELECT id::text FROM freight WHERE from_city = ANY ($1)`)
		for _, id := range open {
			if !slices.Contains(still, id) {
				t.Errorf("after %d roads, offer %s is gone", steps, id)
			}
		}
		for _, c := range oldCities {
			if n := w.open(c.ID); n == 0 {
				t.Errorf("after %d roads, %s has no loads", steps, c.Name)
			}
		}
	}
	for _, c := range StartCities {
		if !plan.open[c.ID] {
			t.Errorf("the market of %s has not opened", c.Name)
		}
	}
	// Old markets get to know the new cities one load after the other.
	for range 24 {
		w.clock.advance(hour)
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
	}
	for _, way := range []string{"from_city = ANY ($1) AND NOT to_city", "NOT from_city = ANY ($1) AND to_city"} {
		if len(read(`SELECT id::text FROM freight WHERE `+way+` = ANY ($1)`)) == 0 {
			t.Errorf("no load goes between old and new cities: %s", way)
		}
	}
	w.found("New Company", StartCities[first].ID)
}
