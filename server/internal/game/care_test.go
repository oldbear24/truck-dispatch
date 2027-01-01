package game

import (
	"encoding/json"
	"errors"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) care() CareView {
	w.t.Helper()
	v, err := w.Care(w.t.Context(), w.ours, 1)
	must(w.t, err)
	return v
}

func (w *world) looksAfter(way sim.Care, k int) sim.Money {
	w.t.Helper()
	price := sim.Money(0)
	if way == sim.CareAll {
		price = w.care().ToAll
	}
	must(w.t, w.SetCare(w.t.Context(), w.ours, 1, way, price, key(k)))
	return price
}

func (v CareView) part(id string) PartView {
	return v.Parts[slices.IndexFunc(v.Parts, func(p PartView) bool { return p.Part == id })]
}

func (v CareView) shop(id string) ShopView {
	return v.Shops[slices.IndexFunc(v.Shops, func(s ShopView) bool { return s.ID == id })]
}

// wearOut lets the parts of our truck go through some kilometres with a usual load.
func (w *world) wearOut(km int64) {
	w.t.Helper()
	w.exec(`UPDATE truck SET worn_meters = worn_meters + $1, worn_meter_tonnes = worn_meter_tonnes + $1 * 17, meters = meters + $1 WHERE id = 1`, km*1000)
}

// counted is a source of luck that knows how often somebody has asked it.
type counted struct {
	*rand.PCG
	n int
}

func (c *counted) Uint64() uint64 { c.n++; return c.PCG.Uint64() }

// The first rule: whoever does not touch it pays and meets the same as before. The luck of
// worn parts comes from a source of its own.
func TestTheUsualCareChangesNothing(t *testing.T) {
	play := func(t *testing.T, touches bool) (cash sim.Money) {
		w := newWorld(t)
		w.quiet()
		w.worn = nil // whoever needs it crashes
		w.fuelSecret = []byte("the same fuel prices")
		if touches {
			w.looksAfter(sim.CareSelf, 1)
			w.looksAfter(sim.CareAll, 2) // nothing has worn, so that is free
		}
		for _, city := range []string{"hamburg", "berlin", "kiel", "prague"} {
			load := w.offer(*w.truck().CityID, city, 900*sim.Euro, day, 9*day)
			w.chances = true
			w.rng = rand.New(rand.NewPCG(5, 5))
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, key(int(load)+100)))
			w.chances = false
			var facts string
			if w.scan(&facts, `SELECT plan::text FROM trip WHERE state = 'active' AND truck_id = 1`); strings.Contains(facts, `"care"`) {
				t.Errorf("facts = %s", facts)
			}
			for w.truck().Trip != nil {
				w.arrive()
			}
		}
		if n := w.count(`SELECT count(*) FROM trip WHERE worn_meters <> 0`); n != 0 {
			t.Errorf("%d trips count wear", n)
		}
		return w.cash()
	}
	var usual, touched sim.Money
	t.Run("group", func(t *testing.T) {
		t.Run("usual", func(t *testing.T) { usual = play(t, false) })
		t.Run("touched", func(t *testing.T) { touched = play(t, true) })
	})
	if usual != touched || usual == 0 {
		t.Errorf("the usual care brings %d, and %d for somebody who has changed it and back", usual, touched)
	}
}

// Also a truck in a terrible condition takes no more from the luck of all.
func TestAWornTruckTakesNoMoreLuck(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(20_000 * sim.Euro)
	leave := func(k int, city string) int {
		t.Helper()
		luck := &counted{PCG: rand.NewPCG(9, 9)}
		w.rng, w.chances = rand.New(luck), true
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: city}, key(k)))
		n := luck.n
		w.chances = false
		w.exec(`DELETE FROM game_event WHERE kind = 'break_down'`)
		w.arrive()
		return n
	}
	before := leave(300, "hamburg")
	w.looksAfter(sim.CareSelf, 4)
	w.wearOut(60_000)
	if after := leave(301, "prague"); before == 0 || after != before {
		t.Errorf("a worn truck asks the common luck %d times, and a usual one %d times", after, before)
	}
}

func TestLookAfterATruck(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	usual := w.care()
	if ox, err := w.Care(t.Context(), w.ours, w.has(w.ours, "heavy", "prague")); err != nil || len(ox.Parts) != 11 || len(usual.Parts) != 10 || len(usual.Shops[0].Jobs) != 10 {
		t.Errorf("the Ox has %d parts, Božena %d, %v", len(ox.Parts), len(usual.Parts), err)
	}
	if usual.Way != sim.CareAll || usual.Planned != nil || usual.ToAll != 0 || !usual.CanNow || len(usual.Shops) != 1 || usual.Ways.All != 500 || usual.Parts[0].KmLeft != nil || w.truck().Own.Care.Way != sim.CareAll || w.truck().Own.Care.Due == nil {
		t.Errorf("usual = %+v", usual)
	}
	if err := w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: []ItemView{{"oil", original}}, Price: 7_700}, key(9)); !errors.Is(err, ErrAllCare) {
		t.Errorf("a repair without wear: %v", err)
	}
	pays := w.quote(Order{TruckID: 1, To: "hamburg"}).Costs.Upkeep
	w.looksAfter(sim.CareSelf, 1)
	v := w.care()
	for _, p := range v.Parts {
		if p.Percent != sim.KeptAt || p.KmLeft == nil || *p.KmLeft != partOf(sim.ModelByID("bozena"), p.Part).Life/1000*5/7 {
			t.Errorf("after the change: %+v", p)
		}
	}
	q := w.quote(Order{TruckID: 1, To: "hamburg"})
	if pays == 0 || q.Costs.Upkeep != 0 || q.Wear != nil || stageOf(q.Segments, "workshop") != nil {
		t.Errorf("maintenance costs %d, and before %d. Wear = %+v", q.Costs.Upkeep, pays, q.Wear)
	}
	w.visit("hamburg")
	after := w.care()
	empty := sim.StrainOf(sim.Usual, 650_000, 0)
	for _, p := range after.Parts {
		want := partOf(sim.ModelByID("bozena"), p.Part).Condition(sim.Truck, sim.PartState{From: sim.KeptAt, Since: empty})
		if p.Percent != int(want) {
			t.Errorf("after 650 km: %+v, want %.1f", p, want)
		}
	}

	// The oil is soon bad. The player hears of it, and writes a list for the next departure.
	w.wearOut(6_500)
	if n := w.truck().Own.Care.Due; len(n) == 0 || n[0] != "oil" {
		t.Fatalf("needs = %v, %+v", n, w.care().Parts)
	}
	job := w.care().shop(cityShop).Jobs["oil"]
	order := RepairOrder{Shop: cityShop, Items: []ItemView{{"oil", original}, {"battery", cheap}}, Price: job.Original.Price + w.care().shop(cityShop).Jobs["battery"].Cheap.Price}
	if job.Original.Price != 7_700 || job.Minutes != 20 || job.Original.Km != 12_000 || job.Cheap.Km != 7_800 {
		t.Errorf("oil = %+v", job)
	}
	wrong := order
	wrong.Price--
	if err := w.Repair(t.Context(), w.ours, 1, wrong, key(2)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("another price: %v", err)
	}
	if err := w.Repair(t.Context(), w.rival, 1, order, key(3)); !errors.Is(err, ErrNotFound) {
		t.Errorf("a rival: %v", err)
	}
	for _, bad := range [][]ItemView{{{"wings", original}}, {{"oil", "golden"}}, {{"oil", original}, {"oil", cheap}}} {
		if err := w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: bad}, key(4)); !errors.Is(err, errPart) {
			t.Errorf("%v: %v", bad, err)
		}
	}
	cash := w.cash()
	must(t, w.Repair(t.Context(), w.ours, 1, order, key(5)))
	if k := w.truck().Own.Care; w.cash() != cash || k.Planned != 2 || slices.Contains(k.Due, "oil") || w.care().Planned.Minutes != 30 {
		t.Errorf("care = %+v, planned %+v", k, w.care().Planned)
	}
	b := w.quote(Order{TruckID: 1, To: "berlin"})
	if s := b.Segments[0]; s.Kind != "workshop" || s.EndsAt-s.StartsAt != (30*time.Minute/4).Milliseconds() || b.Costs.Upkeep != order.Price || b.Wear == nil || b.Wear.Repairs == nil || b.Wear.Repairs.Price != order.Price || b.Wear.Risk != "usual" {
		t.Errorf("quote = %+v, %+v", b.Segments, b.Wear)
	}
	w.visit("berlin")
	v = w.care()
	if v.Planned != nil || v.part("oil").Percent < 95 || v.part("battery").Quality != cheap || v.part("battery").Percent < 95 || w.cash() != cash-b.Costs.Total() {
		t.Errorf("after the work: %+v, it has cost %d", v.Parts, cash-w.cash())
	}
	book, err := w.ServiceBook(t.Context(), w.ours, 1)
	must(t, err)
	if e := book.Entries; len(e) != 2 || e[0].By != byPlayer || e[0].Price != order.Price || len(e[0].Items) != 2 || *e[0].City != "hamburg" || *e[0].Shop != cityShop || e[1].By != byChange || len(e[1].Items) != 10 || e[1].City != nil || book.Total != order.Price || !book.IsComplete || !book.IsOld || book.Per100Km == nil {
		t.Errorf("book = %+v", book)
	}
	w.wantBooksInOrder()
}

func TestRepairAtOnce(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.looksAfter(sim.CareSelf, 1)
	w.wearOut(9_000)
	normal := func(when string) {
		t.Helper()
		if s := w.care().Shops; len(s) != 1 || s[0].PercentOff != 0 || s[0].Jobs["tyres-1"].Original.Price != 16_450 {
			t.Errorf("%s: %+v", when, s)
		}
	}
	normal("without a workshop")
	w.stands(1, sim.Workshop, 1)
	w.exec(`UPDATE building SET level = 0, site_since = $1, site_until = $1::timestamptz + interval '1 hour', site_paid = 1`, w.clock.now())
	normal("as long as they build it")
	w.exec(`UPDATE building SET level = 1, site_since = NULL, site_until = NULL, site_paid = NULL`)
	w.exec(`UPDATE yard_books SET is_asleep = true`)
	normal("while the yard sleeps")
	w.exec(`UPDATE yard_books SET is_asleep = false`)
	v := w.care()
	own, city := v.shop(ownShop), v.shop(cityShop)
	if own.City != "prague" || own.PercentOff != 25 || own.Jobs["tyres-1"].Original.Price != 12_350 || city.Jobs["tyres-1"].Original.Price != 14_400 || city.PercentOff != 12.5 || city.Jobs["tyres-1"].Minutes != 20 || own.Jobs["tyres-1"].Minutes != 14 {
		t.Errorf("own = %+v, city %+v", own.Jobs["tyres-1"], city.Jobs["tyres-1"])
	}
	o := RepairOrder{Shop: ownShop, Items: []ItemView{{"tyres-1", original}}, Price: own.Jobs["tyres-1"].Original.Price, IsNow: true}
	cash := w.cash()
	for range 2 {
		must(t, w.Repair(t.Context(), w.ours, 1, o, key(2)))
	}
	ready := w.clock.now().Add(14 * time.Minute / 4)
	if k := w.truck().Own; w.cash() != cash-o.Price || k.Busy == nil || *k.Busy != (Busy{"workshop", ready.UnixMilli()}) || w.care().part("tyres-1").Percent != 100 {
		t.Errorf("busy = %+v, it has cost %d", k.Busy, cash-w.cash())
	}
	if l := w.lines("repair"); len(l) != 1 || l[0].Parts["upkeep"] != -int(o.Price) || *l[0].Vehicle != "Božena" {
		t.Errorf("statement = %+v", l)
	}
	if q := w.quote(Order{TruckID: 1, To: "berlin"}); q.DepartsAt != ready.UnixMilli() {
		t.Errorf("it leaves at %d, want %d", q.DepartsAt, ready.UnixMilli())
	}
	if err := w.Repair(t.Context(), w.ours, 1, o, key(3)); !errors.Is(err, ErrPartGone) {
		t.Errorf("a new part again: %v", err)
	}
	w.visit("berlin")
	o.Items[0].Part = "tyres-2"
	if err := w.Repair(t.Context(), w.ours, 1, o, key(4)); !errors.Is(err, ErrNoBuilding) {
		t.Errorf("in the own workshop from Berlin: %v", err)
	}
	w.earn(-w.cash())
	o.Shop, o.Price = cityShop, city.Jobs["tyres-2"].Original.Price
	if err := w.Repair(t.Context(), w.ours, 1, o, key(5)); !errors.Is(err, ErrTooExpensive) {
		t.Errorf("without money: %v", err)
	}
	w.wantBooksInOrder()
}

func TestARuleReplacesParts(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(1, sim.Workshop, 1)
	if f, err := w.FleetCare(t.Context(), w.ours); err != nil || f.Rule != (RuleView{35, "any", 100_000}) || len(f.Vehicles) != 1 || f.Vehicles[0].Way != sim.CareAll || f.ToAll != 0 {
		t.Errorf("care = %+v, %v", f, err)
	}
	for _, bad := range []RuleView{{20, "any", 1}, {51, "any", 1}, {40, "moon", 1}, {40, "any", -1}} {
		if err := w.SetCareRule(t.Context(), w.ours, bad); !errors.As(err, new(Invalid)) {
			t.Errorf("%+v: %v", bad, err)
		}
	}
	w.looksAfter(sim.CareRules, 1)
	w.wearOut(8_500) // the oil is at 30.4
	oil := w.care().shop(ownShop).Jobs["oil"].Original.Price
	quote := func() Quote { t.Helper(); return w.quote(Order{TruckID: 1, To: "berlin"}) }
	if q := quote(); q.Wear == nil || q.Wear.Repairs == nil || !slices.Equal(q.Wear.Repairs.Items, []ItemView{{"oil", original}}) || q.Wear.Repairs.Shop != ownShop || q.Costs.Upkeep != oil || oil != 5_800 {
		t.Errorf("wear = %+v, the oil costs %d", q.Wear, oil)
	}
	must(t, w.SetCareRule(t.Context(), w.ours, RuleView{35, "any", oil - 1}))
	if q := quote(); q.Costs.Upkeep != 0 {
		t.Errorf("more than the limit: %+v", q.Wear)
	}
	must(t, w.SetCareRule(t.Context(), w.ours, RuleView{25 + 5, "any", 100_000}))
	if q := quote(); q.Costs.Upkeep != 0 {
		t.Errorf("above the condition of the rule: %+v", q.Wear)
	}
	must(t, w.SetCareRule(t.Context(), w.ours, RuleView{35, ownShop, 100_000}))

	// Not if only the work makes a load late.
	must(t, w.SetService(t.Context(), w.ours, 1, false)) // that would be left out first
	load := w.offer("prague", "hamburg", 900*sim.Euro, day, 9*day)
	usual := w.quote(Order{TruckID: 1, FreightID: load})
	w.exec(`UPDATE freight SET due_at = $2 WHERE id = $1`, load, time.UnixMilli(usual.ArrivesAt).Add(-time.Minute))
	if q := w.quote(Order{TruckID: 1, FreightID: load}); q.Wear == nil || !q.Wear.IsLeftOut || q.Wear.Repairs != nil || q.Costs.Upkeep != 0 || q.Penalty != 0 {
		t.Errorf("a load that would be late: %+v, %+v", q.Wear, q.Costs)
	}
	w.visit("berlin")
	if v := w.care(); v.part("oil").Percent < 90 {
		t.Errorf("after the departure: %+v", v.part("oil"))
	}

	// Away from home, this rule does nothing, and then the player hears of it.
	if n := w.truck().Own.Care.Due; len(n) != 0 {
		t.Errorf("needs = %v", n)
	}
	w.wearOut(12_000)
	if q := w.quote(Order{TruckID: 1, To: "prague"}); q.Costs.Upkeep != 0 || len(q.Wear.Because) == 0 || q.Wear.Because[0] != "oil" {
		t.Errorf("away from home: %+v", q.Wear)
	}
	if n := w.truck().Own.Care.Due; len(n) == 0 || n[0] != "oil" {
		t.Errorf("needs = %v", n)
	}
	f, err := w.FleetCare(t.Context(), w.ours)
	if must(t, err); len(f.Vehicles[0].Due) == 0 || f.Vehicles[0].Due[0].Part != "oil" || f.Vehicles[0].Why == nil || *f.Vehicles[0].Why != "place" || f.ToAll == 0 {
		t.Errorf("care = %+v", f)
	}
	must(t, w.SetCareRule(t.Context(), w.ours, RuleView{35, "any", 100_000}))
	if n := w.truck().Own.Care.Due; len(n) != 0 {
		t.Errorf("the rule can do it now, but the player reads %v", n)
	}
	if b, err := w.ServiceBook(t.Context(), w.ours, 1); err != nil || b.Entries[0].By != byRule || *b.Entries[0].Shop != ownShop {
		t.Errorf("book = %+v, %v", b, err)
	}
}

// Nobody can drive new parts down and go back to the usual way for nothing.
func TestBackToTheUsualCare(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(20_000 * sim.Euro)
	w.looksAfter(sim.CareSelf, 1)
	if price := w.care().ToAll; price != 0 {
		t.Errorf("at once, it costs %d", price)
	}
	w.wearOut(10_000)
	price := w.care().ToAll
	usual := sim.Money(10_000 * 5) // it saves nothing
	if price < usual*99/100 || price > usual*103/100 {
		t.Errorf("after 10,000 km, it costs %d, and the usual way %d", price, usual)
	}
	if err := w.SetCare(t.Context(), w.ours, 1, sim.CareAll, price-1, key(2)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("another price: %v", err)
	}
	cash := w.cash()
	w.looksAfter(sim.CareAll, 3)
	if v := w.care(); w.cash() != cash-price || v.Way != sim.CareAll || v.ToAll != 0 || w.count(`SELECT count(*) FROM part_work WHERE done_by = 'change' AND price > 0`) != 10 {
		t.Errorf("care = %+v, it has cost %d of %d", v.Way, cash-w.cash(), price)
	}
	// After the next departure, it begins with the same again.
	w.visit("hamburg")
	cash = w.cash() + price
	w.looksAfter(sim.CareRules, 4)
	if v := w.care(); v.part("engine").Percent != sim.KeptAt || v.part("oil").Percent != sim.KeptAt || w.cash() != cash-price {
		t.Errorf("parts = %+v", v.Parts)
	}
	w.wantBooksInOrder()

	// All vehicles together, with one price.
	other := w.has(w.ours, "regional", "berlin")
	must(t, w.SetAllCare(t.Context(), w.ours, sim.CareSelf, 0, key(5)))
	w.wearOut(5_000)
	f, err := w.FleetCare(t.Context(), w.ours)
	must(t, err)
	if len(f.Vehicles) != 2 || f.Vehicles[1].ID != other || f.Vehicles[1].Way != sim.CareSelf || f.ToAll == 0 {
		t.Errorf("care = %+v", f)
	}
	must(t, w.SetAllCare(t.Context(), w.ours, sim.CareAll, f.ToAll, key(6)))
	if n := w.count(`SELECT count(*) FROM truck WHERE company_id = 1 AND care = 'all'`); n != 2 {
		t.Errorf("%d vehicles", n)
	}
}

func TestNeglect(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.chances = true
	w.earn(100_000 * sim.Euro)
	w.worn = rand.New(rand.NewPCG(1, 1))
	load := w.offer("prague", "hamburg", 900*sim.Euro, day, 9*day)
	usual := w.quote(Order{TruckID: 1, FreightID: load})
	w.looksAfter(sim.CareSelf, 1)
	complete := func() bool {
		t.Helper()
		b, err := w.ServiceBook(t.Context(), w.ours, 1)
		must(t, err)
		return b.IsComplete
	}
	if !complete() {
		t.Error("the book has just begun, and is not complete")
	}
	w.wearOut(40_000)
	if complete() {
		t.Error("nobody has replaced anything, and the book is complete")
	}
	q := w.quote(Order{TruckID: 1, FreightID: load})
	if q.Wear == nil || q.Wear.Risk != "high" || q.Wear.MoreFuel < 3 || q.Wear.MoreFuel > 11 || len(q.Wear.Because) < 5 || q.Costs.Fuel <= usual.Costs.Fuel || q.Costs.Upkeep != 0 || q.ArrivesAt != usual.ArrivesAt {
		t.Errorf("wear = %+v, fuel %d and usually %d", q.Wear, q.Costs.Fuel, usual.Costs.Fuel)
	}
	if s := w.asRival().Shape; s.Tyres > 10 || s.Body%10 != 0 {
		t.Errorf("a rival sees %+v", s)
	}
	data, err := json.Marshal(w.asRival())
	if must(t, err); strings.Contains(string(data), "kmLeft") || strings.Contains(string(data), `"due"`) {
		t.Errorf("a rival sees too much: %s", data)
	}
	// Breakdowns come more often, and only from the luck of worn parts.
	w.rng = rand.New(rand.NewPCG(3, 3))
	// The cities have no order, so the same luck goes to other things each time. In 60 trips it was 13 to 23, and in 120 it is far enough from usual.
	broken := 0
	for i := range 120 {
		city := []string{"hamburg", "prague"}[i%2]
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: city}, key(200+i)))
		broken += w.count(`SELECT count(*) FROM game_event WHERE kind = 'break_down' AND done_at IS NULL`)
		for w.truck().Trip != nil {
			w.arrive()
		}
	}
	if broken < 21 || broken > 100 {
		t.Errorf("%d of 120 trips break down, usually about 14", broken)
	}
}

func TestConditionAndTheDealer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(200_000 * sim.Euro)
	bought, leased := w.acquire("buy", "regional", 1), w.acquire("lease", "regional", 2)
	usual := *w.view(bought).Own.Value
	for i, id := range []int64{bought, leased} {
		must(t, w.SetCare(t.Context(), w.ours, id, sim.CareSelf, 0, key(10+i)))
	}
	if v := *w.view(bought).Own.Value; v != usual {
		t.Errorf("after a click, it is worth %d, and before %d", v, usual)
	}
	w.exec(`UPDATE truck SET worn_meters = 30000000, worn_meter_tonnes = 390000000 WHERE id IN ($1, $2)`, bought, leased)
	v, err := w.Care(t.Context(), w.ours, bought)
	must(t, err)
	if v.Value == nil || v.Value.Kept != usual || v.Value.Now != usual-v.ToAll || v.ToAll < 500*sim.Euro {
		t.Errorf("value = %+v, back costs %d", v.Value, v.ToAll)
	}
	cash := w.cash()
	must(t, w.Sell(t.Context(), w.ours, bought, key(20)))
	if w.cash() != cash+v.Value.Now {
		t.Errorf("it brought %d, want %d", w.cash()-cash, v.Value.Now)
	}
	back, err := w.Care(t.Context(), w.ours, leased)
	must(t, err)
	deposit := w.view(leased).Own.Lease.Deposit
	cash = w.cash()
	must(t, w.Return(t.Context(), w.ours, leased, key(21)))
	if w.cash() != cash+deposit-back.ToAll {
		t.Errorf("the deposit brought %d, want %d less %d", w.cash()-cash, deposit, back.ToAll)
	}
	w.wantBooksInOrder()
	if sim.ValueWith(100_000, 5_000_000, false) != 20_000 || sim.ValueWith(0, 5, false) != 0 {
		t.Error("a wreck is worth something")
	}
}

// An admin who ends a trip gives nobody new parts for nothing.
func TestNoFreePartsFromAnAdmin(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.looksAfter(sim.CareSelf, 1)
	w.wearOut(8_500)
	before := w.care()
	must(t, w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: []ItemView{{"oil", original}}, Price: 7_700}, key(2)))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, keyA))
	w.steps(3 * time.Hour)
	must(t, w.MoveTruck(t.Context(), 1, "kiel", "", func(pgx.Tx, TruckMove, string) error { return nil }))
	if now := w.care(); now.part("oil") != before.part("oil") && *now.part("oil").KmLeft != *before.part("oil").KmLeft {
		t.Errorf("the oil is %+v, and before %+v", now.part("oil"), before.part("oil"))
	}
}

// A workshop begins as soon as a truck arrives in its city. So whoever leaves it there for a
// while does not wait for the work, and a truck that goes on at once does.
func TestTheWorkshopBeginsWithTheArrival(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(20_000 * sim.Euro)
	w.looksAfter(sim.CareSelf, 1)
	w.visit("hamburg")
	w.wearOut(12_000)
	jobs := w.care().shop(cityShop).Jobs
	list := RepairOrder{Shop: cityShop, Items: []ItemView{{"gearbox", original}, {"oil", original}}, Price: jobs["gearbox"].Original.Price + jobs["oil"].Original.Price}
	w.clock.advance(5 * time.Minute) // 20 of the game
	must(t, w.Repair(t.Context(), w.ours, 1, list, key(2)))
	waits := func(q Quote) (minutes int) {
		for _, s := range q.Segments {
			if s.Kind == string(sim.Shop) {
				minutes += int(4 * (s.EndsAt - s.StartsAt) / 60_000)
			}
		}
		if q.Wear.Repairs == nil || q.Wear.Repairs.Minutes != minutes || q.Costs.Upkeep != list.Price {
			t.Errorf("quote = %+v, upkeep %d", q.Wear, q.Costs.Upkeep)
		}
		return minutes
	}
	if n := waits(w.quote(Order{TruckID: 1, To: "berlin"})); n != 120 {
		t.Errorf("after 20 minutes, it waits %d minutes for work that takes 140", n)
	}
	if n := w.care().Planned.Minutes; n != 140 {
		t.Errorf("the list says %d minutes", n)
	}
	w.clock.advance(30 * time.Minute)
	if n := waits(w.quote(Order{TruckID: 1, To: "berlin"})); n != 0 {
		t.Errorf("after 140 minutes, it still waits %d", n)
	}
	// Two things at once use that time only once.
	at := func(part string, k int) *Busy {
		t.Helper()
		must(t, w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: []ItemView{{part, original}}, Price: jobs[part].Original.Price, IsNow: true}, key(k)))
		return w.truck().Own.Busy
	}
	if b := at("suspension", 3); b != nil { // 60 of 140
		t.Errorf("busy = %+v", b)
	}
	if b := at("body", 4); b != nil { // 60 more
		t.Errorf("busy = %+v", b)
	}
	if b := at("brakes", 5); b == nil || b.Until != w.clock.now().Add(5*time.Minute).UnixMilli() { // 40, but only 20 are left
		t.Errorf("busy = %+v", b)
	}
	if n := waits(w.quote(Order{TruckID: 1, To: "berlin"})); n != 140 {
		t.Errorf("the list waits %d minutes after all that", n)
	}
	must(t, w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: []ItemView{}}, key(6)))
	w.visit("berlin")

	// With a next load, the work comes after the arrival, and all of it counts.
	jobs = w.care().shop(cityShop).Jobs
	list = RepairOrder{Shop: cityShop, Items: []ItemView{{"cooling", original}}, Price: jobs["cooling"].Original.Price}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "kiel"}, key(7)))
	next := w.offer("kiel", "berlin", 1_500*sim.Euro, day, 9*day)
	w.clock.advance(time.Minute)
	if w.truck().Own.Care.Planned != 0 {
		t.Fatal("there is a list already")
	}
	q := w.quote(Order{TruckID: 1, FreightID: next, Next: true})
	if q.Wear.Repairs != nil {
		t.Errorf("repairs = %+v", q.Wear.Repairs)
	}
	must(t, w.Repair(t.Context(), w.ours, 1, list, key(8)))
	if n := waits(w.quote(Order{TruckID: 1, FreightID: next, Next: true})); n != 40 {
		t.Errorf("the next load waits %d minutes", n)
	}
	w.wantBooksInOrder()
}
