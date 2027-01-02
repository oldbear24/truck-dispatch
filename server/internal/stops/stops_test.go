package stops

import (
	"slices"
	"strings"
	"testing"
)

func TestTheListMakesSense(t *testing.T) {
	ids, kinds, trucks := map[string]bool{}, map[string]int{}, 0
	for _, s := range All() {
		isOnMap := s.Lon > 5 && s.Lon < 24.2 && s.Lat > 46 && s.Lat < 56
		if s.Country == "FI" {
			isOnMap = s.Lon > 19 && s.Lon < 31.7 && s.Lat > 59.5 && s.Lat < 70.2
		}
		if ids[s.ID] || s.ID == "" || !isOnMap {
			t.Errorf("%+v needs an id of its own and a position on the map", s)
		}
		ids[s.ID] = true
		kinds[s.Kind]++
		if s.Trucks {
			trucks++
		}
		if got, ok := ByID(s.ID); !ok || got != s {
			t.Errorf("the id of %+v finds %+v", s, got)
		}
	}
	if len(kinds) != len(ranks) || trucks < 6_000 || len(ids) < 26_000 {
		t.Errorf("%d stops, %d for trucks, of the kinds %v", len(ids), trucks, kinds)
	}
	if s, ok := ByID("n0"); ok {
		t.Errorf("an unknown id finds %+v", s)
	}
}

// The price of fuel follows from the country, also in towns that a border cuts in two.
func TestCountryOfAStop(t *testing.T) {
	count := map[string]int{}
	for _, s := range All() {
		count[s.Country]++
	}
	if count["DE"] < 6_000 || count["CZ"] < 3_000 || count["PL"] < 8_000 || count["SK"] < 1_000 || count["AT"] < 2_500 || count["FI"] < 1_000 || count["DE"]+count["CZ"]+count["PL"]+count["SK"]+count["AT"]+count["FI"] < len(All())-20 {
		t.Errorf("stops by country: %v", count)
	}
	for id, want := range map[string]string{
		"n252556210":   "DE", // Görlitz
		"n3454054583":  "PL", // Zgorzelec
		"n1320736239":  "PL", // on the Polish side, but Görlitz is nearer
		"w109706763":   "DE", // Frankfurt (Oder)
		"w139422283":   "PL", // Słubice, right behind the bridge
		"w48035784":    "CZ", // Český Těšín
		"n1431017000":  "PL", // Cieszyn
		"n2708787717":  "CZ", // Cínovec
		"n5171323352":  "SK", // Čadca
		"w745096508":   "CZ", // Rozvadov
		"n1026517289":  "CZ", // near Prague
		"n3543524878":  "DE", // near Bremen
		"n13738225412": "PL", // Ożarowice
		"w322551671":   "AT", // Walserberg, on the side to Salzburg
		"w322551672":   "DE", // Walserberg, over the motorway
		"w316864148":   "DE", // Kiefersfelden, right before Kufstein
		"w533020665":   "AT", // Suben
	} {
		if s, ok := ByID(id); !ok || s.Country != want {
			t.Errorf("%s near %s is in %s, want %s", id, s.Near, s.Country, want)
		}
	}
}

// The licence asks for it, also when somebody copies only this file.
func TestTheListNamesItsSource(t *testing.T) {
	head, _, _ := strings.Cut(file, "\nid,")
	for _, want := range []string{"© OpenStreetMap contributors", "Open Database License (ODbL)", "https://www.openstreetmap.org/copyright"} {
		if !strings.Contains(head, want) {
			t.Errorf("stops.csv does not mention %q", want)
		}
	}
}

func TestBrokenListIsReported(t *testing.T) {
	const head = "id,kind,trucks,fuel,name,near,country,lon,lat\n"
	for _, text := range []string{head + "n1,fuel,yes,yes,,Town,DE,east,50\n", head + "n1,fuel\n"} {
		if got, err := parse(text); err == nil {
			t.Errorf("%q is read as %+v", text, got)
		}
	}
	if got, err := parse(head + "n1,fuel,yes,no,\"A, B\",Town,DE,10,50\n"); err != nil || !slices.Equal(got, []Stop{{"n1", "fuel", "A, B", "Town", false, true, 10, 50, "DE"}}) {
		t.Errorf("list = %+v, %v", got, err)
	}
}
