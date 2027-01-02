package game

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Several orders with one click, and all of their trucks leave at the same moment. They cost as much and
// take as long as with a click for each.
func TestTakeSeveralOrders(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	var from []LineOrderView
	for _, o := range w.air().Offers {
		if o.From == "prague-airport" && len(from) < 3 {
			from = append(from, o)
		}
	}
	list := []int64{from[2].ID, from[0].ID, from[1].ID}
	q, err := w.QuoteTake(ctx, w.ours, list, true)
	w.ok(err)
	price, last := sim.Money(0), int64(0)
	for _, o := range from {
		price, last = price+o.Hire.First.Price*sim.Money(o.Loads), max(last, w.clock.now().UnixMilli()+o.Hire.First.Lasts)
	}
	if q.Price != price || q.ArrivesAt == nil || max(*q.ArrivesAt-last, last-*q.ArrivesAt) > 1 {
		t.Fatalf("quote = %+v, want %d at %d", q, price, last)
	}
	if q, err := w.QuoteTake(ctx, w.ours, list, false); err != nil || q.Price != 0 || q.ArrivesAt != nil {
		t.Errorf("a quote without trucks = %+v, %v", q, err)
	}
	for _, tc := range []struct {
		name  string
		ids   []int64
		hires bool
		price sim.Money
		want  string
	}{
		{"none", nil, false, 0, "choose 1 to 20 orders"}, {"one twice", []int64{list[0], list[0]}, false, 0, "only once"},
		{"another price", list, true, price - 1, ErrOtherPrice.Error()}, {"a price without trucks", list, false, price, ErrOtherPrice.Error()},
		{"one that is gone", append(slices.Clone(list), 999_999), true, price, ErrOrderGone.Error()},
	} {
		if err := w.TakeLineOrders(ctx, w.ours, tc.ids, tc.hires, tc.price, key(50)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	if n := len(w.air().Orders); n != 0 || !w.air().HiresAtStart {
		t.Fatalf("%d orders were taken anyway", n)
	}
	cash := w.cash()
	for range 2 {
		w.ok(w.TakeLineOrders(ctx, w.ours, list, true, price, key(1)))
	}
	if w.cash() != cash-price || len(w.air().Orders) != 3 {
		t.Errorf("%d orders for %d, want 3 for %d", len(w.air().Orders), cash-w.cash(), price)
	}
	for _, o := range w.air().Orders {
		for _, l := range o.Items {
			if l.State != "toStop" || *l.By != "hired" || max(*l.ArrivesAt-w.clock.now().UnixMilli()-o.Hire.First.Lasts, 0) > 1 {
				t.Errorf("load = %+v", l)
			}
		}
	}
	if err := w.TakeLineOrders(ctx, w.rival, list[:1], false, 0, key(2)); !errors.Is(err, ErrOrderGone) {
		t.Errorf("the rival takes it, too: %v", err)
	}
	// The choice of the last time.
	o := w.air().Offers[0]
	w.ok(w.TakeLineOrders(ctx, w.ours, []int64{o.ID}, false, 0, key(3)))
	if w.clock.advance(time.Second); w.air().HiresAtStart {
		t.Error("the last order was taken without trucks")
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// onItsWay lets a plane with an easy order take off, whose vans go on by themselves or not.
func (w *world) onItsWay(goOn *bool) (id int64, o LineOrderView, p CarrierPlan) {
	w.t.Helper()
	id, o = w.readyPlane()
	w.luck = luckIs(false, 0.5)
	return id, o, w.takesOff(id, CarrierOrder{Loads: ids(o, "toStop"), GoOn: goOn}, 1)
}

// The vans leave as soon as the loads are at the goal, for the same price and as quick as with a click at
// that moment. The choice stays for the next trip.
func TestVansGoOnByThemselves(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	id, o, p := w.onItsWay(new(true))
	if !p.GoOn.IsOn || p.GoOn.Loads != 2 || p.GoOn.Price != 2*o.Hire.Last.Price || p.Cost != sim.Plane.PerTrip+p.Energy.Price || !w.air().Carriers[0].GoOn || !w.flight().GoOn {
		t.Fatalf("plan = %+v, cost %d", p.GoOn, p.Cost)
	}
	cash := w.cash()
	w.waitUntil(p.ArrivesAt + 20*time.Minute.Milliseconds()) // the server was late, and that changes nothing
	if got := w.air().Orders[0]; got.Items[0].State != "toCustomer" && got.State != "done" || w.cash() != cash-2*o.Hire.Last.Price && got.State != "done" {
		t.Fatalf("after the landing = %+v", got)
	}
	w.waitUntil(p.ArrivesAt + o.Hire.Last.Lasts + 1)
	if end := w.air().Orders[0]; end.State != "done" || *end.Paid != o.Pay || w.cash() != cash-2*o.Hire.Last.Price+o.Pay {
		t.Errorf("the order = %+v, and %d came", end.State, w.cash()-cash)
	}
	if at := w.count(`SELECT (extract(epoch FROM max(delivered_at)) * 1000)::bigint FROM line_load`); max(int64(at)-p.ArrivesAt-o.Hire.Last.Lasts, p.ArrivesAt+o.Hire.Last.Lasts-int64(at)) > 2 {
		t.Errorf("delivered at %d, want %d", at, p.ArrivesAt+o.Hire.Last.Lasts)
	}
	// Off for the next trip, and it stays off.
	w.takesOff(id, CarrierOrder{GoOn: new(false)}, 2)
	w.untilLanding()
	if q, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || q.GoOn.IsOn || w.air().Carriers[0].GoOn {
		t.Errorf("the next plan = %+v, %v", q.GoOn, err)
	}
	w.wantBooksInOrder()
}

// Without enough money, the loads wait and say so, and the vans come as soon as there is some. Also after
// the server has started again.
func TestVansWaitForMoney(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	_, o, p := w.onItsWay(new(true))
	rest := 2*o.Hire.Last.Price - 5*sim.Euro
	w.gift(w.ours, rest-w.cash())
	w.waitUntil(p.ArrivesAt + 1)
	waits := func() LineLoadView { t.Helper(); return w.air().Orders[0].Items[0] }
	if l := waits(); l.State != "inFarStore" || l.WaitsFor == nil || *l.WaitsFor != "money" || w.cash() != rest {
		t.Fatalf("without money = %+v, and %d are left", l, w.cash())
	}
	w.again(LinesOn)
	w.again(LinesOn)
	hour := w.Game.clock.Real(time.Hour).Milliseconds()
	for range 5 {
		w.waitUntil(w.clock.now().UnixMilli() + hour)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_go_on' AND done_at IS NULL`); n != 1 || waits().State != "inFarStore" {
		t.Errorf("%d looks are planned, load %+v", n, waits())
	}
	w.gift(w.ours, 1_000*sim.Euro)
	w.waitUntil(w.clock.now().UnixMilli() + hour + 2)
	if l := waits(); l.State != "toCustomer" || l.WaitsFor != nil || w.cash() != rest+1_000*sim.Euro-2*o.Hire.Last.Price {
		t.Errorf("with money = %+v, and %d are left", l, w.cash())
	}
	w.waitUntil(*waits().ArrivesAt)
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_go_on' AND done_at IS NULL`); n > 1 || w.air().Orders[0].State != "done" {
		t.Errorf("in the end, %d looks and %+v", n, w.air().Orders[0].State)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// A click is quicker than the next look, and nothing is paid twice.
func TestAClickWhileVansWait(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	_, o, p := w.onItsWay(new(true))
	w.gift(w.ours, 10*sim.Euro-w.cash())
	w.waitUntil(p.ArrivesAt + 1)
	w.gift(w.ours, 5_000*sim.Euro)
	cash := w.cash()
	far := ids(w.air().Orders[0], "inFarStore")
	w.ok(w.HireTrucks(ctx, w.ours, far, 2*o.Hire.Last.Price, key(5)))
	w.waitUntil(w.clock.now().UnixMilli() + w.Game.clock.Real(90*time.Minute).Milliseconds())
	if w.air().Orders[0].State != "done" && w.cash() != cash-2*o.Hire.Last.Price || w.count(`SELECT count(*) FROM line_load WHERE waits_for IS NOT NULL`) != 0 {
		t.Errorf("paid %d, want %d", cash-w.cash(), 2*o.Hire.Last.Price)
	}
	w.wantBooksInOrder()
}

// After a fire, vans come to Brno, too. A plane that turns back leaves its loads in the store, where the
// next flight takes them.
func TestVansAfterAFire(t *testing.T) {
	for _, tc := range []struct{ choice, state, stop string }{{"brno", "toCustomer", ""}, {"back", "inStore", ""}} {
		t.Run(tc.choice, func(t *testing.T) {
			w := newAir(t, LinesOn)
			ctx := t.Context()
			id, o := w.readyPlane()
			w.luck = luckIs(true, 0.3)
			w.takesOff(id, CarrierOrder{Loads: ids(o, "toStop"), GoOn: new(true)}, 1)
			var e *EmergencyView
			for e == nil {
				w.waitUntil(w.clock.now().Add(30 * time.Second).UnixMilli())
				e = w.flight().Emergency
			}
			c := e.Choices[slices.IndexFunc(e.Choices, func(c ChoiceView) bool { return c.ID == tc.choice })]
			w.ok(w.ChooseForCarrier(ctx, w.ours, id, c.ID, c.Price, key(7)))
			cash := w.cash()
			w.waitUntil(w.flight().ArrivesAt)
			l := w.air().Orders[0].Items[0]
			want := sim.Money(0)
			if tc.choice == "brno" {
				want = 2 * o.Hire.Beside.Price
			}
			if l.State != tc.state || cash-w.cash() != want || l.WaitsFor != nil {
				t.Errorf("load = %+v for %d, want %d", l, cash-w.cash(), want)
			}
			w.wantBooksInOrder()
			w.wantLinesFit(ctx)
		})
	}
}

// An own truck takes a load that waits for money, and is then told to do something else. The vans still
// come as soon as there is money.
func TestAnOwnTruckLeavesAWaitingLoad(t *testing.T) {
	w := newAir(t, LinesOn)
	_, o, p := w.onItsWay(new(true))
	w.gift(w.ours, -w.cash())
	w.waitUntil(p.ArrivesAt + 1)
	w.exec(`UPDATE freight SET company_id = $1 WHERE id IN (SELECT freight_id FROM line_load)`, w.ours)
	hour := w.Game.clock.Real(time.Hour).Milliseconds()
	for range 3 {
		w.waitUntil(w.clock.now().UnixMilli() + hour + 1)
	}
	w.exec(`UPDATE freight SET company_id = NULL WHERE id IN (SELECT freight_id FROM line_load)`)
	w.gift(w.ours, 1_000*sim.Euro)
	w.waitUntil(w.clock.now().UnixMilli() + hour + 1)
	if l := w.air().Orders[0].Items[0]; l.State != "toCustomer" || *l.By != "hired" || w.cash() != 1_000*sim.Euro-2*o.Hire.Last.Price {
		t.Errorf("load = %+v, and %d are left", l, w.cash())
	}
}

// The plan says what a trip really leaves, also if its energy is in the tank already, and how many more
// loads it would need.
func TestWhatATripLeaves(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	id, o := w.readyPlane()
	quote := func() CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "toStop")})
		w.ok(err)
		return p
	}
	p := quote()
	burns := sim.Plane.Machine.Energy.Costs(p.Energy.Needs, p.Energy.Per100)
	wear := 398 * sim.Euro // 291 km for 137 cents
	if r := p.Result; r == nil || r.Wear != wear || r.Earns != o.Pay-2*o.Hire.Last.Price-wear-(p.Cost-p.Energy.Price)-burns {
		t.Fatalf("result = %+v of %d, cost %d, burns %d", r, o.Pay, p.Cost, burns)
	}
	w.exec(`UPDATE carrier SET tank = 0`)
	if empty := quote(); empty.Cost <= p.Cost || empty.Result.Earns != p.Result.Earns {
		t.Errorf("with an empty tank, it leaves %d and not %d", empty.Result.Earns, p.Result.Earns)
	}
	w.exec(`UPDATE line_order SET pay = 100000 WHERE id = $1`, o.ID) // 500 for each of two
	if r := quote().Result; r.Earns >= 0 || r.MoreLoads == nil || *r.MoreLoads < 1 || *r.MoreLoads > 2 {
		t.Errorf("with less pay = %+v", r)
	}
	w.exec(`UPDATE line_order SET pay = 1000 WHERE id = $1`, o.ID)
	if r := quote().Result; r.Earns >= 0 || r.MoreLoads != nil {
		t.Errorf("with nearly no pay = %+v", r)
	}
	// Late, the customers take something off, and the plan says how much.
	w.exec(`UPDATE line_order SET pay = 400000 WHERE id = $1`, o.ID)
	inTime := quote().Result
	w.exec(`UPDATE line_order SET due_at = $2 WHERE id = $1`, o.ID, time.UnixMilli(p.ArrivesAt).Add(-w.Game.clock.Real(5*time.Hour)))
	late := quote()
	if r := late.Result; inTime.LateCosts != 0 || inTime.LatePays != 0 || r.LateCosts <= 0 || r.LatePays != 4_000*sim.Euro-r.LateCosts || r.Earns != inTime.Earns-r.LateCosts || len(late.Late) != 1 {
		t.Errorf("late = %+v, and in time %+v", r, inTime)
	}
	// An old one brings a quarter more of what is left.
	w.exec(`UPDATE carrier SET model = 'air_old'`)
	if old := quote(); old.Bonus != sim.OldBonus(old.Result.LatePays-old.Bonus, 2, 2) || old.Result.LateCosts <= late.Result.LateCosts {
		t.Errorf("an old one that is late: bonus %d, %+v", old.Bonus, old.Result)
	}
	if p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || p.Result != nil {
		t.Errorf("without any load = %+v, %v", p.Result, err)
	}
}
