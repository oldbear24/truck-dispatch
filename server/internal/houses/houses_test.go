package houses

import (
	"math"
	"regexp"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

func far(aLon, aLat, bLon, bLat float64) float64 { // km
	return 111.2 * math.Hypot((aLon-bLon)*math.Cos(aLat*math.Pi/180), aLat-bLat)
}

func TestHousesMakeSense(t *testing.T) {
	ids, names := map[string]bool{}, map[string]bool{}
	for _, h := range All() {
		if ids[h.ID] || !regexp.MustCompile(`^[a-z0-9-]+$`).MatchString(h.ID) || !strings.HasPrefix(h.ID, h.City+"-") {
			t.Errorf("%+v needs an id of its own", h)
		}
		if names[h.City+h.Name] || h.Name == "" || len([]rune(h.Name)) > 70 {
			t.Errorf("%+v needs a name that no other house of the city has", h)
		}
		if street, _, _ := strings.Cut(h.Name, ","); regexp.MustCompile(` \d+[a-z]?$`).MatchString(street) { // a part of a city can have one
			t.Errorf("%+v has a number, and real people live there", h)
		}
		ids[h.ID], names[h.City+h.Name] = true, true
		if got, ok := ByID(h.ID); !ok || got != h {
			t.Errorf("the id of %+v finds %+v", h, got)
		}
	}
	if h, ok := ByID("nowhere"); ok || len(In("nowhere")) != 0 {
		t.Errorf("an unknown id finds %+v", h)
	}
}

// Every city has some, and most places for a yard have one near.
func TestHousesAreNearTheYards(t *testing.T) {
	near, all := 0, 0
	for _, s := range sites.All() {
		list := In(s.City)
		if len(list) < 6 {
			t.Fatalf("%s has %d houses, want at least 6", s.City, len(list))
		}
		least := math.Inf(1)
		for _, h := range list {
			least = min(least, far(s.Lon, s.Lat, h.Lon, h.Lat))
		}
		if all++; least < 3 {
			near++
		}
		if least > 20 {
			t.Errorf("%s is %.1f km away from the next house", s.ID, least)
		}
	}
	t.Logf("%d of %d places for a yard have a house within 3 km", near, all)
	if near < all*8/10 {
		t.Errorf("only %d of %d places for a yard have a house within 3 km", near, all)
	}
}
