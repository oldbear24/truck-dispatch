package game

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const dresden, magdeburg = "dresden-alberthafen", "magdeburg-hansehafen"

// newRiver is the usual small world with boats, in spring. It has not rained for a long time and nobody
// expects it to, and our company has the money for a boat and the whole freight.
func newRiver(t *testing.T, mode LinesMode) *world {
	t.Helper()
	w := newWorld(t)
	w.quiet()
	w.ok(w.openLines(t.Context(), mode))
	w.calm()
	w.gift(w.ours, 600_000*sim.Euro)
	w.events()
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`) // also where the other stop is
	for day := -3; day <= 3; day++ {
		w.rain(day, 0)
	}
	if d := w.river().Water.Today; d.Cm != 200 || d.Because != nil {
		t.Fatalf("the water = %+v", d)
	}
	return w
}

func (w *world) river() LineView { w.t.Helper(); return w.lineOf("river", w.ours) }

// rain sets how much it rains above the river on a day, counted from today. Everybody has expected a
// clear day.
func (w *world) rain(ahead int, much float64) {
	w.t.Helper()
	for _, region := range sim.DresdenMagdeburg.Stream.Regions {
		w.exec(`INSERT INTO weather (region, day, kind, temperature, snow, snowfall, rain, fog, early_kind, early_temperature, late_kind, late_temperature) VALUES ($1, $2, 'clear', 10, 0, 0, $3, 0, 'clear', 10, 'clear', 10)
			ON CONFLICT (region, day) DO UPDATE SET kind = 'clear', temperature = 10, snow = 0, snowfall = 0, rain = $3, fog = 0, early_kind = 'clear', early_temperature = 10, late_kind = 'clear', late_temperature = 10`, region, w.Game.clock.Day(w.clock.now())+ahead, much)
	}
}

// bigOrder takes an order of many loads from a stop, and has all of them in the store there.
func (w *world) bigOrder(from string, loads int, tonnes float64, k int) LineOrderView {
	w.t.Helper()
	ctx := w.t.Context()
	o := w.river().Offers[slices.IndexFunc(w.river().Offers, func(o LineOrderView) bool { return o.From == from })]
	w.exec(`UPDATE line_order SET loads = $2, tonnes = $3 WHERE id = $1`, o.ID, loads, tonnes)
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(k)))
	mine := func() LineOrderView {
		list := w.river().Orders
		return list[slices.IndexFunc(list, func(x LineOrderView) bool { return x.ID == o.ID })]
	}
	w.ok(w.HireTrucks(ctx, w.ours, ids(mine(), "atCustomer"), sim.Money(loads)*o.Hire.First.Price, key(k+1)))
	w.waitUntil(*mine().Items[0].ArrivesAt)
	return mine()
}

func (w *world) buysBoat(stop string) int64 {
	w.t.Helper()
	id, err := w.BuyCarrier(w.t.Context(), w.ours, "river", "river_1", stop, sim.Boat.Usual().Price, key(900))
	w.ok(err)
	w.byHand()
	return id
}

// sails lets everything happen until the boat is at the other stop, and returns its last time table.
func (w *world) sails() (last CarrierTripView, hold *HoldView) {
	w.t.Helper()
	for i := 0; ; i++ {
		x := w.river().Carriers[0].Trip
		if x == nil {
			return last, hold
		}
		if i > 2000 {
			w.t.Fatalf("it never arrives: %+v", x)
		}
		w.wantParts(x)
		if last = *x; x.Hold != nil {
			hold = x.Hold
		}
		w.waitUntil(min(w.clock.now().Add(20*time.Minute).UnixMilli(), max(x.ArrivesAt, w.clock.now().UnixMilli()+1)))
	}
}

func (w *world) leavesAs(id int64, o CarrierOrder, k int) CarrierPlan {
	w.t.Helper()
	return w.takesOff(id, o, k)
}

// One order of 40 loads, for which the water is too low. It goes in two parts, the customer pays once,
// and then everything.
func TestALargeOrderGoesInParts(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	v := w.river()
	if v.Vehicle != "truck" || v.Alternate != nil || v.Models[1].Water == nil || v.Models[1].Water.EmptyCm != 80 || v.Models[1].Air != nil || len(v.Departures) != 0 || len(v.Offers) != 2*sim.Boat.Orders.Open ||
		v.Water.Today.MostTonnes != 720 || v.Water.KeelCm != 20 || v.Water.Today.Level != "normal" || len(v.Water.Next) != 3 || v.Water.Next[0].Sure != "now" || v.Water.Next[1].Sure != "tomorrow" || v.Water.Next[2].Sure != "later" || v.Water.Shallow.Meters != 181_000 {
		t.Fatalf("line = %+v, water %+v", v, v.Water)
	}
	if w.rail(w.ours).Water != nil {
		t.Error("the train has water")
	}
	id := w.buysBoat(dresden)
	cash := w.cash()
	o := w.bigOrder(dresden, 40, 20.25, 1)
	if w.cash() != cash-40*o.Hire.First.Price {
		t.Errorf("40 hired trucks cost %d", cash-w.cash())
	}
	all := ids(o, "inStore")
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: all})
	w.ok(err)
	if p.Why == nil || *p.Why != "with the water of that day, it can take at most 720 tonnes, and this is 810" || p.Water.NeedsCm != 215 || p.Water.RoomTonnes != 0 || p.Risks[1].Chance != 100 {
		t.Errorf("40 loads at low water: %v, %+v", p.Why, p.Water)
	}
	p = w.leavesAs(id, CarrierOrder{Loads: all[:32]}, 11)
	var kinds []string
	for _, r := range p.Risks {
		kinds = append(kinds, fmt.Sprint(r.Kind, " ", r.Chance, " ", r.CostsAtMost))
	}
	if got := strings.Join(kinds, ", "); got != "shallow 0 0, lowWaterAtStart 0 0, engineTrouble 5 200000" || p.Water.RoomTonnes != 72 || p.Water.NeedsCm != 188 || p.Kmh != 12 || p.Cost != sim.Boat.Cost(w.river().Meters, 32)+p.Energy.Price {
		t.Errorf("plan = %+v, water %+v, risks %s", p, p.Water, got)
	}
	x, hold := w.sails()
	if hold != nil || x.ArrivesAt != p.ArrivesAt || x.EndsAt != magdeburg {
		t.Errorf("the trip = %+v, %+v", x, hold)
	}
	hours := func(x CarrierTripView) float64 {
		return time.Duration((x.ArrivesAt-x.DepartsAt)*int64(time.Millisecond)).Hours() * 4
	}
	if h := hours(x); h < 27 || h > 29 {
		t.Errorf("it takes %.1f hours with 4 to unload", h)
	}
	part := w.river().Orders[0]
	if len(ids(part, "inFarStore")) != 32 || len(ids(part, "inStore")) != 8 || part.State != "taken" || part.Paid != nil {
		t.Fatalf("after the first part: %+v", part)
	}
	w.ok(w.HireTrucks(ctx, w.ours, ids(part, "inFarStore"), 32*o.Hire.Last.Price, key(12)))

	// Back without any freight, and the rest. The time still counts from the beginning.
	w.leavesAs(id, CarrierOrder{}, 13)
	if x, _ = w.sails(); hours(x) < 33 || hours(x) > 35.5 {
		t.Errorf("against the water, it takes %.1f hours", hours(x))
	}
	if part = w.river().Orders[0]; part.State != "taken" || len(ids(part, "delivered")) != 32 || *part.DueAt != *o.DueAt {
		t.Fatalf("with 32 of 40 loads there: %+v", part)
	}
	w.leavesAs(id, CarrierOrder{Loads: ids(part, "inStore")}, 14)
	w.sails()
	w.ok(w.HireTrucks(ctx, w.ours, ids(w.river().Orders[0], "inFarStore"), 8*o.Hire.Last.Price, key(15)))
	cash = w.cash()
	w.waitUntil(*w.river().Orders[0].Items[39].ArrivesAt)
	if end := w.river().Orders[0]; end.State != "done" || *end.Paid != o.Pay || w.cash() != cash+o.Pay || w.clock.now().UnixMilli() > *o.DueAt {
		t.Errorf("the order = %+v, paid %d of %d", end.State, w.cash()-cash, o.Pay)
	}
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'line_order'`); n != 1 {
		t.Errorf("paid %d times", n)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// The water falls on the way, in both directions, with and without an engine trouble before or after the
// shallow place. The quote has said what that costs.
func TestTheWaterFallsOnTheWay(t *testing.T) {
	for _, tc := range []struct {
		name    string
		from    string
		strikes bool
		part    float64
	}{
		{"down", dresden, false, 0.5}, {"up", magdeburg, false, 0.5},
		{"down, trouble before it", dresden, true, 0}, {"down, trouble after it", dresden, true, 1},
		{"up, trouble before it", magdeburg, true, 0}, {"up, trouble after it", magdeburg, true, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newRiver(t, LinesOn)
			ctx := t.Context()
			id := w.buysBoat(tc.from)
			o := w.bigOrder(tc.from, 54, 1_290.0/54, 1) // 1,290 tonnes need 295 cm
			// It leaves late on a day with much water, and comes to the shallow place on the next one.
			w.rain(0, 0.7)
			w.waitUntil(w.Game.clock.DayStart(w.Game.clock.Day(w.clock.now()) + 2).Add(-2 * time.Hour).UnixMilli()) // at 16:00
			w.luck = luckIs(tc.strikes, tc.part)
			water := w.river().Water
			if water.Today.Cm != 298 || water.Next[0].Cm != 269 || *water.Next[0].Because != "usual" || *water.Today.Because != "rain" || water.Today.Change != 98 || len(water.Today.Regions) != 2 {
				t.Fatalf("the water = %+v", water)
			}
			loads := ids(o, "inStore")
			p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads})
			w.ok(err)
			shallow := p.Risks[0]
			if p.Why != nil || p.Water.Start.Cm != 298 || p.Water.Crossing.Cm != 269 || p.Water.SafeTonnes > 1_134 || shallow.Chance != 100 || shallow.LateAtMost != w.Game.clock.Real(6*time.Hour).Milliseconds() || p.Risks[1].Chance != 0 {
				t.Fatalf("quote = %v, %+v, risks %+v", p.Why, p.Water, p.Risks)
			}
			cash := w.cash()
			p = w.leavesAs(id, CarrierOrder{Loads: loads}, 11)
			x, hold := w.sails()
			paid := w.count(`SELECT -sum(e.amount) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.what = 'shallow'`)
			at := w.count(`SELECT (extract(epoch FROM near_at) * 1000)::bigint FROM carrier_trip`)
			if hold == nil || hold.Kind != "shallow" || hold.Since != int64(at) || hold.Until != hold.Since+shallow.LateAtMost || !tc.strikes && paid != 312_00 || sim.Money(paid) > p.Risks[0].CostsAtMost {
				t.Fatalf("hold = %+v, paid %d of at most %d", hold, paid, p.Risks[0].CostsAtMost)
			}
			late, more := shallow.LateAtMost, sim.Money(paid)
			if tc.strikes {
				e := x.Emergency
				if e == nil || *e.Chosen != "repair" || (e.At < hold.Since) != (tc.part == 0) {
					t.Fatalf("emergency = %+v", e)
				}
				if part := math.Abs(float64(e.Meters) / float64(w.river().Meters)); math.Abs(part-[]float64{0.2, 0.8}[btoi((tc.part == 1) == (tc.from == dresden))]) > 0.001 {
					t.Errorf("it happens after %.3f of the way from Dresden", part)
				}
				late, more = late+e.DecideUntil-e.At+w.Game.clock.Real(8*time.Hour).Milliseconds(), more+600*sim.Euro
			} else if x.Emergency != nil {
				t.Errorf("emergency = %+v", x.Emergency)
			}
			if x.ArrivesAt != p.ArrivesAt+late || w.cash() != cash-p.Cost-more {
				t.Errorf("it is %d ms late, want %d, and has cost %d more, want %d", x.ArrivesAt-p.ArrivesAt, late, cash-p.Cost-w.cash(), more)
			}
			// It stands at the shallow place for that time.
			if !slices.ContainsFunc(x.Parts, func(y LinePart) bool {
				return y.StartsAt == hold.Since && y.EndsAt == hold.Until && y.FromMeters == y.ToMeters && math.Abs(float64(y.FromMeters-181_000)) < 2
			}) {
				t.Errorf("parts = %+v", x.Parts)
			}
			if n := len(ids(w.river().Orders[0], "inFarStore")); n != 54 {
				t.Errorf("%d loads are there", n)
			}
			w.wantBooksInOrder()
			w.wantLinesFit(ctx)
		})
	}
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}

// Somebody waits for water that the forecast has promised. It does not come, so the boat stays and all
// money comes back.
func TestTheWaterDoesNotCome(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	id := w.buysBoat(dresden)
	o := w.bigOrder(dresden, 40, 25.5, 1)
	today := w.Game.clock.Day(w.clock.now())
	w.exec(`UPDATE weather SET late_kind = 'rain', late_temperature = 10 WHERE day = $1`, today+1)
	then := w.Game.clock.DayStart(today + 2).UnixMilli()
	order := CarrierOrder{Loads: ids(o, "inStore"), DepartsAt: &then}
	p, err := w.QuoteCarrier(ctx, w.ours, id, order)
	w.ok(err)
	if day := w.river().Water.Next[1]; day.StartsAt != then || day.Cm != 284 || *day.Because != "rain" || day.Change != 84 || p.Why != nil || p.Water.Start.Sure != "tomorrow" || p.Risks[1].Chance < 3 || p.Risks[1].Chance > 20 || p.Water.SafeTonnes != 720 {
		t.Fatalf("day %+v, %v, water %+v, risks %+v", day, p.Why, p.Water, p.Risks)
	}
	cash := w.cash()
	w.leavesAs(id, order, 11)
	if c := w.river().Carriers[0]; c.Trip != nil || c.Stop == nil || *c.Stop != dresden || c.Last == nil || *c.Last.Why != "lowWaterAtStart" || w.cash() != cash || len(ids(w.river().Orders[0], "inStore")) != 40 {
		t.Errorf("boat = %+v, last %+v, %d is missing", c, c.Last, cash-w.cash())
	}
	w.wantLinesFit(ctx)
}

// A restart while the second boat is there changes nothing, and a long time without the switch neither.
func TestABoatSurvivesARestart(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.luck = luckIs(false, 0.5)
	id := w.buysBoat(dresden)
	o := w.bigOrder(dresden, 32, 22.125, 1)
	p := w.leavesAs(id, CarrierOrder{Loads: ids(o, "inStore")}, 11)
	day := w.Game.clock.Day(time.UnixMilli(p.Water.CrossesAt))
	w.exec(`UPDATE weather SET rain = 0 WHERE day < $1`, day)
	w.exec(`INSERT INTO world_event (kind, number, cities, warns_at, starts_at, ends_at, over_at, goal) VALUES ('drought', 1, '{dresden}', $1, $1, $2, $2, 1)`, w.Game.clock.DayStart(day-3), w.Game.clock.DayStart(day+20))
	w.again(LinesOn)
	w.waitUntil(p.Water.CrossesAt)
	x := w.river().Carriers[0].Trip
	if x.Hold == nil || w.river().Water.Today.Cm > 190 {
		t.Fatalf("trip = %+v, water %+v", x, w.river().Water)
	}
	if b := w.river().Water.Next[0].Because; b == nil || *b != "drought" {
		t.Errorf("in a drought, the water changes because of %v", b)
	}
	w.again(LinesOn)
	w.again(LinesOff)
	w.clock.advance(3 * 24 * time.Hour)
	w.events()
	if w.count(`SELECT count(*) FROM carrier_trip WHERE state = 'underway'`) != 1 {
		t.Error("it goes on without the switch")
	}
	w.again(LinesOn)
	w.events()
	if c := w.river().Carriers[0]; c.Trip != nil || *c.Stop != magdeburg || c.Last.At != x.ArrivesAt {
		t.Errorf("boat = %+v, last %+v, want it there at %d", c, c.Last, x.ArrivesAt)
	}
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE what = 'shallow'`); n != 1 {
		t.Errorf("the second boat was paid %d times", n)
	}
	w.wantLinesFit(t.Context())
}

// In a test game, boats are quicker, and nothing else is different. Each line has its own numbers.
func TestBoatsInATestGame(t *testing.T) {
	w := newRiver(t, LinesTest)
	ctx := t.Context()
	_, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", "prague-uhrineves", sim.Train.Usual().Price, key(1))
	w.ok(err)
	id := w.buysBoat(dresden)
	if n := w.river().Carriers[0].Number; n != 1 || w.rail(w.ours).Carriers[0].Number != 1 {
		t.Errorf("the first boat is number %d", n)
	}
	p := w.leavesAs(id, CarrierOrder{}, 2)
	if h := time.Duration((p.ArrivesAt-p.DepartsAt)*int64(time.Millisecond)).Hours() * 4; p.Kmh != 12 || h < 9.6 || h > 10.2 {
		t.Errorf("%d km/h, and %.1f hours with 4 to unload", p.Kmh, h)
	}
	if x, _ := w.sails(); x.Emergency == nil || *x.Emergency.Chosen != "repair" {
		t.Errorf("the first trip has no emergency: %+v", x)
	}
}

// The market for the own trucks has only some loads of a large order, and the next one when one is gone.
// And with a full boat, no answer gets large.
func TestAFullBoatStaysSmall(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	o := w.river().Offers[slices.IndexFunc(w.river().Offers, func(o LineOrderView) bool { return o.From == dresden })]
	w.exec(`UPDATE line_order SET loads = 30, tonnes = 10 WHERE id = $1`, o.ID)
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(1)))
	shown := func() (list []int64) {
		t.Helper()
		offers, err := w.Market(ctx, w.ours)
		w.ok(err)
		for _, f := range offers {
			if f.LineLoad != nil {
				list = append(list, *f.LineLoad)
			}
		}
		return list
	}
	items := ids(w.river().Orders[0], "atCustomer")
	if got := shown(); !slices.Equal(got, items[:3]) {
		t.Errorf("the market has %v of %v", got, items)
	}
	w.ok(w.HireTrucks(ctx, w.ours, items[1:2], o.Hire.First.Price, key(2)))
	if got := shown(); !slices.Equal(got, []int64{items[0], items[2], items[3]}) {
		t.Errorf("after one is gone, the market has %v of %v", got, items)
	}
	w.ok(w.HireTrucks(ctx, w.ours, append(items[:1:1], items[2:]...), 29*o.Hire.First.Price, key(3)))
	w.waitUntil(*w.river().Orders[0].Items[0].ArrivesAt)
	w.bigOrder(dresden, 30, 10, 4)
	var all []int64
	for _, x := range w.river().Orders {
		all = append(all, ids(x, "inStore")...)
	}
	if len(all) != 60 {
		t.Fatalf("%d loads", len(all))
	}
	id := w.buysBoat(dresden)
	order := CarrierOrder{Loads: all}
	w.leavesAs(id, order, 10)
	size := func(v any) int { text, err := json.Marshal(v); w.ok(err); return len(text) }
	v := w.river()
	v.Points = nil
	lines, command := size(v), size(order)
	t.Logf("with 60 loads on board: the command has %d bytes and the line %d without its way, which has %d", command, lines, size(w.river().Points))
	if len(v.Carriers[0].Trip.Loads) != 60 || command > 1_000 || lines > 25_000 {
		t.Errorf("too much")
	}
}

// The largest boat can be filled to its last place: two orders and all their trucks with one click, one
// plan, and one click for the trucks at the goal.
func TestTheLargestBoatCanBeFull(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.luck = luckIs(false, 0.5)
	id := w.buysBoat(dresden)
	w.exec(`UPDATE carrier SET model = 'river_2' WHERE id = $1`, id)
	most := sim.Boat.Models[2].MaxLoads
	var orders []int64
	for _, o := range w.river().Offers {
		if o.From == dresden && len(orders) < 2 {
			n := []int{60, most - 60}[len(orders)]
			w.exec(`UPDATE line_order SET loads = $2, tonnes = 1 WHERE id = $1`, o.ID, n)
			orders = append(orders, o.ID)
		}
	}
	if len(orders) != 2 {
		t.Fatalf("%d orders wait in Dresden", len(orders))
	}
	q, err := w.QuoteTake(ctx, w.ours, orders, true)
	w.ok(err)
	w.ok(w.TakeLineOrders(ctx, w.ours, orders, true, q.Price, key(1)))
	w.waitUntil(*q.ArrivesAt + 1)
	in := func(state string) (all []int64) {
		for _, o := range w.river().Orders {
			if slices.Contains(orders, o.ID) {
				all = append(all, ids(o, state)...)
			}
		}
		return all
	}
	all := in("inStore")
	if len(all) != most {
		t.Fatalf("%d loads are there, want %d", len(all), most)
	}
	more := ids(w.bigOrder(dresden, 1, 1, 5), "inStore")
	if p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: append(more, all...)}); err == nil && p.Why == nil {
		t.Error("it takes one more than it has places")
	}
	full := w.leavesAs(id, CarrierOrder{Loads: all}, 20)
	if x := w.river().Carriers[0].Trip; x == nil || len(x.Loads) != most || full.Why != nil {
		t.Errorf("the trip = %+v", x)
	}
	w.sails()
	var price sim.Money
	for _, o := range w.river().Orders {
		price += sim.Money(len(ids(o, "inFarStore"))) * o.Hire.Last.Price
	}
	there := in("inFarStore")
	w.ok(w.HireTrucks(ctx, w.ours, there, price, key(21)))
	w.passGame(48 * time.Hour)
	w.events()
	if n := w.count(`SELECT count(*) FROM line_order WHERE state = 'done' AND paid = pay`); len(there) != most || n != 2 {
		t.Errorf("%d loads came to the goal, and %d of 2 orders are paid", len(there), n)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}
