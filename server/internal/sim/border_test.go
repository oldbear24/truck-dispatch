package sim_test

import (
	"math"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// crowdAtBorder lets companies share a world of the old cities while a border waits for help.
// It returns how much has arrived after each real day, and what a truck has earned in one.
func crowdAtBorder(seed uint64, trucks []int, bonus float64, hasBorder bool) (tonnes []float64, perTruck float64) {
	const day, days = 24 * sim.DefaultSpeed * float64(time.Hour), 10
	const before = 3 // days, so that the trucks are everywhere
	list := slices.DeleteFunc(slices.Clone(game.StartCities), func(c game.StartCity) bool { return slices.Contains(eastern, c.ID) })
	cities := worldOf(list, seed)
	m := openMarket(cities, seed, calendar{season: wholeYear})
	points := func(o offer, k knowledge) float64 {
		p := lookingAhead(o, k)
		if o.isAid {
			p += bonus * o.perKm
		}
		return p
	}
	rng := rand.New(rand.NewPCG(seed, 11))
	starts := rng.Perm(len(m.cities))
	type look struct {
		at time.Duration
		by *firm
	}
	var firms []*firm
	var looks []look
	for i, n := range trucks {
		f := &firm{market: m, habits: habits{points: points}, seen: make(notes, len(m.cities)), cash: sim.StartCapital, lowest: sim.StartCapital}
		for range n {
			f.add(starts[i%len(starts)], sim.ModelByID("bozena"))
		}
		early := 3*rng.Float64() - 1.5
		for d := range before + days {
			for _, h := range average.visits {
				looks = append(looks, look{time.Duration((float64(d) + (h-early)/24) * day), f})
			}
		}
		firms = append(firms, f)
	}
	slices.SortStableFunc(looks, func(a, b look) int { return int(a.at/time.Second - b.at/time.Second) })
	for _, l := range looks {
		if hasBorder && m.border == nil && l.at > time.Duration(before*day) {
			m.border = game.BorderTowns("eastern-poland")
		}
		l.by.until(l.at)
		l.by.visit(l.at)
	}
	tonnes = make([]float64, days)
	all := 0
	for _, f := range firms {
		f.until(time.Duration((before + days) * day))
		for _, x := range f.aid {
			for d := range days {
				if x.at <= time.Duration(float64(before+d+1)*day) {
					tonnes[d] += x.tonnes
				}
			}
		}
		all += len(f.trucks)
		perTruck += float64((f.cash - sim.StartCapital) / sim.Euro)
	}
	return tonnes, perTruck / float64(all*(before+days))
}

var eastern = []string{"warsaw", "lodz", "poznan", "gdansk", "krakow", "bydgoszcz", "torun", "lublin", "rzeszow", "bialystok", "olsztyn"}

// One player alone opens a border in some days of normal play, and so do five and twenty. The
// loads pay about like usual ones, so it costs nothing to take them now and then.
func TestABorderOpensInSomeDays(t *testing.T) {
	const worlds = 12
	group := func(n int) (trucks []int) {
		for i := range n {
			trucks = append(trucks, 1+2*btoi(i%4 == 1))
		}
		return trucks
	}
	for _, x := range []struct {
		name   string
		trucks []int
	}{{"one company with 1 truck", []int{1}}, {"one with 3", []int{3}}, {"one with 10", []int{10}}, {"five companies", group(5)}, {"twenty companies", group(20)}} {
		n := 0
		for _, k := range x.trucks {
			n += k
		}
		goal := float64(sim.BorderGoal(n))
		for _, p := range []struct {
			name  string
			bonus float64
		}{{"thinks of money", 0}, {"likes to help", 0.2}, {"only helps", 100}} {
			days, pay, usual := make([]float64, worlds), 0.0, 0.0
			sums := make([][]float64, worlds)
			var wg sync.WaitGroup
			var mu sync.Mutex
			for i := range worlds {
				wg.Go(inTurn(func() {
					tonnes, m := crowdAtBorder(uint64(i), x.trucks, p.bonus, true)
					_, u := crowdAtBorder(uint64(i), x.trucks, 0, false)
					mu.Lock()
					defer mu.Unlock()
					sums[i], pay, usual = tonnes, pay+m/worlds, usual+u/worlds
				}))
			}
			wg.Wait()
			perDay := 0.0
			for i, tonnes := range sums {
				perDay += tonnes[len(tonnes)-1] / float64(len(tonnes)) / worlds
				days[i] = math.Inf(1)
				last := 0.0
				for d, sum := range tonnes {
					if sum >= goal {
						days[i] = float64(d) + (goal-last)/max(sum-last, 1)
						break
					}
					last = sum
				}
			}
			slices.Sort(days)
			t.Logf("%-25s %2d trucks, %-15s: goal %5.0f t, %5.1f t in a real day, open after %.1f days in the middle, %.1f for one of ten and %.1f for nine. A truck earns %.0f EUR in a day, and %.0f without a border",
				x.name, n, p.name, goal, perDay, days[worlds/2], days[worlds/10], days[worlds*9/10], pay, usual)
			// In the middle between somebody who never thinks of it and somebody who likes to help are
			// three to five days, and the border opens by itself after seven.
			middle := days[worlds/2]
			if p.bonus == 0 && (middle < 3 || middle > 8) || p.bonus == 0.2 && (middle < 1.5 || middle > 4.5) || p.bonus > 1 && middle < 1 {
				t.Errorf("that is not right for somebody who %s", p.name)
			}
			if pay > 1.17*usual || pay < 0.75*usual {
				t.Errorf("a border is a gold mine or a trap for somebody who %s", p.name)
			}
		}
	}
}

func btoi(b bool) int {
	if b {
		return 1
	}
	return 0
}
