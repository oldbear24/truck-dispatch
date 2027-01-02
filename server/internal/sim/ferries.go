package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
)

// Two parts of the map that no road connects are two lands, and only ferries lead from one to the other. A way over the
// sea is one leg like any other: the road to the port, the sea, and the road from the other port. The driving time
// stands still at sea, so everything that happens on a road stays where it is.

// FerryPort is where vehicles drive on board.
type FerryPort struct {
	ID       string // of a stop on the road, so that a vehicle can wait there or turn round
	Name     string
	Near     string // the village or part of the city
	City     string // in which it lies
	Country  string // such as "DE"
	Land     string // the part of the map, empty for the mainland
	Lon, Lat float64
}

// Sailing is when a ferry leaves one of its ports, every day.
type Sailing struct {
	LeavesAt time.Duration // after midnight, in game time
	Takes    time.Duration
}

// Ferry connects two lands. Everything about it is here, and no other code knows one by its name.
type Ferry struct {
	ID     string // stored in the database, so it may never disappear
	Name   string
	Ports  [2]FerryPort
	Sails  [2]Sailing // from each of them
	Closes time.Duration
	Way    [][2]float64 // of the ship, lon and lat, from the first port to the second one without both

	Near [2]int      // so many cities next to each port send loads over the sea, and get some
	Far  [2][]string // and so do these, which are far away from it

	Base, PerMetre Money // what a vehicle pays, by its length
	Pays           Money // what a customer adds for a load, for the ferry and for the time
}

// Ferries are all of them. A port is a point on a road that a 40 t truck may use, a little away from the ship: right at the
// quay, the next road for a truck can be the line of the ferry itself, and then the way to the next city leads over the sea
// and back. .github/check-routes.sh drives to all of them. The ports and the ways of the ships are from OpenStreetMap, © OpenStreetMap contributors, ODbL.
var Ferries = []Ferry{{
	ID: "travemuende-helsinki", Name: "Travemünde – Helsinki",
	Ports: [2]FerryPort{
		{ID: "ferry-travemuende", Name: "Skandinavienkai", Near: "Travemünde", City: "luebeck", Country: "DE", Lon: 10.8605, Lat: 53.9414},
		{ID: "ferry-vuosaari", Name: "Vuosaari Harbour", Near: "Vuosaari", City: "helsinki", Country: "FI", Land: "finland", Lon: 25.19721, Lat: 60.22144},
	},
	// The real one leaves at 2:00 and 15:00. The game has one clock, and it is not that of Finland.
	Sails:  [2]Sailing{{2 * time.Hour, 31 * time.Hour}, {14 * time.Hour, 31 * time.Hour}},
	Closes: 90 * time.Minute,
	Way:    atSea("sea-1"),
	Near:   [2]int{12, 9},
	Far:    [2][]string{{"prague", "vienna", "munich", "bratislava", "warsaw"}, nil}, // so that players everywhere hear of it
	Base:   150 * Euro, PerMetre: 55 * Euro, Pays: 2_200 * Euro,
}}

// SeaLoads and FarSeaLoads are how many loads over the sea wait in a city at most, next to a port and far away from it,
// on top of the usual ones. One is nearly always there: whoever drives over the sea wants to come home again.
const (
	SeaLoads    = 2
	FarSeaLoads = 1
)

// SpecialSeaChance is how likely a city next to a port sends a load for a special trailer over the sea, at each look at its
// market, as long as none of its neighbours has one for that trailer. So there is one somewhere at nearly any time.
const SpecialSeaChance = 0.5

// RestockSea says how many new ones come to a market in an hour.
func RestockSea(rng *rand.Rand, open, most int) (n int) {
	for range most - open {
		if open+n == 0 || rng.Float64() < restockChance {
			n++
		}
	}
	return n
}

// atSea is the way of a real ship between both ports, without them.
func atSea(line string) [][2]float64 {
	points := lines.WayOf(line).Points
	return points[1 : len(points)-1]
}

// FerryByID returns one that exists.
func FerryByID(id string) (Ferry, bool) {
	i := slices.IndexFunc(Ferries, func(f Ferry) bool { return f.ID == id })
	if i < 0 {
		return Ferry{}, false
	}
	return Ferries[i], true
}

// FerriesBetween returns those from one land to another, and which of their ports is on the first side.
func FerriesBetween(from, to string) (list []Ferry, side []int) {
	for _, f := range Ferries {
		for i := range f.Ports {
			if f.Ports[i].Land == from && f.Ports[1-i].Land == to {
				list, side = append(list, f), append(side, i)
			}
		}
	}
	return list, side
}

// Fare is what a vehicle pays that is so long, in metres.
func (f Ferry) Fare(length float64) Money {
	return Money(math.Round(float64(f.Base+Money(length*float64(f.PerMetre)))/float64(5*Euro))) * 5 * Euro
}

const (
	// How long vehicles are, for a ferry. A truck without a trailer is much shorter.
	truckLength = 16.5
	headLength  = 6.5
	vanLength   = 5.5
	// CarLength is that of a small car.
	CarLength = 4.0
)

// Length returns how long a vehicle of this type is on board.
func (v VehicleType) Length(hasTrailer bool) float64 {
	switch {
	case v.ID == Van.ID:
		return vanLength
	case hasTrailer:
		return truckLength
	}
	return headLength
}

// Crossing is the sea in the middle of a leg.
type Crossing struct {
	At     time.Duration // the driving time where the port is. The other port is Landed behind it.
	Stop   int           // the port in the stops of the leg, counted from 1. 0 if it is not there.
	First  time.Duration // when one of the ferries leaves, from the departure of the trip on. It can be long over.
	Every  time.Duration // and all others, before and after it
	Closes time.Duration // the port, before each of them
	Takes  time.Duration

	Fare Money // of this vehicle
	Pays Money // see Ferry
}

// Landed is how much driving time the sea has. It is only there so that a vehicle that has landed is at another point of
// its road than one that still waits for the ferry.
const Landed = time.Millisecond

// Leaves returns when the first ferry leaves that a vehicle gets which comes to the port at some moment.
func (c Crossing) Leaves(comes time.Duration) time.Duration {
	n := (comes + c.Closes - c.First + c.Every - 1) / c.Every // rounded up, also below 0
	if late := comes + c.Closes - c.First; late <= 0 {
		n = late / c.Every
	}
	return c.First + n*c.Every
}

// Crossing returns the sea from one of the ports for a vehicle that is so long. The trip departs at some game time.
func (f Ferry) Crossing(from int, at, departs time.Duration, length float64) *Crossing {
	const day = 24 * time.Hour
	return &Crossing{At: at, First: f.Sails[from].LeavesAt - departs%day, Every: day, Closes: f.Closes, Takes: f.Sails[from].Takes, Fare: f.Fare(length), Pays: f.Pays}
}

// worst is the longest way over the sea that a customer allows for: the ferry has just left, and then the vehicle misses
// one more.
func (c Crossing) worst() *Crossing {
	c.Takes, c.Every, c.Closes, c.First, c.Stop = c.Takes+2*c.Every, time.Minute, 0, 0, 0
	return &c
}

// isRest reports whether everybody on board sleeps long enough for a daily rest.
func (c Crossing) isRest(r HoursRules) bool { return c.Takes >= r.DailyRest }
