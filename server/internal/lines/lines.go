// Package lines has the ways on rails, on rivers and in the air on which a company can have
// vehicles of its own. They are made from the same map as the roads.
package lines

import (
	_ "embed"
	"encoding/json"
	"sync"
)

//go:embed rail.json
var rail []byte

// Way leads from the first stop of a line to the second one.
type Way struct {
	Meters int64        `json:"meters"`
	Points [][2]float64 `json:"points"` // [lon, lat]
}

// Rail is the way of the trains from Prague to Hamburg.
var Rail = sync.OnceValue(func() Way { return read(rail) })

func read(data []byte) (w Way) {
	if err := json.Unmarshal(data, &w); err != nil {
		panic(err) // the file is a part of the program
	}
	return w
}
