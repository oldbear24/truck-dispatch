// Package houses knows the real houses in which the homes of the players are. The list
// comes from OpenStreetMap and has a licence of its own, see houses.csv, so it is kept
// apart from the game rules. The command houses makes it.
package houses

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
)

//go:embed houses.csv
var file string

// House is one for several families.
type House struct {
	ID   string  `json:"id"`
	City string  `json:"-"`
	Name string  `json:"name"` // the street and the part of the city, without a number
	Lon  float64 `json:"lon"`
	Lat  float64 `json:"lat"`
}

var load = sync.OnceValue(func() []House {
	all, err := Parse(file)
	if err != nil {
		panic(err) // the list is a part of the program, and a test reads it
	}
	return all
})

// All returns every house, those of one city together.
func All() []House { return slices.Clone(load()) }

// In returns the houses of a city.
func In(city string) []House {
	return slices.DeleteFunc(All(), func(h House) bool { return h.City != city })
}

// ByID finds a house.
func ByID(id string) (House, bool) {
	all := load()
	i := slices.IndexFunc(all, func(h House) bool { return h.ID == id })
	if i < 0 {
		return House{}, false
	}
	return all[i], true
}

// Parse reads a list. The command houses needs it, too, to keep what is there.
func Parse(text string) ([]House, error) {
	r := csv.NewReader(strings.NewReader(text))
	r.Comment = '#'
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("houses: %w", err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("houses: the list has no names of its columns")
	}
	var all []House
	for _, row := range rows[1:] {
		lon, errLon := strconv.ParseFloat(row[3], 64)
		lat, errLat := strconv.ParseFloat(row[4], 64)
		if errLon != nil || errLat != nil {
			return nil, fmt.Errorf("houses: %s has a wrong number", row[0])
		}
		all = append(all, House{row[0], row[1], row[2], lon, lat})
	}
	return all, nil
}
