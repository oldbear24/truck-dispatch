package sim

import "math/rand/v2"

// When the map of a world gets a new part, its border is still closed. The cities near it send
// for building material, and it opens when all companies together have brought enough. If they do
// not, it opens by itself some days later. All times are game days.
const (
	// BorderWarning is how long the news tells about it before the first loads are there.
	BorderWarning = 2

	// BorderDays is how long the cities wait for help: seven real days at the usual speed.
	BorderDays = 28

	// BorderLoads are how many of these loads wait in a market at most, on top of the usual ones.
	BorderLoads = 2

	borderGoalPerTruck = 150    // tonnes, six to seven loads
	leastBorderGoal    = 150    // for a world in which nobody has driven for a while
	mostBorderGoal     = 12_000 // so that it stays possible when very many play
)

// BorderGoods are what a border needs: walls, barriers, and wood for signs and huts. All of it goes
// on a normal trailer, so everybody can help.
var BorderGoods = []Good{{CargoByID("building_material"), 4}, {CargoByID("steel"), 2}, {CargoByID("timber"), 2}}

// BorderPay is how the customer of such a load pays: in the middle between an ordinary city and
// the one where the load waits. With the pay of an ordinary one everywhere, nobody would have to
// think about poor cities any more, and a truck earned 19% more. With the pay of the own one,
// somebody who only helps lost 30%. The city that gets it counts as an ordinary one.
func BorderPay(from Character) Character { return Character{Pay: (from.Pay + 1) / 2} }

// RestockBorder says how many new loads for a border come to a market in an hour.
func RestockBorder(rng *rand.Rand, open int) (n int) {
	for range BorderLoads - open {
		if open+n == 0 || rng.Float64() < restockChance {
			n++
		}
	}
	return n
}

// BorderGoal returns how many tonnes all companies should bring together. It follows from the
// trucks and not from the companies: one with ten trucks can do as much as ten small ones.
func BorderGoal(activeTrucks int) int {
	return max(leastBorderGoal, min(borderGoalPerTruck*activeTrucks, mostBorderGoal))
}
