package sim_test

import (
	"slices"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Nobody sells the old ones, they stay the smallest of their kind, and all that one can do with them exists.
func TestOldCarriers(t *testing.T) {
	for _, k := range []sim.LineKind{sim.Train, sim.Plane, sim.Boat} {
		old := k.Old()
		if m, ok := k.Model(old.ID); !ok || !m.IsOld {
			t.Errorf("%s does not know %s", k.ID, old.ID)
		}
		if _, ok := k.Sold(old.ID); ok {
			t.Errorf("somebody sells %s", old.ID)
		}
		own := k.With(old.ID)
		usual := k.Usual()
		if own.Usual().ID != old.ID || old.MaxLoads >= usual.MaxLoads || own.Carries() >= k.With(usual.ID).Carries() || old.Fast >= usual.Fast || slices.ContainsFunc(k.Models, func(m sim.CarrierModel) bool { return m.IsOld }) {
			t.Errorf("%s = %+v", old.ID, old)
		}
		sum, steps := sim.FindPrice, map[sim.BarnStep]bool{}
		for _, s := range sim.FindSteps[k.ID] {
			sum += s.Price
			steps[s.Step] = true
			if s.Price <= 0 || s.Takes <= 0 {
				t.Errorf("step = %+v", s)
			}
		}
		if small := k.Models[0].Price; len(steps) != 5 || sum > small/2 || old.Value(sum, 0, 0) != sum || old.Value(sum, sim.GameYear, 50_000_000) >= sum {
			t.Errorf("%s costs %d in all, and a small one %d. It is worth %d", old.ID, sum, small, old.Value(sum, 0, 0))
		}
		if l := k.OldLook(); l.Main == "" || l.Second == "" || l.Extras == nil || !slices.Contains(sim.CarrierSchemes, l.Scheme) {
			t.Errorf("look = %+v", l)
		}
	}
	if sim.OldBonus(100_000, 4, 4) != 25_000 || sim.OldBonus(100_000, 4, 1) != 6_250 || sim.OldBonus(100_000, 4, 0) != 0 {
		t.Error("wrong bonus")
	}
}
