package game

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/houses"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

// flat returns the own home of our player.
func (w *world) flat() HomeView {
	w.t.Helper()
	v, err := w.Home(w.t.Context(), w.ours)
	must(w.t, err)
	return v
}

func (w *world) wage(amount sim.Money, k int) {
	w.t.Helper()
	must(w.t, w.SetWage(w.t.Context(), w.ours, amount, key(k)))
}

// looksIn is what the page does once a minute while the player has it open.
func (w *world) looksIn() {
	w.t.Helper()
	w.exec(`INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('ours', 'x', $1, now()) ON CONFLICT DO NOTHING`, w.ours)
	w.exec(`INSERT INTO presence (account_id, seen_at) SELECT id, $1 FROM account WHERE username = 'ours' ON CONFLICT (account_id) DO UPDATE SET seen_at = $1`, w.clock.now())
	must(w.t, w.PlayerIsHere(w.t.Context(), w.ours))
}

// onlyMoney leaves only the events that book something, because a long time with all of them is slow.
func (w *world) onlyMoney() {
	w.t.Helper()
	w.exec(`DELETE FROM game_event WHERE NOT kind = ANY ($1) AND done_at IS NULL`, []string{homeWage, leaseDue, yardBill, dispatcherWage, lineLease, lineDebt})
}

// bestThing is the one of a kind with a level.
func bestThing(kind string, level int) string {
	return map[string][]string{"bed": {"bed-pallets", "bed-simple", "bed-wide", "bed-good"}, "desk": {"", "desk-board", "desk-wood", "desk-office"},
		"kitchen": {"kitchen-plate", "kitchen-simple", "kitchen-wood", "kitchen-large"}}[kind][level]
}

// furnish puts things into the flat without any money.
func (w *world) furnish(look catalogue.HomeLook) {
	w.t.Helper()
	w.exec(`UPDATE home SET look = $2 WHERE company_id = $1`, w.ours, look)
}

func TestEverybodyHasAFlat(t *testing.T) {
	w := newWorld(t)
	v := w.flat()
	if v.Kind != "small_flat" || v.City != "prague" || len(v.Look) != 0 || v.Money != 0 || v.Wage.Amount != 0 || v.Wage.NextAt != nil || v.Wage.Waits != nil || len(v.Statement) != 0 {
		t.Errorf("the flat of a new company = %+v", v)
	}
	if v.Address == nil {
		t.Fatal("the flat has no address")
	}
	site, _ := sites.ByID(w.home().Site.ID)
	km := math.Hypot((v.Address.Lon-site.Lon)*math.Cos(site.Lat*math.Pi/180), v.Address.Lat-site.Lat) * 111.2
	if house, ok := houses.ByID(v.Address.ID); !ok || house.City != "prague" || km > 12 {
		t.Errorf("the flat is at %+v, %.1f km from the yard", v.Address, km)
	}
	if len(v.Memories.Letters) == 0 || v.Memories.Postcards == nil || v.Memories.Sights == nil || v.Memories.Badges == nil {
		t.Errorf("memories = %+v", v.Memories)
	}
	if m := v.Memories.Models; len(m) != 1 || m[0].Kind != "truck" || m[0].Model != w.truck().Model {
		t.Errorf("models = %+v", m)
	}
	if other, err := w.Home(t.Context(), w.rival); err != nil || other.City != "hamburg" || other.Address == nil {
		t.Errorf("the flat of the rival = %+v, %v", other, err)
	}

	// An old world has companies, but neither flats nor houses. A yard that moves leaves the flat where it is.
	w.exec(`DELETE FROM home`)
	w.start(w.db)
	if again := w.flat(); again.Address == nil || *again.Address != *v.Address {
		t.Errorf("the flat of an old company is at %+v, want %+v as for a new one", again.Address, v.Address)
	}
	free, err := w.FreeSites(t.Context(), "prague")
	must(t, err)
	w.earn(100_000 * sim.Euro)
	must(t, w.MoveYard(t.Context(), w.ours, w.home().ID, free[len(free)-1].ID, key(1)))
	w.start(w.db)
	if again := w.flat(); *again.Address != *v.Address {
		t.Errorf("the flat went with the yard to %+v", again.Address)
	}
}

func TestOwnWage(t *testing.T) {
	w := newWorld(t)
	for _, amount := range []sim.Money{-50 * sim.Euro, 49 * sim.Euro, sim.MostWage + sim.WageStep, 1} {
		if err := w.SetWage(t.Context(), w.ours, amount, key(1)); !errors.As(err, new(Invalid)) {
			t.Errorf("a wage of %d: %v", amount, err)
		}
	}
	before := w.cash()
	w.wage(500*sim.Euro, 2)
	w.wage(500*sim.Euro, 2) // the same click again
	first := w.clock.now().Add(paymentEvery)
	if v := w.flat().Wage; v.Amount != 500*sim.Euro || v.NextAt == nil || *v.NextAt != first.UnixMilli() || v.Keeps != sim.WageReserve || v.Balance != before || w.cash() != before {
		t.Errorf("the wage is %+v, want the first one at %v", v, first)
	}
	w.wage(300*sim.Euro, 3) // less, and the day stays
	w.passGame(6 * day)
	w.looksIn()
	w.wage(200*sim.Euro, 4)
	w.passGame(day)
	if v := w.flat(); v.Money != 0 || w.cash() != before || v.Wage.Ready != 200*sim.Euro || *v.Wage.NextAt != first.Add(paymentEvery).UnixMilli() {
		t.Errorf("with the first bill: %+v", v)
	}
	w.looksIn()
	w.looksIn()
	v := w.flat()
	if v.Money != 200*sim.Euro || w.cash() != before-200*sim.Euro || v.Wage.Ready != 0 || len(v.Statement) != 1 || v.Statement[0].Kind != "wage" || v.Statement[0].Amount != 200*sim.Euro || v.Wage.LastWeek != 0 {
		t.Errorf("after the first wage: %+v, and %d in the bank", v, w.cash())
	}
	if l := w.lines("own_wage"); len(l) != 1 || l[0].Amount != -200*sim.Euro || l[0].Parts["private"] != -200*100 {
		t.Errorf("the bank says %+v", l)
	}

	// Each wage is as large as it was at its bill.
	w.passGame(7 * day)
	w.wage(100*sim.Euro, 5)
	w.passGame(7 * day)
	w.wage(0, 6)
	w.passGame(21 * day)
	if v := w.flat(); v.Money != 200*sim.Euro || v.Wage.Ready != 300*sim.Euro || v.Wage.NextAt != nil || v.Wage.Amount != 0 {
		t.Errorf("without a wage: %+v", v)
	}
	w.looksIn()
	if v := w.flat(); v.Money != 500*sim.Euro || v.Wage.Ready != 0 || v.Statement[0].Amount != 100*sim.Euro || v.Statement[1].Amount != 200*sim.Euro {
		t.Errorf("after the next look: %+v", v)
	}
	w.wage(100*sim.Euro, 7) // an event from before may not count
	w.passGame(7 * day)
	w.looksIn()
	if v := w.flat(); v.Money != 600*sim.Euro {
		t.Errorf("with a wage again: %+v", v)
	}
	w.wantBooksInOrder()
}

// Many devices at the same moment, on two servers.
func TestWageIsPaidOnce(t *testing.T) {
	w := newWorld(t)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	before := w.cash()
	w.wage(200*sim.Euro, 1)
	w.passGame(14 * day)
	var wg sync.WaitGroup
	errs := make([]error, 12)
	for i := range errs {
		wg.Go(func() { errs[i] = []*Game{w.Game, other}[i%2].PlayerIsHere(t.Context(), w.ours) })
	}
	wg.Wait()
	must(t, errors.Join(errs...))
	if v := w.flat(); v.Money != 400*sim.Euro || w.cash() != before-400*sim.Euro || len(v.Statement) != 2 {
		t.Errorf("two wages with many looks: %+v", v)
	}
	w.wantBooksInOrder()
}

// The first wage comes together with the next bill of the buildings.
func TestWageComesWithTheBill(t *testing.T) {
	w := newWorld(t)
	w.stands(1, sim.Wash, 1)
	w.passGame(3 * day)
	w.wage(100*sim.Euro, 1)
	if got, want := *w.flat().Wage.NextAt, w.home().Books.NextAt; got != want {
		t.Errorf("the wage comes at %d, want %d with the bill", got, want)
	}
	w.passGame(4 * day)
	w.looksIn()
	if v := w.flat(); v.Money != 100*sim.Euro || *v.Wage.NextAt != w.home().Books.NextAt {
		t.Errorf("after the bill: %+v", v)
	}
}

func TestWageWaitsForMoney(t *testing.T) {
	w := newWorld(t)
	w.earn(20_000 * sim.Euro)
	w.acquire("lease", "regional", 1)
	w.onlyMoney()
	w.wage(1_000*sim.Euro, 2)
	v := w.flat().Wage
	if v.Due.Leases == 0 || v.Keeps != v.Due.Leases+sim.WageReserve || v.Days != 120 {
		t.Fatalf("wage = %+v", v)
	}
	told := `SELECT count(*) FROM news WHERE company_id = 1 AND text LIKE 'There was no own wage%'`
	bill := func(missing sim.Money) {
		t.Helper()
		w.passGame(7 * day)
		v := w.flat().Wage
		w.earn(v.Keeps + v.Ready - v.Balance - missing)
		w.looksIn()
	}
	wants := func(money sim.Money, waits string, times int) {
		t.Helper()
		v, got := w.flat(), ""
		if v.Wage.Waits != nil {
			got = *v.Wage.Waits
		}
		if v.Money != money || got != waits || v.Wage.Ready != 0 || w.count(told) != times {
			t.Errorf("%d private, waits for %q, told %d times, want %d, %q and %d: %+v", v.Money, got, w.count(told), money, waits, times, v.Wage)
		}
	}
	bill(1) // one cent is missing
	wants(0, "money", 1)
	w.earn(10_000 * sim.Euro)
	w.looksIn() // it is not owed
	wants(0, "money", 1)
	bill(1)
	wants(0, "money", 1)
	bill(0)
	wants(1_000*sim.Euro, "", 1)

	// Two lie ready, and there is only enough for one.
	w.passGame(7 * day)
	bill(1)
	wants(2_000*sim.Euro, "money", 2)
	w.wantBooksInOrder()
}

// The company keeps just what it really has to pay in that time.
func TestDueIsWhatComes(t *testing.T) {
	for name, prepare := range map[string]func(w *world){
		"a leased truck":       func(w *world) { w.acquire("lease", "regional", 1) },
		"two and a dispatcher": func(w *world) { w.acquire("lease", "regional", 1); w.acquire("lease", "longhaul", 2); w.hire(3) },
		"buildings": func(w *world) {
			w.stands(1, sim.Office, 2)
			w.stands(2, sim.Workshop, 1)
			w.acquire("lease", "regional", 1)
		},
		"buildings that earn": func(w *world) { w.stands(1, sim.Depot, 1); w.acquire("lease", "regional", 1) },
	} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t)
			w.earn(200_000 * sim.Euro)
			prepare(w)
			w.looksIn()
			w.passGame(3 * day)
			w.looksIn()
			w.onlyMoney()
			due, cash := w.flat().Wage.Due, w.cash()
			for range sim.WageKeeps {
				w.passGame(day)
				w.looksIn()
			}
			paid := cash - w.cash()
			if name == "buildings that earn" {
				paid += 17 * (earns(sim.Depot, 1) - costs(sim.Depot, 1)) // what they bring does not count
			}
			if got := due.sum(); got != paid || got == 0 {
				t.Errorf("%+v is due, and %d was paid", due, paid)
			}
		})
	}
}

// What was once because of a long absence ends with the next bill.
func TestWageAfterAnAbsence(t *testing.T) {
	w := newWorld(t)
	w.earn(100_000 * sim.Euro)
	w.looksIn()
	w.wage(500*sim.Euro, 1)
	w.onlyMoney()
	wants := func(money sim.Money, waits string, times int) {
		t.Helper()
		v, got := w.flat(), ""
		if v.Wage.Waits != nil {
			got = *v.Wage.Waits
		}
		if n := w.count(`SELECT count(*) FROM news WHERE text LIKE 'There was no own wage%'`); v.Money != money || got != waits || n != times {
			t.Errorf("%d private, waits for %q, told %d times, want %d, %q and %d", v.Money, got, n, money, waits, times)
		}
	}
	for range 60 {
		w.passGame(day)
	}
	w.looksIn()
	wants(2_000*sim.Euro, "away", 0)
	w.passGame(7 * day)
	w.looksIn()
	wants(2_500*sim.Euro, "", 0)
	w.earn(1_500*sim.Euro - w.cash())
	w.passGame(7 * day)
	w.looksIn()
	wants(2_500*sim.Euro, "money", 1)
	w.passGame(7 * day)
	w.looksIn()
	wants(2_500*sim.Euro, "money", 1)
	w.earn(10_000 * sim.Euro)
	w.passGame(7 * day)
	w.looksIn()
	wants(3_000*sim.Euro, "", 1)
}

// What trips cost is only booked when they are over. The company keeps the money for all of them, whatever they bring.
func TestWageLeavesMoneyForTheTrips(t *testing.T) {
	w := newWorld(t)
	w.earn(30_000 * sim.Euro)
	w.looksIn()
	w.wage(2_000*sim.Euro, 1)
	w.passGame(7 * day)
	var costs sim.Money
	send := func(o Order, k int) {
		costs += w.quote(o).Costs.Total()
		if o.Next {
			must(t, w.BookAsSeen(t.Context(), w.ours, o, key(k)))
		} else {
			must(t, w.Dispatch(t.Context(), w.ours, o, key(k)))
		}
	}
	for i := range 6 {
		send(Order{TruckID: w.has(w.ours, "longhaul", "kiel"), To: "prague"}, 100+i)
	}
	if v := w.flat().Wage; v.Due.Trips != costs || costs == 0 {
		t.Errorf("for six empty trips, the company keeps %+v, want %d", v, costs)
	}
	send(Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, 100*time.Hour, 100*time.Hour)}, 99)
	send(next(w.offer("hamburg", "prague", 300*sim.Euro, 200*time.Hour, 200*time.Hour)), 98)
	v := w.flat().Wage
	if v.Due.Trips != costs || v.Keeps != costs+sim.WageReserve {
		t.Errorf("for eight trips, the company keeps %+v, want %d", v, costs)
	}
	w.earn(v.Keeps + v.Ready - v.Balance - 1)
	w.looksIn()
	if v := w.flat(); v.Money != 0 || v.Wage.Ready != 0 {
		t.Errorf("one cent is missing: %+v", v)
	}
	w.clock.advance(40 * time.Hour)
	w.events()
	if w.cash() < sim.WageReserve {
		t.Errorf("after the trips, %d are left", w.cash())
	}
}

// The rows on the page are together just what decides.
func TestWageAndItsRows(t *testing.T) {
	w := newWorld(t)
	w.earn(300_000 * sim.Euro)
	w.acquire("lease", "regional", 1)
	w.acquire("lease", "longhaul", 2)
	w.hire(3)
	w.stands(1, sim.Office, 1)
	w.looksIn()
	w.wage(1_000*sim.Euro, 4)
	for i := range 9 {
		w.passGame(7 * day)
		if i%2 == 0 {
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: w.has(w.ours, "longhaul", "kiel"), To: "prague"}, key(200+i)))
		}
		v := w.flat()
		if d := v.Wage.Due; d.Leases+d.People+d.Buildings+d.Debts+d.Trips+v.Wage.Reserve != v.Wage.Keeps {
			t.Errorf("the rows do not add up: %+v", v.Wage)
		}
		missing := sim.Money(i % 2) // one cent
		w.earn(v.Wage.Keeps + v.Wage.Ready - v.Wage.Balance - missing)
		w.looksIn()
		if got, want := w.flat().Money-v.Money, 1_000*sim.Euro*(1-missing); got != want {
			t.Errorf("round %d: %d was paid, want %d", i, got, want)
		}
	}
	w.wantBooksInOrder()
}

// Hired trucks that come by themselves to the goal of a boat count, too.
func TestWageLeavesMoneyForHiredTrucks(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.real()
	w.luck = luckIs(false, 0.5)
	id, o := w.buysBoat(dresden), w.bigOrder(dresden, 28, 25, 10)
	w.looksIn()
	order := CarrierOrder{Loads: ids(o, "inStore"), GoOn: new(true)}
	p, err := w.QuoteCarrier(t.Context(), w.ours, id, order)
	w.ok(err)
	if p.NextAt != nil {
		order.DepartsAt = p.NextAt
		p, err = w.QuoteCarrier(t.Context(), w.ours, id, order)
		w.ok(err)
	}
	order.DepartsAt = &p.DepartsAt
	before := w.flat().Wage.Due.Trips
	_, err = w.PlanCarrierTrip(t.Context(), w.ours, id, order, p.Cost, key(50))
	w.ok(err)
	due := w.flat().Wage.Due.Trips - before
	hired := `SELECT coalesce(-sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.kind = 'hired_truck'`
	paid := w.count(hired)
	w.sails()
	w.clock.advance(2 * time.Hour)
	w.events()
	if paid = w.count(hired) - paid; due != sim.Money(paid) || due == 0 {
		t.Errorf("%d is due for hired trucks, and then they cost %d", due, paid)
	}
	if got := w.flat().Wage.Due.Trips; got != before {
		t.Errorf("after the trip, %d is still due, want %d", got, before)
	}
}

// A wage that fails stops nothing else of the same look.
func TestWageThatFails(t *testing.T) {
	w := newWorld(t)
	w.stands(1, sim.Depot, 1)
	w.wage(100*sim.Euro, 1)
	w.passGame(7 * day)
	w.exec(`UPDATE yard_books SET is_asleep = true, next_at = $1`, w.clock.now().Add(time.Hour))
	w.exec(`ALTER TABLE money_transaction ADD CONSTRAINT no_wage CHECK (kind <> 'own_wage') NOT VALID`)
	w.looksIn()
	if at := time.UnixMilli(w.home().Books.NextAt); at.After(w.clock.now()) {
		t.Errorf("the buildings sleep until %v", at)
	}
	if v := w.flat(); v.Wage.Ready != 100*sim.Euro || v.Money != 0 {
		t.Errorf("the wage is gone: %+v", v)
	}
	w.exec(`ALTER TABLE money_transaction DROP CONSTRAINT no_wage`)
	w.looksIn()
	if v := w.flat(); v.Wage.Ready != 0 || v.Money != 100*sim.Euro {
		t.Errorf("the wage did not come later: %+v", v)
	}
}

// Somebody takes all that he can get for a month, and then never comes again. His company has no income at all. It
// still pays everything for 30 real days.
func TestWageLeavesAMonth(t *testing.T) {
	w := newWorld(t)
	w.earn(60_000 * sim.Euro)
	w.acquire("lease", "regional", 10)
	w.looksIn()
	w.wage(sim.MostWage, 30)
	w.onlyMoney()
	for range 30 {
		w.clock.advance(24 * time.Hour)
		w.events()
		w.looksIn()
	}
	left, private := w.cash(), w.flat().Money
	missed := 0
	for d := 1; d <= 60 && missed == 0; d++ {
		w.clock.advance(24 * time.Hour)
		w.events()
		if w.count(`SELECT coalesce(sum(missed), 0) FROM lease`) > 0 {
			missed = d
		}
	}
	t.Logf("at the last look, the company has %s, and %s are private. The first payment is missed after %d real days", euros(left), euros(private), missed)
	if missed <= 30 || private == 0 {
		t.Errorf("the first payment is missed after %d real days, want more than 30", missed)
	}
}

// Nobody looks in for eight weeks, while leases, debts and bills are due. On every day, the company is the same to the
// cent as one without a wage. Then the player gets the wages of the first week, and only as far as the company can spare them.
func TestWageOfSomebodyWhoIsAway(t *testing.T) {
	type state struct {
		cash             sim.Money
		vehicles, missed int
	}
	const days = 8 * 7
	plane := func(w *world) { w.halfPaid("air_1", "prague-airport") }
	lease := func(models ...string) func(w *world) {
		return func(w *world) {
			for i, m := range models {
				w.acquire("lease", m, 10+i)
			}
		}
	}
	for _, tc := range []struct {
		name      string
		world     func(t *testing.T) *world
		has, wage sim.Money
		buys      func(w *world)
		paid      sim.Money // when the player comes back
	}{
		{"rich", newWorld, 70_000 * sim.Euro, 2_000 * sim.Euro, lease("regional", "longhaul"), 0},
		{"very rich", newWorld, 120_000 * sim.Euro, 2_000 * sim.Euro, lease("regional", "longhaul"), 8_000 * sim.Euro},
		{"one truck", newWorld, 53_500 * sim.Euro, 500 * sim.Euro, lease("regional"), 1_000 * sim.Euro},
		{"nearly nothing", newWorld, 30_000 * sim.Euro, 2_000 * sim.Euro, lease("regional"), 0},
		{"many leases", newWorld, 80_000 * sim.Euro, 1_000 * sim.Euro, lease("regional", "regional", "longhaul"), 0},
		{"a plane and its debt", func(t *testing.T) *world { return newAir(t, LinesOn) }, 140_000 * sim.Euro, 1_000 * sim.Euro, plane, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			play := func(t *testing.T, wage sim.Money) (w *world, log []state) {
				w = tc.world(t)
				w.earn(tc.has - w.cash())
				tc.buys(w)
				w.hire(20)
				w.stands(1, sim.Office, 1) // costs something, and brings nothing
				w.looksIn()
				if wage > 0 {
					w.wage(wage, 30)
				}
				w.onlyMoney()
				for range days {
					w.clock.advance(24 * time.Hour)
					w.events()
					log = append(log, state{w.cash(), w.count(`SELECT (SELECT count(*) FROM truck WHERE company_id = 1 AND gone_at IS NULL) + (SELECT count(*) FROM carrier WHERE company_id = 1 AND gone_at IS NULL)`),
						w.count(`SELECT (SELECT coalesce(sum(missed), 0) FROM lease) + (SELECT coalesce(sum(missed), 0) FROM carrier_debt)`)})
				}
				return w, log
			}
			var without, with []state
			t.Run("both", func(t *testing.T) {
				t.Run("without", func(t *testing.T) { _, without = play(t, 0) })
				t.Run("with", func(t *testing.T) {
					var w *world
					w, with = play(t, tc.wage)
					if v := w.flat(); v.Money != 0 || v.Wage.Ready != 4*tc.wage || v.Wage.Waits == nil || *v.Wage.Waits != "away" {
						t.Errorf("after eight weeks: %+v", v)
					}
					cash := w.cash()
					w.looksIn()
					v := w.flat()
					if v.Money != tc.paid || v.Money+w.cash() != cash || v.Wage.Ready != 0 || v.Money > 0 && w.cash() < v.Wage.Keeps {
						t.Errorf("after the first look, %d is private, want %d: %+v", v.Money, tc.paid, v.Wage)
					}
					w.wantBooksInOrder()
				})
			})
			if len(with) != days || !slices.Equal(with, without) {
				t.Errorf("with a wage, the company is not the same: %+v\nwant %+v", with, without)
			}
			last := without[len(without)-1]
			t.Logf("in the end %s with %d vehicles and %d payments missed", euros(last.cash), last.vehicles, last.missed)
		})
	}
}

func TestDressHome(t *testing.T) {
	w := newWorld(t)
	dress := func(look catalogue.HomeLook, price sim.Money, k int) error {
		return w.DressHome(t.Context(), w.ours, look, price, key(k))
	}
	room := catalogue.HomeLook{"bed": "bed-simple", "walls-living": "walls-blue", "walls-bedroom": "walls-blue"}
	euros := func(id string) sim.Money {
		n, _ := catalogue.HomeLook{"x": id}.Buy(nil)
		return sim.Money(n) * sim.Euro
	}
	price := euros("bed-simple") + 2*euros("walls-blue")
	if err := dress(room, price, 1); err != ErrPrivateMoney {
		t.Errorf("without private money: %v", err)
	}
	w.exec(`WITH t AS (INSERT INTO money_transaction (company_id, at, kind) VALUES (1, $1, 'own_wage') RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, x.a, x.b FROM t, (VALUES ('cash', -$2::bigint), ('private', $2)) x (a, b)`, w.clock.now(), int64(price))
	cash, lines := w.cash(), 0
	if f, err := w.Finance(t.Context(), w.ours); err != nil {
		t.Fatal(err)
	} else {
		lines = len(f.Transactions)
	}
	if err := dress(room, price-1, 2); err != ErrOtherPrice {
		t.Errorf("with another price: %v", err)
	}
	for look, k := range map[string]int{"bed": 3, "nowhere": 4} {
		if err := dress(catalogue.HomeLook{look: "walls-blue"}, euros("walls-blue"), k); !errors.As(err, new(Invalid)) {
			t.Errorf("a wall as %s: %v", look, err)
		}
	}
	must(t, dress(room, price, 5))
	must(t, dress(room, price, 5)) // the same click again
	v := w.flat()
	if v.Money != 0 || !maps.Equal(v.Look, room) || v.Owned["walls-blue"] != 2 || v.Owned["bed-simple"] != 1 || w.cash() != cash || len(v.Statement) != 2 || v.Statement[0].Kind != "things" ||
		v.Statement[0].Amount != -price || v.Statement[0].Balance != 0 || !maps.Equal(v.Statement[0].Things, map[string]int{"walls-blue": 2, "bed-simple": 1}) {
		t.Errorf("after buying: %+v", v)
	}
	if f, err := w.Finance(t.Context(), w.ours); err != nil || len(f.Transactions) != lines {
		t.Errorf("the bank of the company has %d lines, %v, want %d as before", len(f.Transactions), err, lines)
	}
	if v.Help.Bed.Level != 1 || v.Help.Desk.Level != 0 {
		t.Errorf("help = %+v", v.Help)
	}
	must(t, dress(catalogue.HomeLook{"bed": "bed-pallets", "walls-living": "walls-white"}, 0, 6)) // what it had at the beginning
	if v := w.flat(); len(v.Look) != 0 || v.Owned["walls-blue"] != 2 || v.Help.Bed.Level != 0 {
		t.Errorf("after putting all away: %+v", v)
	}
	must(t, dress(room, 0, 7))
	w.wantBooksInOrder()
}

// The three things help a little in the city of the home, and only there.
func TestHomeHelps(t *testing.T) {
	w := newWorld(t)
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, 100*time.Hour, 100*time.Hour)
	order := Order{TruckID: 1, FreightID: load}
	took := func(q Quote) time.Duration { return time.Duration(q.ArrivesAt-q.DepartsAt) * time.Millisecond * 4 }
	before := w.quote(order)
	w.furnish(catalogue.HomeLook{"desk": bestThing("desk", 2)})
	if q := w.quote(order); took(before)-took(q) != sim.DeskSaves[2] || q.Costs.Wages >= before.Costs.Wages || q.Costs.Fuel != before.Costs.Fuel {
		t.Errorf("with a desk it takes %v, without one %v", took(q), took(before))
	}
	w.furnish(catalogue.HomeLook{"kitchen": bestThing("kitchen", 3)})
	q := w.quote(order)
	if got := 1 - float64(q.Costs.Fuel)/float64(before.Costs.Fuel); math.Abs(got-float64(sim.KitchenSaves[3])/1000) > 0.0001 || took(q) != took(before) || q.Costs.Wages != before.Costs.Wages {
		t.Errorf("a good breakfast saves %.2f%% of %d, and it takes %v", 100*got, before.Costs.Fuel, took(q))
	}
	// A trip keeps what it began with.
	must(t, w.Dispatch(t.Context(), w.ours, order, key(1)))
	w.furnish(catalogue.HomeLook{})
	w.clock.advance(20 * time.Hour)
	w.events()
	w.wantIn("hamburg")
	if l := w.lines("trip_costs"); len(l) != 1 || l[0].Amount != -q.Costs.Total() {
		t.Errorf("the trip has cost %+v, want %+v", l, q.Costs)
	}

	// Away from home, nothing helps.
	w.exec(`UPDATE driver SET hours = jsonb_build_object('sinceBreak', 0, 'drivenToday', 0, 'onShift', 0, 'extensionsLeft', 2), hours_at = $1, ready_at = $1 WHERE company_id = 1`, w.clock.now())
	back := Order{TruckID: 1, FreightID: w.offer("hamburg", "dresden", 2_000*sim.Euro, 100*time.Hour, 100*time.Hour)}
	before = w.quote(back)
	w.furnish(catalogue.HomeLook{"desk": bestThing("desk", 3), "kitchen": bestThing("kitchen", 3), "bed": bestThing("bed", 3)})
	if q := w.quote(back); q.ArrivesAt != before.ArrivesAt || q.Costs != before.Costs {
		t.Errorf("in Hamburg it helps: %+v, want %+v", q, before)
	}
}

func TestBedAtHome(t *testing.T) {
	for level, rest := range sim.BedRest {
		t.Run(fmt.Sprint(level), func(t *testing.T) {
			w := newWorld(t)
			w.furnish(catalogue.HomeLook{"bed": bestThing("bed", level)})
			departs := func(slept time.Duration, isOwner bool) int {
				used := sim.DriverHours{SinceBreak: 2 * time.Hour, DrivenToday: 9 * time.Hour, OnShift: 12 * time.Hour}
				w.exec(`UPDATE driver SET hours = $2, hours_at = $3, ready_at = $3, can_leave = NOT $1, is_owner = $1 WHERE id = (SELECT driver_id FROM truck WHERE id = 1)`, isOwner, used, w.clock.now().Add(-slept/4))
				q := w.quote(Order{TruckID: 1, To: "hamburg"})
				return len(q.Segments)
			}
			if rested, tired := departs(rest, true), departs(rest-time.Minute, true); rested >= tired {
				t.Errorf("after %v, the trip has %d stages, and %d after a minute less", rest, rested, tired)
			}
			if other, usual := departs(rest, false), departs(sim.EURules.DailyRest, false); level > 0 && other <= usual {
				t.Errorf("another driver is rested after %v, too", rest)
			}
		})
	}
}

// The small car is at home only in the city itself, and not wherever that is the nearest one.
func TestBedAndTheSmallCar(t *testing.T) {
	w, _ := newCarWorld(t)
	w.buysCar(1)
	at := w.car().At
	for _, tc := range []struct {
		km      float64
		level   int
		isFresh bool
	}{{0, 0, false}, {0, 3, true}, {8, 3, true}, {90, 3, false}} {
		to := routing.LonLat{Lon: at.Lon, Lat: at.Lat - tc.km/111.2}
		if city, err := w.carCity(to); err != nil || city != "prague" {
			t.Fatalf("%.0f km away, the nearest city is %s, %v", tc.km, city, err)
		}
		w.furnish(catalogue.HomeLook{"bed": bestThing("bed", tc.level)})
		w.exec(`UPDATE owner_car SET at = jsonb_build_object('lon', $1::float8, 'lat', $2::float8, 'name', 'x'), hours = $3, hours_at = $4`, to.Lon, to.Lat,
			sim.DriverHours{SinceBreak: 2 * time.Hour, DrivenToday: 9 * time.Hour, OnShift: 12 * time.Hour}, w.clock.now().Add(-sim.BedRest[3]/4-time.Second))
		if got := w.carHours(w.car()).DrivenToday == 0; got != tc.isFresh {
			t.Errorf("%.0f km away with bed %d, the owner is rested: %v", tc.km, tc.level, got)
		}
	}
}
