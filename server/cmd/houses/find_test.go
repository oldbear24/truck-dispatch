package main

import (
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/osm"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

func TestIsHome(t *testing.T) {
	for _, tc := range []struct {
		tags map[string]string
		want bool
	}{
		{map[string]string{"building": "apartments"}, true},
		{map[string]string{"building": "house"}, false},
		{map[string]string{"building": "apartments", "tourism": "hotel"}, false},
		{map[string]string{"building": "apartments", "ruins": "yes"}, false},
		{map[string]string{"building": "construction", "construction": "apartments"}, false},
	} {
		if got := isHome(tc.tags); got != tc.want {
			t.Errorf("%v: %v", tc.tags, got)
		}
	}
}

func TestChoose(t *testing.T) {
	site := sites.In("prague")[0]
	at := func(north float64) osm.Point { return osm.Point{Lat: site.Lat + north/degree, Lon: site.Lon} } // km
	next := at(1.02)
	m := &maps{
		houses: []named{
			{"", at(1)}, // its street comes from the address next to it
			{"Dlouhá", at(1.1)},
			{"Dlouhá", at(2)},
			{"", at(2.5)}, // nobody knows its street
			{"Nová", at(3)},
			{"Nová", at(50)},
		},
		streets: map[[2]int][]named{field(next): {{"Krátká", next}}},
		parts:   []named{{"Kopec", at(1)}},
	}
	got := map[string]string{}
	for _, h := range m.choose("prague") {
		got[h.ID] = h.Name
	}
	// The second one in Dlouhá is too near to the first house, and the third one lies in the same part.
	if len(got) != 3 || got["prague-kratka"] != "Krátká, Kopec" || got["prague-dlouha"] != "Dlouhá, Kopec" || got["prague-nova"] != "Nová, Kopec" {
		t.Errorf("houses = %v", got)
	}
}
