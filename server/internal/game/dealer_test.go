package game

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const paymentEvery = 7 * 24 * time.Hour / 4 // real time at 4x

// earn gives our company money, or takes some.
func (w *world) earn(amount sim.Money) {
	w.t.Helper()
	if err := w.Correct(w.t.Context(), w.ours, amount, "for the test", func(pgx.Tx, Company, sim.Money, sim.Money) error { return nil }); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) acquire(how, model string, k int) int64 {
	w.t.Helper()
	id, err := w.Acquire(w.t.Context(), w.ours, Purchase{model, how, "Rosa"}, key(k))
	if err != nil {
		w.t.Fatal(err)
	}
	return id
}

// view returns one of our vehicles, or nil if the company has it no more.
func (w *world) view(id int64) *TruckView {
	w.t.Helper()
	list, err := w.Trucks(w.t.Context(), w.ours, id)
	if err != nil {
		w.t.Fatal(err)
	}
	if len(list) == 0 {
		return nil
	}
	return &list[0]
}

// wantBooksInOrder checks that no money came from nowhere, and that the balance
// is the sum of all lines.
func (w *world) wantBooksInOrder() {
	w.t.Helper()
	if n := w.count(`SELECT count(*) FROM (SELECT transaction_id FROM ledger_entry GROUP BY transaction_id HAVING sum(amount) <> 0)`); n != 0 {
		w.t.Errorf("%d transactions do not add up", n)
	}
	f, err := w.Finance(w.t.Context(), w.ours)
	if err != nil || f.Balance != w.cash() {
		w.t.Errorf("the statement says %d, %v, and the balance is %d", f.Balance, err, w.cash())
	}
}

// events handles everything that is due.
func (w *world) events() {
	w.t.Helper()
	if _, err := w.ProcessDue(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		var text string
		w.scan(&text, `SELECT string_agg(kind || ': ' || last_error, ', ') FROM game_event WHERE attempts > 0`)
		w.t.Fatalf("%d events failed: %s", n, text)
	}
}

func (w *world) lines(kind string) (list []Transaction) {
	w.t.Helper()
	f, err := w.Finance(w.t.Context(), w.ours)
	if err != nil {
		w.t.Fatal(err)
	}
	for _, line := range f.Transactions {
		if line.Kind == kind {
			list = append(list, line)
		}
	}
	return list
}

func TestBuyAndSell(t *testing.T) {
	w := newWorld(t)
	w.earn(50_000 * sim.Euro)
	model := sim.ModelByID("regional")
	id := w.acquire("buy", "regional", 1)
	k := w.view(id)
	if k == nil || k.Model != "regional" || k.Type != "truck" || k.Name != "Rosa" || k.Number != 2 || *k.CityID != "prague" || *k.PlaceID != w.main("prague") || k.Trip != nil ||
		k.Driver != nil || k.Look.Parts == nil || k.Look.Paint == nil || k.Own == nil || k.Own.IsInherited || k.Own.Lease != nil {
		t.Fatalf("vehicle = %+v", k)
	}
	if got := w.cash(); got != 60_000*sim.Euro-model.Price {
		t.Errorf("balance %d", got)
	}
	if line := w.lines("vehicle"); len(line) != 1 || line[0].Amount != -model.Price || *line[0].Vehicle != "Rosa" || line[0].Parts["vehicles"] != -int(model.Price) {
		t.Errorf("statement = %+v", line)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "kiel"}, keyA); !errors.Is(err, ErrNoDriver) {
		t.Errorf("without a driver: %v", err)
	}
	// Others see what it is, but not how the company has it, or who drives it.
	if list, err := w.Trucks(t.Context(), w.rival, id, 1); err != nil || len(list) != 2 || list[0].Own != nil || list[1].Own != nil || list[0].Driver != nil || list[0].Model != "bozena" || list[1].Model != "regional" {
		t.Errorf("a rival sees %+v, %v", list, err)
	}

	// It drives, and becomes worth less.
	if value := *k.Own.Value; value >= model.Price || value < model.Price*3/4 {
		t.Errorf("worth %d after paying %d", value, model.Price)
	}
	must(t, w.SetDriver(t.Context(), w.ours, id, new(w.driver(w.ours, "prague", 100))))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "kiel"}, keyA))
	if err := w.Sell(t.Context(), w.ours, id, key(2)); !errors.Is(err, ErrBusy) {
		t.Errorf("selling on the road: %v", err)
	}
	w.clock.advance(20 * time.Hour)
	w.events()
	value := *w.view(id).Own.Value
	if value >= *k.Own.Value {
		t.Errorf("worth %d after a trip, and %d before", value, *k.Own.Value)
	}
	before := w.cash()
	must(t, w.Sell(t.Context(), w.ours, id, key(2)))
	must(t, w.Sell(t.Context(), w.ours, id, key(2))) // a double click
	if got := w.cash(); got != before+value || w.view(id) != nil {
		t.Errorf("balance %d after selling for %d with %d in the bank, vehicle %+v", got, value, before, w.view(id))
	}
	if err := w.Sell(t.Context(), w.ours, id, key(3)); !errors.Is(err, ErrNotFound) {
		t.Errorf("selling it again: %v", err)
	}
	for name, err := range map[string]error{
		"dispatch": w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "berlin"}, keyB),
		"driver":   w.SetDriver(t.Context(), w.ours, id, new(int64(1))),
		"look":     w.Decorate(t.Context(), w.ours, id, NewLook{Name: "Ghost"}, key(4)),
		"move":     w.MoveTruck(t.Context(), id, "berlin", "", func(pgx.Tx, TruckMove, string) error { return nil }),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("%s with a sold vehicle: %v", name, err)
		}
	}
	// Its trip stays in the books, and its number is never used again.
	if trips, err := w.FinishedTrips(t.Context(), w.ours); err != nil || len(trips) != 1 || trips[0].TruckName != "Rosa" || trips[0].TruckNumber != 2 {
		t.Errorf("trips = %+v, %v", trips, err)
	}
	if next := w.view(w.acquire("buy", "bozena", 5)); next.Number != 3 {
		t.Errorf("the next vehicle has the number %d", next.Number)
	}
	w.wantBooksInOrder()
}

func must(t *testing.T, err error) {
	t.Helper()
	if err != nil {
		t.Fatal(err)
	}
}

func TestOnePurchaseForOneClick(t *testing.T) {
	w := newWorld(t)
	w.earn(15_000 * sim.Euro) // for one old truck, but not for two
	var wg sync.WaitGroup
	ids, errs := make([]int64, 6), make([]error, 6)
	for i := range ids {
		wg.Go(func() {
			ids[i], errs[i] = w.Acquire(t.Context(), w.ours, Purchase{"bozena", "buy", "Rosa"}, key(1))
		})
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil || slices.Max(ids) != slices.Min(ids) || ids[0] == 0 {
		t.Errorf("ids = %v, %v", ids, err)
	}
	if _, err := w.Acquire(t.Context(), w.ours, Purchase{"bozena", "buy", "Other"}, key(1)); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("the same key for something else: %v", err)
	}
	if _, err := w.Acquire(t.Context(), w.rival, Purchase{"bozena", "buy", "Rosa"}, key(1)); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("the key of another company: %v", err)
	}

	// Two purchases at the same moment that together cost too much.
	w.earn(20_000 * sim.Euro)
	for i := range ids {
		wg.Go(func() {
			_, errs[i] = w.Acquire(t.Context(), w.ours, Purchase{"bozena", "buy", "Rosa"}, key(10+i))
		})
	}
	wg.Wait()
	bought := 0
	for _, err := range errs {
		if err == nil {
			bought++
		} else if !errors.Is(err, ErrTooExpensive) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	if bought != 1 || w.cash() != 5_000*sim.Euro || w.count(`SELECT count(*) FROM truck WHERE company_id = 1`) != 3 {
		t.Errorf("%d purchases, and %d left", bought, w.cash())
	}
	w.wantBooksInOrder()
}

func TestPurchasesThatAreNotPossible(t *testing.T) {
	w := newWorld(t)
	for _, tc := range []struct {
		in   Purchase
		want error
	}{
		{Purchase{"flea", "buy", "Rosa"}, Invalid("choose a vehicle from the list")},
		{Purchase{"curtain", "buy", "Rosa"}, Invalid("choose a vehicle from the list")},
		{Purchase{"", "", ""}, Invalid("the name needs 1 to 24 characters")},
		{Purchase{"regional", "steal", "Rosa"}, Invalid("choose to buy or to lease the vehicle")},
		{Purchase{"heavy", "lease", "Rosa"}, Invalid("this vehicle can only be bought")},
		{Purchase{"regional", "buy", "Rosa"}, ErrTooExpensive},
		{Purchase{"longhaul", "lease", "Rosa"}, ErrTooExpensive},
	} {
		if _, err := w.Acquire(t.Context(), w.ours, tc.in, key(1)); err != tc.want {
			t.Errorf("%+v: %v, want %v", tc.in, err, tc.want)
		}
	}
	// The deposit alone would be possible, but not together with the first payment.
	terms := sim.ModelByID("regional").Terms
	w.earn(terms.Deposit + terms.Payment - 1 - w.cash())
	if _, err := w.Acquire(t.Context(), w.ours, Purchase{"regional", "lease", "Rosa"}, key(1)); !errors.Is(err, ErrTooExpensive) {
		t.Errorf("one cent too little: %v", err)
	}
	if n := w.count(`SELECT count(*) FROM truck`) + w.count(`SELECT count(*) FROM lease`); n != 2 {
		t.Errorf("%d vehicles and leases, want the first two trucks", n)
	}
	w.earn(1)
	w.acquire("lease", "regional", 1)
	if w.cash() != 0 {
		t.Errorf("%d left, want nothing", w.cash())
	}
}

// Whoever loses everything still has what grandfather left.
func TestWhatCannotBeGivenAway(t *testing.T) {
	w := newWorld(t)
	w.earn(100_000 * sim.Euro)
	bought, leased := w.acquire("buy", "bozena", 1), w.acquire("lease", "regional", 2)
	for _, tc := range []struct {
		name string
		do   func(int64, int64, string) error
		id   int64
		want error
	}{
		{"sell the first truck", func(c, id int64, k string) error { return w.Sell(t.Context(), c, id, k) }, 1, ErrInherited},
		{"return the first truck", func(c, id int64, k string) error { return w.Return(t.Context(), c, id, k) }, 1, ErrInherited},
		{"sell a leased one", func(c, id int64, k string) error { return w.Sell(t.Context(), c, id, k) }, leased, ErrLeased},
		{"return a bought one", func(c, id int64, k string) error { return w.Return(t.Context(), c, id, k) }, bought, ErrNotLeased},
		{"sell that of a rival", func(c, id int64, k string) error { return w.Sell(t.Context(), c, id, k) }, 2, ErrNotFound},
		{"return that of nobody", func(c, id int64, k string) error { return w.Return(t.Context(), c, id, k) }, 999, ErrNotFound},
	} {
		cash := w.cash()
		if err := tc.do(w.ours, tc.id, key(9)); !errors.Is(err, tc.want) || w.cash() != cash {
			t.Errorf("%s: %v, want %v", tc.name, err, tc.want)
		}
	}
	if own := w.view(1).Own; !own.IsInherited || own.Value != nil || own.Lease != nil {
		t.Errorf("own = %+v", own)
	}
}

// Selling and sending away at the same moment: one of both happens, and never
// both.
func TestSellingWhileItLeaves(t *testing.T) {
	w := newWorld(t)
	w.earn(1_000_000 * sim.Euro)
	sold, left := 0, 0
	for i := range 12 {
		id := w.has(w.ours, "bozena", "prague")
		before := w.cash()
		var wg sync.WaitGroup
		errs := make([]error, 4)
		freight := w.offer("prague", "berlin", 900*sim.Euro, 10*time.Hour, 48*time.Hour)
		wait := func() { time.Sleep(time.Duration(i) * 4 * time.Millisecond) } // a trip needs longer to start than a sale
		wg.Go(func() { wait(); errs[0] = w.Sell(t.Context(), w.ours, id, key(100+i)) })
		wg.Go(func() { errs[1] = w.Dispatch(t.Context(), w.ours, Order{TruckID: id, FreightID: freight}, key(200+i)) })
		wg.Go(func() { wait(); errs[2] = w.Sell(t.Context(), w.ours, id, key(300+i)) })
		wg.Go(func() { wait(); errs[3] = w.SetDriver(t.Context(), w.ours, id, nil) })
		wg.Wait()
		for n, err := range errs {
			if err != nil && !errors.Is(err, ErrBusy) && !errors.Is(err, ErrNotFound) && !errors.Is(err, ErrNoDriver) {
				t.Errorf("command %d: %v", n, err)
			}
		}
		k := w.view(id)
		isSold, isGone := errs[0] == nil || errs[2] == nil, errs[1] == nil
		if errs[0] == nil && errs[2] == nil || isSold && isGone || isSold != (k == nil) || isGone != (k != nil && k.Trip != nil) || (w.cash() > before) != isSold {
			t.Errorf("errors = %v, vehicle = %+v, balance went from %d to %d", errs, k, before, w.cash())
		}
		if isSold {
			sold++
		}
		if isGone {
			left++
		}
	}
	t.Logf("%d were sold and %d left", sold, left)
	w.wantBooksInOrder()
}

func TestLease(t *testing.T) {
	w := newWorld(t)
	w.earn(20_000 * sim.Euro)
	terms := sim.ModelByID("regional").Terms
	start := w.cash()
	id := w.acquire("lease", "regional", 1)
	if got := start - w.cash(); got != terms.Deposit+terms.Payment {
		t.Errorf("paid %d, want the deposit and the first payment", got)
	}
	began := w.clock.now()
	l := w.view(id).Own.Lease
	if l == nil || l.Payment != terms.Payment || l.Deposit != terms.Deposit || l.Missed != 0 || l.NextAt != began.Add(paymentEvery).UnixMilli() || w.view(id).Own.Value != nil {
		t.Fatalf("lease = %+v", l)
	}
	var told []int64
	w.OnTruckChange = func(id int64) { t.Errorf("everybody hears about truck %d", id) }
	w.OnNextChange = func(company, id int64) { told = append(told, id) }
	w.clock.advance(paymentEvery - time.Second)
	w.events()
	if n := len(w.lines("lease")); n != 1 {
		t.Fatalf("%d payments before the second one is due", n)
	}
	w.clock.advance(time.Second)
	w.events()
	w.clock.advance(2*paymentEvery + time.Hour) // the server was down
	w.events()
	paid := w.lines("lease")
	if len(paid) != 4 || start-w.cash() != terms.Deposit+4*terms.Payment || !slices.Equal(told, []int64{id, id, id}) {
		t.Errorf("payments = %+v, told = %v", paid, told)
	}
	for i, line := range slices.Backward(paid) {
		if at := began.Add(time.Duration(3-i) * paymentEvery).UnixMilli(); line.At != at || line.Amount != -terms.Payment || *line.Vehicle != "Rosa" || line.Reason != nil {
			t.Errorf("payment %+v, want it at %d", line, at)
		}
	}
	// Events can come twice.
	cash := w.cash()
	w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'lease_due'`)
	w.events()
	if w.cash() != cash {
		t.Errorf("a payment was taken twice, %d instead of %d", w.cash(), cash)
	}

	w.OnTruckChange, w.OnNextChange = func(int64) {}, func(int64, int64) {}
	must(t, w.Return(t.Context(), w.ours, id, key(2)))
	must(t, w.Return(t.Context(), w.ours, id, key(2)))
	if got := w.cash() - cash; got != terms.Deposit || w.view(id) != nil {
		t.Errorf("%d came back, want the deposit of %d", got, terms.Deposit)
	}
	w.clock.advance(3 * paymentEvery)
	w.events()
	if w.cash() != cash+terms.Deposit {
		t.Error("the company still pays for a vehicle that it gave back")
	}
	w.wantBooksInOrder()
}

func TestMissedPaymentsEndALease(t *testing.T) {
	w := newWorld(t)
	w.earn(20_000 * sim.Euro)
	terms := sim.ModelByID("regional").Terms
	id := w.acquire("lease", "regional", 1)
	driver := w.driver(w.ours, "prague", 100)
	must(t, w.SetDriver(t.Context(), w.ours, id, &driver))
	w.earn(-sim.Overdraft + terms.Payment - w.cash()) // enough for exactly one more
	w.clock.advance(paymentEvery)
	w.events()
	if w.cash() != -sim.Overdraft || w.view(id).Own.Lease.Missed != 0 {
		t.Fatalf("balance %d, lease %+v", w.cash(), w.view(id).Own.Lease)
	}
	w.clock.advance(paymentEvery)
	w.events()
	if w.cash() != -sim.Overdraft || w.view(id).Own.Lease.Missed != 1 {
		t.Fatalf("balance %d, lease %+v, want a missed payment", w.cash(), w.view(id).Own.Lease)
	}
	w.clock.advance(paymentEvery)
	w.events()
	if back := w.cash() + sim.Overdraft; back != terms.Deposit-2*terms.Payment || w.view(id) != nil {
		t.Errorf("%d came back, vehicle %+v", back, w.view(id))
	}
	line := w.lines("deposit")[0]
	if line.Reason == nil || !strings.Contains(*line.Reason, "2 payments") || line.Parts["deposits"] != int(terms.Deposit) || line.Parts["lease"] != -2*int(terms.Payment) {
		t.Errorf("statement = %+v", line)
	}
	news, err := w.News(t.Context(), w.ours)
	if err != nil || len(news) != 1 || !news[0].Personal || news[0].Text !=
		"Rosa (Vltan Rovina) went back to the dealer, because 2 payments in a row were missed. The deposit paid the missed 1,200 EUR, and 9,800 EUR of it came back to you." {
		t.Errorf("news = %+v, %v", news, err)
	}
	if people := w.people(); people.find(driver).VehicleID != nil || *people.find(driver).City != "prague" {
		t.Errorf("driver = %+v", people.find(driver))
	}
	w.clock.advance(5 * paymentEvery)
	w.events()
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'lease_due' AND done_at IS NULL`); n != 0 {
		t.Errorf("%d payments still to come", n)
	}
	w.wantBooksInOrder()
}

// A payment that was missed is not a present: it is due with the next one.
func TestMissedPaymentIsMadeUp(t *testing.T) {
	w := newWorld(t)
	w.earn(20_000 * sim.Euro)
	terms := sim.ModelByID("regional").Terms
	id := w.acquire("lease", "regional", 1)
	w.earn(-sim.Overdraft - w.cash())
	w.clock.advance(paymentEvery)
	w.events()
	w.earn(terms.Payment) // for one of the two
	w.clock.advance(paymentEvery)
	w.events()
	if w.cash() != -sim.Overdraft || w.view(id) == nil || w.view(id).Own.Lease.Missed != 1 {
		t.Fatalf("balance %d, vehicle %+v, want one payment made and one missed", w.cash(), w.view(id))
	}
	w.earn(10_000 * sim.Euro)
	w.clock.advance(paymentEvery)
	w.events()
	if got := 10_000*sim.Euro - sim.Overdraft - w.cash(); got != 2*terms.Payment || w.view(id).Own.Lease.Missed != 0 {
		t.Errorf("paid %d, want two payments, lease %+v", got, w.view(id).Own.Lease)
	}
	// Whoever gives it back in the meantime pays with the deposit.
	w.earn(-sim.Overdraft - w.cash())
	w.clock.advance(paymentEvery)
	w.events()
	must(t, w.Return(t.Context(), w.ours, id, key(2)))
	if got := w.cash() + sim.Overdraft; got != terms.Deposit-terms.Payment {
		t.Errorf("%d came back, want the deposit less one payment", got)
	}
	w.wantBooksInOrder()
}

// A vehicle that has to go back finishes its trip and its next load first, and
// gets no other one.
func TestLeaseEndsAfterTheTrip(t *testing.T) {
	w := newWorld(t)
	w.earn(20_000 * sim.Euro)
	id := w.acquire("lease", "regional", 1)
	must(t, w.SetDriver(t.Context(), w.ours, id, new(w.driver(w.ours, "prague", 100))))
	w.earn(-sim.Overdraft - w.cash())
	w.clock.advance(paymentEvery)
	w.events()
	w.clock.advance(paymentEvery - time.Hour)
	w.events()
	first := w.offer("prague", "berlin", 1, 10*time.Hour, 30*24*time.Hour) // no money for a payment
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, FreightID: first}, keyA))
	next := w.offer("berlin", "kiel", 1, 10*time.Hour, 30*24*time.Hour)
	must(t, w.Book(t.Context(), w.ours, id, next, keyB))
	w.clock.advance(time.Hour)
	w.events()
	k := w.view(id)
	if k == nil || k.Trip == nil || k.Trip.To != "berlin" || k.Next == nil || k.Own.Lease.Missed != 2 {
		t.Fatalf("vehicle = %+v", k)
	}
	w.clock.advance(4 * time.Hour)
	w.events()
	if k = w.view(id); k == nil || k.Trip == nil || k.Trip.To != "kiel" {
		t.Fatalf("vehicle = %+v, want it on its next trip", k)
	}
	other := w.offer("kiel", "berlin", 900*sim.Euro, 100*time.Hour, 30*24*time.Hour)
	if err := w.Book(t.Context(), w.ours, id, other, key(5)); !errors.Is(err, ErrLeaves) {
		t.Errorf("one more load: %v", err)
	}
	w.clock.advance(8 * time.Hour)
	w.events()
	if w.view(id) != nil || len(w.lines("deposit")) != 2 {
		t.Errorf("vehicle = %+v, want it back at the dealer", w.view(id))
	}
	if trips, err := w.FinishedTrips(t.Context(), w.ours); err != nil || len(trips) != 2 {
		t.Errorf("trips = %+v, %v", trips, err)
	}
	w.wantBooksInOrder()
}

// The end of a lease, the player who gives the vehicle back, and one who sends it
// away, all at the same moment. The deposit comes back once, and nobody waits for
// ever.
func TestEndOfALeaseFromAllSides(t *testing.T) {
	w := newWorld(t)
	terms := sim.ModelByID("regional").Terms
	ends := map[string]int{}
	for i := range 10 {
		w.earn(20_000*sim.Euro - w.cash())
		id := w.acquire("lease", "regional", 100+i)
		must(t, w.SetDriver(t.Context(), w.ours, id, new(w.driver(w.ours, "prague", 100))))
		w.earn(-sim.Overdraft - w.cash())
		w.clock.advance(paymentEvery)
		w.events()
		w.clock.advance(paymentEvery)
		freight := w.offer("prague", "berlin", 900*sim.Euro, 100*time.Hour, 200*time.Hour)
		before := len(w.lines("deposit"))
		var wg sync.WaitGroup
		var returned, sent error
		wg.Go(func() {
			time.Sleep(time.Duration(i%4) * 5 * time.Millisecond)
			if _, err := w.ProcessDue(t.Context()); err != nil {
				t.Error(err)
			}
		})
		wg.Go(func() {
			time.Sleep(time.Duration(i%3) * 5 * time.Millisecond)
			returned = w.Return(t.Context(), w.ours, id, key(200+i))
		})
		wg.Go(func() { sent = w.Dispatch(t.Context(), w.ours, Order{TruckID: id, FreightID: freight}, key(300+i)) })
		wg.Wait()
		w.events()
		deposits := w.lines("deposit")
		switch {
		case sent == nil:
			ends["on the road"]++
			if returned == nil || len(deposits) != before || w.view(id) == nil || w.view(id).Own.Lease.Missed != 2 {
				t.Errorf("returned: %v, vehicle = %+v", returned, w.view(id))
			}
			w.clock.advance(8 * time.Hour)
			w.events()
			deposits = w.lines("deposit")
		case returned == nil:
			ends["given back"]++
		default:
			ends["taken away"]++
		}
		for _, err := range []error{returned, sent} {
			if err != nil && !errors.Is(err, ErrBusy) && !errors.Is(err, ErrNotFound) {
				t.Errorf("unexpected error: %v", err)
			}
		}
		if len(deposits) != before+1 || w.view(id) != nil || deposits[0].Amount != terms.Deposit-2*terms.Payment && deposits[0].Amount != terms.Deposit-terms.Payment {
			t.Errorf("%d new deposits, %+v, vehicle = %+v", len(deposits)-before, deposits[0], w.view(id))
		}
	}
	t.Logf("ends = %v", ends)
	w.wantBooksInOrder()
}

// Somebody is away for years with leased vehicles. The debt stays small, and
// what grandfather left can still earn money.
func TestLongAbsence(t *testing.T) {
	w := newWorld(t)
	w.earn(60_000 * sim.Euro)
	var leased []int64
	for i, m := range []string{"regional", "longhaul", "van"} {
		leased = append(leased, w.acquire("lease", m, i))
	}
	owner := w.people().Drivers[0]
	must(t, w.SetDriver(t.Context(), w.ours, leased[0], &owner.ID))
	w.earn(3_000*sim.Euro - w.cash())
	lowest := w.cash()
	for week := 0; w.count(`SELECT count(*) FROM lease`) > 0 && week < 200; week += 2 { // the deposits pay for the van for some time
		w.clock.advance(14 * 24 * time.Hour)
		w.events()
		lowest = min(lowest, w.cash())
	}
	if lowest < -sim.Overdraft || w.count(`SELECT count(*) FROM lease`) != 0 || w.count(`SELECT count(*) FROM truck WHERE company_id = 1 AND gone_at IS NULL`) != 1 {
		t.Errorf("the lowest balance was %d, and %d leases are left", lowest, w.count(`SELECT count(*) FROM lease`))
	}

	// With debts, the player gets into the old truck and takes a load.
	w.earn(-5_000*sim.Euro - w.cash())
	freight := w.offer("prague", "berlin", 900*sim.Euro, 100*time.Hour, 200*time.Hour)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: freight}, keyA); !errors.Is(err, ErrNoDriver) {
		t.Fatalf("nobody drives it, but: %v", err)
	}
	must(t, w.SetDriver(t.Context(), w.ours, 1, &owner.ID))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: freight}, keyA))
	w.clock.advance(20 * time.Hour)
	w.events()
	if w.cash() <= -5_000*sim.Euro {
		t.Errorf("balance %d, want some money from the load", w.cash())
	}
	w.wantBooksInOrder()
}

// Two empty trips count together, so that several trucks cannot take a company
// far below zero.
func TestEmptyTripsCountTogether(t *testing.T) {
	w := newWorld(t)
	ids := []int64{1}
	for range 5 {
		ids = append(ids, w.anotherTruck("prague"))
	}
	w.earn(-1_000*sim.Euro - w.cash())
	var wg sync.WaitGroup
	errs := make([]error, 6)
	for i, id := range ids {
		wg.Go(func() { errs[i] = w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "kiel"}, key(i)) })
	}
	wg.Wait()
	left := 0
	for _, err := range errs {
		if err == nil {
			left++
		} else if !errors.Is(err, ErrNoMoney) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	w.clock.advance(20 * time.Hour)
	w.events()
	if left != 1 || w.cash() < -sim.Overdraft {
		t.Errorf("%d empty trips, and then %d in the bank", left, w.cash())
	}
}

// New work waits where a new vehicle stands.
func TestNewVanFindsWork(t *testing.T) {
	w := newVanWorld(t)
	w.exec(`DELETE FROM freight WHERE vehicle = 'van'`)
	w.acquire("lease", "van", 1)
	w.wantErrandAt(w.main("prague"))
	w.exec(`DELETE FROM freight`)
	w.earn(20_000 * sim.Euro)
	w.acquire("buy", "bozena", 2)
	if n := w.count(`SELECT count(*) FROM freight WHERE from_city = 'prague' AND vehicle = 'truck'`); n == 0 {
		t.Error("no load waits for the new truck")
	}
}

// Whatever somebody does with the dealer and with people, in any order, it
// brings no money.
func TestNothingToEarnWithoutDriving(t *testing.T) {
	w := newWorld(t)
	w.earn(200_000*sim.Euro - w.cash())
	seed := rand.Uint64()
	rng := rand.New(rand.NewPCG(seed, 0))
	most := w.cash()
	models := []string{"bozena", "regional", "longhaul", "heavy", "van"}
	kinds := map[string]int{}
	for i := range 150 {
		var vehicles, drivers, applicants []int64
		list, err := w.Trucks(t.Context(), w.ours)
		must(t, err)
		for _, k := range list {
			if k.CompanyID == w.ours {
				vehicles = append(vehicles, k.ID)
			}
		}
		people := w.people()
		for _, d := range people.Drivers {
			drivers = append(drivers, d.ID)
		}
		for _, a := range people.Applicants {
			applicants = append(applicants, a.ID)
		}
		one := func(ids []int64) int64 {
			if len(ids) == 0 {
				return 0
			}
			return ids[rng.IntN(len(ids))]
		}
		trailers, err := w.Trailers(t.Context(), w.ours)
		must(t, err)
		var yard []int64
		for _, r := range trailers {
			yard = append(yard, r.ID)
		}
		var what string
		switch rng.IntN(13) {
		case 0:
			what = "buy"
			_, err = w.Acquire(t.Context(), w.ours, Purchase{models[rng.IntN(len(models))], "buy", "Rosa"}, key(i))
		case 1, 2:
			what = "lease"
			_, err = w.Acquire(t.Context(), w.ours, Purchase{models[rng.IntN(len(models))], "lease", "Rosa"}, key(i))
		case 3:
			what, err = "sell", w.Sell(t.Context(), w.ours, one(vehicles), key(i))
		case 4:
			what, err = "return", w.Return(t.Context(), w.ours, one(vehicles), key(i))
		case 5:
			what, err = "driver", w.SetDriver(t.Context(), w.ours, one(vehicles), new(one(drivers)))
		case 6:
			what, err = "advert", w.Advertise(t.Context(), w.ours, key(i))
		case 7:
			what = "hire"
			_, err = w.Hire(t.Context(), w.ours, one(applicants), key(i))
		case 8:
			what, err = "dismiss", w.Dismiss(t.Context(), w.ours, one(drivers), key(i))
		case 9, 10:
			how := []string{"buy", "lease"}[rng.IntN(2)]
			what = how + " trailer"
			_, err = w.AcquireTrailer(t.Context(), w.ours, TrailerPurchase{sim.Trailers[rng.IntN(len(sim.Trailers))].Kind, how}, key(i))
		case 11:
			what, err = "sell trailer", w.SellTrailer(t.Context(), w.ours, one(yard), key(i))
		case 12:
			what, err = "return trailer", w.ReturnTrailer(t.Context(), w.ours, one(yard), key(i))
		}
		if err == nil {
			kinds[what]++
		} else if isUnexpected(err) {
			t.Fatalf("seed %d, step %d, %s: %v", seed, i, what, err)
		}
		if rng.IntN(3) == 0 {
			w.clock.advance(time.Duration(rng.IntN(40)) * time.Hour)
			w.events()
		}
		// What the company would have if it gave everything back.
		worth := w.cash()
		list, err = w.Trucks(t.Context(), w.ours)
		must(t, err)
		for _, k := range list {
			if k.Own == nil {
				continue
			}
			if k.Own.Value != nil {
				worth += *k.Own.Value
			}
			if l := k.Own.Lease; l != nil {
				worth += l.Deposit - sim.Money(l.Missed)*l.Payment
			}
		}
		if trailers, err = w.Trailers(t.Context(), w.ours); err != nil {
			t.Fatal(err)
		}
		for _, r := range trailers {
			if r.Value != nil {
				worth += *r.Value
			}
			if l := r.Lease; l != nil {
				worth += l.Deposit - sim.Money(l.Missed)*l.Payment
			}
		}
		if worth > most {
			t.Fatalf("seed %d, step %d: %s made %d out of %d", seed, i, what, worth, most)
		}
		most = worth
	}
	t.Logf("seed %d: %v, and %d EUR are left", seed, kinds, w.cash()/sim.Euro)
	w.wantBooksInOrder()
}

func isUnexpected(err error) bool {
	if _, ok := errors.AsType[Invalid](err); ok {
		return false
	}
	for _, known := range []error{ErrNotFound, ErrTooExpensive, ErrInherited, ErrLeased, ErrNotLeased, ErrDriverStays, ErrManyDrivers, ErrStillWaiting, ErrApplicant, ErrBusy,
		ErrTrailerOfTruck, ErrTrailerBusy, ErrTrailerAway, ErrWrongTrailer} {
		if errors.Is(err, known) {
			return false
		}
	}
	return true
}

func TestDealer(t *testing.T) {
	w := newWholeWorld(t)
	d := w.Dealer()
	var ids []string
	for _, m := range d.Models {
		ids = append(ids, m.ID)
		if m.Price <= 0 || m.ValueAfterYear <= 0 || m.ValueAfterYear >= m.Price || m.LitresPer100Km <= 0 || m.UpkeepPerKm <= 0 || m.IsUsed != (m.ID == "bozena") || (m.Lease == nil) != (m.ID == "bozena" || m.ID == "heavy") {
			t.Errorf("%+v", m)
		}
	}
	if got := fmt.Sprint(ids); got != "[bozena regional longhaul heavy van]" {
		t.Errorf("models = %s", got)
	}
	// The page needs exactly this to help somebody decide.
	if len(d.Trailers) != 4 || d.Trailers[0].Kind != sim.Curtain || d.Trailers[0].Cargo == nil || len(d.Trailers[0].Cargo) != 0 {
		t.Fatalf("trailers = %+v", d.Trailers)
	}
	for _, x := range d.Trailers[1:] {
		if x.Price <= x.ValueAfterYear || x.ValueAfterYear <= 0 || x.Lease.Deposit <= 0 || (x.ExtraFuelPercent > 0) != (x.Kind == sim.Reefer) || len(x.Cargo) < 2 {
			t.Errorf("%+v", x)
		}
		for _, c := range x.Cargo {
			if len(c.Cities) < 2 || sim.CargoByID(c.ID).Trailer != x.Kind {
				t.Errorf("%s has %+v", x.Kind, c)
			}
		}
	}
	coal, salt := d.Trailers[2].Cargo[1], d.Trailers[2].Cargo[3]
	if coal.ID != "coal" || coal.Season != nil || !slices.Equal(coal.Cities, []string{"katowice", "ostrava"}) || salt.ID != "salt" || *salt.Season != sim.Winter {
		t.Errorf("coal and salt = %+v and %+v", coal, salt)
	}
	if m := d.Models[1]; m.LitresPer100Km != 26 || m.UpkeepPerKm != 4 || *m.Lease != (LeaseView{11_000 * sim.Euro, 600 * sim.Euro, 7}) {
		t.Errorf("%+v", m)
	}
}
