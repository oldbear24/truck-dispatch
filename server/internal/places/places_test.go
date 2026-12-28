package places

import (
	"math"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestEveryCityHasPlacesForAllCargo(t *testing.T) {
	byCity := map[string][]Place{}
	for _, p := range All() {
		byCity[p.City] = append(byCity[p.City], p)
	}
	if len(byCity) != 31 {
		t.Errorf("%d cities have places, want 31", len(byCity))
	}
	for city, list := range byCity {
		of := map[sim.PlaceKind]int{}
		for _, p := range list {
			of[sim.PlaceKind(p.Kind)]++
		}
		if n := len(list) - of[sim.Town] - of[sim.Customer]; n < 3 || n > 5 || of[sim.Town] != 3 || of[sim.Customer] != 1 {
			t.Errorf("%s has %d places for trucks, %d towns and %d customers, want 3 to 5, 3 and 1", city, n, of[sim.Town], of[sim.Customer])
		}
		// All cargo, also what this city is not known for: a world can give any
		// need to any city, and a gap would show which one has it.
		for _, c := range sim.Truck.Cargoes {
			if !slices.ContainsFunc(list, func(p Place) bool { return c.Suits(sim.PlaceKind(p.Kind)) }) {
				t.Errorf("%s has no place for %s", city, c.ID)
			}
		}
	}
}

func TestPlacesMakeSense(t *testing.T) {
	ids, names := map[string]bool{}, map[string]bool{}
	position := map[string]Place{}
	for _, p := range All() {
		if ids[p.ID] || names[p.City+p.Name] || !regexp.MustCompile(`^[a-z-]+$`).MatchString(p.ID) || !strings.HasPrefix(p.ID, p.City+"-") {
			t.Errorf("%+v needs an id and a name of its own", p)
		}
		ids[p.ID], names[p.City+p.Name] = true, true
		if !slices.Contains(sim.PlaceKinds, sim.PlaceKind(p.Kind)) {
			t.Errorf("%s has the unknown kind %q", p.ID, p.Kind)
		}
		for _, other := range position {
			km := 111.2 * math.Hypot((p.Lon-other.Lon)*math.Cos(p.Lat*math.Pi/180), p.Lat-other.Lat)
			farthest := 30.0
			if slices.Contains([]string{p.Kind, other.Kind}, string(sim.Town)) {
				farthest = 60 // the towns lie around the city
			}
			if same := other.City == p.City; same && (km < 0.5 || km > farthest) || !same && km < 30 {
				t.Errorf("%s and %s are %.1f km apart", p.ID, other.ID, km)
			}
		}
		position[p.ID] = p
	}
}

// The licence asks for it, also when somebody copies only this file.
func TestTheListNamesItsSource(t *testing.T) {
	head, _, _ := strings.Cut(list, "\nid,")
	for _, want := range []string{"© OpenStreetMap contributors", "Open Database License (ODbL)", "https://www.openstreetmap.org/copyright"} {
		if !strings.Contains(head, want) {
			t.Errorf("places.csv does not mention %q", want)
		}
	}
}

func TestBrokenListIsReported(t *testing.T) {
	for _, text := range []string{"id,city,kind,name,lon,lat\na,b,port,Name,east,50\n", "id,city\na\n"} {
		if got, err := parse(text); err == nil {
			t.Errorf("%q is read as %+v", text, got)
		}
	}
}
