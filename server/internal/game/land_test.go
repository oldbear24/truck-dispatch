package game

import (
	"errors"
	"math"
	"slices"
	"sync"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// Kiel, Hamburg and Rostock lie behind the sea here: they have roads to each other, and nobody asks the
// route planner for one to the mainland.
func TestNoRoadsToAnotherLand(t *testing.T) {
	w := newRegion(t)
	island := []string{"kiel", "hamburg", "rostock"}
	for _, city := range island {
		w.atlas[city].land = "island"
	}
	for city := range w.atlas {
		for _, other := range w.othersOf(city) {
			if slices.Contains(island, city) != slices.Contains(island, other) {
				t.Errorf("%s has %s as a neighbour", city, other)
			}
		}
	}
	if others := w.othersOf("kiel"); len(others) != 2 {
		t.Errorf("the neighbours of Kiel are %v", others)
	}
	for _, tc := range []struct {
		to     string
		isRoad bool
	}{{"hamburg", true}, {"hanover", false}} {
		var asked []routing.LonLat
		w.router = countingRouter{mapRouter{}, new(sync.Mutex), &asked}
		from, to := w.atlas["kiel"].places[0], w.atlas[tc.to].places[0]
		_, err := w.askWay(t.Context(), way{from.ID, to.ID, routing.Artic40}, from.position(), to.position())
		if errors.Is(err, routing.ErrNoRoute) == tc.isRoad || (len(asked) > 0) != tc.isRoad {
			t.Errorf("to %s: %v, asked for %v", tc.to, err, asked)
		}
	}
}

func TestNoRoadBecomesShorterThroughAnotherLand(t *testing.T) {
	from := (growth{land: "island"}).ways()
	if km := from.shortest(routing.LonLat{Lon: 10, Lat: 53}, routing.LonLat{Lon: 14, Lat: 50}); !math.IsInf(km, 1) {
		t.Errorf("a road through an island can be as short as %v m", km)
	}
}
