package game

import (
	"errors"
	"slices"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// quiet clears the market and stops it, so that only the test adds offers.
func (w *world) quiet() {
	w.t.Helper()
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
}

func (w *world) exec(sql string, args ...any) {
	w.t.Helper()
	if _, err := w.db.Exec(w.t.Context(), sql, args...); err != nil {
		w.t.Fatal(err)
	}
}

// sees returns the cities whose offers a company can see.
func (w *world) sees(company int64) []string {
	w.t.Helper()
	offers, err := w.Market(w.t.Context(), company)
	if err != nil || offers == nil {
		w.t.Fatalf("market = %v, %v, want a list", offers, err)
	}
	cities := []string{}
	for _, f := range offers {
		if !slices.Contains(cities, f.From) {
			cities = append(cities, f.From)
		}
	}
	return cities
}

func (w *world) wantSees(company int64, want ...string) {
	w.t.Helper()
	if got := w.sees(company); !slices.Equal(got, want) {
		w.t.Errorf("company %d sees offers in %v, want %v", company, got, want)
	}
}

func TestMarketIsHidden(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	add := func() (hamburg int64) {
		for _, c := range []string{"prague", "berlin", "kiel"} {
			w.offer(c, "rostock", 900*sim.Euro, 20*day, 25*day)
		}
		return w.offer("hamburg", "kiel", 900*sim.Euro, 20*day, 25*day)
	}
	next := add()
	w.wantSees(w.ours, "prague")
	w.wantSees(w.rival, "hamburg")
	w.wantSees(999)

	w.dispatch(keyA) // to Hamburg
	w.wantSees(w.ours, "hamburg")
	w.wantSees(w.rival, "hamburg")
	w.offer("hamburg", "berlin", 900*sim.Euro, 20*day, 25*day)
	w.book(next, keyB)
	w.wantSees(w.ours, "hamburg") // not Kiel yet
	w.arrive()
	w.wantTrip("kiel")
	w.wantSees(w.ours, "kiel")
	w.arrive()
	w.wantIn("kiel")
	w.wantSees(w.ours, "kiel")

	w.exec(`INSERT INTO truck (company_id, number, city_id, hours, hours_at) VALUES ($1, 2, 'berlin', '{}', $2)`, w.ours, w.clock.now())
	w.wantSees(w.ours, "berlin", "kiel")
	w.wantSees(w.rival, "hamburg")
	w.exec(`DELETE FROM truck WHERE id = 2`)
	w.wantSees(w.rival) // a company without a truck
}

// The answer for an offer that a company cannot see must be the same, to the
// letter, as for one that does not exist, was taken or has expired.
func TestHiddenOffersLookGone(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	hidden := w.offer("berlin", "kiel", 900*sim.Euro, day, 5*day)
	taken := w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)
	w.exec(`UPDATE freight SET company_id = $1 WHERE id = $2`, w.rival, taken)
	expired := w.offer("prague", "kiel", 900*sim.Euro, 0, 5*day)

	check := func(name string, ask func(id int64) error) {
		t.Helper()
		for _, id := range []int64{hidden, taken, expired, 999_999} {
			if err := ask(id); err != ErrFreightGone {
				t.Errorf("%s of offer %d: %v, want plainly ErrFreightGone", name, id, err)
			}
		}
	}
	quote := func(id int64) error {
		_, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: id})
		return err
	}
	quoteNext := func(id int64) error { _, err := w.Quote(t.Context(), w.ours, next(id)); return err }
	send := func(id int64) error { return w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, keyB) }
	book := func(id int64) error { return w.Book(t.Context(), w.ours, 1, id, keyB) }
	check("quote", quote)
	check("quote for later", quoteNext)
	check("dispatch", send)
	check("booking", book)
	w.dispatch(keyA)
	check("quote on the road", quoteNext)
	check("booking on the road", book)
	if !w.onMarket(hidden) {
		t.Error("the hidden offer must stay on the market")
	}

	// With a truck in Berlin the company knows the offer, so it gets a hint.
	w.exec(`INSERT INTO truck (company_id, number, city_id, hours, hours_at) VALUES ($1, 2, 'berlin', '{}', $2)`, w.ours, w.clock.now())
	if err := quoteNext(hidden); !errors.Is(err, ErrFreightElsewhere) {
		t.Errorf("quote for the wrong truck: %v, want ErrFreightElsewhere", err)
	}
}
