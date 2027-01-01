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

	// A way from before, see Before: how long it is today, and until where both are the same.
	today, same int64
}

// A new map can change a way. Here is until where the old one was the same, by its length.
var before = map[int64]int64{
	287_468: 238_098, // the boats went through the flood channel and the Mittellandkanal instead of through Magdeburg
}

// Before is the way for a trip that was planned when it had another length. All sums still count with that one, so
// nothing about the trip changes. Only the places are on the way of today: what is behind the part that is the same is
// stretched evenly.
func (w Way) Before(meters int64) Way {
	if meters == w.Meters {
		return w
	}
	return Way{Meters: meters, Points: w.Points, today: w.Meters, same: before[meters]}
}

// Kink is where the metres of a way from before begin to differ from those of today. 0 for a way of today.
func (w Way) Kink() int64 { return w.same }

// Today turns a place on a way from before into the metres of today.
func (w Way) Today(meters int64) int64 {
	if w.today == 0 {
		return meters
	}
	return int64(math.Round(w.turn(float64(meters))))
}

func (w Way) turn(meters float64) float64 {
	if same := float64(w.same); w.today != 0 && meters > same {
		return same + (meters-same)*(float64(w.today)-same)/(float64(w.Meters)-same)
	}
	return meters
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
	all := float64(w.Meters)
	if w.today != 0 {
		all = float64(w.today)
	}
	left := max(0, min(w.turn(meters)/all, 1)) * sum
	for i, p := range w.Points[1:] {
		q, step := w.Points[i], steps[i+1]
		if left <= step && step > 0 {
			return [2]float64{q[0] + (p[0]-q[0])*left/step, q[1] + (p[1]-q[1])*left/step}
		}
		left -= step
	}
	return w.Points[len(w.Points)-1]
}
