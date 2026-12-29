package sim

import (
	"math/rand/v2"
	"time"
)

// Closing is a reason why nobody can stop somewhere for some time.
type Closing struct {
	ID       string // stored in the database, so it may never disappear
	Hours    [2]int // how long it lasts, in game hours, at least and at most
	OnlyFuel bool   // one can still take a break there
	Often    int    // weight
}

var Closings = []Closing{
	{"power_cut", [2]int{3, 10}, false, 4},
	{"burst_pipe", [2]int{6, 24}, false, 3},
	{"building_work", [2]int{3 * 24, 10 * 24}, false, 1},
	{"no_diesel", [2]int{4, 16}, true, 4},
	{"pump_repair", [2]int{6, 30}, true, 3},
}

const (
	// ClosedAtOnce is the share of all stops for trucks that are closed on average. On the
	// real roads between the cities, a trip of a day passes about 25 of them and stands
	// still at two.
	ClosedAtOnce = 0.015

	// WithoutPlace is how much driving may lie between two places on a road because chance
	// has closed the one between them.
	WithoutPlace = time.Hour

	// MuchEarlier is when a driver tells that a closed stop has changed the break.
	MuchEarlier = 30 * time.Minute

	// ClosureHours is the most that an admin can choose.
	ClosureHours = 10 * 24
)

// Lasts is how long it takes on average, in hours.
func (c Closing) Lasts() float64 { return float64(c.Hours[0]+c.Hours[1]) / 2 }

// Closes is how often each stop closes for a reason in an hour of the game, if so many
// of them have fuel. Those without can only close as a whole.
func (c Closing) Closes(stops, withFuel int) float64 {
	hours := 0.0 // that all of them would be closed, if each reason came as often as its weight
	for _, c := range Closings {
		n := stops
		if c.OnlyFuel {
			n = withFuel
		}
		hours += float64(c.Often*n) * c.Lasts()
	}
	return float64(c.Often) * ClosedAtOnce * float64(stops) / max(hours, 1)
}

// PauseBetweenClosures is how long it takes on average until the next one of all stops
// closes.
func PauseBetweenClosures(stops, withFuel int) time.Duration {
	often := 0.0
	for _, c := range Closings {
		n := stops
		if c.OnlyFuel {
			n = withFuel
		}
		often += float64(n) * c.Closes(stops, withFuel)
	}
	return time.Duration(float64(time.Hour) / max(often, 0.001))
}

// PickClosing decides why some stop closes, and for how long.
func PickClosing(rng *rand.Rand) (Closing, time.Duration) {
	sum := 0
	for _, c := range Closings {
		sum += c.Often
	}
	n := rng.IntN(sum)
	for _, c := range Closings {
		if n -= c.Often; n < 0 {
			return c, time.Duration(c.Hours[0]+rng.IntN(c.Hours[1]-c.Hours[0]+1)) * time.Hour
		}
	}
	panic("unreachable")
}

// WarnedFor is how long a warning on the radio counts, in game time. It is a fixed rule,
// so it tells nothing about how long the police stays.
const WarnedFor = 2 * time.Hour
