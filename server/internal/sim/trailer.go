package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// TrailerKind says what a trailer can carry. Every cargo for a big truck needs
// one kind, and no other will do.
type TrailerKind string

const (
	Curtain   TrailerKind = "curtain" // the normal one, which every truck comes with
	Reefer    TrailerKind = "reefer"
	Tipper    TrailerKind = "tipper"
	Container TrailerKind = "container"
)

// Trailer is what the dealer has of a kind.
type Trailer struct {
	Kind      TrailerKind
	Price     Money
	Terms     Lease
	ExtraFuel float64 // what it burns itself, as a share of what the truck needs
}

// Trailers are all of them, the normal one first. The numbers follow from the
// simulation in business_test.go. A special trailer is worth it for somebody who
// looks for its loads, but another truck lets a company grow faster. So it is for
// those that have some trucks already. A container trailer brings the least, but it
// cannot be cheaper: for 14,000 EUR, or 3,500 EUR and 150 EUR every 7 days, ten
// trucks came sooner for a simple player who took it first.
var Trailers = []Trailer{
	{Kind: Curtain, Price: 12_000 * Euro, Terms: Lease{3_000 * Euro, 120 * Euro, 7}},
	{Kind: Reefer, Price: 26_000 * Euro, Terms: Lease{6_500 * Euro, 290 * Euro, 7}, ExtraFuel: 0.05},
	{Kind: Tipper, Price: 19_000 * Euro, Terms: Lease{5_000 * Euro, 210 * Euro, 7}},
	{Kind: Container, Price: 18_000 * Euro, Terms: Lease{5_000 * Euro, 200 * Euro, 7}},
}

const (
	// SwapTime is how long it takes to leave one trailer and take another one, in
	// game time.
	SwapTime = 30 * time.Minute

	// What a trailer loses, like the models. Nobody counts its kilometres.
	trailerFirstLoss, trailerYearLoss = 0.10, 0.08
)

// TrailerOf returns the trailer of a kind that exists.
func TrailerOf(k TrailerKind) Trailer {
	return Trailers[slices.IndexFunc(Trailers, func(t Trailer) bool { return t.Kind == k })]
}

// Value is what the dealer pays for a trailer that a company has bought.
func (t Trailer) Value(paid Money, age time.Duration) Money {
	years := max(float64(age)/float64(GameYear), 0)
	return Money(float64(paid)*(1-trailerFirstLoss)*math.Pow(1-trailerYearLoss, years)) / valueStep * valueStep
}

// Split separates what a normal trailer carries from what needs a special one.
func Split(cargo []string) (normal, special []string) {
	for _, id := range cargo {
		if CargoByID(id).Trailer == Curtain {
			normal = append(normal, id)
		} else {
			special = append(special, id)
		}
	}
	return normal, special
}

// SpecialLoads is how many loads for special trailers a city has when nobody
// takes any. They come on top of the others, so nobody loses anything who has no
// such trailer.
func (c Character) SpecialLoads() int { return (c.Loads + 2) / specialShare }

const specialShare = 3 // normal loads for each special one, about

// RestockSpecial returns how many new ones a city gets in one game hour. Unlike
// the others, they are never all replaced at once: a company with only one normal
// truck can always work, and nobody should wait at the same ramp for the next load
// of coal.
func RestockSpecial(rng *rand.Rand, c Character, open int) (n int) {
	for range c.SpecialLoads() - open {
		if rng.Float64() < restockChance {
			n++
		}
	}
	return n
}
