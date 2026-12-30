package sim_test

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The prices for help on the road have to make sense together: an own service truck is
// better than the cheap one in everything, as long as it is near, and somebody from another
// company is between that and the quick one.
func TestOwnHelpIsWorthIt(t *testing.T) {
	const speed = 65_000.0 / 60 // metres in a game minute, on roads near a city
	for _, minutes := range []int{5, 15, 30, 45, 60, 75, 90} {
		meters := int64(speed * float64(minutes))
		comes := sim.ServiceTruckStarts + time.Duration(minutes)*time.Minute
		own, other := sim.ServiceDrive(meters), sim.NeighbourHelp(meters)
		t.Logf("%2d minutes away, %3d km: the own one comes after %v for %d EUR, and that of a neighbour for %d EUR", minutes, meters/1000, comes, own/sim.Euro, other/sim.Euro)
		if own >= other || own >= sim.QuickService.Price && minutes <= 60 || minutes <= 45 && (own > sim.CheapService.Price || comes > sim.CheapService.Comes) {
			t.Errorf("%d minutes away, nobody would take the own one", minutes)
		}
		if minutes <= int(sim.LongestNeighbourDrive.Minutes()) && (other >= sim.QuickService.Price || comes > sim.CheapService.Comes) {
			t.Errorf("%d minutes away, nobody would ask a neighbour", minutes)
		}
	}
}

// helper is a workshop whose service trucks help strangers when the player is there.
type helper struct {
	rng   *rand.Rand
	calls []waiting
	busy  []time.Duration // until when, each truck
	taken []int           // today
	day   int             // of the game
}

// rests says whether a truck has done enough for today.
func (h *helper) rests(truck int) bool { return h.taken[truck] >= sim.CallsEachDay }

type waiting struct {
	sim.Call
	meters int64
	drive  time.Duration // game time
	until  time.Duration // real time
}

func (c waiting) net() sim.Money { return c.Pays - sim.ServiceDrive(c.meters) }

func (h *helper) look(now time.Duration) {
	h.calls = slices.DeleteFunc(h.calls, func(c waiting) bool { return c.until <= now })
	if day := int(now.Hours() * sim.DefaultSpeed / 24); day != h.day {
		h.day = day
		clear(h.taken)
	}
	canCome, isFree := false, false
	for i, until := range h.busy {
		canCome, isFree = canCome || !h.rests(i), isFree || !h.rests(i) && until <= now
	}
	if !canCome {
		h.calls = nil
	}
	if !isFree {
		return
	}
	for range sim.MoreCalls(h.rng, len(h.calls)) {
		drive := 5*time.Minute + time.Duration(h.rng.Int64N(int64(sim.LongestCall-5*time.Minute)))
		c := waiting{meters: int64(drive.Hours() * 70_000), drive: drive}
		c.Call = sim.NewCall(h.rng, c.meters)
		c.until = now + c.Waits
		h.calls = append(h.calls, c)
	}
}

// earnsWithCalls returns what a workshop brings in a real day with some looks at the game,
// by calls only.
func earnsWithCalls(trucks int, looks []float64, isClever bool) (perDay float64, jobs float64) {
	const days = 2_000
	h := helper{rng: rand.New(rand.NewPCG(11, 11)), busy: make([]time.Duration, trucks), taken: make([]int, trucks)}
	var sum sim.Money
	n := 0
	next := time.Duration(0)
	for d := range days {
		for _, hour := range looks {
			at := time.Duration((float64(d)*24 + hour) * float64(time.Hour))
			for ; next <= at; next += sim.NewCalls {
				h.look(next)
			}
			for i, until := range h.busy {
				if until > at || h.rests(i) || len(h.calls) == 0 {
					continue
				}
				best := 0
				for j, c := range h.calls {
					if isClever && c.net() > h.calls[best].net() {
						best = j
					}
				}
				c := h.calls[best]
				h.calls = slices.Delete(h.calls, best, best+1)
				h.busy[i] = at + time.Duration(float64(sim.ServiceTruckStarts+2*c.drive+c.Work)/sim.DefaultSpeed)
				h.taken[i]++
				sum, n = sum+c.net(), n+1
			}
		}
	}
	return float64(sum) / float64(sim.Euro) / days, float64(n) / days
}

// Calls are a small extra for whoever is there. Nobody lives from them, and nobody can let
// them run alone.
func TestCallsAreASmallExtra(t *testing.T) {
	const simple, wise = 1_130.0, 1_890.0 // what a truck earns in a real day, see TestTheRoadIsANuisanceAndNoDisaster
	for _, trucks := range []int{1, 2} {
		for _, clever := range []bool{false, true} {
			truck := map[bool]float64{false: simple, true: wise}[clever]
			for _, p := range []player{{name: "once", visits: []float64{20}}, seldom, average, always} {
				earns, jobs := earnsWithCalls(trucks, p.visits, clever)
				t.Logf("%d service trucks, %-8s player, clever %-5v: %5.0f EUR in a real day with %4.1f calls, which is %3.0f%% of what a truck earns", trucks, p.name, clever, earns, jobs, 100*earns/truck)
				if p.name == average.name && (earns > 0.3*truck || earns < 0.1*truck) {
					t.Errorf("calls bring %.0f EUR, want at most 30%% of a truck", earns)
				}
				if p.name == always.name && earns > 0.45*truck*float64(trucks) {
					t.Errorf("calls bring %.0f EUR to somebody who clicks all night, want at most 45%% of a truck for each service truck", earns)
				}
				if p.name == "once" && earns > 0.08*truck {
					t.Errorf("calls bring %.0f EUR to somebody who looks once a day", earns)
				}
			}
		}
	}
}

func TestCallsMakeSense(t *testing.T) {
	rng := rand.New(rand.NewPCG(2, 2))
	for range 20_000 {
		meters := int64(3_000 + rng.IntN(95_000))
		c := sim.NewCall(rng, meters)
		if _, ok := sim.BreakdownByID(c.Cause); !ok || !slices.Contains(sim.CallVehicles, c.Vehicle) || c.Work < 20*time.Minute || c.Work > 90*time.Minute || c.Waits < 30*time.Minute || c.Waits > 90*time.Minute ||
			c.Pays%sim.Euro != 0 || c.Pays < sim.ServiceDrive(meters)+5*sim.Euro || c.Pays > 200*sim.Euro {
			t.Fatalf("%d km: %+v", meters/1000, c)
		}
	}
	if _, ok := sim.BreakdownByID("ufo"); ok {
		t.Error("a cause that does not exist")
	}
	for open := range sim.MostCalls + 2 {
		more := 0
		for range 300 {
			more += sim.MoreCalls(rng, open)
		}
		if open == 0 && more != 300 || open >= sim.MostCalls && more != 0 || open > 0 && open < sim.MostCalls && (more < 60 || more > 140) {
			t.Errorf("with %d open calls, %d of 300 times comes another one", open, more)
		}
	}
}
