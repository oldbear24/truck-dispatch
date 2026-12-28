package sim

import "time"

// The first trip of a new company can be a short training trip with its truck: a
// few boxes for a customer in the next street, see docs/STORY.md. Everything
// about it is real, only small and quick, so that a new player has delivered
// something after about 3 real minutes.
var (
	Boxes = Cargo{"boxes", 1, 0.3, 0.3, []PlaceKind{Customer}, Curtain}

	// TrainingLoad waits until the company has finished a trip. He has waited
	// for so long that nobody can be late, either.
	TrainingLoad = Offer{Cargo: Boxes.ID, Tonnes: Boxes.MinTonnes, Reward: 120 * Euro, OpenFor: tenYears, DueIn: tenYears}
)

const (
	// TrainingHandling is how long it takes to load the boxes, and again to
	// unload them. The drive takes about as long as one of both.
	TrainingHandling = 4 * time.Minute

	tenYears = 10 * 365 * 24 * time.Hour // of game time
)
