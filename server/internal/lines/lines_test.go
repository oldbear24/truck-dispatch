package lines

import (
	"math"
	"testing"
)

func TestWays(t *testing.T) {
	t.Run("rail", func(t *testing.T) { checkWay(t, WayOf("rail"), 15_000) })
	t.Run("river", func(t *testing.T) { checkWay(t, WayOf("river"), 5_000) })
	t.Run("air", func(t *testing.T) { checkWay(t, WayOf("air"), 20_000) }) // it flies straight for a long time
}

func checkWay(t *testing.T, w Way, longest float64) {
	t.Helper()
	sum := 0.0
	for i, p := range w.Points[1:] {
		q := w.Points[i]
		step := 111_200 * math.Hypot((p[0]-q[0])*math.Cos((p[1]+q[1])/2*math.Pi/180), p[1]-q[1])
		if sum += step; step > longest {
			t.Errorf("a gap of %.0f metres after %v", step, q)
		}
	}
	if math.Abs(sum/float64(w.Meters)-1) > 0.02 {
		t.Errorf("the points are %.0f metres long, and the line says %d", sum, w.Meters)
	}
}

func TestAPlaceOnTheWay(t *testing.T) {
	for _, w := range []Way{WayOf("rail"), WayOf("air"), WayOf("river")} {
		first, last := w.Points[0], w.Points[len(w.Points)-1]
		same := func(a, b [2]float64) bool { return math.Abs(a[0]-b[0])+math.Abs(a[1]-b[1]) < 1e-8 } // a millimetre
		if !same(w.At(0), first) || !same(w.At(float64(w.Meters)), last) || !same(w.At(-5), first) || !same(w.At(float64(w.Meters)*2), last) {
			t.Errorf("the ends are %v and %v, want %v and %v", w.At(0), w.At(float64(w.Meters)), first, last)
		}
		// Equal steps are equally long, as the crow flies hardly more than that.
		const steps = 500
		for i := range steps {
			a, b := w.At(float64(w.Meters)*float64(i)/steps), w.At(float64(w.Meters)*float64(i+1)/steps)
			if far := 111_200 * math.Hypot((a[0]-b[0])*math.Cos((a[1]+b[1])/2*math.Pi/180), a[1]-b[1]); far > 1.03*float64(w.Meters)/steps {
				t.Errorf("step %d is %.0f metres long, want at most %d", i, far, w.Meters/steps)
			}
		}
	}
}
