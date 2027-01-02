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

	Terms  *Lease // nil if it cannot be leased
	shares modelShares
	IsOld  bool // nobody sells it, see carrier_finds.go

	// Only what is different from the usual model, otherwise nil or 0.
	energy        *Energy
	air           *AirRules
	emptyCm       int
	tonnesPerCm   float64
	kmh           float64
	tank, newTank int
	waves, ice    float64  // of a ship: metres that are a storm for it, and cm that it cannot break
	without       []string // seats that it does not have
}

// LineKind is what all lines of a kind have in common.
type LineKind struct {
	ID     string
	Models []CarrierModel

	Every  time.Duration // from one departure to the next, counted from midnight. 0 leaves at any time.
	Closes time.Duration // so long before, everything has to be on board
	Unload time.Duration // after the arrival

	PerTrip   Money
	PerKm     Money // of a trip
	PerLoadKm Money // for each load on it

	Vehicle VehicleType // that does the first and the last kilometres
	Orders  LineOrders
	Hire    HiredVehicle

	Air   *AirRules   // nil on the ground
	Water *WaterRules // nil away from rivers
	Sea   *SeaRules   // nil away from the open sea

	Emergency LineEmergency
	Others    []LineEmergency // that have nothing to do with the machine. A trip has one of all of them at most.
	Repair    time.Duration   // after one, before it can leave again

	Look    LookRules
	Machine Machine
	Way     LineWay
}

// LineEmergency is what can happen once on a trip. The carrier stands still until the player
// has chosen. Nobody ever loses it, and the dearest choice is the most that it can cost.
type LineEmergency struct {
	Kind    string
	Choices []LineChoice
	Safe    string // what happens if nobody chooses. Empty for the nearest place to land.

	Waits     time.Duration // how long the question waits at most, in game time. In a quick world, that is less than the usual real time.
	WaitsReal time.Duration // but at least so long in real time
}

type LineChoice struct {
	ID    string
	Price Money
	Takes time.Duration // until it goes on

	Ends LineEnd // where the trip leads then
	Slow float64 // how much longer the rest of the way takes, 0 for as usual

	// Nearest is the price if this is the nearest place to land anyway, 0 for the same one. So whoever
	// does not answer never pays for a risk.
	Nearest Money
}

// LineEnd is where a trip can end.
type LineEnd string

const (
	AtGoal      LineEnd = ""
	AtStart     LineEnd = "start"
	AtAlternate LineEnd = "alternate" // the place beside the line where one can land in between
)

// EmergencyOf returns the one of a kind, which is the usual one for an empty text.
func (k LineKind) EmergencyOf(kind string) LineEmergency {
	if i := slices.IndexFunc(k.Others, func(e LineEmergency) bool { return e.Kind == kind }); i >= 0 {
		return k.Others[i]
	}
	return k.Emergency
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
	Models: trainModels,
	Every:  6 * time.Hour, Closes: time.Hour, Unload: time.Hour,
	PerKm: 60, PerLoadKm: 24, // two engine drivers are in there, see TestCrewRulesFitTogether
	Vehicle: Truck, Look: trainLook, Machine: trainMachine, Way: trainRules,
	Orders: LineOrders{Goods: trainGoods, Open: 6, NewAfter: 2 * time.Hour, Within: 130, DueIn: 48 * time.Hour, Waits: [2]time.Duration{12 * time.Hour, 24 * time.Hour},
		Loads: [2]int{2, 8}, EasyLoads: 4, EasyTonnes: 18, Step: 1, PerLoad: 159 * Euro, PerLineKm: 58, PerRoadKm: 150},
	Hire: HiredVehicle{PerLoad: 90 * Euro, PerKm: 190, Comes: time.Hour, Loads: time.Hour},
	Emergency: LineEmergency{Kind: "locomotive", Safe: "wait", Waits: 2 * time.Hour, Choices: []LineChoice{
		{ID: "wait", Price: 400 * Euro, Takes: 3 * time.Hour},
		{ID: "hire", Price: 1_800 * Euro, Takes: 45 * time.Minute},
	}},
}

// Model returns one by its id.
func (k LineKind) Model(id string) (CarrierModel, bool) {
	i := slices.IndexFunc(k.Models, func(m CarrierModel) bool { return m.ID == id })
	if i < 0 {
		m := oldModels[k.ID]
		return m, m.ID != "" && m.ID == id
	}
	return k.Models[i], true
}

// Carries is how many tonnes of freight it can take at most, for a plane together with its fuel.
func (k LineKind) Carries() float64 {
	if k.Air != nil {
		return k.Air.MostTonnes - k.Air.EmptyTonnes
	}
	return k.Usual().MaxTonnes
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
	cents := float64(k.PerTrip) + float64(meters)/1000*float64(k.PerKm+k.PerLoadKm*Money(loads))
	return Money(math.Round(cents/float64(step))) * step
}

// An emergency comes between these parts of the way.
const emergencyFrom, emergencyTo = 0.2, 0.8

// Strikes decides whether a trip has an emergency, and at which part of the way. How likely that is
// follows from the machine.
func (e LineEmergency) Strikes(rng *rand.Rand, chance float64, always bool) (part float64, does bool) {
	const fine = 100_000
	does, part = rng.IntN(fine) < int(chance*fine), emergencyFrom+(emergencyTo-emergencyFrom)*rng.Float64()
	return part, does || always
}

// LineOrders is what customers want on a line: some loads of one cargo, from a customer near one stop
// to a customer near the other one.
type LineOrders struct {
	Goods    []Cargo
	Open     int           // offers that wait at each stop
	NewAfter time.Duration // from one look at them to the next
	Within   float64       // km in a straight line that a customer is away at most. 0 for the city of the stop.
	DueIn    time.Duration // after taking it
	Waits    [2]time.Duration

	Loads      [2]int
	Tonnes     [2]float64 // of each load, zero for what the cargo weighs as usual
	EasyLoads  int
	EasyTonnes float64 // at most for each of them
	Step       float64 // tonnes

	PerLoad   Money
	PerTonne  Money
	PerLineKm Money // for each load
	PerRoadKm Money // the same on the road

	AlsoFrom map[string][]PlaceKind // where a cargo also comes from and goes to, on this line only
	Back     []string               // of which there is more on the way back, twice as often

	Share float64 // of all that, on a line where customers pay more or less. 0 is all of it.
}

// LineOrder is an offer of a customer.
type LineOrder struct {
	Cargo   Cargo
	Loads   int
	Tonnes  float64 // of each load
	Pay     Money   // for all together
	OpenFor time.Duration
	DueIn   time.Duration // after somebody has taken it
}

func (o LineOrders) tonnes(c Cargo) (least, most float64) {
	if o.Tonnes[1] > 0 {
		return o.Tonnes[0], o.Tonnes[1]
	}
	return c.MinTonnes, c.MaxTonnes
}

// IsEasy reports whether an easy order can have a cargo.
func (o LineOrders) IsEasy(c Cargo) bool {
	least, _ := o.tonnes(c)
	return least <= o.EasyTonnes
}

// Carries reports whether a cargo can go from one customer to another one.
func (o LineOrders) Carries(c Cargo, from, to Place) bool {
	if also := o.AlsoFrom[c.ID]; len(also) > 0 {
		suits := func(k PlaceKind) bool { return c.Suits(k) || slices.Contains(also, k) }
		return suits(from.Kind) && suits(to.Kind)
	}
	return c.Carries(from, to)
}

// New invents an order for a cargo that suits both customers. An easy one is not large and not heavy.
func (o LineOrders) New(rng *rand.Rand, c Cargo, lineMeters, roadMeters int64, isEasy bool) LineOrder {
	n := LineOrder{Cargo: c, Loads: o.Loads[0] + rng.IntN(o.Loads[1]-o.Loads[0]+1), DueIn: o.DueIn}
	least, most := o.tonnes(c)
	if isEasy {
		n.Loads, most = o.EasyLoads, max(min(most, o.EasyTonnes), least)
	}
	n.Tonnes = math.Round(math.Round((least+rng.Float64()*(most-least))/o.Step)*o.Step*100) / 100
	n.OpenFor = o.Waits[0] + time.Duration(rng.Float64()*float64(o.Waits[1]-o.Waits[0]))
	const step = 10 * Euro
	each := float64(o.PerLoad) + float64(o.PerTonne)*n.Tonnes + float64(o.PerLineKm)*float64(lineMeters)/1000 + float64(o.PerRoadKm)*float64(roadMeters)/1000
	if o.Share != 0 {
		each *= o.Share
	}
	n.Pay = Money(math.Round(each*(0.9+0.2*rng.Float64())/float64(step))) * step * Money(n.Loads)
	return n
}

const lineGiveBack = 10 // percent of the pay

// LineGiveBackFee is what it costs to give an order back.
func LineGiveBackFee(pay Money) Money { return (pay*lineGiveBack + 50) / 100 }

// HiredVehicle is somebody else who brings a load along a road.
type HiredVehicle struct {
	PerLoad, PerKm Money
	Comes          time.Duration // until it is there
	Loads          time.Duration // and so long it loads
}

// For returns what that costs for one load, and how long it lasts.
func (h HiredVehicle) For(meters int64, drive time.Duration) (price Money, takes time.Duration) {
	const step = 5 * Euro
	cents := float64(h.PerLoad) + float64(h.PerKm)*float64(meters)/1000
	return Money(math.Round(cents/float64(step))) * step, h.Comes + h.Loads + drive
}
