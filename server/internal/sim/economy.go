package sim

import (
	"math"
	"math/rand/v2"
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

// Rates are the running costs of a truck. They become regional and depend on
// the truck in later milestones.
type Rates struct {
	LitresPer100Km float64
	FuelPerLitre   Money
	TollPerKm      Money
	WagePerHour    Money
	UpkeepPerKm    Money // maintenance and tyres
}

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
}

func (c TripCosts) Total() Money { return c.Fuel + c.Tolls + c.Wages + c.Upkeep }

// CostOf returns what a trip costs. Drivers are paid for everything except
// their daily rest.
func CostOf(r Rates, meters int64, segments []Segment) TripCosts {
	km := float64(meters) / 1000
	var paid time.Duration
	for _, s := range segments {
		if s.Kind != Rest {
			paid += s.End - s.Start
		}
	}
	return TripCosts{
		Fuel:   cents(km / 100 * r.LitresPer100Km * float64(r.FuelPerLitre)),
		Tolls:  cents(km * float64(r.TollPerKm)),
		Wages:  cents(paid.Hours() * float64(r.WagePerHour)),
		Upkeep: cents(km * float64(r.UpkeepPerKm)),
	}
}

func cents(v float64) Money { return Money(math.Round(v)) }

// Cargo is a kind of freight. Pay is relative to the market rate. Worlds store
// the characters of their cities with these ids, so none may ever disappear.
type Cargo struct {
	ID        string
	Pay       float64
	MinTonnes int
	MaxTonnes int
}

var Cargoes = []Cargo{
	{"pallets", 1.00, 8, 24},
	{"beverages", 0.95, 18, 24},
	{"paper", 0.95, 16, 24},
	{"furniture", 1.00, 5, 12},
	{"food", 1.05, 10, 22},
	{"steel", 1.05, 20, 25},
	{"car_parts", 1.12, 6, 18},
	{"machinery", 1.20, 8, 24},
	{"parcels", 1.08, 4, 14},
	{"grain", 0.95, 22, 25},
	{"timber", 0.95, 18, 25},
	{"containers", 1.10, 10, 25},
}

// Offer is freight that somebody wants moved. Times are game time from now.
type Offer struct {
	Cargo   string
	Tonnes  int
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
)

// NewOffer invents an offer for a route. Pay is relative to the usual rate. A
// rested driver who leaves at the last moment still arrives in time.
func NewOffer(rng *rand.Rand, r HoursRules, c Cargo, pay float64, meters int64, w TripWork) Offer {
	luck := minLuck + (maxLuck-minLuck)*rng.Float64()
	reward := (float64(meters)/1000*payPerKm + payPerLoad) * c.Pay * pay * luck

	segments, _ := PlanTrip(r, DriverHours{}, w)
	needed := segments[len(segments)-1].End
	open := time.Duration(12+rng.IntN(37)) * time.Hour
	slack := time.Duration(2+rng.IntN(11)) * time.Hour
	return Offer{
		Cargo:   c.ID,
		Tonnes:  c.MinTonnes + rng.IntN(c.MaxTonnes-c.MinTonnes+1),
		Reward:  Money(math.Round(reward/payStep)) * payStep,
		OpenFor: open,
		DueIn:   open + needed + slack,
	}
}

// SafeOffer is like NewOffer, but it pays clearly more than the trip costs a
// rested driver, however poor the city is.
func SafeOffer(rng *rand.Rand, r HoursRules, c Cargo, pay float64, meters int64, w TripWork) Offer {
	o := NewOffer(rng, r, c, pay, meters, w)
	segments, _ := PlanTrip(r, DriverHours{}, w)
	least := CostOf(StandardRates, meters, segments).Total() * 4 / 3
	o.Reward = max(o.Reward, (least+payStep-1)/payStep*payStep)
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
