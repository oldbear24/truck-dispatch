// Package catalogue knows what can be put on a vehicle. The list comes from the
// web client, which also draws everything, see web/src/garage/catalogue. A test
// there fails when the file here is old. The rules are those of rules.ts.
package catalogue

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
)

//go:embed catalogue.json
var file []byte

type slot struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	IsNeeded bool   `json:"isNeeded"`
}

// Part is something that can be put on a vehicle.
type Part struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	Slots    []string `json:"slots"` // where it can be put
	Fits     []string `json:"fits"`  // models
	Excludes []string `json:"excludes"`
}

// Model is a vehicle as it leaves the factory.
type Model struct {
	ID       string            `json:"id"`
	Name     string            `json:"name"`
	Kind     string            `json:"kind"`
	Paint    map[string]string `json:"paint"`
	Standard map[string]string `json:"standard"` // slot to part
}

var all = func() (c struct {
	Slots  []slot  `json:"slots"`
	Parts  []Part  `json:"parts"`
	Models []Model `json:"models"`
}) {
	if err := json.Unmarshal(file, &c); err != nil {
		panic("catalogue.json: " + err.Error()) // every test would fail
	}
	return c
}()

// Parts are all of them, also those for trailers.
func Parts() []Part { return slices.Clone(all.Parts) }

// ModelByID returns a model that exists.
func ModelByID(id string) Model {
	return all.Models[slices.IndexFunc(all.Models, func(m Model) bool { return m.ID == id })]
}

func partByID(id string) (Part, bool) {
	i := slices.IndexFunc(all.Parts, func(p Part) bool { return p.ID == id })
	if i < 0 {
		return Part{}, false
	}
	return all.Parts[i], true
}

// Look is what differs from the standard of a model. A part of null means that
// the place is empty although the standard has something there.
type Look struct {
	Parts map[string]*string `json:"parts"` // by slot
	Paint map[string]string  `json:"paint"` // "main", "second" and "rims", as #rrggbb
	Sign  string             `json:"sign"`  // on the mudguards, empty for none
}

// Whole returns the look with empty lists instead of missing ones, which is
// easier to read for a browser.
func (l Look) Whole() Look {
	if l.Parts == nil {
		l.Parts = map[string]*string{}
	}
	if l.Paint == nil {
		l.Paint = map[string]string{}
	}
	return l
}

// Fitted returns the parts on a vehicle, by slot.
func (m Model) Fitted(l Look) map[string]string {
	fitted := map[string]string{}
	for slot, id := range m.Standard {
		fitted[slot] = id
	}
	for slot, id := range l.Parts {
		if id == nil {
			delete(fitted, slot)
		} else {
			fitted[slot] = *id
		}
	}
	return fitted
}

// Colours returns the paint of a vehicle.
func (m Model) Colours(l Look) map[string]string {
	colours := map[string]string{}
	for where, colour := range m.Paint {
		colours[where] = colour
	}
	for where, colour := range l.Paint {
		colours[where] = colour
	}
	return colours
}

// has reports whether a model has a slot at all.
func (m Model) has(slot string) bool {
	return slices.ContainsFunc(all.Parts, func(p Part) bool { return slices.Contains(p.Slots, slot) && slices.Contains(p.Fits, m.ID) })
}

var colour = regexp.MustCompile(`^#[0-9a-f]{6}$`)

// Clean checks the parts and the paint of a look, and returns it with only what
// differs from the standard. The error is a sentence for the player.
func (m Model) Clean(l Look) (Look, error) {
	fitted := m.Fitted(l)
	var parts []Part
	for _, s := range all.Slots { // in this order, so that the same mistake always gets the same answer
		id, isFull := fitted[s.ID]
		if !isFull {
			if s.IsNeeded && m.has(s.ID) {
				return Look{}, fmt.Errorf("the vehicle needs something here: %s", s.Name)
			}
			continue
		}
		p, known := partByID(id)
		if !known || !slices.Contains(p.Slots, s.ID) || !slices.Contains(p.Fits, m.ID) {
			return Look{}, fmt.Errorf("this part does not fit there: %.40q", id)
		}
		for _, other := range parts {
			if slices.Contains(p.Excludes, other.ID) || slices.Contains(other.Excludes, p.ID) {
				return Look{}, fmt.Errorf("these two parts cannot be on the same vehicle: %s and %s", other.Name, p.Name)
			}
		}
		parts = append(parts, p)
	}
	clean := Look{Parts: map[string]*string{}, Paint: map[string]string{}, Sign: l.Sign}
	for place, id := range l.Parts {
		if !slices.ContainsFunc(all.Slots, func(s slot) bool { return s.ID == place }) {
			return Look{}, fmt.Errorf("there is no such place on a vehicle: %.40q", place)
		}
		standard, isThere := m.Standard[place]
		if id == nil && isThere || id != nil && (!isThere || *id != standard) {
			clean.Parts[place] = id
		}
	}
	for where, c := range l.Paint {
		standard, known := m.Paint[where]
		if !known || !colour.MatchString(c) {
			return Look{}, fmt.Errorf("a colour is written like #5fa23f, for main, second or rims")
		}
		if c != standard {
			clean.Paint[where] = c
		}
	}
	return clean, nil
}
