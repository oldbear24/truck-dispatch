package sim

import (
	"math"
	"time"
)

// What the air does to a flight. The way is cut into pieces, each with the weather of its region at the hour in which the
// plane is there. At each of the three heights, a plane has other winds and other clouds, so the best one changes from
// day to day. Everybody knows all of it before the departure, and what the plan says is what happens.

// AirPiece is a part of the way of a flight.
type AirPiece struct {
	Meters  float64
	Air     Air
	Degrees int // at the ground

	// Ends says that it is in the region of the start or of the goal. A storm there is another matter: nobody takes off in
	// one, and at the goal a plane waits for its end.
	Ends bool
}

const (
	colderUp  = 6.5 / 1000 // degrees for each metre
	iceUntil  = -20        // degrees. In colder clouds, hardly any water is left that could freeze on the wings.
	iceBurns  = 0.06       // more fuel in the ice
	iceSlower = 0.03

	roundAStorm    = 6 * time.Minute
	besideAStorm   = 2 * time.Minute // one of a hot afternoon, far away
	smallThunder   = 0.1             // the cover from which on somebody flies round it
	wholeSkyStorms = 1.0
)

// Freezes is the height from which on it is colder than 0 degrees, in metres. 0 on a cold day.
func (p AirPiece) Freezes() float64 { return max(0, float64(p.Degrees)/colderUp) }

// Ice is which share of a piece a plane flies in ice at some height: in a cloud that is cold enough.
func (p AirPiece) Ice(high float64) (share float64) {
	if d := float64(p.Degrees) - colderUp*high; d > 0 || d < iceUntil {
		return 0
	}
	for _, l := range p.Air.Layers {
		if (l.Kind == Stratus || l.Kind == Stratocumulus) && float64(l.Base) <= high && high <= float64(l.Top) {
			share += l.Cover
		}
	}
	return min(share, 1)
}

// Storm is how long a plane flies round the thunderstorms of a piece. They are higher than any plane.
func (p AirPiece) Storm() time.Duration {
	if p.Ends {
		return 0
	}
	for _, l := range p.Air.Layers {
		switch {
		case l.Kind != Cumulonimbus:
		case l.Cover >= wholeSkyStorms:
			return roundAStorm
		case l.Cover >= smallThunder:
			return besideAStorm
		}
	}
	return 0
}

// Flown is a way through all of its pieces at one height.
type Flown struct {
	Kmh    float64       // over the ground, on average, without the storms
	Wind   float64       // how much of that is the wind: it helps if it is positive
	Ice    time.Duration // in the ice
	Meters float64       // the same, as a part of the way
	Storms time.Duration // that it flies round them, on top of everything
}

// Fly goes through the pieces at a height. The course is in degrees from north. Without any piece, there is no wind.
func (a AirRules) Fly(pieces []AirPiece, high, course float64) (f Flown) {
	way, calm, all := 0.0, 0.0, 0.0 // metres, and hours with and without ice
	for _, p := range pieces {
		ice, wind := p.Ice(high), p.Air.Wind(high).Along(course)
		hours := p.Meters / 1000 / (a.Kmh*(1-iceSlower*ice) + wind)
		way, all, calm = way+p.Meters, all+hours, calm+p.Meters/1000/(a.Kmh+wind)
		f.Ice += time.Duration(hours * ice * float64(time.Hour))
		f.Meters += p.Meters * ice
		f.Storms += p.Storm()
	}
	if way == 0 {
		return Flown{Kmh: a.Kmh}
	}
	f.Kmh, f.Wind = way/1000/all, way/1000/calm-a.Kmh
	return f
}

// Price is what the ice costs, for the heating and the fluid on the wings.
func (f Flown) Price(a AirRules) Money {
	return Money(math.Round(f.Meters/100_000*float64(a.Ice)/float64(Euro))) * Euro
}

// Takes is the time of a flight, with the storms.
func (f Flown) Takes(a AirRules, meters float64) time.Duration {
	a.Kmh = f.Kmh
	return a.Flight(meters) + f.Storms
}

// Fuel is what such a flight needs, as AirRules.Fuel. Ice and storms are on the way, and the reserve has none.
func (f Flown) Fuel(a AirRules, way, elsewhere, more float64) (wayKg, reserveKg int) {
	a.Kmh = f.Kmh
	wayKg, reserveKg = a.Fuel(way, elsewhere, more)
	return wayKg + a.Kg((f.Storms.Minutes()+iceBurns*f.Ice.Minutes())*a.KgPerMinute*more), reserveKg
}
