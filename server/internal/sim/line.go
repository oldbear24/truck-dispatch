package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// A line is a way with two stops: on rails, on a river or in the air. A company owns vehicles
// on it, the carriers. The same rules count for all of them, and only the numbers are
// different. These here are rough, to find out how it plays, and no simulation has seen them.

// CarrierModel is something that one can buy for a line.
type CarrierModel struct {
	ID        string
	Name      string
	Price     Money
	MaxLoads  int     // of a truck
	MaxTonnes float64 // with everything that comes along for the loads
	Empty     float64 // tonnes of what comes along for each load, such as a wagon
	Fast      int     // km/h with nothing
	Slow      int     // and with as much as it can take
}

// LineKind is what all lines of a kind have in common.
type LineKind struct {
	ID     string
	Models []CarrierModel

	Every  time.Duration // from one departure to the next, counted from midnight. 0 leaves at any time.
	Closes time.Duration // so long before, everything has to be on board
	Unload time.Duration // after the arrival

	PerKm     Money // of a trip
	PerLoadKm Money // for each load on it

	Emergency LineEmergency
}

// LineEmergency is what can happen once on a trip. The carrier stands still until the player
// has chosen. Nobody ever loses it, and the dearest choice is the most that it can cost.
type LineEmergency struct {
	Kind    string
	OneOf   int // so many trips has it
	Choices []LineChoice
	Safe    string // what happens if nobody chooses
}

type LineChoice struct {
	ID    string
	Price Money
	Takes time.Duration // until it goes on
}

// Choice returns one of them by its id.
func (e LineEmergency) Choice(id string) (LineChoice, bool) {
	i := slices.IndexFunc(e.Choices, func(c LineChoice) bool { return c.ID == id })
	if i < 0 {
		return LineChoice{}, false
	}
	return e.Choices[i], true
}

var Train = LineKind{
	ID:     "train",
	Models: []CarrierModel{{ID: "rail_1", Name: "Rail 1", Price: 120_000 * Euro, MaxLoads: 20, MaxTonnes: 720, Empty: 18, Fast: 90, Slow: 60}},
	Every:  6 * time.Hour, Closes: time.Hour, Unload: time.Hour,
	PerKm: 260, PerLoadKm: 30,
	Emergency: LineEmergency{Kind: "locomotive", OneOf: 3, Safe: "wait", Choices: []LineChoice{
		{"wait", 400 * Euro, 3 * time.Hour},
		{"hire", 1_800 * Euro, 45 * time.Minute},
	}},
}

// Model returns one by its id.
func (k LineKind) Model(id string) (CarrierModel, bool) {
	i := slices.IndexFunc(k.Models, func(m CarrierModel) bool { return m.ID == id })
	if i < 0 {
		return CarrierModel{}, false
	}
	return k.Models[i], true
}

// Weight is what some loads weigh together with what comes along for them.
func (m CarrierModel) Weight(loads []float64) float64 {
	sum := float64(len(loads)) * m.Empty
	for _, t := range loads {
		sum += t
	}
	return sum
}

// Speed is slower when it is heavy.
func (m CarrierModel) Speed(tonnes float64) float64 {
	return float64(m.Fast) - float64(m.Fast-m.Slow)*min(tonnes/m.MaxTonnes, 1)
}

// Cost is what a trip costs, whatever happens on it.
func (k LineKind) Cost(meters int64, loads int) Money {
	const step = 10 * Euro
	cents := float64(meters) / 1000 * float64(k.PerKm+k.PerLoadKm*Money(loads))
	return Money(math.Round(cents/float64(step))) * step
}

const (
	// LineEmergencyWaits is how long the question waits at most, in game time. In a quick world
	// that is less than the usual real time.
	LineEmergencyWaits = 2 * time.Hour

	// An emergency comes between these parts of the way.
	emergencyFrom, emergencyTo = 0.2, 0.8
)

// Strikes decides whether a trip has an emergency, and at which part of the way.
func (e LineEmergency) Strikes(rng *rand.Rand, always bool) (part float64, does bool) {
	does, part = rng.IntN(e.OneOf) == 0, emergencyFrom+(emergencyTo-emergencyFrom)*rng.Float64()
	return part, does || always
}

// Orders for a line: some loads of one cargo, from a customer near one stop to a customer near
// the other one.
const (
	LineOffers     = 6              // that wait at each stop
	LineNewOffers  = 2 * time.Hour  // from one look at them to the next
	LineCustomers  = 130            // km in a straight line from the stop at most
	LineGiveBack   = 10             // percent of the pay
	lineDueIn      = 48 * time.Hour // after taking it
	easyLoads      = 4              // of an easy order
	easyTonnes     = 18             // at most for each of them
	hiredTruckCome = time.Hour      // until a hired truck is there
	hiredTruckLoad = time.Hour      // and so long it loads
	leastOpen      = 12 * time.Hour // that an offer waits
	mostOpen       = 24 * time.Hour // and at most
	hirePerLoad    = 90 * Euro      // for a hired truck
	hirePerKm      = Money(190)     // cents
	linePerLoad    = 300 * Euro     // what a customer pays for each load
	linePerKm      = Money(110)     // on the line, for each load
	lineRoadPerKm  = Money(150)     // on the road, for each load
	leastLoads     = 2
	mostLoads      = 8
)

// LineOrder is an offer of a customer.
type LineOrder struct {
	Cargo   Cargo
	Loads   int
	Tonnes  float64 // of each load
	Pay     Money   // for all together
	OpenFor time.Duration
	DueIn   time.Duration // after somebody has taken it
}

// NewLineOrder invents an order for a cargo that suits both customers. An easy one is not
// large and not heavy.
func NewLineOrder(rng *rand.Rand, c Cargo, lineMeters, roadMeters int64, isEasy bool) LineOrder {
	o := LineOrder{Cargo: c, Loads: leastLoads + rng.IntN(mostLoads-leastLoads+1), DueIn: lineDueIn}
	most := c.MaxTonnes
	if isEasy {
		o.Loads, most = easyLoads, max(min(most, easyTonnes), c.MinTonnes)
	}
	o.Tonnes = math.Round(c.MinTonnes + rng.Float64()*(most-c.MinTonnes))
	o.OpenFor = leastOpen + time.Duration(rng.Float64()*float64(mostOpen-leastOpen))
	const step = 10 * Euro
	each := float64(linePerLoad) + float64(linePerKm)*float64(lineMeters)/1000 + float64(lineRoadPerKm)*float64(roadMeters)/1000
	o.Pay = Money(math.Round(each*(0.9+0.2*rng.Float64())/float64(step))) * step * Money(o.Loads)
	return o
}

// IsEasyCargo reports whether an easy order can have it.
func IsEasyCargo(c Cargo) bool { return c.MinTonnes <= easyTonnes }

// LineGiveBackFee is what it costs to give an order back.
func LineGiveBackFee(pay Money) Money { return (pay*LineGiveBack + 50) / 100 }

// HiredTruck returns what somebody else takes for bringing one load along a road, and how
// long that lasts.
func HiredTruck(meters int64, drive time.Duration) (price Money, takes time.Duration) {
	const step = 5 * Euro
	cents := float64(hirePerLoad) + float64(hirePerKm)*float64(meters)/1000
	return Money(math.Round(cents/float64(step))) * step, hiredTruckCome + hiredTruckLoad + drive
}
