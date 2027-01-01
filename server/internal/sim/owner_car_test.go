package sim_test

import (
	"math/rand/v2"
	"testing"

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
