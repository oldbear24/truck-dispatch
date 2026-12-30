package sim_test

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const usedPerYear = 60_000_000 // metres, like the simulation of whole companies

// usedCosts is what a vehicle has cost after some game years until it is sold, in EUR: what
// it has lost, and what it has needed because it was not new. Fuel and all the rest are the
// same for both.
func usedCosts(s sim.Seen, u sim.Unseen, paid sim.Money, years float64) float64 {
	left := s.Model.ValueUsed(paid, time.Duration(years*float64(sim.GameYear)), int64(usedPerYear*years))
	return float64(paid-left+needs(s, u)) / float64(sim.Euro)
}

// needs is what a normal workshop takes to make it like one that somebody has looked after.
func needs(s sim.Seen, u sim.Unseen) (sum sim.Money) {
	for _, p := range s.Model.Parts() {
		if u.Defect != nil && p.ID == u.Defect.Part {
			sum += u.Defect.Price
		} else {
			sum += p.ToKept(s.Model, sim.StandardRates, u.Conditions[p.ID])
		}
	}
	return sum
}

func newCosts(m sim.Model, years float64) float64 {
	return float64(m.Price-m.Value(m.Price, time.Duration(years*float64(sim.GameYear)), int64(usedPerYear*years))) / float64(sim.Euro)
}

// After a game year, which is four real weeks, whoever buys without a look has paid as much
// as for a new one, on average. Whoever sends a mechanic and leaves the bad ones has paid a
// little less, and the check has been worth its money.
func TestUsedVehiclesAreAGamble(t *testing.T) {
	type sums struct{ ads, price, isNew, blind, knows, checks, buys, saves float64 }
	const paidShare = 95 // percent of the price in the ad, after a talk
	for _, years := range []float64{1, 2} {
		by, sellers := map[string]*sums{}, map[string]*sums{}
		rng := rand.New(rand.NewPCG(1, 2))
		for range 40_000 {
			s, u := sim.NewUsed(rng, sim.SellerRules[rng.IntN(len(sim.SellerRules))])
			gain := newCosts(s.Model, years) - usedCosts(s, u, s.Price*paidShare/100, years)
			for list, id := range map[*map[string]*sums]string{&by: s.Model.ID, &sellers: s.Seller + s.Model.ID} {
				x := (*list)[id]
				if x == nil {
					x = &sums{}
					(*list)[id] = x
				}
				x.ads, x.price, x.isNew, x.blind = x.ads+1, x.price+float64(s.Price/100), x.isNew+newCosts(s.Model, years), x.blind+gain
				if gain > 0 {
					x.checks, x.buys = x.checks+gain, x.buys+1
				}
			}
		}
		all := &sums{}
		for id, x := range by {
			for _, r := range sim.SellerRules { // somebody who has learned what each of them leaves out
				if y := sellers[r.ID+id]; y != nil {
					x.knows += max(y.blind, 0)
				}
			}
			x.saves = x.checks/x.ads - max(x.blind/x.ads, 0)
			t.Logf("%.0f years, %-8s: an ad says %5.0f EUR, and a new one costs %5.0f in that time. One without a look costs %+5.0f less. A check saves %5.0f for each ad, he buys %2.0f%% of them, and these cost %5.0f less, %4.1f%%. Who only knows all sellers saves %5.0f",
				years, id, x.price/x.ads, x.isNew/x.ads, x.blind/x.ads, x.saves, 100*x.buys/x.ads, x.checks/x.buys, 100*x.checks/x.buys/(x.isNew/x.ads), x.knows/x.ads-max(x.blind/x.ads, 0))
			if less := 100 * x.blind / x.isNew; years == 1 && (less > 10 || less < -5) {
				t.Errorf("%s: without a look it costs %+.1f%% less than a new one, want about the same", id, less)
			}
			all.ads, all.isNew, all.blind, all.checks, all.buys = all.ads+x.ads, all.isNew+x.isNew, all.blind+x.blind, all.checks+x.checks, all.buys+x.buys
		}
		if saves, check := all.checks/all.ads-max(all.blind/all.ads, 0), float64(sim.CheckPrice/sim.Euro); years == 1 {
			t.Logf("a check saves %.0f EUR on average, %.1f times its price", saves, saves/check)
			if saves < 3*check || saves > 10*check {
				t.Errorf("want 3 to 10 times")
			}
			if less := 100 * all.checks / all.buys / (all.isNew / all.ads); less < 5 || less > 30 {
				t.Errorf("a good one costs %.0f%% less than a new one, want a little", less)
			}
		}
	}
}

func TestUsedVehiclesBringNoMoney(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	level := sim.Workshop.Level(3)
	for range 5_000 {
		s, u := sim.NewUsed(rng, sim.SellerRules[rng.IntN(len(sim.SellerRules))])
		paid := u.Haggle.Lowest
		asItIs := sim.ValueWith(s.Model.ValueUsed(paid, 0, 0), needs(s, u), false)
		repaired, repairs := sim.ValueWith(s.Model.ValueUsed(paid, 0, 0), 0, true), sim.Money(0)
		for _, p := range s.Model.Parts() { // only those that the dealer looks at
			if u.Defect != nil && p.ID == u.Defect.Part {
				price, _ := level.Own(u.Defect.Price, 0)
				repairs += price
			}
		}
		if asItIs >= paid || repaired >= paid+repairs || asItIs <= 0 {
			t.Fatalf("%+v for %d is worth %d, and %d after repairs for %d", s, paid, asItIs, repaired, repairs)
		}
	}
}

// Every vehicle fits to the words of its seller.
func TestUsedVehiclesFit(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	models := map[string]int{}
	for _, r := range sim.SellerRules {
		defects := 0
		for range 400 {
			s, u := sim.NewUsed(rng, r)
			models[s.Model.ID]++
			for _, p := range s.Model.Parts() {
				c, ok := u.Conditions[p.ID]
				if isDefect := u.Defect != nil && u.Defect.Part == p.ID; !ok || c < 1 || c > 99 || isDefect && (c > 10 || r.Defect != p.ID) || !isDefect && (c < sim.WornAt && (r.ID != "ivo" || u.Defect == nil) || p.ID == r.Defect && c < 75) {
					t.Fatalf("%s: %s is at %.0f%%", r.ID, p.ID, c)
				}
			}
			if len(u.Conditions) != len(s.Model.Parts()) || s.Price < 1_500*sim.Euro || s.Price > s.Model.Price*9/10 || s.Meters < 20_000_000 || s.Meters > 1_400_000_000 || s.Body%10 != 0 || s.Body > 100 || s.Dirt < 0 || s.Dirt > 1 ||
				s.Stays < 96*time.Hour || s.Stays > 192*time.Hour {
				t.Fatalf("%s: %+v", r.ID, s)
			}
			if c := u.Conditions["body"]; u.Defect != nil && r.ID == "silvia" && (s.Body < 80 || c >= sim.WornAt) || (u.Defect == nil || r.ID != "silvia") && (float64(s.Body) < c || float64(s.Body) >= c+10) {
				t.Fatalf("%s: one sees %d%% of a body at %.0f%%", r.ID, s.Body, c)
			}
			if r.ID == "fire-brigade" && (s.Model.Type.ID != sim.Truck.ID || s.Years != 30 || s.Meters > 110_000_000 || s.Dirt > 0.05) {
				t.Fatalf("not from the fire brigade: %+v", s)
			}
			if u.Defect != nil {
				defects++
				if share := float64(u.Defect.Price) / float64(s.Model.Price); share < 0.02 || share > 0.125 {
					t.Fatalf("a big repair costs %.3f of a new one", share)
				}
			}
		}
		if r.Defect == "" && defects > 0 || r.Defect != "" && (defects < 220 || defects > 310) {
			t.Errorf("%d of 400 vehicles of %s have a hidden defect", defects, r.ID)
		}
	}
	for _, id := range []string{"regional", "longhaul", "heavy", "van"} {
		if models[id] < 300 {
			t.Errorf("only %d of %s", models[id], id)
		}
	}
}

// The seller has decided everything before, so an answer says only what everybody can hear in
// it: whether the offer was enough, or rude.
func TestHaggling(t *testing.T) {
	rng := rand.New(rand.NewPCG(7, 8))
	for range 3_000 {
		s, u := sim.NewUsed(rng, sim.SellerRules[rng.IntN(len(sim.SellerRules))])
		h := u.Haggle
		if h.Lowest > s.Price || h.Lowest < s.Price*84/100 || h.Rude >= h.Lowest || h.Names[0] > s.Price || h.Names[1] > h.Names[0] || h.Names[1] < h.Lowest {
			t.Fatalf("%d: %+v", s.Price, h)
		}
		for before, now := range []sim.Money{s.Price, h.Names[0], h.Names[1]} {
			var answers []sim.Money
			for offer := h.Rude; offer < h.Lowest; offer += (h.Lowest-h.Rude)/7 + 1 {
				a, price := h.Answer(s.Price, now, offer, before)
				if a != sim.Counters && a != sim.Stays || (a == sim.Stays) != (price == now) || price < h.Lowest || price > now || before == 2 && a != sim.Stays {
					t.Fatalf("offer %d of %+v: %s, %d", offer, h, a, price)
				}
				answers = append(answers, price)
			}
			if slices.Max(answers) != slices.Min(answers) {
				t.Fatalf("the answer depends on the offer: %v", answers)
			}
			if a, price := h.Answer(s.Price, now, h.Rude-1, before); a != sim.Ends || price != s.Price {
				t.Fatalf("a rude offer: %s, %d", a, price)
			}
			if h.Lowest < now {
				if a, price := h.Answer(s.Price, now, h.Lowest, before); a != sim.Takes || price != h.Lowest {
					t.Fatalf("the lowest price: %s, %d", a, price)
				}
			}
		}
	}
}
