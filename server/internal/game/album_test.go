package game

import (
	"errors"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) album(company int64) []Sticker {
	w.t.Helper()
	list, err := w.Album(w.t.Context(), company)
	must(w.t, err)
	return list
}

func TestAlbumOfTheRoad(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	if list := w.album(w.ours); list == nil || len(list) != 0 {
		t.Fatalf("a new album: %#v", list)
	}
	stick := func(company int64, sticker string, truck int64) bool {
		t.Helper()
		isNew, err := w.Stick(t.Context(), company, sticker, truck)
		must(t, err)
		return isNew
	}
	if _, err := w.Stick(t.Context(), w.ours, "cow", 1); !errors.Is(err, ErrNotDriving) {
		t.Errorf("a truck in the yard: %v", err)
	}
	if _, err := w.Stick(t.Context(), w.ours, "cow", 99); !errors.Is(err, ErrNotDriving) {
		t.Errorf("no truck: %v", err)
	}
	// Half of the way from Prague to Hamburg is near Berlin or Dresden, and the page gets the next city.
	w.exec(`UPDATE route_cache r SET points = format('[[%s,%s,0],[13.4,52.5,%s],[10.0,53.5,%s]]', a.lon, a.lat, r.drive_ms / 2, r.drive_ms)::jsonb FROM place a WHERE a.id = r.from_place AND r.to_city = 'hamburg'`)
	w.dispatch(keyA)
	if !stick(w.ours, "cow", 1) || w.album(w.ours)[0] != (Sticker{"cow", w.clock.now().UnixMilli(), "prague", 1, false}) {
		t.Errorf("album = %+v", w.album(w.ours))
	}
	w.clock.advance(tripTime / 2)
	w.events()
	if stick(w.ours, "cow", 1) {
		t.Error("a second cow")
	}
	if !stick(w.ours, "stork", 1) || w.album(w.ours)[0].City != "berlin" || w.album(w.ours)[1].City != "prague" {
		t.Errorf("album = %+v", w.album(w.ours))
	}
	if _, err := w.Stick(t.Context(), w.ours, "unicorn", 1); err == nil {
		t.Error("a unicorn")
	}
	// Somebody else can ride along with this truck, too, and has an album of his own.
	if len(w.album(w.rival)) != 0 || !stick(w.rival, "cow", 1) || len(w.album(w.rival)) != 1 || len(w.album(w.ours)) != 2 {
		t.Errorf("albums = %+v and %+v", w.album(w.ours), w.album(w.rival))
	}
	// Twice at the same moment is once.
	var wait sync.WaitGroup
	var mu sync.Mutex
	n := 0
	for range 8 {
		wait.Go(func() {
			isNew, err := w.Stick(t.Context(), w.ours, "hay", 1)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				t.Error(err)
			} else if isNew {
				n++
			}
		})
	}
	wait.Wait()
	if n != 1 || len(w.album(w.ours)) != 3 {
		t.Errorf("%d times new, album = %+v", n, w.album(w.ours))
	}
	w.arrive()
	if _, err := w.Stick(t.Context(), w.ours, "deer", 1); !errors.Is(err, ErrNotDriving) {
		t.Errorf("after the trip: %v", err)
	}
}

func TestCollectionsAreInOrder(t *testing.T) {
	w := newEarth(t)
	kindOf := func(id string) sim.PlaceKind { p, _ := w.atlas.place(id); return p.Kind }
	seen := map[string]bool{}
	for _, s := range Stickers {
		if seen[s] || s == "" || len(s) > 30 {
			t.Errorf("sticker %q", s)
		}
		seen[s] = true
	}
	countries, kinds := map[string]bool{}, map[string]int{}
	for _, r := range places.GreatRoads() {
		if seen[r.ID] || r.Name == "" || r.Fact == "" || len(r.Through) < 3 {
			t.Errorf("road %+v", r)
		}
		seen[r.ID], countries[r.Country] = true, true
		kinds[r.Kind]++
		if v := sim.VehicleTypeByID(r.Vehicle); w.atlas.cityOf(r.From) == "" || w.atlas.cityOf(r.To) == "" || !isSight(r.From) && !v.Suits(kindOf(r.From)) || !v.Suits(kindOf(r.To)) {
			t.Errorf("%s is on no road for a %s from %s to %s", r.ID, r.Vehicle, r.From, r.To)
		}
		if _, _, ok := along(roadOf(r, time.Hour), r); !ok {
			t.Errorf("nobody can get %s", r.ID)
		}
		for _, other := range places.GreatRoads() {
			if _, _, ok := along(roadOf(r, time.Hour), other); ok != (r.ID == other.ID) {
				t.Errorf("%s and %s are the same road", r.ID, other.ID)
			}
		}
	}
	for _, c := range []string{"AT", "CZ", "DE", "PL", "SK"} {
		if !countries[c] {
			t.Errorf("no great road in %s", c)
		}
	}
	if len(kinds) != 3 || kinds["pass"] == 0 || kinds["tunnel"] == 0 || kinds["bridge"] == 0 {
		t.Errorf("kinds = %v", kinds)
	}
}
