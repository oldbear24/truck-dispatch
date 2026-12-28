package sim

import "time"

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
	Load   time.Duration
	Drive  time.Duration
	Unload time.Duration

	Stops  []Stop  // where the driver can take a break or rest, by At. Without any, that is possible everywhere.
	Holds  []Hold  // by At
	Around *Bypass // nil to stay on the road
}

// Stop is a real place where a vehicle can stand. Most are at the road. For the
// others, the vehicle leaves it for a while.
type Stop struct {
	At, Back time.Duration // driving time on the leg when it leaves the road, and that of where it is back. The same at the road.
	In, Out  time.Duration // how long the drives to the stop and back take, 0 at the road
}

func (s Stop) isAway() bool { return s.In+s.Out > 0 }

// Hold makes a vehicle stand still in the middle of the road.
type Hold struct {
	Kind        SegmentKind
	At          time.Duration // driving time on the leg
	For         time.Duration
	From, Until time.Duration // when it is there, in game time from departure. 0 and 0 for always.
}

// Bypass replaces a part of the road of a leg by another one.
type Bypass struct{ At, Back, Take time.Duration }

func (b *Bypass) skips(at time.Duration) bool { return b != nil && at > b.At && at < b.Back }

const (
	// earlyStop is how much driving time a driver gives away for a stop right at
	// the road. If the last one is further back, a smaller one near the road is
	// better, if it comes later.
	earlyStop = 30 * time.Minute
	// Nobody takes a break if the day is over soon after it.
	hardlyWorthIt = 30 * time.Minute
)

// PlanTrip splits a trip into legal segments and returns the driver's hours on
// completion. The legs follow each other without a pause.
func PlanTrip(r HoursRules, h DriverHours, legs ...Leg) ([]Segment, DriverHours) {
	p := planner{rules: r, hours: h}
	for _, l := range legs {
		p.toDrive += l.Drive
		if b := l.Around; b != nil {
			p.toDrive += b.Take - (b.Back - b.At)
		}
		p.toWork += l.Load + l.Unload
		p.hasStops = p.hasStops || len(l.Stops) > 0
	}
	for i, l := range legs {
		p.leg, p.driven = i, 0
		p.work(Load, l.Load)
		p.drive(l)
		p.work(Unload, l.Unload)
	}
	return p.segments, p.hours
}

type planner struct {
	rules    HoursRules
	hours    DriverHours
	now      time.Duration
	leg      int
	driven   time.Duration // on the main road of this leg
	toDrive  time.Duration // left of the whole trip
	toWork   time.Duration // the same for loading and unloading
	extended bool          // an extension has been spent on the current shift
	hasStops bool
	segments []Segment

	at    Segment       // the way and stop of what comes next
	aside time.Duration // driven on another road than the main one
}

func (p *planner) add(k SegmentKind, d time.Duration) {
	s := p.at
	s.Kind, s.Leg, s.Start, s.End = k, p.leg, p.now, p.now+d
	at := &p.driven
	if s.Way != Main {
		at = &p.aside
	}
	s.DriveFrom = *at
	if k == Drive {
		*at += d
	}
	s.DriveTo, p.now = *at, s.End
	// Something on the road that is not there at the moment leaves no trace.
	if n := len(p.segments); k == Drive && n > 0 {
		if last := &p.segments[n-1]; last.Kind == Drive && last.Leg == s.Leg && last.Way == s.Way && last.Stop == s.Stop && last.DriveTo == s.DriveFrom {
			last.End, last.DriveTo = s.End, s.DriveTo
			return
		}
	}
	p.segments = append(p.segments, s)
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
	p.toWork -= d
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
// for it is, before the hours run out.
func (p *planner) drive(l Leg) {
	hold, atPlace := 0, true // a leg begins where the vehicle loads or stands
	for p.driven < l.Drive {
		if !p.extended && p.extensionFinishes() {
			p.extended = true
			p.hours.ExtensionsLeft--
		}
		for hold < len(l.Holds) && l.Holds[hold].At < p.driven {
			hold++ // a way around it, or a stop away from the road
		}
		if hold < len(l.Holds) && l.Holds[hold].At == p.driven {
			p.wait(l.Holds[hold], hold+1)
			hold, atPlace = hold+1, false
			continue
		}
		if b := l.Around; b != nil && b.At == p.driven {
			p.aroundIt(*b)
			atPlace = false
			continue
		}
		room, onlyBreak := p.room()
		if room <= 0 {
			p.stand(onlyBreak)
			continue
		}
		// What is next: the end, or something on the road.
		next := l.Drive
		if hold < len(l.Holds) {
			next = min(next, l.Holds[hold].At)
		}
		if b := l.Around; b != nil && b.At > p.driven {
			next = min(next, b.At)
		}
		if len(l.Stops) > 0 && p.wayTo(l, l.Drive) > room {
			if i := p.choose(l, room); i >= 0 {
				if s := l.Stops[i]; s.At <= next {
					p.roll(s.At - p.driven)
					p.takeStop(l, i, onlyBreak)
					atPlace = !s.isAway() // or it is on the road again
					continue
				}
			} else if atPlace && p.helps(onlyBreak) {
				p.stand(onlyBreak) // better here than somewhere on the road
				continue
			}
		}
		p.roll(min(next-p.driven, room))
		atPlace = false
	}
}

// helps reports whether the driver could drive longer after standing still.
func (p *planner) helps(onlyBreak bool) bool {
	if onlyBreak {
		return p.hours.SinceBreak > 0
	}
	return p.hours.OnShift > 0
}

func (p *planner) stand(onlyBreak bool) {
	if onlyBreak {
		p.pause()
	} else {
		p.rest()
	}
}

// wayTo is the driving time from here to a point of the leg.
func (p *planner) wayTo(l Leg, to time.Duration) time.Duration {
	way := to - p.driven
	if b := l.Around; b != nil && p.driven <= b.At && to >= b.Back {
		way += b.Take - (b.Back - b.At)
	}
	return way
}

// choose returns the stop where the driver has to stand still, if the hours allow
// to drive for so long, or -1. It is the last one at the road. If that is far
// back, it can be a later one near the road.
func (p *planner) choose(l Leg, room time.Duration) int {
	road, away := -1, -1
	for i, s := range l.Stops {
		if s.At <= p.driven || s.At >= l.Drive || l.Around.skips(s.At) || l.Around.skips(s.Back) {
			continue
		}
		if p.wayTo(l, s.At)+s.In > room {
			break
		}
		if s.isAway() {
			away = i
		} else {
			road = i
		}
	}
	switch {
	case away < 0:
		return road
	case road < 0:
		return away
	case room-p.wayTo(l, l.Stops[road].At) <= earlyStop || l.Stops[away].At <= l.Stops[road].At:
		return road
	}
	return away
}

// takeStop lets the driver take a break or rest at a stop that is reached now.
func (p *planner) takeStop(l Leg, i int, onlyBreak bool) {
	s := l.Stops[i]
	p.at.Stop = i + 1
	if s.isAway() {
		p.toDrive += s.In + s.Out - (s.Back - s.At)
		p.at.Way, p.aside = ToStop, 0
		p.roll(s.In)
	}
	if onlyBreak {
		// The day would be over soon after the break.
		today, shift := p.dailyLimit()-p.hours.DrivenToday, p.rules.MaxShift-p.hours.OnShift-p.rules.Break
		if left := min(today, shift); left <= hardlyWorthIt && left < s.Out+p.wayTo(l, l.Drive) {
			onlyBreak = false
		}
	}
	p.stand(onlyBreak)
	if s.isAway() {
		p.at.Way, p.aside = FromStop, 0
		p.asFarAsAllowed(s.Out)
		p.driven = s.Back
	}
	p.at = Segment{}
}

// aroundIt leaves the road of the leg for another one.
func (p *planner) aroundIt(b Bypass) {
	p.at.Way, p.aside = Around, 0
	p.asFarAsAllowed(b.Take)
	p.at, p.driven = Segment{}, b.Back
}

// asFarAsAllowed drives on a road without stops.
func (p *planner) asFarAsAllowed(d time.Duration) {
	for d > 0 {
		room, onlyBreak := p.room()
		if room <= 0 {
			p.stand(onlyBreak)
			continue
		}
		step := min(d, room)
		p.roll(step)
		d -= step
	}
}

// wait stands still for something on the road, if it is there now. A long time
// without work counts as a break. A breakdown does not make the shift longer:
// the driver can sleep until somebody comes, like in a rest of two parts.
func (p *planner) wait(h Hold, number int) {
	if h.For <= 0 || h.Until > 0 && (p.now < h.From || p.now >= h.Until) {
		return
	}
	p.at.Hold = number
	p.add(h.Kind, h.For)
	p.at = Segment{}
	if h.For >= p.rules.Break {
		p.hours.SinceBreak = 0
	}
	if h.Kind != Repair {
		p.hours.OnShift += h.For
	}
}

func (p *planner) dailyLimit() time.Duration {
	if p.extended {
		return p.rules.ExtendedDailyDrive
	}
	return p.rules.DailyDrive
}

// extensionFinishes reports whether an extended day is needed, available, and
// enough to finish the whole trip without a daily rest. Extensions are scarce,
// so they are not spent otherwise.
func (p *planner) extensionFinishes() bool {
	total := p.hours.DrivenToday + p.toDrive
	if p.hours.ExtensionsLeft <= 0 || total <= p.rules.DailyDrive || total > p.rules.ExtendedDailyDrive {
		return false
	}
	// A break is due each time a full stint is used up with driving still to do. Real
	// stops come a bit earlier than that.
	stint := p.rules.MaxContinuousDrive
	if p.hasStops {
		stint -= earlyStop / 2
	}
	breaks := (p.hours.SinceBreak + p.toDrive - 1) / stint
	return p.hours.OnShift+p.toDrive+breaks*p.rules.Break+p.toWork <= p.rules.MaxShift
}

func (p *planner) pause() {
	p.add(Break, p.rules.Break)
	p.hours.SinceBreak = 0
	p.hours.OnShift += p.rules.Break
}

func (p *planner) rest() {
	p.add(Rest, p.rules.DailyRest)
	p.hours.SinceBreak, p.hours.DrivenToday, p.hours.OnShift = 0, 0, 0
	p.extended = false
}
