package sim

import (
	"cmp"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"
)

const h = time.Hour

func kinds(segs []Segment) []SegmentKind {
	var out []SegmentKind
	for _, s := range segs {
		out = append(out, s.Kind)
	}
	return out
}

func TestPlanTrip(t *testing.T) {
	hour := func(x float64) time.Duration { return time.Duration(x * float64(h)) }
	tests := []struct {
		name  string
		hours DriverHours
		drive time.Duration
		want  []SegmentKind
		total time.Duration
	}{
		{"short trip needs no break", DriverHours{}, hour(2), []SegmentKind{Load, Drive, Unload}, hour(4)},
		{"exactly one stint needs no break", DriverHours{}, hour(4.5), []SegmentKind{Load, Drive, Unload}, hour(6.5)},
		{"second stint needs a break", DriverHours{}, hour(6), []SegmentKind{Load, Drive, Break, Drive, Unload}, hour(8.75)},
		{"extended day avoids a rest", DriverHours{ExtensionsLeft: 2}, hour(9.25),
			[]SegmentKind{Load, Drive, Break, Drive, Break, Drive, Unload}, hour(12.75)},
		{"without extensions the driver rests", DriverHours{}, hour(9.25),
			[]SegmentKind{Load, Drive, Break, Drive, Rest, Drive, Unload}, hour(23)},
		{"tired driver rests first", DriverHours{SinceBreak: hour(4.5), DrivenToday: hour(9), OnShift: hour(12)}, hour(1),
			[]SegmentKind{Load, Rest, Drive, Unload}, hour(14)},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			segs, _ := PlanTrip(EURules, tc.hours, Leg{Load: h, Drive: tc.drive, Unload: h})
			if got := kinds(segs); !slices.Equal(got, tc.want) {
				t.Errorf("segments = %v, want %v", got, tc.want)
			}
			if got := segs[len(segs)-1].End; got != tc.total {
				t.Errorf("total = %v, want %v", got, tc.total)
			}
		})
	}
}

func TestShortDriveBeforeTheLoad(t *testing.T) {
	minutes := func(n int) time.Duration { return time.Duration(n) * time.Minute }
	loaded := func(drive time.Duration) Leg { return Leg{Load: h, Drive: drive, Unload: h} }
	tests := []struct {
		name  string
		hours DriverHours
		legs  []Leg
		want  []SegmentKind
		on    []int // the leg of each stage
		total time.Duration
	}{
		{"it comes first", DriverHours{}, []Leg{{Drive: minutes(20)}, loaded(2 * h)},
			[]SegmentKind{Drive, Load, Drive, Unload}, []int{0, 1, 1, 1}, 4*h + minutes(20)},
		{"it counts for the next break", DriverHours{}, []Leg{{Drive: minutes(20)}, loaded(minutes(260))},
			[]SegmentKind{Drive, Load, Drive, Break, Drive, Unload}, []int{0, 1, 1, 1, 1, 1}, minutes(20 + 60 + 260 + 45 + 60)},
		{"it needs the driver to rest", DriverHours{SinceBreak: h, DrivenToday: 9 * h, OnShift: 12 * h}, []Leg{{Drive: minutes(20)}, loaded(h)},
			[]SegmentKind{Rest, Drive, Load, Drive, Unload}, []int{0, 0, 1, 1, 1}, 14*h + minutes(20)},
		{"it makes the day too long", DriverHours{}, []Leg{{Drive: minutes(20)}, loaded(9 * h)},
			[]SegmentKind{Drive, Load, Drive, Break, Drive, Rest, Drive, Unload}, []int{0, 1, 1, 1, 1, 1, 1, 1}, minutes(20 + 60 + 540 + 45 + 660 + 60)},
		{"an extended day saves the whole trip", DriverHours{ExtensionsLeft: 1}, []Leg{{Drive: minutes(20)}, loaded(9 * h)},
			[]SegmentKind{Drive, Load, Drive, Break, Drive, Break, Drive, Unload}, []int{0, 1, 1, 1, 1, 1, 1, 1}, minutes(20 + 60 + 540 + 90 + 60)},
		// The short drive alone would fit into the extended day, but not the trip.
		{"an extended day would not help", DriverHours{DrivenToday: 9 * h, ExtensionsLeft: 1}, []Leg{{Drive: minutes(20)}, loaded(2 * h)},
			[]SegmentKind{Rest, Drive, Load, Drive, Unload}, []int{0, 0, 1, 1, 1}, 15*h + minutes(20)},
	}
	for _, tc := range tests {
		segs, after := PlanTrip(EURules, tc.hours, tc.legs...)
		var on []int
		for _, s := range segs {
			on = append(on, s.Leg)
		}
		if got := kinds(segs); !slices.Equal(got, tc.want) || !slices.Equal(on, tc.on) {
			t.Errorf("%s: %v on legs %v, want %v on %v", tc.name, got, on, tc.want, tc.on)
		}
		if got := segs[len(segs)-1].End; got != tc.total {
			t.Errorf("%s: it takes %v, want %v", tc.name, got, tc.total)
		}
		if tc.hours.ExtensionsLeft > 0 && after.ExtensionsLeft > 0 != slices.Contains(tc.want, Rest) {
			t.Errorf("%s: %d extended days are left", tc.name, after.ExtensionsLeft)
		}
	}
}

// randomTrip invents a trip with stops, holds and ways around them. All times are
// full minutes, so that things often happen at the same point. Some of it is
// strange and must not do any harm either.
func randomTrip(rng *rand.Rand) (DriverHours, []Leg) {
	minutes := func(n int) time.Duration { return time.Duration(rng.IntN(n)) * time.Minute }
	start := DriverHours{SinceBreak: minutes(271), ExtensionsLeft: rng.IntN(3)}
	start.DrivenToday = start.SinceBreak + minutes(541-int(start.SinceBreak.Minutes()))
	start.OnShift = start.DrivenToday + minutes(781-int(start.DrivenToday.Minutes()))
	if rng.IntN(4) == 0 {
		start = DriverHours{ExtensionsLeft: rng.IntN(3)}
	}
	legs := []Leg{{Load: minutes(180), Drive: 1 + minutes([]int{12 * 60, 60 * 60}[rng.IntN(2)]), Unload: minutes(180)}}
	if rng.IntN(2) == 0 { // a short drive before it, and sometimes one more stop
		legs = slices.Insert(legs, 0, Leg{Drive: 1 + minutes(60)})
		if rng.IntN(2) == 0 {
			legs = append(legs, Leg{Drive: 1 + minutes(10*60), Unload: minutes(180)})
		}
	}
	isPlain := rng.IntN(5) == 0
	for i := range legs {
		l := &legs[i]
		if isPlain {
			continue
		}
		if rng.IntN(6) > 0 {
			gap := []int{10, 30, 90, 400}[rng.IntN(4)]
			for at := minutes(gap); at < l.Drive+h; at += minutes(gap) { // sometimes two at the same point
				s := Stop{At: at, Back: at}
				if rng.IntN(3) == 0 {
					s.Back, s.In, s.Out = at+minutes(5), minutes(20), minutes(20)
				}
				if rng.IntN(200) == 0 {
					s.Back = minutes(1000)
				}
				l.Stops = append(l.Stops, s)
				if gap < 400 && rng.IntN(8) == 0 {
					at += minutes(120) // an empty part of the road
				}
			}
		}
		for range rng.IntN(4) {
			l.Holds = append(l.Holds, randomHold(rng, *l))
		}
		slices.SortStableFunc(l.Holds, func(a, b Hold) int { return cmp.Compare(a.At, b.At) })
		if rng.IntN(4) == 0 {
			l.Around = randomBypass(rng, *l)
		}
	}
	switch rng.IntN(3) { // at most one stop for fuel, in the city or at a road
	case 0:
		legs[0].Refuel = 15 * time.Minute
	case 1:
		l := &legs[rng.IntN(len(legs))]
		if n := len(l.Stops); n > 0 {
			if i := rng.IntN(n); isReal(*l, l.Stops[i]) && !l.Stops[i].isAway() {
				l.Pumps = []Pump{{Stop: i + 1, For: 15 * time.Minute}}
				if rng.IntN(3) == 0 {
					movePump(rng, legs, time.Duration(rng.IntN(40*60))*time.Minute)
				}
			}
		}
	}
	for i := range legs {
		for len(legs[i].Stops) > 0 && rng.IntN(3) == 0 {
			legs[i].Shut = append(legs[i].Shut, randomShut(rng, legs[i]))
		}
	}
	return start, legs
}

// movePump lets the driver hear at some moment that he has to fill up somewhere else, or
// nowhere.
func movePump(rng *rand.Rand, legs []Leg, heard time.Duration) {
	for i := range legs {
		for k, x := range legs[i].Pumps {
			if x.Until > 0 || x.From >= heard {
				return
			}
			legs[i].Pumps = slices.Clone(legs[i].Pumps)
			legs[i].Pumps[k].Until = max(heard, 1)
		}
	}
	l := &legs[rng.IntN(len(legs))]
	if n := len(l.Stops); n > 0 {
		if i := rng.IntN(n); isReal(*l, l.Stops[i]) && !l.Stops[i].isAway() {
			l.Pumps = append(slices.Clone(l.Pumps), Pump{Stop: i + 1, For: 15 * time.Minute, From: max(heard, 1)})
		}
	}
}

// randomShut closes a stop for some time. Many of them close while the vehicle is on its
// way.
func randomShut(rng *rand.Rand, l Leg) Shut {
	x := Shut{Stop: 1 + rng.IntN(len(l.Stops)), From: time.Duration(rng.IntN(50*60)-10*60) * time.Minute, OnlyFuel: rng.IntN(4) == 0}
	x.Until = x.From + time.Duration(1+rng.IntN(30*60))*time.Minute
	x.Heard = max(x.From, 0)
	if rng.IntN(4) == 0 {
		x.Heard += time.Duration(rng.IntN(60)) * time.Minute
	}
	return x
}

// pointOn returns a point of a leg, often one where something is.
func pointOn(rng *rand.Rand, l Leg) time.Duration {
	switch rng.IntN(12) {
	case 0:
		return 0
	case 1:
		return l.Drive
	case 2, 3, 4:
		if n := len(l.Stops); n > 0 {
			return l.Stops[rng.IntN(n)].At
		}
	case 5, 6:
		if n := len(l.Holds); n > 0 {
			return l.Holds[rng.IntN(n)].At
		}
	}
	return time.Duration(rng.IntN(int(l.Drive.Minutes())+1)) * time.Minute
}

func randomHold(rng *rand.Rand, l Leg) Hold {
	x := Hold{Kind: []SegmentKind{Wait, Repair}[rng.IntN(2)], At: pointOn(rng, l), For: time.Duration(rng.IntN(120)) * time.Minute}
	if rng.IntN(10) == 0 {
		x.For = time.Duration(rng.IntN(30)) * h
	}
	if x.Kind == Wait && rng.IntN(3) > 0 {
		x.From = time.Duration(rng.IntN(int(l.Drive.Hours()*1.5)+4)-2) * h
		x.Until = x.From + time.Duration(1+rng.IntN(20))*h
	}
	return x
}

func randomBypass(rng *rand.Rand, l Leg) *Bypass {
	at := pointOn(rng, l)
	b := &Bypass{At: at, Back: at + time.Duration(rng.IntN(60)-2)*time.Minute, Take: time.Duration(1+rng.IntN(90)) * time.Minute}
	if rng.IntN(3) > 0 {
		b.Ahead = at - min(at, pointOn(rng, l))
	}
	return b
}

// isReal reports whether a driver can use a stop at all.
func isReal(l Leg, s Stop) bool {
	return s.At > 0 && s.At < l.Drive && (!s.isAway() || s.Back >= s.At && s.Back <= l.Drive)
}

// hearsAt is where a driver hears of the way around a trouble, or a point that no
// vehicle reaches.
func hearsAt(l Leg) time.Duration {
	if !l.Around.leadsSomewhere(l) {
		return -1
	}
	return max(l.Around.At-l.Around.Ahead, 0)
}

// replay follows a plan without knowing how it was made, and returns everything
// that is wrong with it.
func replay(start, end DriverHours, legs []Leg, segs []Segment) error {
	r := EURules
	since, today, shift, extended := start.SinceBreak, start.DrivenToday, start.OnShift, 0
	var clock, at time.Duration // at is the point on the road of the leg
	leg, held, wentAround, isFull := 0, map[int]bool{}, false, false
	var fromClock, leftAt, cameAt time.Duration // when it drove on from there, when it left the road for a stop, and when it came to where it is

	// What the driver knew after the last thing that happened.
	var from time.Duration
	couldStand := false // there, and it would have helped
	sinceStand := h     // how long it has driven since a break that was the last one of the day
	surprised := false  // by something on the road on this day

	for i, s := range segs {
		d := s.End - s.Start
		wrong := func(why string) error { return fmt.Errorf("%s at %d. %+v", why, i, s) }
		if s.Start != clock || d <= 0 {
			return wrong("a gap or an empty segment")
		}
		if s.Leg != leg {
			if s.Leg != leg+1 || at != legs[leg].Drive {
				return wrong(fmt.Sprintf("only %v of leg %d are driven", at, leg))
			}
			leg, at, from, fromClock, cameAt, held, wentAround = s.Leg, 0, 0, clock, clock, map[int]bool{}, false
			couldStand, sinceStand = shift > 0 && since > 0, h
		}
		l := legs[leg]
		clock = s.End

		// Whether a stop is closed at a moment, as far as the driver knew at another one.
		isShut := func(stop int, at, known time.Duration, forFuel bool) bool {
			return slices.ContainsFunc(l.Shut, func(x Shut) bool {
				return x.Stop == stop && x.From <= at && at < x.Until && x.Heard <= known && (forFuel || !x.OnlyFuel)
			})
		}
		// Whether he heard of something new after one moment and until another.
		hasNews := func(after, until time.Duration) bool {
			is := func(at time.Duration) bool { return at > after && at <= until }
			return slices.ContainsFunc(l.Shut, func(x Shut) bool { return is(x.Heard) }) || slices.ContainsFunc(l.Pumps, func(x Pump) bool { return is(x.From) || is(x.Until) })
		}
		// Where he still wanted to fill up on this leg at some moment. If he hears of it
		// right then, it can be both.
		wants := func(isSure bool, at0, now time.Duration) (list []time.Duration) {
			for _, x := range l.Pumps {
				at := l.Stops[x.Stop-1].At
				if isFull || at < at0 || l.Around.leadsSomewhere(l) && (wentAround || hearsAt(l) < at0) && at > l.Around.At && at < l.Around.Back {
					continue
				}
				if x.From > now || x.Until > 0 && x.Until < now || isSure && (x.From == now && now > 0 || x.Until == now && now > 0 || hasNews(now-1, now)) {
					continue
				}
				if t := now + at - at0; isSure && isShut(x.Stop, t, t, true) {
					continue
				}
				list = append(list, at)
			}
			return list
		}
		if s.Kind == Refuel {
			isCity := at == 0 && s.Stop == 0 && d == l.Refuel && (i == 0 || segs[i-1].Kind == Rest || segs[i-1].Kind == Swap || segs[i-1].Leg != leg)
			isPump := s.Way == Main && s.Stop > 0 && d == 15*time.Minute && slices.Contains(wants(false, at, s.Start), at) && !isShut(s.Stop, s.Start, s.Start-1, true)
			if !isCity && !isPump || i > 0 && segs[i-1].Hold > 0 && segs[i-1].Leg == leg && l.Holds[segs[i-1].Hold-1].At == at && slices.Contains(wants(true, at, cameAt), at) {
				return wrong("no place to fill up, or something on the road came first")
			}
			isFull = true
		}
		if s.Kind == Drive && s.Way == Main {
			for _, x := range l.Pumps {
				at := l.Stops[x.Stop-1].At
				if passes := s.Start + at - s.DriveFrom; at >= s.DriveFrom && at < s.DriveTo && slices.Contains(wants(true, at, passes), at) && !hasNews(s.Start-1, passes) {
					return wrong("the driver forgets to fill up")
				}
			}
		}
		if s.Way == ToStop && (i == 0 || segs[i-1].Way != ToStop) {
			leftAt = s.Start
		}

		// Where it is.
		var stop Stop
		if s.Stop > 0 {
			if stop = l.Stops[s.Stop-1]; !isReal(l, stop) {
				return wrong("a strange stop")
			}
		}
		moved := time.Duration(0)
		if s.Kind == Drive {
			moved = d
		}
		if s.DriveTo-s.DriveFrom != moved {
			return wrong("another distance than time")
		}
		if s.Way != FromStop && i > 0 && segs[i-1].Way == FromStop && segs[i-1].DriveTo != l.Stops[segs[i-1].Stop-1].Out {
			return wrong("not back on the road")
		}
		if s.Way != Around && i > 0 && segs[i-1].Way == Around && segs[i-1].DriveTo != l.Around.Take {
			return wrong("not yet around it")
		}
		switch s.Way {
		case Main:
			if s.DriveFrom != at {
				return wrong(fmt.Sprintf("a jump from %v", at))
			}
			at = s.DriveTo
		case ToStop:
			if !stop.isAway() || at != stop.At || s.DriveTo > stop.In || s.Kind != Drive && s.DriveTo != stop.In {
				return wrong("not on the way to a stop")
			}
		case FromStop:
			if !stop.isAway() || at != stop.At && at != stop.Back || s.DriveTo > stop.Out || s.Kind == Drive && s.DriveFrom == 0 && segs[i-1].Stop != s.Stop {
				return wrong("not on the way from a stop")
			}
			for _, pump := range wants(true, stop.At, leftAt) {
				if at == stop.At && pump < stop.Back && hearsAt(l) < 0 {
					return wrong("the driver misses the pump because of a stop away from the road")
				}
			}
			at = stop.Back
		case Around:
			if at != l.Around.At && at != l.Around.Back || s.DriveFrom == 0 && wentAround || s.DriveTo > l.Around.Take {
				return wrong("not on the way around")
			}
			at, wentAround = l.Around.Back, true
		}

		// The holds on this part of the road.
		if s.Kind == Wait || s.Kind == Repair {
			x := l.Holds[s.Hold-1]
			if held[s.Hold] || x.At != at || x.For != d || x.Kind != s.Kind || !x.stops(s.Start) {
				return wrong("nothing to wait for")
			}
			for n := range s.Hold { // it has passed the ones before, too
				held[n+1] = true
			}
		} else if s.Hold != 0 {
			return wrong("no hold")
		}
		if s.Kind == Drive && s.Way == Main {
			for n, x := range l.Holds {
				// At the end of this part, it is the next one's business.
				if x.At >= s.DriveFrom && (x.At < s.DriveTo || x.At == s.DriveTo && at == l.Drive && (i == len(segs)-1 || segs[i+1].Hold == 0 && segs[i+1].Leg != leg)) &&
					x.stops(s.Start+x.At-s.DriveFrom) && !held[n+1] {
					return wrong(fmt.Sprintf("hold %d did not stop it", n+1))
				}
			}
		}

		// The place for a break or rest.
		if s.Kind == Break || s.Kind == Rest {
			pumps := wants(false, at, s.Start)
			isWork := s.Kind == Rest && (shift+max(l.Refuel, l.Load, l.Unload) > r.MaxShift && (at == 0 || at == l.Drive) || slices.Contains(pumps, at) && shift+15*time.Minute > r.MaxShift)
			if s.Stop > 0 && s.Way == Main && isShut(s.Stop, s.Start, s.Start-1, false) || s.Way == ToStop && s.Kind != Drive && isShut(s.Stop, s.Start, leftAt-1, false) {
				return wrong("the stop is closed")
			}
			// What the driver knows there. At the point itself, it can be both.
			hears := hearsAt(l)
			knows := hears >= 0 && at > hears && at <= l.Around.At && !wentAround
			skips := func(other Stop) bool {
				if other.isAway() && slices.ContainsFunc(pumps, func(pump time.Duration) bool { return other.At <= pump && pump < other.Back }) {
					return true
				}
				return knows && other.At < l.Around.Back && (other.At > l.Around.At || other.isAway() && other.Back > l.Around.At)
			}
			wayTo := func(to time.Duration) time.Duration {
				if knows && to >= l.Around.Back {
					return to - at + l.Around.extra()
				}
				return to - at
			}
			isUnclear := at == hears || s.Way == FromStop || s.Way == Around
			left := wayTo(l.Drive)
			if s.Way == ToStop {
				left -= stop.In // from where it left the road
			}
			if since+left <= r.MaxContinuousDrive && today+left <= r.DailyDrive && shift+left <= r.MaxShift && !isWork && !isUnclear {
				return wrong("nobody needed that")
			}
			if s.Kind == Rest && sinceStand <= hardlyWorthIt && !surprised && !isUnclear && !isWork && len(l.Stops) > 0 {
				return wrong("a rest soon after a break")
			}
			sinceStand = h
			if s.Kind == Break && (today+r.MaxContinuousDrive >= r.DailyDrive || shift+r.MaxContinuousDrive+2*r.Break >= r.MaxShift) {
				sinceStand = 0 // the next one is a rest
			}
			heardOnTheWay := hears >= from && hears <= at || hasNews(fromClock-1, s.Start)
			room := min(r.MaxContinuousDrive-since, r.DailyDrive-today, r.MaxShift-shift)
			for n, other := range l.Stops {
				if !isReal(l, other) || isWork || isUnclear || skips(other) {
					continue
				}
				// Sometimes only an extended day makes it possible to go that far.
				if s.Stop == 0 && at > 0 && !heardOnTheWay && other.At > from && other.At+other.In <= at && today-(at-other.At)+other.In <= r.DailyDrive && !isShut(n+1, s.Start-(at-other.At)+other.In, s.Start, false) {
					return wrong(fmt.Sprintf("stop %d was in reach", n+1))
				}
				if s.Stop > 0 && !stop.isAway() && !other.isAway() && other.At > at && wayTo(other.At) <= room && !isShut(n+1, s.Start+wayTo(other.At), s.Start, false) && !heardOnTheWay {
					return wrong(fmt.Sprintf("stop %d is later", n+1))
				}
			}
			if s.Stop == 0 && at > 0 && at < l.Drive && s.Way == Main && len(l.Stops) > 0 && couldStand && !heardOnTheWay {
				return wrong(fmt.Sprintf("it was better to stay at %v", from))
			}
		}

		hears := hearsAt(l)
		surprised = s.Kind != Rest && (surprised || s.Hold > 0 || s.Kind == Refuel || s.Way == Around || s.Way == Main && s.DriveFrom <= hears && hears <= s.DriveTo || hasNews(s.Start-1, s.End))

		if s.Kind == Drive {
			cameAt = s.End
		}

		// The hours.
		switch s.Kind {
		case Drive:
			since, today, shift, sinceStand = since+d, today+d, shift+d, sinceStand+d
		case Break:
			since, shift = 0, shift+d
		case Wait, Repair:
			if d >= r.Break {
				since = 0
			}
			if s.Kind == Wait {
				shift += d
			}
		default:
			shift += d
		}
		if s.Kind == Rest || s.Hold > 0 && d >= r.DailyRest {
			if today > r.DailyDrive {
				extended++
			}
			since, today, shift = 0, 0, 0
		}
		// Nobody can help it if a trouble takes longer than the shift. But nothing
		// may come after it.
		if since > r.MaxContinuousDrive || today > r.ExtendedDailyDrive || shift > r.MaxShift && s.Hold == 0 {
			return wrong(fmt.Sprintf("illegal hours (since %v, today %v, shift %v)", since, today, shift))
		}
		if s.Way == ToStop && s.Kind != Drive && stop.Out == 0 {
			at = stop.Back
		}
		if s.Kind != Drive || s.Way != Main {
			from, fromClock = at, s.End
			isPlace := at == 0
			for n, s := range l.Stops {
				isPlace = isPlace || s.At == at && !s.isAway() && !isShut(n+1, clock, clock, false)
			}
			couldStand = isPlace && since > 0 && shift > 0
		}
	}
	if today > r.DailyDrive {
		extended++
	}
	if leg != len(legs)-1 || at != legs[leg].Drive {
		return fmt.Errorf("drove %v of leg %d", at, leg)
	}
	if want := (DriverHours{since, today, shift, start.ExtensionsLeft - extended}); end != want || end.ExtensionsLeft < 0 {
		return fmt.Errorf("reported hours %+v, want %+v", end, want)
	}
	return nil
}

// list shows a plan with one stage per line.
func list(segs []Segment) string {
	var b strings.Builder
	for _, s := range segs {
		fmt.Fprintf(&b, "\n%v to %v: %s, leg %d, way %d, stop %d, hold %d, %v to %v", s.Start, s.End, s.Kind, s.Leg, s.Way, s.Stop, s.Hold, s.DriveFrom, s.DriveTo)
	}
	return b.String() + "\n"
}

// Replays random plans against the rules independently of how they were built.
func TestPlanTripIsAlwaysLegal(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for i := range 20_000 {
		start, legs := randomTrip(rng)
		segs, end := PlanTrip(EURules, start, legs...)
		if err := replay(start, end, legs, segs); err != nil {
			t.Fatalf("case %d: %v\nhours %+v\nlegs  %+v%s", i, err, start, legs, list(segs))
		}
	}
}

// leaves says when a vehicle has done everything at a point on the road of a leg
// and drives on, or that it never comes there. A stop away from the road can make
// it miss a point. What the driver would have heard there still counts later.
func leaves(segs []Segment, legs []Leg, leg int, at time.Duration, orLater bool) (time.Duration, bool) {
	l := legs[leg]
	for _, s := range segs {
		switch {
		case s.Leg != leg || s.Kind != Drive:
		case s.Way == Main && s.DriveFrom <= at && (at < s.DriveTo || at == l.Drive && at == s.DriveTo):
			return s.Start + at - s.DriveFrom, true
		case s.Way == ToStop && l.Stops[s.Stop-1].At == at, s.Way == Around && l.Around.At == at, orLater && s.Way == Main && s.DriveFrom > at:
			return s.Start, true
		}
	}
	return 0, false
}

// before returns what happens until a moment.
func before(segs []Segment, end time.Duration) (list []Segment) {
	for _, s := range segs {
		if s.Start >= end {
			break
		}
		if s.End > end && s.Kind == Drive {
			s.DriveTo -= s.End - end
		}
		s.End = min(s.End, end)
		list = append(list, s)
	}
	return list
}

// The server works out a running trip again when something happens to it. That
// may never change what the vehicle has done already.
func TestNothingNewChangesWhatWasBefore(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	changed, closed := 0, 0
	for i := range 30_000 {
		start, legs := randomTrip(rng)
		n := rng.IntN(len(legs))
		more := slices.Clone(legs)
		l := &more[n]
		var at time.Duration
		if what := rng.IntN(5); what < 2 { // a stop closes, or the pump where the driver wants to go
			old, _ := PlanTrip(EURules, start, legs...)
			heard := time.Duration(rng.Int64N(int64(old[len(old)-1].End)))
			if k := rng.IntN(len(old)); rng.IntN(3) == 0 { // right when something begins or ends
				heard = old[k].Start
			}
			if what == 1 {
				movePump(rng, more, heard)
				heard = max(heard, 1)
			}
			for i := range more {
				if m := &more[i]; len(m.Stops) > 0 && (what == 0 || rng.IntN(2) == 0) {
					x := randomShut(rng, *m)
					if k := slices.IndexFunc(old, func(s Segment) bool { return s.Leg == i && s.Stop > 0 && s.Start >= heard }); k >= 0 && rng.IntN(4) > 0 {
						x.Stop, x.From, x.OnlyFuel = old[k].Stop, min(x.From, old[k].Start), false // one that matters
						x.Until = max(x.Until, old[k].End)
					}
					x.Heard = heard
					m.Shut = append(slices.Clone(m.Shut), x)
				}
			}
			segs, _ := PlanTrip(EURules, start, more...)
			if !slices.Equal(before(old, heard), before(segs, heard)) {
				t.Fatalf("case %d: a stop closes at %v and changes what was before %v\nhours %+v\nlegs  %+v%s%s", i, heard, heard, start, more, list(old), list(segs))
			}
			if !slices.Equal(old, segs) {
				closed++
			}
			continue
		}
		if rng.IntN(3) > 0 {
			x := randomHold(rng, *l)
			if at = x.At; at == hearsAt(*l) {
				continue // nobody can say which one was first
			}
			// After the others at the same point, and their numbers stay the same.
			k := 0
			for k < len(l.Holds) && l.Holds[k].At <= at {
				k++
			}
			l.Holds = append(slices.Clone(l.Holds[:k]), x)
			legs[n].Holds = legs[n].Holds[:k]
		} else {
			l.Around = randomBypass(rng, *l)
			legs[n].Around = nil
			if at = hearsAt(*l); at < 0 {
				at = l.Drive
			}
		}
		old, _ := PlanTrip(EURules, start, legs...)
		segs, _ := PlanTrip(EURules, start, more...)
		end, ok := leaves(old, legs, n, at, l.Around != nil && legs[n].Around == nil)
		if !ok {
			end = old[len(old)-1].End // it never comes there
		}
		if !slices.Equal(before(old, end), before(segs, end)) {
			t.Fatalf("case %d: something new at %v on leg %d changes what was before %v\nhours %+v\nlegs  %+v%s%s", i, at, n, end, start, more, list(old), list(segs))
		}
		if !slices.Equal(old, segs) {
			changed++
		} else if len(l.Holds) > len(legs[n].Holds) && slices.ContainsFunc(segs, func(s Segment) bool { return s.Leg == n && s.Hold == len(l.Holds) }) {
			t.Fatalf("case %d: a new hold does nothing", i)
		}
	}
	if changed < 5_000 || closed < 3_000 {
		t.Errorf("only %d plans are different because of the road, and %d because of a closed stop", changed, closed)
	}
}

// sketch writes a plan in one line, with minutes: "250 break@2 110" drives for 250
// minutes, takes a break at the second stop and drives on. A break without a stop
// is at the side of the road. +8 and -8 are the ways to a stop and back, and ~30
// is another road.
func sketch(segs []Segment) string {
	var words []string
	for _, s := range segs {
		word := string(s.Kind)
		if minutes := fmt.Sprint((s.End - s.Start).Minutes()); s.Kind == Drive {
			word = []string{"", "+", "-", "~"}[s.Way] + minutes
		} else if s.Kind != Break && s.Kind != Rest {
			word += minutes
		}
		if s.Stop > 0 && s.Way != FromStop && s.Kind != Drive {
			word += fmt.Sprint("@", s.Stop)
		}
		words = append(words, word)
	}
	return strings.Join(words, " ")
}

func TestStopsAndTroubles(t *testing.T) {
	const m = time.Minute
	road := func(at ...int) (list []Stop) {
		for _, n := range at {
			list = append(list, Stop{At: time.Duration(n) * m, Back: time.Duration(n) * m})
		}
		return list
	}
	away := func(at, back, in, out time.Duration) Stop { return Stop{at * m, back * m, in * m, out * m} }
	trouble := func(at, takes, from, until time.Duration) []Hold {
		return []Hold{{Wait, at * m, takes * m, from * m, until * m}}
	}
	breakdown := func(at, takes time.Duration) []Hold { return []Hold{{Repair, at * m, takes * m, 0, 0}} }
	everywhere := road(30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330, 360, 390, 420, 450, 480, 510, 540, 570)
	for _, tc := range []struct {
		name  string
		hours DriverHours
		leg   Leg
		want  string
		shift time.Duration // minutes, at the end
	}{
		// Where the driver takes a break.
		{"the last stop before the hours run out", DriverHours{}, Leg{Drive: 6 * h, Stops: road(60, 250, 280)}, "250 break@2 110", 405},
		{"a stop exactly at the limit", DriverHours{}, Leg{Drive: 6 * h, Stops: road(250, 270, 280)}, "270 break@2 90", 405},
		{"no stop if there is no need", DriverHours{}, Leg{Drive: 270 * m, Stops: road(60, 250)}, "270", 270},
		{"a detour if the last stop is more than 30 minutes back", DriverHours{}, Leg{Drive: 6 * h, Stops: append(road(230), away(255, 257, 8, 10))}, "255 +8 break@2 -10 103", 421},
		{"no detour if it is not", DriverHours{}, Leg{Drive: 6 * h, Stops: append(road(240), away(255, 257, 8, 10))}, "240 break@1 120", 405},
		{"no detour that takes longer than it saves", DriverHours{}, Leg{Drive: 6 * h, Stops: append(road(235), away(245, 245, 12, 12))}, "235 break@1 125", 405},
		{"a detour that is too far hides no stop behind it", DriverHours{}, Leg{Drive: 6 * h, Stops: append([]Stop{away(260, 262, 15, 15)}, road(265)...)}, "265 break@2 95", 405},
		{"the side of the road if nothing is in reach", DriverHours{}, Leg{Drive: 6 * h, Stops: road(280)}, "270 break 90", 405},
		{"nothing is in reach, but the vehicle is at a good place", DriverHours{SinceBreak: 4 * h, DrivenToday: 4 * h, OnShift: 5 * h}, Leg{Drive: 2 * h, Stops: road(40)}, "break 120", 465},
		{"after a detour, the vehicle is on the road again and drives on", DriverHours{}, Leg{Drive: 10 * h, Stops: []Stop{away(260, 262, 8, 10)}}, "260 +8 break@1 -10 260 rest 78", 78},

		// Break or rest?
		{"no break shortly before the end of the day", DriverHours{DrivenToday: 250 * m, OnShift: 5 * h}, Leg{Drive: 6 * h, Stops: road(100, 260)}, "260 rest@2 100", 100},
		{"no break if the next stop is only a bit further and the last one of the day", DriverHours{DrivenToday: 210 * m, OnShift: 4 * h}, Leg{Drive: 9 * h, Stops: road(260, 280, 400, 520)}, "260 rest@1 260 break@4 20", 325},
		{"a break if it is enough for the rest of the trip", DriverHours{DrivenToday: 250 * m, OnShift: 5 * h}, Leg{Drive: 285 * m, Stops: road(100, 260)}, "260 break@2 25", 630},
		{"an extended day", DriverHours{ExtensionsLeft: 1}, Leg{Drive: 580 * m, Stops: everywhere}, "270 break@9 270 break@18 40", 670},
		{"a detour makes the day too long, and an extended one saves the trip", DriverHours{ExtensionsLeft: 1}, Leg{Drive: 535 * m, Stops: []Stop{away(268, 268, 2, 8)}}, "268 +2 break@1 -8 262 break 5", 635},

		// Something is on the road.
		{"a trouble is there", DriverHours{}, Leg{Drive: 2 * h, Holds: trouble(60, 30, 40, 80)}, "60 wait30 60", 150},
		{"it begins when the vehicle comes", DriverHours{}, Leg{Drive: 2 * h, Holds: trouble(60, 30, 60, 80)}, "60 wait30 60", 150},
		{"it is not there yet", DriverHours{}, Leg{Drive: 2 * h, Holds: trouble(60, 30, 61, 180)}, "120", 120},
		{"it is gone", DriverHours{}, Leg{Drive: 2 * h, Holds: trouble(60, 30, 40, 60)}, "120", 120},
		{"it was gone before the departure", DriverHours{}, Leg{Drive: 2 * h, Holds: trouble(60, 30, -90, -30)}, "120", 120},
		{"it is gone while the driver takes a break", DriverHours{}, Leg{Drive: 6 * h, Stops: road(100, 250), Holds: trouble(260, 30, 200, 300)}, "250 break@2 110", 405},
		{"a break comes before a trouble at the same place", DriverHours{}, Leg{Drive: 6 * h, Stops: road(100, 260), Holds: trouble(260, 30, 0, 600)}, "260 break@2 wait30 100", 435},
		{"nobody needs a break after a long trouble", DriverHours{}, Leg{Drive: 6 * h, Stops: everywhere, Holds: trouble(200, 50, 0, 600)}, "200 wait50 160", 410},
		{"a breakdown is like a break and does not make the day longer", DriverHours{}, Leg{Drive: 6 * h, Stops: everywhere, Holds: breakdown(200, 95)}, "200 repair95 160", 360},
		{"a short one is no break", DriverHours{}, Leg{Drive: 6 * h, Stops: everywhere, Holds: breakdown(200, 44)}, "200 repair44 70 break@9 90", 405},
		{"a very long one is a rest", DriverHours{DrivenToday: 8 * h, OnShift: 9 * h}, Leg{Drive: 5 * h, Stops: everywhere, Holds: breakdown(30, 11*60)}, "30 repair660 270", 270},

		// Another road.
		{"around a trouble", DriverHours{}, Leg{Drive: 3 * h, Holds: trouble(75, 30, 0, 600), Around: &Bypass{At: 60 * m, Back: 90 * m, Take: 45 * m}}, "60 ~45 90", 195},
		{"and the driver needs a break now", DriverHours{}, Leg{Drive: 290 * m, Stops: road(200, 250), Around: &Bypass{At: 60 * m, Back: 90 * m, Take: 45 * m}}, "60 ~45 160 break@2 40", 350},
		{"the last stop is right before the other road", DriverHours{}, Leg{Drive: 5 * h, Stops: road(240, 262), Around: &Bypass{At: 240 * m, Back: 270 * m, Take: 50 * m}}, "240 break@1 ~50 30", 365},
		{"the driver hears of it too late to stop before it", DriverHours{}, Leg{Drive: 5 * h, Stops: road(200, 255), Around: &Bypass{At: 240 * m, Back: 260 * m, Take: 60 * m, Ahead: 39 * m}}, "240 ~30 break ~30 40", 385},
		{"or right at the last stop", DriverHours{}, Leg{Drive: 5 * h, Stops: road(200, 255), Around: &Bypass{At: 240 * m, Back: 260 * m, Take: 60 * m, Ahead: 40 * m}}, "200 break@1 40 ~60 40", 385},
		{"or before the departure", DriverHours{}, Leg{Drive: 5 * h, Stops: road(200, 255), Around: &Bypass{At: 240 * m, Back: 260 * m, Take: 60 * m, Ahead: 9 * h}}, "200 break@1 40 ~60 40", 385},
	} {
		segs, after := PlanTrip(EURules, tc.hours, tc.leg)
		if got := sketch(segs); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
		if err := replay(tc.hours, after, []Leg{tc.leg}, segs); err != nil {
			t.Errorf("%s: %v", tc.name, err)
		}
		if after.OnShift != tc.shift*m {
			t.Errorf("%s: the shift is %v long at the end, want %v", tc.name, after.OnShift, tc.shift*m)
		}
	}
}

// Whatever does not stop the vehicle leaves no trace, not even in how the plan is
// cut into stages.
func TestTroubleThatIsNotThereChangesNothing(t *testing.T) {
	leg := Leg{Load: h, Drive: 12 * h, Unload: h, Stops: []Stop{{At: 4 * h, Back: 4 * h}, {4*h + 1, 5 * h, 20 * time.Minute, h / 2}, {At: 8 * h, Back: 8 * h}}}
	want, hours := PlanTrip(EURules, DriverHours{}, leg)
	for at := time.Duration(0); at <= leg.Drive; at += 5 * time.Minute {
		leg.Holds = []Hold{{Wait, at, h, 100 * h, 101 * h}, {Wait, at, h, -2 * h, -h}, {Repair, at, 0, 0, 0}}
		if got, after := PlanTrip(EURules, DriverHours{}, leg); !slices.Equal(got, want) || after != hours {
			t.Fatalf("a trouble at %v that is not there: %s, want %s", at, sketch(got), sketch(want))
		}
	}
}

func TestAfterIdle(t *testing.T) {
	monday := time.Date(2027, 1, 4, 8, 0, 0, 0, time.UTC)
	used := DriverHours{SinceBreak: 3 * h, DrivenToday: 7 * h, OnShift: 9 * h, ExtensionsLeft: 0}
	tests := []struct {
		name string
		idle time.Duration
		want DriverHours
	}{
		{"short stop only uses up the shift", 30 * time.Minute, DriverHours{3 * h, 7 * h, 9*h + 30*time.Minute, 0}},
		{"long stop counts as a break", 2 * h, DriverHours{0, 7 * h, 11 * h, 0}},
		{"night counts as a daily rest", 11 * h, DriverHours{}},
		{"new week renews extended days", 7 * 24 * h, DriverHours{ExtensionsLeft: 2}},
	}
	for _, tc := range tests {
		if got := used.AfterIdle(EURules, monday, monday.Add(tc.idle)); got != tc.want {
			t.Errorf("%s: got %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

func TestRestedDriverStaysRestedWhileWaiting(t *testing.T) {
	monday := time.Date(2027, 1, 4, 8, 0, 0, 0, time.UTC)
	rested := DriverHours{ExtensionsLeft: 1}
	for idle := time.Duration(0); idle < 24*h; idle += 30 * time.Minute {
		if got := rested.AfterIdle(EURules, monday, monday.Add(idle)); got != rested {
			t.Fatalf("after waiting %v: %+v, want %+v", idle, got, rested)
		}
	}
}

func TestClock(t *testing.T) {
	c := Clock{Epoch: time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC), Speed: 4}
	if got, want := c.Game(c.Epoch.Add(6*h)), c.Epoch.Add(24*h); !got.Equal(want) {
		t.Errorf("six real hours = %v, want one game day %v", got, want)
	}
	if got := c.Real(24 * h); got != 6*h {
		t.Errorf("one game day takes %v, want 6h", got)
	}
}
