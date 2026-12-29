package sites

import (
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// A mistake in the list would only show when the first company wants to go there.
func TestSitesMakeSense(t *testing.T) {
	cities := map[string][]places.Place{}
	for _, p := range places.All() {
		cities[p.City] = append(cities[p.City], p)
	}
	seen := map[string]bool{}
	for _, s := range All() {
		if s.ID == "" || seen[s.ID] || s.Name == "" || len(s.Country) != 2 || s.Motorway < 0 || s.Motorway > 90 {
			t.Errorf("site = %+v", s)
		}
		seen[s.ID] = true
		near := false
		for _, p := range cities[s.City] {
			near = near || routing.Distance(routing.LonLat{Lon: p.Lon, Lat: p.Lat}, routing.LonLat{Lon: s.Lon, Lat: s.Lat}) < 25_000
		}
		if !near {
			t.Errorf("%s is far away from %q", s.ID, s.City)
		}
		if x, ok := ByID(s.ID); !ok || x != s {
			t.Errorf("%s is found as %+v", s.ID, x)
		}
	}
	for city := range cities {
		if len(In(city)) == 0 {
			t.Errorf("nobody can have a yard in %s", city)
		}
	}
	if _, ok := ByID("nowhere"); ok {
		t.Error("a site that does not exist is found")
	}
}

func TestParse(t *testing.T) {
	for _, text := range []string{"id,city,name,lon,lat,motorway_minutes,country\na,b,c,x,2,3,DE\n", "id,city,name,lon,lat,motorway_minutes,country\na,b,c,1,2\n"} {
		if list, err := parse(text); err == nil {
			t.Errorf("%q is %+v", text, list)
		}
	}
}
