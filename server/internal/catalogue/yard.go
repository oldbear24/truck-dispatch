package catalogue

import (
	_ "embed"
	"encoding/json"
	"fmt"
	"maps"
	"slices"
)

// What can be put into a yard for its looks comes from web/src/yard/decor in the same
// way. The rules are those of rules.ts there.

//go:embed yard.json
var yardFile []byte

type yardPlace struct {
	ID       string `json:"id"`
	Name     string `json:"name"`
	Kind     string `json:"kind"`
	From     string `json:"from"`     // the smallest yard that has it
	IsNeeded bool   `json:"isNeeded"` // it cannot be empty
	IsAtHome bool   `json:"isAtHome"` // only the first yard has it
}

type yardItem struct {
	ID    string `json:"id"`
	Name  string `json:"name"`
	Kind  string `json:"kind"`
	Price int64  `json:"price"` // whole euros. What every yard has costs nothing.
}

var yard = func() (c struct {
	Places []yardPlace `json:"places"`
	Items  []yardItem  `json:"items"`
}) {
	if err := json.Unmarshal(yardFile, &c); err != nil {
		panic("yard.json: " + err.Error()) // every test would fail
	}
	return c
}()

// YardLook says what stands in each place. Those that are missing are empty, or have what
// every yard has from the beginning.
type YardLook map[string]string

// CleanYard checks the look of a yard, and returns it with only what differs from the
// beginning. The sizes are all of them, from the smallest to that of the yard. The error
// is a sentence for the player.
func CleanYard(look YardLook, sizes []string, isHome bool) (YardLook, error) {
	clean := YardLook{}
	for _, slot := range slices.Sorted(maps.Keys(look)) { // so that the same mistake always gets the same answer
		i := slices.IndexFunc(yard.Places, func(p yardPlace) bool { return p.ID == slot })
		if i < 0 || yard.Places[i].IsAtHome && !isHome {
			return nil, fmt.Errorf("there is no such place in this yard: %.40q", slot)
		}
		p := yard.Places[i]
		if !slices.Contains(sizes, p.From) {
			return nil, fmt.Errorf("only a larger yard has this place: %s", p.Name)
		}
		item, ok := yardItemByID(look[slot])
		if !ok || item.Kind != p.Kind {
			return nil, fmt.Errorf("this does not fit there: %.40q", look[slot])
		}
		if !p.IsNeeded || item.Price > 0 {
			clean[slot] = item.ID
		}
	}
	return clean, nil
}

// CleanLand is the same for land at a stop of a line. It has neither a gate nor a street in front of it.
func CleanLand(look YardLook, sizes []string) (YardLook, error) {
	for _, slot := range slices.Sorted(maps.Keys(look)) {
		if slices.ContainsFunc(yard.Places, func(p yardPlace) bool { return p.ID == slot && (p.Kind == "gate" || p.Kind == "front") }) {
			return nil, fmt.Errorf("there is no such place on this land: %.40q", slot)
		}
	}
	return CleanYard(look, sizes, false)
}

func yardItemByID(id string) (yardItem, bool) {
	i := slices.IndexFunc(yard.Items, func(x yardItem) bool { return x.ID == id })
	if i < 0 {
		return yardItem{}, false
	}
	return yard.Items[i], true
}

// Buy returns what a clean look costs in whole euros for somebody who has bought some
// things already, and what he has afterwards. Whatever was bought once can be put away
// and taken out again.
func (l YardLook) Buy(owned map[string]int) (euros int64, has map[string]int) {
	return buy(l, owned, func(id string) int64 { item, _ := yardItemByID(id); return item.Price })
}

func buy(look map[string]string, owned map[string]int, priceOf func(id string) int64) (euros int64, has map[string]int) {
	used := map[string]int{}
	for _, id := range look {
		used[id]++
	}
	has = maps.Clone(owned)
	if has == nil {
		has = map[string]int{}
	}
	for id, n := range used {
		if price := priceOf(id); price > 0 && n > has[id] {
			euros += int64(n-has[id]) * price
			has[id] = n
		}
	}
	return euros, has
}
