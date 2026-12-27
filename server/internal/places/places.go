// Package places lists the places where trucks load and unload. The list comes
// from OpenStreetMap and has a licence of its own, see places.csv, so it is kept
// apart from the game rules.
package places

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"strconv"
	"strings"
)

//go:embed places.csv
var list string

type Place struct {
	ID, City, Kind, Name string
	Lon, Lat             float64
}

// All returns the places of the start cities, those of one city together.
func All() []Place {
	all, err := parse(list)
	if err != nil {
		panic(err) // the list is a part of the program, and a test reads it
	}
	return all
}

func parse(text string) ([]Place, error) {
	r := csv.NewReader(strings.NewReader(text))
	r.Comment = '#'
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("places: %w", err)
	}
	var all []Place
	for _, row := range rows[1:] { // after the names of the columns
		lon, errLon := strconv.ParseFloat(row[4], 64)
		lat, errLat := strconv.ParseFloat(row[5], 64)
		if errLon != nil || errLat != nil {
			return nil, fmt.Errorf("places: %s has no position", row[0])
		}
		all = append(all, Place{ID: row[0], City: row[1], Kind: row[2], Name: row[3], Lon: lon, Lat: lat})
	}
	return all, nil
}
