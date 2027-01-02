package sim_test

import (
	"cmp"
	"hash/fnv"
	"math"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What happens to the test companies on the road: they can stop only at some
// places, things block the way, and trucks break down.

// stopsAlong invents the stops along a road, always the same ones. They are like
// those of 552 real roads, see TestStopsAreLikeTheRealOnes.
func stopsAlong(name string, drive time.Duration) (list []sim.Stop) {
	const (
		usual, long = 8.5, 42.0 // minutes from one stop to the next, on average
		rare        = 0.035     // how often it is a long way
		far         = 30.0      // minutes. From here on, somebody has looked for stops away from the road.
	)
	h := fnv.New64a()
	h.Write([]byte(name))
	rng := rand.New(rand.NewPCG(h.Sum64(), 17))
	minutes := func(m float64) time.Duration { return time.Duration(m * float64(time.Minute)).Truncate(time.Second) }
	for at := time.Duration(0); ; {
		gap := usual * rng.ExpFloat64()
		if rng.Float64() < rare {
			gap = long * rng.ExpFloat64()
		}
		for away := far * rng.Float64(); gap > far && away < gap; away += far {
			if s := at + minutes(away); s < drive && rng.Float64() < 0.8 {
				list = append(list, sim.Stop{At: s, Back: s + minutes(2*rng.Float64()), In: minutes(5 + 10*rng.Float64()), Out: minutes(5 + 10*rng.Float64())})
			}
		}
		if at += minutes(gap); at >= drive {
			return list
		}
		list = append(list, sim.Stop{At: at, Back: at})
	}
}

// longRoads are the names of all roads between two cities, in a fixed order.
func longRoads() (list [][2]string) {
	for id, r := range between {
		if r.work.Load > 0 {
			list = append(list, id)
		}
	}
	slices.SortFunc(list, func(a, b [2]string) int { return cmp.Or(cmp.Compare(a[0], b[0]), cmp.Compare(a[1], b[1])) })
	return list
}

func TestStopsAreLikeTheRealOnes(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	var back []float64 // minutes to the last stop at the road
	most := 0
	for i, id := range longRoads() {
		r := between[id]
		if most = max(most, len(r.work.Stops)); i%10 > 0 {
			continue
		}
		for range 5 {
			at, last := time.Duration(rng.Int64N(int64(r.work.Drive))), time.Duration(0)
			for _, s := range r.work.Stops {
				if s.At <= at && s.In == 0 {
					last = s.At
				}
			}
			back = append(back, (at - last).Minutes())
		}
	}
	slices.Sort(back)
	more := func(minutes float64) float64 {
		i, _ := slices.BinarySearch(back, minutes)
		return 100 - 100*float64(i)/float64(len(back))
	}
	t.Logf("%d moments, at most %d stops at a road. The last stop is %.1f minutes back in the middle, more than 15 in %.1f%%, 30 in %.1f%%, 45 in %.1f%% and 60 in %.1f%%",
		len(back), most, back[len(back)/2], more(15), more(30), more(45), more(60))
	if m := back[len(back)/2]; m < 5 || m > 9 || more(15) < 15 || more(15) > 25 || more(30) < 6 || more(30) > 10 || more(60) < 2 || more(60) > 5 {
		t.Error("want 7 minutes, 20%, 8%, 5% and 3%")
	}
}

// Customers do not know the stops at a road, but a rested driver who leaves at the
// last moment from the other end of the city is never late because of them.
func TestNobodyIsLateOnlyBecauseOfTheStops(t *testing.T) {
	isForTrucks := map[string]bool{} // no big truck has a load to a town or to Mr. Novák in another city
	for _, p := range placesOnLand {
		isForTrucks[p.ID] = sim.Truck.Suits(sim.PlaceKind(p.Kind))
	}
	rng := rand.New(rand.NewPCG(1, 2))
	n, late := 0, 0
	for _, id := range longRoads() {
		if !isForTrucks[id[0]] || !isForTrucks[id[1]] {
			continue
		}
		r := between[id]
		seed := rng.Uint64()
		offer := func(w sim.Leg) sim.Offer {
			return sim.NewOffer(rand.New(rand.NewPCG(seed, 1)), sim.EURules, sim.Cargoes[0], 1, r.meters, w)
		}
		o := offer(r.work)
		segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, sim.Leg{Drive: sim.ShortDrive}, r.work)
		if n++; o.OpenFor+segments[len(segments)-1].End > o.DueIn {
			late++
		}
		plain := r.work
		plain.Stops, plain.Holds = nil, []sim.Hold{{Kind: sim.Wait, For: 5 * time.Hour}}
		if offer(plain) != o {
			t.Fatalf("the offer from %s to %s depends on what is on the road", id[0], id[1])
		}
	}
	if n < 10_000 {
		t.Errorf("only %d roads", n)
	}
	if late > 0 {
		t.Errorf("%d of %d loads cannot be delivered in time when taken last", late, n)
	}
}

// fate is what happens to a vehicle on one trip. Nobody knows it before.
type fate struct {
	breaks    time.Duration // when, in driving time of the whole trip. 0 for never
	breakdown sim.Breakdown
	meets     time.Duration // the same for a trouble
	waits     time.Duration
	weighed   time.Duration // and for a check
	isWarned  bool          // it goes around that one, because somebody has warned on the radio
	closed    *closings     // stops on the road with the load, nil for none
}

// betweenTroubles is how long a truck drives from one trouble to the next on
// average, as measured on the real roads of the game, see sim.TroublesAtOnce. So
// about 1 of 15 trips meets one.
const betweenTroubles = 90 * time.Hour

// betweenChecks makes the chance that the rules tell the player come true.
var betweenChecks = func() time.Duration {
	const far = 1_000_000 // metres
	r := estimate(places.Place{City: "a"}, places.Place{City: "b", Lat: 1})
	perMeter := -math.Log(1-sim.CheckChance(far)) / far
	return time.Duration(r.work.Drive.Seconds() / float64(r.meters) / perMeter * float64(time.Second))
}()

// fate decides what will happen on some roads.
func (m *market) fate(legs []sim.Leg, r road) (f fate) {
	if m.isQuiet {
		return f
	}
	f.closed = m.close(r)
	drive := driveOf(legs)
	if !m.isPlain {
		if at := time.Duration(m.extras.ExpFloat64() * float64(betweenChecks)); at < drive {
			f.weighed = at
		}
	}
	if b, at, ok := sim.PickBreakdown(m.fates, drive); ok {
		f.breakdown, f.breaks = b, at
	}
	if at := time.Duration(m.fates.ExpFloat64() * float64(betweenTroubles)); at < drive {
		// What stays for longer is met by more trucks.
		often := 0
		for _, x := range sim.Troubles {
			often += x.Often * (x.Hours[0] + x.Hours[1])
		}
		n := m.fates.IntN(often)
		for _, x := range sim.Troubles {
			if n -= x.Often * (x.Hours[0] + x.Hours[1]); n < 0 {
				f.meets, f.waits = at, time.Duration(x.Minutes[0]+m.fates.IntN(x.Minutes[1]-x.Minutes[0]+1))*time.Minute
				break
			}
		}
	}
	return f
}

// answer is what a player does when a truck stands on the road.
type answer struct {
	after time.Duration // game time that the driver has waited for it
	sim.ServiceTruck
}

// answers are for a breakdown and for a truck that is too heavy.
type answers struct{ repair, help answer }

const answerWithin = time.Duration(sim.DecideWithin * sim.DefaultSpeed)

// noAnswer is for everybody who is not there.
var noAnswer = answers{answer{answerWithin, sim.CheapService}, answer{answerWithin, sim.CheapHelp}}

// onTheRoad is what somebody has to pay on the way.
func onTheRoad(trip []sim.Segment, a answers, tonnes float64) (sum sim.Money) {
	for _, s := range trip {
		switch s.Kind {
		case sim.Repair:
			sum += a.repair.Price
		case sim.UnloadRest:
			sum += sim.Fine(tonnes) + a.help.Price
		}
	}
	return sum
}

// road returns the legs of a trip with everything that happens there. Only the last
// one has the load.
func (m *market) road(legs []sim.Leg, f fate, a answers, tonnes float64) []sim.Leg {
	if f == (fate{}) && !m.isQuiet {
		return legs
	}
	list := slices.Clone(legs)
	put := func(at time.Duration, h sim.Hold) {
		for i := range list {
			if at < list[i].Drive {
				h.At = at
				list[i].Holds = append(list[i].Holds, h)
				return
			}
			at -= list[i].Drive
		}
	}
	if f.waits > 0 {
		put(f.meets, sim.Hold{Kind: sim.Wait, For: f.waits})
	}
	if f.breaks > 0 {
		put(f.breaks, sim.Hold{Kind: sim.Repair, For: a.repair.after + a.repair.Comes + f.breakdown.Takes})
	}
	if last := &list[len(list)-1]; f.closed != nil {
		last.Shut = slices.Concat(f.closed.known, f.closed.later)
	}
	if f.isWarned {
		last := &list[len(list)-1]
		const beside = 14 * time.Minute
		at := f.weighed - driveOf(legs[:len(legs)-1])
		last.Around = &sim.Bypass{At: max(at-beside, time.Minute), Back: min(at+beside, last.Drive-time.Minute), Ahead: 20 * time.Minute}
		last.Around.Take = last.Around.Back - last.Around.At + around
	} else if f.weighed > 0 {
		put(f.weighed, sim.Hold{Kind: sim.Check, For: sim.CheckTakes})
		if empty := driveOf(legs[:len(legs)-1]); f.weighed >= empty && sim.TooHeavy(tonnes) > 0 {
			put(f.weighed, sim.Hold{Kind: sim.UnloadRest, For: a.help.after + a.help.Comes})
		}
	}
	for i := range list {
		slices.SortStableFunc(list[i].Holds, func(a, b sim.Hold) int { return cmp.Compare(a.At, b.At) })
		if m.isQuiet {
			list[i].Stops = nil
		}
	}
	return list
}

func driveOf(legs []sim.Leg) (sum time.Duration) {
	for _, l := range legs {
		sum += l.Drive
	}
	return sum
}

// Every company loses time on the road, but nobody loses much. A breakdown is a
// decision: an answer always helps, and sometimes the quick service is the better
// one and sometimes the cheap one.
func TestTheRoadIsANuisanceAndNoDisaster(t *testing.T) {
	const days = 30
	for _, tc := range []struct {
		player
		most   float64 // percent of the income
		worlds int
	}{{average, 10, 6}, {seldom, 8, 6}, {average.with(wise), 8, 36}} { // in 128 worlds, the last one loses 7.7%, and 8 worlds are up to 0.8 more or less
		// What each choice costs, compared with the same trips without a breakdown.
		var mu sync.Mutex
		var none, cheap, quick, better []float64
		quicker, helped := 0, 0
		study := func(f *firm) {
			f.study = func(a *asset, broken journey) {
				trips := func(x answers) float64 { return value(f.after(a, broken, x)) / float64(sim.Euro) }
				fine := *a
				fine.trips = slices.Clone(a.trips)
				quiet := broken.order
				quiet.breaks = 0
				f.change(&fine, f.workOut(a.model, a.stands, quiet, noAnswer))
				usual := value(fine.trips) / float64(sim.Euro)
				n, c, q := usual-trips(noAnswer), usual-trips(answers{answer{0, sim.CheapService}, noAnswer.help}), usual-trips(answers{answer{0, sim.QuickService}, noAnswer.help})
				mu.Lock()
				defer mu.Unlock()
				none, cheap, quick, better = append(none, n), append(cheap, c), append(quick, q), append(better, min(c, q))
				if q < c {
					quicker++
				}
				if min(c, q) < n {
					helped++
				}
			}
		}
		tc.weight = neverHeavy // the police is a part of the road, but the weight is a choice
		quiet, real := tc.run(1, tc.worlds, days, func(f *firm) { f.isQuiet = true }), tc.run(1, tc.worlds, days, study)
		loss := 100 * (1 - real.perTruck/quiet.perTruck)
		longer := 100 * (real.hours/float64(real.trips)/(quiet.hours/float64(quiet.trips)) - 1)
		t.Logf("%-8s wise %-5v: a truck earns %.0f EUR in a real day and %.0f EUR on a quiet road, which is %.1f%% more. Trips take %.1f%% longer, %.1f%% arrive late and not %.1f%%. %.1f%% break down, and %.1f%% meet a trouble",
			tc.name, tc.points != nil, real.perTruck, quiet.perTruck, 100*(quiet.perTruck/real.perTruck-1), longer, real.share(real.late), quiet.share(quiet.late), real.share(real.breakdowns), real.share(real.troubles))
		if loss > tc.most || loss < 2 {
			t.Errorf("the road takes %.1f%% of the income, want 2 to %.0f%%", loss, tc.most)
		}
		// The chance is the same for every hour of driving, so it grows with the length of
		// the trips: 8% for a player who thinks, since there are roads to Košice.
		if b := real.share(real.breakdowns); b < 5.5 || b > 9 {
			t.Errorf("%.1f%% of all trips break down, want about 1 of 15", b)
		}

		average := func(list []float64) (sum float64) {
			for _, x := range list {
				sum += x / float64(len(list))
			}
			return sum
		}
		slices.Sort(none)
		n, q := len(none), 100*float64(quicker)/float64(len(none))
		t.Logf("%d breakdowns: without an answer, one costs %.0f EUR with the time, and more than %.0f EUR in the worst 5%%. The cheap service at once is %.0f EUR, the quick one %.0f EUR and the better one %.0f EUR. The quick one is better in %.0f%%, and an answer helps in %.0f%%",
			n, average(none), none[n*95/100], average(cheap), average(quick), average(better), q, 100*float64(helped)/float64(n))
		if q < 10 || q > 90 || helped < n*9/10 || average(better) > average(none)-40 {
			t.Error("a breakdown must be a decision that is worth it")
		}
		if average(none) > 250 || none[n*95/100] > 600 {
			t.Error("nobody may lose much by sleeping")
		}
	}
}
