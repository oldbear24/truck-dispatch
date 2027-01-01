package sim

import "slices"

// PlaceKind is what a place in a city is made for.
type PlaceKind string

const (
	Port       PlaceKind = "port" // for ships, on the sea or on a river
	Rail       PlaceKind = "rail" // moves containers and bulk between trains and trucks
	Industrial PlaceKind = "industrial"
	Warehouse  PlaceKind = "warehouse"
	Market     PlaceKind = "market"   // wholesale, mostly food
	Town       PlaceKind = "town"     // shops in a small town near the city, only for vans
	Customer   PlaceKind = "customer" // only for the training trip
	Airport    PlaceKind = "airport"  // only for own planes, see Plane
)

// PlaceKinds are all of them.
var PlaceKinds = []PlaceKind{Port, Rail, Industrial, Warehouse, Market, Town, Customer, Sight}

// Place is where vehicles load and unload.
type Place struct {
	ID   string
	Kind PlaceKind
}

// Road is a way for freight from a place in one city to a place in another.
type Road struct {
	From, To Place
	City     string // where it leads
}

// Suits reports whether a cargo can be loaded or unloaded at a kind of place.
func (c Cargo) Suits(k PlaceKind) bool { return slices.Contains(c.Places, k) }

// Carries reports whether a cargo can go from one place to another.
func (c Cargo) Carries(from, to Place) bool {
	if !c.Suits(from.Kind) || !c.Suits(to.Kind) {
		return false
	}
	switch c.ID {
	case "fish": // straight from the boats
		return from.Kind == Port && to.Kind != Port
	case "sea_goods": // on a ship before or after that
		return from.Kind == Port || to.Kind == Port
	}
	return true
}

// Sort puts the places of a city in order: first the one where most of its
// freight starts. It needs only what everybody may know, so an order that
// follows from it does not tell anything about the market.
func (f Flavour) Sort(places []Place) []Place {
	share := map[string]float64{}
	for i, id := range f.Sends {
		var suitable []string
		for _, p := range places {
			if CargoByID(id).Suits(p.Kind) {
				suitable = append(suitable, p.ID)
			}
		}
		for _, p := range suitable {
			share[p] += float64(f.weight(i)) / float64(len(suitable))
		}
	}
	sorted := slices.Clone(places)
	slices.SortStableFunc(sorted, func(a, b Place) int {
		switch {
		case share[a.ID] > share[b.ID]:
			return -1
		case share[a.ID] < share[b.ID]:
			return 1
		}
		return 0
	})
	return sorted
}
