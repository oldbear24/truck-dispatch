package osm

import "testing"

// box draws the border of a region as a square, out of one way for each side.
func box(country string, isAll bool, low, high Point, sides ...int64) *Region {
	r := &Region{country: country, isAll: isAll}
	corners := []Point{low, {low.Lat, high.Lon}, high, {high.Lat, low.Lon}}
	ways, places := map[int64][]int64{}, map[int64]*Point{}
	for i := range corners {
		places[int64(i)] = &corners[i]
		r.Ways = append(r.Ways, int64(i))
	}
	for _, i := range sides {
		ways[i] = []int64{i, (i + 1) % 4}
	}
	r.Draw(ways, places)
	return r
}

func TestCountryOf(t *testing.T) {
	// Saxony is a part of Germany, with Czechia to the south and Poland to the east.
	// Nobody has the whole border of Germany or Poland, and Bavaria is not on the map.
	regions := []*Region{
		box("DE", false, Point{50, 12}, Point{51, 15}, 0, 1, 2, 3),
		box("DE", true, Point{50, 9}, Point{54, 15}, 0, 1),
		box("CZ", true, Point{48, 12}, Point{50, 18}, 0, 1, 2, 3),
		box("PL", true, Point{50, 15}, Point{54, 23}, 3),
		box("DE", false, Point{49, 10}, Point{50.5, 12}, 1), // Bavaria
		box("AT", true, Point{46, 10}, Point{48, 17}, 2),
	}
	if regions[1].isWhole || !regions[0].isWhole || !regions[2].isWhole {
		t.Fatal("a border with a hole says what is inside")
	}
	for name, tc := range map[string]struct {
		at   Point
		want string
	}{
		"in Saxony":                   {Point{50.5, 13}, "DE"},
		"in Czechia":                  {Point{49.99, 13}, "CZ"},
		"just behind the Polish side": {Point{50.5, 15.01}, "PL"},
		"in Bavaria":                  {Point{50.2, 11.98}, "DE"},
		"in Bavaria, near Czechia":    {Point{49.5, 11.98}, "DE"},
		"in Austria":                  {Point{47.99, 14}, "AT"},
	} {
		if got := CountryOf(regions, tc.at); got != tc.want {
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
		r, ok := RegionOf(Relation{Tags: tc.tags, Ways: []int64{1}})
		if ok != (tc.country != "") || r.country != tc.country || r.isAll != tc.isAll {
			t.Errorf("%v is %+v, %v", tc.tags, r, ok)
		}
	}
}
