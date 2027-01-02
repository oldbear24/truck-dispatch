package sim

import (
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
)

// The stretches of a river have no gaps, and only the one at the shallow place has just the level of the day. So nothing
// on a map ever says that a boat can go where its plan says that it cannot.
func TestReachesOfARiver(t *testing.T) {
	for _, tc := range []struct {
		name   string
		route  Route
		meters int64
	}{{"Elbe", DresdenMagdeburg, 275_561}, {"Danube", LinzBratislava, 260_800}, {"lower Elbe", MagdeburgHamburg, lines.WayOf("river-3").Meters}} {
		list := LineWay{Route: tc.route}.Reaches(tc.meters)
		at, decides := int64(0), 0
		for _, r := range list {
			if r.From != at || r.To <= r.From {
				t.Errorf("%s: a gap before %+v", tc.name, r)
			}
			at = r.To
			isShallow := float64(r.From) <= tc.route.Stream.ShallowMeters && tc.route.Stream.ShallowMeters < float64(r.To)
			if isShallow {
				decides++
			}
			for cm := int(tc.route.Stream.LeastCm); cm <= int(tc.route.Stream.MostCm); cm++ {
				if d := r.Depth(cm); isShallow && d != cm || !isShallow && d <= cm {
					t.Fatalf("%s: with %d cm, %+v has %d", tc.name, cm, r, d)
				}
			}
		}
		if at != tc.meters || decides != 1 {
			t.Errorf("%s: it ends at %d, and %d stretches decide: %+v", tc.name, at, decides, list)
		}
	}
}
