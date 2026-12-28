package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// Some loads are heavier than a truck may carry. They pay more, and nobody has to
// take them. If the police weighs the truck, that costs a fine, and another truck
// has to take what is too much. The numbers follow from the simulation in
// business_test.go: somebody who never thinks of the weight earns as much as
// somebody who takes no heavy load, and only who looks at the risk of each one earns
// a little more. Whoever wants every load to be too heavy earns much less.

const (
	// MaxTonnes is what a truck may carry, with any trailer.
	MaxTonnes = 25
	// MostTonnes is what customers dare to load.
	MostTonnes = 30
	// TruckTonnes is what a truck weighs with its trailer and nothing on it. So the
	// scale of the police shows at most 40 t if everything is all right.
	TruckTonnes = 15

	// heavyOften is how many of the loads are too heavy that can be, because of their
	// cargo. That makes about 1 of 12 of all loads. They come on top of the others.
	heavyOften = 0.25
	// heavyBonus is what the customer pays on top of the real weight.
	heavyBonus = 0.03

	// FinePerTonne is for each tonne above the limit.
	FinePerTonne = 80 * Euro
	// CheckTakes is how long every truck waits that comes by a check, in game time.
	CheckTakes = 10 * time.Minute

	// checkEvery is how far a truck drives from one check to the next on average. So
	// about 1 of 6 trips meets one.
	checkEvery = 2_000_000 // metres
)

// The other truck that takes what is too much. The driver asks like after a
// breakdown, and without an answer the cheap one comes.
var (
	QuickHelp = ServiceTruck{"quick", 45 * time.Minute, 220 * Euro}
	CheapHelp = ServiceTruck{"cheap", 180 * time.Minute, 110 * Euro}
)

// heavyCargo can be too heavy. The rest fills a trailer before it gets there.
var heavyCargo = []string{"steel", "timber", "beverages", "paper", "grain", "coal", "sand", "salt", "containers"}

// Overload makes some of the offers too heavy, if their cargo can be that. They
// pay for their real weight and a bonus.
func Overload(rng *rand.Rand, o Offer) Offer {
	if !CanBeTooHeavy(o.Cargo) || rng.Float64() >= heavyOften {
		return o
	}
	return o.With(float64(MaxTonnes + 1 + rng.IntN(MostTonnes-MaxTonnes)))
}

// With returns an offer with another weight. Up to the limit, that does not change
// the pay.
func (o Offer) With(tonnes float64) Offer {
	if o.Tonnes = tonnes; TooHeavy(tonnes) > 0 {
		o.Reward = Money(math.Round(float64(o.Reward)*tonnes/MaxTonnes*(1+heavyBonus)/payStep)) * payStep
	}
	return o
}

// CanBeTooHeavy reports whether there are such loads of a cargo.
func CanBeTooHeavy(cargo string) bool { return slices.Contains(heavyCargo, cargo) }

// MarketOffer is like NewOffer, but some loads are too heavy.
func MarketOffer(rng *rand.Rand, r HoursRules, c Cargo, pay float64, meters int64, w Leg) Offer {
	return Overload(rng, NewOffer(rng, r, c, pay, meters, w))
}

// TooHeavy returns by how many tonnes a load is above the limit, 0 for most.
func TooHeavy(tonnes float64) float64 { return max(tonnes-MaxTonnes, 0) }

// Fine is what the police wants for a load.
func Fine(tonnes float64) Money { return cents(math.Ceil(TooHeavy(tonnes)) * float64(FinePerTonne)) }

// CheckChance is how likely a truck is weighed on a road with a load, between 0
// and 1. It follows only from the length of the road and never from the checks
// that stand there, so it tells nobody where one is.
func CheckChance(meters int64) float64 { return 1 - math.Exp(-float64(meters)/checkEvery) }

// CheckHours is how long a check stays at a place, in game hours, at least and at
// most.
var CheckHours = [2]int{3, 8}

// ChecksAtOnce is how many there have to be in the world at a time, so that trucks
// meet as many as the plan says: one every so many kilometres. A trip is so many
// metres long on average, and that is how likely it passes a check that stands
// somewhere.
func ChecksAtOnce(meters, passes float64) float64 {
	const fewest, most = 0.1, 20
	if meters <= 0 || passes <= 0 {
		return 1 // no road is known yet
	}
	return min(max(meters/checkEvery/passes, fewest), most)
}
