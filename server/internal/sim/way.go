package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// What happens on the way of a train, a plane or a boat. For each trip there is one choice out of three,
// and there are stops that everybody knows before. All of that follows from the weather, the water, the
// hour and the day. The luck here is that of the day, so a quote always says the same.

// LineWay is what a kind of line has on its way.
type LineWay struct {
	Modes []WayMode // the usual one is called UsualMode
	Spots []WaySpot // real places, in metres from the first stop

	HasOthers bool // other trains, planes or boats, see traffic.go
	Quick     int  // everything on a river goes so many times as fast, for a test game. 0 is usual.

	// Only in the air, and 0 for all others.
	Windy       float64 // times as much wind as windOf says
	Queue, Rush int     // other planes before the take-off at most, usually and in the busy hours
}

const UsualMode = "usual"

// WayMode is one of the choices.
type WayMode struct {
	ID     string
	Price  Money   // more than usual
	Speed  float64 // as a share of the usual one
	Energy float64 // the same, for a boat in each hour
	Passes int     // how many times as many trains pass it as usual
	Wind   float64 // how much of the wind there is at this height
	Climbs time.Duration
}

type WaySpot struct {
	Name   string
	Meters int64

	// Stands is where somebody waits who goes along the line, and who comes back. Without it, that is the place itself.
	Stands [2]int64
}

// on returns the same place as it is for one of the two directions.
func (s WaySpot) on(isBack bool) WaySpot {
	i := 0
	if isBack {
		i = 1
	}
	if s.Stands[i] != 0 {
		s.Meters = s.Stands[i]
	}
	return s
}

// Stay is a stop on the way that the plan knows.
type Stay struct {
	Kind  string
	Spot  WaySpot
	Takes time.Duration // of the game
	Price Money

	// Only for a stop that is there because of somebody else.
	At     Moment
	By     *Who
	Before int // how many are in front of it in a queue
}

// The kinds of stops.
const (
	StayPassing  = "passing"
	StayWorks    = "works"
	StaySnow     = "snow"
	StayQueue    = "queue"
	StayIce      = "ice"
	StayOncoming = "oncoming"
	StayBridge   = "bridge"
)

// Mode returns one of them by its id. Without one, it is the usual.
func (w LineWay) Mode(id string) (WayMode, bool) {
	if id == "" {
		id = UsualMode
	}
	i := slices.IndexFunc(w.Modes, func(m WayMode) bool { return m.ID == id })
	if i < 0 {
		return WayMode{}, false
	}
	return w.Modes[i], true
}

var (
	trainWay = LineWay{
		HasOthers: true,
		Modes:     []WayMode{{ID: "express", Price: 250 * Euro, Speed: 1, Energy: 1}, {ID: UsualMode, Speed: 1, Energy: 1, Passes: 1}, {ID: "goods", Price: -200 * Euro, Speed: 1, Energy: 1, Passes: 2}},
		Spots:     []WaySpot{{Name: "Lovosice", Meters: 100_300}, {Name: "Děčín", Meters: 143_600}, {Name: "Dresden", Meters: 205_700}, {Name: "Berlin", Meters: 384_800}, {Name: "Stendal", Meters: 489_900}, {Name: "Ludwigslust", Meters: 587_700}, {Name: "Büchen", Meters: 656_600}},
	}
	planeWay = LineWay{
		HasOthers: true,
		Modes:     []WayMode{{ID: "low", Speed: 1, Energy: 1.08, Wind: 0.5}, {ID: UsualMode, Speed: 1, Energy: 1, Wind: 1}, {ID: "high", Speed: 1, Energy: 0.92, Wind: 2, Climbs: 4 * time.Minute}},
		Windy:     1, Queue: 1, Rush: 4,
	}
	boatWay = LineWay{
		HasOthers: true,
		Modes:     []WayMode{{ID: "slow", Speed: 0.9, Energy: 0.64}, {ID: UsualMode, Speed: 1, Energy: 1}, {ID: "fast", Speed: 1.12, Energy: 1.5}},
		Spots:     []WaySpot{{Name: "Meissen", Meters: 21_600}, {Name: "Riesa", Meters: 47_000}, {Name: "Torgau", Meters: 94_900}, {Name: "Wittenberg", Meters: 154_700}, {Name: "Rosslau", Meters: 196_700}, {Name: "Aken", Meters: 214_900}, {Name: "Barby", Meters: 232_300}},
	}
)

const (
	passingTakes = 20 * time.Minute
	snowTakes    = 30 * time.Minute
	iceTakes     = 20 * time.Minute
	icePrice     = 180 * Euro
	bridgeTakes  = 2 * time.Hour
	bridgeAt     = "Torgau"
	BridgeCm     = 320 // from here on, a boat with containers needs more water inside to fit under the bridge
	FloodCm      = 390 // all boats stay

	worksOneOf = 4 // days
)

// WorksOn returns the works on a railway on a day, if there are any. The luck is that of the day.
func (w LineWay) WorksOn(day *rand.Rand) (s Stay, has bool) {
	if len(w.Spots) == 0 {
		return s, false
	}
	has = day.IntN(worksOneOf) == 0
	spot, takes := w.Spots[day.IntN(len(w.Spots))], 45+5*day.IntN(10)
	return Stay{Kind: StayWorks, Spot: spot, Takes: time.Duration(takes) * time.Minute}, has
}

// RailStays are the stops of a train that leaves at an hour. They come in the order of the line.
func (w LineWay) RailStays(luck *rand.Rand, hour int, m WayMode, works *Stay, sky Sky) (list []Stay) {
	passes := 1
	switch {
	case hour >= 5 && hour < 10 || hour >= 16 && hour < 21:
		passes = 3
	case hour >= 10 && hour < 16:
		passes = 2
	}
	passes *= m.Passes
	for _, i := range luck.Perm(len(w.Spots))[:min(passes, len(w.Spots))] {
		list = append(list, Stay{Kind: StayPassing, Spot: w.Spots[i], Takes: passingTakes})
	}
	if works != nil {
		list = append(list, *works)
	}
	if sky == Snow && len(w.Spots) > 1 {
		list = append(list, Stay{Kind: StaySnow, Spot: w.Spots[1], Takes: snowTakes})
	}
	return inOrder(list)
}

func inOrder(list []Stay) []Stay {
	slices.SortStableFunc(list, func(a, b Stay) int { return int(a.Spot.Meters - b.Spot.Meters) })
	return list
}

// AirStays are those of a plane before it takes off.
func (w LineWay) AirStays(luck *rand.Rand, hour int, sky Sky, degrees int, at WaySpot) (list []Stay) {
	if w.Rush == 0 {
		return nil
	}
	if degrees <= 0 || sky == Snow || sky == Frost {
		list = append(list, Stay{Kind: StayIce, Spot: at, Takes: iceTakes, Price: icePrice})
	}
	queue := luck.IntN(w.Queue + 1)
	if hour >= 6 && hour < 9 || hour >= 16 && hour < 19 {
		queue = 1 + luck.IntN(w.Rush)
	}
	if queue > 0 {
		list = append(list, Stay{Kind: StayQueue, Spot: at, Takes: time.Duration(queue) * 5 * time.Minute})
	}
	return list
}

// RiverStays are those of a boat: at narrow bends, where others come towards it by day, and at a bridge.
// The hours are those in which it gets to each place.
func (w LineWay) RiverStays(luck *rand.Rand, hourAt func(WaySpot) int, cm int, hasContainers bool) (list []Stay) {
	for _, s := range w.Spots {
		minutes := 5 * (luck.IntN(10) - 3) // no wait at many of them
		if h := hourAt(s); minutes > 0 && h >= 7 && h < 20 {
			list = append(list, Stay{Kind: StayOncoming, Spot: s, Takes: time.Duration(minutes) * time.Minute})
		}
		if s.Name == bridgeAt && hasContainers && cm > BridgeCm {
			list = append(list, Stay{Kind: StayBridge, Spot: s, Takes: bridgeTakes})
		}
	}
	return list
}

// RiverSlower is how much of its speed a boat has in some weather, with the reason.
func RiverSlower(s Sky) (share float64, why string) {
	switch s {
	case Fog:
		return 0.8, "fog"
	case Frost, Snow:
		return 0.9, "ice"
	}
	return 1, ""
}

var windOf = map[Sky]float64{Clear: 30, Clouds: 45, Rain: 60, Storm: 100, Heat: 15, Fog: 5, Frost: 25, Snow: 45}

// TailWind is the wind of a day along a way, in km/h at the usual height. It helps if it is positive. The
// course is that of the plane, in degrees from north. The luck is that of the day, so both directions have
// the same wind.
func (w LineWay) TailWind(day *rand.Rand, s Sky, course float64) float64 {
	strength := w.Windy * windOf[s] * (0.7 + 0.6*day.Float64())
	to := 90 + 120*(day.Float64()-0.5) // it mostly comes from the west
	return strength * math.Cos((to-course)*math.Pi/180)
}
