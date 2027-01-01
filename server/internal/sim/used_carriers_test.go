package sim_test

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func kindOf(seller sim.CarrierSeller) sim.LineKind {
	return map[string]sim.LineKind{"train": sim.Train, "plane": sim.Plane, "boat": sim.Boat}[seller.Kind]
}

// carrierNeeds is what makes a used one like one that somebody has looked after.
func carrierNeeds(k sim.LineKind, s sim.SeenCarrier, u sim.Unseen) (sum sim.Money) {
	m := k.With(s.Model.ID).Machine
	for _, p := range m.Parts {
		if u.Defect != nil && p.ID == u.Defect.Part {
			sum += u.Defect.Price
		} else {
			sum += m.ToKept(p, u.Conditions[p.ID])
		}
	}
	return sum
}

// As for trucks: after a game year, whoever buys a used one without a look has paid about as much as for a
// new one. Whoever sends a mechanic and leaves the bad ones has paid a little less.
func TestUsedCarriersAreAGamble(t *testing.T) {
	type sums struct{ ads, price, share, needs, isNew, blind, checks, buys float64 }
	const paidShare = 95 // percent of the price in the ad, after a talk
	by := map[string]*sums{}
	rng := rand.New(rand.NewPCG(1, 2))
	for range 40_000 {
		seller := sim.CarrierSellers[rng.IntN(len(sim.CarrierSellers))]
		k := kindOf(seller)
		s, u := sim.NewUsedCarrier(rng, k, seller)
		paid := s.Price * paidShare / 100
		isNew := s.Model.Price - s.Model.Value(s.Model.Price, sim.GameYear, k.YearOfUse())
		used := paid - s.Model.ValueUsed(paid, sim.GameYear, k.YearOfUse()) + carrierNeeds(k, s, u)
		gain := float64(isNew-used) / 100
		x := by[s.Model.ID]
		if x == nil {
			x = &sums{}
			by[s.Model.ID] = x
		}
		x.ads, x.price, x.share, x.isNew, x.blind, x.needs = x.ads+1, x.price+float64(s.Price)/100, x.share+float64(s.Price)/float64(s.Model.Price), x.isNew+float64(isNew)/100, x.blind+gain, x.needs+float64(carrierNeeds(k, s, u))/100
		if gain > 0 {
			x.checks, x.buys = x.checks+gain, x.buys+1
		}
	}
	for _, id := range []string{"rail_0", "rail_1", "rail_2", "air_0", "air_1", "air_2", "river_0", "river_1", "river_2"} {
		x := by[id]
		saves := x.checks/x.ads - max(x.blind/x.ads, 0)
		less, good := 100*x.blind/x.isNew, 100*x.checks/x.buys/(x.isNew/x.ads)
		t.Logf("%-8s %5.0f ads: EUR %6.0f, %.0f%% of a new one, and needs %5.0f. A new one costs %6.0f in a year. Without a look %+5.1f%% less. A check saves %5.0f, he buys %2.0f%% of them, and these cost %4.1f%% less",
			id, x.ads, x.price/x.ads, 100*x.share/x.ads, x.needs/x.ads, x.isNew/x.ads, less, saves, 100*x.buys/x.ads, good)
		if less > 10 || less < -5 {
			t.Errorf("%s: without a look it costs %+.1f%% less than a new one, want about the same", id, less)
		}
		if check := float64(sim.CarrierCheckPrice / sim.Euro); saves < 2*check {
			t.Errorf("%s: a check saves %.0f, want at least twice its price", id, saves)
		}
		if good < 5 || good > 40 {
			t.Errorf("%s: a good one costs %.0f%% less than a new one, want a little", id, good)
		}
	}
}

// Nobody earns anything by buying and selling, also not with repairs in between.
func TestUsedCarriersBringNoMoney(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	for range 5_000 {
		seller := sim.CarrierSellers[rng.IntN(len(sim.CarrierSellers))]
		k := kindOf(seller)
		s, u := sim.NewUsedCarrier(rng, k, seller)
		m, paid, needs := k.With(s.Model.ID).Machine, u.Haggle.Lowest, carrierNeeds(k, s, u)
		usual := s.Model.ValueUsed(paid, 0, 0)
		if v := sim.ValueWith(usual, needs, false); v >= paid || v <= 0 {
			t.Fatalf("%+v for %d is worth %d at once", s, paid, v)
		}
		// Any repairs, the cheap way.
		left, spent := needs, sim.Money(0)
		for _, p := range m.Parts {
			if rng.IntN(2) == 0 {
				continue
			}
			if u.Defect != nil && u.Defect.Part == p.ID {
				left, spent = left-u.Defect.Price, spent+u.Defect.Price-(m.Price(p, false)-m.Price(p, true))
			} else {
				left, spent = left-m.ToKept(p, u.Conditions[p.ID]), spent+m.Price(p, true)
			}
		}
		if v := sim.ValueWith(usual, left, false); v >= paid+spent {
			t.Fatalf("%+v for %d is worth %d after repairs for %d", s, paid, v, spent)
		}
	}
}

func TestUsedCarriersFit(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	models, honest := map[string]int{}, map[string]bool{}
	for _, r := range sim.CarrierSellers {
		k, defects := kindOf(r), 0
		honest[r.Kind] = honest[r.Kind] || r.Defect == ""
		for range 400 {
			s, u := sim.NewUsedCarrier(rng, k, r)
			models[s.Model.ID]++
			m := k.With(s.Model.ID).Machine
			for _, p := range m.Parts {
				c, ok := u.Conditions[p.ID]
				if isDefect := u.Defect != nil && u.Defect.Part == p.ID; !ok || c < 1 || c > 99 || isDefect && (c > 10 || r.Defect != p.ID) || !isDefect && (c < sim.WornAt || p.ID == r.Defect && c < 75) {
					t.Fatalf("%s: %s is at %.0f%%", r.ID, p.ID, c)
				}
			}
			if len(u.Conditions) != len(m.Parts) || s.Price < 15_000*sim.Euro || s.Price > s.Model.Price*8/10 || s.Meters < 10_000_000 || s.Body%10 != 0 || s.Body < 40 || s.Body > 100 || s.Dirt < 0 || s.Dirt > 1 || s.Stays < 96*time.Hour || s.Stays > 192*time.Hour {
				t.Fatalf("%s: %+v", r.ID, s)
			}
			if u.Defect != nil {
				defects++
				p, _ := m.Part(u.Defect.Part)
				if share := float64(u.Defect.Price) / float64(s.Model.Price); share < 0.039 || share > 0.17 || u.Defect.Price <= m.Price(p, false) {
					t.Fatalf("%s: a big repair costs %.3f of a new %s", r.ID, share, s.Model.ID)
				}
			}
			look := sim.CarrierPaint(rng, k.Look, s.Paint)
			if look.Extras == nil || s.Paint != "" && look.Main != s.Paint || !slices.Contains(sim.CarrierSchemes, look.Scheme) {
				t.Fatalf("look = %+v", look)
			}
		}
		if r.Defect == "" && defects > 0 || r.Defect != "" && (defects < 220 || defects > 310) {
			t.Errorf("%d of 400 of %s have a hidden defect", defects, r.ID)
		}
	}
	if len(models) != 9 || len(honest) != 3 || !honest["train"] || !honest["plane"] || !honest["boat"] {
		t.Errorf("models %v, honest %v", models, honest)
	}
}
