package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// A workshop has service trucks of its own. They help the vehicles of the company, those of
// other companies near by, and strangers who stand beside the road. One of them does one
// thing at a time, and somebody has to send it, except to another company.
//
// The numbers follow from the simulation in service_test.go: calls of strangers are a
// small extra for whoever is there, and nobody lives from them.

const (
	// ServiceTruckStarts is how long it takes until one leaves the yard, in game time.
	ServiceTruckStarts = 10 * time.Minute

	// The longest drives to somebody, in game time. For other companies it is shorter,
	// because they have to pay for it and can have somebody else.
	LongestOwnDrive       = 90 * time.Minute
	LongestCall           = 75 * time.Minute
	LongestNeighbourDrive = 60 * time.Minute

	// MostCalls are open at a workshop at the same time.
	MostCalls = 3
	// NewCalls is how often there can be another one, in real time.
	NewCalls = 10 * time.Minute
	// CallsEachDay is how many strangers one service truck helps in a game day. Whoever
	// looks a few times a day never notices, but nobody earns more by clicking all night.
	CallsEachDay = 3
	// CallsWait is how long strangers go on asking a company that nobody looks after, in
	// real time.
	CallsWait = 3 * 24 * time.Hour
)

// ServiceDrive is what it costs to send an own service truck to a place and back again.
func ServiceDrive(meters int64) Money { return 10*Euro + perKm(meters, 60) }

// NeighbourHelp is what another company pays for that.
func NeighbourHelp(meters int64) Money { return 40*Euro + perKm(meters, 50) }

func perKm(meters int64, cents float64) Money {
	return Money(math.Round(float64(meters) / 1000 * cents))
}

// Call is somebody who stands beside the road and needs help.
type Call struct {
	Cause   string // see Breakdowns
	Vehicle string
	Work    time.Duration // game time
	Pays    Money
	Waits   time.Duration // real time
}

// CallVehicles are what strangers drive. They are only for the text and the picture, and
// stored in the database, so none may ever disappear.
var CallVehicles = []string{"car", "camper", "van", "minibus", "truck", "tractor", "motorbike"}

const (
	callPays        = 24 * Euro
	callPaysPerKm   = 80 // cents, there
	callPaysPerHalf = 8 * Euro
	callLuck        = 0.2 // more or less
)

// NewCall invents one at the end of a road from the yard. Far ones and long ones pay more,
// but keep the service truck away from everything else.
func NewCall(rng *rand.Rand, meters int64) Call {
	c := Call{
		Cause:   Breakdowns[rng.IntN(len(Breakdowns))].ID,
		Vehicle: CallVehicles[rng.IntN(len(CallVehicles))],
		Work:    time.Duration(4+rng.IntN(15)) * 5 * time.Minute, // 20 to 90 minutes
		Waits:   time.Duration(30+rng.IntN(61)) * time.Minute,
	}
	usual := float64(callPays+perKm(meters, callPaysPerKm)) + float64(callPaysPerHalf)*c.Work.Hours()*2
	pays := usual * (1 - callLuck + 2*callLuck*rng.Float64())
	c.Pays = max(Money(math.Round(pays/100))*Euro, ServiceDrive(meters)+5*Euro) // nobody loses anything by helping
	return c
}

// BreakdownByID returns one that exists.
func BreakdownByID(id string) (Breakdown, bool) {
	i := slices.IndexFunc(Breakdowns, func(b Breakdown) bool { return b.ID == id })
	if i < 0 {
		return Breakdown{}, false
	}
	return Breakdowns[i], true
}

// MoreCalls says how many come now, when some are open already. While a service truck is
// free, there is always one.
func MoreCalls(rng *rand.Rand, open int) int {
	if open == 0 || open < MostCalls && rng.IntN(3) == 0 {
		return 1
	}
	return 0
}
