package places

import (
	"math"
	"slices"
	"testing"
)

func TestWhatThereIsToSee(t *testing.T) {
	all := AllToSee()
	if len(all) < 100 {
		t.Fatalf("there are only %d places", len(all))
	}
	ids, names := map[string]bool{}, map[string]bool{}
	for i, s := range all {
		if s.ID == "" || ids[s.ID] || s.Name == "" || names[s.Name] || !slices.Contains([]string{"castle", "lake", "mountain", "racetrack"}, s.Kind) || s.Lon < 5 || s.Lon > 25 || s.Lat < 45 || s.Lat > 56 {
			t.Errorf("place %d = %+v", i, s)
		}
		ids[s.ID], names[s.Name] = true, true
		for _, o := range all[:i] { // or one would see two of them at once
			if km := math.Hypot((s.Lon-o.Lon)*math.Cos(s.Lat*math.Pi/180), s.Lat-o.Lat) * 111.2; km < 3 {
				t.Errorf("%s and %s are only %.1f km away from each other", s.Name, o.Name, km)
			}
		}
	}
	// The beautiful places for vans are the same ones here.
	for _, s := range Sights() {
		i := slices.IndexFunc(all, func(x ToSee) bool { return x.ID == s.ID })
		if i < 0 || !all[i].IsSpecial || math.Abs(all[i].Lon-s.Lon) > 1e-6 || math.Abs(all[i].Lat-s.Lat) > 1e-6 {
			t.Errorf("%s is missing or somewhere else", s.Name)
		}
	}
	if n := len(Sights()); n != len(slices.DeleteFunc(slices.Clone(all), func(x ToSee) bool { return !x.IsSpecial })) {
		t.Errorf("there are not %d special ones", n)
	}
}
