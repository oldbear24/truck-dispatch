package places

import (
	_ "embed"
	"encoding/json"
	"slices"
)

// ToSee is something that the owner of a company can look at with his small car: a castle, a lake, a mountain or a race
// track. Its point lies on a road.
type ToSee struct {
	ID        string  `json:"id"` // stored, so it never changes. A place that turns out to be wrong gets a new one.
	Name      string  `json:"name"`
	Kind      string  `json:"kind"`
	Lon       float64 `json:"lon"`
	Lat       float64 `json:"lat"`
	IsSpecial bool    `json:"isSpecial"` // it is one of Sights, too, with the same id
}

// Derived from OpenStreetMap (ODbL), like the roads.
//
//go:embed seen.json
var seenFile []byte

var toSee = func() (list []ToSee) {
	if err := json.Unmarshal(seenFile, &list); err != nil {
		panic("seen.json: " + err.Error()) // every test would fail
	}
	return list
}()

// AllToSee returns all of them.
func AllToSee() []ToSee { return slices.Clone(toSee) }
