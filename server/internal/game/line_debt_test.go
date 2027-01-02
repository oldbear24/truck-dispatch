package game

import (
	"errors"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// halfPaid buys a carrier and pays half of it.
func (w *world) halfPaid(model, stop string) (id int64, h sim.Half) {
	w.t.Helper()
	o := w.offerOf(model)
	id, err := w.AcquireCarrier(w.t.Context(), w.ours, CarrierPurchase{Model: model, How: "half", Name: "Klara", Stop: stop}, o.Half.Now, key(800))
	w.ok(err)
	w.byHand()
	for _, l := range w.Game.lines {
		if m, ok := l.kind.Model(model); ok {
			h = m.Half()
		}
	}
	return id, h
}

func (w *world) owes(id int64) *CarrierDebt {
	w.t.Helper()
	list, err := w.Lines(w.t.Context(), w.ours)
	w.ok(err)
	for _, v := range list {
		for _, c := range v.Carriers {
			if c.ID == id {
				return c.Debt
			}
		}
	}
	w.t.Fatalf("carrier %d is gone", id)
	return nil
}

// All payments come by themselves, and together they are the price and three percent of it, to the cent.
func TestHalfNowAndHalfLater(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	o := w.offerOf("air_1")
	if o.Half != (HalfView{90_000 * sim.Euro, 2_982 * sim.Euro, 7, 32, 5_400 * sim.Euro}) {
		t.Fatalf("half = %+v", o.Half)
	}
	if _, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "air_1", How: "half", Name: "", Stop: "prague-airport"}, o.Price, key(50)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for the whole price: %v", err)
	}
	cash := w.cash()
	id, h := w.halfPaid("air_1", "prague-airport")
	if again, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "air_1", How: "half", Name: "Klara", Stop: "prague-airport"}, o.Half.Now, key(800)); err != nil || again != id || w.cash() != cash-h.Now {
		t.Errorf("bought twice: %d, %v, for %d", again, err, cash-w.cash())
	}
	every := w.Game.clock.Real(7 * 24 * time.Hour)
	d, value := w.owes(id), *w.air().Carriers[0].Value
	if d == nil || d.Payment != h.Payment || d.Left != 32 || d.Missed != 0 || d.Open != 0 || d.Sum != h.Later || d.Waits || d.NextAt != w.clock.now().Add(every).UnixMilli() || d.Back != value-h.Later || d.Short != 0 || value != 162_000*sim.Euro {
		t.Fatalf("debt = %+v, worth %d", d, value)
	}
	if err := w.PayCarrierOff(ctx, w.ours, id, true, 0, key(51)); !errors.Is(err, ErrNoDebt) {
		t.Errorf("late payments that there are not: %v", err)
	}
	if err := w.PayCarrierOff(ctx, w.rival, id, false, d.Sum, key(52)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival pays: %v", err)
	}
	for n := range 32 {
		if n%10 == 4 {
			w.again(LinesOn) // the server starts again now and then
		}
		before := w.cash()
		w.waitUntil(w.owes(id).NextAt)
		if paid := before - w.cash(); n < 31 && paid != h.Payment || paid <= 0 || paid > h.Payment {
			t.Fatalf("payment %d = %d", n+1, paid)
		}
	}
	if d := w.owes(id); d != nil || w.cash() != cash-o.Price*103/100 {
		t.Errorf("in the end %+v, and %d was paid, want %d", d, cash-w.cash(), o.Price*103/100)
	}
	w.waitUntil(w.clock.now().Add(3 * every).UnixMilli())
	if w.cash() != cash-o.Price*103/100 {
		t.Error("somebody goes on paying")
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// Somebody is away for a whole season without any money. Nothing is lost, nothing costs more, and the plane
// only waits until one payment is there.
func TestNobodyLosesAnythingByLatePayments(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	cash := w.cash()
	id, h := w.halfPaid("air_1", "prague-airport")
	gone := w.cash()
	w.gift(w.ours, -gone)
	w.waitUntil(w.owes(id).NextAt)
	if d := w.owes(id); d.Missed != 1 || d.Waits || d.Open != h.Payment || d.Left != 32 {
		t.Fatalf("one late payment = %+v", d)
	}
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`)
	if p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || p.Why == nil || *p.Why != ErrTooExpensive.Error() {
		t.Errorf("with one late payment: %s, %v", asJSON(p.Why), err)
	}
	for range 15 {
		w.waitUntil(w.owes(id).NextAt)
	}
	d := w.owes(id)
	if d.Missed != 16 || !d.Waits || d.Left != 32 || d.Open != 16*h.Payment || w.cash() != 0 || len(w.air().Carriers) != 1 || d.Sum != d.Open+h.Later/2 {
		t.Fatalf("after 16 late payments = %+v", d)
	}
	if n := w.count(`SELECT count(*) FROM news WHERE text LIKE '2 payments for Klara are late%'`); n != 1 || w.count(`SELECT count(*) FROM news WHERE text LIKE '%payments for Klara%'`) != 1 {
		t.Errorf("%d notices", n)
	}
	w.gift(w.ours, gone)
	if p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || p.Why == nil || !strings.Contains(*p.Why, "16 payments for it are late") {
		t.Errorf("it would leave: %+v, %v", p.Why, err)
	}
	if err := w.PayCarrierOff(ctx, w.ours, id, true, d.Open-1, key(50)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("another price: %v", err)
	}
	for range 2 {
		w.ok(w.PayCarrierOff(ctx, w.ours, id, true, d.Open, key(1)))
	}
	if d := w.owes(id); d.Missed != 0 || d.Left != 16 || d.Waits || w.cash() != gone-16*h.Payment {
		t.Errorf("afterwards = %+v with %d", d, w.cash())
	}
	if p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{}); err != nil || p.Why != nil {
		t.Errorf("it still does not leave: %+v, %v", p.Why, err)
	}
	for w.owes(id) != nil {
		w.waitUntil(w.owes(id).NextAt)
	}
	if paid := cash - w.cash(); paid != 180_000*sim.Euro*103/100 {
		t.Errorf("%d in all, want no cent more than without late ones", paid)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// A plane that is on its way when the second payment is late lands as always, and then it waits.
func TestALatePaymentInTheAir(t *testing.T) {
	w := newAir(t, LinesOn)
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.luck = luckIs(false, 0.5)
	id, _ := w.halfPaid("air_1", "prague-airport")
	all := w.cash()
	w.gift(w.ours, -all)
	w.waitUntil(w.owes(id).NextAt)
	second := w.owes(id).NextAt
	w.waitUntil(second - 12*time.Minute.Milliseconds())
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`)
	w.gift(w.ours, 5_000*sim.Euro)
	w.takesOff(id, CarrierOrder{}, 5)
	w.gift(w.ours, -w.cash())
	w.waitUntil(max(second, w.clock.now().UnixMilli()))
	if c := w.air().Carriers[0]; c.Trip == nil || !c.Debt.Waits {
		t.Fatalf("on its way = %+v, %+v", c.Trip, c.Debt)
	}
	if c := w.untilLanding(); *c.Stop != "vienna-airport" || c.Debt.Missed != 2 {
		t.Errorf("after the landing = %+v, %+v", c, c.Debt)
	}
	w.wantBooksInOrder()
}

// The rest at once costs no fee for the time that is left. And a sale pays what is still open.
func TestPayOffAndSell(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	id, h := w.halfPaid("air_1", "prague-airport")
	for range 8 {
		w.waitUntil(w.owes(id).NextAt)
	}
	d, cash := w.owes(id), w.cash()
	if d.Sum != h.Later*24/32 {
		t.Errorf("after 8 of 32, the rest costs %d, want %d", d.Sum, h.Later*24/32)
	}
	for range 2 {
		w.ok(w.PayCarrierOff(ctx, w.ours, id, false, d.Sum, key(1)))
	}
	if w.owes(id) != nil || w.cash() != cash-d.Sum {
		t.Errorf("paid %d, and %+v is left", cash-w.cash(), w.owes(id))
	}
	w.wantLinesFit(ctx)
	w.ok(w.SellCarrier(ctx, w.ours, id, key(2)))

	// Another one is sold in the middle.
	o := w.offerOf("air_0")
	small, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "air_0", How: "half", Name: "", Stop: "prague-airport"}, o.Half.Now, key(3))
	w.ok(err)
	for range 5 {
		w.waitUntil(w.owes(small).NextAt)
	}
	d, cash = w.owes(small), w.cash()
	value := *w.air().Carriers[0].Value
	if d.Back != value-d.Sum || d.Back <= 0 || d.Short != 0 {
		t.Errorf("debt = %+v of %d", d, value)
	}
	// Worth less than that, nobody can get below zero by selling it. Not even ruined parts do that to one that
	// is bought like this, so its price has to be another one for a moment.
	w.exec(`UPDATE carrier SET price = 3000000 WHERE id = $1`, small)
	if r := w.owes(small); r.Back != 0 || r.Short <= 0 {
		t.Errorf("with worn parts: %+v", r)
	}
	if err := w.SellCarrier(ctx, w.ours, small, key(50)); err == nil || !strings.Contains(err.Error(), "are still to pay for it") || w.cash() != cash {
		t.Errorf("sold below zero: %v, %d", err, w.cash()-cash)
	}
	w.exec(`UPDATE carrier SET price = 8500000 WHERE id = $1`, small)
	for range 2 {
		w.ok(w.SellCarrier(ctx, w.ours, small, key(4)))
	}
	if w.cash() != cash+d.Back || w.count(`SELECT count(*) FROM carrier_debt WHERE ended_at IS NULL`) != 0 {
		t.Errorf("it brings %d, want %d", w.cash()-cash, d.Back)
	}
	w.waitUntil(d.NextAt + 1)
	if w.cash() != cash+d.Back {
		t.Error("somebody goes on paying for a plane that is gone")
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// Two servers and a player who clicks wildly: each payment counts once.
func TestPaymentsWithTwoServers(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	cash := w.cash()
	id, h := w.halfPaid("air_1", "prague-airport")
	other, err := New(ctx, w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities, Lines: LinesOn})
	w.ok(err)
	games := []*Game{w.Game, other}
	for n := 0; w.owes(id) != nil; n++ {
		if n > 40 {
			t.Fatal("it never ends")
		}
		d := w.owes(id)
		w.clock.advance(time.Duration(d.NextAt-w.clock.now().UnixMilli()) * time.Millisecond)
		var all sync.WaitGroup
		for i := range 6 {
			all.Go(func() {
				if _, err := games[i%2].ProcessDue(ctx); err != nil {
					t.Error(err)
				}
			})
			if n == 20 { // and somebody pays all of it at the same moment
				all.Go(func() {
					for _, sum := range []sim.Money{d.Sum, h.Later * sim.Money(d.Left-1) / 32} {
						if err := games[i%2].PayCarrierOff(ctx, w.ours, id, false, sum, key(900+i*10+int(sum%7))); err != nil && !errors.Is(err, ErrOtherPrice) && !errors.Is(err, ErrNoDebt) && !errors.Is(err, ErrKeyUsed) {
							t.Error(err)
						}
					}
				})
			}
		}
		all.Wait()
	}
	paid := w.count(`SELECT (paid / 100)::int FROM carrier_debt`)
	if got := cash - w.cash() - h.Now; int64(got/sim.Euro) != int64(paid) || got > h.Later+h.Fee || got < h.Later {
		t.Errorf("%d was paid, and the books say %d", got/sim.Euro, paid)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// The dealer only gives advice to somebody who needs it.
func TestTheDealerGivesAdvice(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	advice := func() map[string]*AdviceView {
		t.Helper()
		d, err := w.CarrierDealerFor(ctx, w.ours)
		w.ok(err)
		list := map[string]*AdviceView{}
		for _, o := range d.Models {
			list[o.ID] = o.Advice
		}
		return list
	}
	var trucks int
	w.scan(&trucks, `SELECT count(*) FROM truck WHERE company_id = $1 AND gone_at IS NULL`, w.ours)
	a := advice()
	if x := a["rail_1"]; trucks >= 6 || x == nil || x.Trucks != trucks || x.Weeks != nil || x.Better != "lease" || *x.BetterWeeks != 7 || a["rail_0"].Better != "trucks" {
		t.Fatalf("with %d trucks: %+v", trucks, a["rail_1"])
	}
	for range 7 - trucks {
		w.has(w.ours, "regional", "prague")
	}
	if a = advice(); a["rail_1"] != nil || a["rail_0"] != nil || a["air_1"] == nil || *a["air_1"].Weeks != 14 || *a["air_1"].BetterWeeks != 6 || a["air_0"] != nil {
		t.Errorf("with seven trucks: %+v, %+v", a["rail_1"], a["air_1"])
	}
	w.halfPaid("air_1", "prague-airport")
	if a = advice(); a["air_1"] != nil || a["river_1"] == nil {
		t.Errorf("with a plane: %+v, %+v", a["air_1"], a["river_1"])
	}
}
