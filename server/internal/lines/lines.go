// Package lines has the ways on rails, on rivers and in the air on which a company can have
// vehicles of its own. They are made from the same map as the roads.
package lines

import (
	_ "embed"
	"encoding/json"
	"math"
	"sync"
)

//go:embed rail.json
var rail []byte

//go:embed air.json
var air []byte

//go:embed river.json
var river []byte

// Way leads from the first stop of a line to the second one.
type Way struct {
	Meters int64        `json:"meters"`
	Points [][2]float64 `json:"points"` // [lon, lat]
}

// Rail is the way of the trains from Prague to Hamburg.
var Rail = sync.OnceValue(func() Way { return read(rail) })

// Air is the way of the planes from Prague to Vienna, between the real runways.
var Air = sync.OnceValue(func() Way { return read(air) })

// River is the way of the boats on the Elbe from Dresden to Magdeburg, with the water.
var River = sync.OnceValue(func() Way { return read(river) })

func read(data []byte) (w Way) {
	if err := json.Unmarshal(data, &w); err != nil {
		panic(err) // the file is a part of the program
	}
	return w
}

// At is the point some metres after the first stop.
func (w Way) At(meters float64) [2]float64 {
	steps, sum := make([]float64, len(w.Points)), 0.0
	for i, p := range w.Points[1:] {
		q := w.Points[i]
		steps[i+1] = math.Hypot((p[0]-q[0])*math.Cos((p[1]+q[1])/2*math.Pi/180), p[1]-q[1])
		sum += steps[i+1]
	}
	left := max(0, min(meters/float64(w.Meters), 1)) * sum
	for i, p := range w.Points[1:] {
		q, step := w.Points[i], steps[i+1]
		if left <= step && step > 0 {
			return [2]float64{q[0] + (p[0]-q[0])*left/step, q[1] + (p[1]-q[1])*left/step}
		}
		left -= step
	}
	return w.Points[len(w.Points)-1]
}
