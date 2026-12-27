package sim

import (
	"math/rand/v2"
	"slices"
)

// Character says what a city's market is like. It stays the same for a long
// time, and players find it out by driving. The rules take characters as
// arguments, so a city can get another one later.
type Character struct {
	Sends []string // cargo that starts here, the most common first
	Needs []string // cargo that comes here more often than to other cities
	Loads int      // how many offers are open when nobody takes any
	Pay   float64  // what customers here pay, relative to the usual rate
}

// Ordinary is the character of a city that nobody has described yet.
var Ordinary = Character{Sends: []string{"pallets", "food", "furniture"}, Loads: 5, Pay: 1}

// Place is a city that freight can go to.
type Place struct {
	ID string
	Character
}

const (
	needWeight    = 8    // how much more often a cargo goes to a city that needs it
	restockChance = 0.15 // for every missing offer in every game hour
	hardship      = 0.4  // how much of a poor next load the customer pays in advance
)

// Restock returns how many new offers a city gets in one game hour. A market
// opens with all of them. Later, new ones come one by one.
func Restock(rng *rand.Rand, c Character, open int) int {
	if open == 0 {
		return c.Loads
	}
	n := 0
	for range c.Loads - open {
		if rng.Float64() < restockChance {
			n++
		}
	}
	return n
}

// PickLoad decides which cargo a city sends out next, and to which of the
// places. There must be at least one, and not the city itself.
func PickLoad(rng *rand.Rand, from Character, places []Place) (Cargo, Place) {
	cargo := from.Sends[pick(rng, len(from.Sends), func(i int) int { return len(from.Sends) - i })]
	to := places[pick(rng, len(places), func(i int) int {
		if slices.Contains(places[i].Needs, cargo) {
			return needWeight
		}
		return 1
	})]
	return Cargoes[slices.IndexFunc(Cargoes, func(c Cargo) bool { return c.ID == cargo })], to
}

// pick returns one of n indexes by weight.
func pick(rng *rand.Rand, n int, weight func(int) int) int {
	total := 0
	for i := range n {
		total += weight(i)
	}
	i := 0
	for at := rng.IntN(total) - weight(0); at >= 0; at -= weight(i) {
		i++
	}
	return i
}

// PayFactor returns what a load between two cities pays, relative to the usual
// rate. Few drivers want to go where they wait for a good next load, so those
// customers pay more. It makes up for only a part of the trouble, because
// otherwise it would not matter where a truck ends up.
func PayFactor(from, to Character) float64 {
	return from.Pay * (1 + hardship*(1-to.onward()/Ordinary.onward()))
}

// onward is what the best of the usual offers in a city pays, relative to the
// usual rate.
func (c Character) onward() float64 {
	n := float64(c.Loads)
	return c.Pay * (minLuck + (maxLuck-minLuck)*n/(n+1)) // the expected maximum of n equal chances
}
