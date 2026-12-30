package sim_test

import (
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A company sees the loads of a city as soon as one of its trucks leaves for it. Since
// trips can be stopped, a truck could look at a market, turn around at the next stop and
// take something else. The game allows that once after each arrival, see lookTurns in the
// package game. This is what it is worth for somebody who always does it.

// metersIn is how far a truck gets in some time on the way to another city.
func metersIn(d time.Duration) int64 { return int64(d.Hours() * 80_000) }

// afterTurning gives less to the loads for which the truck has to come back.
func (f *firm) afterTurning(list []option) []option {
	lost := float64(2 * metersIn(f.turnsBack))
	for i := range list {
		o := &list[i]
		perKm := float64(o.Income) / float64(o.Meters) * 1000
		o.points -= perKm * lost / (float64(o.Meters) + lost)
	}
	return list
}

// turnAround lets a truck that stands drive to a stop on the way to another city, and back.
func (f *firm) turnAround(a *asset) {
	took, meters := 2*f.turnsBack, 2*metersIn(f.turnsBack)
	a.stands.free = max(a.stands.free, f.at) + took
	h := &a.stands.hours
	h.SinceBreak, h.DrivenToday, h.OnShift = h.SinceBreak+took, h.DrivenToday+took, h.OnShift+took
	f.cash -= sim.CostOf(sim.StandardRates, meters, []sim.Segment{{Kind: sim.Drive, End: took}}).Total()
	a.meters += meters
}

// anotherMarket is the city where the player expects most, among those that a truck can
// reach and that nobody sees yet, or -1.
func (f *firm) anotherMarket(from spot, seen []int) int {
	best, most := -1, 0.0
	for i := range f.cities {
		if slices.Contains(seen, i) {
			continue
		}
		const usual = 500_000
		way := between[[2]string{from.at, f.starts[i]}].meters
		if p := f.seen.usual(i) * usual / float64(usual+way); way > 0 && way <= f.reach && p > most {
			best, most = i, p
		}
	}
	return best
}

func TestALookAtAnotherMarketIsNoGoldMine(t *testing.T) {
	const days, worlds = 30, 6
	// The way to the next stop on average, see TestStopsAreLikeTheRealOnes, with the moment
	// that the driver needs to hear of it.
	const next = 11 * time.Minute
	for _, p := range []player{seldom, average, always} {
		usual := p.with(wise).run(1, worlds, days, func(*firm) {}).perTruck
		for _, tc := range []struct {
			name     string
			after    time.Duration
			oneByOne bool
			isRule   bool
		}{{"at the next stop, when it stands", next, false, false}, {"at the next stop, every time", next, true, false},
			{"after 30 minutes, when it stands", 30*time.Minute + next, false, true}, {"after 30 minutes, every time", 30*time.Minute + next, true, true}} {
			h := wise
			h.turnsBack, h.oneByOne = tc.after, tc.oneByOne
			more := 100 * (p.with(h).run(1, worlds, days, func(*firm) {}).perTruck/usual - 1)
			t.Logf("%-8s a truck earns %.0f EUR in a real day. With a look at another market %s: %+.1f%%", p.name, usual, tc.name, more)
			if tc.isRule && more > 1.5 {
				t.Errorf("%s: turning around %s brings %.1f%% more, want 1.5%% at most", p.name, tc.name, more)
			}
		}
	}
}
