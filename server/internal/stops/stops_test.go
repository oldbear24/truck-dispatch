package stops

import (
	"slices"
	"strings"
	"testing"
)

func TestTheListMakesSense(t *testing.T) {
	ids, kinds, trucks := map[string]bool{}, map[string]int{}, 0
	for _, s := range All() {
		if ids[s.ID] || s.ID == "" || s.Lon < 5 || s.Lon > 23 || s.Lat < 47 || s.Lat > 56 {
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
	if len(kinds) != len(ranks) || trucks < 2_000 || len(ids) < 9_000 {
		t.Errorf("%d stops, %d for trucks, of the kinds %v", len(ids), trucks, kinds)
	}
	if s, ok := ByID("n0"); ok {
		t.Errorf("an unknown id finds %+v", s)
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
	const head = "id,kind,trucks,fuel,name,near,lon,lat\n"
	for _, text := range []string{head + "n1,fuel,yes,yes,,Town,east,50\n", head + "n1,fuel\n"} {
		if got, err := parse(text); err == nil {
			t.Errorf("%q is read as %+v", text, got)
		}
	}
	if got, err := parse(head + "n1,fuel,yes,no,\"A, B\",Town,10,50\n"); err != nil || !slices.Equal(got, []Stop{{"n1", "fuel", "A, B", "Town", false, true, 10, 50}}) {
		t.Errorf("list = %+v, %v", got, err)
	}
}
