package catalogue

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"maps"
	"slices"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What can stand in the home of a player comes from web/src/home/decor in the same way.

//go:embed home.json
var homeFile []byte

type homePlace struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	IsNeeded bool   `json:"isNeeded"` // it cannot be empty
}

type homeThing struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Price int64  `json:"price"`           // whole euros. What every home has costs nothing.
	Level int    `json:"level,omitempty"` // of what it does, 0 for nothing, see sim.HomeHelp
}

var home = func() (c struct {
	Places []homePlace `json:"places"`
	Items  []homeThing `json:"items"`
}) {
	if err := json.Unmarshal(homeFile, &c); err != nil {
		panic("home.json: " + err.Error()) // every test would fail
	}
	return c
}()

// HomeLook says what stands in each place of a home, as YardLook does for a yard.
type HomeLook map[string]string

// CleanHome checks the look of a home, and returns it with only what differs from the
// beginning. The error is a sentence for the player.
func CleanHome(look HomeLook) (HomeLook, error) {
	clean := HomeLook{}
	for _, slot := range slices.Sorted(maps.Keys(look)) { // so that the same mistake always gets the same answer
		i := slices.IndexFunc(home.Places, func(p homePlace) bool { return p.ID == slot })
		if i < 0 {
			return nil, fmt.Errorf("there is no such place in this home: %.40q", slot)
		}
		p := home.Places[i]
		thing, ok := homeThingByID(look[slot])
		if !ok || thing.Kind != p.Kind {
			return nil, fmt.Errorf("this does not fit there: %.40q", look[slot])
		}
		if !p.IsNeeded || thing.ID != firstOf(p.Kind) {
			clean[slot] = thing.ID
		}
	}
	return clean, nil
}

// firstOf is what a needed place has from the beginning.
func firstOf(kind string) string {
	i := slices.IndexFunc(home.Items, func(x homeThing) bool { return x.Kind == kind && x.Price == 0 })
	if i < 0 {
		return ""
	}
	return home.Items[i].ID
}

func homeThingByID(id string) (homeThing, bool) {
	i := slices.IndexFunc(home.Items, func(x homeThing) bool { return x.ID == id })
	if i < 0 {
		return homeThing{}, false
	}
	return home.Items[i], true
}

// Buy returns what a clean look costs in whole euros for somebody who has bought some
// things already, and what he has afterwards, as for a yard.
func (l HomeLook) Buy(owned map[string]int) (euros int64, has map[string]int) {
	return buy(l, owned, func(id string) int64 { thing, _ := homeThingByID(id); return thing.Price })
}

// Help returns what the things do that stand in a home. What is put away does nothing.
func (l HomeLook) Help() (h sim.HomeHelp) {
	for _, id := range l {
		thing, _ := homeThingByID(id)
		switch thing.Kind {
		case "bed":
			h.Bed = max(h.Bed, thing.Level)
		case "desk":
			h.Desk = max(h.Desk, thing.Level)
		case "kitchen":
			h.Kitchen = max(h.Kitchen, thing.Level)
		}
	}
	return h
}
