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

// Breakdowns take 24 minutes on average. They were half as long again at first,
// but the driver has waited already before the repair begins.
var Breakdowns = []Breakdown{
	{"flat_tyre", 20 * time.Minute},
	{"battery", 15 * time.Minute},
	{"hose", 30 * time.Minute}, // of the brakes
	{"belt", 40 * time.Minute},
	{"lights", 15 * time.Minute},
}

// ServiceTruck is what a player can call.
type ServiceTruck struct {
	ID    string
	Comes time.Duration // game time until it is there
	Price Money
}

// The numbers follow from the simulation in road_test.go. The time that is lost
// costs more than the service: the wage of the driver, loads that arrive late, and
// the next ones, too. With 120 EUR after 2 hours and 280 EUR after half an hour,
// breakdowns took 9% of what an average player earns, and the quick service was
// hardly ever worth it. Now it is the better one in about 1 of 5 cases, when an
// hour decides whether a load is late, and an answer always helps.
var (
	QuickService = ServiceTruck{"quick", 15 * time.Minute, 90 * Euro}
	CheapService = ServiceTruck{"cheap", 75 * time.Minute, 50 * Euro}
)

const (
	// DecideWithin is how long a driver waits for an answer, in real time. After
	// that, the cheap service comes by itself, so nobody has to stay awake. These 80
	// game minutes are a large part of what a breakdown costs somebody who sleeps. With
	// 30 minutes and 51 cities, the road took 8.1% of what a player earns who thinks.
	DecideWithin = 20 * time.Minute

	// driveBetweenBreakdowns makes that about 1 of 15 trips of a truck.
	// It was 75 hours before the rest of Poland came. Trips are longer since then, and more of
	// them would break down.
	driveBetweenBreakdowns = 85 * time.Hour

	// BetweenBreakdownsBefore was that number before the rest of Poland came. An old world keeps
	// it until its border opens.
	BetweenBreakdownsBefore = 75 * time.Hour
)

// PickBreakdown decides when a vehicle breaks down on a trip with so much
// driving, if it does at all. Nobody may learn that before it happens.
func PickBreakdown(rng *rand.Rand, drive time.Duration) (b Breakdown, at time.Duration, ok bool) {
	return PickBreakdownIn(rng, drive, driveBetweenBreakdowns)
}

// BetweenBreakdowns is how much a truck drives for each of them, on average.
func BetweenBreakdowns() time.Duration { return driveBetweenBreakdowns }

// PickBreakdownIn is the same for a world with another number.
func PickBreakdownIn(rng *rand.Rand, drive, between time.Duration) (b Breakdown, at time.Duration, ok bool) {
	at = time.Duration(rng.Float64() * float64(between))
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

// TroubleBetweenStops is how much of it stands somewhere between two rest areas, and not
// right beside one.
const TroubleBetweenStops = 2.0 / 3

// TroublesAtOnce is how many there are in the world on average. They are on busy
// roads more often, but the larger the map is, the fewer trips come by: on the real
// roads, one that stands beside a rest area is in the way of 6% of all trips with 24
// cities, of 4.1% with 39 and of 2.9% with 51. Between two of them, 14% fewer trips come
// by, because some roads turn off there. So about 1 of 15 trips meets one, or a truck
// every 90 hours of driving. That is as much as with 1.6 of them and 39 cities, when all
// of them stood beside a rest area.
const TroublesAtOnce = 2.5
