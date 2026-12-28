package sim

import (
	"math/rand/v2"
	"slices"
)

// A drought is the first of the disasters: ships cannot sail, so the river ports
// send everything by truck. All times are game days and game time.

const (
	droughtChance  = 0.75 // in a summer
	shortestDry    = 8    // days
	longestDry     = 12
	firstDryDay    = 3 // of the summer, so that the warning does not come with its first day
	DroughtWarning = 1 // days between the warning and the first dry day

	// How long the river needs afterwards. It is faster when the companies have
	// reached the goal.
	Recovery     = 4 * gameDay
	FastRecovery = 2 * gameDay

	goalPerCompany = 60 // tonnes, about three loads
	leastGoal      = 60
	mostGoal       = 12_000 // so that it stays possible when very many play
)

// PlanDrought decides in secret whether there is a drought in the rest of a
// summer. Today is a day of that summer. It returns the first dry day of the
// summer and how many there are, or false if there is no drought.
func PlanDrought(rng *rand.Rand, today int) (first, days int, ok bool) {
	earliest := max(firstDryDay, today+1+DroughtWarning)
	most := min(longestDry, DaysInSeason-earliest+1)
	if rng.Float64() >= droughtChance || most < shortestDry {
		return 0, 0, false
	}
	days = shortestDry + rng.IntN(most-shortestDry+1)
	return earliest + rng.IntN(DaysInSeason-days+1-earliest+1), days, true
}

// DroughtDays returns how long a drought lasts that does not have to fit into a
// summer.
func DroughtDays(rng *rand.Rand) int {
	return shortestDry + rng.IntN(longestDry-shortestDry+1)
}

// FitDrought says how many of the planned dry days are left if a drought begins
// later than planned, on a day of the summer. There are none if it is too late.
func FitDrought(first, days int) int {
	if days = min(days, DaysInSeason-first+1); days < shortestDry {
		return 0
	}
	return days
}

// DroughtGoal returns how many tonnes all companies should bring together.
func DroughtGoal(activeCompanies int) int {
	return max(leastGoal, min(goalPerCompany*activeCompanies, mostGoal))
}

// AidGoods are what usually goes by ship. In an emergency, everything goes on a
// normal trailer, so that everybody can help.
var AidGoods = []Good{{inBags("grain", 0.95), 3}, {inBags("containers", 1.10), 3}, {CargoByID("timber"), 2}, {CargoByID("paper"), 2}}

func inBags(cargo string, pay float64) Cargo {
	c := CargoByID(cargo)
	c.Trailer, c.Pay = Curtain, pay
	return c
}

// AidSender is who pays for loads that help in an event. They pay as much as
// loads from an ordinary city, whatever the real city is like: whoever helps a
// poor one loses nothing, and nobody gets rich because others suffer.
var AidSender = Character{Pay: 1 / averagePay(AidGoods)}

func averagePay(goods []Good) float64 {
	sum, often := 0.0, 0
	for _, g := range goods {
		sum, often = sum+g.Pay*float64(g.Often), often+g.Often
	}
	return sum / float64(often)
}

// AidRoads returns which of the roads from a river port aid loads can take, by
// index. All of them start at the ships.
func AidRoads(roads []Road) (list []int) {
	for i, r := range roads {
		if r.From.Kind == Port && slices.ContainsFunc(AidGoods, func(g Good) bool { return g.Carries(r.From, r.To) }) {
			list = append(list, i)
		}
	}
	return list
}
