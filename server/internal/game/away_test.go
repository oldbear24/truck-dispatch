package game

import (
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) away(company int64, from, until time.Time) Away {
	w.t.Helper()
	a, err := w.Away(w.t.Context(), company, from, until)
	if err != nil {
		w.t.Fatal(err)
	}
	return a
}

func TestAwayMatchesTheBank(t *testing.T) {
	w := newWorld(t)
	w.visit("berlin") // before the player leaves
	left, before := w.clock.now(), w.cash()
	if a := w.away(w.ours, left, left.Add(time.Hour)); !a.IsEmpty() || a.FirstVisits == nil {
		t.Errorf("nothing happened, but %+v", a)
	}

	// An empty trip, one that pays, and one that comes too late with a next load.
	w.visit("hamburg")
	w.offer("hamburg", "kiel", 3_000*sim.Euro, day, 10*day)
	carry := func(freight int64, key string) {
		t.Helper()
		if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: freight}, key); err != nil {
			t.Fatal(err)
		}
	}
	carry(w.offer("hamburg", "kiel", 3_000*sim.Euro, day, 10*day), keyA)
	w.book(w.offer("kiel", "berlin", 100*sim.Euro, 5*day, time.Hour), keyB)
	w.arrive()
	w.clock.advance(5 * day) // the server was off when the last trip ended
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	if err := w.Correct(t.Context(), w.ours, 50*sim.Euro, "A present", func(pgx.Tx, Company, sim.Money, sim.Money) error { return nil }); err != nil {
		t.Fatal(err)
	}
	back := w.clock.now()
	a := w.away(w.ours, left, back)
	if a.Trips != 3 || a.Late != 1 || a.Money != w.cash()-before || a.Money == 0 || !slices.Equal(a.FirstVisits, []string{"hamburg", "kiel"}) ||
		a.From != left.UnixMilli() || a.Until != back.UnixMilli() {
		t.Errorf("away = %+v, want 3 trips, 1 late, %d cents, and Hamburg and Kiel for the first time", a, w.cash()-before)
	}
	// Each moment belongs to one absence.
	middle := w.finished()[1].ArrivedAt
	first, second := w.away(w.ours, left, time.UnixMilli(middle)), w.away(w.ours, time.UnixMilli(middle), back)
	if first.Trips+second.Trips != 3 || first.Trips != 2 || first.Money+second.Money != a.Money || len(first.FirstVisits) != 2 {
		t.Errorf("in two parts: %+v and %+v", first, second)
	}
	if a := w.away(w.rival, left, back); !a.IsEmpty() {
		t.Errorf("a rival reads %+v", a)
	}
}
