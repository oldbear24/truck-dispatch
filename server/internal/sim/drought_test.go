package sim

import (
	"math"
	"math/rand/v2"
	"testing"
)

func TestPlanDrought(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for today := 1; today <= DaysInSeason; today++ {
		const summers = 4_000
		droughts := 0
		firsts, lengths := map[int]int{}, map[int]int{}
		for range summers {
			first, days, ok := PlanDrought(rng, today)
			if !ok {
				continue
			}
			droughts++
			firsts[first]++
			lengths[days]++
			// The warning comes on a later day than the decision, also on the first
			// one, and it is over before the summer is.
			if first-DroughtWarning <= today || first+days-1 > DaysInSeason || days < shortestDry || days > longestDry {
				t.Fatalf("on day %d: a drought of %d days from day %d on", today, days, first)
			}
		}
		share := float64(droughts) / summers
		if possible := today <= DaysInSeason-shortestDry+1-DroughtWarning-1; possible && math.Abs(share-droughtChance) > 0.03 || !possible && droughts > 0 {
			t.Errorf("on day %d: %.2f of all summers have a drought", today, share)
		}
		if today == 1 && (len(firsts) != DaysInSeason-shortestDry+1-firstDryDay+1 || len(lengths) != longestDry-shortestDry+1) {
			t.Errorf("droughts begin on %v and last %v, want everything that is possible", firsts, lengths)
		}
	}
	for range 100 {
		if days := DroughtDays(rng); days < shortestDry || days > longestDry {
			t.Fatalf("%d days", days)
		}
	}
}

func TestFitDrought(t *testing.T) {
	for _, tc := range [][3]int{{3, 12, 12}, {17, 12, 12}, {18, 12, 11}, {21, 12, 8}, {21, 8, 8}, {22, 8, 0}, {22, 12, 0}, {28, 8, 0}} {
		if got := FitDrought(tc[0], tc[1]); got != tc[2] {
			t.Errorf("%d days from day %d on: %d are left, want %d", tc[1], tc[0], got, tc[2])
		}
	}
}

func TestDroughtGoalFitsTheCompanies(t *testing.T) {
	for companies, want := range map[int]int{0: 60, 1: 60, 2: 120, 20: 1_200, 200: 12_000, 100_000: 12_000} {
		if got := DroughtGoal(companies); got != want {
			t.Errorf("%d companies: %d tonnes, want %d", companies, got, want)
		}
	}
}

func TestAidPaysLikeAnOrdinaryCity(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	cities := []City{{"a", Ordinary}, {"b", Ordinary}}
	roads := roadsTo(cities)
	usable := AidRoads(roads)
	var some []Road
	for _, i := range usable {
		some = append(some, roads[i])
	}
	const n = 20_000
	sum := 0.0
	seen := map[string]int{}
	for range n {
		c, ok := PickLoad(rng, AidGoods, cities, some)
		if !ok || some[c.Road].From.Kind != Port {
			t.Fatalf("%+v does not start at a port", c)
		}
		seen[c.Cargo.ID]++
		sum += PayFactor(AidSender, c.To.Character) * c.Cargo.Pay / n
	}
	if math.Abs(sum-1) > 0.01 || len(seen) != 4 {
		t.Errorf("aid loads pay %.3f of the usual rate, want 1, and carry %v", sum, seen)
	}
	if got := AidRoads([]Road{{Place{"mill", Industrial}, Place{"quay", Port}, "a"}, {Place{"quay", Port}, Place{"market", Market}, "a"}}); len(got) != 0 {
		t.Errorf("aid loads could take the roads %v", got)
	}
}
