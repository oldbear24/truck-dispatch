package game

import (
	"context"
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const gameHour = time.Hour / 4 // real time at 4x

// newOffice has a company with a dispatcher who plans its truck, and no offers
// besides those of the test.
func newOffice(t *testing.T) *world {
	t.Helper()
	w := newWorld(t)
	w.quiet()
	w.hire(1)
	w.plans(1, true)
	return w
}

func (w *world) hire(k int) {
	w.t.Helper()
	if err := w.HireDispatcher(w.t.Context(), w.ours, 1, key(k)); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) plans(truck int64, isPlanned bool) {
	w.t.Helper()
	if err := w.SetPlanned(w.t.Context(), w.ours, truck, isPlanned, 1); err != nil {
		w.t.Fatal(err)
	}
	w.events()
}

func (w *world) rules(perKm sim.Money, emptyKm int64) {
	w.t.Helper()
	if err := w.SetDispatchRules(w.t.Context(), w.ours, 1, sim.DispatchRules{MinPerKm: perKm, MaxEmptyKm: emptyKm}); err != nil {
		w.t.Fatal(err)
	}
	w.events()
}

// later lets the world go on, one game hour after the other.
func (w *world) later(hours int) {
	w.t.Helper()
	for range hours {
		w.clock.advance(gameHour)
		w.events()
	}
}

func (w *world) office() DispatcherView {
	w.t.Helper()
	v, err := w.Dispatcher(w.t.Context(), w.ours, 1)
	if err != nil {
		w.t.Fatal(err)
	}
	return v
}

func TestHireADispatcher(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	if v := w.office(); v.Person != nil || !v.CanHire || v.Rules != sim.UsualRules || v.Terms.Wage != sim.DispatcherWage {
		t.Errorf("before: %+v", v)
	}
	if err := w.SetPlanned(t.Context(), w.ours, 1, true, 1); !errors.Is(err, ErrNoDispatcher) {
		t.Errorf("planning without a dispatcher: %v", err)
	}
	if err := w.SetDispatchRules(t.Context(), w.ours, 1, sim.UsualRules); !errors.Is(err, ErrNoDispatcher) {
		t.Errorf("rules without a dispatcher: %v", err)
	}
	if err := w.DismissDispatcher(t.Context(), w.ours, 1, key(9)); !errors.Is(err, ErrNoDispatcher) {
		t.Errorf("dismissing nobody: %v", err)
	}
	w.earn(-sim.StartCapital + sim.DispatcherWage - 1)
	if v := w.office(); v.CanHire || v.Why == nil {
		t.Errorf("without money: %+v", v)
	}
	if err := w.HireDispatcher(t.Context(), w.ours, 1, key(1)); !errors.Is(err, ErrTooExpensive) {
		t.Errorf("hiring without money: %v", err)
	}
	w.earn(1)
	w.hire(2)
	w.hire(2) // a repetition
	if err := w.HireDispatcher(t.Context(), w.ours, 1, key(3)); !errors.Is(err, ErrHasDispatcher) {
		t.Errorf("a second one: %v", err)
	}
	v := w.office()
	if v.Person == nil || v.Person.Name == "" || v.Person.State != "works" || v.CanHire || w.cash() != 0 || v.Person.NextPayAt != w.clock.now().Add(paymentEvery).UnixMilli() {
		t.Errorf("after: %+v %+v, %d in the bank", v, v.Person, w.cash())
	}
	w.events()
	if w.truck().Next != nil || w.truck().Trip != nil || w.truck().Own.IsPlanned {
		t.Error("nobody plans a truck before the player says so")
	}
	for _, r := range []sim.DispatchRules{{MinPerKm: -1}, {MinPerKm: sim.HighestMinPerKm + 1}, {MaxEmptyKm: -1}, {MaxEmptyKm: sim.HighestMaxEmptyKm + 1}} {
		if err := w.SetDispatchRules(t.Context(), w.ours, 1, r); !errors.As(err, new(Invalid)) {
			t.Errorf("rules %+v: %v, want them refused", r, err)
		}
	}
	if err := w.SetPlanned(t.Context(), w.rival, 1, true, 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("planning the truck of somebody else: %v", err)
	}
	w.wantBooksInOrder()
}

// The dispatcher books the best pay per km, the player pays for each load that
// arrives, and as soon as a truck leaves, it has a next load again.
func TestDispatcherBooksTheNextLoads(t *testing.T) {
	w := newOffice(t)
	w.router = silentRouter{} // timed events never ask it
	w.dispatch(keyA)
	w.offer("hamburg", "berlin", 900*sim.Euro, 9*day, 9*day)
	best := w.offer("hamburg", "kiel", 1_200*sim.Euro, 9*day, 9*day)
	hidden := w.offer("dresden", "kiel", 9_000*sim.Euro, 9*day, 9*day)
	w.later(1)
	n := w.truck().Next
	if n == nil || n.FreightID != best || !n.ByDispatcher || n.Costs.Dispatcher != sim.DispatcherPerLoad || n.CancelFee != sim.CancelFee || w.truck().AfterNext != nil {
		t.Fatalf("next = %+v, want the best load of Hamburg", n)
	}
	if !w.onMarket(hidden) {
		t.Error("nobody can book what the company does not see")
	}
	after := w.offer("kiel", "rostock", 1_000*sim.Euro, 9*day, 9*day)
	w.arrive()
	trip := w.truck().Trip
	if trip == nil || trip.To != "kiel" || !trip.ByDispatcher {
		t.Fatalf("trip = %+v, want the booked one", trip)
	}
	if n := w.truck().Next; n == nil || n.FreightID != after {
		t.Errorf("next = %+v, want a load from Kiel at once", n)
	}
	if list, err := w.Trucks(t.Context(), w.rival, 1); err != nil || list[0].Trip.ByDispatcher || list[0].Own != nil {
		t.Errorf("a rival learns who booked the trip: %+v, %v", list[0].Trip, err)
	}
	cash := w.cash()
	w.arrive()
	if w.cash() != cash+n.Profit {
		t.Errorf("the trip brought %d, want %d", w.cash()-cash, n.Profit)
	}
	trips, err := w.FinishedTrips(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	if r, err := w.TripReport(t.Context(), w.ours, trips[0].ID); err != nil || r.Costs.Dispatcher != sim.DispatcherPerLoad || r.Profit != n.Profit {
		t.Errorf("report = %+v, %v", r, err)
	}
	w.wantBooksInOrder()
}

type silentRouter struct{}

func (silentRouter) Route(context.Context, routing.LonLat, routing.LonLat, string) (routing.Route, error) {
	return routing.Route{}, routing.ErrUnavailable
}

// A truck that stands still leaves at once, and everybody can see that.
func TestDispatcherSendsATruckThatWaits(t *testing.T) {
	w := newOffice(t)
	var all, own []int64
	w.OnTruckChange = func(id int64) { all = append(all, id) }
	w.OnNextChange = func(_, id int64) { own = append(own, id) }
	w.later(1)
	if note := w.truck().Own.PlanNote; note == nil || *note != noLoad || len(own) != 0 {
		t.Errorf("note = %v, and it was told %d times, want it told only once before", note, len(own))
	}
	w.offer("prague", "kiel", 1_200*sim.Euro, 9*day, 9*day)
	w.offer("kiel", "berlin", 1_200*sim.Euro, 9*day, 9*day)
	w.later(1)
	if k := w.truck(); k.Trip == nil || k.Trip.To != "kiel" || k.Own.PlanNote != nil || len(all) != 1 {
		t.Errorf("truck = %+v, want it on the way and told to everybody", k)
	}
	w.wantNext("berlin") // and not an hour later
}

func TestDispatcherFollowsTheRules(t *testing.T) {
	w := newOffice(t)
	second := w.anotherTruck("berlin") // the player drives this one
	w.rules(150, 0)
	w.offer("prague", "hamburg", 900*sim.Euro, 9*day, 9*day) // 1.38 EUR per km
	far := w.offer("berlin", "kiel", 2_000*sim.Euro, 9*day, 9*day)
	w.later(2)
	if k := w.truck(); k.Trip != nil || k.Own.PlanNote == nil {
		t.Fatalf("truck = %+v, want it to wait, because nothing pays enough at home", k)
	}
	w.exec(`UPDATE route_cache SET meters = 300000 WHERE from_city = 'prague' AND to_city = 'berlin'`)
	w.rules(150, 299)
	if w.truck().Trip != nil {
		t.Fatal("300 km are too far")
	}
	w.rules(150, 300) // 2,000 EUR for 950 km
	if k := w.truck(); k.Trip == nil || k.Trip.From != "berlin" || !k.Trip.ByDispatcher || w.onMarket(far) {
		t.Fatalf("truck = %+v, want it on the way to the load in Berlin", k)
	}
	if k := w.vehicle(second); k.Trip != nil || k.Next != nil {
		t.Errorf("truck = %+v, want the dispatcher to leave it alone", k)
	}
}

// After the player has cancelled a load, the dispatcher waits a while.
func TestDispatcherLeavesACancelledTruckAlone(t *testing.T) {
	w := newOffice(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_200*sim.Euro, 9*day, 9*day)
	w.offer("hamburg", "rostock", 800*sim.Euro, 9*day, 9*day) // or the market would invent a new one, which can be better
	w.later(1)
	w.wantNext("kiel")
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	until := w.clock.now().Add(sim.HandsOff / 4).UnixMilli()
	if p := w.truck().Own.PlanPausedUntil; p == nil || *p != until {
		t.Errorf("paused until %v, want %d", p, until)
	}
	w.later(3)
	w.wantNext()
	w.later(2)
	w.wantNext("kiel")
	if w.truck().Own.PlanPausedUntil != nil {
		t.Error("the pause is over")
	}

	// What the player books, stays. The dispatcher adds nothing to it.
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.book(id, keyB)
	w.offer("kiel", "berlin", 1_500*sim.Euro, 9*day, 9*day)
	w.later(4) // still before the arrival
	w.wantNext("kiel")
	if w.truck().Next.ByDispatcher {
		t.Error("that load is from the player")
	}
	// Saying it again ends a pause.
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.plans(1, true)
	w.wantNext("kiel")
	w.plans(1, false)
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.later(9)
	w.wantNext()
}

func TestWageOfTheDispatcher(t *testing.T) {
	w := newOffice(t)
	after := func(d time.Duration, wages int, state string) {
		t.Helper()
		w.clock.advance(d)
		w.events()
		if got := w.office().Person.State; len(w.lines("dispatcher")) != wages || got != state {
			t.Errorf("%d wages and the dispatcher %s, want %d and %s", len(w.lines("dispatcher")), got, wages, state)
		}
	}
	w.exec(`INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('ours', 'x', $1, $2)`, w.ours, w.clock.now())
	see := func() {
		w.exec(`INSERT INTO presence (account_id, seen_at) SELECT id, $1 FROM account WHERE username = 'ours' ON CONFLICT (account_id) DO UPDATE SET seen_at = $1`, w.clock.now())
	}
	after(paymentEvery-time.Second, 1, "works")
	after(time.Second, 2, "works")
	see()

	w.earn(-w.cash() - sim.Overdraft + sim.DispatcherWage - 1)
	after(paymentEvery, 2, "unpaid")
	w.offer("prague", "kiel", 1_200*sim.Euro, 90*day, 90*day)
	after(paymentEvery, 2, "unpaid") // no debts
	if w.truck().Trip != nil {
		t.Error("nobody works without a wage")
	}
	if n := w.count(`SELECT count(*) FROM news WHERE company_id = 1`); n != 1 {
		t.Errorf("%d messages about it, want one", n)
	}
	see()
	w.earn(1)
	after(day/4, 3, "works")
	w.later(1)
	if w.truck().Trip == nil {
		t.Error("the dispatcher must go on as soon as the wage is paid")
	}
	w.wantBooksInOrder()
}

// Nobody plans for a player who has not been there for a week, and that costs
// nothing.
func TestDispatcherWaitsForAPlayerWhoIsAway(t *testing.T) {
	w := newOffice(t)
	w.exec(`INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('ours', 'x', $1, $2)`, w.ours, w.clock.now())
	w.clock.advance(sim.DispatcherWaits)
	w.events()
	if s := w.office().Person.State; s != "waits" {
		t.Fatalf("the dispatcher %s, want them to wait", s)
	}
	wages := len(w.lines("dispatcher"))
	w.offer("prague", "kiel", 1_200*sim.Euro, 90*day, 90*day)
	w.later(9 * 24)
	if w.truck().Trip != nil || len(w.lines("dispatcher")) != wages {
		t.Errorf("truck = %+v and %d wages, want nothing to happen", w.truck(), len(w.lines("dispatcher")))
	}
	w.exec(`INSERT INTO presence (account_id, seen_at) SELECT id, $1 FROM account WHERE username = 'ours'`, w.clock.now())
	w.later(1)
	if w.truck().Trip == nil || w.office().Person.State != "works" {
		t.Error("the dispatcher must go on when the player is back")
	}
}

func TestDismissTheDispatcher(t *testing.T) {
	w := newOffice(t)
	w.rules(140, 60)
	w.dispatch(keyA)
	w.offer("hamburg", "kiel", 1_200*sim.Euro, 9*day, 9*day)
	w.later(1)
	w.wantNext("kiel")
	if err := errors.Join(w.DismissDispatcher(t.Context(), w.ours, 1, key(2)), w.DismissDispatcher(t.Context(), w.ours, 1, key(2))); err != nil {
		t.Fatal(err)
	}
	w.wantNext("kiel") // what is booked stays
	if v := w.office(); v.Person != nil || !v.CanHire || v.Rules != (sim.DispatchRules{MinPerKm: 140, MaxEmptyKm: 60}) || w.truck().Own.IsPlanned {
		t.Errorf("after: %+v", v)
	}
	w.offer("kiel", "berlin", 1_200*sim.Euro, 9*day, 9*day)
	w.arrive()
	w.later(2)
	w.wantNext()

	w.hire(3)
	w.events()
	w.later(3)
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'dispatcher_looks' AND done_at IS NULL`); n != 1 {
		t.Errorf("%d dispatchers look at the trucks, want one", n)
	}
	w.plans(1, true)
	w.wantNext("berlin")
	w.clock.advance(paymentEvery)
	w.events()
	if n := len(w.lines("dispatcher")); n != 3 {
		t.Errorf("%d wages, want one from the first dispatcher and two from the second", n)
	}
}

// Whoever is quicker gets the place, and nothing is booked twice.
func TestPlayerAndDispatcherAtTheSameTime(t *testing.T) {
	w := newOffice(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_200*sim.Euro, 9*day, 9*day)
	w.offer("hamburg", "berlin", 1_000*sim.Euro, 9*day, 9*day)
	w.clock.advance(gameHour)
	var wg sync.WaitGroup
	var booked, processed error
	wg.Go(func() { booked = w.Book(t.Context(), w.ours, 1, id, keyB) })
	wg.Go(func() { _, processed = w.ProcessDue(t.Context()) })
	wg.Wait()
	if processed != nil || booked != nil && !errors.Is(booked, ErrFreightGone) && !errors.Is(booked, ErrNewPlan) {
		t.Errorf("booking: %v, events: %v", booked, processed)
	}
	if n := w.count(`SELECT count(*) FROM booking b JOIN freight f ON f.id = b.freight_id AND f.company_id = 1 WHERE b.state = 'waiting'`); n < 1 || n > 2 || n != w.count(`SELECT count(*) FROM booking`) {
		t.Errorf("%d good bookings", n)
	}
	w.events() // no event has failed
}

func TestDispatcherPlansOnlyTrucks(t *testing.T) {
	w := newVanWorld(t)
	w.hire(1)
	if err := w.SetPlanned(t.Context(), w.ours, 2, true, 1); !errors.As(err, new(Invalid)) {
		t.Errorf("planning a van: %v, want it refused", err)
	}
	// The training trip is for the player.
	w.quiet()
	w.exec(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, training_for)
		SELECT 'prague', 'kiel', $1, $2, 'steel', 1, 900000, 650000, $3, $3, 1`, w.main("prague"), w.main("kiel"), w.clock.now().Add(9*day))
	w.plans(1, true)
	if k := w.truck(); k.Trip != nil {
		t.Errorf("truck = %+v, want it to wait", k.Trip)
	}
}

// The player has seen a trip that starts in Hamburg. If the dispatcher is quicker,
// the truck ends in Kiel, so nothing may be booked that the player has not seen.
func TestPlanChangesBeforeTheBooking(t *testing.T) {
	w := newOffice(t)
	w.dispatch(keyA)
	w.offer("hamburg", "kiel", 1_200*sim.Euro, 9*day, 9*day)
	id := w.offer("hamburg", "berlin", 1_000*sim.Euro, 9*day, 9*day)
	seen, err := w.prepare(t.Context(), w.ours, next(id))
	if err != nil {
		t.Fatal(err)
	}
	w.later(1)
	w.wantNext("kiel")
	err = pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		_, err := w.reserve(t.Context(), tx, w.ours, next(id), seen, keyB)
		return err
	})
	if !errors.Is(err, ErrNewPlan) || !w.onMarket(id) {
		t.Errorf("booking by an old plan: %v, want ErrNewPlan", err)
	}
	// The usual case: some time passes between the quote and the click.
	start := *seen.legs[0].FromPlace
	if err := w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Start: start}, keyB); !errors.Is(err, ErrNewPlan) || !w.onMarket(id) {
		t.Errorf("booking by an old quote: %v, want ErrNewPlan", err)
	}
	now := w.quote(next(id)) // from Kiel back to Hamburg first
	if err := w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, Start: *now.Legs[0].FromPlace}, keyB); err != nil {
		t.Errorf("booking by the new quote: %v", err)
	}
	w.wantNext("kiel", "berlin")
}

// An event that runs a second time, for example after a repair by hand, neither
// costs a wage again nor starts a second row of events.
func TestDispatcherEventsCountOnce(t *testing.T) {
	w := newOffice(t)
	w.clock.advance(paymentEvery)
	w.events()
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind IN ('dispatcher_looks', 'plan_truck') AND done_at IS NOT NULL`); n != 0 {
		t.Errorf("%d finished events that nobody needs", n)
	}
	w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'dispatcher_wage'`)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $1, kind, payload || '{"at": 1}' FROM game_event WHERE kind = 'dispatcher_looks'`, w.clock.now())
	w.later(3)
	if n := len(w.lines("dispatcher")); n != 2 {
		t.Errorf("%d wages, want the first one and that of the second week", n)
	}
	for _, kind := range []string{"dispatcher_looks", "dispatcher_wage"} {
		if n := w.count(`SELECT count(*) FROM game_event WHERE done_at IS NULL AND kind = '` + kind + `'`); n != 1 {
			t.Errorf("%d times %s, want 1", n, kind)
		}
	}
	// Changing the rules again and again makes no pile of events.
	for range 5 {
		if err := w.SetDispatchRules(t.Context(), w.ours, 1, sim.UsualRules); err != nil {
			t.Fatal(err)
		}
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'plan_truck'`); n != 1 {
		t.Errorf("%d events for one truck, want 1", n)
	}
}

// Somebody without a wage does not work for free after an absence of the player.
func TestUnpaidDispatcherStaysUnpaid(t *testing.T) {
	w := newOffice(t)
	w.exec(`INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('ours', 'x', $1, $2)`, w.ours, w.clock.now())
	w.earn(-w.cash() - sim.Overdraft)
	w.clock.advance(paymentEvery)
	w.events()
	if s := w.office().Person.State; s != "unpaid" {
		t.Fatalf("the dispatcher %s, want them without a wage", s)
	}
	w.clock.advance(sim.DispatcherWaits)
	w.events()
	w.offer("prague", "kiel", 1_200*sim.Euro, 90*day, 90*day)
	w.exec(`INSERT INTO presence (account_id, seen_at) SELECT id, $1 FROM account WHERE username = 'ours'`, w.clock.now())
	w.later(30)
	if s := w.office().Person.State; s != "unpaid" || w.truck().Trip != nil || len(w.lines("dispatcher")) != 1 {
		t.Errorf("the dispatcher %s, and the truck = %+v, want nobody to work without a wage", s, w.truck().Trip)
	}
}

func TestNoteEndsWithABooking(t *testing.T) {
	w := newOffice(t)
	w.dispatch(keyA)
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	w.later(1)
	if w.truck().Own.PlanNote == nil {
		t.Fatal("want a note, because there is no load")
	}
	w.book(w.offer("hamburg", "kiel", 100*sim.Euro, 9*day, 9*day), keyB) // too little for the dispatcher
	if w.truck().Own.PlanNote != nil {
		t.Error("the truck has a next load, so the note is over")
	}
}
