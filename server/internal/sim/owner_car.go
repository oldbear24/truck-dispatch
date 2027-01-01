package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// The small car of the owner of a company. It is for fun: nothing in the game needs it, and it earns hardly anything.
// Each trip pays for its fuel and for a bit of wear, so nobody has to look after a tank or parts.

// CarModel is one of them.
type CarModel struct {
	ID     string
	Price  Money
	Litres float64 // for 100 km
	Wear   float64 // cents for each km, for tyres and service
}

// CarModels are all that a dealer has.
var CarModels = []CarModel{
	{"ladybird", 6_500 * Euro, 5.4, 5},
	{"sparrow", 9_000 * Euro, 6.3, 4},
	{"badger", 12_000 * Euro, 7.6, 4.5},
}

const (
	CarLook   = 250 * Euro // for other colours
	CarSees   = 1_500      // metres from where it stands, that is close enough to have seen something
	CarQuotes = 6          // questions in one real minute
	QuoteLast = 10 * time.Minute

	leastUsedCar = 3_000 * Euro

	CarJobs     = 3             // that wait at the same time
	CarJobsStay = 6 * time.Hour // of the game
	CarJobNear  = 15_000        // metres as the crow flies between start and goal, at least
	CarJobFar   = 110_000       // and at most
	carDealer   = 0.88          // what he pays, as a share of its worth
)

// CarByID returns a model.
func CarByID(id string) (CarModel, bool) {
	i := slices.IndexFunc(CarModels, func(m CarModel) bool { return m.ID == id })
	if i < 0 {
		return CarModel{}, false
	}
	return CarModels[i], true
}

// Costs is what some metres cost: fuel for the price of a litre, and wear. Both in whole cents.
func (m CarModel) Costs(meters int64, litre Money) (fuel, wear Money) {
	km := float64(meters) / 1000
	return cents(km / 100 * m.Litres * float64(litre)), cents(km * m.Wear)
}

// worth is what somebody pays for one with so many years and kilometres.
func (m CarModel) worth(years float64, meters int64) float64 {
	return float64(m.Price) * 0.82 * math.Pow(0.91, years) * math.Pow(0.93, float64(meters)/20_000_000)
}

// Value is what the dealer pays for it, and never more than it has cost.
func (m CarModel) Value(paid Money, beforeYears int, years float64, meters int64) Money {
	return min(Money(m.worth(float64(beforeYears)+years, meters)*carDealer), paid*9/10) / valueStep * valueStep
}

// UsedCar is one that a dealer has for a few days.
type UsedCar struct {
	Model  CarModel
	Price  Money
	Years  int
	Meters int64
}

// NewUsedCar invents one.
func NewUsedCar(rng *rand.Rand) UsedCar {
	c := UsedCar{Model: CarModels[rng.IntN(len(CarModels))], Years: 3 + rng.IntN(9)}
	c.Meters = int64(c.Years) * int64(9_000+rng.IntN(11_000)) * 1000
	c.Price = max(Money(c.Model.worth(float64(c.Years), c.Meters)*(1.02+0.12*rng.Float64())), leastUsedCar) / valueStep * valueStep
	return c
}

// CarJobPay is what a small job brings over some metres as the crow flies. It pays for the way and leaves about half of
// what a van earns in the same time, see TestSmallJobsPayLittle.
func CarJobPay(rng *rand.Rand, meters float64) Money {
	km := meters / 1000 * 1.3 // on the road
	return Money(math.Round(2+km*(0.24+0.03*rng.Float64()))) * Euro
}
