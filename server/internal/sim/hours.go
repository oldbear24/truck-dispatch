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
)

// Segment is one timed stage of a trip, in game time from departure. It belongs
// to one leg, also while the truck stands still. DriveFrom and DriveTo are the
// driving time completed on that leg at each end; the route profile of the leg
// turns them into a position on the road.
type Segment struct {
	Kind      SegmentKind
	Leg       int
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
}

// PlanTrip splits a trip into legal segments and returns the driver's hours on
// completion. The legs follow each other without a pause.
func PlanTrip(r HoursRules, h DriverHours, legs ...Leg) ([]Segment, DriverHours) {
	p := planner{rules: r, hours: h}
	for _, l := range legs {
		p.toDrive += l.Drive
		p.toWork += l.Load + l.Unload
	}
	for i, l := range legs {
		p.leg, p.driven = i, 0
		p.work(Load, l.Load)
		p.drive(l.Drive)
		p.work(Unload, l.Unload)
	}
	return p.segments, p.hours
}

type planner struct {
	rules    HoursRules
	hours    DriverHours
	now      time.Duration
	leg      int
	driven   time.Duration // on this leg
	toDrive  time.Duration // left of the whole trip
	toWork   time.Duration // the same for loading and unloading
	extended bool          // an extension has been spent on the current shift
	segments []Segment
}

func (p *planner) add(k SegmentKind, d time.Duration) {
	s := Segment{Kind: k, Leg: p.leg, Start: p.now, End: p.now + d, DriveFrom: p.driven, DriveTo: p.driven}
	if k == Drive {
		s.DriveTo += d
	}
	p.now, p.driven = s.End, s.DriveTo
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

func (p *planner) drive(remaining time.Duration) {
	for remaining > 0 {
		if !p.extended && p.extensionFinishes() {
			p.extended = true
			p.hours.ExtensionsLeft--
		}
		today := p.dailyLimit() - p.hours.DrivenToday
		shift := p.rules.MaxShift - p.hours.OnShift
		if today <= 0 || shift <= 0 {
			p.rest()
			continue
		}
		stint := p.rules.MaxContinuousDrive - p.hours.SinceBreak
		if stint <= 0 {
			if shift <= p.rules.Break {
				p.rest() // no driving time would be left after the break
			} else {
				p.pause()
			}
			continue
		}
		d := min(remaining, today, shift, stint)
		p.add(Drive, d)
		p.hours.SinceBreak += d
		p.hours.DrivenToday += d
		p.hours.OnShift += d
		p.toDrive -= d
		remaining -= d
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
	// A break is due each time a full stint is used up with driving still to do.
	breaks := (p.hours.SinceBreak + p.toDrive - 1) / p.rules.MaxContinuousDrive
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
