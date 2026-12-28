package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

func TestTrailers(t *testing.T) {
	if Trailers[0].Kind != Curtain || Trailers[0].ExtraFuel != 0 {
		t.Errorf("the first trailer is the normal one, not %+v", Trailers[0])
	}
	needed := map[TrailerKind]int{}
	for _, c := range Truck.Cargoes {
		needed[c.Trailer]++
	}
	for _, x := range Trailers {
		if needed[x.Kind] < 2 {
			t.Errorf("a %s has only %d kinds of cargo", x.Kind, needed[x.Kind])
		}
		delete(needed, x.Kind)
		new, year := x.Value(x.Price, 0), x.Value(x.Price, GameYear)
		if new >= x.Price || year >= new || year < x.Price/2 || new%valueStep != 0 {
			t.Errorf("a %s for %d is worth %d at once and %d after a year", x.Kind, x.Price, new, year)
		}
		// Two missed payments never cost more than the deposit.
		if x.Terms.Deposit < MissedPayments*x.Terms.Payment || x.Terms.Deposit >= x.Price {
			t.Errorf("the terms of a %s are %+v", x.Kind, x.Terms)
		}
		t.Logf("%-9s %d EUR, worth %d EUR at once and %d EUR after a game year", x.Kind, x.Price/Euro, new/Euro, year/Euro)
	}
	if len(needed) > 0 {
		t.Errorf("nobody can buy a trailer for %v", needed)
	}
	for _, list := range [][]Cargo{SmallCargoes} {
		for _, c := range list {
			if c.Trailer != "" {
				t.Errorf("a van pulls a %s for %s", c.Trailer, c.ID)
			}
		}
	}
	// Everybody can help, and everybody can make the first trip.
	for _, c := range append(slices.Clone(AidGoods), Good{Cargo: Boxes}) {
		if c.Trailer != Curtain {
			t.Errorf("%s needs a %s", c.ID, c.Trailer)
		}
	}
	for _, c := range Cargoes {
		if c.Trailer != Curtain {
			t.Errorf("a city can have a secret need for %s, which takes a %s", c.ID, c.Trailer)
		}
	}
}

// Only the fuel for the cooling is different, and only for a reefer.
func TestCrewPaysForTheCooling(t *testing.T) {
	segments, _ := PlanTrip(EURules, DriverHours{}, Leg{Load: h, Drive: 5 * h, Unload: h})
	costs := func(x Trailer) TripCosts {
		return Crew{Model: ModelByID("bozena"), Driver: Usual, Trailer: x}.CostOf(StandardRates, 350_000, segments)
	}
	usual := CostOf(StandardRates, 350_000, segments)
	for _, x := range append(slices.Clone(Trailers), Trailer{}) {
		want := usual
		if x.Kind == Reefer {
			want.Fuel = cents(float64(usual.Fuel) * 1.05)
		}
		if got := costs(x); math.Abs(float64(got.Fuel-want.Fuel)) > 1 || got.Tolls != want.Tolls || got.Wages != want.Wages || got.Upkeep != want.Upkeep {
			t.Errorf("with a %q: %+v, want %+v", x.Kind, got, want)
		}
	}
}

func TestSpecialLoadsComeOneByOne(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for loads, want := range map[int]int{fewLoads: 1, 5: 2, manyLoads: 3} {
		if got := (Character{Loads: loads}).SpecialLoads(); got != want {
			t.Errorf("a city with %d loads has %d special ones, want %d", loads, got, want)
		}
	}
	c := Character{Loads: 8}
	const hours = 20_000
	sum := 0
	for range hours {
		sum += RestockSpecial(rng, c, 0)
		if n := RestockSpecial(rng, c, 5); n != 0 {
			t.Fatalf("a city with more than usual gets %d new ones", n)
		}
	}
	if got, want := float64(sum)/hours, 3*restockChance; math.Abs(got-want) > 0.02 {
		t.Errorf("%.2f new special loads an hour, want about %.2f", got, want)
	}
}

func TestShipsAreOnlyInPorts(t *testing.T) {
	for _, from := range PlaceKinds {
		for _, to := range PlaceKinds {
			a, b := Place{"a", from}, Place{"b", to}
			if got, want := CargoByID("fish").Carries(a, b), from == Port && (to == Market || to == Warehouse); got != want {
				t.Errorf("fish from %s to %s: %v", from, to, got)
			}
			if got, want := CargoByID("sea_goods").Carries(a, b), (from == Port || to == Port) && (from == Port || from == Rail) && (to == Port || to == Rail); got != want {
				t.Errorf("sea goods from %s to %s: %v", from, to, got)
			}
		}
	}
}

func TestSplit(t *testing.T) {
	normal, special := Split([]string{"food", "coal", "salt", "timber", "cooled_food"})
	if !slices.Equal(normal, []string{"food", "timber"}) || !slices.Equal(special, []string{"coal", "salt", "cooled_food"}) {
		t.Errorf("%v and %v", normal, special)
	}
}

// Changing the trailer is work at the start, before the drive to the load.
func TestSwapIsAStageOfItsOwn(t *testing.T) {
	kinds := func(hours DriverHours, legs ...Leg) (list []SegmentKind) {
		segments, _ := PlanTrip(EURules, hours, legs...)
		for _, s := range segments {
			list = append(list, s.Kind)
			if s.Kind == Swap && (s.End-s.Start != SwapTime || s.DriveTo != 0 || s.Leg != 0) {
				t.Errorf("the change is %+v", s)
			}
		}
		return list
	}
	main := Leg{Load: h, Drive: 2 * h, Unload: h}
	if got := kinds(DriverHours{}, Leg{Swap: SwapTime, Drive: h}, main); !slices.Equal(got, []SegmentKind{Swap, Drive, Load, Drive, Unload}) {
		t.Errorf("with a drive to the load: %v", got)
	}
	main.Swap = SwapTime
	if got := kinds(DriverHours{}, main); !slices.Equal(got, []SegmentKind{Swap, Load, Drive, Unload}) {
		t.Errorf("at the place of the load: %v", got)
	}
	if got := kinds(DriverHours{OnShift: 12*h + 45*time.Minute}, main); !slices.Equal(got, []SegmentKind{Rest, Swap, Load, Drive, Unload}) {
		t.Errorf("at the end of a day: %v", got)
	}
}
