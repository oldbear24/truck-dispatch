package sim_test

import (
	"math"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// cityAt says in which city a place is.
var cityAt = func() map[string]string {
	all := map[string]string{}
	for _, p := range places.All() {
		all[p.ID] = p.City
	}
	return all
}()

// helpIn is what the own home does in a city.
func (f *firm) helpIn(city string) sim.HomeHelp {
	if f.comfort == (sim.HomeHelp{}) || f.cities[f.home].ID != city {
		return sim.HomeHelp{}
	}
	return f.comfort
}

// driverFrom is a driver who begins a trip in a city. The bed helps everybody here and not only the player, so for
// more than one truck it is a little too good.
func (f *firm) driverFrom(city int) sim.Driver {
	d := sim.Usual
	d.Breakfast = f.helpIn(f.cities[city].ID).Breakfast()
	return d
}

// helps is how much more a company with one truck earns because of the home.
type helps struct {
	percent, unsure float64 // and the error of that
	daily           float64 // EUR in a real day without it
	fromHome        float64 // percent of all trips
}

// homeward lets every load lead home that waits somewhere else, for the same pay per km. No real market is like that: it
// is the best that can happen to somebody who has a home, because half of all trips begin there and none is empty.
func (f *firm) homeward(from spot, o offer) offer {
	if !f.isHomely || from.city == f.home || o.to == f.home {
		return o
	}
	rest := o.deadline - f.now - o.road.work.Drive
	o.to, o.end = f.home, f.starts[f.home]
	o.road = between[[2]string{o.at, o.end}]
	o.Reward = sim.Money(o.perKm * float64(o.road.meters) / 1000)
	o.deadline = f.now + o.road.work.Drive*2 + max(rest, 0)
	return o
}

// helped compares a company with this home with the same one in an empty flat.
func (p player) helped(h sim.HomeHelp, worlds uint64, days int) helps {
	type year struct{ earned, trips, fromHome float64 }
	earned := func(p player) map[[2]int]year {
		all := map[[2]int]year{}
		type result struct {
			home int
			year
		}
		for seed := range worlds {
			cities := randomWorld(seed)
			done := make(chan result)
			n := 0
			for home := range cities {
				if !p.livesIn(home, seed) {
					continue
				}
				n++
				go inTurn(func() {
					f := live(openMarket(cities, seed, calendar{season: wholeYear, isOpen: p.isOpen}), home, p, days)
					done <- result{home, year{float64(f.cash-sim.StartCapital) / float64(sim.Euro), float64(f.log.trips), float64(f.log.fromHome)}}
				})()
			}
			for range n {
				r := <-done
				all[[2]int{int(seed), r.home}] = r.year
			}
		}
		return all
	}
	p.comfort = sim.HomeHelp{}
	without := earned(p)
	p.comfort = h
	with := earned(p)
	var sum, diff, square, trips, fromHome float64
	for k, w := range without {
		d := with[k].earned - w.earned
		sum, diff, square, trips, fromHome = sum+w.earned, diff+d, square+d*d, trips+w.trips, fromHome+w.fromHome
	}
	n := float64(len(without))
	mean := diff / n
	return helps{100 * diff / sum, 100 * math.Sqrt((square/n-mean*mean)/n) / (sum / n), sum / n / float64(days), 100 * fromHome / trips}
}

// helpedVan is the same for a van, in percent of what it earns in so many real hours of a day.
func helpedVan(h sim.HomeHelp, real time.Duration, days uint64) (percent, unsure, daily float64) {
	var mu sync.Mutex
	var wg sync.WaitGroup
	var sum, diff, square, n float64
	for _, c := range game.StartCities {
		wg.Go(inTurn(func() {
			for day := range days {
				earns := func(h sim.HomeHelp) float64 {
					e := openErrands(c.ID, day)
					e.comfort = h
					e.tick()
					one, _ := e.drive(startOf(city{City: c.City, Character: sim.Character{Flavour: c.Flavour}}), real*sim.DefaultSpeed)
					return float64(one.profit) / float64(sim.Euro)
				}
				without, with := earns(sim.HomeHelp{}), earns(h)
				mu.Lock()
				sum, diff, square, n = sum+without, diff+with-without, square+(with-without)*(with-without), n+1
				mu.Unlock()
			}
		}))
	}
	wg.Wait()
	mean := diff / n
	return 100 * diff / sum, 100 * math.Sqrt((square/n-mean*mean)/n) / (sum / n), sum / n
}

// The home is for fun. Whoever has the best bed, desk and kitchen earns at most 2% more than somebody in the empty
// flat, also if half of all trips begin at home. For a real market, it is much less.
func TestHomeIsNoAdvantage(t *testing.T) {
	best := sim.HomeHelp{Bed: 3, Desk: 3, Kitchen: 3}
	const most, chance = 2, 0.5 // percent
	stays := func(p player) player { p.isHomely = true; return p }
	for _, p := range []struct {
		name string
		player
	}{{"average", average}, {"average, half of all trips from home", stays(average)}, {"wise, half of all trips from home", stays(average.with(wise))}, {"seldom there, half of all trips from home", stays(seldom)}} {
		p.evening, p.apart = 0, 5
		h := p.helped(best, 12, 60)
		t.Logf("%s: the home brings %.2f%% ±%.2f of %.0f EUR a real day, %.0f%% of the trips begin there", p.name, h.percent, h.unsure, h.daily, h.fromHome)
		if h.percent > most+chance {
			t.Errorf("%s: the home brings %.2f%%, want at most %d%%", p.name, h.percent, most)
		}
	}
	// A van never leaves the city of the home.
	percent, unsure, daily := helpedVan(best, 3*time.Hour, 6)
	t.Logf("an evening with the van: the home brings %.2f%% ±%.2f of %.0f EUR", percent, unsure, daily)
	if percent > 1 {
		t.Errorf("an evening with the van: the home brings %.2f%%, want at most 1%%", percent)
	}
}
