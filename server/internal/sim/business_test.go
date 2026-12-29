package sim_test

import (
	"math"
	"slices"
	"sync"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Whether special trailers and heavy loads are worth it, for whom, and that nobody
// needs them.

func nothing(*firm) {}

var specialTrailers = []sim.TrailerKind{sim.Reefer, sim.Tipper, sim.Container}

// A company that never buys a special trailer and never takes a heavy load earns
// what it did before both were there. The same goes for the dispatcher, who does
// neither. So nobody has to change anything.
func TestNobodyNeedsTrailersOrHeavyLoads(t *testing.T) {
	const worlds, days = 12, 28
	for _, p := range []player{average, seldom.with(wise), average.with(wise), dispatcher(120, 200)} {
		p.apart, p.weight = 4, neverHeavy
		before := p
		before.isPlain = true
		was, is := before.run(1, worlds, days, nothing), p.run(1, worlds, days, nothing)
		t.Logf("%-10s wise %-5v: a truck earns %.0f EUR in a real day, and %.0f EUR in a world without trailers and checks. %.0f%% of the trips meet a check", p.name, p.points != nil, is.perTruck, was.perTruck, is.share(is.checks))
		if r := is.perTruck / was.perTruck; r < 0.96 || r > 1.03 {
			t.Errorf("that is %.3f times as much", r)
		}
	}
}

// Somebody who takes heavy loads without thinking earns as much as somebody who
// takes none. Who looks at the risk of each one earns a little more, and who always
// wants to be too heavy earns less than all others.
func TestAlwaysTooHeavyIsNeverTheBest(t *testing.T) {
	const worlds, days = 20, 28
	for _, p := range []player{average.with(wise), average} {
		p.apart = 4
		play := func(a attitude) outcome {
			p.weight = a
			return p.run(1, worlds, days, nothing)
		}
		never, simple, always := play(neverHeavy), play(blind), play(alwaysHeavy)
		more := func(o outcome) float64 { return 100 * (o.perTruck/never.perTruck - 1) }
		if p.points != nil {
			thinks := play(careful)
			t.Logf("with a look at the risk, a truck earns %+.1f%%, and %.0f%% of its loads are heavy", more(thinks), thinks.share(thinks.heavy))
			if more(thinks) < 0 || more(thinks) > 4 || more(simple) > more(thinks)+1 {
				t.Error("a look at the risk must be worth a little")
			}
		}
		t.Logf("wise %-5v: %.0f EUR in a real day without heavy loads, %+.1f%% for somebody who never thinks of the risk, and %+.1f%% if every load is heavy that can be. That is %.0f%% and %.0f%% of all trips, and the police stops %.0f%% of them",
			p.points != nil, never.perTruck, more(simple), more(always), simple.share(simple.heavy), always.share(always.heavy), 100*float64(always.fined)/float64(always.heavy))
		if math.Abs(more(simple)) > 3 {
			t.Error("heavy loads are a gift or a trap")
		}
		if more(always) > -3 {
			t.Error("it is a good plan to be always too heavy")
		}
	}
}

// When the police has weighed a truck, the answer is a decision, like after a
// breakdown: the other truck that comes quickly is sometimes the better one, and an
// answer always helps. Nobody loses much more by sleeping.
func TestHelpForAHeavyTruckIsADecision(t *testing.T) {
	p := average.with(wise)
	p.weight = blind
	var mu sync.Mutex
	var none, cheap, quick, better, fines []float64
	p.run(1, 6, 28, func(f *firm) {
		f.study = func(a *asset, held journey) {
			if held.held == 0 || held.broke > 0 {
				return
			}
			costs := func(x answers) float64 { return value(f.after(a, held, x)) / float64(sim.Euro) }
			legal := *a
			legal.trips = slices.Clone(a.trips)
			light := held.order
			light.Tonnes = sim.MaxTonnes
			f.change(&legal, f.workOut(a.model, a.stands, light, noAnswer))
			usual := value(legal.trips) / float64(sim.Euro)
			n, c, q := usual-costs(noAnswer), usual-costs(answers{noAnswer.repair, answer{0, sim.CheapHelp}}), usual-costs(answers{noAnswer.repair, answer{0, sim.QuickHelp}})
			mu.Lock()
			defer mu.Unlock()
			none, cheap, quick, better = append(none, n), append(cheap, c), append(quick, q), append(better, min(c, q))
			fines = append(fines, float64(sim.Fine(held.Tonnes)/sim.Euro))
		}
	})
	average := func(list []float64) (sum float64) {
		for _, x := range list {
			sum += x / float64(len(list))
		}
		return sum
	}
	quicker, helped := 0, 0
	for i := range none {
		if quick[i] < cheap[i] {
			quicker++
		}
		if better[i] < none[i] {
			helped++
		}
	}
	share := func(n int) float64 { return 100 * float64(n) / float64(len(none)) }
	t.Logf("%d trucks were too heavy: that costs %.0f EUR without an answer, with a fine of %.0f EUR and the time. The cheap help at once is %.0f EUR, the quick one %.0f EUR and the better one %.0f EUR. The quick one is better in %.0f%%, and an answer helps in %.0f%%",
		len(none), average(none), average(fines), average(cheap), average(quick), average(better), share(quicker), share(helped))
	if share(quicker) < 10 || share(quicker) > 90 || share(helped) < 90 {
		t.Error("the answer must be a decision that is worth it")
	}
}

// The plan tells the chance of a check from the length of the road. The test
// companies meet as many as that.
func TestChecksComeAsOftenAsThePlanSays(t *testing.T) {
	m := openMarket(randomWorld(1), 1, calendar{season: wholeYear})
	met, expected, n := 0.0, 0.0, 0.0
	for i, id := range longRoads() {
		if i%5 > 0 {
			continue
		}
		r := between[id]
		if m.fate([]sim.Leg{r.work}, r).weighed > 0 {
			met++
		}
		expected, n = expected+sim.CheckChance(r.meters), n+1
	}
	t.Logf("%.1f%% of %.0f trucks meet a check, and the plan says %.1f%%", 100*met/n, n, 100*expected/n)
	if math.Abs(met-expected) > 0.02*n {
		t.Error("the plan is wrong")
	}
}

// A special trailer is worth its money for somebody who looks for its loads: with
// three trucks, it has paid for itself after about 45 real days, and a container
// trailer after 70. A company with
// ten sees more markets, and there it takes about 40 days. That is true for the first
// one of a kind: ten of them would find no loads. Leased, it brings clearly more
// than it costs.
func TestSpecialTrailersPayForThemselves(t *testing.T) {
	const trucks, worlds, days = 3, 24, 28 // with fewer worlds, a third of the difference is chance
	p := average.with(wise)
	p.apart, p.isLoyal = 5, true
	without := p.run(trucks, worlds, days, nothing)
	for _, k := range specialTrailers {
		with := p.runWith(trucks, worlds, days, nothing, k)
		x, more := sim.TrailerOf(k), (with.perTruck-without.perTruck)*trucks
		paid := float64(x.Price/sim.Euro) / more
		rent := float64(x.Terms.Payment/sim.Euro) * sim.DefaultSpeed / float64(x.Terms.Days)
		t.Logf("a %-9s brings %.0f EUR in a real day, %.0f%% of what a truck earns. It has paid %d EUR back after %.0f real days, and leased it costs %.0f EUR a day",
			k, more, 100*more/without.perTruck, x.Price/sim.Euro, paid, rent)
		if paid < 30 || paid > 80 || more < 1.7*rent {
			t.Errorf("a %s is a gift, or worth nothing", k)
		}
		// The dispatcher takes only loads for the trailer that a truck has. Even if the
		// player sends the truck on when there is none, that is no better plan.
		d := dispatcher(120, 200)
		d.apart = p.apart
		if by := d.runWith(trucks, worlds/2, days, nothing, k); by.perTruck > 0.9*with.perTruck {
			t.Errorf("with a %s, a truck earns %.0f EUR for the dispatcher and %.0f EUR for a player who thinks", k, by.perTruck, with.perTruck)
		}
	}
}

// But nobody grows faster with special trailers: the money for one is better spent
// on the next truck, as long as there are only a few. So the way to ten trucks stays
// as long as it was, apart from chance.
//
// There is one exception. Somebody who looks at the game every half hour, day and
// night, and always takes the best pay per km gets ten trucks about 2 days sooner.
// Short loads have the best pay per km, which is a bad plan for a normal truck. For a
// special trailer there is less choice, so the truck takes longer loads and earns
// twice as much. Only prices that nobody else would pay could change that. So this
// one has another limit: to think must stay better than to be awake all night.
func TestTrailersAreNoShortCutToTenTrucks(t *testing.T) {
	const (
		trucks = 10
		chance = 0.5 // days
	)
	way := func(p player, first int, extra ...wish) (sum float64) {
		p.apart, p.isLoyal = 5, true
		firms := inFirms(p, untilThen, slices.Insert(slices.Repeat([]wish{{"regional", true}}, trucks-1), first, extra...)...)
		for _, f := range firms {
			if len(f.bought) < trucks-1 {
				t.Fatal("a company never gets ten trucks")
			}
			sum += f.bought[trucks-2].Hours() / 24 / sim.DefaultSpeed / float64(len(firms))
		}
		return sum
	}
	thinks := way(average.with(wise), 0)
	for _, p := range []player{average.with(wise), seldom.with(wise), average, seldom, always} {
		least := thinks
		if p.name != always.name {
			least = way(p, 0) - chance
		}
		for _, k := range specialTrailers {
			if p.points != nil && k != sim.Container {
				continue // the cheapest one is the most tempting, and it is far away from the limit already
			}
			days := way(p, 1, wish{string(k), true})
			t.Logf("%-8s wise %-5v: ten trucks after %.1f real days with a %s before the third truck, and it may not be less than %.1f", p.name, p.points != nil, days, k, least)
			if days < least {
				t.Errorf("a %s is a short cut", k)
			}
		}
	}
}

// The game year has a time for salt and one for cooled food, but a special trailer
// works in every season.
func TestSpecialTrailersWorkInEverySeason(t *testing.T) {
	for _, s := range sim.Seasons {
		found := map[sim.TrailerKind]int{}
		for _, c := range randomWorld(1) {
			for _, k := range specialTrailers {
				if c.sends(k, s) {
					found[k]++
				}
			}
			if len(c.specialGoods(s)) == 0 {
				t.Errorf("%s has nothing for a special trailer in %s", c.Name, s)
			}
		}
		for _, k := range specialTrailers {
			if found[k] < 10 {
				t.Errorf("in %s, only %d cities have loads for a %s", s, found[k], k)
			}
		}
	}
}
