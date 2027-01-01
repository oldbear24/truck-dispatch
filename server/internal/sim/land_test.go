package sim_test

import (
	"maps"
	"os"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestLandNumbersMakeSense(t *testing.T) {
	for _, size := range sim.YardSizes {
		onPlots := 0
		for _, k := range sim.LandKinds {
			a := size.LandAllows()[k]
			if a.Level < 1 || a.Level > 3 || a.Count < 1 || k.IsInFront() && a.Count != 1 {
				t.Errorf("%s on %s land: %+v", k, size, a)
			}
			if !k.IsInFront() {
				onPlots += a.Count
			}
		}
		if onPlots < size.Terms().Plots {
			t.Errorf("nobody can fill %s land", size)
		}
	}
	for _, k := range sim.LandKinds {
		before := sim.LandLevel{}
		for i, l := range k.Levels() {
			// A higher level can be cheaper than the one below it: the measured prices follow from what each one brings on top.
			if l.Price <= 0 || l.Takes <= before.Takes || l.Costs <= before.Costs || l.Earns-l.Costs <= before.Earns-before.Costs || k.Level(i+1) != l ||
				l.Quicker < before.Quicker || l.Orders < before.Orders || l.PartsOff < before.PartsOff || l.WorkQuicker < before.WorkQuicker || l.TrucksOff < before.TrucksOff || l.Fillings < before.Fillings || l.PercentOff < before.PercentOff {
				t.Errorf("level %d of the %s = %+v", i+1, k, l)
			}
			before = l
		}
		if len(k.Levels()) != 3 || k.Level(0) != (sim.LandLevel{}) || k.Level(4) != (sim.LandLevel{}) {
			t.Errorf("the levels of the %s", k)
		}
	}
}

// What each building at one stop brings to somebody with one usual train, plane or boat there, and after how
// many real weeks it has paid for itself. For a building of a yard, that is 4 to 10.
func TestLandPaysForItself(t *testing.T) {
	if os.Getenv("LINE_COMPANY") == "" {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	const worlds, weeks = 200, 12
	for _, model := range []string{"rail_1", "air_1", "river_1"} {
		k, _ := lineOf(model)
		week := func(land map[sim.LandKind]int) float64 {
			day, _, _, _, _ := carrierAlone(model, average, tuning{waits: true, longer: waitsFor[k.ID], land: land}, worlds, weeks)
			for kind, n := range land {
				l := kind.Level(n)
				day += float64(l.Earns-l.Costs) / 100 * 4 / sim.YardBillDays
			}
			return 7 * day
		}
		usual := week(nil)
		full, price := map[sim.LandKind]int{}, sim.Money(sim.LandPrice)
		for _, kind := range sim.LandKinds {
			before := usual
			for i, l := range kind.Levels() {
				now := week(map[sim.LandKind]int{kind: i + 1})
				t.Logf("%-5s %-6s level %d costs %5d. It brings %5.0f in a real week, %5.0f of it from others, and has paid for itself after %.1f weeks",
					k.ID, kind, i+1, l.Price/sim.Euro, now-usual, float64(l.Earns-l.Costs)/100*4, float64(l.Price)/100/max(now-before, 0.01))
				before = now
				if i == 0 {
					full[kind], price = 1, price+l.Price
				}
			}
		}
		all := week(maps.Clone(full))
		t.Logf("%-5s a small one with all five buildings brings %.0f in a real week, %.1f%% more, and has paid for itself and the land after %.1f weeks", k.ID, all-usual, 100*(all/usual-1), float64(price)/100/(all-usual))
	}
}
