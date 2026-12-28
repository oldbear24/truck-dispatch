package game

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) films(company int64) []FilmInfo {
	w.t.Helper()
	films, err := w.Films(w.t.Context(), company)
	if err != nil {
		w.t.Fatal(err)
	}
	return films
}

func TestFilmOfASeason(t *testing.T) {
	w := newWorld(t)
	if films := w.films(w.ours); films == nil || len(films) != 0 {
		t.Errorf("films = %v before the first trip, want an empty list", films)
	}
	if _, err := w.Film(t.Context(), w.ours, 0); !errors.Is(err, ErrNotFound) {
		t.Errorf("a film without a trip: %v", err)
	}

	// Spring: an empty trip, a load that needs a short drive first, and a new truck.
	w.visit("berlin")
	other := w.atlas["berlin"].places[1].ID
	load := w.offerAt(other, w.main("prague"), 1_500*sim.Euro, day, 10*day)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyB); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	w.earn(50_000 * sim.Euro)
	w.acquire("buy", "bozena", 1) // its trailer is no news
	leased := w.getTrailer("lease", sim.Curtain, 2)
	w.getTrailer("buy", sim.Tipper, 3)
	// The one behind the truck goes back instead, and the leased one has still been there.
	w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'prague' WHERE id = $1`, ownTrailer)
	w.exec(`UPDATE trailer SET truck_id = 1, city_id = NULL WHERE id = $1`, leased)
	must(t, w.ReturnTrailer(t.Context(), w.ours, leased, key(4)))
	if r := w.lines("deposit"); len(r) != 2 || r[0].Amount <= 0 || len(w.yard()) != 3 {
		t.Fatalf("deposits = %+v, and %d trailers", r, len(w.yard()))
	}

	// One trip is on the road when summer begins, and belongs to summer.
	summer := w.Game.clock.DayStart(sim.DaysInSeason)
	w.clock.advance(summer.Sub(w.clock.now()) - time.Hour)
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	if films := w.films(w.ours); !slices.Equal(films, []FilmInfo{{Season: 0, Trips: 2}}) {
		t.Errorf("films = %+v in spring", films)
	}
	w.visit("hamburg")
	if films := w.films(w.ours); !slices.Equal(films, []FilmInfo{{Season: 1, Trips: 1}, {Season: 0, Trips: 2, IsOver: true}}) {
		t.Errorf("films = %+v in summer", films)
	}
	if films := w.films(w.rival); len(films) != 0 {
		t.Errorf("a rival has films of our trips: %+v", films)
	}

	spring, err := w.Film(t.Context(), w.ours, 0)
	if err != nil {
		t.Fatal(err)
	}
	if !spring.IsOver || spring.Trips != 2 || len(spring.Shown) != 2 || len(spring.Vehicles) != 1 || spring.Vehicles[0].Type != "truck" || spring.Vehicles[0].Name == "" {
		t.Fatalf("spring = %+v", spring)
	}
	if r := spring.Trailers; len(r) != 2 || r[0].Kind != sim.Curtain || r[1].Kind != sim.Tipper || r[0].At > r[1].At {
		t.Errorf("trailers = %+v, want the leased one and the tipper, each once", r)
	}
	first, second := spring.Shown[0], spring.Shown[1]
	if first.To != "berlin" || !first.IsFirstVisit || second.To != "prague" || second.IsFirstVisit {
		t.Errorf("first visits: %s %v and %s %v, want only Berlin", first.To, first.IsFirstVisit, second.To, second.IsFirstVisit)
	}
	if len(first.Legs) != 1 || len(second.Legs) != 2 || second.Legs[0].Loaded || !second.Legs[1].Loaded || second.Segments[0].StartsAt != second.DepartedAt {
		t.Errorf("legs = %+v and %+v", first.Legs, second.Legs)
	}
	// The money of the film is the money of the reports.
	reports := w.finished()
	if first.Profit != reports[2].Profit || second.Profit != reports[1].Profit || second.Profit <= 0 {
		t.Errorf("the film shows %d and %d cents, the reports %+v", first.Profit, second.Profit, reports)
	}
	for _, trip := range spring.Shown {
		for _, l := range trip.Legs {
			if _, ok := spring.Roads[l.RouteID]; !ok {
				t.Errorf("the road %s of trip %d is missing", l.RouteID, trip.ID)
			}
		}
	}
	for _, tc := range []struct {
		name    string
		company int64
		season  int
	}{{"a rival", w.rival, 0}, {"the future", w.ours, 2}, {"before the world", w.ours, -1}} {
		if f, err := w.Film(t.Context(), tc.company, tc.season); !errors.Is(err, ErrNotFound) {
			t.Errorf("%s: %+v, %v", tc.name, f, err)
		}
	}
}

// The film shows the week in which the money came, so the two must agree at the
// edge between two seasons, too.
func TestEveryTripIsInOneFilm(t *testing.T) {
	w := newWorld(t)
	w.visit("berlin")
	edge := w.Game.clock.DayStart(sim.DaysInSeason)
	for _, tc := range []struct {
		at     time.Time
		season int
	}{{edge.Add(-time.Millisecond), 0}, {edge, 1}} {
		w.exec(`UPDATE trip SET arrives_at = $1`, tc.at)
		w.clock.advance(edge.Add(time.Hour).Sub(w.clock.now()))
		for season := range 2 {
			f, err := w.Film(t.Context(), w.ours, season)
			if got := err == nil && len(f.Shown) == 1; got != (season == tc.season) {
				t.Errorf("a trip that ends at %v is in the film of season %d: %v", tc.at, season, got)
			}
		}
		if films := w.films(w.ours); len(films) != 1 || films[0].Season != tc.season {
			t.Errorf("films = %+v for a trip that ends at %v", films, tc.at)
		}
	}
}
