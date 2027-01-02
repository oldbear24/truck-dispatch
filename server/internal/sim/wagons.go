package sim

import (
	"slices"
	"time"
)

// Each load on a train needs the right wagon. It comes with the trip, and its rent is in the price. Whoever
// has wagons of his own saves that rent. They are used by themselves, stand at the other end then, and go
// back with the next load of their kind.

// WagonKind is stored in the database, so none may ever disappear.
type WagonKind string

const (
	ClosedWagon    WagonKind = "closed"
	OpenWagon      WagonKind = "open"
	ContainerWagon WagonKind = "container"
	CooledWagon    WagonKind = "cooled"
)

// Wagon is what the dealer has of a kind.
type Wagon struct {
	Kind  WagonKind
	Price Money
	Saves Money // with each trip with a load on it
}

// Wagons are all kinds. Each pays for itself after 200 trips, which are about ten weeks if it is used well.
// A whole train of them leaves at most 15% more, see wagons_test.go.
var Wagons = []Wagon{
	{ClosedWagon, 2_400 * Euro, 12 * Euro},
	{OpenWagon, 2_400 * Euro, 12 * Euro},
	{ContainerWagon, 2_000 * Euro, 10 * Euro},
	{CooledWagon, 4_000 * Euro, 20 * Euro},
}

// MostWagons is how many a company can have on a line. More would only stand around.
const MostWagons = 120

// WagonByKind returns what the dealer has of a kind.
func WagonByKind(kind WagonKind) (Wagon, bool) {
	i := slices.IndexFunc(Wagons, func(w Wagon) bool { return w.Kind == kind })
	if i < 0 {
		return Wagon{}, false
	}
	return Wagons[i], true
}

// PaysAfter is after how many trips it has paid for itself.
func (w Wagon) PaysAfter() int { return int((w.Price + w.Saves - 1) / w.Saves) }

// PaysWithin is how long that takes in game time, if it is used on every trip of a usual train, whose player
// looks in some times a day. Measured with TestAYearOnTheLines.
func (w Wagon) PaysWithin() time.Duration {
	const tripsADay = 2.9 / DefaultSpeed
	return time.Duration(float64(w.PaysAfter()) / tripsADay * float64(24*time.Hour))
}

// Value is what the dealer pays for one.
func (w Wagon) Value(paid Money, age time.Duration) Money { return carrierLoss.Value(paid, age, 0) }

// WagonFor is the kind that a cargo needs on a train.
func WagonFor(c Cargo) WagonKind {
	switch c.Trailer {
	case Tipper:
		return OpenWagon
	case Container:
		return ContainerWagon
	case Reefer:
		return CooledWagon
	}
	switch c.ID {
	case "steel", "timber", "machinery", "building_material":
		return OpenWagon
	}
	return ClosedWagon
}

// trainGoods are all that go by train: the normal ones, and some that need a special trailer on the road.
var trainGoods = append(slices.Clone(Cargoes), express("grain", "coal", "sand", "containers", "sea_goods", "frozen_food", "dairy", "fish")...)
