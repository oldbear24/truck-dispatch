package sim

import (
	"math/rand/v2"
	"time"
)

// Why a runway is closed.
const (
	Maintenance = "maintenance"
	BrokenPlane = "broken" // one that stands on it
	SnowClear   = "snow"   // it is being cleared
)

// An airport with only one runway closes it for a short time, and whoever comes then waits in the air, as in a fog.
var lonelyWaits = map[string][2]time.Duration{
	SnowClear:   {10 * time.Minute, 40 * time.Minute},
	BrokenPlane: {20 * time.Minute, 60 * time.Minute},
}

const (
	lonelySnow   = 30 // of 100 landings on a day with snow
	lonelyBroken = 1  // of 100 on any day
)

// LonelyWait decides whether somebody who comes to such an airport has to wait there, for how long, and why.
func LonelyWait(rng *rand.Rand, s Sky) (kind string, closed time.Duration) {
	switch {
	case s == Snow && rng.IntN(100) < lonelySnow:
		kind = SnowClear
	case rng.IntN(100) < lonelyBroken:
		kind = BrokenPlane
	default:
		return "", 0
	}
	b := lonelyWaits[kind]
	return kind, b[0] + time.Duration(rng.Float64()*float64(b[1]-b[0]))
}

// LonelyKinds are both reasons, for a chance of snow, of 100.
func LonelyKinds(snows int) []LonelyRisk {
	return []LonelyRisk{{SnowClear, (snows*lonelySnow + 99) / 100, lonelyWaits[SnowClear]}, {BrokenPlane, lonelyBroken, lonelyWaits[BrokenPlane]}}
}

// LonelyRisk is one of them.
type LonelyRisk struct {
	Kind   string
	Chance int
	takes  [2]time.Duration
}

func (r LonelyRisk) Longest() time.Duration { return r.takes[1] }

// Lands is how likely a plane that can wait so long still lands at its goal, of 100.
func (r LonelyRisk) Lands(waits time.Duration) int { return landsWithin(r.takes, waits) }

// RunwayClosure is some time in which nobody uses a runway.
type RunwayClosure struct {
	IsUsual  bool // the runway that planes normally use, and not the other one
	Kind     string
	Known    Moment // from then on, everybody knows it
	From, To Moment
}

const (
	maintenanceOften = 12 // percent of the days
	onlyOneOften     = 8  // the same for an airport that has just one runway
	brokenOften      = 6
	snowOften        = 50 // of the days with snow

	// knownBefore is longer than anybody needs on the ground, so whoever is on his way to a runway stays with it.
	knownBefore = 30 * time.Minute
	snowTakesUp = 90 * time.Minute // for each of the two
)

// MaintenanceOn is the closure that an airport plans for a day. People know it from the evening before on.
func MaintenanceOn(luck *rand.Rand, on int, hasTwo bool) (c RunwayClosure, ok bool) {
	often, least := maintenanceOften, 6
	if !hasTwo {
		often, least = onlyOneOften, 8
	}
	ok, c.Kind = luck.IntN(100) < often, Maintenance
	c.IsUsual = !hasTwo || luck.IntN(2) == 0
	c.From = Moment(on)*day + Moment(6*time.Hour) + Moment(luck.IntN(7))*Moment(30*time.Minute)
	hours := least + luck.IntN(11-least)
	c.To = c.From.Add(time.Duration(hours) * time.Hour)
	c.Known = Moment(on)*day - Moment(6*time.Hour)
	return c, ok
}

// SuddenOn is what nobody has planned, at an airport with two runways: a plane that cannot move any more, and snow.
func SuddenOn(luck *rand.Rand, on int, isSnowing bool) (list []RunwayClosure) {
	isBroken, usual := luck.IntN(100) < brokenOften, luck.IntN(2) == 0
	from := Moment(on)*day + Moment(6*time.Hour) + Moment(luck.IntN(14*12))*Moment(5*time.Minute)
	lasts := 2*time.Hour + time.Duration(luck.IntN(9))*15*time.Minute
	isCleared, first := luck.IntN(100) < snowOften, luck.IntN(2) == 0
	starts := Moment(on)*day + Moment(5*time.Hour) + Moment(luck.IntN(12*12))*Moment(5*time.Minute)
	add := func(kind string, usual bool, from Moment, lasts time.Duration) {
		list = append(list, RunwayClosure{IsUsual: usual, Kind: kind, Known: from.Add(-knownBefore), From: from, To: from.Add(lasts)})
	}
	switch {
	case isSnowing && isCleared: // one after the other, so that one is always open
		add(SnowClear, first, starts, snowTakesUp)
		add(SnowClear, !first, starts.Add(snowTakesUp), snowTakesUp)
	case isBroken:
		add(BrokenPlane, usual, from, lasts)
	}
	return list
}
