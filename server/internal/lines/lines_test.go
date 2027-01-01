package lines

import (
	"math"
	"testing"
)

func TestWays(t *testing.T) {
	for name, w := range map[string]Way{"rail": Rail(), "air": Air()} {
		t.Run(name, func(t *testing.T) { checkWay(t, w) })
	}
}

func checkWay(t *testing.T, w Way) {
	t.Helper()
	sum := 0.0
	for i, p := range w.Points[1:] {
		q := w.Points[i]
		step := 111_200 * math.Hypot((p[0]-q[0])*math.Cos((p[1]+q[1])/2*math.Pi/180), p[1]-q[1])
		if sum += step; step > 15_000 {
			t.Errorf("a gap of %.0f metres after %v", step, q)
		}
	}
	if math.Abs(sum/float64(w.Meters)-1) > 0.02 {
		t.Errorf("the points are %.0f metres long, and the line says %d", sum, w.Meters)
	}
}
