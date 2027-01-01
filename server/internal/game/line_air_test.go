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

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// always is luck that never changes: whether a trip has its emergency, and where between least and most
// everything else is, from 0 to 1.
type always uint64

func (a always) Uint64() uint64 { return uint64(a) }

func luckIs(strikes bool, part float64) *rand.Rand {
	v := uint64(max(1, part*(1<<53)-1))
	if !strikes {
		v |= 0x7ff << 53
	}
	return rand.New(always(v))
}

// newAir is the usual small world with planes. The sky is clear everywhere, all roads for vans to the
// airports are known, and our company has the money for a plane.
func newAir(t *testing.T, mode LinesMode) *world {
	t.Helper()
	w := newWorld(t)
	w.quiet()
	w.ok(w.openLines(t.Context(), mode))
	w.calm()
	w.vanRoads()
	w.gift(w.ours, 400_000*sim.Euro)
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`)
	w.events()
	return w
}

// vanRoads stores all roads for vans between the airports and the customers near them.
func (w *world) vanRoads() {
	w.t.Helper()
	for _, l := range w.Game.lines {
		if l.kind.Vehicle.ID == sim.Van.ID {
			w.vanRoadsOf(l)
		}
	}
}

func (w *world) vanRoadsOf(l line) {
	w.t.Helper()
	for _, stop := range l.stops {
		for _, p := range w.customersNear(l, stop) {
			for _, x := range [][2]string{{p.ID, stop}, {stop, p.ID}} {
				w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) VALUES ($1, $1, $2, $3, 'van35', $4, $5, '[]')`, w.atlas.cityOf(stop), x[0], x[1], shortMeters, shortDrive.Milliseconds())
			}
		}
	}
}

func (w *world) air() LineView { w.t.Helper(); return w.lineOf("air", w.ours) }

// sky changes the weather of a city on a day, counted from today. Nobody has foretold it.
func (w *world) sky(city string, ahead int, sky sim.Sky) {
	w.t.Helper()
	w.exec(`UPDATE weather SET kind = $3 WHERE region = $1 AND day = $2`, regionOf(city), w.Game.clock.Day(w.clock.now())+ahead, string(sky))
}

// readyPlane buys a plane in Prague and hires vans for an easy order to Vienna, whose loads are still on
// their way.
func (w *world) readyPlane() (id int64, o LineOrderView) {
	w.t.Helper()
	ctx := w.t.Context()
	v := w.air()
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", v.Models[1].Price, key(901))
	w.ok(err)
	w.byHand()
	o = v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == "prague-airport" })]
	if o.Loads != 2 || o.Tonnes > 0.6 {
		w.t.Fatalf("the first order is not easy: %+v", o)
	}
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(902)))
	o = w.air().Orders[0]
	w.ok(w.HireTrucks(ctx, w.ours, ids(o, "atCustomer"), 2*o.Hire.First.Price, key(903)))
	return id, w.air().Orders[0]
}

// takesOff plans a flight as soon as possible and lets time pass until it leaves.
func (w *world) takesOff(id int64, o CarrierOrder, k int) CarrierPlan {
	w.t.Helper()
	p, err := w.QuoteCarrier(w.t.Context(), w.ours, id, o)
	w.ok(err)
	if p.Why != nil {
		w.t.Fatalf("no take-off: %s", *p.Why)
	}
	_, err = w.PlanCarrierTrip(w.t.Context(), w.ours, id, o, p.Cost, key(k))
	w.ok(err)
	w.waitUntil(p.DepartsAt)
	return p
}

func (w *world) flight() *CarrierTripView { w.t.Helper(); return w.air().Carriers[0].Trip }

// wantParts checks that a time table has no gaps and ends on the ground.
func (w *world) wantParts(x *CarrierTripView) {
	w.t.Helper()
	first, last := x.Parts[0], x.Parts[len(x.Parts)-1]
	if first.StartsAt > x.DepartsAt || first.Phase == "" && first.StartsAt != x.DepartsAt || last.EndsAt != x.ArrivesAt || last.FromMeters != last.ToMeters || last.Off != nil && last.Off.From != last.Off.To {
		w.t.Errorf("the time table begins with %+v and ends with %+v: %+v", first, last, x)
	}
	for i, p := range x.Parts[1:] {
		before := x.Parts[i]
		if p.StartsAt != before.EndsAt || p.FromMeters != before.ToMeters || p.EndsAt < p.StartsAt || before.Off != nil && p.Off != nil && before.Off.To != p.Off.From {
			w.t.Errorf("a gap between %+v and %+v", before, p)
		}
	}
}

// part returns the first part of a trip in which it does something.
func (x *CarrierTripView) part(phase string) LinePart {
	if i := slices.IndexFunc(x.Parts, func(p LinePart) bool { return p.Phase == phase }); i >= 0 {
		return x.Parts[i]
	}
	return LinePart{}
}

// untilLanding lets everything happen until the plane stands somewhere.
func (w *world) untilLanding() CarrierView {
	w.t.Helper()
	for i := 0; ; i++ {
		x := w.flight()
		if x == nil {
			return w.air().Carriers[0]
		}
		if i > 1000 {
			w.t.Fatalf("it never lands: %+v", x)
		}
		w.wantParts(x)
		w.waitUntil(w.clock.now().Add(30 * time.Second).UnixMilli())
	}
}

func TestTheWholeLoopOfAPlane(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	v := w.air()
	if v.Vehicle != "van" || v.Alternate == nil || v.Alternate.ID != "brno-airport" || v.Models[1].Air == nil || v.Models[1].Air.KgPerMinute != 20 || len(v.Departures) != 0 || len(v.Offers) != 2*sim.Plane.Orders.Open {
		t.Fatalf("line = %+v", v)
	}
	w.luck = luckIs(false, 0.5)
	id, o := w.readyPlane()
	loads := ids(o, "toStop")
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads})
	w.ok(err)
	closes := w.Game.clock.Real(30 * time.Minute).Milliseconds()
	if p.Why != nil || p.DepartsAt < *o.Items[0].ArrivesAt+closes || p.DepartsAt > *o.Items[0].ArrivesAt+closes+2 || p.Fuel.Kg != 590 || p.Fuel.LeastKg != 590 || p.Fuel.WayKg+p.Fuel.ReserveKg != 590 || p.Fuel.WaitsMs != 0 ||
		p.Cost != sim.Plane.PerTrip || p.Energy.Buys != 0 || p.Energy.Needs != p.Fuel.WayKg || p.Energy.Left != 590-p.Fuel.WayKg || p.Weight.Tonnes != float64(int(100*(5+2*o.Tonnes+0.59)+0.5))/100 || p.Weather.Goal.Kind != sim.Clear || p.Weather.Goal.Sure != "now" {
		t.Fatalf("plan = %+v, fuel %+v, weight %+v, weather %+v", p, p.Fuel, p.Weight, p.Weather)
	}
	var kinds []string
	for _, r := range p.Risks {
		kinds = append(kinds, fmt.Sprint(r.Kind, " ", r.Chance))
	}
	if got := strings.Join(kinds, ", "); got != "fog 0, storm 0, stormAtStart 0, engineFire 5" {
		t.Errorf("the risks of a clear day: %s", got)
	}
	// What is not possible still has its numbers.
	w.exec(`UPDATE carrier SET tank = 100`) // nobody pumps out what is in it already
	for _, x := range []struct {
		o   CarrierOrder
		why string
	}{
		{CarrierOrder{Loads: loads, FuelKg: new(500)}, "for this trip, it needs at least 590 kg of fuel"},
		{CarrierOrder{Loads: loads, FuelKg: new(1_610)}, "its tank only takes 1600 kg of fuel"},
		{CarrierOrder{Loads: loads, DepartsAt: new(int64(5))}, ErrDeparted.Error()},
		{CarrierOrder{Loads: loads, DepartsAt: new(w.clock.now().Add(13 * time.Hour).UnixMilli())}, "nobody knows the weather so far ahead, so choose an earlier departure"},
	} {
		if q, err := w.QuoteCarrier(ctx, w.ours, id, x.o); err != nil || q.Why == nil || *q.Why != x.why || q.Weight == nil || len(q.Risks) != 4 {
			t.Errorf("%+v: %+v, %v", x.o, q.Why, err)
		}
		if _, err := w.PlanCarrierTrip(ctx, w.ours, id, x.o, p.Cost, key(50)); err == nil || err.Error() != x.why {
			t.Errorf("%+v was planned: %v", x.o, err)
		}
	}
	w.exec(`UPDATE carrier SET tank = 590`)
	if _, err := w.QuoteCarrier(ctx, w.rival, id, CarrierOrder{Loads: loads}); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival asks for our plane: %v", err)
	}

	cash := w.cash()
	p = w.takesOff(id, CarrierOrder{Loads: loads}, 1)
	x := w.flight()
	if x == nil || x.State != "underway" || x.ArrivesAt != p.ArrivesAt || *x.FuelKg != 590 || x.EndsAt != "vienna-airport" || x.Hold != nil || len(x.Loads) != 2 || w.cash() != cash-p.Cost {
		t.Fatalf("flight = %+v", x)
	}
	c := w.untilLanding()
	if *c.Stop != "vienna-airport" || c.BusyUntil != nil || c.Last == nil || c.Last.Why != nil || c.Last.EndsAt != "vienna-airport" {
		t.Errorf("after the landing = %+v, %+v", c, c.Last)
	}
	o = w.air().Orders[0]
	if n := len(ids(o, "inFarStore")); n != 2 {
		t.Fatalf("loads = %+v", o.Items)
	}
	w.ok(w.HireTrucks(ctx, w.ours, ids(o, "inFarStore"), 2*o.Hire.Last.Price, key(2)))
	cash = w.cash()
	w.waitUntil(*w.air().Orders[0].Items[0].ArrivesAt)
	if end := w.air().Orders[0]; end.State != "done" || *end.Paid != o.Pay || w.cash() != cash+o.Pay {
		t.Errorf("the order = %+v", end)
	}
	// The bank knows what belongs to a plane, and says nothing about all others.
	f, err := w.Finance(ctx, w.ours)
	w.ok(err)
	of := map[string]int{}
	for _, x := range f.Transactions {
		if x.Line != nil {
			of[x.Kind+" "+*x.Line]++
		} else if x.Kind != "capital" && x.Kind != "correction" {
			t.Errorf("no line for %+v", x)
		}
	}
	if len(of) != 4 || of["carrier air"] != 1 || of["line_trip air"] != 1 || of["hired_truck air"] != 2 || of["line_order air"] != 1 {
		t.Errorf("in the bank: %v", of)
	}
	if text, _ := json.Marshal(f.Transactions[len(f.Transactions)-1]); strings.Contains(string(text), `"line"`) {
		t.Errorf("another transaction has a line: %s", text)
	}
	w.wantBooksInOrder()
}

// An own van brings a load to the airport, and finds its way from there.
func TestAnOwnVanDrivesToTheAirport(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	o := w.air().Offers[slices.IndexFunc(w.air().Offers, func(o LineOrderView) bool { return o.From == "prague-airport" })]
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(1)))
	van := w.has(w.ours, "van", "prague")
	f := *w.air().Orders[0].Items[0].FreightID
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points)
		SELECT 'prague', 'prague', k.place_id, $2, 'van35', 9000, 900000, '[]' FROM truck k WHERE k.id = $1 AND k.place_id <> $2 ON CONFLICT DO NOTHING`, van, o.FromPlace)
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: van, FreightID: f}, key(2)))
	w.finish(van)
	if l := w.air().Orders[0].Items[0]; l.State != "inStore" || l.Stop != nil {
		t.Errorf("load = %+v", l)
	}
	if k := w.vehicle(van); k.PlaceID == nil || *k.PlaceID != "prague-airport" || *k.CityID != "prague" {
		t.Errorf("van = %+v", k)
	}
	if err := w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: *w.air().Orders[0].Items[1].FreightID}, key(3)); !errors.Is(err, ErrWrongType) {
		t.Errorf("a big truck takes a load for a van: %v", err)
	}
}

func TestPlanesInBadWeather(t *testing.T) {
	const brno, vienna = "brno-airport", "vienna-airport"
	t.Run("a fog that ends in time", func(t *testing.T) {
		w := newAir(t, LinesOn)
		id, o := w.readyPlane()
		w.luck = luckIs(false, 0.5) // 105 minutes of the game
		w.sky("vienna", 0, sim.Fog)
		order := CarrierOrder{Loads: ids(o, "toStop"), FuelKg: new(590 + 600)}
		p := w.takesOff(id, order, 1)
		if r := p.Risks[0]; r.Chance != 100 || *r.Lands != 60 || r.CostsAtMost != 600*sim.Euro+2*o.Hire.Beside.Price || p.Weather.Goal.Kind != sim.Fog {
			t.Errorf("the plan says %+v", r)
		}
		var x *CarrierTripView
		for x = w.flight(); x.Hold == nil; x = w.flight() {
			w.waitUntil(w.clock.now().Add(10 * time.Second).UnixMilli())
		}
		w.wantParts(x)
		waits := w.Game.clock.Real(2 * time.Hour).Milliseconds()
		if x.Hold.Kind != "fog" || x.Hold.Until != x.Hold.Since+waits || x.EndsAt != vienna {
			t.Errorf("hold = %+v, %+v", x.Hold, x)
		}
		l, _ := w.line("air")
		lands, _ := l.ground("in", vienna, 1)
		way := lands.At // where it leaves the runway
		if p := x.part(sim.StayHolding); p.StartsAt != x.Hold.Since || p.FromMeters != p.ToMeters || p.Off != nil || way-p.FromMeters < 11_990 || way-p.FromMeters > 12_010 {
			t.Errorf("it circles at %+v, want 12 km before %d", p, way)
		}
		if all := w.air().Meters; way < all-2_000 || way > all {
			t.Errorf("it lands at %d of %d", way, all)
		}
		// Nobody may see when it will end.
		var clears time.Time
		w.ok(w.db.QueryRow(t.Context(), `SELECT clears_at FROM carrier_trip WHERE state = 'underway'`).Scan(&clears))
		if text, _ := json.Marshal(w.air()); strings.Contains(string(text), fmt.Sprint(clears.UnixMilli())) {
			t.Error("the answer tells when the fog ends")
		}
		if got := clears.UnixMilli() - x.Hold.Since; got < w.Game.clock.Real(104*time.Minute).Milliseconds() || got > w.Game.clock.Real(106*time.Minute).Milliseconds() {
			t.Errorf("the fog lasts %d ms", got)
		}
		cash := w.cash()
		c := w.untilLanding()
		if *c.Stop != vienna || c.Last.Why != nil || w.cash() != cash || len(ids(w.air().Orders[0], "inFarStore")) != 2 {
			t.Errorf("after the fog = %+v, %+v, and it cost %d", c, c.Last, cash-w.cash())
		}
		if late := c.Last.At - p.ArrivesAt; late < w.Game.clock.Real(104*time.Minute).Milliseconds() || late > w.Game.clock.Real(106*time.Minute).Milliseconds() || late > p.Risks[0].LateAtMost {
			t.Errorf("it is %d ms late, and the plan said at most %d", late, p.Risks[0].LateAtMost)
		}
	})

	t.Run("too little fuel for a fog", func(t *testing.T) {
		w := newAir(t, LinesOn)
		ctx := t.Context()
		id, o := w.readyPlane()
		w.luck = luckIs(false, 0.5)
		w.sky("vienna", 0, sim.Fog)
		p := w.takesOff(id, CarrierOrder{Loads: ids(o, "toStop")}, 1)
		if r := p.Risks[0]; *r.Lands != 0 {
			t.Errorf("the plan says %+v", r)
		}
		cash := w.cash()
		c := w.untilLanding()
		if *c.Stop != brno || *c.Last.Why != "fog" || c.Last.EndsAt != brno || c.Last.To != vienna || w.cash() != cash-600*sim.Euro {
			t.Fatalf("after the fog = %+v, %+v, and it cost %d", c, c.Last, cash-w.cash())
		}
		if late := c.Last.At - p.ArrivesAt; late > p.Risks[0].LateAtMost {
			t.Errorf("it is %d ms late, and the plan said at most %d", late, p.Risks[0].LateAtMost)
		}
		o = w.air().Orders[0]
		if l := o.Items[0]; l.State != "inStore" || l.Stop == nil || *l.Stop != brno {
			t.Fatalf("load = %+v", l)
		}
		// One load goes on with a van, and the other one with the plane, when the sky is clear.
		w.ok(w.HireTrucks(ctx, w.ours, []int64{o.Items[0].ID}, o.Hire.Beside.Price, key(2)))
		if w.cash() != cash-600*sim.Euro-o.Hire.Beside.Price || cash-w.cash() > p.Risks[0].CostsAtMost {
			t.Errorf("all together, it cost %d, and the plan said at most %d", cash-w.cash(), p.Risks[0].CostsAtMost)
		}
		w.sky("vienna", 0, sim.Clear)
		w.sky("vienna", 1, sim.Clear)
		if _, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: []int64{o.Items[1].ID}}); err == nil {
			t.Error("nobody asked where it goes from Brno")
		}
		if q, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: []int64{o.Items[1].ID}, To: "prague-airport"}); err != nil || q.Why == nil || *q.Why != "one of these loads is gone" {
			t.Errorf("a load for Vienna goes back to Prague: %+v, %v", q.Why, err)
		}
		w.takesOff(id, CarrierOrder{Loads: []int64{o.Items[1].ID}, To: vienna}, 3)
		if x := w.flight(); x.Parts[0].Off == nil || x.From != brno {
			t.Errorf("the flight from Brno = %+v", x)
		}
		if c := w.untilLanding(); *c.Stop != vienna {
			t.Errorf("after the flight from Brno = %+v", c)
		}
		if l := w.air().Orders[0].Items[1]; l.State != "inFarStore" || l.Stop != nil {
			t.Errorf("the second load = %+v", l)
		}
		w.wantBooksInOrder()
	})

	t.Run("a storm at the start", func(t *testing.T) {
		w := newAir(t, LinesOn)
		ctx := t.Context()
		id, o := w.readyPlane()
		w.waitUntil(*o.Items[0].ArrivesAt)
		loads := ids(w.air().Orders[0], "inStore")
		w.sky("prague", 0, sim.Storm)
		if q, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads}); err != nil || q.Why == nil || *q.Why != "there is a storm in Prague at that time, so it cannot take off" {
			t.Errorf("a take-off in a storm: %+v, %v", q.Why, err)
		}
		// Tomorrow should be clear, and it is not.
		w.sky("prague", 1, sim.Storm)
		day := w.Game.clock.DayStart(w.Game.clock.Day(w.clock.now()) + 1).Add(time.Hour).UnixMilli()
		order := CarrierOrder{Loads: loads, DepartsAt: &day}
		p, err := w.QuoteCarrier(ctx, w.ours, id, order)
		w.ok(err)
		if r := p.Risks[2]; p.Why != nil || r.Kind != "stormAtStart" || r.Chance < 1 || r.Chance > 10 || p.Weather.Start.Sure != "tomorrow" || p.Weather.Start.Kind != sim.Clear {
			t.Errorf("the plan for tomorrow = %v, %+v, %+v", p.Why, r, p.Weather)
		}
		cash := w.cash()
		_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(1))
		w.ok(err)
		w.waitUntil(day)
		c := w.air().Carriers[0]
		if c.Trip != nil || *c.Stop != "prague-airport" || c.Last == nil || *c.Last.Why != "stormAtStart" || w.cash() != cash || len(ids(w.air().Orders[0], "inStore")) != 2 {
			t.Errorf("after the storm = %+v, %+v, and %d is missing", c, c.Last, cash-w.cash())
		}
	})
}

func TestAnEngineFire(t *testing.T) {
	for _, tc := range []struct {
		name, choice string
		part         float64 // between 20% and 80% of the way
		ends         string
		price        sim.Money
	}{
		{"back", "back", 0.5, "prague-airport", 900 * sim.Euro},
		{"to Brno", "brno", 0.5, "brno-airport", 900 * sim.Euro},
		{"on with one engine", "goOn", 0.5, "vienna-airport", 2_500 * sim.Euro},
		{"nobody answers soon after the start", "", 0, "prague-airport", 900 * sim.Euro},
		{"nobody answers near Brno", "", 0.8, "brno-airport", 900 * sim.Euro},
		{"nobody answers near Vienna", "", 0.999, "vienna-airport", 900 * sim.Euro},
		{"on to Vienna, which is the nearest", "goOn", 0.999, "vienna-airport", 900 * sim.Euro},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newAir(t, LinesTest)
			ctx := t.Context()
			w.sky("vienna", 0, sim.Fog) // the first flight in a test game has enough to do
			id, o := w.readyPlane()
			w.luck = luckIs(false, tc.part)
			p := w.takesOff(id, CarrierOrder{Loads: ids(o, "toStop")}, 1)
			var x *CarrierTripView
			for x = w.flight(); x.Emergency == nil; x = w.flight() {
				w.waitUntil(w.clock.now().Add(10 * time.Second).UnixMilli())
			}
			w.wantParts(x)
			e := x.Emergency
			if p := x.part(phaseEmergency); e.Kind != "engineFire" || len(e.Choices) != 3 || e.DecideUntil-e.At != 300_000 || p.StartsAt != e.At || p.FromMeters != e.Meters || p.ToMeters != e.Meters || p.Off != nil {
				t.Errorf("fire = %+v in %+v", e, x.Parts)
			}
			cash := w.cash()
			if tc.choice != "" {
				i := slices.IndexFunc(e.Choices, func(c ChoiceView) bool { return c.ID == tc.choice })
				if err := w.ChooseForCarrier(ctx, w.ours, id, tc.choice, tc.price+1, key(60)); !errors.Is(err, ErrOtherPrice) {
					t.Errorf("for another price: %v", err)
				}
				if e.Choices[i].EndsAt != tc.ends || e.Choices[i].Price != tc.price {
					t.Errorf("choice = %+v", e.Choices[i])
				}
				w.clock.advance(20 * time.Second)
				says := w.flight().Emergency.Choices[i].ArrivesAt
				w.ok(w.ChooseForCarrier(ctx, w.ours, id, tc.choice, tc.price, key(2)))
				w.ok(w.ChooseForCarrier(ctx, w.ours, id, tc.choice, tc.price, key(2)))
				if x := w.flight(); x.EndsAt != tc.ends || *x.Emergency.Chosen != tc.choice || x.ArrivesAt != says || x.Emergency.Choices[i].ArrivesAt != says {
					t.Errorf("after the choice = %+v", x)
				}
			}
			w.again(LinesTest) // in the air
			w.luck = luckIs(false, 0.5)
			c := w.untilLanding()
			if *c.Stop != tc.ends || w.cash() != cash-tc.price || c.BusyUntil == nil || *c.BusyUntil <= w.clock.now().UnixMilli() || c.Last.EndsAt != tc.ends || (c.Last.Why == nil) != (tc.ends == "vienna-airport") {
				t.Errorf("after the landing = %+v, %+v, and it cost %d", c, c.Last, cash-w.cash())
			}
			if fire := p.Risks[3]; cash-w.cash() > fire.CostsAtMost || c.Last.At-p.ArrivesAt > fire.LateAtMost {
				t.Errorf("it cost %d and came %d ms late, and the plan said at most %+v", cash-w.cash(), c.Last.At-p.ArrivesAt, fire)
			}
			state := map[string]string{"prague-airport": "inStore", "brno-airport": "inStore", "vienna-airport": "inFarStore"}[tc.ends]
			for _, l := range w.air().Orders[0].Items {
				if l.State != state || (l.Stop != nil) != (tc.ends == "brno-airport") {
					t.Errorf("load = %+v", l)
				}
			}
			// It is being repaired, so the next flight comes later.
			to := ""
			if tc.ends == "brno-airport" {
				to = "vienna-airport"
			}
			if q, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{To: to}); err != nil || q.Why != nil || q.DepartsAt < *c.BusyUntil {
				t.Errorf("the next flight = %+v, %v, want not before %d", q, err, *c.BusyUntil)
			}
			w.wantBooksInOrder()
		})
	}
}
