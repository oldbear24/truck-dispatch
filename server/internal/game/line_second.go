package game

import (
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// An order can go in two trips. The customer pays when its last load is there, so its time has to be enough for that:
// there, back, and there again. The page says so before somebody takes an order, and rather once too often that it would
// be too late.

const (
	// looksAgain is how long a carrier waits at a stop until somebody looks in, in real time, for somebody who does
	// that a few times a day.
	looksAgain = 3 * time.Hour
	reserve    = 10 // percent, for others on the way and for the weather
)

// TripTimes are how long two trips from the same stop take in real time, for the slowest carrier of the company with its
// loads, or for the usual model if it has none.
type TripTimes struct {
	First int64 `json:"firstMs"` // from the store here to the one at the goal
	Again int64 `json:"againMs"` // from then on until the next loads from here are there, too, with the way back

	AgainAtAnchor *int64 `json:"againAtAnchorMs,omitempty"` // the same for a boat that rests in the nights
}

func (g *Game) tripTimes(l line, water *LineWater, own []CarrierView) map[string]TripTimes {
	if len(own) == 0 {
		return g.tripTimesOf(l, l.kind.Usual().ID, water)
	}
	slowest := map[string]TripTimes{}
	for i, c := range own {
		if slices.ContainsFunc(own[:i], func(x CarrierView) bool { return x.Model == c.Model }) {
			continue
		}
		for stop, t := range g.tripTimesOf(l, c.Model, water) {
			if t.Again > slowest[stop].Again {
				slowest[stop] = t
			}
		}
	}
	return slowest
}

func (g *Game) tripTimesOf(l line, model string, water *LineWater) map[string]TripTimes {
	k, km := l.kind.With(model), float64(l.way.Meters)/1000
	m := k.Usual()
	moves := func(isBack bool) time.Duration {
		switch {
		case k.Air != nil:
			a, from, to := *k.Air, l.position(l.stops[0]), l.position(l.stops[1])
			if isBack {
				from, to = to, from
			}
			a.Kmh += min(0, sim.UsualWind.Along(course(from, to))) // to the west, there mostly is one from the front
			return a.Flight(float64(l.way.Meters))
		case k.Water != nil:
			return time.Duration(km/k.Water.Speed(water.Today.Cm, !isBack)*float64(time.Hour)) + k.Way.InLocks()
		}
		if k.Sea != nil {
			return time.Duration(km / float64(m.Slow) * float64(time.Hour) * 110 / 100) // with the usual waves, and both ports
		}
		return time.Duration(km / m.Speed(m.MaxTonnes) * float64(time.Hour))
	}
	store := k.Closes + k.Unload
	real := func(d time.Duration) time.Duration { return g.clock.Real(d * (100 + reserve) / 100) }
	list := map[string]TripTimes{}
	for i, stop := range l.stops {
		there, both := moves(i == 1), moves(true)+moves(false)
		t := TripTimes{First: real(there + store).Milliseconds(), Again: (real(both+2*store) + 2*looksAgain).Milliseconds()}
		if k.Water != nil {
			rests := both * 24 / time.Duration((24*time.Hour-sim.AnchorFor)/time.Hour)
			t.AgainAtAnchor = new((real(rests+2*store) + 2*looksAgain).Milliseconds())
		}
		list[stop] = t
	}
	return list
}
