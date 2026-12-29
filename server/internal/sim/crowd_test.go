package sim_test

import (
	"cmp"
	"math"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// In the other tests, every company has a world of its own. Here many share one
// world and take the good loads away from each other.

// crowd says who shares a world. Every fourth company has three trucks and the
// others have one, all of the same old model, so that a truck costs the same
// everywhere.
type crowd struct {
	cities    []game.StartCity
	companies int
	points    strategy // of all of them
}

// living is what the companies of a crowd have earned.
type living struct {
	perTruck []sim.Money // in a real day, for each company, the lowest first
	lowest   sim.Money   // balance that somebody had on the way
	trucks   int         // in one world
}

const crowdDays = 20 // real ones

// share lets average players live in one world.
func (c crowd) share(seed uint64) living {
	all := living{lowest: math.MaxInt64}
	for _, f := range c.play(seed, nothing) {
		all.perTruck = append(all.perTruck, (f.cash-sim.StartCapital)/sim.Money(crowdDays*len(f.trucks)))
		all.lowest = min(all.lowest, f.lowest)
		all.trucks += len(f.trucks)
	}
	return all
}

// play does that. Everybody looks at the game at hours of his own.
func (c crowd) play(seed uint64, prepare func(*firm)) []*firm {
	const day = 24 * sim.DefaultSpeed * float64(time.Hour)
	type look struct {
		at time.Duration
		by *firm
	}
	rng := rand.New(rand.NewPCG(seed, 11))
	m := openMarket(worldOf(c.cities, seed), seed, calendar{season: wholeYear})
	starts := rng.Perm(len(m.cities))
	firms, looks := make([]*firm, c.companies), []look{}
	for i := range firms {
		f := &firm{market: m, habits: habits{points: c.points}, seen: make(notes, len(m.cities)), cash: sim.StartCapital, lowest: sim.StartCapital}
		trucks := 1
		if i%4 == 1 {
			trucks = 3
		}
		for range trucks {
			f.add(starts[i%len(starts)], sim.ModelByID("bozena"))
		}
		early := 3*rng.Float64() - 1.5
		for d := range crowdDays {
			for _, h := range average.visits {
				looks = append(looks, look{time.Duration((float64(d) + (h-early)/24) * day), f})
			}
		}
		prepare(f)
		firms[i] = f
	}
	slices.SortStableFunc(looks, func(a, b look) int { return cmp.Compare(a.at, b.at) })
	for _, l := range looks {
		l.by.until(l.at)
		l.by.visit(l.at)
	}
	for _, f := range firms {
		f.until(time.Duration(crowdDays * day))
	}
	return firms
}

// worldOf deals characters to some of the real cities.
func worldOf(list []game.StartCity, seed uint64) (cities []city) {
	var flavours []sim.Flavour
	for _, c := range list {
		flavours = append(flavours, c.Flavour)
	}
	for i, c := range sim.Deal(rand.New(rand.NewPCG(seed, 7)), flavours) {
		cities = append(cities, city{list[i].City, c, list[i].Seasonal, list[i].Special()})
	}
	return cities
}

// live plays the same in several worlds and puts all companies together.
func (c crowd) live() living {
	results := make([]living, max(24/c.companies, 4))
	var wg sync.WaitGroup
	for i := range results {
		wg.Go(inTurn(func() { results[i] = c.share(uint64(i)) }))
	}
	wg.Wait()
	all := living{lowest: math.MaxInt64}
	for _, r := range results {
		all.perTruck, all.lowest, all.trucks = append(all.perTruck, r.perTruck...), min(all.lowest, r.lowest), r.trucks
	}
	slices.Sort(all.perTruck)
	return all
}

func (l living) average() (sum float64) {
	for _, m := range l.perTruck {
		sum += float64(m/sim.Euro) / float64(len(l.perTruck))
	}
	return sum
}

// A market replaces its last load at once, so nobody runs out of work, however
// many play. What a crowd takes away is the choice: at some point, everybody
// takes what is left, and it does not pay any more to think about where a truck
// ends up. That is when a world is full.
func TestCompaniesShareTheWorld(t *testing.T) {
	const enough = 20 // companies that a world must have room for
	lease := *sim.ModelByID("regional").Terms
	perDay := lease.Payment * sim.DefaultSpeed / sim.Money(lease.Days)
	for _, cities := range [][]game.StartCity{game.StartCities[:12], game.StartCities} {
		sizes := []int{1, 5, enough, 60, 150}
		if len(cities) < len(game.StartCities) {
			sizes = []int{1, enough, 60} // to compare
		}
		for _, companies := range sizes {
			simple, ahead := crowd{cities, companies, bestPay}.live(), crowd{cities, companies, lookingAhead}.live()
			gain := 100 * (ahead.average()/simple.average() - 1)
			least, lowest := min(simple.perTruck[0], ahead.perTruck[0]), min(simple.lowest, ahead.lowest)
			t.Logf("%d cities, %3d companies with %3d trucks: a truck earns %.0f EUR in a real day, or %.0f EUR (%+.0f%%) if all look ahead. The poorest company has %d EUR, and the lowest balance was %d EUR",
				len(cities), companies, simple.trucks, simple.average(), ahead.average(), gain, least/sim.Euro, lowest/sim.Euro)
			if least < 2*perDay || lowest < 0 {
				t.Errorf("a truck earns only %d EUR, but to lease one costs %d EUR in a real day", least/sim.Euro, perDay/sim.Euro)
			}
			if companies <= enough && len(cities) == len(game.StartCities) && gain < 8 {
				t.Errorf("with %d companies, looking ahead earns only %.1f%% more", companies, gain)
			}
		}
	}
}
