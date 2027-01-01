package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
)

func TestBalance(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	worst, mean, most := 0.0, 0.0, 0.0
	const rounds = 20_000
	for range rounds {
		m := []struct {
			places int
			most   float64
		}{{3, 2.3}, {8, 3.6}, {14, 6.5}}[rng.IntN(3)]
		var tonnes []float64
		for sum := 0.0; len(tonnes) < m.places; {
			x := 0.3 + 0.9*rng.Float64() // as in the orders
			if sum += x; sum > m.most {
				break
			}
			tonnes = append(tonnes, x)
		}
		best := BestPlaces(tonnes)
		var list []float64
		for _, i := range best {
			list = append(list, tonnes[i])
		}
		sorted := slices.Sorted(slices.Values(best))
		for i, x := range sorted {
			if i != x {
				t.Fatalf("places %v for %d loads", best, len(tonnes))
			}
		}
		b := BalanceOf(list, m.places, m.most)
		heavy := slices.Sorted(slices.Values(tonnes))
		bad := BalanceOf(heavy, m.places, m.most)
		if bad.More < b.More || bad.More > balanceMost || bad.Shift > 0 {
			t.Fatalf("the worst order of %v costs %.1f%% more, and the best one %.1f%%", tonnes, 100*bad.More, 100*b.More)
		}
		slices.Reverse(heavy)
		if other := BalanceOf(heavy, m.places, m.most); other.Shift != -bad.Shift || other.More != bad.More {
			t.Fatalf("the other way round, %+v is %+v", bad, other)
		}
		worst, mean, most = max(worst, bad.More), mean+bad.More/rounds, max(most, b.More)
	}
	t.Logf("the light ones in the front cost %.1f%% more fuel on average, and %.1f%% at most. The best order costs %.1f%% at most", 100*mean, 100*worst, 100*most)
	if most > 0 || worst < 0.03 {
		t.Errorf("the best order can cost %.1f%%, and the worst one %.1f%%", 100*most, 100*worst)
	}
	if b := BalanceOf([]float64{1, 1, 1}, 8, 3.6); b != (Balance{}) {
		t.Errorf("three loads of the same weight: %+v", b)
	}
	if b := BalanceOf(nil, 8, 3.6); b != (Balance{}) || len(BestPlaces(nil)) != 0 {
		t.Errorf("without any load: %+v", b)
	}
}
