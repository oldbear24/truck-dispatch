package sim_test

import (
	"cmp"
	"math"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// trick is how somebody books loads only to see markets. He compares the two best loads, and
// gives everything of the worse one back with one click.
type trick struct {
	loads    int     // that he books one after the other, 1 or 2. A third next load opens no market.
	gap      float64 // looks only if the second best load is at most so much worse, 0 for always
	isOnce   bool    // only once in 24 real hours
	isStrict bool    // not for a truck that stands, because its first load would leave at once
}

type tricks struct {
	looks, loads      int
	today, each, once sim.Money // what that costs: 50 for each, 50 and then 75 for each, and one click as one time
}

func (f *firm) lookByTrick(a *asset, list []option) []option {
	depth := min(f.trick.loads, sim.MarketsAhead-max(len(a.trips)-1, 0))
	isFirst := f.tricked == 0 || f.now-f.tricked >= 24*sim.DefaultSpeed*time.Hour
	if depth < 1 || len(list) < 2 || f.trick.isStrict && len(a.trips) == 0 || f.trick.isOnce && !isFirst {
		return list
	}
	slices.SortStableFunc(list, func(x, y option) int { return cmp.Compare(y.points, x.points) })
	if f.trick.gap > 0 && list[0].points-list[1].points > f.trick.gap*math.Abs(list[0].points) {
		return list
	}
	list = list[:2]
	for i, o := range list {
		ends, income, meters := o.ends, o.Income, o.Meters
		points := math.Inf(-1)
		for range depth {
			best := math.Inf(-1)
			var next option
			for _, then := range f.options(a, ends, []int{ends.city}) {
				if p := 1000*float64(income+then.Income)/float64(meters+then.Meters) + f.seen.usual(then.ends.city); p > best {
					best, next = p, then
				}
			}
			if math.IsInf(best, -1) {
				break
			}
			points, ends, income, meters = best, next.ends, income+next.Income, meters+next.Meters
		}
		list[i].points = points
	}
	const first, further = 50 * sim.Euro, 75 * sim.Euro
	n, l := sim.Money(depth), &f.log.tricks
	l.looks, l.loads, l.today = l.looks+1, l.loads+depth, l.today+n*first
	if isFirst {
		l.each, l.once = l.each+first+(n-1)*further, l.once+n*first
	} else {
		l.each, l.once = l.each+n*further, l.once+n*further
	}
	f.tricked = f.now
	return list
}

func TestChainsOnlyToLook(t *testing.T) {
	const worlds, days = 96, 20
	how := map[string]trick{"once": {isOnce: true}, "always": {}, "gap5": {gap: 0.05}, "gap2": {gap: 0.02}}[os.Getenv("OFTEN")]
	how.isStrict = os.Getenv("STRICT") == "1"
	honest := average.with(wise).run(1, worlds, days, func(*firm) {})
	t.Logf("%s, strict %v: honest %.0f EUR in a real day, %d companies", os.Getenv("OFTEN"), how.isStrict, honest.perTruck, honest.companies)
	for _, loads := range []int{1, 2} {
		x := how
		x.loads = loads
		o := average.with(wise).run(1, worlds, days, func(f *firm) { f.trick = x })
		free, sure := more(o, honest)
		all := float64(o.companies * days)
		after := func(fee sim.Money) float64 { return free - 100*float64(fee)/float64(sim.Euro)/all/honest.perTruck }
		t.Logf("RESULT %-6s strict %-5v chain of %d: looks %.2f times and gives back %.2f loads a day. Free %+.2f%% (+-%.2f), 50 each %+.2f%%, 50 then 75 each %+.2f%%, one click as one time %+.2f%%",
			os.Getenv("OFTEN"), how.isStrict, loads, float64(o.tricks.looks)/all, float64(o.tricks.loads)/all, free, sure, after(o.tricks.today), after(o.tricks.each), after(o.tricks.once))
	}
}
