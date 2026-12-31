package game

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// newLines is the usual small world with trains, in which the first trip has an emergency. Our
// company has the money for a train.
func newLines(t *testing.T) *world {
	t.Helper()
	w := newWorld(t)
	w.quiet()
	if err := w.openLines(t.Context(), LinesTest); err != nil {
		t.Fatal(err)
	}
	w.gift(w.ours, 200_000*sim.Euro)
	w.events()
	return w
}

func (w *world) gift(company int64, money sim.Money) {
	w.t.Helper()
	w.exec(`WITH m AS (INSERT INTO money_transaction (company_id, at, kind, reason) VALUES ($1, $2, 'correction', 'a gift') RETURNING id)
		INSERT INTO ledger_entry SELECT id, x.account, x.amount FROM m, (VALUES ('cash', $3::bigint), ('correction', -$3::bigint)) x (account, amount)`, company, w.clock.now(), int64(money))
}

func (w *world) rail(company int64) LineView {
	w.t.Helper()
	list, err := w.Lines(w.t.Context(), company)
	if err != nil || len(list) != 1 {
		w.t.Fatalf("lines = %+v, %v", list, err)
	}
	return list[0]
}

// waitUntil lets time pass until a moment, step by step, so that everything happens in its order.
func (w *world) waitUntil(at int64) {
	w.t.Helper()
	w.clock.advance(time.UnixMilli(at).Sub(w.clock.now()))
	w.events()
}

func ids(o LineOrderView, state string) (list []int64) {
	for _, l := range o.Items {
		if l.State == state {
			list = append(list, l.ID)
		}
	}
	return list
}

func (w *world) ok(err error) {
	w.t.Helper()
	if err != nil {
		w.t.Fatal(err)
	}
}

// Everything from buying a train to the money of the customer.
func TestTheWholeLoopOfATrain(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	prague, hamburg := "prague-uhrineves", "hamburg-billwerder"

	v := w.rail(w.ours)
	if len(v.Offers) != 2*sim.LineOffers || len(v.Departures) != lineDepartures || len(v.Orders)+len(v.Carriers) != 0 {
		t.Fatalf("%d offers, %d departures", len(v.Offers), len(v.Departures))
	}
	for i, stop := range v.Stops {
		easy := v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == stop.ID })]
		if w.atlas.cityOf(easy.FromPlace) != stop.City || w.atlas.cityOf(easy.ToPlace) != v.Stops[1-i].City || easy.Loads != 4 || easy.Tonnes > 18 {
			t.Errorf("the first order in %s is not easy: %+v", stop.City, easy)
		}
	}
	o := v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == prague })]

	// A train, once, and only for the right price.
	price := v.Models[0].Price
	if _, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", prague, price-1, key(1)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for another price: %v", err)
	}
	if _, err := w.BuyCarrier(ctx, w.rival, "rail", "rail_1", prague, price, key(2)); !errors.Is(err, ErrTooExpensive) {
		t.Errorf("without the money: %v", err)
	}
	cash := w.cash()
	id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", prague, price, key(3))
	again, err2 := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", prague, price, key(3))
	if err != nil || err2 != nil || id != again || w.cash() != cash-price {
		t.Fatalf("bought %d and %d, %v, %v, for %d", id, again, err, err2, cash-w.cash())
	}

	// The order, for one company only.
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(4)))
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(4)))
	if err := w.TakeLineOrder(ctx, w.rival, o.ID, key(5)); !errors.Is(err, ErrOrderGone) {
		t.Errorf("the rival takes it, too: %v", err)
	}
	if n := len(w.rail(w.rival).Orders); n != 0 {
		t.Errorf("the rival sees %d of our orders", n)
	}
	mine := func() LineOrderView {
		t.Helper()
		list := w.rail(w.ours).Orders
		if len(list) != 1 || list[0].ID != o.ID || len(list[0].Items) != 4 {
			t.Fatalf("orders = %+v", list)
		}
		return list[0]
	}

	// An own truck brings the first load, and hired ones the others.
	offers, err := w.Market(ctx, w.ours)
	w.ok(err)
	offers = slices.DeleteFunc(offers, func(f Freight) bool { return f.LineLoad == nil })
	if len(offers) != 4 || offers[0].Reward != 0 || !offers[0].IsOwn || offers[0].ToPlace != prague {
		t.Fatalf("loads for own trucks = %+v", offers)
	}
	cash = w.cash()
	q := w.quote(Order{TruckID: 1, FreightID: offers[0].ID})
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: offers[0].ID}, key(6)))
	if l := mine().Items; l[0].State != "toStop" || l[0].By == nil || *l[0].By != "own" || l[0].ArrivesAt == nil {
		t.Errorf("the load on the truck = %+v", l[0])
	}
	if err := w.HireTrucks(ctx, w.ours, []int64{*offers[0].LineLoad}, o.Hire.First.Price, key(7)); !errors.Is(err, ErrLoadNotHere) {
		t.Errorf("a hired truck takes a load that is on an own one: %v", err)
	}
	w.finish(1)
	if w.cash() != cash-q.Costs.Total() || q.Income != 0 {
		t.Errorf("the trip cost %d, want %d and no pay", cash-w.cash(), q.Costs.Total())
	}
	if n := w.count(`SELECT count(*) FROM letter WHERE id = 'first_loss'`); n != 0 {
		t.Error("a letter about a loss, although the order pays later")
	}
	left := ids(mine(), "atCustomer")
	if len(left) != 3 || len(ids(mine(), "inStore")) != 1 {
		t.Fatalf("loads = %+v", mine().Items)
	}
	cash = w.cash()
	w.ok(w.HireTrucks(ctx, w.ours, left, 3*o.Hire.First.Price, key(8)))
	w.ok(w.HireTrucks(ctx, w.ours, left, 3*o.Hire.First.Price, key(8)))
	if w.cash() != cash-3*o.Hire.First.Price {
		t.Errorf("hired trucks for %d", cash-w.cash())
	}
	w.waitUntil(*mine().Items[1].ArrivesAt)
	loads := ids(mine(), "inStore")
	if len(loads) != 4 {
		t.Fatalf("loads = %+v", mine().Items)
	}

	// The trip, planned, cancelled and planned again.
	departs := w.rail(w.ours).Departures[0]
	p, err := w.QuoteCarrier(ctx, w.ours, id, loads, departs)
	if err != nil || p.Why != nil || p.Tonnes != 4*(o.Tonnes+18) || p.Kmh < 60 || p.Kmh > 90 || len(p.Late) != 0 {
		t.Fatalf("quote = %+v, %v", p, err)
	}
	// What is not possible still has its numbers, and nothing about the loads of others.
	for _, x := range []struct {
		name    string
		loads   []int64
		departs int64
		tonnes  float64
		why     error
	}{
		{"too late", loads, departs - 1, p.Tonnes, ErrDeparted},
		{"a load that does not exist", append(slices.Clone(loads), 999_999), departs, p.Tonnes, ErrLoadNotHere},
	} {
		if q, err := w.QuoteCarrier(ctx, w.ours, id, x.loads, x.departs); err != nil || q.Why == nil || *q.Why != x.why.Error() || q.Tonnes != x.tonnes || q.Cost != p.Cost {
			t.Errorf("%s: %+v, %v", x.name, q, err)
		}
		if _, err := w.PlanCarrierTrip(ctx, w.ours, id, x.loads, x.departs, p.Cost, key(100)); !errors.Is(err, x.why) {
			t.Errorf("%s: planned anyway, %v", x.name, err)
		}
	}
	cash = w.cash()
	if _, err := w.PlanCarrierTrip(ctx, w.rival, id, loads, departs, p.Cost, key(9)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival plans our train: %v", err)
	}
	for _, k := range []int{10, 10} {
		_, err := w.PlanCarrierTrip(ctx, w.ours, id, loads, departs, p.Cost, key(k))
		w.ok(err)
	}
	if w.cash() != cash-p.Cost || len(ids(mine(), "onCarrier")) != 4 {
		t.Errorf("planned for %d with %+v", cash-w.cash(), mine().Items)
	}
	w.ok(w.CancelCarrierTrip(ctx, w.ours, id, key(11)))
	if w.cash() != cash || len(ids(mine(), "inStore")) != 4 {
		t.Errorf("after the end of the plan, %d is missing, and the loads are %+v", cash-w.cash(), mine().Items)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, loads, departs, p.Cost, key(12))
	w.ok(err)

	// It leaves in time and does not tell what will happen.
	w.waitUntil(departs)
	trip := func() CarrierTripView {
		t.Helper()
		c := w.rail(w.ours).Carriers
		if len(c) != 1 || c[0].Trip == nil {
			t.Fatalf("carriers = %+v", c)
		}
		return *c[0].Trip
	}
	if x := trip(); x.State != "underway" || x.Emergency != nil || x.ArrivesAt != p.ArrivesAt || len(x.Parts) != 2 || x.Parts[0].FromMeters != 0 || x.Parts[0].ToMeters != v.Meters {
		t.Errorf("the trip = %+v", x)
	}
	if err := w.CancelCarrierTrip(ctx, w.ours, id, key(13)); !errors.Is(err, ErrDeparted) {
		t.Errorf("cancelled on the way: %v", err)
	}
	var strikes time.Time
	w.ok(w.db.QueryRow(ctx, `SELECT strikes_at FROM carrier_trip WHERE state = 'underway'`).Scan(&strikes))
	w.waitUntil(strikes.UnixMilli())
	x := trip()
	e := x.Emergency
	if e == nil || e.At != strikes.UnixMilli() || e.DecideUntil <= e.At || len(e.Choices) != 2 || e.Chosen != nil || e.Meters < v.Meters/5 || e.Meters > v.Meters*4/5 {
		t.Fatalf("emergency = %+v", e)
	}
	w.clock.advance(time.Minute)
	hire := e.Choices[1]
	cash = w.cash()
	w.ok(w.ChooseForCarrier(ctx, w.ours, id, hire.ID, hire.Price, key(14)))
	w.ok(w.ChooseForCarrier(ctx, w.ours, id, hire.ID, hire.Price, key(14)))
	if err := w.ChooseForCarrier(ctx, w.ours, id, "wait", e.Choices[0].Price, key(15)); !errors.Is(err, ErrNoQuestion) {
		t.Errorf("a second choice: %v", err)
	}
	x = trip()
	if want := p.ArrivesAt + time.Minute.Milliseconds() + hire.Lasts; w.cash() != cash-hire.Price || x.ArrivesAt != want || *x.Emergency.GoesOnAt != w.clock.now().UnixMilli()+hire.Lasts {
		t.Errorf("it arrives at %d, want %d, and the choice cost %d", x.ArrivesAt, want, cash-w.cash())
	}
	for i, part := range x.Parts[1:] {
		if before := x.Parts[i]; part.StartsAt != before.EndsAt || part.FromMeters != before.ToMeters {
			t.Errorf("a gap between %+v and %+v", before, part)
		}
	}

	// At the other end, and then the money, once.
	w.waitUntil(x.ArrivesAt)
	if c := w.rail(w.ours).Carriers[0]; c.Stop == nil || *c.Stop != hamburg || c.Trip != nil {
		t.Errorf("the train = %+v", c)
	}
	loads = ids(mine(), "inFarStore")
	if len(loads) != 4 {
		t.Fatalf("loads = %+v", mine().Items)
	}
	w.ok(w.HireTrucks(ctx, w.ours, loads, 4*o.Hire.Last.Price, key(16)))
	cash = w.cash()
	w.waitUntil(*mine().Items[0].ArrivesAt)
	if end := mine(); end.State != "done" || end.Paid == nil || *end.Paid != o.Pay || w.cash() != cash+o.Pay || len(ids(end, "delivered")) != 4 {
		t.Errorf("the order = %+v, and %d came", end, w.cash()-cash)
	}
	w.events()
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'line_order'`); n != 1 {
		t.Errorf("the customer has paid %d times", n)
	}
}
