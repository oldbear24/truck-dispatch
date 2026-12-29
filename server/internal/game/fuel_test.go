package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// fillTanks fills up every vehicle with fuel that has cost so much for a litre.
func (w *world) fillTanks(perLitre int) {
	w.t.Helper()
	w.exec(`UPDATE truck SET tank_ml = CASE type WHEN 'van' THEN 80000 ELSE 600000 END, tank_value = CASE type WHEN 'van' THEN 80 ELSE 600 END * $1::int`, perLitre)
}

// tank leaves so many litres in the tank of our truck.
func (w *world) tank(litres int) {
	w.t.Helper()
	w.exec(`UPDATE truck SET tank_ml = $1::int * 1000, tank_value = $1::int * 150 WHERE id = 1`, litres)
}

// newPumps is newRoad with real fuel stations for trucks, one every so often. The
// trip takes 555 minutes and burns 195 litres.
func newPumps(t *testing.T, every time.Duration) (w *world, along []stops.Stop) {
	t.Helper()
	w, _ = newRoad(t, every)
	var others []stops.Stop
	for i, s := range stops.All() {
		if s.Trucks && s.Fuel && s.Near != "" && s.Kind == "services" && i%11 == 0 {
			along = append(along, s)
		} else if s.Trucks && s.Fuel && s.Near != "" && s.Kind != "services" && i%41 == 0 {
			others = append(others, s)
		}
	}
	for i := 3; i < len(along); i += 4 { // most are services, as on the real roads
		along[i] = others[i/4]
	}
	var list []roadStop
	var ids []string
	for at := every; at < drive; at += every {
		s := along[len(list)]
		list, ids = append(list, roadStop{ID: s.ID, At: at.Milliseconds()}), append(ids, s.ID)
	}
	w.setStops(list, ids)
	return w, along[:len(list)]
}

func (q FuelQuote) option(at string) *FuelOption {
	if i := slices.IndexFunc(q.Options, func(o FuelOption) bool { return o.At == at }); i >= 0 {
		return &q.Options[i]
	}
	return nil
}

// adds checks that the litres of a trip add up.
func adds(t *testing.T, f *FuelView) {
	t.Helper()
	if f == nil {
		t.Fatal("a trip knows nothing about its fuel")
	}
	end := f.Start - f.Burns
	if f.Stop != nil {
		end += f.Stop.Litres
	}
	if f.Extra != nil {
		end += f.Extra.Litres
	}
	if end != f.End || f.End > f.Tank || f.End < 0 || f.Burns < 0 {
		t.Errorf("%+v does not add up", f)
	}
}

func TestPlanFillsUpWhereItIsCheap(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}
	if q := w.quote(order); q.Fuel.Stop != nil || q.Fuel.Suggested != nil || !q.Fuel.CanSkip || q.Fuel.Chosen || q.Fuel.Start != 600 || q.Fuel.Burns != 195 || q.Fuel.End != 405 || q.Fuel.Price != 150 ||
		q.Fuel.Options[0].Full != (FuelBuy{}) || q.Costs.Fuel != 29_250 {
		t.Errorf("fuel = %+v, want a full tank to be enough", q.Fuel)
	}
	for litres, want := range map[int]bool{255: false, 254: true} { // the trip and the reserve
		w.tank(litres)
		if q := w.quote(order); (q.Fuel.Stop != nil) != want || !q.Fuel.CanSkip {
			t.Errorf("with %d litres, the plan fills up: %+v", litres, q.Fuel.Stop)
		}
	}
	w.tank(150)
	q := w.quote(order)
	f := q.Fuel
	adds(t, &f.FuelView)
	if f.CanSkip || f.Suggested == nil || f.Stop == nil || f.Stop.At != *f.Suggested || f.Stop.Amount != "full" || f.Chosen || f.Start != 150 || f.Burns != 195 {
		t.Fatalf("fuel = %+v, want the plan to fill up", f)
	}
	// Those that it reaches: 150 of 195 litres are enough for 426 of 555 minutes.
	if len(f.Options) != mostOptions || f.Options[0].At != "city" || *f.Options[0].City != "prague" || f.Options[0].Stop != nil {
		t.Errorf("options = %+v", f.Options)
	}
	best := sim.Money(-1 << 40)
	last := -1
	for i, o := range f.Options {
		best = max(best, o.Full.Saves)
		if i == 0 {
			continue
		}
		at := slices.IndexFunc(along, func(s stops.Stop) bool { return s.ID == o.At })
		if at <= last || at >= 17 || o.City != nil || o.Stop == nil || o.Stop.ID != o.At || !o.Stop.Fuel || *o.IsLate || o.ArrivesAt < q.DepartsAt {
			t.Errorf("option %d = %+v, want the stations in their order that the truck reaches", i, o)
		}
		last = at
		if want := sim.Money(o.Full.Litres) * (150 - o.Price); o.Full.Saves != want || o.Needed.Saves != sim.Money(o.Needed.Litres)*(150-o.Price) || o.Needed.Litres != 105 || o.Full.Litres <= 450 {
			t.Errorf("option %d = %+v, want 105 litres for the trip with the reserve, and to save %d with a full tank", i, o, want)
		}
	}
	if o := f.option(f.Stop.At); o == nil || o.Full.Saves < best-15*sim.Euro || o.Full.Litres != f.Stop.Litres || o.Price != f.Stop.Price || o.ArrivesAt != q.ArrivesAt {
		t.Errorf("the plan takes %+v, and one saves %d", o, best)
	}

	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	k := w.truck()
	stage := stageOf(k.Trip.Segments, "refuel")
	if stage == nil || time.Duration(stage.EndsAt-stage.StartsAt)*time.Millisecond != sim.Truck.Refuel/4 || (f.Stop.At == "city") != (stage.Stop == nil) || stage.Stop != nil && stage.Stop.ID != f.Stop.At {
		t.Errorf("stage = %+v, want to fill up at %s for ten minutes", stage, f.Stop.At)
	}
	if !equalJSON(k.Trip.Fuel, f.FuelView) || !equalJSON(k.Trip.Segments, q.Segments) || k.Fuel.Litres != 150 || k.Fuel.Tank != 600 || k.Fuel.Price != 150 {
		t.Errorf("trip = %+v, tank = %+v, quoted %+v", k.Trip.Fuel, k.Fuel, f)
	}
	w.arrive()
	if k = w.truck(); k.Fuel.Litres != f.End || k.Trip != nil {
		t.Errorf("tank = %+v, want %d litres", k.Fuel, f.End)
	}
	r := w.report(w.finished()[0].ID)
	if !equalJSON(r.Fuel, f.FuelView) || r.Costs.Fuel != q.Costs.Fuel || r.Profit != q.Profit {
		t.Errorf("report = %+v, quoted %+v", r, q)
	}
	w.wantBooksInOrder()
}

func TestPlayerChoosesWhereToFillUp(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	id := w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
	try := func(at, amount string) (Quote, error) {
		return w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{at, amount}})
	}
	want := func(at, amount string, litres int64) Quote {
		t.Helper()
		q, err := try(at, amount)
		must(t, err)
		adds(t, &q.Fuel.FuelView)
		if litres == 0 {
			if q.Fuel.Stop != nil || !q.Fuel.Chosen || stageOf(q.Segments, "refuel") != nil {
				t.Errorf("%s, %s: %+v, want no stop", at, amount, q.Fuel)
			}
		} else if s := q.Fuel.Stop; s == nil || s.At != at || s.Litres != litres || !q.Fuel.Chosen || stageOf(q.Segments, "refuel") == nil {
			t.Errorf("%s, %s: %+v with %+v, want %d litres", at, amount, q.Fuel, q.Fuel.Stop, litres)
		}
		return q
	}
	refused := func(at, amount string, reason error) {
		t.Helper()
		if _, err := try(at, amount); !errors.Is(err, reason) || !errors.Is(err, ErrNewPlan) {
			t.Errorf("%s, %s: %v, want %v", at, amount, err, reason)
		}
	}
	w.tank(300)
	if q := w.quote(Order{TruckID: 1, FreightID: id}); q.Fuel.Stop != nil {
		t.Errorf("fuel = %+v, want no stop without a need", q.Fuel)
	}
	want("city", "full", 300)
	want("city", "needed", 0)      // 300 - 195 is more than the reserve
	want(along[3].ID, "full", 335) // after 100 of 555 minutes
	want(along[3].ID, "", 335)     // full, if nobody says it
	early, late := want("none", "", 0), want("none", "whatever", 0)
	if !equalJSON(early, late) {
		t.Error("the amount matters for nothing")
	}
	w.tank(200) // enough, but not for the reserve
	q := want("none", "full", 0)
	if q.Fuel.Suggested == nil || !q.Fuel.CanSkip || q.Fuel.End != 5 {
		t.Errorf("fuel = %+v, want another suggestion", q.Fuel)
	}
	if q := want("city", "needed", 55); q.Fuel.End != 60 {
		t.Errorf("fuel = %+v, want the reserve in the end", q.Fuel)
	}
	w.tank(100)
	refused("none", "full", ErrLowTank)
	want(along[10].ID, "needed", 155) // after 275 minutes, with 97 litres
	refused(along[11].ID, "full", ErrNoPump)
	refused(restAreas(1)[0].ID, "full", ErrNoPump)
	refused("berlin", "full", ErrNoPump)
	for _, c := range []FuelChoice{{"", "full"}, {"", ""}, {"city", "half"}, {strings.Repeat("n1", 40), "full"}} {
		if _, err := try(c.At, c.Amount); !isInvalid(err) {
			t.Errorf("%+v: %v, want it refused", c, err)
		}
	}

	// It does what the quote says, and a refusal does nothing.
	order := Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[11].ID, "full"}}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); !errors.Is(err, ErrNoPump) || w.truck().Trip != nil {
		t.Fatalf("sent to a station that is too far away: %v", err)
	}
	order.Fuel.At = along[2].ID
	q = w.quote(order)
	for range 2 {
		must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	}
	if k := w.truck(); !equalJSON(k.Trip.Fuel, q.Fuel.FuelView) || stageOf(k.Trip.Segments, "refuel").Stop.ID != along[2].ID {
		t.Errorf("trip = %+v, want the choice of the player", k.Trip)
	}
}

// A place that costs more than the others is still in the list if it is the one that
// somebody wants.
func TestOptionsHaveTheChosenPlace(t *testing.T) {
	w, along := newPumps(t, 20*time.Minute)
	w.tank(190)
	for _, s := range along[:20] {
		q := w.quote(Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{s.ID, "full"}})
		if q.Fuel.option(s.ID) == nil || len(q.Fuel.Options) != mostOptions || q.Fuel.option(*q.Fuel.Suggested) == nil || q.Fuel.Options[0].At != "city" || q.Fuel.Options[0].IsLate != nil {
			t.Errorf("options = %+v, want %s and %s in the list", q.Fuel.Options, s.ID, *q.Fuel.Suggested)
		}
	}
}

// The driver has half an hour left after loading. Whoever fills up in the city cannot
// drive any more on this day, and then the next one is too short for the whole trip.
func TestPlanIsNotLateBecauseOfCheapFuel(t *testing.T) {
	w, _ := newPumps(t, 25*time.Minute)
	w.tank(150)
	w.exec(`UPDATE driver SET hours = jsonb_build_object('sinceBreak', 0, 'drivenToday', 0, 'extensionsLeft', 0, 'onShift', $1::bigint) WHERE id = (SELECT driver_id FROM truck WHERE id = 1)`, (690 * time.Minute).Nanoseconds())
	w.change(changes{"fuelCzechia": new(int64(70)), "fuelGermany": new(int64(140)), "fuelPoland": new(int64(140)), "fuelSlovakia": new(int64(140)), "fuelAustria": new(int64(140))})
	quote := func(due time.Duration) Quote {
		return w.quote(Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, due)})
	}
	q := quote(20 * day)
	for tries := 0; q.Fuel.Stop.At != "city"; tries++ { // until the city is the cheapest one
		if tries > 200 {
			t.Fatal("the city is never the best place")
		}
		w.exec(`UPDATE world SET fuel_secret = gen_random_uuid()`)
		must(t, w.loadFuelSecret(t.Context()))
		q = quote(20 * day)
	}
	road := q.Fuel.Options[3]
	if q.ArrivesAt-road.ArrivesAt < (10 * time.Hour / 4).Milliseconds() {
		t.Fatalf("the city costs a night: arrives at %d, and otherwise at %d", q.ArrivesAt, road.ArrivesAt)
	}
	between := time.UnixMilli((q.ArrivesAt+road.ArrivesAt)/2).Sub(w.clock.now()) * 4
	q = quote(between)
	if q.Fuel.Stop.At == "city" || q.Penalty != 0 || !*q.Fuel.Options[0].IsLate || *q.Fuel.Options[3].IsLate {
		t.Errorf("the plan fills up at %s and pays %d for being late: %+v", q.Fuel.Stop.At, q.Penalty, q.Fuel.Options)
	}
	// If every place is too late, it is again the one that costs the least.
	if q = quote(3 * time.Hour); q.Fuel.Stop == nil || q.Penalty == 0 {
		t.Errorf("fuel = %+v, penalty %d", q.Fuel, q.Penalty)
	}
}

// Every trip begins with what the one before has left, also in the plans of next loads.
func TestNextLoadsKeepTheirFuel(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.tank(400)
	w.dispatch(keyA)
	first := w.offer("hamburg", "kiel", 1_500*sim.Euro, 9*day, 20*day)
	second := w.offer("kiel", "berlin", 1_500*sim.Euro, 9*day, 20*day)
	wish := &FuelChoice{along[1].ID, "full"}
	q := w.quote(Order{TruckID: 1, FreightID: first, Next: true, Fuel: wish})
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: first, Fuel: wish}, keyB))
	if n := w.truck().Next; !equalJSON(n.Fuel, q.Fuel.FuelView) || n.Fuel.Start != 205 || n.Fuel.Stop.At != along[1].ID || !n.Fuel.Chosen || n.Costs != q.Costs {
		t.Errorf("next = %+v, quoted %+v", n.Fuel, q.Fuel)
	}
	w.book(second, keyC)
	k := w.truck()
	if k.AfterNext.Fuel.Start != k.Next.Fuel.End || k.AfterNext.Fuel.Chosen || k.Trip.Fuel.End != k.Next.Fuel.Start {
		t.Errorf("after next = %+v, want it to go on with what is left", k.AfterNext.Fuel)
	}

	// What one can choose for a load that is booked.
	of := func(company, truck, freight int64) *FuelQuote {
		t.Helper()
		f, err := w.FuelOf(t.Context(), company, truck, freight)
		must(t, err)
		return f
	}
	if f := of(w.ours, 1, first); !equalJSON(f.FuelView, k.Next.Fuel) || f.option("city") == nil || *f.option("city").City != "hamburg" || f.option(along[1].ID) == nil || !f.CanSkip || f.Suggested == nil {
		t.Errorf("choices = %+v", f)
	}
	if f := of(w.ours, 1, second); !equalJSON(f.FuelView, k.AfterNext.Fuel) || *f.option("city").City != "kiel" {
		t.Errorf("choices = %+v", f)
	}
	for _, x := range [][3]int64{{w.rival, 1, first}, {w.ours, 1, 999}, {w.ours, 2, first}, {w.ours, 99, first}} {
		if _, err := w.FuelOf(t.Context(), x[0], x[1], x[2]); !errors.Is(err, ErrNotFound) {
			t.Errorf("choices for %v: %v, want ErrNotFound", x, err)
		}
	}

	set := func(freight int64, c *FuelChoice, n int) error {
		return w.SetFuel(t.Context(), w.ours, 1, freight, c, key(n))
	}
	must(t, set(first, &FuelChoice{"none", ""}, 1))
	if k = w.truck(); k.Next.Fuel.Stop != nil || !k.Next.Fuel.Chosen || k.Next.Fuel.End != 10 || k.AfterNext.Fuel.Stop == nil {
		t.Errorf("next = %+v, then %+v, want no stop and then one", k.Next.Fuel, k.AfterNext.Fuel)
	}
	if err := set(second, &FuelChoice{"none", ""}, 2); !errors.Is(err, ErrLowTank) {
		t.Errorf("nothing with 10 litres: %v, want ErrLowTank", err)
	}
	must(t, set(second, &FuelChoice{"city", "needed"}, 2)) // the key is still good
	must(t, set(first, &FuelChoice{"city", "full"}, 3))
	must(t, set(first, &FuelChoice{"none", ""}, 1)) // the first request once more, much later
	if k = w.truck(); k.Next.Fuel.Stop == nil || k.Next.Fuel.Stop.At != "city" || k.AfterNext.Fuel.Stop != nil || !k.AfterNext.Fuel.Chosen {
		t.Errorf("next = %+v, then %+v, want a full tank to be enough for the last one", k.Next.Fuel, k.AfterNext.Fuel)
	}
	if err := set(first, &FuelChoice{"city", "needed"}, 3); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("a key for something else: %v", err)
	}
	if err := w.SetFuel(t.Context(), w.rival, 1, first, nil, key(4)); !errors.Is(err, ErrNotFound) {
		t.Errorf("somebody else changes it: %v", err)
	}
	if err := set(999, nil, 5); !errors.Is(err, ErrNoBooking) {
		t.Errorf("a load that is not there: %v", err)
	}
	must(t, set(first, nil, 6))
	if k = w.truck(); k.Next.Fuel.Chosen || k.Next.Fuel.Stop == nil {
		t.Errorf("next = %+v, want the plan to decide again", k.Next.Fuel)
	}
	must(t, set(first, wish, 7))

	// It goes as planned. When it begins, nothing can be changed any more.
	promised := w.truck().Next
	w.arrive()
	w.wantTrip("kiel")
	if f := w.truck().Trip.Fuel; f.Stop == nil || f.Stop.At != along[1].ID || f.Start != promised.Fuel.Start || f.Stop.Litres != promised.Fuel.Stop.Litres {
		t.Errorf("fuel = %+v, promised %+v", f, promised.Fuel)
	}
	if err := set(first, nil, 8); !errors.Is(err, ErrNoBooking) {
		t.Errorf("after the departure: %v, want ErrNoBooking", err)
	}
	w.arrive()
	w.arrive()
	w.wantIn("berlin")
	w.wantBooksInOrder()
}

// If a wish is not possible any more, nobody has to look: the plan decides.
func TestLostWishOfANextLoad(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_500*sim.Euro, 9*day, 20*day)
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[18].ID, "full"}}, keyB))
	if f := w.truck().Next.Fuel; !f.Chosen || f.Stop.At != along[18].ID {
		t.Fatalf("fuel = %+v", f)
	}
	// As if the trip before had needed much more than planned.
	w.exec(`UPDATE trip SET tank = jsonb_set(tank, '{after}', '{"ml": 60000, "value": 9000}')`)
	check := func(f *FuelView) {
		t.Helper()
		if f.Chosen || f.Stop == nil || f.Stop.At == along[18].ID || f.Start != 60 || f.Extra != nil {
			t.Errorf("fuel = %+v, want the plan to decide", f)
		}
	}
	check(w.truck().Next.Fuel)
	w.arrive()
	check(w.truck().Trip.Fuel)
}

// Nobody gets stuck: what is missing in the end was bought on the way, for much more. If
// the way around a trouble skips the place for fuel, the driver takes the next one.
func TestTankIsNotEnough(t *testing.T) {
	for name, needsExtra := range map[string]bool{"around the pump": false, "without a stop": true, "with a full tank": false} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
			fuel := &FuelChoice{along[7].ID, "full"} // right where the trouble is
			w.tank(190)
			switch name {
			case "without a stop":
				w.exec(`UPDATE truck SET tank_ml = 195200, tank_value = 29280 WHERE id = 1`)
				fuel = &FuelChoice{At: "none"}
			case "with a full tank":
				fuel = &FuelChoice{At: "city"}
			}
			id := w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: fuel}, keyA))
			before := w.truck().Trip
			w.putTrouble(along[7].ID, 12*time.Hour, 60*time.Minute)
			w.ways()
			m := w.question()
			must(t, w.Answer(t.Context(), w.ours, m.ID, "around"))
			f := w.truck().Trip.Fuel
			adds(t, f)
			if (f.Extra != nil) != needsExtra || f.Burns < before.Fuel.Burns || (f.Stop == nil) != needsExtra || name == "around the pump" && f.Stop.At != along[8].ID {
				t.Fatalf("fuel = %+v, before %+v", f, before.Fuel)
			}
			if f.Extra != nil && (f.Extra.Price < 202 || f.Extra.Price > 203 || f.End != 0) {
				t.Errorf("fuel = %+v, want to pay 135%% for what is missing", f)
			}
			cash := w.cash()
			w.arrive()
			if got, want := w.cash()-cash, option(m, "around").Profit; got != want {
				t.Errorf("the trip brought %d, and the driver said %d", got, want)
			}
			if r := w.report(w.finished()[0].ID); !equalJSON(r.Fuel, f) {
				t.Errorf("report = %+v, want %+v", r.Fuel, f)
			}
			var ml, value int64
			w.scan(&ml, `SELECT tank_ml FROM truck WHERE id = 1`)
			w.scan(&value, `SELECT tank_value FROM truck WHERE id = 1`)
			if needsExtra && (ml != 0 || value != 0) || !needsExtra && ml < 300_000 {
				t.Errorf("%d ml for %d cents are left", ml, value)
			}
			w.tank(0) // and from here, it goes on with fuel from the city
			if q := w.quote(Order{TruckID: 1, To: "kiel"}); len(q.Fuel.Options) != 1 || q.Fuel.Stop == nil || q.Fuel.Stop.At != "city" || q.Fuel.Extra != nil {
				t.Errorf("fuel = %+v, want to fill up at once", q.Fuel)
			}
			w.wantBooksInOrder()
		})
	}
}

// The tank, the price and the place are facts of a trip. Nothing that happens later
// changes them, and nothing that was before.
func TestWhatHappensNearThePump(t *testing.T) {
	const at = 8 // of the pumps, after 225 minutes
	point := (at + 1) * 25 * time.Minute
	for name, happens := range map[string]func(w *world, stop string){
		"a breakdown before it":   func(w *world, _ string) { w.breakDownAfter(point-20*time.Minute, "belt") },
		"a breakdown right there": func(w *world, _ string) { w.breakDownAfter(point, "belt") },
		"a breakdown behind it":   func(w *world, _ string) { w.breakDownAfter(point+10*time.Minute, "belt") },
		"trouble right there":     func(w *world, stop string) { w.putTrouble(stop, 12*time.Hour, 40*time.Minute) },
		"a check right there":     func(w *world, stop string) { w.putCheck(stop, 12*time.Hour) },
		"a breakdown, trouble and check": func(w *world, stop string) {
			w.breakDownAfter(point-20*time.Minute, "belt")
			w.putTrouble(stop, 24*time.Hour, 40*time.Minute)
			w.exec(`INSERT INTO trouble (kind, stop_id, lon, lat, starts_at, ends_at, delay_ms) SELECT 'weight_check', stop_id, lon, lat, starts_at, ends_at, $1 FROM trouble`, sim.CheckTakes.Milliseconds())
			w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $1, 'check_ahead', jsonb_build_object('tripId', (SELECT id FROM trip), 'troubleId', max(id)) FROM trouble`, w.clock.now())
			w.events()
		},
	} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			for along[at].Kind != "services" && along[at].Kind != "rest_area" {
				t.Skip("no trouble at this place") // never with this list
			}
			w.tank(170)
			id := w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[at].ID, "full"}}, keyA))
			planned := w.truck()
			happens(w, along[at].ID)
			w.change(changes{"fuelPerLitre": new(int64(400)), "fuelGermany": new(int64(140)), "fuelPoland": new(int64(140)), "fuelCzechia": new(int64(140)), "fuelSlovakia": new(int64(140)), "fuelAustria": new(int64(140))})
			w.exec(`UPDATE world SET fuel_secret = gen_random_uuid()`) // so all other prices change, too
			w.start(w.db)
			seen := planned.Trip.Segments
			for w.truck().Trip != nil {
				k := w.truck()
				now := w.clock.now().UnixMilli()
				if f := k.Trip.Fuel; !equalJSON(f, planned.Trip.Fuel) {
					t.Fatalf("fuel = %+v, planned %+v", f, planned.Trip.Fuel)
				}
				for i, s := range seen { // what is over stays
					if s.EndsAt <= now && (i >= len(k.Trip.Segments) || !equalJSON(k.Trip.Segments[i], s)) {
						t.Fatalf("stage %d was %+v and is %+v", i, s, k.Trip.Segments)
					}
				}
				seen = k.Trip.Segments
				w.clock.advance(3 * time.Minute)
				w.events()
			}
			w.wantIn("hamburg")
			r := w.report(w.finished()[0].ID)
			stages := kindsOf(r.Segments)
			if n := len(slices.DeleteFunc(slices.Clone(stages), func(s string) bool { return s != "refuel" })); n != 1 || !slices.ContainsFunc(stages, func(s string) bool { return s == "repair" || s == "wait" || s == "check" }) {
				t.Errorf("stages = %v, want one stop for fuel and something more", stages)
			}
			for i, s := range stages { // the driver is still at the pump then
				if (s == "wait" || s == "check") && i > 0 && r.Segments[i].DriveFrom == point.Milliseconds() && !slices.Contains(stages[:i], "refuel") {
					t.Errorf("stages = %v, want to fill up before everything on the road there", stages)
				}
			}
			if !equalJSON(r.Fuel, planned.Trip.Fuel) {
				t.Errorf("report = %+v, planned %+v", r.Fuel, planned.Trip.Fuel)
			}
		})
	}
}

// Filling up always takes the same time. If the police stands right there, or somewhere
// before it, others would see it otherwise.
func TestCheckNearThePumpStaysASecret(t *testing.T) {
	for name, tc := range map[string]struct {
		tonnes float64
		before int // so many places before the pump
	}{"right there": {20, 0}, "right there and too heavy": {28, 0}, "before it": {20, 1}, "before it and too heavy": {28, 1}} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			at := 2 // both are services, and there is no break before them
			w.tank(300)
			id := w.need(sim.Curtain, "prague", "hamburg", tc.tonnes)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[at].ID, "full"}}, keyA))
			w.putCheck(along[at-tc.before].ID, 12*time.Hour)
			w.clock.advance(5 * time.Hour / 2)
			w.events()
			mine, theirs := w.truck().Trip.Segments, w.asRival().Trip.Segments
			if !slices.Contains(kindsOf(mine), "check") || slices.Contains(kindsOf(mine), "unload_rest") != (tc.tonnes > sim.MaxTonnes) {
				t.Fatalf("stages = %v", kindsOf(mine))
			}
			wantNoGaps(t, theirs)
			s := stageOf(theirs, "refuel")
			if s == nil || time.Duration(s.EndsAt-s.StartsAt)*time.Millisecond != sim.Truck.Refuel/4 || slices.Contains(kindsOf(theirs), "check") || slices.Contains(kindsOf(theirs), "unload_rest") {
				t.Errorf("others see %+v", theirs)
			}
			for _, s := range theirs { // nor does it drive slower
				if s.Kind == "drive" && s.EndsAt-s.StartsAt != (s.DriveTo-s.DriveFrom)/4 {
					t.Errorf("others see a drive from %d to %d in %d ms", s.DriveFrom, s.DriveTo, s.EndsAt-s.StartsAt)
				}
			}
			if theirs[len(theirs)-1].EndsAt != mine[len(mine)-1].EndsAt {
				t.Errorf("others see another arrival")
			}
		})
	}
}

// Whatever a company does, what its trips paid for fuel and what is left in the tanks is
// what went into them, to the cent and to the millilitre.
func TestNoFuelGetsLost(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.chances = true
	must(t, w.startTrouble(t.Context()))
	rng := rand.New(rand.NewPCG(1, 2))
	trucks := []int64{1, w.anotherTruck("prague"), w.has(w.ours, "longhaul", "berlin"), w.anotherTruck("kiel"), w.has(w.ours, "regional", "hamburg")}
	w.exec(`UPDATE driver SET hidden = 'quick'`)
	w.exec(`UPDATE truck SET tank_ml = tank_ml - 23456 * id, tank_value = tank_value - 2777 * id`)
	var ml, value int64
	w.scan(&ml, `SELECT sum(tank_ml)::bigint FROM truck`)
	w.scan(&value, `SELECT sum(tank_value)::bigint FROM truck`)
	cities := []string{"prague", "hamburg", "berlin", "kiel"}
	n := 0
	wish := func() *FuelChoice {
		if rng.IntN(3) == 0 {
			return nil
		}
		return &FuelChoice{append([]string{"city", "none", "none"}, along[0].ID, along[4].ID, along[9].ID)[rng.IntN(6)], []string{"full", "needed"}[rng.IntN(2)]}
	}
	for range 24 * 8 {
		for _, id := range trucks {
			k := w.vehicle(id)
			from := ""
			switch {
			case k.Trip == nil:
				from = *k.CityID
			case k.Next == nil:
				from = k.Trip.To
			default:
				must(t, ignore(w.SetFuel(t.Context(), w.ours, id, k.Next.FreightID, wish(), key(1000+n)), ErrNewPlan, ErrNoBooking))
				n++
				continue
			}
			to := cities[rng.IntN(len(cities))]
			if to == from {
				continue
			}
			n++
			o := Order{TruckID: id, FreightID: w.offer(from, to, 1_500*sim.Euro, 30*time.Hour, 60*time.Hour), Fuel: wish()}
			if k.Trip == nil {
				must(t, ignore(w.Dispatch(t.Context(), w.ours, o, key(1000+n)), ErrNewPlan))
			} else {
				must(t, ignore(w.BookAsSeen(t.Context(), w.ours, o, key(1000+n)), ErrNewPlan))
			}
		}
		if n%5 == 0 {
			w.ways()
		}
		answered := map[int64]bool{} // another road for a truck can take its next question away
		for i, m := range w.messages(w.ours) {
			if m.IsOpen && i%2 == 0 && !answered[m.TruckID] {
				answered[m.TruckID] = true
				must(t, ignore(w.Answer(t.Context(), w.ours, m.ID, m.Options[len(m.Options)-1].ID), ErrTooLate))
			}
		}
		w.clock.advance(30 * time.Minute)
		w.events()
	}
	var trips, fills, extras int
	var burned, paid int64
	rows, err := w.db.Query(t.Context(), `SELECT t.tank, t.fuel, (SELECT sum(e.amount)::bigint FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id WHERE m.trip_id = t.id AND e.account = 'fuel')
		FROM trip t WHERE t.state = 'done' ORDER BY id`)
	must(t, err)
	var use *tankUse
	var fuel, booked int64
	_, err = pgx.ForEachRow(rows, []any{&use, &fuel, &booked}, func() error {
		trips++
		if s := use.Stop; s != nil {
			fills++
			ml += s.Ml
			value += int64(sim.Tank{}.Fill(s.Ml, s.Price).Value)
		}
		if use.Extra.Ml > 0 {
			extras++
		}
		ml, value = ml+use.Extra.Ml, value+int64(use.Extra.Value)
		burned, paid = burned+use.Burns, paid+booked
		if booked != fuel || int64(use.Costs) != fuel || use.After.Ml > use.Size {
			return fmt.Errorf("%d was booked for %+v", booked, use)
		}
		adds(t, use.view())
		use = nil
		return nil
	})
	must(t, err)
	var left, worth int64
	w.scan(&left, `SELECT sum(tank_ml)::bigint FROM truck`)
	w.scan(&worth, `SELECT sum(tank_value)::bigint FROM truck`)
	t.Logf("%d trips burned %d l for %d EUR, and filled up %d times. %d had to buy some on the way", trips, burned/1000, paid/100, fills, extras)
	if ml != burned+left || value != paid+worth {
		t.Errorf("%d ml for %d went into the tanks, %d for %d were burned and %d for %d are left", ml, value, burned, paid, left, worth)
	}
	if trips < 50 || fills < 20 {
		t.Error("too little has happened")
	}
	w.wantBooksInOrder()
}

func ignore(err error, some ...error) error {
	if slices.ContainsFunc(some, func(e error) bool { return errors.Is(err, e) }) {
		return nil
	}
	return err
}

// Everybody knows the prices of today. Those of tomorrow are a secret, so everything
// that is planned for later counts with those of today, until it begins.
func TestPricesOfTomorrowAreASecret(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	price := func(day int) sim.Money {
		return w.fuelPrices().Of(along[2].ID, along[2].Kind, along[2].Country, day)
	}
	// A world in which it makes a difference.
	for price(0) == price(1) || price(1) == price(2) || price(0) == price(2) {
		w.exec(`UPDATE world SET fuel_secret = gen_random_uuid()`)
		must(t, w.loadFuelSecret(t.Context()))
	}
	if d := w.FuelToday().Day; d != 0 {
		t.Fatalf("it is day %d", d)
	}
	w.tank(250)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}, keyA)) // arrives after midnight
	id := w.offer("hamburg", "kiel", 1_500*sim.Euro, 9*day, 20*day)
	o := Order{TruckID: 1, FreightID: id, Next: true, Fuel: &FuelChoice{along[2].ID, "full"}}
	q := w.quote(o)
	if w.Clock().Day(time.UnixMilli(q.DepartsAt)) != 1 || q.Fuel.Stop.Price != price(0) {
		t.Fatalf("quote = %+v, want the price of today, %d and not %d", q.Fuel.Stop, price(0), price(1))
	}
	must(t, w.BookAsSeen(t.Context(), w.ours, o, keyB))
	check := func(day int) {
		t.Helper()
		k := w.truck()
		of, err := w.FuelOf(t.Context(), w.ours, 1, id)
		must(t, err)
		for _, got := range []sim.Money{k.Next.Fuel.Stop.Price, of.Stop.Price, of.option(along[2].ID).Price, w.FuelToday().Stations[along[2].ID]} {
			if got != price(day) {
				t.Errorf("day %d: the price is %d, want %d", day, got, price(day))
			}
		}
		// Not even the costs may follow from another price.
		burnt := k.Next.Fuel.Price * sim.Money(k.Next.Fuel.Burns)
		if diff := k.Next.Costs.Fuel - burnt; diff > 400 || diff < -400 {
			t.Errorf("the trip pays %d, want about %d", k.Next.Costs.Fuel, burnt)
		}
	}
	check(0)
	midnight := time.UnixMilli(w.FuelToday().Until)
	w.clock.advance(midnight.Sub(w.clock.now()) - time.Millisecond)
	check(0)
	w.clock.advance(time.Millisecond)
	check(1)
	if f := w.FuelToday(); f.Day != 1 || f.Until <= midnight.UnixMilli() {
		t.Errorf("after midnight: %+v", f.Until)
	}

	// The server is down for two days. The trip pays what fuel cost when it began.
	departs := w.truck().Next.DepartsAt
	w.clock.advance(time.UnixMilli(departs).Sub(w.clock.now()) + 6*time.Hour)
	w.start(w.db)
	w.events()
	r := w.report(w.finished()[0].ID)
	if began := w.Clock().Day(time.UnixMilli(departs)); r.DepartedAt != departs || r.Fuel.Stop.Price != price(began) || w.FuelToday().Day == began {
		t.Errorf("it paid %d on day %d, want %d", r.Fuel.Stop.Price, began, price(began))
	}
}

// Clock is that of the world.
func (w *world) Clock() sim.Clock { return w.Game.clock }

// Others see that a truck stands at a station. They do not see what it buys, and nobody
// ever sees the number from which all prices follow.
func TestFuelIsNobodysBusiness(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.tank(231)
	id := w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[3].ID, "needed"}}, keyA))
	w.book(w.offer("hamburg", "kiel", 1_500*sim.Euro, 9*day, 20*day), keyB)
	theirs := w.asRival()
	if theirs.Fuel != nil || theirs.Trip.Fuel != nil || theirs.Next != nil || stageOf(theirs.Trip.Segments, "refuel") == nil {
		t.Errorf("a rival sees %+v with %+v", theirs, theirs.Trip)
	}
	text, _ := json.Marshal(theirs)
	for _, word := range []string{"litres", "231", `"burns"`, `"price"`, `"amount"`} {
		if strings.Contains(string(text), word) {
			t.Errorf("a rival finds %s in %s", word, text)
		}
	}
	if _, err := w.TripReport(t.Context(), w.rival, 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("a rival reads the report: %v", err)
	}

	var secret string
	w.scan(&secret, `SELECT fuel_secret::text FROM world`)
	of, err := w.FuelOf(t.Context(), w.ours, 1, w.truck().Next.FreightID)
	must(t, err)
	world, err := w.World(t.Context())
	must(t, err)
	for _, v := range []any{w.truck(), theirs, w.FuelToday(), of, world, w.Prices(), w.Dealer(), w.quote(Order{TruckID: 1, FreightID: w.offer("hamburg", "berlin", 1_500*sim.Euro, 9*day, 20*day), Next: true})} {
		text, _ := json.Marshal(v)
		if strings.Contains(string(text), secret) || strings.Contains(string(text), secret[:13]) {
			t.Errorf("the secret is in %T", v)
		}
	}
}

// What a driver has not told is in the costs of a trip, as before there were tanks. The
// litres must not say more than that: whoever cannot see it in the money cannot see it
// in the tank.
func TestLitresTellNoMoreThanTheCosts(t *testing.T) {
	w, _ := newPumps(t, 25*time.Minute)
	seen := map[string]string{} // the litres for each amount of money
	for _, meters := range []int{1_000, 5_000, 20_000, 650_000} {
		w.exec(`UPDATE route_cache SET meters = $1 WHERE from_city <> to_city`, meters)
		for _, trait := range sim.Traits {
			w.exec(`UPDATE driver SET hidden = $1 WHERE id = (SELECT driver_id FROM truck WHERE id = 1)`, trait.ID)
			q := w.quote(Order{TruckID: 1, To: "hamburg"})
			costs := fmt.Sprint(meters, " ", q.Costs.Fuel)
			text, _ := json.Marshal(q.Fuel)
			if before, ok := seen[costs]; ok && before != string(text) {
				t.Errorf("%s m and cents: %s with one driver, and %s with %s", costs, before, text, trait.ID)
			}
			seen[costs] = string(text)
		}
	}
	if len(seen) < 12 {
		t.Errorf("only %d different trips", len(seen))
	}
}

func TestPricesOfADay(t *testing.T) {
	w := newWholeWorld(t)
	f := w.FuelToday()
	if f.Usual != 150 || len(f.Cities) != len(StartCities) || f.Until != w.clock.now().Add(3*time.Hour).UnixMilli() { // it is noon
		t.Errorf("prices = %+v", f)
	}
	for _, s := range stops.All() {
		if p, ok := f.Stations[s.ID]; ok != (s.Fuel && s.Trucks) || ok && (p < 100 || p > 220) {
			t.Errorf("%s in %s costs %d, %v", s.ID, s.Country, p, ok)
		}
	}
	average := func(country string) (sum float64) {
		n := 0.0
		for _, s := range stops.All() {
			if p, ok := f.Stations[s.ID]; ok && s.Country == country && s.Kind == "services" {
				sum, n = sum+float64(p), n+1
			}
		}
		return sum / n
	}
	before := average("DE")

	// Another server on the same database agrees, and each rule changes its own country.
	other := *w
	other.start(w.db)
	if again := other.FuelToday(); !equalJSON(f, again) {
		t.Error("two servers have different prices")
	}
	cz := average("CZ")
	w.change(changes{"fuelGermany": new(int64(70))})
	f = w.FuelToday()
	if now, want := average("DE"), before*70/float64(standardPrices.fuel.germany); now < want-1 || now > want+1 || average("CZ") != cz {
		t.Errorf("Germany went from %.1f to %.1f, want %.1f", before, now, want)
	}
	w.change(changes{"fuelGermany": nil, "fuelPerLitre": new(int64(300))})
	f = w.FuelToday()
	if now := average("DE"); now < 2*before-1 || now > 2*before+1 || f.Usual != 300 {
		t.Errorf("twice the usual price: %.1f after %.1f", now, before)
	}
	for name, value := range map[string]int64{"fuelGermany": 69, "fuelPoland": 141} {
		if err := w.ChangePrices(t.Context(), changes{name: &value}, nil); !isInvalid(err) {
			t.Errorf("%s = %d: %v", name, value, err)
		}
	}
}

// A new vehicle has a full tank at the usual price of the day, so nobody wins or loses
// anything with it.
func TestNewVehiclesHaveAFullTank(t *testing.T) {
	w := newVanWorld(t)
	want := func(id, litres, price int64) {
		t.Helper()
		if f := w.vehicle(id).Fuel; f == nil || f.Litres != litres || f.Tank != litres || int64(f.Price) != price {
			t.Errorf("vehicle %d has %+v, want %d litres for %d", id, f, litres, price)
		}
	}
	want(1, 600, 150)
	want(van, 80, 150)
	w.earn(200_000 * sim.Euro)
	w.change(changes{"fuelPerLitre": new(int64(180))})
	want(w.acquire("lease", "regional", 1), 600, 180)
	want(w.acquire("buy", "van", 2), 80, 180)
	company := w.found("Later", "prague")
	list, err := w.Trucks(t.Context(), company)
	must(t, err)
	for _, k := range list {
		if k.CompanyID == company && (k.Fuel.Price != 180 || k.Fuel.Litres != k.Fuel.Tank) {
			t.Errorf("a new company has %+v", k.Fuel)
		}
	}
}

// As if the trip had never begun, so the fuel is still there.
func TestMovedTruckKeepsItsFuel(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.tank(200)
	id := w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[0].ID, "full"}}, keyA))
	w.clock.advance(2 * time.Hour)
	w.events()
	w.move("berlin")
	if f := w.truck().Fuel; f.Litres != 200 || f.Price != 150 {
		t.Errorf("tank = %+v, want it as before the trip", f)
	}
}

func TestVanFillsUpInFiveMinutes(t *testing.T) {
	w := newVanWorld(t)
	w.exec(`UPDATE truck SET tank_ml = 9000, tank_value = 1350 WHERE id = $1`, van)
	o := Order{TruckID: van, FreightID: w.errand(w.standsAt(van), kladno, 50*sim.Euro, 10*time.Hour, 24*time.Hour)}
	q := w.quote(o)
	stage := stageOf(q.Segments, "refuel")
	if stage == nil || time.Duration(stage.EndsAt-stage.StartsAt)*time.Millisecond != 5*time.Minute/4 || q.Fuel.Tank != 80 || q.Fuel.Stop.Litres < 65 {
		t.Errorf("fuel = %+v, stage = %+v", q.Fuel, stage)
	}
	o.Fuel = &FuelChoice{"none", ""}
	if q = w.quote(o); q.Fuel.Stop != nil || !q.Fuel.CanSkip {
		t.Errorf("fuel = %+v", q.Fuel)
	}
}

// The dispatcher has no wishes, so the plan decides.
func TestDispatcherFillsUp(t *testing.T) {
	w := newOffice(t)
	w.hire(1)
	w.tank(100)
	w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
	w.plans(1, true)
	w.events()
	k := w.truck()
	if k.Trip == nil || !k.Trip.ByDispatcher || k.Trip.Fuel.Stop == nil || k.Trip.Fuel.Chosen {
		t.Errorf("trip = %+v", k.Trip)
	}
}

// Arriving twice fills or empties nothing twice.
func TestTankChangesOnce(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.arrive()
	w.wantIn("hamburg")
	before := w.truck().Fuel
	w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'segment_end'`)
	w.events()
	if now := w.truck().Fuel; !equalJSON(now, before) || now.Litres != 405 {
		t.Errorf("tank = %+v, was %+v", now, before)
	}
}
