package sim

import (
	"math"
	"slices"
	"time"
)

// Model is a vehicle that companies can have. It belongs to a type, which says
// what it can carry and which roads are open to it. The model decides what it
// costs to have it and to drive it.
//
// The numbers follow from the simulation in fleet_test.go. Each model is the
// best choice for somebody: an old Vltan 41 for little money, a leased Rovina to
// grow quickly, a Nord for trucks that hardly ever stand still, an Ox for money
// that should not melt away, and a van for those who like to play in the evening.
type Model struct {
	ID     string // in web/src/garage/catalogue and in the database, so it may never disappear
	Type   VehicleType
	IsUsed bool
	IsOld  bool // no dealer has it, and it is worth more when somebody has restored it, see barn.go
	Axles  int  // 0 for two, see web/src/garage/catalogue/vehicles.ts

	// Running costs, relative to its type.
	Fuel, Upkeep float64

	Price Money  // 0 for one that nobody sells
	Terms *Lease // nil if it cannot be leased

	// What it loses: as soon as it leaves the dealer, in every game year, and with
	// every 100,000 km. Each is a share of what is left.
	firstLoss, yearLoss, roadLoss float64
	// usedLoss is instead of firstLoss for one that comes from an ad and not from the dealer.
	usedLoss float64
}

// Lease is an agreement with the dealer. Every payment is for the time that
// comes. The deposit returns with the vehicle.
type Lease struct {
	Deposit Money
	Payment Money
	Days    int // game days from one payment to the next
}

const (
	// MissedPayments in a row end a lease.
	MissedPayments = 2

	// GameYear has four seasons of 28 game days.
	GameYear = 4 * 28 * 24 * time.Hour

	// valueStep keeps the price from changing while the player reads it.
	valueStep = 50 * Euro
)

// Models are all of them. The first of each type is what a company inherits. Its
// costs are those of the type, so nothing changes for worlds from before there
// were models.
var Models = []Model{
	{ID: "bozena", Type: Truck, IsUsed: true, Fuel: 1, Upkeep: 1,
		Price: 20_000 * Euro, firstLoss: 0.10, yearLoss: 0.06, roadLoss: 0.08, usedLoss: 0.25},
	{ID: "regional", Type: Truck, Fuel: 26.0 / 30, Upkeep: 0.8,
		Price: 48_000 * Euro, Terms: &Lease{11_000 * Euro, 600 * Euro, 7}, firstLoss: 0.10, yearLoss: 0.06, roadLoss: 0.08, usedLoss: 0.25},
	{ID: "longhaul", Type: Truck, Fuel: 22.5 / 30, Upkeep: 0.5,
		Price: 72_000 * Euro, Terms: &Lease{17_000 * Euro, 840 * Euro, 7}, firstLoss: 0.10, yearLoss: 0.06, roadLoss: 0.08, usedLoss: 0.25},
	{ID: "heavy", Type: Truck, Axles: 3, Fuel: 28.0 / 30, Upkeep: 0.2,
		Price: 85_000 * Euro, firstLoss: 0.05, yearLoss: 0.02, roadLoss: 0.03, usedLoss: 0.06},
	{ID: "murmel", Type: Truck, IsOld: true, Fuel: 1, Upkeep: 1, firstLoss: -0.10, roadLoss: 0.03},
	{ID: "pelikan", Type: Truck, IsOld: true, Fuel: 1, Upkeep: 1, firstLoss: -0.10, roadLoss: 0.03},
	{ID: "flea", Type: Van, IsUsed: true, Fuel: 1, Upkeep: 1},
	{ID: "van", Type: Van, Fuel: 0.85, Upkeep: 2.0 / 3,
		Price: 14_000 * Euro, Terms: &Lease{3_500 * Euro, 120 * Euro, 7}, firstLoss: 0.10, yearLoss: 0.06, roadLoss: 0.08, usedLoss: 0.25},
}

// ModelByID returns a model that exists.
func ModelByID(id string) Model {
	return Models[slices.IndexFunc(Models, func(m Model) bool { return m.ID == id })]
}

// Value is what the dealer pays for a vehicle that a company has bought. It is
// always less than what the company paid, but a restored old one is worth a little more
// than all the work.
func (m Model) Value(paid Money, age time.Duration, meters int64) Money {
	years := max(float64(age)/float64(GameYear), 0)
	road := max(float64(meters), 0) / 100_000_000
	left := (1 - m.firstLoss) * math.Pow(1-m.yearLoss, years) * math.Pow(1-m.roadLoss, road)
	return Money(float64(paid)*left) / valueStep * valueStep
}

// Consumption returns what a model needs, from the rates of a big truck: litres
// per 100 km, and cents per km for maintenance and tyres.
func (m Model) Consumption(truck Rates) (litres, upkeep float64) {
	r := m.Type.Rates(truck)
	round := func(v float64) float64 { return math.Round(v*10) / 10 }
	return round(r.LitresPer100Km * m.Fuel), round(float64(r.UpkeepPerKm) * m.Upkeep)
}

// Crew is a vehicle with the person who drives it, and what is behind it.
type Crew struct {
	Model   Model
	Driver  Driver
	Trailer Trailer // the zero value costs nothing, like a normal one
}

// CostOf returns what a trip costs with this vehicle and driver, from the rates
// of a big truck and the usual wage.
func (c Crew) CostOf(truck Rates, meters int64, segments []Segment) TripCosts {
	r := c.Model.Type.Rates(truck)
	r.WagePerHour = c.Driver.WagePerHour(truck.WagePerHour)
	return costOf(r, c.factors(), meters, segments)
}

func (c Crew) factors() Factors {
	habits := c.Driver.habits()
	return Factors{Fuel: c.Model.Fuel * habits.Fuel * (1 + c.Trailer.ExtraFuel), Wages: habits.Wages, Upkeep: c.Model.Upkeep * habits.Upkeep}
}
