package sim

import (
	"math"
	"time"
)

// Now and then, somebody has seen something under a blanket in a barn. It is an old truck that
// no dealer has. It costs little, does not drive, and an own workshop makes it like new, step
// by step.

// BarnStep is one of them. It is stored in the database, so none may ever disappear.
type BarnStep string

// BarnWork is what one step costs. They can be done in any order, one after the other.
type BarnWork struct {
	Step  BarnStep
	Price Money
	Takes time.Duration // game time
}

// BarnSteps are all of them, in the usual order.
var BarnSteps = []BarnWork{
	{"body", 2_400 * Euro, 30 * time.Hour},
	{"paint", 900 * Euro, 12 * time.Hour},
	{"engine", 3_100 * Euro, 36 * time.Hour},
	{"cab", 1_300 * Euro, 16 * time.Hour},
	{"wheels", 1_100 * Euro, 8 * time.Hour},
}

const (
	// BarnPrice is what a farmer wants, whatever is under the blanket.
	BarnPrice = 1_500 * Euro
	// BarnWaits is how long he waits, in game time: three real days.
	BarnWaits = 12 * 24 * time.Hour
	// BarnRests is how long nobody hears of another one, in game time: two real weeks.
	BarnRests = 56 * 24 * time.Hour
	// BarnTrips is how many a company has finished before anybody tells it something.
	BarnTrips = 10
	// barnChance is that of an active company in each game day after that.
	barnChance = 1.0 / 16
)

// BarnHeard decides whether a company hears of something today, with a number from 0 to 1.
func BarnHeard(luck float64) bool { return luck < barnChance }

// BarnWay is how long a slow low-loader takes to bring it, in whole hours of the game.
func BarnWay(meters float64) time.Duration {
	const perHour = 45_000
	return time.Duration(math.Ceil(2+1.3*meters/perHour)) * time.Hour
}

// BarnModels are the old trucks that are found in barns.
var BarnModels = []string{"murmel", "pelikan"}
