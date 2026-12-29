// Package sites knows the real places where companies can have a yard. The list comes
// from OpenStreetMap and has a licence of its own, see sites.csv, so it is kept apart
// from the game rules.
package sites

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"strconv"
	"strings"
	"sync"
)

//go:embed sites.csv
var file string

// Site is a piece of land beside a road that every truck may use.
type Site struct {
	ID      string
	City    string
	Name    string // of the area or the street, never of a company
	Lon     float64
	Lat     float64
	Country string

	Motorway int // minutes to the next one
}

type table struct {
	all    []Site
	byID   map[string]Site
	byCity map[string][]Site
}

var load = sync.OnceValue(func() table {
	all, err := parse(file)
	if err != nil {
		panic(err) // the list is a part of the program, and a test reads it
	}
	t := table{all, make(map[string]Site, len(all)), map[string][]Site{}}
	for _, s := range all {
		t.byID[s.ID] = s
		t.byCity[s.City] = append(t.byCity[s.City], s)
	}
	return t
})

// All returns every site. Nobody may change the list.
func All() []Site { return load().all }

// ByID finds a site. One that a newer list does not have any more is not found.
func ByID(id string) (Site, bool) {
	s, ok := load().byID[id]
	return s, ok
}

// In returns the sites of a city, always in the same order. Nobody may change the list.
func In(city string) []Site { return load().byCity[city] }

func parse(text string) ([]Site, error) {
	r := csv.NewReader(strings.NewReader(text))
	r.Comment = '#'
	r.FieldsPerRecord = 7
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("sites: %w", err)
	}
	var all []Site
	for _, row := range rows[1:] { // after the names of the columns
		lon, errLon := strconv.ParseFloat(row[3], 64)
		lat, errLat := strconv.ParseFloat(row[4], 64)
		minutes, errMinutes := strconv.Atoi(row[5])
		if errLon != nil || errLat != nil || errMinutes != nil {
			return nil, fmt.Errorf("sites: %s has no place", row[0])
		}
		all = append(all, Site{ID: row[0], City: row[1], Name: row[2], Lon: lon, Lat: lat, Motorway: minutes, Country: row[6]})
	}
	return all, nil
}
