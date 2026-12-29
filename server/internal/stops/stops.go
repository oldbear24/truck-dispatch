// Package stops knows the real places where trucks and vans can stop. The list
// comes from OpenStreetMap and has a licence of its own, see stops.csv, so it is
// kept apart from the game rules. The command stops makes it.
package stops

import (
	_ "embed"
	"encoding/csv"
	"fmt"
	"strconv"
	"strings"
	"sync"
)

//go:embed stops.csv
var file string

// Stop is a place where a driver can take a break or a rest.
type Stop struct {
	ID     string  `json:"id"`
	Kind   string  `json:"kind"`   // "services", "rest_area", "parking" or "fuel"
	Name   string  `json:"name"`   // empty for most
	Near   string  `json:"near"`   // the next village or town
	Fuel   bool    `json:"fuel"`   // has a fuel station
	Trucks bool    `json:"trucks"` // big trucks may stop there, not only vans
	Lon    float64 `json:"lon"`
	Lat    float64 `json:"lat"`

	Country string `json:"country"` // such as "DE". A few are just behind the border of another country, where no road leads.
}

type table struct {
	all    []Stop
	byID   map[string]int
	byCell map[cell][]int // by position, see road.go
}

var load = sync.OnceValue(func() table {
	all, err := parse(file)
	if err != nil {
		panic(err) // the list is a part of the program, and a test reads it
	}
	return tableOf(all)
})

func tableOf(all []Stop) table {
	t := table{all, make(map[string]int, len(all)), map[cell][]int{}}
	for i, s := range all {
		t.byID[s.ID] = i
		c := cellOf(s.Lon, s.Lat)
		t.byCell[c] = append(t.byCell[c], i)
	}
	return t
}

// All returns every stop. Nobody may change the list.
func All() []Stop { return load().all }

// ByID finds a stop. One that has disappeared from the map is not found.
func ByID(id string) (Stop, bool) {
	t := load()
	i, ok := t.byID[id]
	if !ok {
		return Stop{}, false
	}
	return t.all[i], true
}

func parse(text string) ([]Stop, error) {
	r := csv.NewReader(strings.NewReader(text))
	r.Comment = '#'
	rows, err := r.ReadAll()
	if err != nil {
		return nil, fmt.Errorf("stops: %w", err)
	}
	all := make([]Stop, 0, len(rows))
	for _, row := range rows[1:] { // after the names of the columns
		lon, errLon := strconv.ParseFloat(row[7], 64)
		lat, errLat := strconv.ParseFloat(row[8], 64)
		if errLon != nil || errLat != nil {
			return nil, fmt.Errorf("stops: %s has no position", row[0])
		}
		all = append(all, Stop{ID: row[0], Kind: row[1], Trucks: row[2] == "yes", Fuel: row[3] == "yes", Name: row[4], Near: row[5], Country: row[6], Lon: lon, Lat: lat})
	}
	return all, nil
}
