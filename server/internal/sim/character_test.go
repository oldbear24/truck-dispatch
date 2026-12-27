package sim

import (
	"math"
	"math/rand/v2"
	"testing"
	"time"
)

func TestRestock(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	c := Character{Loads: 8}
	if n := Restock(rng, c, 0); n != 8 {
		t.Errorf("an empty market gets %d offers, want all 8 at once", n)
	}
	for _, open := range []int{8, 12} { // more than usual after an update or a cancelled booking
		if n := Restock(rng, c, open); n != 0 {
			t.Errorf("a market with %d offers gets %d more", open, n)
		}
	}
	const hours = 20_000
	sum := 0
	for range hours {
		n := Restock(rng, c, 3)
		if n < 0 || n > 5 {
			t.Fatalf("%d new offers for 5 free places", n)
		}
		sum += n
	}
	if got, want := float64(sum)/hours, 5*restockChance; math.Abs(got-want) > 0.05 {
		t.Errorf("%.2f new offers an hour, want about %.2f", got, want)
	}
}

func TestLoadsGoWhereTheyAreNeeded(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	from := Character{Sends: []string{"steel", "paper"}, Loads: 5, Pay: 1}
	places := []Place{{"a", Ordinary}, {"mill", Character{Needs: []string{"food", "steel"}, Loads: 5, Pay: 1}}, {"b", Ordinary}}
	const n = 30_000
	count := map[string]float64{}
	for range n {
		cargo, to := PickLoad(rng, from, places)
		count[cargo.ID]++
		count[cargo.ID+" to "+to.ID]++
	}
	for what, want := range map[string]float64{
		"steel": 2. / 3, "paper": 1. / 3, // the first one is the most common
		"steel to mill": 2. / 3 * needWeight / (needWeight + 2), "steel to a": 2. / 3 / (needWeight + 2),
		"paper to mill": 1. / 9, "paper to b": 1. / 9, // nobody needs paper more than others
	} {
		if got := count[what] / n; math.Abs(got-want) > 0.01 {
			t.Errorf("%s: %.3f of all loads, want %.3f", what, got, want)
		}
	}
	if cargo, to := PickLoad(rng, from, places[:1]); to.ID != "a" || cargo.MaxTonnes == 0 {
		t.Errorf("%+v to %+v, want a real cargo to the only place", cargo, to)
	}
}

func TestLoadsToPoorCitiesPayMore(t *testing.T) {
	few, cheap, good := Ordinary, Ordinary, Ordinary
	few.Loads, cheap.Pay = 1, 0.7
	good.Loads, good.Pay = 10, 1.2
	if f := PayFactor(Ordinary, Ordinary); f != 1 {
		t.Errorf("between ordinary cities: %.3f, want the usual rate", f)
	}
	for name, hard := range map[string]Character{"few loads": few, "poor loads": cheap} {
		if f := PayFactor(Ordinary, hard); f < 1.03 {
			t.Errorf("to a city with %s: %.3f, want clearly more than usual", name, f)
		}
		// But together with the next load, it is still worse than an ordinary trip.
		if sum := PayFactor(Ordinary, hard) + hard.onward()/Ordinary.onward(); sum >= 2 {
			t.Errorf("a city with %s makes up for everything: %.3f", name, sum)
		}
	}
	if f := PayFactor(Ordinary, good); f >= 1 {
		t.Errorf("to a good city: %.3f, want less than usual", f)
	}
	if f := PayFactor(good, Ordinary); math.Abs(f-1.2) > 1e-9 {
		t.Errorf("from a city that pays well: %.3f, want 1.2", f)
	}
}

func TestSafeOfferAlwaysPays(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 5_000 {
		meters := int64(60_000 + rng.IntN(300_000))
		work := TripWork{Load: h, Drive: time.Duration(float64(meters) / 70_000 * float64(h)), Unload: h}
		pay := 0.3 + rng.Float64()
		o := SafeOffer(rng, EURules, Cargoes[rng.IntN(len(Cargoes))], pay, meters, work)
		segments, _ := PlanTrip(EURules, DriverHours{ExtensionsLeft: 2}, work)
		if cost := CostOf(StandardRates, meters, segments).Total(); o.Reward < cost*5/4 || o.Reward%payStep != 0 {
			t.Fatalf("%+v over %d m costs %d, want a clear profit", o, meters, cost)
		}
	}
}
