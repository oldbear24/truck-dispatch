package sim

import (
	"slices"
	"time"
)

// HoursRules is one region's driving-time rule pack.
type HoursRules struct {
	MaxContinuousDrive time.Duration // driving allowed before a break
	Break              time.Duration
	DailyDrive         time.Duration
	ExtendedDailyDrive time.Duration // allowed while the driver has extensions left
	MaxShift           time.Duration // start of shift to start of daily rest
	DailyRest          time.Duration
	WeeklyExtensions   int // extended days available per calendar week
}

// EURules follows Regulation (EC) 561/2006 for daily limits. MaxShift is the
// 24 h period minus the 11 h regular rest. Weekly and fortnightly limits,
// split breaks and reduced rests are not modelled yet.
var EURules = HoursRules{
	MaxContinuousDrive: 4*time.Hour + 30*time.Minute,
	Break:              45 * time.Minute,
	DailyDrive:         9 * time.Hour,
	ExtendedDailyDrive: 10 * time.Hour,
	MaxShift:           13 * time.Hour,
	DailyRest:          11 * time.Hour,
	WeeklyExtensions:   2,
}

// withEarlyStops are the rules for somebody who does not know where the stops
// are, and wants to be sure that a driver finds one in time. Without this, about
// 1 of 1,000 loads that somebody takes at the last moment would arrive late, and
// then by up to 10 hours, because the driver needs one more daily rest.
func (r HoursRules) withEarlyStops() HoursRules {
	r.MaxContinuousDrive -= earlyStop
	r.DailyDrive -= 2 * earlyStop // both the break and the rest can be early
	r.MaxShift -= earlyStop
	return r
}

// DriverHours is what a driver has already used. The zero value is a rested
// driver without extended days.
type DriverHours struct {
	SinceBreak     time.Duration `json:"sinceBreak"`
	DrivenToday    time.Duration `json:"drivenToday"`
	OnShift        time.Duration `json:"onShift"`
	ExtensionsLeft int           `json:"extensionsLeft"`
}

// AfterIdle returns the driver's hours after standing still between two game
// times: long enough counts as a break or a daily rest, and a new week renews
// the extended days. A rested driver stays rested, because a shift starts with
// work and not with waiting for it.
func (h DriverHours) AfterIdle(r HoursRules, from, to time.Time) DriverHours {
	idle := max(to.Sub(from), 0)
	if weekOf(from) != weekOf(to) {
		h.ExtensionsLeft = r.WeeklyExtensions
	}
	switch {
	case h.OnShift == 0:
	case idle >= r.DailyRest:
		h.SinceBreak, h.DrivenToday, h.OnShift = 0, 0, 0
	case idle >= r.Break:
		h.SinceBreak = 0
		h.OnShift += idle
	default:
		h.OnShift += idle
	}
	return h
}

func weekOf(t time.Time) [2]int {
	year, week := t.UTC().ISOWeek()
	return [2]int{year, week}
}

type SegmentKind string

const (
	Load   SegmentKind = "load"
	Drive  SegmentKind = "drive"
	Break  SegmentKind = "break"
	Rest   SegmentKind = "rest"
	Unload SegmentKind = "unload"
	Wait   SegmentKind = "wait"   // for example in a traffic jam
	Repair SegmentKind = "repair" // broken down
	Park   SegmentKind = "park"   // waits because the player wants that

	Shop       SegmentKind = "workshop"    // gets new parts
	Service    SegmentKind = "service"     // in the own workshop
	Swap       SegmentKind = "swap"        // takes another trailer
	Refuel     SegmentKind = "refuel"      // fills up, at the beginning of a leg or at a stop
	Check      SegmentKind = "check"       // the police weighs the vehicle
	UnloadRest SegmentKind = "unload_rest" // waits for the truck that takes what is too heavy

	Harbour SegmentKind = "harbour" // waits in a port for the ferry
	AtSea   SegmentKind = "ferry"
)

// Way says which road a vehicle is on during a segment.
type Way int

const (
	Main   Way = iota // that of the leg
	ToStop            // from there to a stop away from the road
	FromStop
	Around // another road for a part of the leg
)

// Segment is one timed stage of a trip, in game time from departure. It belongs
// to one leg, also while the truck stands still. DriveFrom and DriveTo are the
// driving time completed at each end on the road that Way names; its profile
// turns them into a position.
type Segment struct {
	Kind      SegmentKind
	Leg       int
	Way       Way
	Stop      int // counted from 1 in the stops of the leg, 0 for none
	Hold      int // the same for its holds
	Start     time.Duration
	End       time.Duration
	DriveFrom time.Duration
	DriveTo   time.Duration
}

// Leg is one drive of a trip, from one stop to the next, and the work before
// and after it. Breaks and rests come on top.
type Leg struct {
	Shop    time.Duration // to replace worn parts, before everything else
	Service time.Duration // in the own workshop, after that

	Swap   time.Duration // to change the trailer, after that
	Refuel time.Duration // to fill up in the city where the leg begins, after that
	Load   time.Duration
	Drive  time.Duration
	Unload time.Duration
	SwapAt time.Duration // to change the trailer where the leg ends, after that

	Stops  []Stop    // where the driver can take a break or rest, by At. Without any, that is possible everywhere.
	Holds  []Hold    // by At
	Around *Bypass   // nil to stay on the road
	Pumps  []Pump    // where the driver fills up on the way, at most once on a trip
	Shut   []Shut    // stops that are closed
	Parks  []Parking // where it has waited because the player wanted that, by the way to there
	Turn   *Turn     // nil to drive to the end
	Sea    *Crossing // nil for nearly all
}

// Parking is a wait at a stop of a leg, after a break or rest that is due there, and
// after everything else that happens at the same point. For the driver, it is the same as
// standing still in a city, see AfterIdle.
type Parking struct {
	Stop int // counted from 1 in the stops of the leg
	For  time.Duration

	Before time.Duration // that it has waited for the ferry until then, in a port
}

// Turn takes a vehicle off its way at a stop of a leg: right at the road, or where it
// stands already. The driver goes on planning with the whole trip until then, so nothing
// before that changes.
type Turn struct {
	Stop   int   // counted from 1 in the stops of the leg. 0 for the end of the leg.
	AtOnce bool  // the trip is over when the vehicle gets there. Otherwise the driver first takes a break or rest that is due.
	Then   []Leg // in place of the rest of the trip. Without any, it is over.

	Before time.Duration // that it has waited for the ferry until then, in a port
}

// Pump is a stop right at the road of a leg where the driver wants to fill up. It is
// work, so it comes after a break or a rest that is due there, and before everything
// that happens on the road at the same point. If another road leads around it, or if
// it is closed, there is no fuel.
type Pump struct {
	Stop int // counted from 1 in the stops of the leg
	For  time.Duration

	// While the driver wants to go there, in game time from departure. When the place
	// closes, it is another one from then on. 0 for the whole trip.
	From, Until time.Duration
}

// Shut is a time in which a stop is closed. The driver knows nothing of it before he
// hears of it, and then also how long it takes. Whoever has left the road for a stop
// still gets in, and whoever stands there finishes the break.
type Shut struct {
	Stop        int           // counted from 1 in the stops of the leg
	From, Until time.Duration // in game time from departure
	Heard       time.Duration // the same, 0 or less for what everybody knew before the departure
	OnlyFuel    bool          // one can still stand there
}

// Stop is a real place where a vehicle can stand. Most are at the road. For the
// others, the vehicle leaves it for a while.
type Stop struct {
	At, Back time.Duration // driving time on the leg when it leaves the road, and that of where it is back. The same at the road.
	In, Out  time.Duration // how long the drives to the stop and back take, 0 at the road
}

func (s Stop) isAway() bool { return s.In+s.Out > 0 }

// extra is how much longer the drive gets.
func (s Stop) extra() time.Duration { return s.In + s.Out - (s.Back - s.At) }

// Hold makes a vehicle stand still in the middle of the road. It can be at the
// same point as a stop. Then the driver takes a break there first, if one is
// due.
type Hold struct {
	Kind        SegmentKind
	At          time.Duration // driving time on the leg
	For         time.Duration
	From, Until time.Duration // when it is there, in game time from departure. 0 and 0 for always.
}

// stops reports whether a vehicle has to wait that comes now.
func (h Hold) stops(now time.Duration) bool {
	return h.For > 0 && (h.From == 0 && h.Until == 0 || now >= h.From && now < h.Until)
}

// Bypass replaces a part of the road of a leg by another one, without stops.
type Bypass struct {
	At, Back, Take time.Duration

	// Ahead is how much driving time before that the driver hears of it, and can
	// look for another place to stop. For a vehicle that is on the road already, it
	// may not be more than what is left to drive there. 0 for a surprise.
	Ahead time.Duration
}

func (b *Bypass) extra() time.Duration { return b.Take - (b.Back - b.At) }

// leadsSomewhere reports whether a vehicle can use it on a leg.
func (b *Bypass) leadsSomewhere(l Leg) bool {
	return b != nil && b.At >= 0 && b.Back > b.At && b.Back <= l.Drive && b.Take >= 0 && (l.Sea == nil || b.Back <= l.Sea.At || b.At > l.Sea.At)
}

const (
	// earlyStop is how much driving time a driver gives away for a stop right at
	// the road. If the last one is further back, a smaller one near the road can
	// be better.
	earlyStop = 30 * time.Minute
	// Nobody takes a break if the day is over soon after it.
	hardlyWorthIt = 30 * time.Minute
)

// PlanTrip splits a trip into legal segments and returns the driver's hours on
// completion. The legs follow each other without a pause.
//
// The driver knows the road and its stops, but nothing of a hold before the
// vehicle is there, or of a bypass or a closed stop before somebody tells about it.
// So when one is added to a trip that is already under way, everything before that
// stays as it was.
func PlanTrip(r HoursRules, h DriverHours, legs ...Leg) ([]Segment, DriverHours) {
	if len(legs) == 0 {
		return nil, h
	}
	p := plan(r, h, legs)
	return p.segments, p.hours
}

func plan(r HoursRules, h DriverHours, legs []Leg) planner {
	p := planner{rules: r, hours: h, legs: legs, segments: make([]Segment, 0, 8), before: make([]DriverHours, 0, 8)}
	for _, l := range legs {
		p.toDrive += l.Drive
	}
	p.begin(legs[0])
	p.finish()
	return p
}

// PlanTripUntil is the same for a trip that ends at some moment while the vehicle stands
// still. If that is in the middle of a stage, the driver has been free since it began. The
// hours are those of then, and since says when that was.
func PlanTripUntil(r HoursRules, h DriverHours, end time.Duration, legs ...Leg) (segments []Segment, hours DriverHours, since time.Duration) {
	p := plan(r, h, legs)
	for i, s := range p.segments {
		if s.End < end {
			continue
		}
		if s.End == end || s.Start >= end {
			break
		}
		segments = slices.Clone(p.segments[:i+1])
		segments[i].End = end
		return segments, p.before[i], s.Start
	}
	n := 0
	for n < len(p.segments) && p.segments[n].End <= end {
		n++
	}
	if n == len(p.segments) {
		return p.segments, p.hours, end
	}
	return p.segments[:n], p.before[n], end
}

type planner struct {
	rules    HoursRules
	hours    DriverHours
	legs     []Leg
	now      time.Duration
	leg      int
	driven   time.Duration // on the road of this leg. On another road, where that one is back.
	toDrive  time.Duration // left of the whole trip, as far as the driver knows
	segments []Segment
	before   []DriverHours // each stage, except on the road

	filled   bool // at a pump
	extended bool // this shift may have an extended day
	charged  bool // and needed it
	isTrying bool // only to see what would happen

	isGuess bool          // about later, with what the driver knows at some moment
	knows   time.Duration // that moment

	around *Bypass       // that the driver knows of, as long as it is ahead
	at     Segment       // the way and stop of what comes next
	aside  time.Duration // driven on another road than that of the leg
	side   time.Duration // left on it
}

func (p *planner) add(k SegmentKind, d time.Duration) {
	s := p.at
	s.Kind, s.Leg, s.Start, s.End = k, p.leg, p.now, p.now+d
	at := &p.driven
	if s.Way != Main {
		at = &p.aside
	}
	s.DriveFrom = *at
	switch k {
	case Drive:
		*at += d
	case AtSea:
		*at += Landed
	}
	s.DriveTo, p.now = *at, s.End
	if n := len(p.segments); n > 0 && k == Drive {
		// Something on the road that is not there now leaves no trace.
		if last := &p.segments[n-1]; last.Kind == Drive && last.Leg == s.Leg && last.Way == s.Way && last.DriveTo == s.DriveFrom {
			last.End, last.DriveTo = s.End, s.DriveTo
			return
		}
	}
	p.segments, p.before = append(p.segments, s), append(p.before, p.hours)
}

// finish does everything from a point on the road of a leg to the end of the
// trip.
func (p *planner) finish() {
	for {
		if turn := p.drive(p.legs[p.leg]); turn != nil {
			if len(turn.Then) == 0 {
				return
			}
			p.legs = append(slices.Clone(p.legs[:p.leg+1]), turn.Then...)
			p.toDrive, p.around = 0, nil
			for _, l := range turn.Then {
				p.toDrive += l.Drive
			}
			p.leg, p.driven, p.at, p.side = p.leg+1, 0, Segment{}, 0
			p.begin(p.legs[p.leg])
			continue
		} else if turn := p.legs[p.leg].Turn; turn != nil && turn.Stop == 0 && !p.isTrying {
			return
		}
		p.work(Unload, p.legs[p.leg].Unload)
		p.work(Swap, p.legs[p.leg].SwapAt)
		if p.leg == len(p.legs)-1 {
			return
		}
		p.leg, p.driven = p.leg+1, 0
		p.begin(p.legs[p.leg])
	}
}

// begin does everything before the drive of a leg.
func (p *planner) begin(l Leg) {
	p.work(Shop, l.Shop)
	p.work(Service, l.Service)
	p.work(Swap, l.Swap)
	p.work(Refuel, l.Refuel)
	p.work(Load, l.Load)
}

// work adds loading or unloading, resting first if the shift has no room.
func (p *planner) work(k SegmentKind, d time.Duration) {
	if d <= 0 {
		return
	}
	if p.hours.OnShift > 0 && p.hours.OnShift+d > p.rules.MaxShift {
		p.rest()
	}
	p.add(k, d)
	p.hours.OnShift += d
}

// roll drives on without looking at the limits.
func (p *planner) roll(d time.Duration) {
	if d <= 0 {
		return
	}
	p.add(Drive, d)
	p.hours.SinceBreak += d
	p.hours.DrivenToday += d
	p.hours.OnShift += d
	p.toDrive -= d
	if p.at.Way != Main {
		p.side -= d
	}
	if p.extended && !p.charged && p.hours.DrivenToday > p.rules.DailyDrive {
		p.charged = true
		p.hours.ExtensionsLeft--
	}
}

// room is how long the driver may drive on now. The second value says whether a
// break is enough after that, or if it takes a daily rest.
func (p *planner) room() (d time.Duration, onlyBreak bool) {
	today := p.dailyLimit() - p.hours.DrivenToday
	shift := p.rules.MaxShift - p.hours.OnShift
	stint := p.rules.MaxContinuousDrive - p.hours.SinceBreak
	if today <= 0 || shift <= 0 {
		return 0, false
	}
	if stint <= 0 {
		return 0, shift > p.rules.Break // or no driving time would be left after the break
	}
	return min(today, shift, stint), stint < today && stint+p.rules.Break < shift
}

// drive brings the vehicle to the end of a leg. The driver stops where a place
// for it is, before the hours run out. If the vehicle turns before the end, it returns how.
func (p *planner) drive(l Leg) *Turn {
	hold, hears := 0, l.Around.leadsSomewhere(l) // of a way around, later
	if p.isTrying {
		hears, l.Holds, l.Parks, l.Turn = false, nil, nil, nil
	}
	parked := 0               // of those right at the road
	turn := time.Duration(-1) // the point where it turns, right at the road
	if l.Turn != nil && l.Turn.Stop > 0 && !l.Stops[l.Turn.Stop-1].isAway() {
		turn = l.Stops[l.Turn.Stop-1].At
	}
	for {
		if p.at.Way != Main && p.side <= 0 {
			p.at = Segment{} // back on the road
		}
		isMain := p.at.Way == Main
		isInPort := isMain && l.Sea != nil && p.driven == l.Sea.At
		isThere := isMain && p.driven >= l.Drive || isInPort
		if isMain && p.driven == turn && l.Turn.AtOnce && p.isDone(l, hold) {
			p.waitInPort(l, l.Turn.Before)
			return l.Turn
		}

		p.extend()
		room, onlyBreak := p.room()
		stop := -1
		if !isThere {
			if room <= 0 {
				p.stand(l, onlyBreak)
				continue
			}
			if len(l.Stops) > 0 && p.wayTo(p.goal(l)) > room {
				if stop = p.choose(l, room); stop < 0 && p.isBetterHere(l, onlyBreak) {
					p.stand(l, onlyBreak)
					continue
				}
			}
		}
		if !isMain {
			p.roll(min(p.side, room))
			continue
		}

		// It leaves this point of the road, if nothing is there.
		for hold < len(l.Holds) && l.Holds[hold].At < p.driven {
			hold++ // a way around it, or a stop away from the road
		}
		if x, at := p.pump(l); at == p.driven {
			p.at.Stop = x.Stop
			if p.hours.OnShift > 0 && p.hours.OnShift+x.For > p.rules.MaxShift {
				p.rest() // and then look whether there still is fuel
			} else {
				p.filled = true
				p.work(Refuel, x.For)
			}
			p.at = Segment{}
			continue
		}
		ahead := hold
		for ahead < len(l.Holds) && l.Holds[ahead].At == p.driven && !l.Holds[ahead].stops(p.now) {
			ahead++
		}
		if ahead < len(l.Holds) && l.Holds[ahead].At == p.driven {
			hold = ahead + 1
			p.wait(l.Holds[ahead], hold)
			continue
		}
		for parked < len(l.Parks) && (l.Stops[l.Parks[parked].Stop-1].isAway() || l.Stops[l.Parks[parked].Stop-1].At < p.driven) {
			parked++
		}
		if parked < len(l.Parks) && l.Stops[l.Parks[parked].Stop-1].At == p.driven {
			p.waitInPort(l, l.Parks[parked].Before)
			p.at.Stop = l.Parks[parked].Stop
			p.park(l.Parks[parked].For)
			p.at, parked = Segment{}, parked+1
			continue // and then look again what is there now
		}
		if p.driven == turn {
			p.waitInPort(l, l.Turn.Before)
			return l.Turn
		}
		if isInPort {
			p.cross(l)
			continue
		}
		if isThere {
			return nil
		}
		if hears && p.driven >= l.Around.At-l.Around.Ahead {
			// Too late if the driver has just left the road there for a stop.
			if hears = false; p.driven <= l.Around.At {
				p.around = l.Around
				p.toDrive += p.around.extra()
			}
			continue
		}
		if b := p.around; b != nil && b.At == p.driven {
			p.around = nil
			p.leave(Around, b.Take, b.Back)
			continue
		}
		next := p.goal(l) // or something on the road before it
		if _, at := p.pump(l); at > 0 {
			next = min(next, at)
		}
		if ahead < len(l.Holds) {
			next = min(next, l.Holds[ahead].At)
		}
		if hears {
			next = min(next, l.Around.At-l.Around.Ahead)
		}
		if p.around != nil {
			next = min(next, p.around.At)
		}
		if parked < len(l.Parks) {
			next = min(next, l.Stops[l.Parks[parked].Stop-1].At)
		}
		if turn > p.driven {
			next = min(next, turn)
		}
		isStopping := stop >= 0 && l.Stops[stop].At <= next
		if isStopping {
			next = l.Stops[stop].At
		}
		way := min(next-p.driven, room)
		if news, ok := p.news(l); ok && news < p.now+way {
			p.roll(news - p.now) // and then look again
		} else if isStopping {
			if p.takeStop(l, stop, onlyBreak) {
				return l.Turn
			}
		} else {
			p.roll(way)
		}
	}
}

// goal is where the driver wants to get without looking any further: the port as long as the sea is ahead, or else the
// end of the leg. He needs no place before that, because he can sleep on board.
func (p *planner) goal(l Leg) time.Duration {
	if l.Sea != nil && p.driven <= l.Sea.At {
		return l.Sea.At
	}
	return l.Drive
}

// cross waits for the next ferry and goes with it.
func (p *planner) cross(l Leg) {
	came := p.now
	p.inPort(l, l.Sea.Leaves(p.now)-p.now)
	p.add(AtSea, l.Sea.Takes)
	p.toDrive -= Landed
	p.stood(p.now - came)
}

func (p *planner) inPort(l Leg, d time.Duration) {
	if d <= 0 {
		return
	}
	p.at.Stop = l.Sea.Stop
	p.add(Harbour, d)
	p.at = Segment{}
}

// waitInPort is for a vehicle that has waited there for a ferry, and then the player wanted something else.
func (p *planner) waitInPort(l Leg, d time.Duration) {
	if d > 0 && l.Sea != nil && p.driven == l.Sea.At {
		p.inPort(l, d)
		p.stood(d)
	}
}

// wayTo is the driving time from here to a point of the leg.
func (p *planner) wayTo(to time.Duration) time.Duration {
	way := p.side + to - p.driven
	if p.around != nil && to >= p.around.Back {
		way += p.around.extra()
	}
	return way
}

// known is the moment up to which the driver has heard everything.
func (p *planner) known() time.Duration {
	if p.isGuess {
		return p.knows
	}
	return p.now
}

// guess lets the driver think about later. He does not know what he will hear then.
func (p *planner) guess() { p.isGuess, p.knows = true, p.known() }

// news returns when the driver hears of something new about this leg.
func (p *planner) news(l Leg) (next time.Duration, ok bool) {
	hear := func(at time.Duration) {
		if at > p.now && (!ok || at < next) {
			next, ok = at, true
		}
	}
	if p.isGuess {
		return 0, false
	}
	for _, x := range l.Shut {
		hear(x.Heard)
	}
	for _, x := range l.Pumps {
		hear(x.From)
		hear(x.Until)
	}
	return next, ok
}

// isShut reports whether a stop will be closed at some moment, as far as the driver
// knows. Its number is counted from 1.
func (p *planner) isShut(l Leg, stop int, at time.Duration, forFuel bool) bool {
	return slices.ContainsFunc(l.Shut, func(x Shut) bool {
		return x.Stop == stop && x.Heard <= p.known() && x.From <= at && at < x.Until && (forFuel || !x.OnlyFuel)
	})
}

// pump returns where the driver still wants to fill up on a leg, and the driving time
// until there. That is -1 if there is no such place.
func (p *planner) pump(l Leg) (Pump, time.Duration) {
	if p.filled {
		return Pump{}, -1
	}
	for _, x := range l.Pumps {
		if known := p.known(); known < x.From || x.Until > 0 && known >= x.Until {
			continue
		}
		at := l.Stops[x.Stop-1].At
		if b := p.around; at < p.driven || b != nil && at > b.At && at < b.Back {
			continue // another road leads around it
		}
		if at == p.driven && p.isShut(l, x.Stop, p.now, true) {
			continue // nobody has told him in time
		}
		return x, at
	}
	return Pump{}, -1
}

// passes reports whether the way of the vehicle leads past a stop, and past the pump.
func (p *planner) passes(l Leg, s Stop) bool {
	if _, at := p.pump(l); at > 0 && s.isAway() && s.At <= at && at < s.Back {
		return false
	}
	b := p.around
	return b == nil || s.At >= b.Back || s.At <= b.At && (!s.isAway() || s.Back <= b.At)
}

// choose returns the stop where the driver has to stand still, if the hours allow
// to drive for so long, or -1. It is the last one at the road. If that is far
// back, it can be one near the road that costs less time.
func (p *planner) choose(l Leg, room time.Duration) int {
	best, least := -1, time.Duration(0)
	for i, s := range l.Stops {
		if s.At <= p.driven || s.At >= p.goal(l) || s.isAway() && (s.Back < s.At || s.Back > p.goal(l)) || !p.passes(l, s) {
			continue
		}
		way := p.wayTo(s.At)
		left := room - way // of the driving time
		if left < 0 {
			break
		}
		if left < s.In || p.isShut(l, i+1, p.now+way+s.In, false) {
			continue
		}
		lost := left
		if s.isAway() {
			lost += max(s.extra(), 0)
		} else if left <= earlyStop {
			lost = 0
		}
		if best < 0 || lost <= least {
			best, least = i, lost
		}
	}
	return best
}

// place reports whether the vehicle is at the beginning of the leg, where it
// loads or stands, or right at a stop, and at which one, counted from 1.
func (p *planner) place(l Leg) (stop int, ok bool) {
	if p.at.Way != Main || p.driven == 0 {
		return 0, p.at.Way == Main
	}
	for i, s := range l.Stops {
		if s.At == p.driven && !s.isAway() && !p.isShut(l, i+1, p.now, false) {
			return i + 1, true
		}
	}
	return 0, false
}

// isBetterHere reports whether the driver should stand still at once, because
// this is a place and there is no other one in reach.
func (p *planner) isBetterHere(l Leg, onlyBreak bool) bool {
	if onlyBreak && p.hours.SinceBreak == 0 || p.hours.OnShift == 0 {
		return false // it would not help
	}
	_, ok := p.place(l)
	return ok
}

// stand adds a break, or a daily rest if a break is not enough.
func (p *planner) stand(l Leg, onlyBreak bool) {
	at := p.at
	if stop, ok := p.place(l); ok {
		p.at.Stop = stop
	}
	if onlyBreak && (len(l.Stops) == 0 || p.getsOn(l)) {
		p.pause()
	} else {
		p.rest()
	}
	p.at = at
}

// getsOn reports whether a break is worth it here. It is not if the day would be
// over soon after it, or before the next place.
func (p planner) getsOn(l Leg) bool {
	p.guess()
	p.now += p.rules.Break
	p.hours.SinceBreak = 0
	p.hours.OnShift += p.rules.Break
	p.extend()
	room, onlyBreak := p.room()
	if onlyBreak || p.wayTo(p.goal(l)) <= room {
		return true
	}
	next := p.choose(l, room)
	return next >= 0 && p.wayTo(l.Stops[next].At) > hardlyWorthIt
}

// takeStop lets the driver take a break or rest at a stop that is in reach. It reports
// whether the vehicle turns there. Right at the road, drive looks for that.
func (p *planner) takeStop(l Leg, i int, onlyBreak bool) (turns bool) {
	s := l.Stops[i]
	p.roll(s.At - p.driven)
	if p.isShut(l, i+1, p.now+s.In, false) {
		return false // the driver hears of it right there, so what now?
	}
	turns = l.Turn != nil && l.Turn.Stop == i+1
	if !s.isAway() {
		if !turns || !l.Turn.AtOnce {
			p.stand(l, onlyBreak)
		}
		return false
	}
	p.leave(ToStop, s.In, s.Back)
	p.at.Stop = i + 1
	p.toDrive += s.extra()
	p.roll(s.In)
	p.side = s.Out
	if turns && l.Turn.AtOnce {
		return true
	}
	p.stand(l, onlyBreak)
	for _, x := range l.Parks {
		if x.Stop == i+1 {
			p.park(x.For)
		}
	}
	if turns {
		return true
	}
	p.at.Way, p.aside = FromStop, 0
	return false
}

// isDone reports whether nothing else happens at this point of the road, where the
// vehicle turns.
func (p *planner) isDone(l Leg, hold int) bool {
	if _, at := p.pump(l); at == p.driven {
		return false
	}
	return !slices.ContainsFunc(l.Holds[min(hold, len(l.Holds)):], func(h Hold) bool { return h.At == p.driven && h.stops(p.now) })
}

// leave turns off the road of the leg, to another one that takes so long.
func (p *planner) leave(w Way, take, back time.Duration) {
	p.at = Segment{Way: w}
	p.aside, p.side, p.driven = 0, take, back
}

// wait stands still for something on the road. A long time without work counts as
// a break, and a very long one as a rest. Waiting for another truck does not make
// the shift longer: the driver can sleep until it comes, like in a rest of two
// parts.
func (p *planner) wait(h Hold, number int) {
	p.at.Hold = number
	p.add(h.Kind, h.For)
	p.at = Segment{}
	if h.For >= p.rules.DailyRest {
		p.newDay()
		return
	}
	if h.For >= p.rules.Break {
		p.hours.SinceBreak = 0
	}
	if h.Kind != Repair && h.Kind != UnloadRest {
		p.hours.OnShift += h.For
	}
}

func (p *planner) park(d time.Duration) {
	if d <= 0 {
		return
	}
	p.add(Park, d)
	p.stood(d)
}

// stood counts a long time without any work.
func (p *planner) stood(d time.Duration) {
	switch {
	case p.hours.OnShift == 0:
	case d >= p.rules.DailyRest:
		p.newDay()
	default:
		if d >= p.rules.Break {
			p.hours.SinceBreak = 0
		}
		p.hours.OnShift += d
	}
}

func (p *planner) dailyLimit() time.Duration {
	if p.extended {
		return p.rules.ExtendedDailyDrive
	}
	return p.rules.DailyDrive
}

// extend allows an extended day if one is needed, available, and enough to finish
// the whole trip without a daily rest. Extensions are scarce, so they are not
// spent otherwise.
func (p *planner) extend() {
	total := p.hours.DrivenToday + p.untilSea()
	if p.extended || p.hours.ExtensionsLeft <= 0 || total <= p.rules.DailyDrive || total > p.rules.ExtendedDailyDrive {
		return
	}
	try := *p
	try.guess()
	try.extended, try.isTrying, try.segments, try.before = true, true, nil, nil
	try.finish()
	for _, s := range try.segments {
		if s.Kind == Rest {
			return
		}
		if s.Kind == AtSea && try.legs[s.Leg].Sea.isRest(p.rules) {
			break // what comes after it is another day
		}
	}
	p.extended = true
}

// untilSea is the driving time that is left of the whole trip, or until a ferry on which the driver sleeps.
func (p *planner) untilSea() time.Duration {
	for i, l := range p.legs[p.leg:] {
		switch {
		case l.Sea == nil || !l.Sea.isRest(p.rules) || i == 0 && p.driven > l.Sea.At:
			continue
		case i == 0:
			return p.wayTo(l.Sea.At)
		}
		behind := l.Drive - l.Sea.At
		for _, x := range p.legs[p.leg+i+1:] {
			behind += x.Drive
		}
		return p.toDrive - behind
	}
	return p.toDrive
}

func (p *planner) pause() {
	p.add(Break, p.rules.Break)
	p.hours.SinceBreak = 0
	p.hours.OnShift += p.rules.Break
}

func (p *planner) rest() {
	p.add(Rest, p.rules.DailyRest)
	p.newDay()
}

func (p *planner) newDay() {
	p.hours.SinceBreak, p.hours.DrivenToday, p.hours.OnShift = 0, 0, 0
	p.extended, p.charged = false, false
}
