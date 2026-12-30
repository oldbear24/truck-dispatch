// Package sites knows the real places where companies can have their yards. The list
// comes from OpenStreetMap and has a licence of its own, see sites.csv, so it is kept
// apart from the game rules. The command sites makes it.
package sites

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"sync"
)

//go:embed sites.csv
var file string

// Site is a piece of land at a public road that a 40 t truck may use.
type Site struct {
	ID   string  `json:"id"`
	City string  `json:"city"`
	Name string  `json:"name"` // of the street and the area, never of a company
	Lon  float64 `json:"lon"`
	Lat  float64 `json:"lat"`

	// MotorwayMinutes is how long a truck drives to the next entrance of a motorway.
	MotorwayMinutes int    `json:"motorwayMinutes"`
	Country         string `json:"country"` // such as "DE"
}

type table struct {
	all    []Site
	byID   map[string]int
	byCity map[string][]Site
}

var load = sync.OnceValue(func() table {
	all, err := Parse(file)
	if err != nil {
		panic(err) // the list is a part of the program, and a test reads it
	}
	t := table{all, make(map[string]int, len(all)), map[string][]Site{}}
	for i, s := range all {
		t.byID[s.ID] = i
		t.byCity[s.City] = append(t.byCity[s.City], s)
	}
	return t
})

// All returns every site, those of one city together.
func All() []Site { return slices.Clone(load().all) }

// In returns the sites of a city.
func In(city string) []Site { return slices.Clone(load().byCity[city]) }

// ByID finds a site.
func ByID(id string) (Site, bool) {
	t := load()
	i, ok := t.byID[id]
	if !ok {
		return Site{}, false
	}
	return t.all[i], true
}

// Parse reads a list. The command sites needs it, too, to keep what is there.
func Parse(text string) ([]Site, error) {
	r := csv.NewReader(strings.NewReader(text))
	r.Comment = '#'
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("sites: %w", err)
	}
	if len(rows) == 0 {
		return nil, fmt.Errorf("sites: the list has no names of its columns")
	}
	var all []Site
	for _, row := range rows[1:] {
		lon, errLon := strconv.ParseFloat(row[3], 64)
		lat, errLat := strconv.ParseFloat(row[4], 64)
		minutes, errMinutes := strconv.Atoi(row[5])
		if errLon != nil || errLat != nil || errMinutes != nil {
			return nil, fmt.Errorf("sites: %s has a wrong number", row[0])
		}
		all = append(all, Site{ID: row[0], City: row[1], Name: row[2], Lon: lon, Lat: lat, MotorwayMinutes: minutes, Country: row[6]})
	}
	return all, nil
}
