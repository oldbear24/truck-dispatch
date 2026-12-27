package game

import (
	"fmt"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// wantGoals checks how far a company has come, in the order of the goals.
func (w *world) wantGoals(company int64, want ...string) {
	w.t.Helper()
	goals, err := w.Goals(w.t.Context(), company)
	if err != nil {
		w.t.Fatal(err)
	}
	var got []string
	for _, g := range goals {
		if g.Now > 0 {
			got = append(got, fmt.Sprintf("%s %d/%d", g.ID, g.Now, g.Of))
		}
	}
	if strings.Join(got, ", ") != strings.Join(want, ", ") {
		w.t.Errorf("goals = %v, want %v", got, want)
	}
}

func TestFirstGoals(t *testing.T) {
	w := newWorld(t)
	w.wantGoals(w.ours) // the home city does not count

	// Two paid trips, the second one booked ahead.
	first := w.offer("prague", "berlin", 700*sim.Euro, 2*day, 5*day)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: first}, keyA); err != nil {
		t.Fatal(err)
	}
	second := w.offer("berlin", "hamburg", 5_000*sim.Euro, 2*day, 5*day)
	w.book(second, keyB)
	w.wantGoals(w.ours) // nothing has arrived, and the next load can still be cancelled
	w.arrive()
	w.wantGoals(w.ours, "delivery 1/1", "other_city 1/1", "next_load 1/1", "cities 1/3", "earnings 70000/200000")
	w.arrive()
	w.wantGoals(w.ours, "delivery 1/1", "other_city 1/1", "next_load 1/1", "cities 2/3", "earnings 200000/200000")

	w.wantGoals(w.rival)
	w.wantGoals(999)
}

// An empty trip shows a city, but it is no delivery. A load that stays in the
// city is one, but not to another city.
func TestGoalsOfOtherTrips(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.arrive()
	w.wantGoals(w.ours, "cities 1/3")
	w.exec(`UPDATE trip SET freight_id = $1, from_city = to_city`, w.offer("prague", "berlin", 100*sim.Euro, day, day))
	w.wantGoals(w.ours, "delivery 1/1", "cities 1/3")
}

// Whoever gives a vehicle back or lets a driver go has still reached the goal.
func TestGoalsForGrowing(t *testing.T) {
	w := newWorld(t)
	van, err := w.Acquire(t.Context(), w.ours, Purchase{Model: "van", How: "lease", Name: "Greta"}, keyA)
	if err != nil {
		t.Fatal(err)
	}
	w.wantGoals(w.ours, "vehicle 1/1")
	if err := w.Advertise(t.Context(), w.ours, keyB); err != nil {
		t.Fatal(err)
	}
	people, err := w.People(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	w.wantGoals(w.ours, "vehicle 1/1") // nobody is hired yet
	driver, err := w.Hire(t.Context(), w.ours, people.Applicants[0].ID, "00000000-0000-4000-8000-0000000000c1")
	if err != nil {
		t.Fatal(err)
	}
	w.wantGoals(w.ours, "vehicle 1/1", "driver 1/1")
	if err := w.Dismiss(t.Context(), w.ours, driver, "00000000-0000-4000-8000-0000000000c2"); err != nil {
		t.Fatal(err)
	}
	if err := w.Return(t.Context(), w.ours, van, "00000000-0000-4000-8000-0000000000c3"); err != nil {
		t.Fatal(err)
	}
	w.wantGoals(w.ours, "vehicle 1/1", "driver 1/1")
	w.wantGoals(w.rival)
}
