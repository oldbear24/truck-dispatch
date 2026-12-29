package game

import (
	"context"
	"errors"
	"fmt"
	"math"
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
			if q := w.quote(Order{TruckID: truck, FreightID: f.ID}); f.FromPlace == w.main(c.ID) && len(q.Legs) == 2 && q.Legs[0].Meters < 5_000 && f.Meters < 250_000 && q.Profit > 0 {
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
				if err := w.during(send, inTx(arrive)); err != nil {
					t.Fatal(err)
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
