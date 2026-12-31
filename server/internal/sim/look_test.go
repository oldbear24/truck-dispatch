package sim_test

import (
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A company sees the loads of a city as soon as one of its trucks leaves for it. Since
// trips can be stopped, a truck could look at a market, turn around at the next stop and
// take something else. So a truck that stops shortly after it has left opens the market of
// its goals only after some time on the road for the next days, see lookPause in the package
// game. This is what is left of it for somebody who always does it.

const (
	// nextStop is the way to the next stop on average, see TestStopsAreLikeTheRealOnes, with
	// the moment that the driver needs to hear of it.
	nextStop = 11 * time.Minute
	// lateLook is when a truck opens the market that has turned around early.
	lateLook  = 90 * time.Minute
	lookPause = 4 * 4 * 24 * time.Hour // 4 real days
)

// metersIn is how far a truck gets in some time on the way to another city.
func metersIn(d time.Duration) int64 { return int64(d.Hours() * 80_000) }

// afterTurning gives less to loads for which the truck has to come back.
func afterTurning(list []option, lost time.Duration) []option {
	list = slices.Clone(list)
	way := float64(metersIn(lost))
	for i := range list {
		o := &list[i]
		perKm := float64(o.Income) / float64(o.Meters) * 1000
		o.points -= perKm * way / (float64(o.Meters) + way)
	}
	return list
}

func bestOf(list []option) float64 {
	if len(list) == 0 {
		return -1e9
	}
	return slices.MaxFunc(list, func(a, b option) int {
		if a.points < b.points {
			return -1
		}
		return 1
	}).points
}

// lookAround looks at other markets until one of them has something better than what the
// truck could have before. It returns those loads, and how long it has driven for nothing.
func (f *firm) lookAround(a *asset, from spot, seen []int, list []option) ([]option, time.Duration) {
	seen, lost := slices.Clone(seen), time.Duration(0)
	for range f.looks {
		city := f.anotherMarket(from, seen)
		if city < 0 {
			break
		}
		seen = append(seen, city)
		back := 2 * (lateLook + nextStop)
		isEarly := a.turned == 0 || f.at-a.turned >= lookPause
		if isEarly {
			back = 2 * nextStop
		}
		there, here := f.options(a, from, []int{city}), afterTurning(list, back)
		if bestOf(there) >= bestOf(here) {
			return there, lost // it simply drives on
		}
		if isEarly {
			a.turned = f.at
		}
		list, lost = here, lost+back
	}
	return list, lost
}

// driveAbout lets a truck that stands drive for nothing.
func (f *firm) driveAbout(a *asset, took time.Duration) {
	meters := metersIn(took)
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
	// In 16 worlds, chance still moves the result by a third of a percent. A second look before
	// the same load brings less than one. Only somebody who is always there has time to book one
	// load after the other, so for the others that is worth much less than nothing.
	const days, worlds = 30, 24
	for _, p := range []player{seldom, average, always} {
		usual := p.with(wise).run(1, worlds, days, func(*firm) {}).perTruck
		for _, oneByOne := range []bool{false, true} {
			if oneByOne && p.name != always.name {
				continue
			}
			h := wise
			h.looks, h.oneByOne = 1, oneByOne
			more := 100 * (p.with(h).run(1, worlds, days, func(*firm) {}).perTruck/usual - 1)
			t.Logf("%-8s a truck earns %.0f EUR in a real day. With a look before each load, and books one by one is %-5v: %+.2f%%", p.name, usual, oneByOne, more)
			if more > 1.5 {
				t.Errorf("%s: turning around brings %.2f%% more, want 1.5%% at most", p.name, more)
			}
		}
	}
}
