package sim

import (
	"math/rand/v2"
	"slices"
	"time"
)

// What happens on the way of a train, a plane or a boat. For each trip there is one choice out of three,
// and there are stops that everybody knows before. All of that follows from the weather, the water, the
// hour and the day. The luck here is that of the day, so a quote always says the same.

// LineWay is what a line has on its way.
type LineWay struct {
	Modes []WayMode // the usual one is called UsualMode
	Route           // what only this line has

	HasOthers bool // other trains, planes or boats, see traffic.go
	IsCalm    bool // no wind, ice or storms on the way of a plane, for a test that counts something else
	Quick     int  // everything on a river goes so many times as fast, for a test game. 0 is usual.
}

const UsualMode = "usual"

// WayMode is one of the choices.
type WayMode struct {
	ID     string
	Price  Money   // more than usual
	Speed  float64 // as a share of the usual one
	Energy float64 // the same, for a boat in each hour
	Passes int     // how many times as many trains pass it as usual
	High   float64 // the height of a plane, in metres
	Climbs time.Duration
}

type WaySpot struct {
	Name   string
	Meters int64

	// Stands is where somebody waits who goes along the line, and who comes back. Without it, that is the place itself.
	Stands [2]int64

	Gate int64 // where the chambers of a lock are, 0 for all other places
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
	Before int             // how many are in front of it in a queue
	Ups    []time.Duration // after that, one of them has gone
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
	StayLock     = "lock" // only while the water is low

	StayLockQueue = "lockQueue" // before a lock that all boats need, until a chamber is free
	StayChamber   = "chamber"   // in it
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
	trainRules = LineWay{
		HasOthers: true,
		Modes:     []WayMode{{ID: "express", Price: 110 * Euro, Speed: 1, Energy: 1}, {ID: UsualMode, Speed: 1, Energy: 1, Passes: 1}, {ID: "goods", Price: -40 * Euro, Speed: 1, Energy: 1, Passes: 2}},
	}
	planeRules = LineWay{
		HasOthers: true,
		Modes:     []WayMode{{ID: "low", Speed: 1, Energy: 1.04, High: 1_000}, {ID: UsualMode, Speed: 1, Energy: 1, High: MiddleHeight}, {ID: "high", Speed: 1, Energy: 0.96, High: 7_000, Climbs: 5 * time.Minute}},
	}
	boatRules = LineWay{
		HasOthers: true,
		Modes:     []WayMode{{ID: "slow", Speed: 0.93, Energy: 0.61}, {ID: UsualMode, Speed: 1, Energy: 1}, {ID: "fast", Speed: 1.1, Energy: 1.6}},
	}
)

const (
	snowTakes   = 30 * time.Minute
	iceTakes    = 20 * time.Minute
	icePrice    = 180 * Euro
	bridgeTakes = 2 * time.Hour
	lockTakes   = 30 * time.Minute // for both kinds of locks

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

// RailStays are the stops of a train that have nothing to do with others. They come in the order of the line.
func (w LineWay) RailStays(works *Stay, sky Sky) (list []Stay) {
	if works != nil {
		list = append(list, *works)
	}
	if all := slices.Concat(w.Spots, w.Sides); sky == Snow {
		if i := slices.IndexFunc(all, func(s WaySpot) bool { return s.Name == w.Snowy }); i >= 0 {
			list = append(list, Stay{Kind: StaySnow, Spot: all[i], Takes: snowTakes})
		}
	}
	return inOrder(list)
}

func inOrder(list []Stay) []Stay {
	slices.SortStableFunc(list, func(a, b Stay) int { return int(a.Spot.Meters - b.Spot.Meters) })
	return list
}

// AirStays is the one of a plane that has to get rid of its ice before it takes off.
func (w LineWay) AirStays(sky Sky, degrees int, at WaySpot) *Stay {
	if !w.HasOthers || degrees > 0 && sky != Snow && sky != Frost {
		return nil
	}
	return &Stay{Kind: StayIce, Spot: at, Takes: iceTakes, Price: icePrice}
}

// NeedsLock reports whether a boat has to go through the lock before the port.
func (s Stream) NeedsLock(cm int) bool { return cm < s.LockCm }

// NeedsWater reports whether a boat has to take in water to fit under a bridge.
func (s Stream) NeedsWater(cm int, hasContainers bool) bool { return hasContainers && cm > s.BridgeCm }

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
