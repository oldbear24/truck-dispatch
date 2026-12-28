package sim

import (
	"math/rand/v2"
	"time"
)

// Breakdown is something that stops a single vehicle until a service truck has
// been there.
type Breakdown struct {
	ID    string        // stored in the database, so it may never disappear
	Takes time.Duration // to repair it, when the service truck is there
}

var Breakdowns = []Breakdown{
	{"flat_tyre", 30 * time.Minute},
	{"battery", 20 * time.Minute},
	{"hose", 45 * time.Minute}, // of the brakes
	{"belt", time.Hour},
	{"lights", 20 * time.Minute},
}

// ServiceTruck is what a player can call.
type ServiceTruck struct {
	ID    string
	Comes time.Duration // game time until it is there
	Price Money
}

var (
	QuickService = ServiceTruck{"quick", 30 * time.Minute, 280 * Euro}
	CheapService = ServiceTruck{"cheap", 2 * time.Hour, 120 * Euro}
)

const (
	// DecideWithin is how long a driver waits for an answer, in real time. After
	// that, the cheap service comes by itself, so nobody has to stay awake.
	DecideWithin = 30 * time.Minute

	// driveBetweenBreakdowns makes that about 1 of 15 trips of a truck.
	driveBetweenBreakdowns = 75 * time.Hour
)

// PickBreakdown decides when a vehicle breaks down on a trip with so much
// driving, if it does at all. Nobody may learn that before it happens.
func PickBreakdown(rng *rand.Rand, drive time.Duration) (b Breakdown, at time.Duration, ok bool) {
	at = time.Duration(rng.Float64() * float64(driveBetweenBreakdowns))
	if at <= 0 || at >= drive {
		return b, 0, false
	}
	return Breakdowns[rng.IntN(len(Breakdowns))], at.Truncate(time.Second), true
}

// Trouble is something on the road that everybody has to pass who comes by.
type Trouble struct {
	ID      string // stored in the database, so it may never disappear
	Hours   [2]int // how long it stays, in game hours, at least and at most
	Minutes [2]int // how long each vehicle waits, in game minutes
	Often   int    // weight
}

var Troubles = []Trouble{
	{"jam", [2]int{1, 4}, [2]int{15, 45}, 5},
	{"burning_car", [2]int{2, 4}, [2]int{25, 60}, 2},
	{"lost_load", [2]int{1, 3}, [2]int{15, 40}, 2},
	{"fallen_tree", [2]int{1, 4}, [2]int{20, 45}, 2},
	{"animals", [2]int{1, 2}, [2]int{10, 25}, 1},
	{"burst_pipe", [2]int{3, 6}, [2]int{10, 30}, 1},
	{"bridge_joint", [2]int{4, 6}, [2]int{15, 35}, 1},
	{"night_works", [2]int{4, 6}, [2]int{10, 30}, 2},
	{"demonstration", [2]int{2, 4}, [2]int{20, 50}, 1},
	{"film_team", [2]int{2, 5}, [2]int{10, 25}, 1},
	{"slow_transport", [2]int{2, 5}, [2]int{10, 30}, 2},
}

// TroublesAtOnce is how many there are in the world on average.
const TroublesAtOnce = 3
