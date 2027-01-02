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
	w.calm()
	w.gift(w.ours, 200_000*sim.Euro)
	w.events()
	return w
}

// calm lets nobody meet anything on the way: no other trains, no wind and no bends. So a test can count
// the minutes of what it is about.
func (w *world) calm() {
	w.Game.lines = slices.Clone(w.Game.lines)
	for i := range w.Game.lines {
		l := &w.Game.lines[i]
		l.kind.Way.Spots, l.kind.Way.HasOthers, l.kind.Way.IsCalm, l.nightStop, l.kind.Way.Lock = nil, false, true, "", sim.WaySpot{}
	}
}

func (w *world) gift(company int64, money sim.Money) {
	w.t.Helper()
	w.exec(`WITH m AS (INSERT INTO money_transaction (company_id, at, kind, reason) VALUES ($1, $2, 'correction', 'a gift') RETURNING id)
		INSERT INTO ledger_entry SELECT id, x.account, x.amount FROM m, (VALUES ('cash', $3::bigint), ('correction', -$3::bigint)) x (account, amount)`, company, w.clock.now(), int64(money))
}

func (w *world) rail(company int64) LineView { w.t.Helper(); return w.lineOf("rail", company) }

func (w *world) lineOf(id string, company int64) LineView {
	w.t.Helper()
	list, err := w.Lines(w.t.Context(), company)
	i := slices.IndexFunc(list, func(l LineView) bool { return l.ID == id })
	if err != nil || i < 0 {
		w.t.Fatalf("lines = %+v, %v", list, err)
	}
	return list[i]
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
	if len(v.Offers) != 2*sim.Train.Orders.Open || len(v.Departures) != lineDepartures || len(v.Orders)+len(v.Carriers) != 0 {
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
	price := v.Models[1].Price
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

	w.byHand()

	// The order, for one company only.
	w.exec(`UPDATE line_order SET cargo = 'pallets' WHERE id = $1`, o.ID) // that a normal trailer can take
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
	p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(loads, departs))
	if err != nil || p.Why != nil || p.Tonnes != 4*(o.Tonnes+18) || p.Kmh < 60 || p.Kmh > 90 || len(p.Late) != 0 {
		t.Fatalf("quote = %+v, %v", p, err)
	}
	if p.PerLoad == nil || *p.PerLoad != (p.Cost+2)/4 || p.Energy.Price < 250*sim.Euro || p.Energy.Unit != "kWh" || len(p.Risks) != 1 {
		t.Errorf("for each load %v, want a quarter of %d", p.PerLoad, p.Cost)
	}
	if q, err := w.QuoteCarrier(ctx, w.ours, id, leaves(nil, departs)); err != nil || q.Why != nil || q.PerLoad != nil || q.Cost >= p.Cost {
		t.Errorf("an empty trip = %+v, %v", q, err)
	}
	// What is not possible still has its numbers, and nothing about the loads of others.
	for _, x := range []struct {
		name    string
		loads   []int64
		departs int64
		tonnes  float64
		why     string
	}{
		{"too late", loads, departs - 1, p.Tonnes, ErrDeparted.Error()},
		{"a load that does not exist", append(slices.Clone(loads), 999_999), departs, p.Tonnes, "one of these loads is gone"},
		{"two of them", append(slices.Clone(loads), 999_999, 999_998), departs, p.Tonnes, "2 of these loads are gone"},
	} {
		if q, err := w.QuoteCarrier(ctx, w.ours, id, leaves(x.loads, x.departs)); err != nil || q.Why == nil || *q.Why != x.why || q.Tonnes != x.tonnes || q.Cost != p.Cost {
			t.Errorf("%s: %+v, %v", x.name, q, err)
		}
		if _, err := w.PlanCarrierTrip(ctx, w.ours, id, leaves(x.loads, x.departs), p.Cost, key(100)); err == nil || err.Error() != x.why {
			t.Errorf("%s: planned anyway, %v", x.name, err)
		}
	}
	cash = w.cash()
	if _, err := w.PlanCarrierTrip(ctx, w.rival, id, leaves(loads, departs), p.Cost, key(9)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival plans our train: %v", err)
	}
	for _, k := range []int{10, 10} {
		_, err := w.PlanCarrierTrip(ctx, w.ours, id, leaves(loads, departs), p.Cost, key(k))
		w.ok(err)
	}
	if w.cash() != cash-p.Cost || len(ids(mine(), "onCarrier")) != 4 {
		t.Errorf("planned for %d with %+v", cash-w.cash(), mine().Items)
	}
	w.ok(w.CancelCarrierTrip(ctx, w.ours, id, key(11)))
	if w.cash() != cash || len(ids(mine(), "inStore")) != 4 {
		t.Errorf("after the end of the plan, %d is missing, and the loads are %+v", cash-w.cash(), mine().Items)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, leaves(loads, departs), p.Cost, key(12))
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
	if x := trip(); x.State != "underway" || x.Emergency != nil || x.ArrivesAt != p.ArrivesAt || len(x.Parts) != 3 || x.Parts[0].Phase != phaseLoading || x.Parts[0].EndsAt != departs || x.Parts[1].FromMeters != 0 || x.Parts[1].ToMeters != v.Meters || x.Parts[2].Phase != phaseUnloading {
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
	says := trip().Emergency.Choices[1].ArrivesAt
	w.ok(w.ChooseForCarrier(ctx, w.ours, id, hire.ID, hire.Price, key(14)))
	w.ok(w.ChooseForCarrier(ctx, w.ours, id, hire.ID, hire.Price, key(14)))
	if err := w.ChooseForCarrier(ctx, w.ours, id, "wait", e.Choices[0].Price, key(15)); !errors.Is(err, ErrNoQuestion) {
		t.Errorf("a second choice: %v", err)
	}
	x = trip()
	if want := p.ArrivesAt + time.Minute.Milliseconds() + hire.Lasts; w.cash() != cash-hire.Price || x.ArrivesAt != want || says != want || *x.Emergency.GoesOnAt != w.clock.now().UnixMilli()+hire.Lasts {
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

// plannedTrain brings the four loads of an easy order into the store in Prague, and plans the train
// with them.
func (w *world) plannedTrain() (carrier int64, o LineOrderView, departs int64) {
	w.t.Helper()
	ctx := w.t.Context()
	carrier, o, loads := w.loadedTrain()
	departs = w.rail(w.ours).Departures[0]
	p, err := w.QuoteCarrier(ctx, w.ours, carrier, leaves(loads, departs))
	w.ok(err)
	_, err = w.PlanCarrierTrip(ctx, w.ours, carrier, leaves(loads, departs), p.Cost, key(804))
	w.ok(err)
	return carrier, o, departs
}

// loadedTrain buys a train and brings an easy order to its stop.
func (w *world) loadedTrain() (carrier int64, o LineOrderView, loads []int64) {
	w.t.Helper()
	ctx := w.t.Context()
	v := w.rail(w.ours)
	o = v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == v.Stops[0].ID })]
	carrier, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", o.From, v.Models[1].Price, key(801))
	w.ok(err)
	w.byHand()
	w.exec(`UPDATE line_order SET cargo = 'pallets' WHERE id = $1`, o.ID) // that a normal trailer can take
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(802)))
	o = w.rail(w.ours).Orders[0]
	w.ok(w.HireTrucks(ctx, w.ours, ids(o, "atCustomer"), 4*o.Hire.First.Price, key(803)))
	w.waitUntil(*w.rail(w.ours).Orders[0].Items[0].ArrivesAt)
	o = w.rail(w.ours).Orders[0]
	return carrier, o, ids(o, "inStore")
}

// again starts the server again on the same world.
func (w *world) again(mode LinesMode) {
	w.t.Helper()
	g, err := New(w.t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities, Lines: mode})
	w.ok(err)
	w.Game = g
	w.calm()
}

// A restart loses nothing and does nothing twice. While the switch is off, everything stands still,
// and afterwards it goes on with the times that were planned.
func TestTrainsSurviveARestart(t *testing.T) {
	w := newLines(t)
	id, o, departs := w.plannedTrain()
	w.again(LinesTest)
	w.again(LinesTest)
	w.waitUntil(departs)
	before := w.rail(w.ours).Carriers[0].Trip
	if before == nil || before.State != "underway" || before.DepartsAt != departs {
		t.Fatalf("trip = %+v", before)
	}
	money := w.count(`SELECT count(*) FROM money_transaction`)

	w.again(LinesOff)
	if _, err := w.Lines(t.Context(), w.ours); !errors.Is(err, ErrNotFound) {
		t.Errorf("lines without the switch: %v", err)
	}
	w.clock.advance(48 * time.Hour)
	w.events()
	if n := w.count(`SELECT count(*) FROM carrier_trip WHERE state = 'underway' AND asked_at IS NULL`); n != 1 || w.count(`SELECT count(*) FROM money_transaction`) != money {
		t.Error("something has happened although the switch is off")
	}

	w.again(LinesTest)
	w.events()
	c := w.rail(w.ours).Carriers[0]
	if c.ID != id || c.Trip != nil || c.Stop == nil || *c.Stop != o.To {
		t.Errorf("the train = %+v", c)
	}
	var arrives, asked, until time.Time
	var choice string
	w.ok(w.db.QueryRow(t.Context(), `SELECT arrives_at, asked_at, decide_until, choice FROM carrier_trip WHERE state = 'done'`).Scan(&arrives, &asked, &until, &choice))
	if choice != "wait" || arrives.After(w.clock.now().Add(-24*time.Hour)) || !until.After(asked) {
		t.Errorf("it has asked at %v until %v, went on with %q and arrived at %v", asked, until, choice, arrives)
	}
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'line_emergency'`); n != 1 {
		t.Errorf("the emergency was paid %d times", n)
	}
	if n := len(ids(w.rail(w.ours).Orders[0], "inFarStore")); n != 4 {
		t.Errorf("%d loads are in the store", n)
	}
	w.wantBooksInOrder()
}

// An order can always end: with its last load, late with less money, or by giving it back.
func TestEndOfALineOrder(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	_, o, departs := w.plannedTrain()
	if err := w.GiveLineOrderBack(ctx, w.ours, o.ID, o.GiveBackFee, key(1)); !errors.Is(err, ErrLoadsMove) {
		t.Errorf("given back with its loads on the train: %v", err)
	}
	// Late, and with the last load on an own truck.
	w.waitUntil(departs)
	for w.rail(w.ours).Carriers[0].Trip != nil {
		w.waitUntil(w.clock.now().Add(10 * time.Minute).UnixMilli())
	}
	w.waitUntil(*o.DueAt)
	o = w.rail(w.ours).Orders[0]
	loads := ids(o, "inFarStore")
	w.ok(w.HireTrucks(ctx, w.ours, loads[:3], 3*o.Hire.Last.Price, key(2)))
	w.park(1, "hamburg")
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: *o.Items[3].FreightID}, key(3)))
	arrives := w.vehicle(1).Trip.ArrivesAt
	w.waitUntil(max(arrives, *w.rail(w.ours).Orders[0].Items[0].ArrivesAt))
	end := w.rail(w.ours).Orders[0]
	if end.State != "done" || *end.Paid >= o.Pay || *end.Paid <= 0 || *end.Penalty != o.Pay-*end.Paid {
		t.Errorf("a late order = %+v", end)
	}

	// Another one goes back.
	next := w.rail(w.ours).Offers[0]
	w.ok(w.TakeLineOrder(ctx, w.ours, next.ID, key(4)))
	next = w.rail(w.ours).Orders[0]
	w.ok(w.HireTrucks(ctx, w.ours, []int64{next.Items[0].ID}, next.Hire.First.Price, key(5)))
	if err := w.GiveLineOrderBack(ctx, w.ours, next.ID, next.GiveBackFee, key(6)); !errors.Is(err, ErrLoadsMove) {
		t.Errorf("given back with a load on a hired truck: %v", err)
	}
	w.waitUntil(*w.rail(w.ours).Orders[0].Items[0].ArrivesAt)
	if err := w.GiveLineOrderBack(ctx, w.rival, next.ID, next.GiveBackFee, key(7)); !errors.Is(err, ErrOrderOver) {
		t.Errorf("the rival gives our order back: %v", err)
	}
	if err := w.GiveLineOrderBack(ctx, w.ours, next.ID, 0, key(8)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for another price: %v", err)
	}
	cash := w.cash()
	for range 2 {
		w.ok(w.GiveLineOrderBack(ctx, w.ours, next.ID, next.GiveBackFee, key(9)))
	}
	if w.cash() != cash-next.GiveBackFee || next.GiveBackFee != (next.Pay+5)/10 {
		t.Errorf("it cost %d, want %d of %d", cash-w.cash(), next.GiveBackFee, next.Pay)
	}
	if list, err := w.Market(ctx, w.ours); err != nil || slices.ContainsFunc(list, func(f Freight) bool { return f.LineLoad != nil }) {
		t.Errorf("its loads still wait for a truck: %+v, %v", list, err)
	}
	w.wantBooksInOrder()
}

// A load that an own truck gives up, or gives back before it was there, waits again.
func TestNoLoadOfALineIsLost(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	ctx := t.Context()
	w.ok(w.openLines(ctx, LinesOn))
	w.gift(w.ours, 300_000*sim.Euro)
	w.events()
	// An order from another city, so that there are stops on the way.
	var order int64
	w.ok(w.db.QueryRow(ctx, `INSERT INTO line_order (line, from_stop, to_stop, from_place, to_place, first_meters, first_ms, last_meters, last_ms, cargo, loads, tonnes, pay, is_easy, expires_at, due_ms)
		VALUES ('rail', 'prague-uhrineves', 'hamburg-billwerder', $1, $2, 90000, 5400000, 90000, 5400000, 'pallets', 2, 10, 200000, false, $3, 43200000) RETURNING id`, w.main("plzen"), w.main("kiel"), w.clock.now().Add(time.Hour)).Scan(&order))
	w.ok(w.TakeLineOrder(ctx, w.ours, order, key(1)))
	load := func() LineLoadView { t.Helper(); return w.rail(w.ours).Orders[0].Items[0] }
	w.park(1, "plzen")
	first := *load().FreightID
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: first}, key(2)))
	w.steps(3 * time.Hour)
	q, err := w.StopQuote(ctx, w.ours, 1)
	w.ok(err)
	i := slices.IndexFunc(q.Choices, func(c StopChoice) bool { return c.ID == giveUp })
	if i < 0 {
		t.Fatalf("no way to give it up: %+v", q)
	}
	w.ok(w.StopTrip(ctx, w.ours, 1, StopOrder{Choice: giveUp, Stop: q.Stop.ID, Price: q.Choices[i].Price}, key(3)))
	if l := load(); l.State != "atCustomer" || l.FreightID == nil || *l.FreightID == first {
		t.Fatalf("the load that was given up = %+v", l)
	}
	w.finish(1)
	if l := load(); l.State != "atCustomer" {
		t.Errorf("after the arrival of the truck = %+v", l)
	}

	// The same as a next step that goes back.
	w.park(1, "prague")
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: 1, To: "plzen"}, key(4)))
	w.ok(w.Book(ctx, w.ours, 1, *load().FreightID, key(5)))
	if l := load(); l.State != "toStop" || l.ArrivesAt != nil {
		t.Errorf("a load that a truck will fetch = %+v", l)
	}
	w.ok(w.giveBack(w.ours, 1))
	if l := load(); l.State != "atCustomer" || l.FreightID == nil {
		t.Errorf("after the end of the booking = %+v", l)
	}
	w.wantBooksInOrder()
}

// The same after the truck has waited at a stop. The watch over the locks sees whether the line comes
// before the fees here, too.
func TestALoadOfALineIsGivenUpAfterAWait(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	ctx := t.Context()
	w.ok(w.openLines(ctx, LinesOn))
	w.gift(w.ours, 300_000*sim.Euro)
	w.events()
	var order int64
	w.ok(w.db.QueryRow(ctx, `INSERT INTO line_order (line, from_stop, to_stop, from_place, to_place, first_meters, first_ms, last_meters, last_ms, cargo, loads, tonnes, pay, is_easy, expires_at, due_ms)
		VALUES ('rail', 'prague-uhrineves', 'hamburg-billwerder', $1, $2, 90000, 5400000, 90000, 5400000, 'pallets', 2, 10, 200000, false, $3, 43200000) RETURNING id`, w.main("plzen"), w.main("kiel"), w.clock.now().Add(time.Hour)).Scan(&order))
	w.ok(w.TakeLineOrder(ctx, w.ours, order, key(1)))
	load := func() LineLoadView { t.Helper(); return w.rail(w.ours).Orders[0].Items[0] }
	w.park(1, "plzen")
	first := *load().FreightID
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: first}, key(2)))
	w.steps(3 * time.Hour)
	q := w.stop(later, 3)
	w.untilThere(q)
	w.events()
	o := Order{TruckID: 1, GiveUp: true}
	x, err := w.Quote(ctx, w.ours, o)
	w.ok(err)
	o.Price = x.Price
	w.ok(w.Dispatch(ctx, w.ours, o, key(4)))
	if l := load(); l.State != "atCustomer" || l.FreightID == nil || *l.FreightID == first {
		t.Errorf("the load that was given up = %+v", l)
	}
	w.wantBooksInOrder()
}

// A load that will be in the store in time can have its place on the train before it is there. If it
// comes too late after all, it stays behind and can go with the next one.
func TestLoadsThatAreStillOnTheirWay(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	v := w.rail(w.ours)
	o := v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == v.Stops[0].ID })]
	id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", o.From, v.Models[1].Price, key(1))
	w.ok(err)
	w.byHand()
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(2)))
	mine := func() LineOrderView { t.Helper(); return w.rail(w.ours).Orders[0] }
	loads := ids(mine(), "atCustomer")
	quote := func(departs int64) CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(loads, departs))
		w.ok(err)
		return p
	}
	if p := quote(v.Departures[1]); p.Why == nil || *p.Why != "4 of these loads still wait at the customer, so send a truck first" {
		t.Errorf("without a truck: %v", p.Why)
	}
	w.ok(w.HireTrucks(ctx, w.ours, loads, 4*o.Hire.First.Price, key(3)))
	comes := *mine().Items[0].ArrivesAt
	inTime := slices.IndexFunc(v.Departures, func(at int64) bool { return at-v.ClosesMs >= comes })
	w.exec(`UPDATE line_load SET arrives_at = $1 WHERE id = $2`, time.UnixMilli(v.Departures[inTime]), loads[3])
	if p := quote(v.Departures[inTime]); p.Why == nil || *p.Why != "one of these loads is still on its way and comes too late for this departure" {
		t.Errorf("with a truck that is too late: %v", p.Why)
	}
	w.exec(`UPDATE line_load SET arrives_at = $1 WHERE id = $2`, time.UnixMilli(comes), loads[3])
	p := quote(v.Departures[inTime])
	if p.Why != nil {
		t.Fatalf("all come in time: %s", *p.Why)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, leaves(loads, p.DepartsAt), p.Cost, key(4))
	w.ok(err)
	if l := mine().Items[0]; l.State != "toStop" || l.Carrier == nil || *l.Carrier != id || !slices.Equal(w.rail(w.ours).Carriers[0].Trip.Loads, loads) {
		t.Errorf("a load with a place that still comes = %+v", l)
	}
	if err := w.GiveLineOrderBack(ctx, w.ours, o.ID, o.GiveBackFee, key(5)); !errors.Is(err, ErrLoadsMove) {
		t.Errorf("the order goes back: %v", err)
	}

	// One truck has bad luck.
	late := time.UnixMilli(p.DepartsAt).Add(time.Minute)
	w.exec(`UPDATE line_load SET arrives_at = $1 WHERE id = $2`, late, loads[3])
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'line_truck', jsonb_build_object('loadId', $2::bigint, 'at', $3::bigint))`, late, loads[3], late.UnixMilli())
	w.waitUntil(comes)
	if n := len(ids(mine(), "onCarrier")); n != 3 {
		t.Errorf("%d loads are on the train, want 3: %+v", n, mine().Items)
	}
	w.waitUntil(p.DepartsAt)
	if l := mine().Items[3]; l.State != "toStop" || l.Carrier != nil || !slices.Equal(w.rail(w.ours).Carriers[0].Trip.Loads, loads[:3]) {
		t.Errorf("the late load = %+v", l)
	}
	w.waitUntil(late.UnixMilli())
	if l := mine().Items[3]; l.State != "inStore" || l.Carrier != nil {
		t.Errorf("the late load in the store = %+v", l)
	}
	w.wantBooksInOrder()
}

// leaves is what somebody wants who has chosen some loads and a departure.
// byHand is for tests in which the player sends the trucks for the last kilometres, see line_go_on.go.
func (w *world) byHand() { w.t.Helper(); w.exec(`UPDATE carrier SET goes_on = false`) }

func leaves(loads []int64, at int64) CarrierOrder { return CarrierOrder{Loads: loads, DepartsAt: &at} }
