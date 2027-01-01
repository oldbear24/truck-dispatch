package sim_test

import (
	"math/rand/v2"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestSmallCars(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	least, most := sim.Money(1<<40), sim.Money(0)
	for range 2_000 {
		c := sim.NewUsedCar(rng)
		least, most = min(least, c.Price), max(most, c.Price)
		if c.Price >= c.Model.Price || c.Meters < 27_000_000 || c.Meters > 220_000_000 {
			t.Fatalf("a used car = %+v", c)
		}
		if v := c.Model.Value(c.Price, c.Years, 0, c.Meters); v >= c.Price || v <= 0 {
			t.Fatalf("somebody buys it for %d and sells it for %d", c.Price, v)
		}
	}
	if least < 3_000*sim.Euro || most > 9_500*sim.Euro {
		t.Errorf("used cars cost from %d to %d", least/sim.Euro, most/sim.Euro)
	}
	for _, m := range sim.CarModels {
		fuel, wear := m.Costs(100_000, 150)
		if v := m.Value(m.Price, 0, 0, 0); m.Price < 3_000*sim.Euro || m.Price > 12_000*sim.Euro || v >= m.Price || v < m.Price/2 || fuel+wear < 8*sim.Euro || fuel+wear > 18*sim.Euro {
			t.Errorf("%s costs %d, a new one sells for %d, and 100 km cost %d", m.ID, m.Price, v, fuel+wear)
		}
		if got, ok := sim.CarByID(m.ID); !ok || got != m {
			t.Errorf("%s is not there", m.ID)
		}
	}
	if _, ok := sim.CarByID("bozena"); ok {
		t.Error("a truck is a small car")
	}
}

// A small job is for a little money: about half of what a van earns with an errand in the same time, and never more than
// the best errands. But nobody pays for doing one, with any car and any price of fuel.
func TestSmallJobsPayLittle(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 8))
	const n = 20_000
	var van float64
	for range n {
		minutes := 20 + 60*rng.Float64()
		km := (minutes - 5) / 0.98 // see TestSightsPayLikeAGoodErrand
		leg := sim.Leg{Load: sim.Van.Handling, Drive: time.Duration(minutes * float64(time.Minute)), Unload: sim.Van.Handling}
		o := sim.Van.NewOffer(rng, sim.EURules, sim.SmallCargoes[rng.IntN(len(sim.SmallCargoes))], 1, int64(km*1000), leg)
		segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, leg)
		van += float64(o.Reward-sim.CostOf(sim.Van.Rates(sim.StandardRates), int64(km*1000), segments).Total()) / 100 / segments[len(segments)-1].End.Hours() / n
	}
	for _, m := range sim.CarModels {
		var left, hours, least, most, paid float64
		least = 1e9
		for range n {
			crow := sim.CarJobNear + rng.Float64()*(sim.CarJobFar-sim.CarJobNear)
			km := crow / 1000 * (1.1 + 0.4*rng.Float64())
			h := km / (50 + 40*rng.Float64())
			fuel, wear := m.Costs(int64(km*1000), sim.Money(135+rng.IntN(60)))
			pay := sim.CarJobPay(rng, crow)
			gain := float64(pay-fuel-wear) / 100
			left, hours, paid, least, most = left+gain, hours+h, paid+float64(pay)/100, min(least, gain), max(most, gain/h)
		}
		t.Logf("%-9s EUR %.0f for a job, %.1f of them stay, %.1f an hour and %.1f at most. A van errand brings %.1f", m.ID, paid/n, left/n, left/hours, most, van)
		if rate := left / hours; rate > 0.6*van || rate < 0.25*van || least <= 0 || most > 1.3*van {
			t.Errorf("%s: %.1f an hour, at least EUR %.1f for a job", m.ID, rate, least)
		}
	}
}
