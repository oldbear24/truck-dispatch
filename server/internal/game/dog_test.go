package game

import (
	"errors"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestColleagueRidesAlong(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	second := w.has(w.ours, "heavy", "prague")
	away := w.has(w.ours, "regional", "hamburg")
	take := func(id int64) error { return w.TakeDog(t.Context(), w.ours, id) }
	with := func() (id int64) {
		all, err := w.Trucks(t.Context(), w.rival) // everybody can see him in the window
		must(t, err)
		for _, k := range all {
			if k.HasDog {
				if id != 0 {
					t.Fatalf("he is in %d and %d", id, k.ID)
				}
				id = k.ID
			}
		}
		return id
	}
	cash := w.cash()
	if with() != 0 {
		t.Error("he is not at home in the beginning")
	}
	for name, tc := range map[string]struct {
		id   int64
		want error
	}{"one that is away": {away, ErrNoDogHere}, "one of a rival": {2, ErrNotFound}, "none": {999, ErrNotFound}} {
		if err := take(tc.id); !errors.Is(err, tc.want) || with() != 0 {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
	// He changes his mind, and then he is away with the second one.
	must(t, take(1))
	must(t, take(second))
	if with() != second || w.cash() != cash {
		t.Fatalf("he is with %d, and that has cost %d", with(), cash-w.cash())
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: second, To: "hamburg"}, key(1)))
	if w.comes(second); with() != second {
		t.Errorf("he is with %d in Hamburg", with())
	}
	if err := take(away); !errors.Is(err, ErrNoDogHere) || with() != second {
		t.Errorf("he does not change far from home: %v", err)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: second, To: "prague"}, key(2)))
	if with() != second {
		t.Error("he has jumped out too early")
	}
	if w.comes(second); with() != 0 {
		t.Errorf("at home he is still with %d", with())
	}
	// Somebody brings him home from anywhere.
	must(t, take(second))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: second, To: "hamburg"}, key(3)))
	must(t, take(0))
	must(t, take(0))
	if with() != 0 {
		t.Error("he has not come home")
	}
	// He does not go into the museum.
	w.stands(2, sim.Museum, 1)
	third := w.has(w.ours, "heavy", "prague")
	must(t, take(third))
	must(t, w.stand(w.home().ID, 2, third))
	if with() != 0 || !errors.Is(take(third), ErrNoDogHere) {
		t.Errorf("he is in the museum with %d", with())
	}
	// And nobody sells him.
	fourth := w.has(w.ours, "regional", "prague")
	must(t, take(fourth))
	w.exec(`DELETE FROM lease WHERE truck_id = $1`, fourth)
	must(t, w.Sell(t.Context(), w.ours, fourth, key(9)))
	if n := w.count(`SELECT count(*) FROM company WHERE dog_truck IS NOT NULL`); n != 0 {
		t.Error("he has been sold")
	}
}
