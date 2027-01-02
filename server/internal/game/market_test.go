package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// hangingRouter never answers.
type hangingRouter struct{}

func (hangingRouter) Route(ctx context.Context, _, _ routing.LonLat, _ string) (routing.Route, error) {
	<-ctx.Done()
	return routing.Route{}, fmt.Errorf("%w: %v", routing.ErrUnavailable, ctx.Err())
}

// mapRouter knows about how far the cities are apart. A nil error means that
// it answers.
type mapRouter struct{ err error }

func (m mapRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	if m.err != nil {
		return routing.Route{}, m.err
	}
	km := 1.25 * 111.2 * math.Hypot((to.Lon-from.Lon)*math.Cos(from.Lat*math.Pi/180), to.Lat-from.Lat)
	took := time.Duration(km / 72 * float64(time.Hour)).Truncate(time.Millisecond)
	return routing.Route{Meters: int64(km * 1000), Drive: took, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: took}}}, nil
}

// quiet clears the market and stops it, so that only the test adds offers.
func (w *world) quiet() {
	w.t.Helper()
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
}

func (w *world) exec(sql string, args ...any) {
	w.t.Helper()
	if _, err := w.db.Exec(w.t.Context(), sql, args...); err != nil {
		w.t.Fatal(err)
	}
}

// sees returns the cities whose offers a company can see.
func (w *world) sees(company int64) []string {
	w.t.Helper()
	offers, err := w.Market(w.t.Context(), company)
	if err != nil || offers == nil {
		w.t.Fatalf("market = %v, %v, want a list", offers, err)
	}
	cities := []string{}
	for _, f := range offers {
		if !slices.Contains(cities, f.From) {
			cities = append(cities, f.From)
		}
	}
	return cities
}

func (w *world) wantSees(company int64, want ...string) {
	w.t.Helper()
	if got := w.sees(company); !slices.Equal(got, want) {
		w.t.Errorf("company %d sees offers in %v, want %v", company, got, want)
	}
}

// open counts the offers for trucks, without the training trips.
func (w *world) open(city string) int {
	w.t.Helper()
	return w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE from_city = '%s' AND `+usualOffer+` AND company_id IS NULL AND expires_at > '%s'`,
		city, w.clock.now().Format(time.RFC3339Nano)))
}

func TestMarketFollowsTheCharacters(t *testing.T) {
	w := newWholeWorld(t)
	w.exec(`DELETE FROM freight`) // what waited for the two new companies
	w.process(0)
	w.wantFullMarkets()
	w.start(w.db) // a restart must not add a second market to a city
	for range 8 {
		w.clock.advance(90 * time.Minute)
		w.process(0)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'market_tick' AND done_at IS NULL`); n != len(StartCities) {
		t.Errorf("%d markets are scheduled, want one per city", n)
	}
	for _, c := range StartCities {
		w.wantUsualLoads(c.ID)
		if n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE from_city = '%s' AND training_for IS NULL AND NOT cargo = ANY ('{%s}')`, c.ID, joined(slices.Concat(c.Sends, c.Seasonal, c.More.Sends)))); n != 0 {
			t.Errorf("%s sends %d loads that it does not have", c.Name, n)
		}
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE training_for IS NULL AND (from_city = to_city OR due_at <= expires_at OR meters <> 650000 OR tonnes < 1)`); n != 0 {
		t.Errorf("%d bad offers", n)
	}
	w.wantSuitablePlaces()
	market, err := w.Market(t.Context(), w.ours)
	if err != nil || len(market) == 0 {
		t.Fatalf("market = %v, %v", market, err)
	}
	for _, f := range market {
		if f.RouteID == nil {
			t.Errorf("offer without a route for the map: %+v", f)
		}
	}
}

// wantUsualLoads checks that a city has as many usual loads as its character says at most.
// When all of them end soon, the market adds one more, so that nobody gets stuck there.
// Then the city has too many for a moment.
func (w *world) wantUsualLoads(city string) {
	w.t.Helper()
	lasting := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE from_city = '%s' AND `+usualOffer+` AND company_id IS NULL AND expires_at > '%s'`,
		city, w.clock.now().Add(w.Game.clock.Real(alwaysOpen)).Format(time.RFC3339Nano)))
	if n, most := w.open(city), w.character(city).Loads; n < 1 || n > most && (n > most+1 || lasting > 1) {
		w.t.Errorf("%s has %d usual loads of %d, and %d of them stay for a while", city, n, most, lasting)
	}
}

// wantFullMarkets checks that every city has as many offers as its character
// says, except for some cities.
func (w *world) wantFullMarkets(except ...string) {
	w.t.Helper()
	for city := range w.atlas {
		if n, want := w.open(city), w.character(city).Loads; n != want && !slices.Contains(except, city) {
			w.t.Errorf("%s has %d offers, want %d", city, n, want)
		}
	}
}

func joined(list []string) (s string) {
	for i, v := range list {
		if i > 0 {
			s += ","
		}
		s += v
	}
	return s
}

func TestMarketSkipsACityWithoutRoads(t *testing.T) {
	w := newRegion(t)
	var kiel []routing.LonLat
	for _, p := range w.atlas["kiel"].places {
		kiel = append(kiel, routing.LonLat{Lon: p.Lon, Lat: p.Lat})
	}
	w.router = fakeRouter{drive: drive, islands: kiel}
	w.process(0)
	w.learn()
	if n := w.count(`SELECT count(*) FROM freight WHERE 'kiel' IN (from_city, to_city)`); n != 0 {
		t.Errorf("%d offers for a place without a road", n)
	}
	w.wantFullMarkets("kiel")
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events failed, want none", n)
	}

	// A company there cannot get loads, but it must not break anything either.
	islander := w.found("Islander", "kiel")
	w.wantSees(islander)
	if notes := w.notebook(islander); len(notes) != 1 || notes[0].LoadsTo != 0 || notes[0].AveragePay != nil {
		t.Errorf("notebook = %+v, want a home without loads", notes)
	}
	w.process(0)
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events failed, want none", n)
	}
}

func TestLastOfferIsReplacedAtOnce(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	last := w.offer("prague", "hamburg", 900*sim.Euro, day, 5*day)
	order := Order{TruckID: 1, FreightID: last}
	w.quote(order)
	router := w.router
	w.router = nil // the replacement must not need the routing engine
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d offers in Prague, want a new one", n)
	}
	w.wantSuitablePlaces("steel")

	only := w.offer("hamburg", "prague", 900*sim.Euro, day, 5*day)
	w.router = router
	w.quote(next(only))
	w.router = nil
	w.book(only, keyB)
	w.router = router
	if n := w.open("hamburg"); n != 1 {
		t.Errorf("%d offers in Hamburg after a booking, want a new one", n)
	}
	w.park(2, "prague")
	offers, err := w.Market(t.Context(), w.rival)
	if err != nil || len(offers) != 1 || offers[0].ID == last {
		t.Fatalf("a rival finds %+v, %v; want the new offer", offers, err)
	}
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: offers[0].ID}, "00000000-0000-4000-8000-00000000000c"); err != nil {
		t.Errorf("the new offer cannot be taken: %v", err)
	}
}

// An offer that is about to expire does not help the next truck.
func TestLastOfferThatStaysIsReplaced(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.offer("prague", "berlin", 900*sim.Euro, time.Hour, 5*day)
	taken := w.offer("prague", "hamburg", 900*sim.Euro, day, 5*day)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: taken}, keyA); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != 2 {
		t.Errorf("%d offers, want the old one and a new one", n)
	}
	w.offer("prague", "berlin", 900*sim.Euro, day, 5*day)
	before := w.open("prague")
	w.park(2, "prague")
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)}, keyB); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != before {
		t.Errorf("%d offers, want %d: a city that has some gets no gift", n, before)
	}
}

// Looks at a poor city every quarter of a game hour, also between the ticks.
func TestACityNeverRunsOut(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE city_character SET loads = 2 WHERE city_id = 'berlin'`)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' <> 'berlin'`)
	w.process(0)
	for i := range 4 * 24 * 5 {
		w.clock.advance(time.Hour / 16)
		if n := w.open("berlin"); n < 1 || n > 4 {
			t.Fatalf("%d offers in Berlin after %d quarters of an hour", n, i)
		}
		w.process(0)
	}
}

func TestTwoCompaniesWantTheLastOffer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.park(2, "prague")
	last := w.offer("prague", "berlin", 900*sim.Euro, day, 5*day)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Go(func() { errs[0] = w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: last}, keyA) })
	wg.Go(func() { errs[1] = w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: last}, keyB) })
	wg.Wait()
	if (errs[0] == nil) == (errs[1] == nil) || !errors.Is(errors.Join(errs...), ErrFreightGone) {
		t.Errorf("errors = %v, want one success and one ErrFreightGone", errs)
	}
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d offers left, want one new one for the loser", n)
	}
}

// Each company takes one of the last two offers, and neither can see yet what
// the other one does.
func TestTwoCompaniesTakeTheLastTwoOffers(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.park(2, "prague")
	first := Order{TruckID: 1, FreightID: w.offer("prague", "berlin", 900*sim.Euro, day, 5*day)}
	second := Order{TruckID: 2, FreightID: w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)}
	if err := w.during(func(tx pgx.Tx) error {
		p, err := w.prepare(t.Context(), w.ours, first)
		if err != nil {
			return err
		}
		return w.Game.start(t.Context(), tx, w.ours, first, p, keyA)
	}, func() error { return w.Dispatch(t.Context(), w.rival, second, keyB) }); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d offers left, want a new one", n)
	}
}

// The market clears expired offers at the same time as somebody takes the last
// one that stays.
func TestLastOfferIsTakenDuringATick(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	order := Order{TruckID: 1, FreightID: w.offer("prague", "berlin", 900*sim.Euro, day, 5*day)}
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'market_tick', '{"city": "prague"}')`, w.clock.now())
	if err := w.during(func(tx pgx.Tx) error {
		p, err := w.prepare(t.Context(), w.ours, order)
		if err != nil {
			return err
		}
		return w.Game.start(t.Context(), tx, w.ours, order, p, keyA)
	}, w.processDue); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n < 1 {
		t.Error("nothing is left")
	}
}

func TestMarketWorksWithoutTheRoutingEngine(t *testing.T) {
	w := newWorld(t)
	w.exec(`DELETE FROM route_cache`)
	if _, err := w.road(t.Context(), way{"berlin-grossbeeren", "prague-horni-pocernice", routing.Artic40}); err != nil {
		t.Fatal(err)
	}
	w.router = mapRouter{routing.ErrUnavailable}
	w.clock.advance(10 * day) // everything has expired
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if n := w.open("berlin"); n != w.character("berlin").Loads {
		t.Errorf("%d offers in Berlin, want all of them, because one road is known", n)
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE from_city = 'berlin' AND to_city <> 'prague'`); n != 0 {
		t.Errorf("%d offers along unknown roads", n)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0 AND payload->>'city' = 'berlin'`); n != 0 {
		t.Error("the market in Berlin failed")
	}
}

func TestMarketOpensWhenTheRoutingEngineAnswers(t *testing.T) {
	w := newRegion(t)
	w.router = mapRouter{routing.ErrUnavailable}
	plan := w.plan()
	for range 5 { // hours without an answer
		w.process(0)
		if more, err := plan.step(t.Context()); !more || !errors.Is(err, routing.ErrUnavailable) {
			t.Errorf("a step without the routing engine: %v, %v; want another try", more, err)
		}
		w.clock.advance(marketInterval / 4)
	}
	if n := w.count(`SELECT count(*) FROM freight`) + w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d offers or failed events, want every city to wait", n)
	}
	w.router = mapRouter{}
	w.work(plan)
	w.wantFullMarkets()
}

func TestMarketIsHidden(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	add := func() (hamburg int64) {
		for _, c := range []string{"prague", "berlin", "kiel"} {
			w.offer(c, "rostock", 900*sim.Euro, 20*day, 25*day)
		}
		return w.offer("hamburg", "kiel", 900*sim.Euro, 20*day, 25*day)
	}
	next := add()
	w.wantSees(w.ours, "prague")
	w.wantSees(w.rival, "hamburg")
	w.wantSees(999)

	w.dispatch(keyA) // to Hamburg
	w.wantSees(w.ours, "hamburg")
	w.wantSees(w.rival, "hamburg")
	w.offer("hamburg", "berlin", 900*sim.Euro, 20*day, 25*day)
	w.book(next, keyB)
	w.wantSees(w.ours, "hamburg", "kiel") // so that a load can follow after that one
	w.wantSees(w.rival, "hamburg")
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.wantSees(w.ours, "hamburg")
	w.book(next, "00000000-0000-4000-8000-00000000000c")
	w.arrive()
	w.wantTrip("kiel")
	w.wantSees(w.ours, "kiel")
	w.arrive()
	w.wantIn("kiel")
	w.wantSees(w.ours, "kiel")

	w.anotherTruck("berlin")
	w.wantSees(w.ours, "berlin", "kiel")
	w.wantSees(w.rival, "hamburg")
	w.exec(`DELETE FROM trailer WHERE truck_id = 2`)
	w.exec(`DELETE FROM truck WHERE id = 2`)
	w.wantSees(w.rival) // a company without a truck
}

// The answer for an offer that a company cannot see must be the same, to the
// letter, as for one that does not exist, was taken or has expired.
func TestHiddenOffersLookGone(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	hidden := w.offer("berlin", "kiel", 900*sim.Euro, day, 5*day)
	taken := w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)
	w.exec(`UPDATE freight SET company_id = $1 WHERE id = $2`, w.rival, taken)
	expired := w.offer("prague", "kiel", 900*sim.Euro, 0, 5*day)

	check := func(name string, ask func(id int64) error) {
		t.Helper()
		for _, id := range []int64{hidden, taken, expired, 999_999} {
			if err := ask(id); err != ErrFreightGone {
				t.Errorf("%s of offer %d: %v, want plainly ErrFreightGone", name, id, err)
			}
		}
	}
	quote := func(id int64) error {
		_, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: id})
		return err
	}
	quoteNext := func(id int64) error { _, err := w.Quote(t.Context(), w.ours, next(id)); return err }
	send := func(id int64) error { return w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, keyB) }
	book := func(id int64) error { return w.Book(t.Context(), w.ours, 1, id, keyB) }
	check("quote", quote)
	check("quote for later", quoteNext)
	check("dispatch", send)
	check("booking", book)
	w.dispatch(keyA)
	check("quote on the road", quoteNext)
	check("booking on the road", book)
	if !w.onMarket(hidden) {
		t.Error("the hidden offer must stay on the market")
	}

	// With a truck in Berlin the company knows the offer, so the first truck can
	// drive there empty.
	w.anotherTruck("berlin")
	if err := quoteNext(hidden); err != nil {
		t.Errorf("quote for a truck in another city: %v", err)
	}
}

func TestNewCompanyFindsLoads(t *testing.T) {
	w := newEarth(t)
	w.router = mapRouter{}
	w.process(0)
	for i, c := range StartCities {
		if i == len(StartCities)/2 {
			w.openAll(w.plan()) // one half finds an empty city, the other one a market
		}
		for _, name := range []string{"First of ", "Second of "} { // the second one must not live on what the first one left
			before := w.open(c.ID)
			company := w.found(name+c.Name, c.ID)
			offers, err := w.Market(t.Context(), company)
			// Some can be too heavy. Those come on top, and the notebook does not count them.
			offers = slices.DeleteFunc(offersFor(sim.Truck, offers), func(f Freight) bool { return f.TooHeavy > 0 })
			if err != nil || len(offers) < 3 {
				t.Fatalf("%s starts with %+v, %v; want at least 3 loads", c.Name, offers, err)
			}
			truck := int64(w.count(fmt.Sprint(`SELECT id FROM truck WHERE type = 'truck' AND company_id = `, company)))
			good := 0
			for _, f := range offers {
				if f.From != c.ID {
					t.Errorf("offer %+v is not at home in %s", f, c.Name)
				}
				q, err := w.Quote(t.Context(), company, Order{TruckID: truck, FreightID: f.ID})
				if err != nil {
					t.Fatal(err)
				}
				if f.Meters <= w.isNear(c.ID) && len(q.Legs) == 1 && q.Penalty == 0 && q.Profit >= q.Costs.Total()/4 {
					good++
				}
			}
			if good == 0 {
				t.Errorf("%s has no short load with a clear profit where the truck stands: %+v", c.Name, offers)
			}
			if n := w.open(c.ID); n <= before {
				t.Errorf("%s has %d offers after %d, want a new one for every company", c.Name, n, before)
			}
			if notes := w.notebook(company); len(notes) != 1 || notes[0].City != c.ID || notes[0].Visits != 1 || notes[0].LoadsTo != len(offers) {
				t.Errorf("notebook = %+v, want the %d loads at home", notes, len(offers))
			}
		}
	}
}

func TestSignUpDoesNotWaitForever(t *testing.T) {
	w := newEarth(t)
	w.router = hangingRouter{}
	start := time.Now()
	w.found("Patient", "dresden")
	if took := time.Since(start); took > 2*routingPatience {
		t.Errorf("founding a company took %v", took)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'welcome'`); n != 1 {
		t.Errorf("%d welcomes are planned, want one for later", n)
	}
}

func TestCompanyIsFoundedWithoutTheRoutingEngine(t *testing.T) {
	w := newEarth(t)
	w.quiet()
	w.router = mapRouter{routing.ErrUnavailable}
	founded := w.clock.now()
	company := w.found("Early Bird", "dresden")
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantSees(company)
	if notes := w.notebook(company); len(notes) != 0 {
		t.Errorf("notebook = %+v, want nothing before the city has loads", notes)
	}
	w.router = mapRouter{}
	w.clock.advance(retryDelay)
	w.process(0)
	w.wantSees(company) // the event leaves it to the road plan to ask
	plan := w.plan()
	for w.count(`SELECT count(*) FROM route_cache WHERE from_city = 'dresden'`) == 0 {
		if _, err := plan.step(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	w.clock.advance(retryDelay)
	w.process(0)
	w.wantSees(company, "dresden")
	if n := w.open("dresden"); n < 3 {
		t.Errorf("%d loads, want at least 3", n)
	}
	if notes := w.notebook(company); len(notes) != 1 || notes[0].LastVisitAt != founded.UnixMilli() || notes[0].LoadsFrom != w.open("dresden") {
		t.Errorf("notebook = %+v, want the day the company was founded", notes)
	}
	before := w.open("dresden")
	w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'welcome'`)
	w.process(0)
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'welcome' AND done_at IS NULL`); n != 0 || w.open("dresden") != before {
		t.Errorf("the repeated event changed something: %d offers, had %d", w.open("dresden"), before)
	}
}

// Loads for special trailers come on top of the usual ones, one by one. Whatever
// happens with them, a truck with a normal trailer always finds a load.
func TestSpecialLoadsComeOnTop(t *testing.T) {
	w := newWholeWorld(t)
	w.exec(`DELETE FROM freight`)
	w.process(0)
	w.wantFullMarkets()
	special := func(city string) int {
		return w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE from_city = '%s' AND trailer <> 'curtain' AND company_id IS NULL`, city))
	}
	all := `SELECT count(*) FROM freight WHERE trailer <> 'curtain'`
	if first, most := w.count(all), w.count(`SELECT sum((loads + 2) / 3) FROM city_character`); first == 0 || first > most/2 {
		t.Errorf("%d of %d special loads are there in the first hour", first, most)
	}
	for range 40 {
		w.clock.advance(w.Game.clock.Real(marketInterval))
		w.process(0)
	}
	kinds := map[sim.TrailerKind]int{}
	for _, c := range StartCities {
		if n, most := special(c.ID), w.character(c.ID).SpecialLoads(); n > most {
			t.Errorf("%s has %d special loads, want at most %d", c.Name, n, most)
		}
		w.wantUsualLoads(c.ID)
		_, seasonal := sim.Split(c.Seasonal)
		if n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE from_city = '%s' AND trailer <> 'curtain' AND NOT cargo = ANY ('{%s}')`, c.ID, joined(slices.Concat(c.Special().Sends, seasonal)))); n != 0 {
			t.Errorf("%s sends %d special loads that it does not have", c.Name, n)
		}
	}
	rows, err := w.db.Query(t.Context(), `SELECT f.cargo, f.trailer, f.tonnes, a.kind, b.kind FROM freight f JOIN place a ON a.id = f.from_place JOIN place b ON b.id = f.to_place WHERE f.vehicle = 'truck' AND f.training_for IS NULL`)
	must(t, err)
	var id string
	var trailer sim.TrailerKind
	var tonnes float64
	var from, to sim.PlaceKind
	_, err = pgx.ForEachRow(rows, []any{&id, &trailer, &tonnes, &from, &to}, func() error {
		c := sim.CargoByID(id)
		if kinds[trailer]++; trailer != c.Trailer || !c.Carries(sim.Place{Kind: from}, sim.Place{Kind: to}) || tonnes > c.MaxTonnes && sim.TooHeavy(tonnes) == 0 {
			t.Errorf("%v t of %s on a %s from a %s to a %s", tonnes, id, trailer, from, to)
		}
		return nil
	})
	must(t, err)
	if usual, extra := kinds[sim.Curtain], kinds[sim.Reefer]+kinds[sim.Tipper]+kinds[sim.Container]; len(kinds) != 4 || extra < usual/6 || extra > usual/2 {
		t.Errorf("%v, want about 3 special loads for 10 usual ones", kinds)
	}

	// Somebody takes the last normal load, and only special ones are left.
	w.exec(`DELETE FROM freight WHERE from_city = 'prague'`)
	last := w.offer("prague", "berlin", 900*sim.Euro, 100*time.Hour, 200*time.Hour)
	w.need(sim.Tipper, "prague", "berlin", 20)
	w.need(sim.Curtain, "prague", "berlin", 28)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: last}, keyA))
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d normal loads are left in Prague, want a new one", n)
	}
}

// The city that needs special cargo gets more of it, and coal comes only from two.
func TestSpecialLoadsGoWhereTheyAreNeeded(t *testing.T) {
	w := newWholeWorld(t)
	l, err := w.lanesFrom(t.Context(), w.db, "ostrava")
	must(t, err)
	l.goods, l.cities = l.special, l.buyers
	needed, n := 0, 2_000
	for range n {
		o, ok := l.invent(w.rng, sim.NewOffer)
		if !ok || o.Cargo != "coal" || o.trailer != sim.Tipper {
			t.Fatalf("Ostrava sends %+v in spring", o)
		}
		if i := slices.IndexFunc(StartCities, func(c StartCity) bool { return c.ID == o.to }); slices.Contains(StartCities[i].Special().Needs, "coal") {
			needed++
		}
	}
	if share := float64(needed) / float64(n); share < 0.75 {
		t.Errorf("%.2f of all coal goes where it is needed", share)
	}
}

// Some loads in the market are too heavy, but never the last one that is left, and
// never one that is there to help somebody.
func TestHeavyLoadsInTheMarket(t *testing.T) {
	w := newWorld(t)
	heavy := func() int { return w.count(`SELECT count(*) FROM freight WHERE tonnes > 25`) }
	try := func(what string, make func(tx pgx.Tx) error) {
		t.Helper()
		for range 60 {
			must(t, pgx.BeginFunc(t.Context(), w.db, make))
		}
		if n := heavy(); n != 0 {
			t.Errorf("%d loads that are too heavy from %s", n, what)
		}
		w.exec(`DELETE FROM freight`)
	}
	try("the one that is always open", func(tx pgx.Tx) error {
		if _, err := tx.Exec(t.Context(), `DELETE FROM freight`); err != nil {
			return err
		}
		return w.keepOneOpen(t.Context(), tx, "prague", w.clock.now())
	})
	for range 150 {
		must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
			offers, err := w.invent(t.Context(), tx, "prague", 5, sim.MarketOffer)
			if err != nil {
				return err
			}
			return w.publish(t.Context(), tx, "prague", w.clock.now(), offers)
		}))
	}
	all, n := w.count(`SELECT count(*) FROM freight`), heavy()
	if share := float64(n) / float64(all); share <= 0.01 || share > 0.25 {
		t.Errorf("%d of %d loads are too heavy", n, all)
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE tonnes > 30 OR tonnes > 25 AND cargo NOT IN ('steel', 'timber', 'beverages', 'paper', 'grain', 'coal', 'sand', 'salt', 'containers')`); n != 0 {
		t.Errorf("%d loads are heavier than anybody would load", n)
	}
	list, err := w.Market(t.Context(), w.ours)
	must(t, err)
	seen := 0
	for _, f := range list {
		if f.TooHeavy != max(f.Tonnes-25, 0) {
			t.Errorf("offer = %+v", f)
		}
		if f.TooHeavy > 0 {
			seen++
		}
	}
	if seen != n {
		t.Errorf("the player sees %d of %d loads that are too heavy", seen, n)
	}
}
