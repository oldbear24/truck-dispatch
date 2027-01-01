package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"
)

func TestTraitsAreSmallAndFair(t *testing.T) {
	seen := map[string]bool{}
	usual := Crew{Model: ModelByID("bozena"), Driver: Usual}.typical()
	var sum float64
	hidden := 0
	for _, trait := range Traits {
		if seen[trait.ID] || TraitByID(trait.ID).ID != trait.ID {
			t.Errorf("%s is there twice, or not found", trait.ID)
		}
		seen[trait.ID] = true
		if !strings.HasSuffix(trait.Text, ".") || strings.ContainsAny(trait.Text, "0123456789%") {
			t.Errorf("%s: %q must be a sentence without numbers", trait.ID, trait.Text)
		}
		for _, f := range []float64{trait.Fuel, trait.Wages, trait.Upkeep} {
			if f < 0.895 || f > 1.105 {
				t.Errorf("%s changes something by more than 10%%: %+v", trait.ID, trait.Factors)
			}
		}
		if trait.Factors == (Factors{1, 1, 1}) {
			t.Errorf("%s does nothing", trait.ID)
		}
		if !trait.isOpen {
			hidden++
			sum += 100 * float64(Crew{Model: ModelByID("bozena"), Driver: Driver{Wage: 100, Traits: []string{trait.ID}}}.typical().Total()-usual.Total()) / float64(usual.Total())
		}
	}
	if average := sum / float64(hidden); math.Abs(average) > 0.5 {
		t.Errorf("a hidden trait changes the costs by %+.2f%% on average, want a surprise and no trap", average)
	}
}

func TestInterview(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	usual := Crew{Model: ModelByID("bozena"), Driver: Usual}.typical().Total()
	wages := map[string][]float64{} // of those who hide the same
	var cost, cheapest, dearest float64
	const n = 4000
	cheapest = math.MaxFloat64
	for range n {
		list := Interview(rng)
		if len(list) != Applicants {
			t.Fatalf("%d people", len(list))
		}
		var told []string
		for _, a := range list {
			told = append(told, a.Traits...)
			if len(a.Traits) < 1 || len(a.Traits) > 2 || a.Hidden == "" || slices.Contains(a.Traits, a.Hidden) || TraitByID(a.Hidden).isOpen || !TraitByID(a.Hidden).goesWith(a.Traits) {
				t.Fatalf("applicant %+v", a)
			}
			if a.Wage < lowestWage || a.Wage > highestWage || a.Age < 21 || a.Age > 63 || slices.Contains(a.Traits, "experienced") && a.Age < 42 {
				t.Fatalf("applicant %+v", a)
			}
			wages[a.Hidden] = append(wages[a.Hidden], float64(a.Wage))
			total := float64(Crew{Model: ModelByID("bozena"), Driver: a.Driver()}.typical().Total()) / float64(usual)
			cost += total / (n * Applicants)
			cheapest, dearest = min(cheapest, total), max(dearest, total)
		}
		if slices.Sort(told); len(slices.Compact(slices.Clone(told))) != len(told) {
			t.Fatalf("two people tell the same: %v", told)
		}
	}
	t.Logf("a trip costs %.1f%% of the usual with an average driver, from %.1f%% to %.1f%%", 100*cost, 100*cheapest, 100*dearest)
	if cost < 0.98 || cost > 1.02 || cheapest < 0.88 || dearest > 1.15 {
		t.Error("an average driver must cost about as much as the player")
	}
	// The wage must not tell what somebody hides.
	for id, list := range wages {
		var sum float64
		for _, w := range list {
			sum += w
		}
		if average := sum / float64(len(list)); math.Abs(average-100) > 1.6 {
			t.Errorf("those who hide %s ask for %.1f%% on average", id, average)
		}
	}
}

func TestWagePerHour(t *testing.T) {
	for _, tc := range []struct {
		wage        int
		usual, want Money
	}{{100, 1400, 1400}, {100, 1415, 1415}, {107, 1400, 1500}, {89, 1400, 1250}, {110, 2000, 2200}} {
		if got := (Driver{Wage: tc.wage}).WagePerHour(tc.usual); got != tc.want {
			t.Errorf("%d%% of %d = %d, want %d", tc.wage, tc.usual, got, tc.want)
		}
	}
}

func TestTrainRide(t *testing.T) {
	for _, tc := range []struct {
		km   float64
		want time.Duration
	}{{0, 2 * time.Hour}, {120, 3*time.Hour + 15*time.Minute}, {5000, 8 * time.Hour}} {
		if got := TrainRide(tc.km * 1000); got != tc.want {
			t.Errorf("%.0f km take %v, want %v", tc.km, got, tc.want)
		}
	}
}

// Whatever a company did before there were models and drivers costs the same.
func TestInheritedVehiclesCostWhatTheyDid(t *testing.T) {
	segments, _ := PlanTrip(EURules, DriverHours{}, Leg{Load: time.Hour, Drive: 7*time.Hour + 13*time.Minute, Unload: time.Hour})
	for _, m := range []string{"bozena", "flea"} {
		model := ModelByID(m)
		for _, rates := range []Rates{StandardRates, {30, 183, 27, 1777, 7}} {
			if got, want := (Crew{Model: model, Driver: Usual}).CostOf(rates, 543_210, segments), CostOf(model.Type.Rates(rates), 543_210, segments); got != want {
				t.Errorf("%s: %+v, want %+v", m, got, want)
			}
		}
	}
}

func TestModels(t *testing.T) {
	seen := map[string]bool{}
	for _, m := range Models {
		if seen[m.ID] || ModelByID(m.ID).ID != m.ID {
			t.Errorf("%s is there twice, or not found", m.ID)
		}
		seen[m.ID] = true
		if m.Price == 0 && m.Terms != nil {
			t.Errorf("%s can be leased but not bought", m.ID)
		}
		if l := m.Terms; l != nil && (l.Deposit < 3*l.Payment || l.Deposit > m.Price/2 || l.Payment <= 0 || l.Days <= 0) {
			t.Errorf("%s: the deposit must cover the missed payments: %+v", m.ID, *l)
		}
		if m.Price == 0 {
			continue
		}
		// It only gets less, and there is nothing to earn with it.
		last := m.Price
		for day := range 1000 {
			v := m.Value(m.Price, time.Duration(day)*24*time.Hour, int64(day)*600_000)
			if v >= m.Price || v > last || v < 0 {
				t.Fatalf("%s is worth %d after %d days, and %d before", m.ID, v, day, last)
			}
			last = v
		}
		if m.Value(m.Price, -time.Hour, -5) > m.Price*95/100 {
			t.Errorf("%s: a clock that is wrong makes it more valuable", m.ID)
		}
		litres, upkeep := m.Consumption(StandardRates)
		t.Logf("%-9s %5d EUR, %.1f l per 100 km, %.1f cents per km. Worth %d EUR at once, %d EUR after a game year with 60,000 km, %d EUR after three",
			m.ID, m.Price/Euro, litres, upkeep, m.Value(m.Price, 0, 0)/Euro, m.Value(m.Price, GameYear, 60_000_000)/Euro, m.Value(m.Price, 3*GameYear, 180_000_000)/Euro)
	}
}
