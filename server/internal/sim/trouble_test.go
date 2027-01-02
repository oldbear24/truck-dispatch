package sim

import (
	"math"
	"math/rand/v2"
	"testing"
	"time"
)

func TestPickBreakdown(t *testing.T) {
	const n = 200_000
	rng := rand.New(rand.NewPCG(1, 2))
	for _, drive := range []time.Duration{0, 50 * time.Minute, 5 * h, 12 * h} {
		kinds, early, all := map[string]int{}, 0, 0
		for range n {
			b, at, ok := PickBreakdown(rng, drive)
			if !ok {
				continue
			}
			if at < 0 || at >= drive || b.Takes <= 0 {
				t.Fatalf("%+v after %v on a drive of %v", b, at, drive)
			}
			all++
			kinds[b.ID]++
			if at < drive/2 {
				early++
			}
		}
		// A trip with 5 hours of driving is an ordinary one.
		if share, want := float64(all)/n, drive.Hours()/driveBetweenBreakdowns.Hours(); math.Abs(share-want) > 0.004 {
			t.Errorf("%.3f of all trips with a drive of %v break down, want %.3f", share, drive, want)
		}
		if drive >= 5*h && (len(kinds) != len(Breakdowns) || math.Abs(float64(early)/float64(all)-0.5) > 0.03) {
			t.Errorf("breakdowns on a drive of %v: %v, and %d of %d in the first half", drive, kinds, early, all)
		}
	}
}

func TestTroublesMakeSense(t *testing.T) {
	seen := map[string]bool{}
	for _, x := range Troubles {
		if seen[x.ID] || x.Often <= 0 || x.Hours[0] < 1 || x.Hours[1] < x.Hours[0] || x.Hours[1] > 6 || x.Minutes[0] < 10 || x.Minutes[1] < x.Minutes[0] || x.Minutes[1] > 60 {
			t.Errorf("%+v is there twice, or not between 1 and 6 hours and 10 and 60 minutes", x)
		}
		seen[x.ID] = true
	}
	for _, b := range Breakdowns {
		if seen[b.ID] || b.Takes < 10*time.Minute || b.Takes > h {
			t.Errorf("%+v is there twice, or takes a strange time", b)
		}
		seen[b.ID] = true
	}
	if QuickService.Comes >= CheapService.Comes || QuickService.Price <= CheapService.Price || QuickService.ID == CheapService.ID {
		t.Errorf("%+v and %+v leave no choice", QuickService, CheapService)
	}
}
