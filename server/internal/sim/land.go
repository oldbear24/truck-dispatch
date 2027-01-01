package sim

import "time"

// A company can have land at the stops of the lines: a siding, a place at the airport, a piece of the
// quay. It is like a yard, with the same sizes, plots, times and bills, but another front: the crane
// and the works stand there, and nothing else can. What is built helps the own trains, planes and boats at
// this stop, and others pay for it, too. Nobody has to build anything.
//
// The numbers follow from land_test.go and are the same at all stops, as those of a yard are in all cities.

// LandKind is a building there. It is stored in the database, so none may ever disappear.
type LandKind string

const (
	Crane       LandKind = "crane" // and with it, the own track, stand or berth
	GoodsShed   LandKind = "store"
	Works       LandKind = "works"
	LineOffice  LandKind = "office"
	EnergyStore LandKind = "tank"
)

var LandKinds = []LandKind{Crane, GoodsShed, Works, LineOffice, EnergyStore}

// IsInFront reports whether it has a place of its own, and not one of the plots.
func (k LandKind) IsInFront() bool { return k == Crane || k == Works }

// LandPrice is what a small one costs. It grows for the same price as a yard, see YardTerms.
const LandPrice = 12_000 * Euro

func landAllows(level, sheds, works, office int) map[LandKind]Allowed {
	return map[LandKind]Allowed{Crane: {level, 1}, GoodsShed: {min(level+1, 3), sheds}, Works: {works, 1}, LineOffice: {office, 1}, EnergyStore: {level, 1}}
}

var landsAllow = map[YardSize]map[LandKind]Allowed{
	SmallYard:  landAllows(1, 1, 2, 2),
	MediumYard: landAllows(2, 4, 3, 3),
	LargeYard:  landAllows(3, 8, 3, 3),
}

// LandAllows returns what land of this size has room for.
func (s YardSize) LandAllows() map[LandKind]Allowed { return landsAllow[s] }

// LandLevel is what one level of a building costs and does. Most numbers are only for one kind.
type LandLevel struct {
	Price Money
	Takes time.Duration // to build it, in game time
	Costs Money         // with every bill, see YardBillDays
	Earns Money         // the same

	Quicker int // percent less time to load and to unload

	Orders int // that only this company sees, at a time

	PartsOff    Money // percent of the price of a part or a check
	WorkQuicker int   // percent less time for care
	Carriers    int   // at once

	TrucksOff Money // percent of what hired trucks cost at this stop

	Fillings   int   // of the usual carrier of the line
	PercentOff int64 // the price of the day
}

func landLevels(list ...LandLevel) []LandLevel {
	for i := range list {
		list[i].Takes = levelTakes[i]
	}
	return list
}

var landBuildings = map[LandKind][]LandLevel{
	Crane: landLevels(
		LandLevel{Price: 9_000 * Euro, Costs: 60 * Euro, Earns: 320 * Euro, Quicker: 25},
		LandLevel{Price: 9_000 * Euro, Costs: 110 * Euro, Earns: 620 * Euro, Quicker: 40},
		LandLevel{Price: 16_000 * Euro, Costs: 190 * Euro, Earns: 1_150 * Euro, Quicker: 50},
	),
	GoodsShed: landLevels(
		LandLevel{Price: 7_000 * Euro, Costs: 40 * Euro, Earns: 120 * Euro, Orders: 1},
		LandLevel{Price: 7_000 * Euro, Costs: 70 * Euro, Earns: 250 * Euro, Orders: 2},
		LandLevel{Price: 11_000 * Euro, Costs: 140 * Euro, Earns: 520 * Euro, Orders: 3},
	),
	Works: landLevels(
		LandLevel{Price: 8_000 * Euro, Costs: 50 * Euro, Earns: 120 * Euro, PartsOff: 25, WorkQuicker: 30, Carriers: 1},
		LandLevel{Price: 9_000 * Euro, Costs: 90 * Euro, Earns: 330 * Euro, PartsOff: 30, WorkQuicker: 50, Carriers: 1},
		LandLevel{Price: 15_000 * Euro, Costs: 160 * Euro, Earns: 750 * Euro, PartsOff: 35, WorkQuicker: 70, Carriers: 2},
	),
	LineOffice: landLevels(
		LandLevel{Price: 4_000 * Euro, Costs: 20 * Euro, Earns: 60 * Euro, TrucksOff: 1},
		LandLevel{Price: 5_000 * Euro, Costs: 40 * Euro, Earns: 170 * Euro, TrucksOff: 2},
		LandLevel{Price: 6_000 * Euro, Costs: 70 * Euro, Earns: 300 * Euro, TrucksOff: 3},
	),
	EnergyStore: landLevels(
		LandLevel{Price: 5_000 * Euro, Costs: 40 * Euro, Earns: 150 * Euro, Fillings: 1, PercentOff: 4},
		LandLevel{Price: 5_500 * Euro, Costs: 70 * Euro, Earns: 290 * Euro, Fillings: 2, PercentOff: 6},
		LandLevel{Price: 10_000 * Euro, Costs: 140 * Euro, Earns: 620 * Euro, Fillings: 4, PercentOff: 8},
	),
}

// OwnLoadPercent is OwnLoadPay in percent more than usual.
const OwnLoadPercent = 3

// Levels returns all levels of a building, beginning with 1.
func (k LandKind) Levels() []LandLevel { return landBuildings[k] }

// trainFilling is what a usual train needs for one trip, because it has no tank.
const trainFilling = 10_000 // kWh

// Filling is what goes into the usual carrier of a line, as the measure for an energy store.
func (k LineKind) Filling() int {
	if k.Machine.Energy.Tank == 0 {
		return trainFilling
	}
	return k.Machine.Energy.Tank
}

// Sooner is how long loading or unloading takes with a crane of this level.
func Sooner(usual time.Duration, crane int) time.Duration {
	return usual * time.Duration(100-Crane.Level(crane).Quicker) / 100
}

// Later is the usual time again.
func Later(sooner time.Duration, crane int) time.Duration {
	return sooner * 100 / time.Duration(100-Crane.Level(crane).Quicker)
}

// Level returns one of them. Without a building, that is one that does nothing.
func (k LandKind) Level(n int) LandLevel {
	if n < 1 || n > len(landBuildings[k]) {
		return LandLevel{}
	}
	return landBuildings[k][n-1]
}

// CooledFrom is the level of a shed from which on its customers have cooled goods, too.
const CooledFrom = 2

// shedLoads is the most in an order of the own shed. The smallest usual one of a boat has 10 loads, and with so
// many, a shed would pay for itself in two weeks.
const shedLoads = 4

// OfShed are the orders that the customers of an own shed bring: small ones, and otherwise as usual. They pay
// OwnLoadPay times as much.
func (o LineOrders) OfShed() LineOrders {
	n := min(o.Loads[0], shedLoads)
	o.Loads = [2]int{n, n}
	return o
}
