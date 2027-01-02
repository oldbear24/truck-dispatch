package game

import (
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// lineTime is the time table of a trip, as far as somebody can know it now. Everything follows from it:
// where the carrier is on the map, when it arrives and what is due next.
type lineTime struct {
	parts   []LinePart
	near    time.Time // when a plane sees the weather at its goal, zero if it goes elsewhere. Or when a boat is at the shallow place.
	until   time.Time // how long it can wait there, zero if it does not have to
	arrives time.Time // the loads are in the store
}

// circlesBefore is how far from its goal a plane waits for better weather, in metres.
const circlesBefore = 12_000

// position is where a stop is. Trips begin and end with the way, so the runway counts.
func (l line) position(stop string) [2]float64 {
	switch {
	case l.alternate != nil && l.alternate.ID == stop:
		return [2]float64{l.alternate.Lon, l.alternate.Lat}
	case stop == l.stops[1]:
		return l.way.Points[len(l.way.Points)-1]
	}
	return l.way.Points[0]
}

// straight is how far two points are from each other, in metres.
func straight(a, b [2]float64) float64 {
	return asTheCrowFlies(routing.LonLat{Lon: a[0], Lat: a[1]}, routing.LonLat{Lon: b[0], Lat: b[1]})
}

// end returns the stop that a choice means.
func (l line) end(t carrierTrip, e sim.LineEnd) string {
	switch {
	case e == sim.AtStart:
		return t.from
	case e == sim.AtAlternate && l.alternate != nil:
		return l.alternate.ID
	}
	return t.to
}

// choices are those that make sense on a trip: for one that comes from the airport beside the line, to
// land there is the same as to turn back. Where the trip is when something happens decides some prices.
func (l line) choices(t carrierTrip) (list []sim.LineChoice) {
	l = l.on(t)
	for _, c := range l.kind.Emergency.Choices {
		if c.Ends != sim.AtAlternate || l.alternate != nil && t.from != l.alternate.ID && l.fallback() == l.alternate.ID {
			if t.isWorn {
				c.Price, c.Nearest = sim.WornFee(c.Price), sim.WornFee(c.Nearest)
			}
			list = append(list, c)
		}
	}
	if t.asked != nil {
		if i := l.nearest(t, list); list[i].Nearest > 0 {
			list[i].Price = list[i].Nearest
		}
	}
	return list
}

// nearest is the choice that leads to the nearest place to land.
func (l line) nearest(t carrierTrip, list []sim.LineChoice) (best int) {
	at, _ := l.struckAt(t)
	far := func(c sim.LineChoice) float64 { return straight(at, l.position(l.end(t, c.Ends))) }
	for i, c := range list {
		if far(c) < far(list[best]) {
			best = i
		}
	}
	return best
}

// place is where a carrier is after some part of its driving time, from 0 to 1. The metres count from the first
// stop of the line. A trip that begins beside the line has none, so it gets those of its goal.
func (l line) place(t carrierTrip, part float64) (at [2]float64, meters int64, isOnLine bool) {
	l = l.on(t)
	part = t.wayAt(part)
	gone := int64(float64(l.way.Meters) * part)
	switch {
	case t.from == l.stops[0] && t.to == l.stops[1]:
		return l.way.At(float64(gone)), gone, true
	case t.from == l.stops[1] && t.to == l.stops[0]:
		return l.way.At(float64(l.way.Meters - gone)), l.way.Meters - gone, true
	}
	a, b := l.position(t.from), l.position(t.to)
	if t.to == l.stops[1] {
		meters = l.way.Meters
	}
	return [2]float64{a[0] + (b[0]-a[0])*part, a[1] + (b[1]-a[1])*part}, meters, false
}

// wayOf is how long a trip is, in metres.
func (l line) wayOf(t carrierTrip) float64 {
	l = l.on(t)
	if slices.Contains(l.stops[:], t.from) {
		return float64(l.way.Meters)
	}
	return straight(l.position(t.from), l.position(t.to))
}

// struck is how much of the way was behind a carrier when the emergency came.
func (t carrierTrip) struck() float64 { return float64(t.moved()) / float64(t.drive) }

// moved is how long a carrier had been moving when the emergency came. A boat can have stopped before.
func (t carrierTrip) moved() time.Duration {
	d := t.asked.Sub(t.departs)
	if t.hold != nil && t.near.Before(*t.asked) {
		d -= t.clears.Sub(*t.near)
	}
	return d - t.stood
}

// safe is what happens on a trip if nobody chooses. Without a fixed one, it is the nearest place to land.
func (l line) safe(t carrierTrip) sim.LineChoice {
	list := l.choices(t)
	if i := slices.IndexFunc(list, func(c sim.LineChoice) bool { return c.ID == l.kind.Emergency.Safe }); i >= 0 {
		return list[i]
	}
	return list[l.nearest(t, list)]
}

// asksFor is how long a question waits for an answer, in real time.
func (g *Game) asksFor(e sim.LineEmergency) time.Duration {
	return max(min(g.decideWithin, g.clock.Real(e.Waits)), e.WaitsReal)
}

// timeTable works out a trip. What is still secret is not in it: as long as a question is open, the safe
// choice counts, and as long as nobody can land, a plane waits until its fuel for that is used up.
func (g *Game) timeTable(l line, t carrierTrip) (x lineTime) {
	l = l.on(t)
	if t.legs != nil {
		return g.legTable(l, t)
	}
	now, gone, left := t.departs, 0.0, t.drive
	var at [2]float64 // where it is now
	step := func(until time.Time, to float64, stay *PartStay) {
		p, m, isOnLine := l.place(t, gone)
		q, n, _ := l.place(t, to)
		part := LinePart{StartsAt: now.UnixMilli(), EndsAt: until.UnixMilli(), FromMeters: m, ToMeters: n, Stay: stay}
		if !isOnLine {
			part.Off = &OffLine{From: p, To: q}
		}
		x.parts = append(x.parts, part)
		now, gone, at = until, to, q
	}
	// move does the same, and shows the stops in between that were known before.
	move := func(until time.Time, to float64) {
		start, from, span := now, gone, until.Sub(now)
		when := func(part float64) time.Time {
			return start.Add(time.Duration(float64(span) * (part - from) / (to - from))).Truncate(time.Millisecond)
		}
		if to > from {
			t.plateaus(func(s tripStay, a, b float64) {
				if a, b = max(a, from), min(b, to); a >= b {
					return
				}
				if a > gone {
					step(when(a), a, nil)
				}
				if b == to {
					step(until, b, &PartStay{Kind: s.Kind, Where: s.Where})
				} else {
					step(when(b), b, &PartStay{Kind: s.Kind, Where: s.Where})
				}
			})
		}
		if gone < to || from == to {
			step(until, to, nil)
		}
	}
	// land flies straight to another stop from where it is, and returns whether it has to.
	land := func(stop string) {
		_, m, _ := l.place(t, gone)
		to := l.position(stop)
		until := now.Add(g.clock.Real(l.kind.Air.Flight(straight(at, to)) - l.kind.Air.UpAndDown/2)).Truncate(time.Millisecond)
		x.parts = append(x.parts, LinePart{StartsAt: now.UnixMilli(), EndsAt: until.UnixMilli(), FromMeters: m, ToMeters: m, Off: &OffLine{From: at, To: to}})
		now, at = until, to
	}
	// sail goes on to some part of the way, and for a boat past the shallow place if that is in between.
	sail := func(takes time.Duration, to float64) {
		if t.atAnchor {
			g.sailByDay(l, t, &x, takes, gone, to, &now, move)
			return
		}
		end := now.Add(takes)
		if l.kind.Water != nil {
			if s := t.partAt(l.shallow(t.from)); s >= gone && s < to {
				if x.near = now.Add(time.Duration(float64(takes) * (s - gone) / (to - gone))).Truncate(time.Millisecond); t.near != nil {
					x.near = *t.near
				}
				if t.hold != nil {
					x.until, end = *t.clears, end.Add(t.clears.Sub(x.near))
					move(x.near, s)
					move(x.until, s)
				}
			}
		}
		move(end, to)
	}
	isElsewhere := false
	if t.asked != nil {
		sail(t.moved(), t.struck())
		c, on := l.safe(t), t.goesOn
		if t.choice != nil {
			c, _ = l.kind.Emergency.Choice(*t.choice)
		} else {
			on = new(t.until.Add(g.clock.Real(c.Takes)).Truncate(time.Millisecond))
		}
		move(*on, gone)
		if left = t.drive - t.moved(); c.Slow > 0 {
			left = time.Duration(float64(left) * c.Slow).Truncate(time.Millisecond)
		}
		if c.Ends != sim.AtGoal {
			land(l.end(t, c.Ends))
			isElsewhere = true
		}
	}
	if !isElsewhere {
		end, close := now.Add(left), 1.0
		if l.kind.Air != nil {
			close = max(gone, t.partAt(1-circlesBefore/l.wayOf(t)))
			x.near = end.Add(-time.Duration(float64(left) * (1 - close) / max(1-gone, 1e-9))).Truncate(time.Millisecond)
		}
		if t.hold == nil || l.kind.Water != nil {
			sail(left, 1)
		} else {
			last := end.Sub(x.near)
			move(x.near, close)
			if x.until = t.near.Add(t.wait); t.isClear {
				move(*t.clears, close)
				move(now.Add(last), 1)
			} else {
				if t.wait > 0 {
					move(x.until, close)
				}
				land(l.fallback())
				isElsewhere = true
			}
		}
	}
	x.arrives = now.Add(t.unload)
	_, m, isOnLine := l.place(t, gone)
	last := LinePart{StartsAt: now.UnixMilli(), EndsAt: x.arrives.UnixMilli(), FromMeters: m, ToMeters: m}
	if isElsewhere || !isOnLine {
		last.Off = &OffLine{From: at, To: at}
	}
	x.parts = append(x.parts, last)
	return x
}
