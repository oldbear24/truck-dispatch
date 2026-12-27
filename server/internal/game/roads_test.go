package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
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
	asked *[]routing.LonLat // from and to, one after the other
}

func (c countingRouter) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	*c.asked = append(*c.asked, from, to)
	return c.mapRouter.Route(ctx, from, to, class)
}

// The first start on a small server, where the routing engine needs half a
// second for a road: every city has a load after 6 seconds and all of them
// after 2 minutes. The rest comes in the background.
func TestFirstLoadsComeSoon(t *testing.T) {
	const perRoad = time.Second / 2
	w := newEarth(t)
	var asked []routing.LonLat
	w.router = countingRouter{asked: &asked}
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
		took := time.Duration(len(asked)/2) * perRoad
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
	whole := time.Duration(len(asked)/2) * perRoad
	t.Logf("at %v for each of %d roads: a load in every city after %v, full markets after %v, all roads after %v", perRoad, len(asked)/2, first, full, whole)
	if first == 0 || first > 6*time.Second || full == 0 || full > 2*time.Minute || whole > 19*time.Minute {
		t.Error("that takes too long")
	}
	w.wantFullMarkets()
	w.wantSuitablePlaces()
	if n := w.count(`SELECT count(DISTINCT (from_city, to_city)) FROM route_cache WHERE from_city <> to_city`); n != 12*11 {
		t.Errorf("%d pairs of cities have a road, want all", n)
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
			if len(reached) != len(StartCities)-1 {
				t.Errorf("%s from %s can go to %d cities", id, c.Name, len(reached))
			}
		}
	}

	before := len(asked)
	w.start(w.db)
	w.router = countingRouter{asked: &asked}
	offers := w.count(`SELECT count(*) FROM freight`)
	w.learn()
	if len(asked) != before || w.count(`SELECT count(*) FROM freight`) != offers {
		t.Errorf("a restart asked for %d roads again and changed %d offers to %d", (len(asked)-before)/2, offers, w.count(`SELECT count(*) FROM freight`))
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
	w := newWorld(t)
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
			w := newEarth(t)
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
	w := newEarth(t)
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
	for _, c := range StartCities {
		if w.open(c.ID) == 0 {
			t.Errorf("%s has no loads", c.Name)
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

// A routing engine that never answers must not hold up trips, markets and
// players whose roads are known.
func TestHangingRoutingEngineHoldsNothingUp(t *testing.T) {
	w := newWorld(t)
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
	w := newWorld(t)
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
	w := newWorld(t)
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
	w := newWorld(t)
	v, err := w.World(t.Context())
	if err != nil || len(v.Cities) != len(StartCities) {
		t.Fatalf("world = %+v, %v", v, err)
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
