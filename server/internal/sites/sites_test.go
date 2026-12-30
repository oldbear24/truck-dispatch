package sites

import (
	"math"
	"regexp"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
)

func far(aLon, aLat, bLon, bLat float64) float64 { // km
	return 111.2 * math.Hypot((aLon-bLon)*math.Cos(aLat*math.Pi/180), aLat-bLat)
}

func TestSitesMakeSense(t *testing.T) {
	ids, names, byCity := map[string]bool{}, map[string]bool{}, map[string][]Site{}
	for _, s := range All() {
		if ids[s.ID] || !regexp.MustCompile(`^[a-z0-9-]+$`).MatchString(s.ID) || !strings.HasPrefix(s.ID, s.City+"-") {
			t.Errorf("%+v needs an id of its own", s)
		}
		if names[s.City+s.Name] || s.Name == "" || len([]rune(s.Name)) > 70 {
			t.Errorf("%+v needs a name that no other site of the city has", s)
		}
		ids[s.ID], names[s.City+s.Name] = true, true
		if s.MotorwayMinutes < 1 || s.MotorwayMinutes > 90 || len(s.Country) != 2 {
			t.Errorf("%+v is strange", s)
		}
		for _, other := range byCity[s.City] {
			if km := far(s.Lon, s.Lat, other.Lon, other.Lat); km < 0.3 || km > 32 {
				t.Errorf("%s and %s are %.1f km apart", s.ID, other.ID, km)
			}
		}
		byCity[s.City] = append(byCity[s.City], s)
		if got, ok := ByID(s.ID); !ok || got != s {
			t.Errorf("the id of %+v finds %+v", s, got)
		}
	}
	for city, list := range byCity {
		if len(list) < 20 || len(list) > 40 || len(In(city)) != len(list) {
			t.Errorf("%s has %d sites, want 20 to 40", city, len(list))
		}
	}
	if s, ok := ByID("nowhere"); ok || len(In("nowhere")) != 0 {
		t.Errorf("an unknown id finds %+v", s)
	}
}

// A yard is no place where others load, and every city has some near its places.
func TestSitesAreAwayFromThePlaces(t *testing.T) {
	near := map[string]int{}
	cities := map[string]bool{}
	for _, p := range places.All() {
		cities[p.City] = true
		for _, s := range All() {
			km := far(s.Lon, s.Lat, p.Lon, p.Lat)
			if km < 0.3 {
				t.Errorf("%s is only %.2f km away from %s", s.ID, km, p.ID)
			}
			if s.City == p.City && km < 6 {
				near[p.City]++
			}
		}
	}
	for city := range cities {
		if near[city] < 5 || len(In(city)) == 0 {
			t.Errorf("%s has %d sites, and only %d times one of them is near a place", city, len(In(city)), near[city])
		}
	}
}

// Brands and companies do not belong into the game.
func TestNamesAreNoCompanies(t *testing.T) {
	company := regexp.MustCompile(`(?i)gmbh|\bag\b|s\.r\.o|a\.s\.|sp\. z|\bbmw\b|\baudi\b|volkswagen|škoda auto|amazon|\bikea\b|\bdhl\b|voestalpine|\blidl\b|\baldi\b|siemens ag|infineon`)
	for _, s := range All() {
		if company.MatchString(s.Name) {
			t.Errorf("%s has the name of a company: %s", s.ID, s.Name)
		}
	}
}

// Nobody may change the list for others.
func TestListsAreCopies(t *testing.T) {
	In(All()[0].City)[0].Name = "changed"
	All()[0].Name = "changed"
	if name := All()[0].Name; name == "changed" {
		t.Error("somebody can change the list")
	}
}

// The licence asks for it, also when somebody copies only this file.
func TestTheListNamesItsSource(t *testing.T) {
	head, _, _ := strings.Cut(file, "\nid,")
	for _, want := range []string{"© OpenStreetMap contributors", "Open Database License (ODbL)", "https://www.openstreetmap.org/copyright"} {
		if !strings.Contains(head, want) {
			t.Errorf("sites.csv does not mention %q", want)
		}
	}
}

func TestBrokenListIsReported(t *testing.T) {
	const head = "id,city,name,lon,lat,motorway_minutes,country\n"
	for _, text := range []string{"", head + "a,b,Name,east,50,3,DE\n", head + "a,b,Name,10,50,soon,DE\n", head + "a,b\n"} {
		if got, err := Parse(text); err == nil {
			t.Errorf("%q is read as %+v", text, got)
		}
	}
}
