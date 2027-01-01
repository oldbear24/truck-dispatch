package sim

import (
	"math/rand/v2"
	"slices"
	"time"
)

// A company has a yard in its home city, and can have others. There it builds. All of
// that costs money first and pays for itself after some weeks. The numbers follow from
// the simulation in yard_test.go. They are the same in every city, because a price that
// depends on the city would tell something about its secret character.

// YardSize says how much land a yard has. It is stored in the database.
type YardSize string

const (
	SmallYard  YardSize = "small" // what everybody has at home from the beginning
	MediumYard YardSize = "medium"
	LargeYard  YardSize = "large"
)

// YardSizes are all of them. A yard grows from one to the next.
var YardSizes = []YardSize{SmallYard, MediumYard, LargeYard}

// BuildingKind is stored in the database, so none may ever disappear.
type BuildingKind string

const (
	Workshop    BuildingKind = "workshop"
	Depot       BuildingKind = "warehouse" // Warehouse is a kind of place
	Office      BuildingKind = "office"
	FuelStation BuildingKind = "fuel"
	Wash        BuildingKind = "wash"
	Museum      BuildingKind = "museum" // see museum.go
)

var BuildingKinds = []BuildingKind{Workshop, Depot, Office, FuelStation, Wash, Museum}

const (
	// YardLand is what a small yard in another city costs.
	YardLand = 12_000 * Euro

	// YardMove is what another place in the same city costs.
	YardMove = 5_000 * Euro

	// YardBillDays is how many game days there are from one bill for all buildings to the
	// next. The costs and the earnings of a level are for that time.
	YardBillDays = 7

	// PercentBack is what a company gets back of what it has paid, when it tears a
	// building down or gives up a yard.
	PercentBack = 40

	// A building site can be stopped. For some real time, that was a mistake and costs
	// nothing.
	StopFree  = 10 * time.Minute
	StopLater = 50 // percent
)

// YardTerms are what a size of yard has room for.
type YardTerms struct {
	Plots       int
	TruckPlaces int // only for the picture
	Sites       int // buildings that can be built at the same time
	Allows      map[BuildingKind]Allowed
	Grow        *Growth // to the next size, nil for the largest one
}

// Allowed is the highest level of a building, and how many of them fit.
type Allowed struct{ Level, Count int }

type Growth struct {
	Price Money
	Takes time.Duration // game time
}

func allows(workshop, depot, depots, office, fuel, wash, museum int) map[BuildingKind]Allowed {
	return map[BuildingKind]Allowed{Workshop: {workshop, 1}, Depot: {depot, depots}, Office: {office, 1}, FuelStation: {fuel, 1}, Wash: {wash, 1}, Museum: {museum, 1}}
}

var yards = map[YardSize]YardTerms{
	SmallYard:  {Plots: 3, TruckPlaces: 4, Sites: 1, Allows: allows(2, 2, 1, 2, 1, 1, 1), Grow: &Growth{25_000 * Euro, 48 * time.Hour}},
	MediumYard: {Plots: 6, TruckPlaces: 12, Sites: 1, Allows: allows(3, 3, 2, 3, 2, 2, 2), Grow: &Growth{80_000 * Euro, 96 * time.Hour}},
	LargeYard:  {Plots: 10, TruckPlaces: 30, Sites: 2, Allows: allows(3, 3, 6, 3, 3, 3, 3)},
}

// Terms returns what a yard has room for.
func (s YardSize) Terms() YardTerms { return yards[s] }

// Next returns the size after this one, or the same for the largest.
func (s YardSize) Next() YardSize {
	return YardSizes[min(slices.Index(YardSizes, s)+1, len(YardSizes)-1)]
}

// BuildingLevel is what one level of a building costs and does. Most numbers are only
// for one kind.
type BuildingLevel struct {
	Price Money
	Takes time.Duration // to build it, in game time
	Costs Money         // with every bill
	Earns Money         // the same

	FewerBreakdowns int           // percent, for some km after a service
	Service         time.Duration // how long that takes, in game time
	ServiceTrucks   int
	PartsOff        Money // percent of the price of a new part in a normal workshop

	Loads int // of its own

	Cities  int   // the nearest ones, whose loads the company always sees, too
	PerLoad Money // that a dispatcher books, 0 for the usual amount

	Tank       int64 // ml
	PercentOff int64 // the price of the city

	Stands   int // for vehicles that do not drive any more
	Visitors int // in a game day
}

var levelTakes = [...]time.Duration{16 * time.Hour, 48 * time.Hour, 96 * time.Hour}

func levels(list ...BuildingLevel) []BuildingLevel {
	for i := range list {
		list[i].Takes = levelTakes[i]
	}
	return list
}

// WorkshopBefore is what level 2 of the workshop earned with every bill before the rest of Poland
// came. An old world keeps it until its border opens.
const WorkshopBefore = 240 * Euro

var buildings = map[BuildingKind][]BuildingLevel{
	Workshop: levels(
		BuildingLevel{Price: 7_500 * Euro, Costs: 40 * Euro, Earns: 60 * Euro, FewerBreakdowns: 50, Service: 60 * time.Minute, ServiceTrucks: 1, PartsOff: 25},
		BuildingLevel{Price: 7_500 * Euro, Costs: 70 * Euro, Earns: 260 * Euro, FewerBreakdowns: 60, Service: 45 * time.Minute, ServiceTrucks: 1, PartsOff: 30},
		BuildingLevel{Price: 12_000 * Euro, Costs: 130 * Euro, Earns: 380 * Euro, FewerBreakdowns: 70, Service: 30 * time.Minute, ServiceTrucks: 2, PartsOff: 35},
	),
	Depot: levels(
		BuildingLevel{Price: 6_000 * Euro, Costs: 40 * Euro, Earns: 160 * Euro, Loads: 1},
		BuildingLevel{Price: 6_000 * Euro, Costs: 70 * Euro, Earns: 340 * Euro, Loads: 2},
		BuildingLevel{Price: 10_000 * Euro, Costs: 140 * Euro, Earns: 680 * Euro, Loads: 3},
	),
	Office: levels(
		BuildingLevel{Price: 2_500 * Euro, Costs: 20 * Euro, PerLoad: 45 * Euro},
		BuildingLevel{Price: 4_000 * Euro, Costs: 40 * Euro, PerLoad: 40 * Euro},
		BuildingLevel{Price: 5_000 * Euro, Costs: 70 * Euro, PerLoad: 35 * Euro, Cities: 3},
	),
	FuelStation: levels(
		BuildingLevel{Price: 5_000 * Euro, Costs: 40 * Euro, Earns: 190 * Euro, Tank: 5_000 * litre, PercentOff: 4},
		BuildingLevel{Price: 5_500 * Euro, Costs: 70 * Euro, Earns: 380 * Euro, Tank: 15_000 * litre, PercentOff: 6},
		BuildingLevel{Price: 10_000 * Euro, Costs: 140 * Euro, Earns: 750 * Euro, Tank: 40_000 * litre, PercentOff: 8},
	),
	Wash: levels(
		BuildingLevel{Price: 2_500 * Euro, Costs: 20 * Euro, Earns: 110 * Euro},
		BuildingLevel{Price: 3_000 * Euro, Costs: 40 * Euro, Earns: 220 * Euro},
		BuildingLevel{Price: 6_000 * Euro, Costs: 80 * Euro, Earns: 440 * Euro},
	),
	Museum: levels(
		BuildingLevel{Price: 4_500 * Euro, Costs: 20 * Euro, Stands: 1, Visitors: 5},
		BuildingLevel{Price: 6_000 * Euro, Costs: 40 * Euro, Stands: 3, Visitors: 6},
		BuildingLevel{Price: 10_000 * Euro, Costs: 80 * Euro, Stands: 6, Visitors: 7},
	),
}

// Levels returns all levels of a building, beginning with 1.
func (k BuildingKind) Levels() []BuildingLevel { return buildings[k] }

// Level returns one of them. Without a building, that is one that does nothing.
func (k BuildingKind) Level(n int) BuildingLevel {
	if n < 1 || n > len(buildings[k]) {
		return BuildingLevel{}
	}
	return buildings[k][n-1]
}

// What the buildings do.

const (
	// ServiceEvery is how far a vehicle drives from one service to the next, in metres. A
	// trip that begins before that is still protected to its end.
	ServiceEvery = 12_000_000

	// OwnLoadPay is what the customers of a warehouse pay, relative to the usual rate. It
	// does not depend on the city, and neither does anything else about these loads.
	OwnLoadPay = 1.03
	// NewOwnLoads is the time from one look for new loads to the next, in game time.
	NewOwnLoads = 12 * time.Hour

	// ShinesFor is how many game days a vehicle shines that was washed.
	ShinesFor = 5

	// FuelComes is how long an order for the own fuel station is on its way, in game time.
	FuelComes = 4 * time.Hour
)

// PickOwnLoad invents a load for the customers of a warehouse, on one of the roads from
// its city. Every other city and every usual cargo that fits is as likely as the next one:
// what a city really sends, and what others need, is a secret, and nobody may find it out
// from these. It returns false if nothing fits.
func PickOwnLoad(rng *rand.Rand, roads []Road) (cargo Cargo, road int, ok bool) {
	possible := map[string][]int{}
	var cities []string
	for i, r := range roads {
		if slices.ContainsFunc(Cargoes, func(c Cargo) bool { return c.Carries(r.From, r.To) }) {
			if possible[r.City] == nil {
				cities = append(cities, r.City)
			}
			possible[r.City] = append(possible[r.City], i)
		}
	}
	if len(cities) == 0 {
		return Cargo{}, 0, false
	}
	list := possible[cities[rng.IntN(len(cities))]]
	road = list[rng.IntN(len(list))]
	fits := slices.DeleteFunc(slices.Clone(Cargoes), func(c Cargo) bool { return !c.Carries(roads[road].From, roads[road].To) })
	return fits[rng.IntN(len(fits))], road, true
}

// IsAvoided decides whether a breakdown does not happen because of a service. Nobody may
// ever learn that.
func (l BuildingLevel) IsAvoided(rng *rand.Rand) bool { return rng.IntN(100) < l.FewerBreakdowns }
