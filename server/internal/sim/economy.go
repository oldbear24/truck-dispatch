package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// Money is an amount in euro cents.
type Money int64

const Euro Money = 100

// StartCapital is what a new company has in the bank.
const StartCapital = 10_000 * Euro

// Overdraft is how far an empty trip may take a company below zero. Paid
// trips are always allowed, so that nobody can get stuck.
const Overdraft = 2_000 * Euro

// Rates are the running costs of a vehicle. The model and the driver change
// them a little, see Crew.
type Rates struct {
	LitresPer100Km float64 `json:"litresPer100Km"`
	FuelPerLitre   Money   `json:"fuelPerLitre"`
	TollPerKm      Money   `json:"tollPerKm"`
	WagePerHour    Money   `json:"wagePerHour"`
	UpkeepPerKm    Money   `json:"upkeepPerKm"` // maintenance and tyres
}

// StandardRates are those of a big truck.
var StandardRates = Rates{
	LitresPer100Km: 30,
	FuelPerLitre:   150,
	TollPerKm:      20,
	WagePerHour:    1400,
	UpkeepPerKm:    5,
}

type TripCosts struct {
	Fuel   Money `json:"fuel"`
	Tolls  Money `json:"tolls"`
	Wages  Money `json:"wages"`
	Upkeep Money `json:"upkeep"`

	Dispatcher Money `json:"dispatcher"` // only if one has booked the load
	Service    Money `json:"service"`    // for service trucks after a breakdown, and for others that take what is too heavy
	Fines      Money `json:"fines"`      // because of the weight
	Ferry      Money `json:"ferry,omitempty"`
}

func (c TripCosts) Total() Money {
	return c.Fuel + c.Tolls + c.Wages + c.Upkeep + c.Dispatcher + c.Service + c.Fines + c.Ferry
}

// Factors change what a trip costs. 1 changes nothing.
type Factors struct{ Fuel, Wages, Upkeep float64 }

// CostOf returns what a trip costs. Drivers are paid for everything except
// their daily rest.
func CostOf(r Rates, meters int64, segments []Segment) TripCosts {
	return costOf(r, Factors{1, 1, 1}, meters, segments)
}

func costOf(r Rates, f Factors, meters int64, segments []Segment) TripCosts {
	km := float64(meters) / 1000
	var paid, sea time.Duration
	for i, s := range segments {
		switch {
		case s.Kind == Harbour && i+1 < len(segments) && segments[i+1].Kind == AtSea:
			sea = s.End - s.Start // and then it goes on below
		case s.Kind == AtSea:
			if sea += s.End - s.Start; sea < EURules.DailyRest { // or else it is one, in a cabin
				paid += sea
			}
			sea = 0
		case s.Kind != Rest:
			paid += s.End - s.Start
		}
	}
	return TripCosts{
		Fuel:   cents(km / 100 * r.LitresPer100Km * float64(r.FuelPerLitre) * f.Fuel),
		Tolls:  cents(km * float64(r.TollPerKm)),
		Wages:  cents(paid.Hours() * float64(r.WagePerHour) * f.Wages),
		Upkeep: cents(km * float64(r.UpkeepPerKm) * f.Upkeep),
	}
}

func cents(v float64) Money { return Money(math.Round(v)) }

// Cargo is a kind of freight. Pay is relative to the market rate. Worlds store
// the characters of their cities with these ids, so none may ever disappear.
type Cargo struct {
	ID        string
	Pay       float64
	MinTonnes float64
	MaxTonnes float64
	Places    []PlaceKind // where it is loaded and unloaded
	Trailer   TrailerKind // that it needs, empty for a van
}

// Cargoes are for the normal trailer of a big truck, at any time of the year. Any
// of them can go to any city, so every city needs a place for each. A port or
// railway terminal, an industrial area and a warehouse district are enough.
var Cargoes = []Cargo{
	{"pallets", 1.00, 8, 24, []PlaceKind{Warehouse, Industrial}, Curtain},
	{"beverages", 0.95, 18, 24, []PlaceKind{Warehouse, Market, Industrial}, Curtain},
	{"paper", 0.95, 16, 24, []PlaceKind{Industrial, Warehouse, Port}, Curtain},
	{"furniture", 1.00, 5, 12, []PlaceKind{Warehouse}, Curtain},
	{"food", 1.05, 10, 22, []PlaceKind{Market, Warehouse}, Curtain},
	{"steel", 1.05, 20, 25, []PlaceKind{Industrial}, Curtain},
	{"car_parts", 1.12, 6, 18, []PlaceKind{Industrial, Warehouse}, Curtain},
	{"machinery", 1.20, 8, 24, []PlaceKind{Industrial, Port}, Curtain},
	{"parcels", 1.08, 4, 14, []PlaceKind{Warehouse}, Curtain},
	{"timber", 0.95, 18, 25, []PlaceKind{Industrial, Port, Rail}, Curtain},
}

// SpecialCargoes need a special trailer, at any time of the year. They pay more,
// because there are not many of them, and the trailer costs money, too. No secret
// need is ever one of these, or it would be worth nothing to most companies.
var SpecialCargoes = []Cargo{
	{"frozen_food", 1.60, 10, 22, []PlaceKind{Market, Warehouse}, Reefer},
	{"dairy", 1.60, 12, 22, []PlaceKind{Market, Warehouse}, Reefer},
	{"fish", 1.65, 6, 18, []PlaceKind{Port, Market, Warehouse}, Reefer},
	{"grain", 1.50, 22, 25, []PlaceKind{Port, Rail, Industrial}, Tipper},
	{"coal", 1.50, 22, 25, []PlaceKind{Industrial, Port, Rail}, Tipper},
	{"sand", 1.45, 22, 25, []PlaceKind{Industrial, Port, Rail}, Tipper},
	{"containers", 1.50, 10, 25, []PlaceKind{Port, Rail}, Container},
	{"sea_goods", 1.50, 12, 25, []PlaceKind{Port, Rail}, Container},
}

// SeasonalCargoes are for big trucks, too, but there are only some in the season
// in which they are wanted. No character ever needs one, or a city would be
// poor in one season only.
var SeasonalCargoes = []Cargo{
	{"building_material", 0.95, 20, 25, []PlaceKind{Industrial, Port, Rail}, Curtain},
	{"plants", 1.05, 4, 14, []PlaceKind{Market, Warehouse}, Curtain},
	{"cooled_food", 1.55, 10, 20, []PlaceKind{Market, Warehouse}, Reefer},
	{"potatoes", 1.00, 20, 25, []PlaceKind{Market, Warehouse}, Curtain},
	{"salt", 1.45, 20, 25, []PlaceKind{Industrial, Port, Rail}, Tipper},
	{"heating_material", 1.45, 18, 25, []PlaceKind{Industrial, Port, Rail}, Tipper},
}

// CargoByID returns a cargo that exists, for any type of vehicle.
func CargoByID(id string) Cargo {
	is := func(c Cargo) bool { return c.ID == id }
	for _, list := range [][]Cargo{Cargoes, SpecialCargoes, SeasonalCargoes} {
		if i := slices.IndexFunc(list, is); i >= 0 {
			return list[i]
		}
	}
	for _, c := range []Cargo{Boxes, SightLoad} {
		if c.ID == id {
			return c
		}
	}
	return SmallCargoes[slices.IndexFunc(SmallCargoes, is)]
}

// Offer is freight that somebody wants moved. Times are game time from now.
type Offer struct {
	Cargo   string
	Tonnes  float64
	Reward  Money
	OpenFor time.Duration // how long it stays on the market
	DueIn   time.Duration // latest delivery that is paid in full
}

const (
	payPerKm      = 160     // cents, before cargo and luck
	payPerLoad    = 6_000   // cents, so that short trips are worth loading for
	payStep       = 5 * 100 // cents, rewards are round numbers
	minLuck       = 0.85    // no two customers pay the same
	maxLuck       = 1.25
	latePerHour   = 5  // percent of the reward per started game hour
	latestPenalty = 50 // percent

	// ShortDrive is the time that a customer allows for the way from another
	// place in the same city. The longest one between the start cities' places
	// takes about 50 minutes.
	ShortDrive = time.Hour
)

// NewOffer invents freight for a big truck, see VehicleType.
func NewOffer(rng *rand.Rand, r HoursRules, c Cargo, pay float64, meters int64, w Leg) Offer {
	return Truck.NewOffer(rng, r, c, pay, meters, w)
}

// SafeOffer is like NewOffer, but it pays clearly more than the trip costs a
// rested driver who stands there already, however poor the city is.
func SafeOffer(rng *rand.Rand, r HoursRules, now Rates, c Cargo, pay float64, meters int64, w Leg) Offer {
	o := NewOffer(rng, r, c, pay, meters, w)
	segments, _ := PlanTrip(r, DriverHours{}, w)
	costs := CostOf(now, meters, segments)
	if w.Sea != nil {
		costs.Ferry = w.Sea.Fare
	}
	least := costs.Total() * 4 / 3
	o.Reward = max(o.Reward, (least+payStep-1)/payStep*payStep)
	return o
}

// WithoutTolls is the same offer on a road without tolls for trucks. The pay of the market has the
// usual tolls in it, so this one pays less, and the work is worth as much as elsewhere. An admin may
// have changed the pay of everything, 1 is usual.
func (o Offer) WithoutTolls(meters int64, pay float64) Offer {
	tolls := cents(float64(meters) / 1000 * float64(StandardRates.TollPerKm) * pay)
	o.Reward = max((o.Reward-tolls+payStep/2)/payStep, 1) * payStep
	return o
}

// Payment returns what the customer pays for a delivery that is late by the
// given game time. Zero or less means on time.
func Payment(reward Money, late time.Duration) Money {
	if late <= 0 {
		return reward
	}
	hours := int64((late + time.Hour - 1) / time.Hour)
	return reward - reward*Money(min(hours*latePerHour, latestPenalty))/100
}
