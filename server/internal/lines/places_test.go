package lines

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
)

// The file comes from the map. This is what the rules need from it, for each line and each airport.
func TestPlacesFitTheRules(t *testing.T) {
	all := Places()
	seen, of := map[string]bool{}, map[string][]Place{}
	for _, p := range all {
		if seen[p.ID] {
			t.Errorf("%s is there twice", p.ID)
		}
		seen[p.ID] = true
		of[p.Line] = append(of[p.Line], p)
	}
	for line, list := range of {
		end := WayOf(line).Meters
		kinds := map[string]int{}
		for _, p := range list {
			if kinds[p.Kind]++; p.At < 0 || p.At > end || p.From > p.To || p.To > end {
				t.Errorf("%s is at %d, %d to %d, and the line is %d m long", p.ID, p.At, p.From, p.To, end)
			}
			switch p.Kind {
			case "side":
				if p.To-p.From < 750 || p.At != 0 && (p.At < p.From || p.At > p.To) {
					t.Errorf("%s goes from %d to %d, and its middle is %d", p.ID, p.From, p.To, p.At)
				}
			case "lock":
				before, after := false, false
				for _, w := range list {
					if w.Kind == "wait" && w.Name == p.Name {
						before = before || strings.HasSuffix(w.ID, "-down") && w.At < p.At && p.At-w.At < 2_000
						after = after || strings.HasSuffix(w.ID, "-up") && w.At > p.At && w.At-p.At < 2_000
					}
				}
				if !before || !after || p.Count != 2 || strings.Contains(p.Name, " ") {
					t.Errorf("%s has %d chambers, and waiting places before it: %v, and behind it: %v", p.ID, p.Count, before, after)
				}
			case "track":
				if !strings.HasSuffix(p.ID, "-1") && !strings.HasSuffix(p.ID, "-2") && !strings.HasSuffix(p.ID, "-3") {
					t.Errorf("nobody can find %s", p.ID)
				}
			}
		}
		if kinds["runway"] == 0 && kinds["track"] != 6 && kinds["anchor"] != 2 {
			t.Errorf("%s has %v", line, kinds)
		}
		var airports []string
		for _, p := range list {
			if p.Kind == "runway" && !slices.Contains(airports, p.Stop) {
				airports = append(airports, p.Stop)
			}
		}
		for _, stop := range airports {
			usual := 0
			for _, r := range list {
				if r.Kind != "runway" || r.Stop != stop {
					continue
				}
				second := r.ID
				if r.IsUsual {
					usual++
					second = ""
				}
				for _, kind := range []string{"out", "in"} {
					for n := 1; n <= 4; n++ { // three for companies, and at least one for all others
						if !slices.ContainsFunc(list, func(p Place) bool {
							return p.Kind == kind && p.Stop == stop && p.Runway == second && p.Stand == n && p.IsFreight == (n < 4)
						}) {
							t.Errorf("%s has no way %q for stand %d and runway %s", stop, kind, n, r.ID)
						}
					}
				}
			}
			if usual != 1 {
				t.Errorf("%s has %d usual runways", stop, usual)
			}
		}
	}
	if len(of) != 11 {
		t.Errorf("there are %d lines", len(of))
	}
}

// The length of a way is that of its points.
func TestWaysHaveTheirLength(t *testing.T) {
	for _, line := range []string{"rail", "air", "river", "rail-2", "air-2", "river-2", "rail-3", "air-3", "river-3", "rail-4", "air-4", "sea-1", "sea-1-behind"} {
		w, sum := WayOf(line), 0.0
		for i, p := range w.Points[1:] {
			q := w.Points[i]
			sum += 111_195 * math.Hypot((p[0]-q[0])*math.Cos((p[1]+q[1])/2*math.Pi/180), p[1]-q[1])
		}
		if share := sum / float64(w.Meters); share < 0.98 || share > 1.02 {
			t.Errorf("%s: %s", line, fmt.Sprintf("the points are %.0f m, and it says %d", sum, w.Meters))
		}
	}
}
