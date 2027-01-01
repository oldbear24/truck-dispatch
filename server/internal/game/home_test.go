package game

import (
	"errors"
	"fmt"
	"maps"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/houses"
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

// looksIn is a player who has the page open now.
func (w *world) looksIn() {
	w.t.Helper()
	w.exec(`INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('ours', 'x', $1, now()) ON CONFLICT DO NOTHING`, w.ours)
	w.exec(`INSERT INTO presence (account_id, seen_at) SELECT id, $1 FROM account WHERE username = 'ours' ON CONFLICT (account_id) DO UPDATE SET seen_at = $1`, w.clock.now())
}

// onlyMoney leaves only the events that book something, because a long time with all of them is slow.
func (w *world) onlyMoney() {
	w.t.Helper()
	w.exec(`DELETE FROM game_event WHERE kind NOT IN ('home_wage', 'lease_due', 'yard_bill', 'dispatcher_wage') AND done_at IS NULL`)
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
	w.wage(200*sim.Euro, 4)
	w.passGame(day)
	v := w.flat()
	if v.Money != 200*sim.Euro || w.cash() != before-200*sim.Euro || len(v.Statement) != 1 || v.Statement[0].Kind != "wage" || v.Statement[0].Amount != 200*sim.Euro || v.Statement[0].At != first.UnixMilli() || v.Wage.LastWeek != 0 {
		t.Errorf("after the first wage: %+v, and %d in the bank", v, w.cash())
	}
	if l := w.lines("own_wage"); len(l) != 1 || l[0].Amount != -200*sim.Euro || l[0].Parts["private"] != -200*100 {
		t.Errorf("the bank says %+v", l)
	}
	w.passGame(14 * day)
	if v := w.flat(); v.Money != 600*sim.Euro || *v.Wage.NextAt != first.Add(3*paymentEvery).UnixMilli() {
		t.Errorf("after three wages: %+v", v)
	}
	w.wage(0, 5)
	w.passGame(21 * day)
	if v := w.flat(); v.Money != 600*sim.Euro || v.Wage.NextAt != nil || v.Wage.Amount != 0 {
		t.Errorf("without a wage: %+v", v)
	}
	w.wage(100*sim.Euro, 6) // an event from before may not count
	w.passGame(7 * day)
	if v := w.flat(); v.Money != 700*sim.Euro {
		t.Errorf("with a wage again: %+v", v)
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
	if v.Due.Leases == 0 || v.Keeps != v.Due.Leases+sim.WageReserve || v.Days != 28 {
		t.Fatalf("wage = %+v", v)
	}
	lease := v.Due.Leases / 4
	told := `SELECT count(*) FROM news WHERE company_id = 1 AND text LIKE 'Your own wage%'`
	w.earn(v.Keeps + 1_000*sim.Euro + lease - w.cash() - 1) // one cent is missing after the payment of that day
	w.passGame(7 * day)
	if v := w.flat(); v.Money != 0 || v.Wage.Waits == nil || *v.Wage.Waits != "money" || w.count(told) != 1 {
		t.Errorf("one cent too little: %+v, told %d times", v, w.count(told))
	}
	w.passGame(3 * day)
	if v := w.flat(); v.Money != 0 || w.count(told) != 1 || *v.Wage.NextAt != w.clock.now().Add(6*time.Hour).UnixMilli() {
		t.Errorf("three days later: %+v, told %d times", v, w.count(told))
	}
	w.earn(1)
	at := w.clock.now().Add(6 * time.Hour)
	w.passGame(day)
	if v := w.flat(); v.Money != 1_000*sim.Euro || v.Wage.Waits != nil || *v.Wage.NextAt != at.Add(paymentEvery).UnixMilli() {
		t.Errorf("with that cent: %+v", v)
	}
	w.wantBooksInOrder()
}

// The company keeps just what it really has to pay as long as nobody looks in.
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
			for range 28 {
				w.passGame(day)
			}
			paid := cash - w.cash()
			if name == "buildings that earn" {
				paid += 4 * (earns(sim.Depot, 1) - costs(sim.Depot, 1)) // what they bring does not count
			}
			if got := due.sum(); got != paid || got == 0 {
				t.Errorf("%+v is due, and %d was paid", due, paid)
			}
		})
	}
}

// Nobody looks in for eight weeks, while leases and bills are due. A wage may only take what was paid in the first
// week, and everything else is as without one.
func TestWageOfSomebodyWhoIsAway(t *testing.T) {
	type state struct {
		cash, private sim.Money
		vehicles      int
		missed        int
	}
	const weeks = 8
	play := func(t *testing.T, earned, wage sim.Money, models ...string) (days []state) {
		w := newWorld(t)
		w.earn(earned)
		for i, m := range models {
			w.acquire("lease", m, 10+i)
		}
		w.hire(20)
		w.stands(1, sim.Office, 1) // costs something, and brings nothing
		w.looksIn()
		if wage > 0 {
			w.wage(wage, 30)
		}
		w.onlyMoney()
		for range weeks * 7 {
			w.clock.advance(24 * time.Hour)
			w.events()
			days = append(days, state{w.cash(), w.flat().Money, w.count(`SELECT count(*) FROM truck WHERE company_id = 1 AND gone_at IS NULL`),
				w.count(`SELECT coalesce(max(missed), 0) FROM lease`)})
		}
		w.wantBooksInOrder()
		return days
	}
	for _, tc := range []struct {
		name         string
		earned, wage sim.Money
		models       []string
	}{
		{"rich", 60_000 * sim.Euro, 2_000 * sim.Euro, []string{"regional", "longhaul"}},
		{"one truck", 30_000 * sim.Euro, 500 * sim.Euro, []string{"regional"}},
		{"nearly nothing", 20_000 * sim.Euro, 2_000 * sim.Euro, []string{"regional"}},
		{"many leases", 70_000 * sim.Euro, 1_000 * sim.Euro, []string{"regional", "regional", "longhaul"}},
	} {
		t.Run(tc.name, func(t *testing.T) {
			var without, with []state
			t.Run("both", func(t *testing.T) {
				t.Run("without", func(t *testing.T) { without = play(t, tc.earned, 0, tc.models...) })
				t.Run("with", func(t *testing.T) { with = play(t, tc.earned, tc.wage, tc.models...) })
			})
			if len(with) != len(without) || len(with) == 0 {
				t.Fatal("the worlds did not come to the end")
			}
			lost := func(days []state) int {
				return slices.IndexFunc(days, func(s state) bool { return s.vehicles < days[0].vehicles }) + 1
			}
			trouble := func(days []state) int { return slices.IndexFunc(days, func(s state) bool { return s.missed > 0 }) + 1 }
			calm := len(with) // the days until the first payment is missed, with the wage or without it
			for _, d := range []int{trouble(without), trouble(with)} {
				if d > 0 {
					calm = min(calm, d-1)
				}
			}
			for d := range with {
				if with[d].private != with[min(d, 6)].private {
					t.Errorf("day %d: a wage was paid to somebody who has not looked in for a week", d+1)
				}
				if d < calm && with[d].cash+with[d].private != without[d].cash {
					t.Errorf("day %d: %d and %d private, want %d together", d+1, with[d].cash, with[d].private, without[d].cash)
				}
			}
			if calm < 14 && trouble(without) != calm+1 {
				t.Errorf("the wage has brought the company into trouble on day %d", calm+1)
			}
			t.Logf("wage %s: %s private. Without it, the first payment is missed on day %d and the first vehicle goes on day %d, with it on day %d and %d. In the end %s, and %s with the wage",
				euros(tc.wage), euros(with[len(with)-1].private), trouble(without), lost(without), trouble(with), lost(with), euros(without[len(without)-1].cash), euros(with[len(with)-1].cash))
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
	if got := 1 - float64(q.Costs.Fuel)/float64(before.Costs.Fuel); math.Abs(got-float64(sim.KitchenSaves[3])/100) > 0.001 || took(q) != took(before) || q.Costs.Wages != before.Costs.Wages {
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
