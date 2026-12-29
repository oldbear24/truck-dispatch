package main

import "testing"

// box draws the border of a region as a square, out of one way for each side.
func box(country string, isAll bool, low, high point, sides ...int64) *region {
	r := &region{country: country, isAll: isAll}
	corners := []point{low, {low.lat, high.lon}, high, {high.lat, low.lon}}
	ways, places := map[int64][]int64{}, map[int64]*point{}
	for i := range corners {
		places[int64(i)] = &corners[i]
		r.ways = append(r.ways, int64(i))
	}
	for _, i := range sides {
		ways[i] = []int64{i, (i + 1) % 4}
	}
	r.draw(ways, places)
	return r
}

func TestCountryOf(t *testing.T) {
	// Saxony is a part of Germany, with Czechia to the south and Poland to the east.
	// Nobody has the whole border of Germany or Poland, and Bavaria is not on the map.
	regions := []*region{
		box("DE", false, point{50, 12}, point{51, 15}, 0, 1, 2, 3),
		box("DE", true, point{50, 9}, point{54, 15}, 0, 1),
		box("CZ", true, point{48, 12}, point{50, 18}, 0, 1, 2, 3),
		box("PL", true, point{50, 15}, point{54, 23}, 3),
		box("DE", false, point{49, 10}, point{50.5, 12}, 1), // Bavaria
		box("AT", true, point{46, 10}, point{48, 17}, 2),
	}
	if regions[1].isWhole || !regions[0].isWhole || !regions[2].isWhole {
		t.Fatal("a border with a hole says what is inside")
	}
	for name, tc := range map[string]struct {
		at   point
		want string
	}{
		"in Saxony":                   {point{50.5, 13}, "DE"},
		"in Czechia":                  {point{49.99, 13}, "CZ"},
		"just behind the Polish side": {point{50.5, 15.01}, "PL"},
		"in Bavaria":                  {point{50.2, 11.98}, "DE"},
		"in Bavaria, near Czechia":    {point{49.5, 11.98}, "DE"},
		"in Austria":                  {point{47.99, 14}, "AT"},
	} {
		if got := countryOf(regions, tc.at); got != tc.want {
			t.Errorf("a stop %s is in %q, want %q", name, got, tc.want)
		}
	}
}

func TestRegionOf(t *testing.T) {
	for _, tc := range []struct {
		tags    map[string]string
		country string
		isAll   bool
	}{
		{map[string]string{"boundary": "administrative", "ISO3166-1": "SK"}, "SK", true},
		{map[string]string{"boundary": "administrative", "ISO3166-1:alpha2": "CZ"}, "CZ", true},
		{map[string]string{"boundary": "administrative", "ISO3166-2": "DE-SN"}, "DE", false},
		{map[string]string{"boundary": "administrative", "name": "Pirna"}, "", false},
		{map[string]string{"boundary": "forest", "ISO3166-2": "DE-SN"}, "", false},
	} {
		r, ok := regionOf(relation{tags: tc.tags, ways: []int64{1}})
		if ok != (tc.country != "") || r.country != tc.country || r.isAll != tc.isAll {
			t.Errorf("%v is %+v, %v", tc.tags, r, ok)
		}
	}
}

func TestBehindTheMap(t *testing.T) {
	for country, want := range map[string]bool{"AT": false, "DE": false, "HU": false, "": false, "SI": true, "IT": true, "CH": true} {
		if isBehindTheMap(country) != want {
			t.Errorf("a stop in %q is left out: %v", country, !want)
		}
	}
}
