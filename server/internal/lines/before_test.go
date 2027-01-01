package lines

import (
	"math"
	"testing"
)

// A trip from before still counts with the old length of the river, and is on the river of today.
func TestTheRiverOfBefore(t *testing.T) {
	now := WayOf("river")
	old := now.Before(287_468)
	if now.Kink() != 0 || now.Today(200_000) != 200_000 || old.Kink() != 238_098 || old.Today(238_098) != 238_098 || old.Today(287_468) != now.Meters || old.Today(0) != 0 {
		t.Fatalf("kink %d, and the end is at %d", old.Kink(), old.Today(287_468))
	}
	if now.Before(now.Meters).Kink() != 0 {
		t.Error("the way of today is one from before")
	}
	last := int64(-1)
	for m := int64(0); m <= 287_468; m += 500 {
		x := old.Today(m)
		if x <= last || m <= 238_098 && x != m {
			t.Fatalf("metre %d is %d today, and the one before it %d", m, x, last)
		}
		a, b := old.At(float64(m)), now.At(float64(x))
		if d := 111_200 * math.Hypot((a[0]-b[0])*math.Cos(a[1]*math.Pi/180), a[1]-b[1]); d > 2 {
			t.Fatalf("metre %d is %.0f m beside its place", m, d)
		}
		last = x
	}
}
