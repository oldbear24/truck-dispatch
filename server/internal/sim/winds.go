package sim

import (
	"math"
	"time"
)

// The winds and the clouds. The weather of a day is one word for each region, and everything here follows from it, from
// the hour and from two lucky numbers of the day. So nobody has to store it, and it is the same for a flight, a ship and
// every picture of the sky. The page has the same formula in web/src/sky/sky.ts, and testdata/winds.json tests both.

// CloudKind is what a layer of clouds looks like.
type CloudKind string

const (
	Cumulus       CloudKind = "cumulus"       // white heaps of a sunny day
	Stratocumulus CloudKind = "stratocumulus" // a low grey cover with gaps
	Stratus       CloudKind = "stratus"       // a flat grey one that rains, snows, or is the fog
	Cumulonimbus  CloudKind = "cumulonimbus"  // a storm
	Cirrus        CloudKind = "cirrus"        // thin ones very high up, also before a day of rain
)

// CloudLayer are all clouds of a kind.
type CloudLayer struct {
	Kind  CloudKind `json:"kind"`
	Cover float64   `json:"cover"` // the share of the sky, from 0 to 1
	Base  int       `json:"base"`  // where it begins and ends, in metres above the land
	Top   int       `json:"top"`
}

// Wind is one at some height.
type Wind struct {
	From float64 `json:"from"` // where it comes from, in degrees from north, from 0 to 360
	Kmh  float64 `json:"kmh"`
}

// Along is how much of it helps somebody who goes in a direction, in km/h. It is negative if it comes from the front. The
// course is in degrees from north.
func (w Wind) Along(course float64) float64 {
	return -w.Kmh * math.Cos((course-w.From)*math.Pi/180)
}

// Across is how much of it comes from the side, in km/h. It is positive if it comes from the right.
func (w Wind) Across(course float64) float64 {
	return w.Kmh * math.Sin((w.From-course)*math.Pi/180)
}

// The heights of the three winds that one knows, in metres above the land.
const MiddleHeight, HighHeight = 3_000, 9_000

// Air is what is above the land at one moment.
type Air struct {
	Layers []CloudLayer `json:"layers"`
	Ground Wind         `json:"ground"`
	Middle Wind         `json:"middle"`
	High   Wind         `json:"high"`
	Sea    Wind         `json:"sea"` // over the open sea, where nothing holds the wind, by day and by night
}

// AirLuck are two numbers from 0 to 1 that belong to a day: the direction of the wind, and its strength.
type AirLuck [2]float64

// AirDay is a day as people know it.
type AirDay struct {
	Kind   Sky
	Season Season
	Next   Sky // what they expect of the next day, empty for nothing
	Luck   AirLuck
}

var (
	// sunny is how strongly the sun makes clouds in a season.
	sunny = map[Season]float64{Spring: 0.9, Summer: 1, Autumn: 0.55, Winter: 0.2}
	// heaps are the white ones in the middle of the day.
	heaps = map[Sky]float64{Clear: 0.42, Heat: 0.24, Frost: 0.16, Clouds: 0.12, Fog: 0.12}
	// thin are the highest ones.
	thin = map[Sky]float64{Clear: 0.28, Heat: 0.14, Frost: 0.34, Clouds: 0.3, Fog: 0.1}
	// sunTimes are when the sun rises and sets.
	sunTimes = map[Season][2]float64{Spring: {5.5, 20.5}, Summer: {4.75, 22}, Autumn: {6.75, 19}, Winter: {8, 17}}
)

func isWet(s Sky) bool { return s == Rain || s == Snow || s == Storm }

func smooth(from, to, v float64) float64 {
	t := max(0, min((v-from)/(to-from), 1))
	return t * t * (3 - 2*t)
}

// likeInSpring is the hour of a spring day that has the same light as an hour in another season. The morning and the
// evening take as long as always, and noon and midnight stay where they are.
func likeInSpring(hour float64, s Season) float64 {
	usual, sun := sunTimes[Spring], sunTimes[s]
	steps := [...][2]float64{{0, 0}, {sun[0] - 0.75, usual[0] - 0.75}, {sun[0] + 1.5, usual[0] + 1.5}, {13, 13}, {sun[1] - 1.5, usual[1] - 1.5}, {sun[1] + 1, usual[1] + 1}, {24, 24}}
	i := 1
	for i < len(steps)-1 && hour >= steps[i][0] {
		i++
	}
	a, b := steps[i-1], steps[i]
	return a[1] + (hour-a[0])/(b[0]-a[0])*(b[1]-a[1])
}

// At is the air at some time after midnight.
func (d AirDay) At(time time.Duration) Air {
	like, warm := likeInSpring(time.Hours(), d.Season), sunny[d.Season]
	// The sun warms the ground, and heaps grow until the afternoon. In the evening they are gone.
	grown := smooth(8.5, 13, like) * (1 - smooth(16.5, 20, like))
	var a Air
	add := func(kind CloudKind, cover, base, top float64) {
		if cover > 0.015 {
			a.Layers = append(a.Layers, CloudLayer{kind, min(1, cover), roundUp(base), roundUp(top)})
		}
	}
	low, hot := 700+900*warm, 1.0
	if d.Kind == Heat {
		hot = 1.6
	}
	add(Cumulus, heaps[d.Kind]*(0.35+0.65*warm)*grown, low, low+300+1500*warm*grown*hot)
	switch d.Kind {
	case Clouds:
		add(Stratocumulus, 0.74-0.16*grown*warm, 900, 1500)
	case Clear, Frost: // after a cold night, a clear morning can begin grey
		add(Stratocumulus, 0.3*(1-warm)*smooth(3, 6, like)*(1-smooth(8, 11, like)), 600, 950)
	case Fog:
		add(Stratus, 0.85-0.5*grown, 0, 350)
	case Rain:
		add(Stratus, 0.96, 500, 3800)
	case Snow:
		add(Stratus, 0.92, 400, 3200)
	case Storm:
		add(Stratus, 0.7, 900, 2600)
		add(Cumulonimbus, 1, 900, 11_000)
	case Heat: // one grows far away and brings nothing
		add(Cumulonimbus, 0.3*smooth(14, 17, like)*(1-smooth(19, 21, like)), 1600, 9500)
	}
	if isWet(d.Next) && !isWet(d.Kind) {
		add(Cirrus, 0.75, 8200, 9400)
	} else {
		add(Cirrus, thin[d.Kind], 8200, 9400)
	}

	a.Middle, a.Sea = middleWind(d.Kind, d.Luck), SeaWind(d.Kind, d.Luck)
	// By day, warm air mixes the wind down to the ground. At night it is calm there.
	calm := 0.28 + 0.22*smooth(7, 13, like)*(1-smooth(17, 21, like))
	if d.Kind == Storm {
		calm = 0.6
	}
	a.Ground = a.Middle.turned(atTheGround, calm)
	a.High = a.Middle.turned(highUp, 1.45)
	a.High.Kmh += 12 // nothing holds it there
	return a
}

// windOf is how strong the wind in the middle is in each weather, in km/h.
var windOf = map[Sky]float64{Clear: 30, Clouds: 45, Rain: 60, Storm: 100, Heat: 15, Fog: 5, Frost: 25, Snow: 45}

// The wind turns to the right on the way up. These are degrees from the one in the middle.
const atTheGround, highUp = -28, 22

// UsualWind is the one in the middle on most days, for a time that is not for a certain day.
var UsualWind = middleWind(Clouds, AirLuck{0.5, 0.5})

// middleWind mostly comes from the west.
func middleWind(kind Sky, luck AirLuck) Wind {
	return Wind{270 + 120*(luck[0]-0.5), windOf[kind] * (0.7 + 0.6*luck[1])}
}

// SeaWind is the one over the open sea on a day, where nothing holds it. It does not depend on the hour.
func SeaWind(kind Sky, luck AirLuck) Wind { return middleWind(kind, luck).turned(atTheGround, 0.75) }

func (w Wind) turned(by, times float64) Wind {
	return Wind{math.Mod(w.From+by+360, 360), w.Kmh * times}
}

// roundUp is the whole number that JavaScript takes, too: a half goes up.
func roundUp(x float64) int { return int(math.Floor(x + 0.5)) }

// Wind is the one at any height, between the three that one knows.
func (a Air) Wind(high float64) Wind {
	x, y, from, to := a.Ground, a.Middle, 0.0, float64(MiddleHeight)
	if high >= MiddleHeight {
		x, y, from, to = a.Middle, a.High, MiddleHeight, HighHeight
	}
	t := max(0, min((high-from)/(to-from), 1))
	turn := math.Mod(y.From-x.From+540, 360) - 180
	return Wind{math.Mod(x.From+turn*t+360, 360), x.Kmh + (y.Kmh-x.Kmh)*t}
}
