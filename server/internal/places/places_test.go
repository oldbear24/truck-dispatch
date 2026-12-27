package places

import (
	"strings"
	"testing"
)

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
