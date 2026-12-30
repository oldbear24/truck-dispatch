package game

import (
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

func (w *world) letters(company int64) []Letter {
	w.t.Helper()
	letters, err := w.Letters(w.t.Context(), company)
	if err != nil || letters == nil {
		w.t.Fatalf("letters = %v, %v, want a list", letters, err)
	}
	return letters
}

// wantLetters checks which letters our company has, the latest first.
func (w *world) wantLetters(want ...string) {
	w.t.Helper()
	var got []string
	for _, l := range w.letters(w.ours) {
		got = append(got, l.ID)
	}
	if fmt.Sprint(got) != fmt.Sprint(want) {
		w.t.Errorf("letters = %v, want %v", got, want)
	}
	if n, err := w.UnreadLetters(w.t.Context(), w.ours); err != nil || n != len(want) {
		w.t.Errorf("%d unread letters, %v, want %d", n, err, len(want))
	}
}

func TestFirstLetter(t *testing.T) {
	w := newWorld(t)
	w.wantLetters(story.Start)
	l := w.letters(w.ours)[0]
	if l.At != w.clock.now().UnixMilli() || l.Read || l.Title != story.Letters[0].Title || l.Text != story.Letters[0].Text {
		t.Errorf("letter = %+v", l)
	}
	w.clock.advance(day)
	w.start(w.db)
	if again := w.letters(w.ours); len(again) != 1 || again[0] != l {
		t.Errorf("letters after a restart = %+v, want the same one", again)
	}
	if list := w.letters(999); len(list) != 0 {
		t.Errorf("nobody has the letters %+v", list)
	}
}

// An empty trip to another city loses money, so it brings two letters. They
// come with the arrival and not before.
func TestLettersOnTheRoad(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA) // drives for 9 h 15 min, without a daily rest
	arrival := w.truck().Trip.ArrivesAt
	id := w.offer("hamburg", "prague", 2_000*sim.Euro, 2*day, 5*day)
	q := w.quote(next(id))
	w.book(id, keyB)
	w.clock.advance(tripTime - time.Minute)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantLetters(story.Start)
	w.clock.advance(time.Minute)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantLetters(story.FirstLoss, story.FirstCity, story.Start)
	for _, l := range w.letters(w.ours)[:2] {
		if l.At != arrival {
			t.Errorf("%s came at %d, want the arrival at %d", l.ID, l.At, arrival)
		}
	}

	// The driver loads for an hour and has to rest then.
	if stagesOf(q.Segments[:2]) != "load rest" || q.Profit <= 0 {
		t.Fatalf("quote = %+v, want a rest and a profit", q)
	}
	rest := q.Segments[1].StartsAt
	w.clock.advance(time.UnixMilli(rest).Sub(w.clock.now()) - time.Millisecond)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantLetters(story.FirstLoss, story.FirstCity, story.Start)
	w.clock.advance(5 * day) // the server is down until long after the arrival
	w.start(w.db)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantIn("prague")
	w.wantLetters(story.FirstRest, story.FirstLoss, story.FirstCity, story.Start)
	if l := w.letters(w.ours)[0]; l.At != rest {
		t.Errorf("the letter came at %d, want the beginning of the rest at %d", l.At, rest)
	}

	// No letter comes twice, whatever happens.
	before := w.letters(w.ours)
	w.visit("berlin")
	w.exec(`UPDATE game_event SET done_at = NULL WHERE kind = 'segment_end'`)
	w.start(w.db)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if after := w.letters(w.ours); fmt.Sprint(after) != fmt.Sprint(before) {
		t.Errorf("letters = %+v, were %+v", after, before)
	}
	if n := w.letters(w.rival); len(n) != 1 {
		t.Errorf("the rival has the letters %+v", n)
	}
}

func TestLetterForATiredDriverWhoRestsAtOnce(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE driver SET hours = $1, hours_at = $2 WHERE id = (SELECT driver_id FROM truck WHERE id = 1)`,
		sim.DriverHours{SinceBreak: time.Hour, DrivenToday: 9 * time.Hour, OnShift: 12*time.Hour + 30*time.Minute}, w.clock.now())
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 5*day)}
	if q := w.quote(order); q.Segments[0].Kind != "rest" {
		t.Fatalf("quote = %+v, want a rest first", q)
	}
	w.wantLetters(story.Start) // a quote brings nothing
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	w.wantLetters(story.FirstRest, story.Start)
}

func TestLetterAfterALoss(t *testing.T) {
	for _, tc := range []struct {
		name   string
		reward sim.Money
		dueIn  time.Duration
		want   string
	}{
		{"a profit", 1_000 * sim.Euro, 5 * day, "[first_city start]"},
		{"a bad price", 300 * sim.Euro, 5 * day, "[first_loss first_city start]"},
		{"a late delivery", 800 * sim.Euro, time.Hour, "[first_loss first_city start]"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t)
			order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", tc.reward, day, tc.dueIn)}
			q := w.quote(order)
			if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
				t.Fatal(err)
			}
			w.arrive()
			var got []string
			for _, l := range w.letters(w.ours) {
				got = append(got, l.ID)
			}
			if fmt.Sprint(got) != tc.want {
				t.Errorf("letters = %v after a profit of %d, want %s", got, q.Profit, tc.want)
			}
		})
	}
}

// The van counts like the truck. A trip at home, and the way back home, are no
// visits to another city.
func TestLetterFromAnotherCity(t *testing.T) {
	w := newVanWorld(t)
	order := Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	w.finish(van)
	w.wantLetters(story.Start)

	w.exec(`UPDATE truck SET city_id = 'kiel', place_id = $1 WHERE id = $2`, w.main("kiel"), van) // as in a company from an older version
	w.exec(`INSERT INTO letter VALUES ($1, 'first_loss', $2)`, w.ours, w.clock.now().Add(-day))
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) VALUES
		('kiel', 'prague', $1, $2, 'van35', 700000, 3600000, '[]'), ('prague', 'kiel', $2, $1, 'van35', 700000, 3600000, '[]')`, w.main("kiel"), w.main("prague"))
	for i, city := range []string{"prague", "kiel"} {
		if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: city}, fmt.Sprintf("00000000-0000-4000-8000-%012d", i)); err != nil {
			t.Fatal(err)
		}
		w.finish(van)
		if city == "prague" {
			w.wantLetters(story.Start, story.FirstLoss)
		}
	}
	w.wantLetters(story.FirstCity, story.Start, story.FirstLoss)
}

func TestReadingLetters(t *testing.T) {
	w := newWorld(t)
	ctx := t.Context()
	var wg sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		wg.Go(func() { errs[i] = w.ReadLetter(ctx, w.ours, story.Start) })
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		t.Errorf("reading it again must succeed: %v", err)
	}
	if n, err := w.UnreadLetters(ctx, w.ours); err != nil || n != 0 || !w.letters(w.ours)[0].Read {
		t.Errorf("%d unread letters, %v", n, err)
	}
	if n, err := w.UnreadLetters(ctx, w.rival); err != nil || n != 1 {
		t.Errorf("the rival has %d unread letters, %v, want 1", n, err)
	}

	// Nobody can find out which letters exist.
	missing := w.ReadLetter(ctx, w.ours, "nonsense")
	for _, l := range story.Letters[1:] {
		if err := w.ReadLetter(ctx, w.ours, l.ID); !errors.Is(err, ErrNotFound) || err.Error() != missing.Error() {
			t.Errorf("%s: %v, want the same as for nonsense: %v", l.ID, err, missing)
		}
	}
	w.wantReadAfterRestart()

	// A letter from a later version does not stop this one.
	w.exec(`INSERT INTO letter VALUES ($1, 'from_the_future', $2)`, w.ours, w.clock.now())
	if list := w.letters(w.ours); len(list) != 1 {
		t.Errorf("letters = %+v", list)
	}
	if n, err := w.UnreadLetters(ctx, w.ours); err != nil || n != 0 {
		t.Errorf("%d unread letters, %v, but nobody can read them", n, err)
	}
}

func (w *world) wantReadAfterRestart() {
	w.t.Helper()
	w.start(w.db)
	if list := w.letters(w.ours); len(list) != 1 || !list[0].Read || !strings.HasPrefix(list[0].Text, "My dear,") {
		w.t.Errorf("letters after a restart = %+v", list)
	}
}

// The letter about the yard comes with the second truck, whether it is bought or leased. A
// van is no truck, and nobody gets the letter twice.
func TestLetterWithTheSecondTruck(t *testing.T) {
	for _, how := range []string{"buy", "lease"} {
		t.Run(how, func(t *testing.T) {
			w := newWorld(t)
			w.earn(500_000 * sim.Euro)
			get := func(kind sim.VehicleType, how string, k int) (int64, error) {
				for _, m := range sim.Models {
					if m.Type.ID == kind.ID && m.Price > 0 && (how == "buy" || m.Terms != nil) {
						return w.Acquire(t.Context(), w.ours, Purchase{m.ID, how, "Rosa"}, key(k))
					}
				}
				t.Fatalf("nobody can %s a %s", how, kind.ID)
				return 0, nil
			}
			_, err := get(sim.Van, "buy", 1)
			must(t, err)
			w.wantLetters(story.Start)
			for range 2 { // and once more with the same key
				_, err := get(sim.Truck, how, 2)
				must(t, err)
			}
			w.wantLetters(story.SecondTruck, story.Start)
			must(t, w.ReadLetter(t.Context(), w.ours, story.SecondTruck))
			_, err = get(sim.Truck, how, 3)
			must(t, err)
			w.start(w.db)
			if l := w.letters(w.ours); len(l) != 2 || !l[0].Read || len(w.letters(w.rival)) != 1 {
				t.Errorf("letters = %+v, and %+v for the rival", l, w.letters(w.rival))
			}
		})
	}
}

// Whoever had two trucks before the letter was written gets it with the update.
func TestLetterForOldCompaniesWithTwoTrucks(t *testing.T) {
	w := newWorld(t)
	w.has(w.ours, "bozena", "prague")
	w.has(w.rival, "bozena", "hamburg")
	w.exec(`UPDATE truck SET gone_at = now(), city_id = NULL, place_id = NULL, driver_id = NULL WHERE id = (SELECT max(id) FROM truck WHERE company_id = $1)`, w.rival)
	w.start(w.db)
	w.wantLetters(story.SecondTruck, story.Start)
	if l := w.letters(w.rival); len(l) != 1 {
		t.Errorf("a company with one truck and a sold one has %+v", l)
	}
}
