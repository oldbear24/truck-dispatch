package game

import (
	"cmp"
	"context"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The time table of a trip among others. It is stored in legs: when something happens, the leg ends there, and
// another one begins that looks for its place again. What is over never changes. A trip from before there was
// traffic has no legs, and timeTable works it out as before.

type tripLeg struct {
	At    int64      `json:"at"`   // real ms
	From  int64      `json:"from"` // metres on the line
	To    int64      `json:"to"`
	Off   *OffLine   `json:"off,omitempty"` // it flies straight between two points instead
	Ms    int64      `json:"ms"`            // how long it drives, with its stops and without the nights at anchor
	Stays []tripStay `json:"stays"`         // Part counts on this leg

	Starts int     `json:"starts,omitempty"` // the number of its track or stand, where it begins
	Comes  int     `json:"comes,omitempty"`  // and at its goal
	Ends   string  `json:"ends"`             // stop
	Why    string  `json:"why,omitempty"`    // what has ended the leg before
	Cut    *legCut `json:"cut,omitempty"`    // it ended early

	// Only for a ship: how the weather lets it go, and how fast it is in a calm sea. All parts of a leg are parts of its
	// time, and Pace turns them into parts of its way.
	Pace sim.Pace `json:"pace,omitempty"`
	Kmh  float64  `json:"kmh,omitempty"`
	// It follows the icebreaker where it is in the ice.
	Convoy bool `json:"convoy,omitempty"`
}

// legCut is where a leg has ended because something has happened.
type legCut struct {
	At     int64      `json:"at"`
	Part   float64    `json:"part"`  // of the way of the leg
	Moved  int64      `json:"moved"` // ms until there, without its stops
	Meters int64      `json:"meters"`
	Point  [2]float64 `json:"point"`
}

// moves is how long a leg drives without its stops.
func (x tripLeg) moves() time.Duration {
	d := ms(x.Ms)
	for _, s := range x.Stays {
		d -= ms(s.Ms)
	}
	return d
}

// at returns where a carrier is after some part of the way of a leg.
func (x tripLeg) at(l line, part float64) (point [2]float64, meters int64) {
	if o := x.Off; o != nil {
		return [2]float64{o.From[0] + (o.To[0]-o.From[0])*part, o.From[1] + (o.To[1]-o.From[1])*part}, x.To
	}
	meters = x.From + int64(math.Round(float64(x.To-x.From)*x.Pace.WayAt(part)))
	return l.way.At(float64(meters)), meters
}

// legRun walks along a leg.
type legRun struct {
	tripLeg
	start  time.Time
	nights []stay
}

func (g *Game) runs(t carrierTrip, x tripLeg) legRun {
	r := legRun{tripLeg: x, start: time.UnixMilli(x.At)}
	r.nights, _ = g.staysOf(t.atAnchor, r.start, ms(x.Ms))
	return r
}

// when is the moment in which it has driven and stood for so long.
func (r legRun) when(d time.Duration) time.Time {
	at := r.start.Add(d)
	for _, n := range r.nights {
		if at.After(n.from) {
			at = at.Add(n.until.Sub(n.from))
		}
	}
	return at.Truncate(time.Millisecond)
}

// after is how long it has driven and stood when it leaves a part of its way.
func (r legRun) after(part float64) time.Duration {
	d := time.Duration(float64(r.moves()) * part)
	for _, s := range r.Stays {
		if s.Part <= part+nearly {
			d += ms(s.Ms)
		}
	}
	return d
}

// movedAt is how long it has driven at a moment, without its stops. All of that is in whole milliseconds, so nothing gets
// lost when a trip goes on after something has happened.
func (r legRun) movedAt(at time.Time) time.Duration {
	d := at.Sub(r.start)
	for _, n := range r.nights {
		if at.After(n.from) {
			d -= sooner(n.until, at).Sub(n.from)
		}
	}
	for _, s := range r.Stays {
		before := time.Duration(float64(r.moves()) * s.Part)
		if d <= before {
			break
		}
		if d <= before+ms(s.Ms) {
			d = before
			break
		}
		d -= ms(s.Ms)
	}
	return max(0, min(d, r.moves()))
}

// cut ends the leg that a trip is on. Something has happened.
func (g *Game) cut(l line, t *carrierTrip, at time.Time) {
	l = l.on(*t)
	t.legs = slices.Clone(t.legs)
	x := &t.legs[len(t.legs)-1]
	moved := g.runs(*t, *x).movedAt(at)
	part := float64(moved) / float64(max(x.moves(), 1))
	point, meters := x.at(l, part)
	x.Cut = &legCut{at.UnixMilli(), part, moved.Milliseconds(), meters, point}
}

// struckAt is where the emergency of a trip has happened.
func (l line) struckAt(t carrierTrip) (point [2]float64, meters int64) {
	if t.legs == nil {
		point, meters, _ = l.place(t, t.struck())
		return point, meters
	}
	for _, x := range t.legs {
		if x.Cut != nil && x.Cut.At == t.asked.UnixMilli() {
			return x.Cut.Point, x.Cut.Meters
		}
	}
	return l.position(t.from), 0
}

// left is how long a trip still has to drive when its leg was cut.
func (x tripLeg) left() time.Duration { return x.moves() - ms(x.Cut.Moved) }

// goesOnFrom is the leg to the goal after another one was cut, and the places that it needs. Without somebody who
// knows what is taken, it does not wait for others.
func (g *Game) goesOnFrom(l line, t carrierTrip, last tripLeg, at time.Time, moves time.Duration, why string, taken sim.Taken) (x tripLeg, slots []sim.Slot) {
	return g.goesOnWith(l, t, last, at, moves, last.Pace.Rest(last.Cut.Part), nil, why, taken)
}

// goesOnWith is the same for a ship, for which the weather can have changed.
func (g *Game) goesOnWith(l line, t carrierTrip, last tripLeg, at time.Time, moves time.Duration, pace sim.Pace, storms []sim.SeaStand, why string, taken sim.Taken) (x tripLeg, slots []sim.Slot) {
	l = l.on(t)
	x = tripLeg{Pace: pace, Kmh: last.Kmh, Convoy: last.Convoy, At: at.UnixMilli(), From: last.Cut.Meters, To: last.To, Ends: t.to, Why: why, Stays: []tripStay{}}
	if last.Off != nil {
		x.Off = &OffLine{From: last.Cut.Point, To: last.Off.To}
	}
	run := g.runOf(l, t.from, t.to, at, g.gameTime(moves), t.unload, t.atAnchor, t.cranes)
	run.IsUnderway, run.Behind, run.IsFirst, run.Pace = true, run.Part(last.Cut.Meters), l.isFirst(why), pace
	if last.Off != nil {
		run.Behind = last.Cut.Part
	}
	// What has nothing to do with others is still there.
	fixed := fixedStops{river: sim.RiverStops{Storms: storms}}
	for _, s := range last.Stays {
		if s.Part <= last.Cut.Part+nearly {
			continue
		}
		switch s.Kind {
		case sim.StayWorks, sim.StaySnow:
			fixed.rail = append(fixed.rail, sim.Stay{Kind: s.Kind, Spot: sim.WaySpot{Name: s.Where, Meters: s.Meters}, Takes: g.gameTime(ms(s.Ms)), Price: s.Price})
		case sim.StayBridge:
			fixed.river.Bridge = true
		case sim.StayLock:
			fixed.river.Lock = true
		}
	}
	if taken == nil {
		taken = func(sim.Slot) *sim.Who { return nil }
		l.kind.Way.HasOthers = false
	}
	found := g.findPlace(l, run, sim.WayMode{Passes: l.passes(t.mode)}, fixed, taken)
	x.Stays = append(x.Stays, l.staysOf(g, run, found)...)
	x.Ms, x.Comes = moves.Milliseconds(), l.comesTo(found.Slots, t.to)
	for _, s := range x.Stays {
		x.Ms += s.Ms
	}
	return x, found.Slots
}

// isFirst reports whether a carrier goes before all others after something has happened: a plane with a fire on board.
func (l line) isFirst(why string) bool { return l.kind.Air != nil && why == l.kind.Emergency.Kind }

// passes is how many trains a mode lets pass.
func (l line) passes(mode string) int {
	m, _ := l.kind.Way.Mode(mode)
	return m.Passes
}

func (l line) comesTo(slots []sim.Slot, stop string) int {
	for _, space := range []sim.Space{sim.Stand, sim.Track, sim.Berth} {
		if n := numberOf(slots, space, stop); n > 0 {
			return n
		}
	}
	return 0
}

// fliesTo is the leg of a plane that lands somewhere else than it wanted. If the runway there is taken, it flies
// slower, so that it comes at the right moment.
func (g *Game) fliesTo(l line, t carrierTrip, last tripLeg, stop string, at time.Time, why string, taken sim.Taken) (x tripLeg, slots []sim.Slot) {
	to := l.position(stop)
	takes := l.kind.Air.Flight(straight(last.Cut.Point, to)) - l.kind.Air.UpAndDown/2
	x = tripLeg{At: at.UnixMilli(), From: last.Cut.Meters, To: last.Cut.Meters, Off: &OffLine{From: last.Cut.Point, To: to}, Ends: stop, Why: why, Stays: []tripStay{}}
	if taken != nil && l.kind.Way.HasOthers {
		cranes := t.cranes
		if stop != t.to {
			cranes[1] = 0 // the own one is not here
		}
		run := g.runOf(l, t.from, stop, at, takes, t.unloadsAt(stop), false, cranes)
		run.IsUnderway, run.IsFirst = true, l.isFirst(why)
		found := g.findPlace(l, run, sim.WayMode{}, fixedStops{}, taken)
		for _, s := range found.Stays {
			takes += s.Takes
		}
		slots, x.Comes = found.Slots, l.comesTo(found.Slots, stop)
	}
	x.Ms = g.clock.Real(takes).Milliseconds()
	return x, slots
}

// legsNow are the legs of a trip as far as somebody can know them now. As long as a question is open, the safe choice
// counts, and as long as nobody can land, a plane waits until its fuel for that is used up.
func (g *Game) legsNow(l line, t carrierTrip) []tripLeg {
	last := t.legs[len(t.legs)-1]
	if last.Cut == nil {
		return t.legs
	}
	var x tripLeg
	switch {
	case t.asks():
		c := l.safe(t)
		x, _ = g.legAfterChoice(l, t, last, c, t.until.Add(g.clock.Real(c.Takes)).Truncate(time.Millisecond), nil)
	case t.holds():
		x, _ = g.fliesTo(l, t, last, l.on(t).fallback(), t.near.Add(t.wait), *t.hold, nil)
	default:
		return t.legs
	}
	return append(slices.Clone(t.legs), x)
}

// legAfterChoice is how a trip goes on after an emergency.
func (g *Game) legAfterChoice(l line, t carrierTrip, last tripLeg, c sim.LineChoice, on time.Time, taken sim.Taken) (tripLeg, []sim.Slot) {
	if c.Ends != sim.AtGoal {
		return g.fliesTo(l, t, last, l.end(t, c.Ends), on, l.kind.Emergency.Kind, taken)
	}
	left := last.left()
	if c.Slow > 0 {
		left = time.Duration(float64(left) * c.Slow).Truncate(time.Millisecond)
	}
	return g.goesOnFrom(l, t, last, on, left, l.kind.Emergency.Kind, taken)
}

// Phases of a trip, besides the kinds of its stops.
const (
	phaseBoarding  = "boarding" // a plane takes its loads
	phaseLoading   = "loading"
	phaseTaxiOut   = "taxiOut"
	phaseTakeOff   = "takeOff"
	phaseClimb     = "climb"
	phaseCruise    = "cruise"
	phaseDescent   = "descent"
	phaseApproach  = "approach"
	phaseLanding   = "landing"
	phaseTaxiIn    = "taxiIn"
	phaseUnloading = "unloading"
	phaseDrive     = "drive"
	phaseAnchor    = "anchor" // a night of a boat
	phaseEmergency = "emergency"

	// phaseLandsFirst is the descent of a plane with a fire on board, for which all others make room.
	phaseLandsFirst = "landsFirst"
)

// How long these take, in game time. Together, they are a bit more than UpAndDown, because they have a way of their own.
const (
	takeOffTakes = time.Minute
	climbTakes   = 5 * time.Minute
	descentTakes = 6 * time.Minute
	landingTakes = time.Minute
)

const (
	taxiKmh, pushKmh = 25, 5

	firstWaits = 90 // metres from the end of the taxiway, because that is on the runway already
	nextWaits  = 70 // behind the one in front
	rollTakes  = 20 * time.Second
)

// PartGround is a place beside the line, see lines.Places. A plane moves there. For a train or a boat, only the name
// says something.
type PartGround struct {
	Way  string `json:"way"`
	From int64  `json:"from"`
	To   int64  `json:"to"`
}

func (g *Game) taxies(meters int64, kmh float64) time.Duration {
	return g.clock.Real(time.Duration(float64(meters) / 1000 / kmh * float64(time.Hour)))
}

// legTable is the time table of a trip with legs. While a runway is closed, a plane can use the other one.
func (g *Game) legTable(l line, t carrierTrip) (x lineTime) {
	x = g.legTableOn(l, t)
	if l.kind.Air == nil {
		return x
	}
	out, in := g.runwaysOf(l, t, x.parts, g.closedNow())
	if out.ID == "" && in.ID == "" {
		return x
	}
	l.out, l.in = out.ID, in.ID
	x = g.legTableOn(l, t)
	x.parts = l.overRunways(t, x.parts, out, in)
	return x
}

func (g *Game) legTableOn(l line, t carrierTrip) (x lineTime) {
	legs := g.legsNow(l, t)
	add := func(p LinePart) {
		if p.EndsAt > p.StartsAt {
			x.parts = append(x.parts, p)
		}
	}
	x.parts = append(x.parts, g.beforeLeaving(l, t, legs[0])...)
	for i, leg := range legs {
		for _, p := range g.legParts(l, t, leg) {
			add(p)
		}
		if leg.Cut == nil || i+1 == len(legs) {
			continue
		}
		// It stands or circles until it goes on.
		p := LinePart{StartsAt: leg.Cut.At, EndsAt: legs[i+1].At, FromMeters: leg.Cut.Meters, ToMeters: leg.Cut.Meters, Phase: phaseEmergency}
		if why := legs[i+1].Why; l.kind.Air != nil && why != l.kind.Emergency.Kind {
			p.Phase = sim.StayHolding
		} else if why == lowWater {
			p.Phase = lowWater
		}
		if leg.Off != nil {
			p.Off = &OffLine{From: leg.Cut.Point, To: leg.Cut.Point}
		}
		add(p)
	}
	last := legs[len(legs)-1]
	r := g.runs(t, last)
	lands := r.when(ms(last.Ms))
	x.arrives = lands.Add(t.unloadsAt(last.Ends))
	x.parts = append(x.parts, g.afterComing(l, last, lands, x.arrives)...)

	if l.kind.Sea != nil {
		if at, ok := g.nextLook(l, t, r); ok {
			x.near = at
		}
		return x
	}

	// What a plane sees near its goal, and a boat at the shallow place.
	switch part, ok := l.nearPart(t, last); {
	case t.near != nil:
		x.near = *t.near
		if l.kind.Air != nil {
			x.until = t.near.Add(t.wait)
		} else if t.clears != nil {
			x.until = *t.clears
		}
	case ok:
		x.near = r.when(r.after(part))
	}
	return x
}

// nearPart is the part of a leg after which a plane sees the weather at its goal, or a boat is at the shallow place.
func (l line) nearPart(t carrierTrip, x tripLeg) (part float64, ok bool) {
	switch {
	case l.kind.Air != nil && x.Ends == t.to:
		far := math.Abs(float64(x.To - x.From))
		if x.Off != nil {
			far = straight(x.Off.From, x.Off.To)
		}
		return max(0, 1-circlesBefore/max(far, 1)), true
	case l.kind.Water != nil && x.To != x.From:
		part = (l.kind.Water.ShallowMeters - float64(x.From)) / float64(x.To-x.From)
		return part, part > nearly && part < 1
	}
	return 0, false
}

// legParts are the parts of a leg, until it was cut.
func (g *Game) legParts(l line, t carrierTrip, leg tripLeg) (parts []LinePart) {
	r, moves := g.runs(t, leg), float64(leg.moves())
	until := int64(math.MaxInt64)
	if leg.Cut != nil {
		until = leg.Cut.At
	}
	add := func(from, to time.Time, a, b float64, phase string, stay *tripStay) {
		p := LinePart{StartsAt: from.UnixMilli(), EndsAt: min(to.UnixMilli(), until), Phase: phase}
		if p.EndsAt <= p.StartsAt {
			return
		}
		if p.EndsAt == until && b > a {
			b = leg.Cut.Part
		}
		var pa, pb [2]float64
		pa, p.FromMeters = leg.at(l, a)
		pb, p.ToMeters = leg.at(l, b)
		if leg.Off != nil {
			p.Off = &OffLine{From: pa, To: pb}
		}
		if stay != nil {
			p.Stay = &PartStay{stay.Kind, stay.Where, stay.By}
			p.Ground = l.waitsAt(t, *stay)
		}
		parts = append(parts, p)
	}
	// spends drives from one part of the way to another, or stands at one place, and rests in the nights.
	spends := func(takes time.Duration, a, b float64, from time.Duration, phase string, stay *tripStay) {
		now, end, at := r.when(from), r.when(from+takes), a
		for _, n := range r.nights {
			if n.from.Before(now) || !n.from.Before(end) {
				continue
			}
			to := min(b, at+float64(n.from.Sub(now))/max(moves, 1))
			add(now, n.from, at, to, phase, stay)
			add(n.from, n.until, to, to, phaseAnchor, nil)
			now, at = n.until, to
		}
		add(now, end, at, b, phase, stay)
	}
	// Planes have more phases, which change at some parts of the way.
	type border struct {
		part  float64
		phase string // from here on
	}
	borders := []border{{0, phaseDrive}}
	for i, s := range leg.Pace { // a ship
		b := border{0, cmp.Or(s.Phase, phaseDrive)}
		if i == 0 {
			borders = nil
		} else {
			b.part = leg.Pace[i-1].Time
		}
		borders = append(borders, b)
	}
	if l.kind.Air != nil {
		share := func(d time.Duration) float64 { return float64(g.clock.Real(d)) / max(moves, 1) }
		near, _ := l.nearPart(t, leg)
		if leg.Ends != t.to {
			near = 1 - share(descentTakes)/2
		}
		borders = []border{{0, phaseCruise}, {max(0, near-share(descentTakes)), phaseDescent}, {near, phaseApproach}, {max(near, 1-share(landingTakes)), phaseLanding}}
		if l.isFirst(leg.Why) {
			borders[1].phase = phaseLandsFirst
		}
		if leg.Why == "" {
			borders = append([]border{{0, phaseTakeOff}, {share(takeOffTakes), phaseClimb}, {share(takeOffTakes + climbTakes), phaseCruise}}, borders[1:]...)
		}
	}
	gone, done := 0.0, time.Duration(0)
	to := func(part float64) {
		for i, b := range borders {
			end := 1.0
			if i+1 < len(borders) {
				end = borders[i+1].part
			}
			a, z := max(gone, b.part), min(part, end)
			if z > a {
				spends(time.Duration(moves*(z-a)), a, z, done, b.phase, nil)
				done += time.Duration(moves*z) - time.Duration(moves*a)
				gone = z
			}
		}
	}
	for i := range leg.Stays {
		s := &leg.Stays[i]
		to(s.Part)
		from, end := r.when(done), r.when(done+ms(s.Ms))
		if done += ms(s.Ms); s.Kind == sim.StayQueue {
			parts = append(parts, g.queues(l, t, leg, *s, from, end, until)...)
			continue
		}
		spends(ms(s.Ms), gone, gone, done-ms(s.Ms), s.Kind, s)
	}
	to(1)
	// Rounding must not leave gaps, not even of a millisecond.
	if len(parts) > 0 {
		parts[0].StartsAt = leg.At
		if parts[len(parts)-1].EndsAt = until; leg.Cut == nil {
			parts[len(parts)-1].EndsAt = r.when(ms(leg.Ms)).UnixMilli()
		}
	}
	for i := 1; i < len(parts); i++ {
		parts[i].StartsAt = parts[i-1].EndsAt
	}
	return parts
}

// waitsAt is the place beside the line where somebody waits.
func (l line) waitsAt(t carrierTrip, s tripStay) *PartGround {
	kind, at := "", s.Where
	switch {
	case l.kind.Air != nil && s.Kind == sim.StayIce:
		if p, ok := l.ground("out", t.from, max(t.legs[0].Starts, 1)); ok {
			x := p.Meters - firstWaits - nextWaits*int64(t.legs[0].inFront()+1)
			return &PartGround{p.ID, x, x}
		}
		return nil
	case l.kind.Air != nil:
		return nil
	case l.kind.Water != nil && (s.Kind == sim.StayOncoming || s.Kind == sim.StayLockQueue):
		kind = "wait"
	case l.kind.Water != nil && s.Kind == sim.StayBerth && s.Part > 0:
		kind, at = "anchor", t.to
	case l.kind.Water == nil && s.Part > 0 && s.Kind != sim.StaySignal:
		kind = "side"
	default:
		return nil
	}
	p, ok := l.ground(kind, at, 0)
	if !ok {
		return nil
	}
	if kind == "wait" {
		return l.narrowWait(at, t.from == l.stops[1])
	}
	return &PartGround{Way: p.ID}
}

// inFront is how many are before a plane when it comes to the runway.
func (x tripLeg) inFront() int {
	for _, s := range x.Stays {
		if s.Kind == sim.StayQueue {
			return s.Before
		}
	}
	return 0
}

// queues is the line before the runway. Whenever somebody in front takes off, everybody moves up.
func (g *Game) queues(l line, t carrierTrip, leg tripLeg, s tripStay, from, end time.Time, until int64) (parts []LinePart) {
	way, ok := l.ground("out", t.from, max(leg.Starts, 1))
	point, meters := leg.at(l, 0)
	place := func(n int) int64 { return max(way.Meters-firstWaits-nextWaits*int64(n), 0) }
	now, before, at := from.UnixMilli(), s.Before, place(s.Before)
	add := func(to, a, b int64) {
		if to = min(to, end.UnixMilli(), until); to <= now {
			return
		}
		p := LinePart{StartsAt: now, EndsAt: to, FromMeters: meters, ToMeters: meters, Phase: sim.StayQueue, Before: new(before), Stay: &PartStay{s.Kind, s.Where, s.By}}
		if ok {
			p.Ground = &PartGround{way.ID, a, b}
		}
		if leg.Off != nil {
			p.Off = &OffLine{From: point, To: point}
		}
		parts, now = append(parts, p), to
	}
	roll := g.clock.Real(rollTakes).Milliseconds()
	for _, up := range s.Ups {
		if before == 0 {
			break
		}
		add(from.UnixMilli()+up, at, at)
		before--
		add(now+roll, at, place(before))
		at = place(before)
	}
	add(end.UnixMilli()-roll, at, at)
	add(end.UnixMilli(), at, way.Meters) // onto the runway
	return parts
}

// beforeLeaving is what a carrier does before its departure, while it is still at its stop.
func (g *Game) beforeLeaving(l line, t carrierTrip, leg tripLeg) (parts []LinePart) {
	point, meters := leg.at(l, 0)
	part := func(from, to time.Time, phase string, ground *PartGround) {
		if !to.After(from) {
			return
		}
		p := LinePart{StartsAt: from.UnixMilli(), EndsAt: to.UnixMilli(), FromMeters: meters, ToMeters: meters, Phase: phase, Ground: ground}
		if leg.Off != nil {
			p.Off = &OffLine{From: point, To: point}
		}
		parts = append(parts, p)
	}
	begins := t.departs.Add(-g.clock.Real(l.kind.Sooner(l.kind.Closes, t.cranes[0]))).Truncate(time.Millisecond)
	if l.kind.Air == nil {
		var ground *PartGround
		if p, ok := l.ground("track", t.from, leg.Starts); ok && leg.Starts > 0 {
			ground = &PartGround{Way: p.ID}
		}
		part(begins, t.departs, phaseLoading, ground)
		return parts
	}
	way, ok := l.ground("out", t.from, max(leg.Starts, 1))
	if !ok {
		part(begins, t.departs, phaseBoarding, nil)
		return parts
	}
	goal := way.Meters
	if len(leg.Stays) > 0 && leg.Stays[0].Part < nearly { // it does not come to the runway at once
		n := int64(leg.inFront())
		if leg.Stays[0].Kind != sim.StayQueue {
			n++
		}
		goal = max(way.Meters-firstWaits-nextWaits*n, way.Push)
	}
	taxi, push := g.taxies(goal-way.Push, taxiKmh), g.taxies(way.Push, pushKmh)
	rolls := t.departs.Add(-taxi).Truncate(time.Millisecond)
	leaves := rolls.Add(-push).Truncate(time.Millisecond)
	part(begins, leaves, phaseBoarding, &PartGround{way.ID, 0, 0})
	part(leaves, rolls, phaseTaxiOut, &PartGround{way.ID, 0, way.Push})
	part(rolls, t.departs, phaseTaxiOut, &PartGround{way.ID, way.Push, goal})
	return parts
}

// afterComing is what happens between the arrival and the moment in which the loads are in the store.
func (g *Game) afterComing(l line, leg tripLeg, from, to time.Time) (parts []LinePart) {
	point, meters := leg.at(l, 1)
	part := func(from, to time.Time, phase string, ground *PartGround) {
		p := LinePart{StartsAt: from.UnixMilli(), EndsAt: to.UnixMilli(), FromMeters: meters, ToMeters: meters, Phase: phase, Ground: ground}
		if leg.Off != nil {
			p.Off = &OffLine{From: point, To: point}
		}
		parts = append(parts, p)
	}
	kind := "track"
	if l.kind.Air != nil {
		kind = "in"
	}
	way, ok := l.ground(kind, leg.Ends, max(leg.Comes, 1))
	switch {
	case !ok || l.kind.Water != nil:
		part(from, to, phaseUnloading, nil)
	case l.kind.Air == nil:
		part(from, to, phaseUnloading, &PartGround{Way: way.ID})
	default:
		stops := sooner(from.Add(g.taxies(way.Meters, taxiKmh)).Truncate(time.Millisecond), to)
		part(from, stops, phaseTaxiIn, &PartGround{way.ID, 0, way.Meters})
		if to.After(stops) {
			part(stops, to, phaseUnloading, &PartGround{way.ID, way.Meters, way.Meters})
		}
	}
	return parts
}

// firstLeg is a whole trip as it is planned.
func (g *Game) firstLeg(p CarrierPlan) tripLeg {
	l := p.line
	x := tripLeg{At: p.departs.UnixMilli(), To: l.way.Meters, Ms: p.drive.Milliseconds(), Stays: listed(p.stays), Ends: p.to, Pace: p.pace, Kmh: p.shipKmh(), Convoy: p.convoy, Starts: l.comesTo(p.slots, p.from), Comes: l.comesTo(p.slots, p.to)}
	if p.from == l.stops[1] {
		x.From, x.To = x.To, x.From
	}
	if !l.hasOwnWay(p.from) {
		x.Off = &OffLine{From: l.position(p.from), To: l.position(p.to)}
		if p.to == l.stops[0] {
			x.To = 0
		}
		x.From = x.To
		return x
	}
	// Nobody takes off and lands at the very ends of a runway.
	if way, ok := l.ground("out", p.from, max(x.Starts, 1)); ok {
		x.From = way.At
	}
	if way, ok := l.ground("in", p.to, max(x.Comes, 1)); ok {
		x.To = way.At
	}
	return x
}

// circles is how long a plane waits in the air as planned.
func circles(stays []tripStay) (d time.Duration) {
	for _, s := range stays {
		if s.Kind == sim.StayHolding {
			d += ms(s.Ms)
		}
	}
	return d
}

// nextLeg lets a trip go on after its leg was cut, and reserves what it needs from then on. The caller holds lockTraffic.
func (g *Game) nextLeg(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, find func(last tripLeg, taken sim.Taken) (tripLeg, []sim.Slot)) error {
	now, err := g.slotsOn(ctx, tx, l, t.id)
	if err != nil {
		return err
	}
	x, slots := find(t.legs[len(t.legs)-1], now.who)
	if l.isFirst(x.Why) {
		if err := now.makeRoom(ctx, tx, t.id, slots); err != nil {
			return err
		}
	}
	t.legs = append(slices.Clone(t.legs), x)
	// It can still have a cell that has begun before.
	rows, err := tx.Query(ctx, `SELECT place, cell FROM line_slot WHERE trip_id = $1 AND moved_from IS NULL`, t.id)
	if err != nil {
		return err
	}
	old, err := pgx.CollectRows(rows, pgx.RowToStructByPos[sim.Slot])
	if err != nil {
		return err
	}
	slots = slices.DeleteFunc(slots, func(s sim.Slot) bool { return slices.Contains(old, s) })
	return keepSlots(ctx, tx, l, t.id, t.from, slots)
}

// nextPlace looks for the next departure for which there is a place, as far ahead as one can plan.
func (g *Game) nextPlace(ctx context.Context, q querier, p CarrierPlan, m sim.WayMode, moves time.Duration, cargo []string) (*int64, error) {
	last := g.now().Add(g.clock.Real(lineAhead)).Truncate(time.Millisecond)
	var list []time.Time
	if p.line.kind.Every > 0 {
		list = g.departures(p.line.kind, lineDepartures)
	} else {
		step := 10 * time.Minute
		if p.line.kind.Water != nil || p.line.kind.Sea != nil {
			step = 30 * time.Minute
		}
		for at := p.departs.Add(g.clock.Real(step)); !at.After(last); at = at.Add(g.clock.Real(step)) {
			list = append(list, at.Truncate(time.Millisecond))
		}
	}
	for _, at := range list {
		if !at.After(p.departs) {
			continue
		}
		p.departs = at
		if _, err := g.staysOn(ctx, q, &p, m, moves, cargo); err != nil {
			return nil, err
		}
		if !p.isFull {
			return new(at.UnixMilli()), nil
		}
	}
	return nil, nil
}
