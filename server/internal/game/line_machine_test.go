package game

import (
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) careOf(id int64) CarrierCare {
	w.t.Helper()
	v, err := w.CareOfCarrier(w.t.Context(), w.ours, id)
	w.ok(err)
	return v
}

func (c CarrierCare) part(id string) CarrierPartView {
	return c.Parts[slices.IndexFunc(c.Parts, func(p CarrierPartView) bool { return p.Part == id })]
}

// What is in the tank belongs to the plane. A flight buys only what is missing, and takes as much out of
// it as it really burns.
func TestTankOfAPlane(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	id, o := w.readyPlane()
	w.luck = luckIs(false, 0.5)
	tank := func() int { t.Helper(); return w.air().Carriers[0].Tank.Amount }
	if tank() != 590 || w.air().Carriers[0].Tank.Size != 1_600 || len(w.air().Energy.Prices) != 3 || w.air().Energy.Hours != nil || w.rail(w.ours).Energy.Hours == nil {
		t.Fatalf("a new plane has %d kg, and the energy is %+v", tank(), w.air().Energy)
	}
	order := CarrierOrder{Loads: ids(o, "toStop"), Fuel: new(900)}
	cash := w.cash()
	p, err := w.QuoteCarrier(ctx, w.ours, id, order)
	w.ok(err)
	e := p.Energy
	per100 := w.air().Energy.Prices[0].Per100
	if e.Amount != 900 || e.Buys != 310 || e.Per100 != per100 || per100 < 35*sim.Euro || per100 > 49*sim.Euro || e.Price != sim.Plane.Machine.Energy.Costs(310, per100) || p.Cost != sim.Plane.PerTrip+e.Price || e.Left != 900-p.Fuel.WayKg {
		t.Fatalf("the energy = %+v, cost %d", e, p.Cost)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(1))
	w.ok(err)
	if tank() != 900 || w.cash() != cash-p.Cost {
		t.Errorf("with the plan, it has %d kg for %d", tank(), cash-w.cash())
	}
	w.ok(w.CancelCarrierTrip(ctx, w.ours, id, key(2)))
	if tank() != 590 || w.cash() != cash {
		t.Errorf("without the plan, it has %d kg, and %d is missing", tank(), cash-w.cash())
	}
	// It circles for an hour over its goal.
	order.Fuel = new(1_200)
	w.takesOff(id, order, 3)
	w.exec(`UPDATE weather SET kind = 'fog' WHERE region = $1`, regionOf("vienna"))
	w.untilLanding()
	circled := w.count(`SELECT round(extract(epoch FROM clears_at - near_at) * 4 / 60)::int FROM carrier_trip WHERE state = 'done'`)
	if got, want := tank(), 1_200-p.Fuel.WayKg-5*circled; circled < 30 || max(got-want, want-got) > 12 {
		t.Errorf("after %d minutes of circling, it has %d kg, want %d", circled, got, want)
	}
	left := tank()
	w.exec(`UPDATE weather SET kind = 'clear'`)
	if p, err = w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || p.Energy.Buys != 660-left || p.Energy.Per100 != w.air().Energy.Prices[1].Per100 {
		t.Errorf("the way back buys %+v, %v", p.Energy, err)
	}
	w.wantBooksInOrder()
}

// The rule replaces what is worn after an arrival, as far as the player allows it and the money is there.
// Until that is done, the train cannot leave.
func TestARuleLooksAfterATrain(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.again(LinesOn)
	w.luck = luckIs(false, 0.5)
	id, _, departs := w.plannedTrain()
	worn := func(km int64) {
		w.exec(`UPDATE carrier SET meters = $2::bigint, worn_meters = $2::bigint, worn_meter_tonnes = $2::bigint * 450 WHERE id = $1`, id, km*1000)
	}
	worn(23_500) // brakes lie below 35%, the collector is at the end, and a check is late
	before := w.careOf(id)
	if c := before.part("collector"); before.Way != "rules" || before.Below != 35 || before.part("brakes").Percent != 34 || c.Percent != 0 || c.KmLeft != 0 || c.Quality != "original" || before.Check.KmLeft != -3_500 || before.Effects.Energy != 6 || before.Chance < 15 || before.CanNow || before.Why == nil || len(before.Book) != 0 {
		t.Fatalf("care = %+v", before)
	}
	if due := w.rail(w.ours).Carriers[0].Due; !slices.Equal(due, []string{"collector", "check"}) {
		t.Errorf("due = %v", due)
	}
	cash := w.cash()
	w.waitUntil(departs)
	arrives := w.rail(w.ours).Carriers[0].Trip.ArrivesAt
	w.waitUntil(arrives)
	after := w.careOf(id)
	if w.rail(w.ours).Carriers[0].Tank != nil {
		t.Error("the train has a tank")
	}
	m := sim.Train.Machine
	brakes, _ := m.Part("brakes")
	collector, _ := m.Part("collector")
	price := m.Price(brakes, false) + m.Price(collector, false) + m.CheckPrice
	c := w.rail(w.ours).Carriers[0]
	if after.part("brakes").Percent != 100 || after.part("collector").Percent != 100 || after.Check.KmLeft != 20_000 || w.cash() != cash-price || len(after.Book) != 3 || after.Book[0].By != "rule" || *after.Book[0].Stop != "hamburg-billwerder" || len(c.Due) != 0 ||
		c.BusyUntil == nil || *c.BusyUntil != arrives+w.Game.clock.Real(7*time.Hour).Milliseconds() {
		t.Errorf("after the rule = %+v for %d, want %d, busy until %v", after, cash-w.cash(), price, c.BusyUntil)
	}
	if f, err := w.Finance(ctx, w.ours); err != nil || f.Transactions[0].Kind != "repair" || *f.Transactions[0].Line != "rail" || f.Transactions[0].Parts["upkeep"] != int(-price) {
		t.Errorf("the bank says %+v, %v", f.Transactions[0], err)
	}
	if p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(nil, w.rail(w.ours).Departures[0])); err != nil || p.Why == nil || !strings.Contains(*p.Why, "repaired until then") {
		t.Errorf("it leaves during the work: %v, %v", p.Why, err)
	}

	// Not more than the player allows, and not more than there is.
	worn(200_000) // all parts are at the end
	w.ok(w.SetCarrierCare(ctx, w.ours, id, "rules", 35, 3_000*sim.Euro, key(1)))
	var sum sim.Money
	for _, x := range w.careOf(id).Book[:len(w.careOf(id).Book)-3] {
		sum += x.Price
	}
	if sum == 0 || sum > 3_000*sim.Euro {
		t.Errorf("a rule with a limit of 3,000 has spent %d", sum)
	}
	if due := w.rail(w.ours).Carriers[0].Due; len(due) == 0 || slices.Contains(due, "check") {
		t.Errorf("what the rule could not do = %v", due)
	}
	w.exec(`UPDATE ledger_entry SET amount = amount - $1 * sign(amount) WHERE transaction_id = (SELECT min(m.id) FROM money_transaction m WHERE m.company_id = $2 AND m.kind = 'correction')`, int64(w.cash())-5_00, w.ours)
	n := len(w.careOf(id).Book)
	w.ok(w.SetCarrierCare(ctx, w.ours, id, "rules", 35, 9_000*sim.Euro, key(2)))
	if w.cash() != 5_00 || len(w.careOf(id).Book) != n {
		t.Errorf("without money, the rule has worked and left %d", w.cash())
	}
	w.wantBooksInOrder()
}

// A player who looks after it himself chooses every part.
func TestWorkOnACarrier(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(1))
	w.ok(err)
	w.ok(w.SetCarrierCare(ctx, w.ours, id, "self", 35, 0, key(2)))
	w.exec(`UPDATE carrier SET meters = 4500000, worn_meters = 4500000, worn_meter_tonnes = 9000000`)
	c := w.careOf(id)
	tyres := c.part("tyres")
	if tyres.Percent != 37 || tyres.Does != "weight" || tyres.Cheap >= tyres.Original || tyres.CheapKm != 3_250 || !c.CanNow || c.Effects.LessTonnes != 0 || w.air().Carriers[0].Dirt != 56 || !slices.Equal(w.air().Carriers[0].Due, []string{"tyres", "check"}) {
		t.Fatalf("care = %+v, %+v", c, w.air().Carriers[0])
	}
	price := tyres.Cheap + c.Check.Price + c.Wash.Price
	cash := w.cash()
	q, err := w.QuoteCarrierWork(ctx, w.ours, id, []PartWish{{"tyres", "cheap"}}, true, true)
	if err != nil || q.Price != price || q.EndsAt != w.clock.now().UnixMilli()+w.Game.clock.Real(4*time.Hour).Milliseconds() || len(q.Lines) != 3 || *q.Lines[0].Kind != "cheap" || q.Lines[1].Part != "check" || q.Lines[1].Kind != nil || w.cash() != cash {
		t.Errorf("quote for the work = %+v, %v", q, err)
	}
	for range 2 {
		w.ok(w.WorkOnCarrier(ctx, w.ours, id, []PartWish{{"tyres", "cheap"}}, true, true, price, key(3)))
	}
	after := w.careOf(id)
	if x := after.part("tyres"); x.Percent != 100 || x.Quality != "cheap" || after.Check.KmLeft != 4_000 || w.air().Carriers[0].Dirt != 0 || w.cash() != cash-price || len(after.Book) != 3 {
		t.Errorf("after the work = %+v for %d", after, cash-w.cash())
	}
	if busy := w.air().Carriers[0].BusyUntil; busy == nil || *busy != w.clock.now().UnixMilli()+w.Game.clock.Real(4*time.Hour).Milliseconds() {
		t.Errorf("busy until %v", busy)
	}
	for _, tc := range []struct {
		name  string
		items []PartWish
		check bool
		price sim.Money
		want  string
	}{
		{"nothing", nil, false, 0, "choose what to do"}, {"a part of a boat", []PartWish{{"screw", "original"}}, false, 0, "from the list"},
		{"twice the same", []PartWish{{"tyres", "original"}, {"tyres", "cheap"}}, false, 0, "only once"}, {"another price", nil, true, 5, ErrOtherPrice.Error()},
	} {
		if q, err := w.QuoteCarrierWork(ctx, w.ours, id, tc.items, tc.check, false); strings.Contains(tc.want, "list") && err == nil || tc.items == nil && (err != nil || q.Lines == nil) {
			t.Errorf("%s: a quote %+v, %v", tc.name, q, err)
		}
		if err := w.WorkOnCarrier(ctx, w.ours, id, tc.items, tc.check, false, tc.price, key(50)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	if err := w.WorkOnCarrier(ctx, w.rival, id, nil, true, false, c.Check.Price, key(51)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival works on our plane: %v", err)
	}
	if _, err := w.QuoteCarrierWork(ctx, w.rival, id, nil, true, false); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival asks for work on our plane: %v", err)
	}
	if _, err := w.CareOfCarrier(ctx, w.rival, id); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival looks at our plane: %v", err)
	}
	w.takesOff(id, CarrierOrder{}, 4)
	if err := w.WorkOnCarrier(ctx, w.ours, id, nil, true, false, c.Check.Price, key(52)); err == nil || !strings.Contains(err.Error(), "on its way") {
		t.Errorf("work in the air: %v", err)
	}
	if q, err := w.QuoteCarrierWork(ctx, w.ours, id, nil, true, false); err != nil || q.Price != c.Check.Price {
		t.Errorf("a quote in the air: %+v, %v", q, err)
	}
	// Nobody does anything by himself there.
	w.exec(`UPDATE carrier SET worn_meters = 100000000`)
	w.untilLanding()
	if got := w.careOf(id); len(got.Book) != 3 || got.part("left").Percent != 0 || len(w.air().Carriers[0].Due) != 7 {
		t.Errorf("after the flight = %+v", got)
	}
}

// Worn parts cost energy, time and weight, and one of them stops the boat. The safe choice mends it a
// little. Everything about that is in the quote, and only the moment is a secret.
func TestWornPartsOfABoat(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	id := w.buysBoat(dresden)
	o := w.bigOrder(dresden, 30, 20, 1)
	loads := ids(o, "inStore")
	good, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads})
	w.ok(err)
	w.ok(w.SetCarrierCare(ctx, w.ours, id, "self", 35, 0, key(3)))
	w.exec(`UPDATE carrier SET meters = 90000000, worn_meters = 90000000, worn_meter_tonnes = 90000000::bigint * 700`)
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads})
	w.ok(err)
	if f := p.Effects; f.Energy != 15 || f.Slower != 10 || f.LessTonnes != 270 || f.Stop != 100 || p.Energy.Needs < good.Energy.Needs*5/4 || p.Why != nil {
		t.Errorf("effects = %+v, needs %d and not %d, %v", f, p.Energy.Needs, good.Energy.Needs, p.Why)
	}
	if sail, unload := (p.ArrivesAt-p.DepartsAt)-(good.ArrivesAt-good.DepartsAt), w.Game.clock.Real(4*time.Hour).Milliseconds(); sail < unload+w.Game.clock.Real(2*time.Hour).Milliseconds() {
		t.Errorf("it is only %d ms slower", sail)
	}
	trouble := p.Risks[2]
	if trouble.Chance != 50 || trouble.CostsAtMost != 3_000*sim.Euro || good.Risks[2].Chance != 5 {
		t.Errorf("risk = %+v, and with good parts %+v", trouble, good.Risks[2])
	}
	w.luck = luckIs(true, 0.5)
	w.leavesAs(id, CarrierOrder{Loads: loads}, 11)
	part := w.text(`SELECT part FROM carrier_trip WHERE state = 'underway'`)
	if x := asJSON(w.river()); strings.Contains(x, `"emergency":{`) {
		t.Error("everybody knows the trouble before it comes")
	}
	x, _ := w.sails()
	e := x.Emergency
	if e == nil || e.Part != part || part == "" || e.Choices[0].Price != 900*sim.Euro || *e.Chosen != "repair" {
		t.Fatalf("emergency = %+v, want %q", e, part)
	}
	c := w.careOf(id)
	if got := c.part(part); got.Percent != sim.PatchedTo || c.Book[0].By != "emergency" || c.Book[0].What != part || *c.Book[0].Was != 0 {
		t.Errorf("after a repair at anchor, %s = %+v, book %+v", part, got, c.Book)
	}
	if n := w.count(`SELECT tank FROM carrier`); n != p.Energy.Left {
		t.Errorf("%d litres are left, want %d", n, p.Energy.Left)
	}
	w.wantBooksInOrder()
}

func (w *world) text(sql string, args ...any) (s string) {
	w.t.Helper()
	w.ok(w.db.QueryRow(w.t.Context(), sql, args...).Scan(&s))
	return s
}

// A carrier from before this layer has parts as worn as its way, and fuel for a trip. Its trip goes on.
func TestMachinesFromBefore(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	id, o := w.readyPlane()
	w.takesOff(id, CarrierOrder{Loads: ids(o, "toStop")}, 1)
	before := func() {
		w.exec(`UPDATE carrier SET meters = NULL, worn_meters = 0, worn_meter_tonnes = 0, tank = NULL`)
		w.exec(`UPDATE carrier_trip SET needs = NULL, bought = 0, energy_cost = 0, part = NULL`)
		w.again(LinesOn)
		w.luck = luckIs(false, 0.5)
	}
	before()
	if x := w.air().Carriers[0]; x.Tank.Amount != 590 || x.Parts["left"] != 100 || x.Trip == nil {
		t.Errorf("in the air = %+v", x)
	}
	if c := w.untilLanding(); *c.Stop != "vienna-airport" || c.Tank.Amount < 290 || c.Tank.Amount > 310 || c.Parts["tyres"] < 96 || c.Parts["tyres"] > 97 { // that depends on the weight of the order
		t.Errorf("after the landing = %+v, tank %+v", c, c.Tank)
	}
	parts := asJSON(w.air().Carriers[0].Parts)
	before()
	if x := w.air().Carriers[0]; x.Tank.Amount != 590 || asJSON(x.Parts) != parts {
		t.Errorf("after an update = %+v with %+v, want %s", x, x.Tank, parts)
	}
	w.again(LinesOn) // and nothing twice
	if x := w.air().Carriers[0]; asJSON(x.Parts) != parts {
		t.Errorf("after another start = %+v", x)
	}
	if p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || p.Why != nil {
		t.Errorf("it cannot go on: %v, %v", p.Why, err)
	}
}

// The rule and a purchase of the player at the same moment never count on the same money.
func TestARuleAndAPurchaseAtTheSameTime(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.again(LinesOn)
	w.luck = luckIs(false, 0.5)
	id, _, departs := w.plannedTrain()
	w.exec(`UPDATE carrier SET meters = 200000000, worn_meters = 200000000, worn_meter_tonnes = 200000000::bigint * 450 WHERE id = $1`, id)
	w.waitUntil(departs)
	w.gift(w.ours, 10_000*sim.Euro-w.cash())
	look := w.rail(w.ours).Carriers[0].Look
	look.Main = "#010203"
	look.Extras = []string{"lamps-long", "horn-deep"}
	w.clock.advance(time.UnixMilli(w.rail(w.ours).Carriers[0].Trip.ArrivesAt).Sub(w.clock.now()))
	done := make(chan error)
	go func() { _, err := w.ProcessDue(ctx); done <- err }()
	paint := w.SetCarrierLook(ctx, w.ours, id, nil, look, 2_650*sim.Euro, key(1))
	w.ok(<-done)
	w.events()
	if paint != nil && !errors.Is(paint, ErrTooExpensive) {
		t.Error(paint)
	}
	if w.cash() < 0 || len(w.careOf(id).Book) == 0 {
		t.Errorf("%d are left, and the rule has done %d things", w.cash(), len(w.careOf(id).Book))
	}
	w.wantBooksInOrder()
}

// What the plan of a flight says about the wear, what it really wears, and what the page for care says all fit together,
// on a short line and on long ones. What a plane has worn before stays.
func TestPlanAndCareSayTheSameAboutWear(t *testing.T) {
	w := newLinesThatShare(t)
	w.calm()
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`)
	w.events()
	ctx := t.Context()
	for i, x := range [][2]string{{"air", "prague-airport"}, {"air-2", "berlin-airport"}, {"air-3", "bratislava-airport"}} {
		id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "air_1", How: "buy", Stop: x[1], Line: x[0]}, w.offerOf("air_1").Price, key(10+i))
		w.ok(err)
		const before = 1_000_000
		w.exec(`UPDATE carrier SET meters = $2::bigint, worn_meters = $2::bigint, worn_meter_tonnes = $2::bigint * 2 WHERE id = $1`, id, int64(before))
		hull := func() CarrierPartView {
			t.Helper()
			c, err := w.CareOfCarrier(ctx, w.ours, id)
			w.ok(err)
			return c.part("hull")
		}
		l, k, was := w.theLine(x[0]), w.kindOf(x[0]), hull()
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
		w.ok(err)
		_, err = w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{}, p.Cost, key(20+i))
		w.ok(err)
		w.waitUntil(p.ArrivesAt + time.Hour.Milliseconds())
		worn := w.count(fmt.Sprintf(`SELECT worn_meters FROM carrier WHERE id = %d`, id)) - before
		flown := int64(w.count(fmt.Sprintf(`SELECT meters FROM carrier WHERE id = %d`, id)) - before)
		if flown > l.way.Meters || flown < l.way.Meters*99/100 { // the last metres belong to the runway
			t.Fatalf("%s: it has flown %d m of %d", x[0], flown, l.way.Meters)
		}
		strain := float64(worn) / p.Crew.factors.Wear
		if want := k.Machine.Wears(flown); math.Abs(strain-want) > 2 || x[0] == "air" && want != float64(flown) || x[0] != "air" && want > 0.85*float64(flown) {
			t.Errorf("%s: it has worn %.0f m, want %.0f", x[0], strain, want)
		}
		said := float64(p.result(k, 0, []float64{1}).Wear)
		if paid := float64(k.Machine.PerKm) * strain / 1000; said < 0.99*paid || said > 1.01*paid {
			t.Errorf("%s: the plan says %.0f cents, and it is %.0f", x[0], said, paid)
		}
		now := hull() // it was empty, so that is less than with the usual loads
		if less := float64(was.KmLeft-now.KmLeft) / p.Crew.factors.Wear; less > float64(l.way.Meters)/1000+2 || less < 0.7*float64(l.way.Meters)/1000 {
			t.Errorf("%s: after %d m, the hull holds %d km less, %d before", x[0], l.way.Meters, was.KmLeft-now.KmLeft, was.KmLeft)
		}
		if x[0] == "air" && (now.Km != 30_000 || was.Km != 30_000) || x[0] != "air" && now.Km <= 30_000 {
			t.Errorf("%s: a new hull lasts %d km", x[0], now.Km)
		}
	}
}
