package sim_test

import (
	"cmp"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// outcome is what companies have done that had some trucks from the start.
type outcome struct {
	perTruck  float64 // EUR in a real day
	companies int
	log
	yard yardLog
	each []float64 // the same for each company, always in the same order
}

// run lets such companies play in some worlds, from every home city.
func (p player) run(trucks, worlds, days int, prepare func(*firm)) (o outcome) {
	return p.runWith(trucks, worlds, days, prepare)
}

// runWith gives them special trailers, too, which are at home at the start.
func (p player) runWith(trucks, worlds, days int, prepare func(*firm), trailers ...sim.TrailerKind) (o outcome) {
	const day = 24 * sim.DefaultSpeed * float64(time.Hour)
	var mu sync.Mutex
	var wg sync.WaitGroup
	var sum sim.Money
	companies := 0
	each := map[int]float64{}
	for seed := range uint64(worlds) {
		cities := randomWorld(seed)
		for home := range cities {
			if !p.livesIn(home, seed) {
				continue
			}
			number := companies
			companies++
			wg.Go(inTurn(func() {
				m := openMarket(cities, seed, calendar{season: wholeYear, isPlain: p.isPlain, noTanks: p.noTanks, isOpen: p.isOpen})
				f := &firm{market: m, habits: p.habits, seen: make(notes, len(cities)), cash: sim.StartCapital, radio: p.radio()}
				prepare(f)
				for range trucks {
					f.add(home, sim.ModelByID(cmp.Or(f.drives, "bozena")))
				}
				for _, k := range trailers {
					f.addTrailer(home, k)
				}
				for d := range days {
					for i, h := range p.visits {
						f.until(time.Duration((float64(d) + h/24) * day))
						f.visit(time.Duration((float64(d) + p.after(i)/24) * day))
					}
				}
				f.until(time.Duration(float64(days) * day))
				mu.Lock()
				defer mu.Unlock()
				owes := f.owesCare()
				sum += f.cash - sim.StartCapital - owes
				each[number] = float64((f.cash-sim.StartCapital-owes)/sim.Euro) / float64(trucks*days)
				f.log.parts += owes
				o.addAll(f.log)
				if f.yard != nil {
					o.yard.add(f.yard.yardLog)
				}
			}))
		}
	}
	wg.Wait()
	o.perTruck, o.companies = float64(sum/sim.Euro)/float64(companies*trucks*days), companies
	for i := range companies {
		o.each = append(o.each, each[i])
	}
	return o
}

// perTruck returns what each truck earns in a real day.
func perTruck(p player, trucks int) float64 {
	worlds := 2
	if trucks >= 10 {
		worlds, p.apart = 1, 2 // that is as much work, and enough trucks for an average
	}
	return p.run(trucks, worlds, 20, func(*firm) {}).perTruck
}

// dispatcher looks at every truck in each game hour and never sleeps.
func dispatcher(perKm sim.Money, emptyKm int64) player {
	return player{name: "dispatcher", visits: every(15 * time.Minute),
		habits: habits{readsPlan: true, reach: emptyKm * 1000, rules: &sim.DispatchRules{MinPerKm: perKm, MaxEmptyKm: emptyKm}}}
}

// The owner wants a dispatcher who is a help and not a better player. So with
// the best rules, the trucks earn less than those of an average player who
// thinks, and hardly more than those of one who thinks only twice a day. But
// nobody regrets the wage: they still earn more than with a player who only
// takes the best pay per km and does not plan ahead.
func TestDispatcherIsAHelpAndNotABetterPlayer(t *testing.T) {
	for _, trucks := range []int{1, 3, 10} {
		thinks, twice, simple := perTruck(average.with(wise), trucks), perTruck(seldom.with(wise), trucks), perTruck(average, trucks)
		best, by := 0.0, sim.DispatchRules{}
		for _, r := range []sim.DispatchRules{sim.UsualRules, {}, {MinPerKm: 120, MaxEmptyKm: 200}, {MinPerKm: 130, MaxEmptyKm: 300}, {MinPerKm: 140, MaxEmptyKm: 500}} {
			earns := perTruck(dispatcher(r.MinPerKm, r.MaxEmptyKm), trucks)
			t.Logf("%2d trucks, at least %d cents per km and at most %3d km empty: the dispatcher earns %.0f EUR per truck in a real day", trucks, r.MinPerKm, r.MaxEmptyKm, earns)
			if earns > best {
				best, by = earns, r
			}
		}
		t.Logf("%2d trucks: %.0f EUR with the best rules (%v), %.0f EUR for an average player who thinks, %.0f EUR for one who thinks twice a day, %.0f EUR for one who takes the best pay",
			trucks, best, by, thinks, twice, simple)
		if best > 0.9*thinks || best > 1.05*twice {
			t.Errorf("with %d trucks, the dispatcher is as good as a player who thinks", trucks)
		}
		if trucks >= 3 && best < 1.1*simple {
			t.Errorf("with %d trucks, nobody needs a dispatcher", trucks)
		}
	}
}

// Every next load opens the market of one more city. The fee makes it a bad idea
// to book loads only to look there. Without it, that would be a good one.
//
// In spite of its name, this only plays somebody who looks before every single load.
// Whoever picks the moment still gains a little. Measured on GitHub on 31 December
// 2026 in 96 worlds, run 53046255933: who looks only if the two best loads are nearly
// equal, about once a day, earns 1.8% more than an honest player if the first load that
// goes back costs 50 EUR and each further one within 24 real hours 75 EUR, and up to 3.7%
// more if each costs 50 EUR. Other ways to pick the moment were not tried. The owner knows
// that, and no limit checks it.
func TestNobodyBooksOnlyToLook(t *testing.T) {
	peeks := func(n int, fee sim.Money) float64 {
		h := wise
		h.peeks, h.fee = n, fee
		return perTruck(average.with(h), 1)
	}
	honest, free, paid := perTruck(average.with(wise), 1), peeks(2, 0), peeks(2, sim.CancelFee)
	t.Logf("a truck earns %.0f EUR in a real day, %.0f EUR if the player looks into one more market for nothing, and %.0f EUR if that costs the fee", honest, free, paid)
	if paid > 0.98*honest {
		t.Error("it pays to book loads only to look at a market")
	}
	if free < honest {
		t.Error("looking into another market is worth nothing, so nobody needs the fee")
	}
}

func TestDispatcherKeepsTheRules(t *testing.T) {
	r := sim.DispatchRules{MinPerKm: 120, MaxEmptyKm: 100}
	good := sim.Candidate{Income: 60_000, Costs: 40_000, Meters: 400_000}   // 1.50 EUR per km
	better := sim.Candidate{Income: 70_000, Costs: 45_000, Meters: 400_000} // 1.75
	for _, tc := range []struct {
		name string
		list []sim.Candidate
		want int
	}{
		{"nothing there", nil, -1},
		{"the best pay per km", []sim.Candidate{good, better, good}, 1},
		{"the first of two equal ones", []sim.Candidate{good, good}, 0},
		{"exactly at the limits", []sim.Candidate{{Income: 60_000, Costs: 1, Meters: 500_000, Empty: 100_000}}, 0},
		{"too little pay", []sim.Candidate{{Income: 59_999, Costs: 1, Meters: 500_000}}, -1},
		{"too far away, and then the next best", []sim.Candidate{{Income: 90_000, Costs: 1, Meters: 400_000, Empty: 100_001}, good}, 1},
		{"a loss", []sim.Candidate{{Income: 60_000, Costs: 60_000, Meters: 400_000}}, -1},
	} {
		if got := r.Choose(tc.list); got != tc.want {
			t.Errorf("%s: %d, want %d", tc.name, got, tc.want)
		}
	}
}
