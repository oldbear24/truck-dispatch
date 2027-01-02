package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// VehicleType is a size of vehicle. It decides which freight it can take, which
// roads are open to it and what a trip costs. Every load is for one type. Later,
// companies can buy vehicles: each model on offer will belong to a type.
type VehicleType struct {
	ID       string        // stored in the database, so it may never disappear
	Cargoes  []Cargo       // what it carries
	Handling time.Duration // to load it, and the same again to unload it

	Tank    int64         // ml
	Reserve int64         // ml that a driver wants to have in the end
	Refuel  time.Duration // to fill up, however much that is

	// Running costs, relative to a big truck. Drivers earn the same.
	Fuel, Tolls, Upkeep float64

	// What customers offer.
	payPerKm, payPerLoad float64       // cents, before cargo and luck
	payStep              Money         // rewards are round numbers
	weightStep           float64       // tonnes
	openFor, slack       [2]int        // game hours, at least and at most
	approach             time.Duration // that a customer allows for the way to the load
}

var Truck = VehicleType{
	ID: "truck", Cargoes: slices.Concat(Cargoes, SpecialCargoes, SeasonalCargoes), Handling: time.Hour,
	Tank: 600 * litre, Reserve: 60 * litre, Refuel: 10 * time.Minute,
	Fuel: 1, Tolls: 1, Upkeep: 1,
	payPerKm: payPerKm, payPerLoad: payPerLoad, payStep: payStep, weightStep: 1,
	openFor: [2]int{12, 48}, slack: [2]int{2, 12}, approach: ShortDrive,
}

// Van is small and quick. It drives between the places of a city and the towns
// around it, so that there is always something to do while a truck is on the
// road for hours. The numbers follow from the simulation in the tests: an
// evening with the van is worth it, but the truck stays the main income.
var Van = VehicleType{
	ID: "van", Cargoes: SmallCargoes, Handling: 20 * time.Minute,
	Tank: 80 * litre, Reserve: 8 * litre, Refuel: 5 * time.Minute,
	Fuel: 1.0 / 3, Tolls: 0, Upkeep: 0.6,
	payPerKm: 55, payPerLoad: 3_000, payStep: 100, weightStep: 0.05,
	openFor: [2]int{4, 16}, slack: [2]int{1, 4}, approach: 90 * time.Minute,
}

// VehicleTypes are all of them.
var VehicleTypes = []VehicleType{Truck, Van}

// VehicleTypeByID returns a type that exists.
func VehicleTypeByID(id string) VehicleType {
	return VehicleTypes[slices.IndexFunc(VehicleTypes, func(v VehicleType) bool { return v.ID == id })]
}

// SmallCargoes are for the van. A place of any kind sends and gets some of them.
var SmallCargoes = []Cargo{
	{"small_parcels", 1.00, 0.10, 0.80, []PlaceKind{Warehouse, Rail, Town}, ""},
	{"flowers", 1.10, 0.05, 0.30, []PlaceKind{Market, Town}, ""},
	{"bread", 0.95, 0.10, 0.50, []PlaceKind{Market, Warehouse, Town}, ""},
	{"medicine", 1.15, 0.05, 0.40, []PlaceKind{Warehouse, Town}, ""},
	{"tools", 1.05, 0.10, 0.90, []PlaceKind{Industrial, Warehouse, Rail, Port}, ""},
	{"spare_parts", 1.10, 0.10, 1.00, []PlaceKind{Industrial, Port, Rail, Town}, ""},
	{"ship_supplies", 1.05, 0.20, 1.00, []PlaceKind{Port, Market, Industrial}, ""},
}

const (
	// Errands are how many small loads wait in every city.
	Errands = 5

	// With the time for loading and unloading, a trip along such a road takes
	// from 15 to 30 real minutes at the usual speed.
	shortErrand, longErrand = 20 * time.Minute, 80 * time.Minute
)

// Rates returns the running costs of this type, from those of a big truck.
func (v VehicleType) Rates(truck Rates) Rates {
	truck.LitresPer100Km *= v.Fuel
	truck.TollPerKm = cents(float64(truck.TollPerKm) * v.Tolls)
	truck.UpkeepPerKm = cents(float64(truck.UpkeepPerKm) * v.Upkeep)
	return truck
}

// Suits reports whether it finds any freight at a kind of place.
func (v VehicleType) Suits(k PlaceKind) bool {
	return slices.ContainsFunc(v.Cargoes, func(c Cargo) bool { return c.Suits(k) })
}

// NewOffer invents an offer for a route. Pay is relative to the usual rate. A
// rested driver who leaves at the last moment from anywhere in the city still
// arrives in time, if nothing happens on the road. The offer does not depend on
// the stops there, but customers know that nobody can stop everywhere.
func (v VehicleType) NewOffer(rng *rand.Rand, r HoursRules, c Cargo, pay float64, meters int64, w Leg) Offer {
	luck := minLuck + (maxLuck-minLuck)*rng.Float64()
	reward := (float64(meters)/1000*v.payPerKm + v.payPerLoad) * c.Pay * pay * luck

	w.Stops, w.Holds, w.Around = nil, nil, nil
	if w.Sea != nil {
		reward += float64(w.Sea.Pays)
		w.Sea = w.Sea.worst()
	}
	segments, _ := PlanTrip(r.withEarlyStops(), DriverHours{}, Leg{Drive: v.approach}, w)
	needed := segments[len(segments)-1].End
	hours := func(from, to int) time.Duration { return time.Duration(from+rng.IntN(to-from+1)) * time.Hour }
	open := hours(v.openFor[0], v.openFor[1])
	slack := hours(v.slack[0], v.slack[1])
	steps := rng.IntN(int(math.Round((c.MaxTonnes-c.MinTonnes)/v.weightStep)) + 1)
	return Offer{
		Cargo:   c.ID,
		Tonnes:  math.Round((c.MinTonnes+float64(steps)*v.weightStep)*100) / 100,
		Reward:  Money(math.Round(reward/float64(v.payStep))) * v.payStep,
		OpenFor: open,
		DueIn:   open + needed + slack,
	}
}

// PickErrand decides what waits for a van next, and on which of the given roads
// in and around a city. It knows nothing else, so small loads tell nobody
// anything about the character of the city. It returns false if there is no
// cargo for any of the roads.
func PickErrand(rng *rand.Rand, roads []Road) (cargo Cargo, road int, ok bool) {
	var possible []int
	for i, r := range roads {
		if slices.ContainsFunc(SmallCargoes, func(c Cargo) bool { return c.Carries(r.From, r.To) }) {
			possible = append(possible, i)
		}
	}
	if len(possible) == 0 {
		return Cargo{}, 0, false
	}
	road = possible[rng.IntN(len(possible))]
	fits := slices.DeleteFunc(slices.Clone(SmallCargoes), func(c Cargo) bool { return !c.Carries(roads[road].From, roads[road].To) })
	return fits[rng.IntN(len(fits))], road, true
}

// ErrandDetour says how much too short or too long a drive is for an errand.
func ErrandDetour(drive time.Duration) time.Duration {
	return max(shortErrand-drive, drive-longErrand, 0)
}
