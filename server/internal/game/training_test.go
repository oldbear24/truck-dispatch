package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// streetRouter guesses short roads for a truck in a city: they are 1.3 times as
// long as a straight line, and it drives 22 km/h. The real roads to Mr. Novák
// were checked with OpenStreetMap.
type streetRouter struct{ mapRouter }

func (s streetRouter) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	r, err := s.mapRouter.Route(ctx, from, to, class)
	if r.Meters < 5_000 {
		r.Meters = r.Meters * 130 / 125
		r.Drive = time.Duration(float64(r.Meters) / 22_000 * float64(time.Hour)).Truncate(time.Millisecond)
	}
	return r, err
}

// trainingOf returns the training trip that a company sees.
func (w *world) trainingOf(company int64) *Freight {
	w.t.Helper()
	offers, err := w.Market(w.t.Context(), company)
	if err != nil {
		w.t.Fatal(err)
	}
	var found *Freight
	for _, f := range offers {
		if f.Training {
			if found != nil {
				w.t.Errorf("two training trips: %+v and %+v", *found, f)
			}
			found = &f
		}
	}
	return found
}

func (w *world) wantTraining(company int64, want bool) {
	w.t.Helper()
	if f := w.trainingOf(company); (f != nil) != want {
		w.t.Fatalf("company %d sees the training trip %+v, want one: %v", company, f, want)
	}
}

// finish lets time pass until a trip of one of our vehicles is over.
func (w *world) finish(vehicle int64) {
	w.t.Helper()
	w.clock.advance(time.UnixMilli(w.vehicle(vehicle).Trip.ArrivesAt).Sub(w.clock.now()))
	if err := w.processDue(); err != nil {
		w.t.Fatal(err)
	}
}

// isNear is how long the first good load of a new company may be: less than 250 km, or as far as the
// nearest other city, which only Vaasa does not have that near.
func (w *world) isNear(city string) int64 {
	w.t.Helper()
	return max(249_999, int64(w.count(fmt.Sprintf(`SELECT min(meters) FROM route_cache WHERE vehicle_class = 'artic40' AND from_city = '%s' AND to_city <> '%[1]s'`, city))))
}

func TestTrainingTripTakesThreeMinutesInEveryCity(t *testing.T) {
	w := newEarth(t)
	w.router = streetRouter{}
	for i, c := range StartCities {
		w.ours = w.found("Company in "+c.Name, c.ID)
		truck := int64(2*i + 1)
		f := w.trainingOf(w.ours)
		if f == nil {
			t.Fatalf("%s: no training trip", c.Name)
		}
		if k := w.vehicle(truck); f.FromPlace != *k.PlaceID || f.FromPlace != w.main(c.ID) || f.ToPlace != c.ID+"-novak" || f.From != c.ID || f.To != c.ID || f.Vehicle != "truck" || f.Cargo != "boxes" || f.RouteID == nil {
			t.Errorf("%s: training trip %+v, want it from the truck %+v to Mr. Novák", c.Name, f, k)
		}
		order := Order{TruckID: truck, FreightID: f.ID}
		q := w.quote(order)
		took := time.Duration(q.ArrivesAt-q.DepartsAt) * time.Millisecond
		if took < 150*time.Second || took > 210*time.Second || stagesOf(q.Segments) != "load drive unload" || len(q.Legs) != 1 || q.Penalty != 0 || q.Profit < 100*sim.Euro || q.Profit > 120*sim.Euro {
			t.Errorf("%s: quote = %+v takes %v, want about 3 minutes and a small profit", c.Name, q, took)
		}
		if err := w.Dispatch(t.Context(), w.ours, order, fmt.Sprintf("00000000-0000-4000-8000-%012d", i)); err != nil {
			t.Fatal(err)
		}
		w.finish(truck)
		if k := w.vehicle(truck); k.PlaceID == nil || *k.PlaceID != f.ToPlace || w.cash() != sim.StartCapital+q.Profit {
			t.Errorf("%s: truck = %+v with a balance of %d, want it at Mr. Novák's place and %d", c.Name, k, w.cash(), sim.StartCapital+q.Profit)
		}
		if r := w.report(int64(i + 1)); r.Profit != q.Profit || *r.Cargo != "boxes" || r.Late || len(r.Segments) != 3 {
			t.Errorf("%s: report = %+v", c.Name, r)
		}
		w.wantTraining(w.ours, false)

		// And the next load is not far away, short and good.
		offers, err := w.Market(t.Context(), w.ours)
		if err != nil {
			t.Fatal(err)
		}
		good := 0
		for _, f := range offersFor(sim.Truck, offers) {
			if q := w.quote(Order{TruckID: truck, FreightID: f.ID}); f.FromPlace == w.main(c.ID) && len(q.Legs) == 2 && q.Legs[0].Meters < 5_000 && f.Meters <= w.isNear(c.ID) && q.Profit > 0 {
				good++
			}
		}
		if good == 0 {
			t.Errorf("%s has no good load near Mr. Novák: %+v", c.Name, offers)
		}
		if n := w.notebook(w.ours); len(n) != 1 || n[0].Visits != 1 {
			t.Errorf("%s: notebook = %+v, want no new visit", c.Name, n)
		}
	}
}

// Mr. Novák must live in the next street of every city, also in the map.
func TestMrNovakLivesNearby(t *testing.T) {
	w := newEarth(t)
	for _, c := range StartCities {
		a, b := w.position(w.main(c.ID)), w.position(w.atlas[c.ID].customer())
		if km := 111.2 * math.Hypot((a.Lon-b.Lon)*math.Cos(a.Lat*math.Pi/180), a.Lat-b.Lat); km < 0.6 || km > 1.9 {
			t.Errorf("%s: Mr. Novák lives %.1f km away from %s", c.Name, km, w.main(c.ID))
		}
	}
}

func TestTrainingTripIsOnlyForOneCompany(t *testing.T) {
	w := newWholeVanWorld(t) // both are in Prague
	ours, theirs := w.trainingOf(w.ours), w.trainingOf(w.rival)
	if ours == nil || theirs == nil || ours.ID == theirs.ID {
		t.Fatalf("training trips = %+v and %+v, want one for each", ours, theirs)
	}
	for _, order := range []Order{{TruckID: 3, FreightID: ours.ID}, {TruckID: 3, FreightID: 999_999}} { // the same answer as for nothing
		if _, err := w.Quote(t.Context(), w.rival, order); err != ErrFreightGone {
			t.Errorf("quote: %v, want plainly ErrFreightGone", err)
		}
		if err := w.Dispatch(t.Context(), w.rival, order, keyA); err != ErrFreightGone {
			t.Errorf("dispatch: %v, want plainly ErrFreightGone", err)
		}
		if err := w.Book(t.Context(), w.rival, order.TruckID, order.FreightID, keyA); err != ErrFreightGone {
			t.Errorf("booking: %v, want plainly ErrFreightGone", err)
		}
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, FreightID: ours.ID}); !errors.Is(err, ErrWrongType) {
		t.Errorf("the van: %v, want ErrWrongType", err)
	}

	// It does not count as a load of the city either.
	w.exec(`DELETE FROM freight WHERE training_for IS NULL`)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantFullMarkets()
	last := w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)
	w.exec(`DELETE FROM freight WHERE vehicle = 'truck' AND training_for IS NULL AND id <> $1`, last)
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 3, FreightID: last}, keyA); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d loads in Prague, want a new one, because the training trips do not help", n)
	}
	w.wantTraining(w.ours, true)
}

func TestTrainingTripEndsWithAnotherTrip(t *testing.T) {
	for _, tc := range []struct {
		name  string
		order func(w *world) Order
	}{
		{"an empty trip of the truck", func(*world) Order { return Order{TruckID: 1, To: "kiel"} }},
		{"freight", func(w *world) Order {
			return Order{TruckID: 1, FreightID: w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)}
		}},
		{"a trip of the van", func(w *world) Order {
			return Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)}
		}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newVanWorld(t)
			order := tc.order(w)
			if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
				t.Fatal(err)
			}
			w.clock.advance(time.Minute)
			w.start(w.db)
			if err := w.processDue(); err != nil {
				t.Fatal(err)
			}
			w.wantTraining(w.ours, true) // the trip is not over yet, and the van still stands in Prague
			w.finish(order.TruckID)
			w.wantTraining(w.rival, true)
			gone := func(when string) {
				t.Helper()
				if n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE training_for = %d`, w.ours)); n != 0 {
					t.Errorf("%s: the training trip is still there", when)
				}
			}
			gone("after the trip")
			w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'segment_end'`)
			w.start(w.db)
			if err := w.processDue(); err != nil {
				t.Fatal(err)
			}
			gone("after a restart")
		})
	}
}

func TestTrainingTripComesOnce(t *testing.T) {
	w := newVanWorld(t)
	f := w.trainingOf(w.ours)
	order := Order{TruckID: 1, FreightID: f.ID}

	// The offer has no end, and restarts do not bring a second one.
	for range 3 {
		w.clock.advance(100 * day)
		w.start(w.db)
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		if now := w.trainingOf(w.ours); now == nil || now.ID != f.ID {
			t.Fatalf("training trip = %+v, want the same as before", now)
		}
	}
	if q := w.quote(order); q.Penalty != 0 || q.Income != 120*sim.Euro {
		t.Errorf("quote = %+v, want nobody to be late after a year", q)
	}

	// Several requests at the same time, with the same key and with others.
	var wg sync.WaitGroup
	var errs [8]error
	for i := range errs {
		key := keyA
		if i%2 == 1 {
			key = fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
		}
		wg.Go(func() { errs[i] = w.Dispatch(t.Context(), w.ours, order, key) })
	}
	wg.Wait()
	started := 0
	for _, err := range errs {
		if err == nil {
			started++
		} else if !errors.Is(err, ErrBusy) && !errors.Is(err, ErrFreightGone) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	if n := w.count(`SELECT count(*) FROM trip`); n != 1 || started < 1 {
		t.Fatalf("%d trips and %d successes, want one trip", n, started)
	}
	w.start(w.db) // in the middle of it
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantTraining(w.ours, false)

	// The van finishes a trip while the truck is still on the training trip.
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)}, keyB); err != nil {
		t.Fatal(err)
	}
	w.clock.advance(5 * day)
	w.start(w.db) // it was down for both arrivals
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if trips := w.finished(); len(trips) != 2 {
		t.Errorf("trips = %+v, want both", trips)
	}
	w.start(w.db)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantTraining(w.ours, false)
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'freight' AND company_id = 1`); n != 2 {
		t.Errorf("%d payments, want 2", n)
	}
}

// The van arrives in the same moment in which the player sends the truck to Mr.
// Novák. Either the truck goes, or the trip is gone.
func TestTrainingTripAndArrivalRace(t *testing.T) {
	for _, first := range []string{"dispatch", "arrival"} {
		t.Run(first, func(t *testing.T) {
			w := newVanWorld(t)
			if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)}, keyA); err != nil {
				t.Fatal(err)
			}
			w.clock.advance(vanTrip - time.Millisecond)
			if err := w.processDue(); err != nil {
				t.Fatal(err)
			}
			order := Order{TruckID: 1, FreightID: w.trainingOf(w.ours).ID}
			p, err := w.prepare(t.Context(), w.ours, order)
			if err != nil {
				t.Fatal(err)
			}
			send := func(tx pgx.Tx) error { return w.Game.start(t.Context(), tx, w.ours, order, p, keyB) }
			arrive := func(tx pgx.Tx) error {
				w.clock.advance(time.Millisecond)
				_, err := w.endSegment(t.Context(), tx, segmentEndPayload{1, 2})
				return err
			}
			inTx := func(f func(tx pgx.Tx) error) func() error {
				return func() error { return pgx.BeginFunc(t.Context(), w.db, f) }
			}
			if first == "dispatch" {
				// Up to version 0.20.1, the arrival had to wait here. With a trip that brings a loss, the truck also
				// waits for the arrival, and then none of them ever came through. Now only the result counts.
				if sent, arrived := w.whileItWaits(send, inTx(arrive), func(pgx.Tx) error { return nil }); sent != nil || arrived != nil {
					t.Fatalf("dispatch: %v, arrival: %v", sent, arrived)
				}
				if k := w.vehicle(1); k.Trip == nil || *k.Trip.Cargo != "boxes" {
					t.Errorf("truck = %+v, want it on the training trip", k)
				}
			} else {
				if err := w.during(arrive, inTx(send)); !errors.Is(err, ErrFreightGone) {
					t.Errorf("dispatch: %v, want ErrFreightGone", err)
				}
				if k := w.vehicle(1); k.Trip != nil {
					t.Errorf("truck = %+v, want it to stay", k)
				}
			}
			if k := w.vehicle(van); k.Trip != nil {
				t.Errorf("van = %+v, want it to have arrived", k)
			}
		})
	}
}

// The same race again and again, with two servers and truly at the same moment. Both orders happen.
// RACES=400 plays more of them. In every second round the truck comes from far away and the trip brings
// a loss, so that the order also needs the company. In every third one the van has another load to go on with.
func TestTrainingTripAndArrivalAgainAndAgain(t *testing.T) {
	w := newVanWorld(t)
	ctx := t.Context()
	races, _ := strconv.Atoi(os.Getenv("RACES"))
	races = max(races, 24)
	other, err := New(ctx, w.db, w.router, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	servers := []*Game{w.Game, other}
	must(t, w.Correct(ctx, w.ours, 900_000*sim.Euro, "for the test", func(pgx.Tx, Company, sim.Money, sim.Money) error { return nil }))
	pattern := w.trainingOf(w.ours).ID // each round has a copy of it
	w.exec(`UPDATE freight SET training_for = NULL, company_id = $2 WHERE id = $1`, pattern, w.rival)
	rng := rand.New(rand.NewPCG(11, 12))
	taken, gone, together := 0, 0, 0
	for i := range races {
		// As in the beginning: both stand still, nobody is tired, and the trip is on the market.
		w.exec(`UPDATE trip SET state = 'cancelled' WHERE state = 'active'`)
		w.exec(`UPDATE booking SET state = 'cancelled' WHERE state = 'waiting'`)
		w.exec(`UPDATE driver SET hours = '{"extensionsLeft": 2}', hours_at = $1, ready_at = $1`, w.clock.now())
		w.exec(`UPDATE truck SET tank_ml = 90000, tank_value = 9000`)
		w.park(van, "prague")
		isFar, goesOn := i%2 == 1, i%3 == 2
		pay := 400 * sim.Euro
		if w.park(1, "prague"); isFar {
			w.park(1, "hamburg")
			pay = 1 * sim.Euro
		}
		var training int64
		w.exec(`UPDATE freight SET training_for = NULL WHERE training_for = $1`, w.ours)
		w.scan(&training, `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, vehicle, handling_ms, road_id, trailer, training_for)
			SELECT from_city, to_city, from_place, to_place, cargo, tonnes, $2, meters, $3, $3, vehicle, handling_ms, road_id, trailer, $4 FROM freight WHERE id = $1 RETURNING id`, pattern, int64(pay), w.clock.now().Add(20*day), w.ours)
		must(t, w.Dispatch(ctx, w.ours, Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)}, key(10*i+1)))
		next := int64(0)
		if goesOn {
			next = w.errand(ricany, kladno, 60*sim.Euro, day, 20*day)
			must(t, w.Book(ctx, w.ours, van, next, key(10*i+2)))
		}
		trip := w.vehicle(van).Trip
		w.clock.advance(time.UnixMilli(trip.ArrivesAt).Sub(w.clock.now()) - time.Millisecond)
		w.events()
		w.clock.advance(time.Millisecond)

		var arrives, sends [2]time.Time
		var arrived, sent error
		var both sync.WaitGroup
		begin := make(chan struct{})
		wait := [2]time.Duration{time.Duration(rng.IntN(8_000)) * time.Microsecond, time.Duration(rng.IntN(40_000)) * time.Microsecond}
		both.Go(func() {
			<-begin
			time.Sleep(wait[0])
			arrives[0] = time.Now()
			_, arrived = servers[i%2].ProcessDue(ctx)
			arrives[1] = time.Now()
		})
		both.Go(func() {
			<-begin
			time.Sleep(wait[1])
			sends[0] = time.Now()
			sent = servers[1-i%2].Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: training}, key(10*i+3))
			sends[1] = time.Now()
		})
		close(begin)
		both.Wait()
		if arrives[0].Before(sends[1]) && sends[0].Before(arrives[1]) {
			together++
		}
		must(t, arrived)
		w.events() // also fails if something had to begin again

		trips, loads, open := w.count(fmt.Sprintf(`SELECT count(*) FROM trip WHERE freight_id = %d`, training)), w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE id = %d AND company_id = 1`, training)), w.trainingOf(w.ours)
		k := w.vehicle(1)
		switch {
		case sent == nil:
			if taken++; trips != 1 || loads != 1 || open != nil || k.Trip == nil || k.Trip.To != "prague" {
				t.Fatalf("round %d: the truck has taken it, and there are %d trips and %d loads, %+v on the market, and the truck = %+v", i, trips, loads, open, k)
			}
		case errors.Is(sent, ErrFreightGone):
			if gone++; trips != 0 || w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE id = %d`, training)) != 0 || open != nil || k.Trip != nil {
				t.Fatalf("round %d: the arrival was first, and there are %d trips, %+v on the market, and the truck = %+v", i, trips, open, k)
			}
		default:
			t.Fatalf("round %d: %v", i, sent)
		}
		v := w.vehicle(van)
		waits, started := w.count(`SELECT count(*) FROM booking WHERE state = 'waiting'`), w.count(fmt.Sprintf(`SELECT count(*) FROM booking WHERE freight_id = %d AND state = 'started'`, next))
		if goesOn && (v.Trip == nil || v.Trip.ID == trip.ID || started != 1 || w.count(fmt.Sprintf(`SELECT count(*) FROM trip WHERE freight_id = %d`, next)) != 1) || !goesOn && (v.Trip != nil || v.PlaceID == nil || *v.PlaceID != ricany) || waits != 0 {
			t.Fatalf("round %d: the van = %+v, %d bookings wait, and %d have begun", i, v, waits, started)
		}
		for _, kind := range []string{"freight", "trip_costs"} {
			if n := w.count(fmt.Sprintf(`SELECT count(*) FROM money_transaction WHERE trip_id = %d AND kind = '%s'`, trip.ID, kind)); n != 1 {
				t.Fatalf("round %d: %d payments of %s for the trip of the van", i, n, kind)
			}
		}
	}
	t.Logf("%d rounds, %d of them at the same moment: the truck was first in %d, and the van in %d", races, together, taken, gone)
	if races >= 400 && (taken == 0 || gone == 0 || together < races/4) { // in a short run, that is only chance
		t.Error("that was no race")
	}
}

// While the routing engine is down, a company starts without the trip and gets
// it as soon as the road is known, at the place where its truck is then.
func TestTrainingTripWaitsForTheRoutingEngine(t *testing.T) {
	w := newEarth(t)
	w.router = mapRouter{routing.ErrUnavailable}
	w.ours = w.found("Early Bird", "magdeburg")
	for range 3 {
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		w.wantTraining(w.ours, false)
		w.clock.advance(retryDelay)
	}
	w.start(w.db)
	w.forget(StartCities[len(oldCities):]) // only to be quick
	w.router = streetRouter{}
	w.learn()
	w.clock.advance(retryDelay)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantTraining(w.ours, true)
	if f, k := w.trainingOf(w.ours), w.vehicle(1); f.FromPlace != *k.PlaceID || f.FromPlace != w.main("magdeburg") {
		t.Errorf("training trip = %+v, truck = %+v, want both at the main place", f, k)
	}
}

// Without any road to Mr. Novák, the company starts as before.
func TestNoRoadToMrNovak(t *testing.T) {
	w := newRegion(t)
	w.router = fakeRouter{drive: drive, islands: []routing.LonLat{w.position("kiel-novak")}}
	company := w.found("Islander", "kiel")
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.learn()
	w.wantTraining(company, false)
	if n := w.open("kiel"); n < 3 {
		t.Errorf("%d loads, want at least 3", n)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events failed", n)
	}
}
