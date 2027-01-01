package lines

import (
	_ "embed"
	"encoding/json"
	"sync"
)

//go:embed places.json
var places []byte

// Place is where somebody waits or goes beside a line, from the same map: a taxiway of an airport, a
// side track of a station, a track of a terminal, or where a boat waits. The page knows its points.
type Place struct {
	ID   string `json:"id"`
	Line string `json:"line"`
	Kind string `json:"kind"` // out and in at an airport, side and track on rails, wait and anchor on a river
	Stop string `json:"stop"`
	Name string `json:"name"` // of the WaySpot that it belongs to

	Meters    int64 `json:"meters"` // how long it is
	At        int64 `json:"at"`     // on the line: where a take-off begins, where a plane leaves the runway, or where a boat waits
	From      int64 `json:"from"`   // on the line, for a side track
	To        int64 `json:"to"`
	Stand     int   `json:"stand"`
	IsFreight bool  `json:"isFreight"` // a stand for the planes of companies
	Push      int64 `json:"push"`      // so far it is pushed backwards at the beginning

	Runway string `json:"runway"` // to which this way leads. Empty for the usual one.
}

// Places returns all of them.
var Places = sync.OnceValue(func() []Place {
	var all struct {
		Ways []Place `json:"ways"`
	}
	if err := json.Unmarshal(places, &all); err != nil {
		panic(err) // the file is a part of the program
	}
	return all.Ways
})
