package sim

import (
	"math"
	"math/rand/v2"
	"time"
)

// A sight is a beautiful place near a city, where no truck gets to. Now and then somebody
// there needs something, and a van brings it. The usual market knows nothing about them:
// no usual cargo suits their kind of place.
const Sight PlaceKind = "special"

// SightLoad is the cargo for all of them. What it is in each place is a text, see
// story.Sights.
var SightLoad = Cargo{"special", 1, 0.05, 0.5, []PlaceKind{Sight}, ""}

const (
	// SightLoadStays is how long it waits, in game time: one real day at the usual speed.
	SightLoadStays = 4 * 24 * time.Hour

	// Somebody who drives there and back earns as much in an hour as with usual loads for
	// vans, and a bit more. The test says how much that is.
	sightPerHour, sightPerKm = 3_700, 18 // cents
	sightLuck                = 0.1
)

// In game time: one or two real days, and up to half a real day in the beginning.
var (
	sightRests  = [2]time.Duration{4 * 24 * time.Hour, 8 * 24 * time.Hour}
	sightBegins = [2]time.Duration{0, 2 * 24 * time.Hour}
)

// NextSightLoad says how long a sight needs nothing after its last load, or before the
// first one.
func NextSightLoad(rng *rand.Rand, isFirst bool) time.Duration {
	times := sightRests
	if isFirst {
		times = sightBegins
	}
	return times[0] + time.Duration(rng.Float64()*float64(times[1]-times[0]))
}

// NewSightOffer invents a load for a sight. Nothing ever waits there, so the customer pays
// for the way back, too, as if it was another part of the same way.
func NewSightOffer(rng *rand.Rand, r HoursRules, pay float64, meters int64, w Leg) Offer {
	o := Van.NewOffer(rng, r, SightLoad, pay, meters, w)
	reward := sightPerHour*(w.Load+2*w.Drive+w.Unload).Hours() + sightPerKm*2*float64(meters)/1000
	reward *= pay * (1 - sightLuck + 2*sightLuck*rng.Float64())
	o.Reward = Money(math.Round(reward/float64(Van.payStep))) * Van.payStep
	o.DueIn += SightLoadStays - o.OpenFor
	o.OpenFor = SightLoadStays
	return o
}
