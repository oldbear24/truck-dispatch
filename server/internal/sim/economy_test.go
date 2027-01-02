package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

func TestCostOf(t *testing.T) {
	// The reference trip from the plan: 650 km.
	work := Leg{Load: h, Drive: 650 * h / 70, Unload: h}
	segments, _ := PlanTrip(EURules, DriverHours{ExtensionsLeft: 2}, work)
	got := CostOf(StandardRates, 650_000, segments)
	if got.Fuel != 29_250 || got.Tolls != 13_000 || got.Upkeep != 3_250 {
		t.Errorf("costs = %+v", got)
	}
	if got.Wages < 17_500 || got.Wages > 18_500 {
		t.Errorf("wages = %d cents, want about 180 euros", got.Wages)
	}
	if got.Total() != got.Fuel+got.Tolls+got.Wages+got.Upkeep {
		t.Error("the total must contain every cost")
	}

	rested, _ := PlanTrip(EURules, DriverHours{}, work) // the same trip with a daily rest
	if c := CostOf(StandardRates, 650_000, rested); c.Wages >= got.Wages {
		t.Errorf("wages with a rest = %d, want less than %d: rest is unpaid and replaces a break", c.Wages, got.Wages)
	}
}

func TestPayment(t *testing.T) {
	for _, tc := range []struct {
		late time.Duration
		want Money
	}{
		{-h, 100_000}, {0, 100_000}, {1, 95_000}, {h, 95_000}, {h + 1, 90_000}, {10 * h, 50_000}, {1000 * h, 50_000},
	} {
		if got := Payment(100_000, tc.late); got != tc.want {
			t.Errorf("late by %v: %d, want %d", tc.late, got, tc.want)
		}
	}
}

func TestOffersAreFairAndProfitable(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	var income, costs Money
	losses := 0
	const n = 20_000
	normal := slices.DeleteFunc(slices.Clone(Truck.Cargoes), func(c Cargo) bool { return c.Trailer != Curtain }) // the others are in trailer_test.go
	for range n {
		meters := int64(80_000 + rng.IntN(1_000_000))
		work := Leg{Load: h, Drive: time.Duration(float64(meters) / 70_000 * float64(h)), Unload: h}
		o := NewOffer(rng, EURules, normal[rng.IntN(len(normal))], 1, meters, work)
		fromAfar, _ := PlanTrip(EURules, DriverHours{}, Leg{Drive: ShortDrive}, work) // stands at the other end of the city
		segments, _ := PlanTrip(EURules, DriverHours{}, work)
		for _, s := range [][]Segment{fromAfar, segments} {
			if last := s[len(s)-1].End; o.OpenFor+last > o.DueIn {
				t.Fatalf("%+v cannot be delivered in time when taken last", o)
			}
		}
		if o.Tonnes < 1 || o.Tonnes > 25 || o.Reward <= 0 || o.Reward%payStep != 0 {
			t.Fatalf("strange offer %+v", o)
		}
		cost := CostOf(StandardRates, meters, segments).Total()
		if o.Reward < cost {
			losses++
		}
		income, costs = income+o.Reward, costs+cost
	}
	// Loaded trips must leave room for empty ones and, later, for leasing.
	if margin := 1 - float64(costs)/float64(income); margin < 0.30 || margin > 0.50 {
		t.Errorf("average margin %.0f%%, want 30 to 50%%", margin*100)
	}
	if losses > n/100 {
		t.Errorf("%d of %d offers lose money when loaded", losses, n)
	}
}

func TestOfferWithoutTolls(t *testing.T) {
	for _, tc := range []struct {
		reward, want Money
		pay          float64
	}{{1_000 * Euro, 900 * Euro, 1}, {502 * Euro, 400 * Euro, 1}, {50 * Euro, 5 * Euro, 1}, {2_000 * Euro, 1_800 * Euro, 2}, {500 * Euro, 450 * Euro, 0.5}} {
		if got := (Offer{Reward: tc.reward}).WithoutTolls(500_000, tc.pay).Reward; got != tc.want {
			t.Errorf("%+v: %d", tc, got)
		}
	}
}
