package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

// arrival says when a vehicle is at a stop of a leg for the first time, on its way in the
// plan. A stop away from the road counts only if it turns off there.
func arrival(segs []Segment, l Leg, leg, stop int) (time.Duration, bool) {
	at := l.Stops[stop-1]
	for _, s := range segs {
		if s.Leg != leg {
			continue
		}
		if at.isAway() {
			if s.Stop == stop && s.Kind != Drive {
				return s.Start, true
			}
		} else if s.Way == Main && s.Kind == Drive && s.DriveFrom <= at.At && at.At <= s.DriveTo {
			return s.Start + at.At - s.DriveFrom, true
		} else if s.Way == Main && s.Kind != Drive && s.DriveFrom == at.At {
			return s.Start, true
		}
	}
	return 0, false
}

// The player stops a trip. Nothing before that changes, the vehicle is at the stop in
// the end, and the rest of the trip is legal.
func TestTurnChangesNothingBefore(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	turned, away, further, atOnce := 0, 0, 0, 0
	for i := range 30_000 {
		start, legs := randomTrip(rng)
		n := rng.IntN(len(legs))
		l := &legs[n]
		var real []int
		for k, s := range l.Stops {
			if isReal(*l, s) && s.At > 0 {
				real = append(real, k+1)
			}
		}
		if len(real) == 0 {
			continue
		}
		old, _ := PlanTrip(EURules, start, legs...)
		x := &Turn{Stop: real[rng.IntN(len(real))], AtOnce: rng.IntN(2) == 0}
		if rng.IntN(2) == 0 {
			x.Then = []Leg{{Drive: 1 + time.Duration(rng.IntN(300))*time.Minute, Unload: time.Duration(rng.IntN(90)) * time.Minute}}
		}
		at, ok := arrival(old, *l, n, x.Stop)
		if !ok {
			continue // another road leads around it, or nobody turns off there
		}
		with := slices.Clone(legs)
		with[n].Turn = x
		segs, _ := PlanTrip(EURules, start, with...)
		if !slices.Equal(before(old, at), before(segs, at)) {
			t.Fatalf("case %d: turning at %v on leg %d changes what was before\nhours %+v\nlegs  %+v%s%s", i, at, n, start, with, list(old), list(segs))
		}
		turned++
		last := len(segs) - 1
		if len(x.Then) > 0 {
			further++
			if s := segs[last]; s.Leg != n+1 || (s.Kind == Drive && s.DriveTo != x.Then[0].Drive) || (s.Kind != Drive && s.Kind != Unload) {
				t.Fatalf("case %d: after the turn, it ends with %+v", i, s)
			}
			for last >= 0 && segs[last].Leg > n {
				last--
			}
		}
		if last < 0 {
			continue
		}
		s, stop := segs[last], l.Stops[x.Stop-1]
		if stop.isAway() {
			away++
			if stop.In > 0 && (s.Way != ToStop || s.Stop != x.Stop || s.DriveTo != stop.In) {
				t.Fatalf("case %d: it is not at the stop, but %+v", i, s)
			}
		} else if s.Leg == n && (s.Way != Main && s.Way != FromStop && s.Way != Around || s.Way == Main && s.DriveTo != stop.At) {
			t.Fatalf("case %d: it is not at %v, but %+v", i, stop.At, s)
		}
		if x.AtOnce && len(x.Then) == 0 {
			// Only what belongs to the point itself comes after the arrival.
			atOnce++
			for _, s := range segs {
				if s.Start >= at && (s.Kind == Break || s.Kind == Rest) && len(l.Pumps) == 0 && len(l.Holds) == 0 {
					t.Fatalf("case %d: the driver still takes a %s", i, s.Kind)
				}
			}
		}
		var since, today, shift time.Duration = start.SinceBreak, start.DrivenToday, start.OnShift
		for _, s := range segs {
			d := s.End - s.Start
			switch s.Kind {
			case Drive:
				since, today, shift = since+d, today+d, shift+d
			case Break:
				since, shift = 0, shift+d
			case Rest:
				since, today, shift = 0, 0, 0
			case Wait, Repair:
				if d >= EURules.DailyRest {
					since, today, shift = 0, 0, 0
				} else if d >= EURules.Break {
					since = 0
				}
			}
			if since > EURules.MaxContinuousDrive || today > EURules.ExtendedDailyDrive {
				t.Fatalf("case %d: illegal hours (since %v, today %v)\n%s", i, since, today, list(segs))
			}
		}
	}
	t.Logf("%d turns, %d away from the road, %d go on to another place, %d at once", turned, away, further, atOnce)
	if turned < 5_000 || away < 200 || further < 2_000 || atOnce < 1_000 {
		t.Error("too few of some kind")
	}
}

// While a vehicle waits, the rest of its trip only moves. Nothing before that changes.
func TestParkingChangesNothingBefore(t *testing.T) {
	rng := rand.New(rand.NewPCG(7, 8))
	parked := 0
	for i := range 20_000 {
		start, legs := randomTrip(rng)
		n := rng.IntN(len(legs))
		l := &legs[n]
		if len(l.Stops) == 0 {
			continue
		}
		old, _ := PlanTrip(EURules, start, legs...)
		k := 1 + rng.IntN(len(l.Stops))
		if !isReal(*l, l.Stops[k-1]) || l.Stops[k-1].At == 0 {
			continue
		}
		at, ok := arrival(old, *l, n, k)
		if !ok {
			continue
		}
		wait := time.Duration(1+rng.IntN(48*60)) * time.Minute
		with := slices.Clone(legs)
		with[n].Parks = []Parking{{Stop: k, For: wait}}
		segs, _ := PlanTrip(EURules, start, with...)
		if !slices.Equal(before(old, at), before(segs, at)) {
			t.Fatalf("case %d: waiting at %v on leg %d changes what was before%s%s", i, at, n, list(old), list(segs))
		}
		j := slices.IndexFunc(segs, func(s Segment) bool { return s.Kind == Park })
		if j < 0 || segs[j].End-segs[j].Start != wait || segs[j].Stop != k || segs[j].Leg != n {
			t.Fatalf("case %d: it does not wait at stop %d of leg %d for %v%s", i, k, n, wait, list(segs))
		}
		parked++
		if last := segs[len(segs)-1]; last.Leg != len(legs)-1 || last.End < old[len(old)-1].End+min(wait, time.Minute)-EURules.DailyRest-EURules.Break {
			t.Fatalf("case %d: it ends with %+v, and without waiting with %+v", i, last, old[len(old)-1])
		}
	}
	if parked < 4_000 {
		t.Errorf("only %d have waited", parked)
	}
}

// A trip that ends while the vehicle stands still: the driver is free since that stage began.
func TestPlanTripUntil(t *testing.T) {
	const h = time.Hour
	stops := []Stop{{At: 4 * h, Back: 4 * h}, {At: 8 * h, Back: 8 * h}}
	legs := []Leg{{Load: h, Drive: 12 * h, Unload: h, Stops: stops}}
	all, end := PlanTrip(EURules, DriverHours{}, legs...) // load 1, drive 4, break 45, drive 4, rest 11, …
	for _, tc := range []struct {
		name  string
		end   time.Duration
		n     int
		hours DriverHours
		since time.Duration
	}{
		{"while it loads", 20 * time.Minute, 1, DriverHours{}, 0},
		{"in the middle of a break", 5*h + 10*time.Minute, 3, DriverHours{SinceBreak: 4 * h, DrivenToday: 4 * h, OnShift: 5 * h}, 5 * h},
		{"right at its end", 5*h + 45*time.Minute, 3, DriverHours{DrivenToday: 4 * h, OnShift: 5*h + 45*time.Minute}, 5*h + 45*time.Minute},
		{"in the middle of a rest", 12 * h, 5, DriverHours{SinceBreak: 4 * h, DrivenToday: 8 * h, OnShift: 9*h + 45*time.Minute}, 9*h + 45*time.Minute},
		{"after the end", 90 * h, len(all), end, 90 * h},
	} {
		segs, hours, since := PlanTripUntil(EURules, DriverHours{}, tc.end, legs...)
		if len(segs) != tc.n || hours != tc.hours || since != tc.since || !slices.Equal(segs[:tc.n-1], all[:tc.n-1]) || segs[tc.n-1].Start != all[tc.n-1].Start || tc.n < len(all) && segs[tc.n-1].End != tc.end {
			t.Errorf("%s: %+v since %v\n%s\nof%s", tc.name, hours, since, list(segs), list(all))
		}
	}
}

// A trip that ends where one of its legs ends. Until then, the driver plans as before.
func TestTurnAtTheEndOfALeg(t *testing.T) {
	rng := rand.New(rand.NewPCG(9, 10))
	n := 0
	for i := range 20_000 {
		start, legs := randomTrip(rng)
		if len(legs) < 2 {
			continue
		}
		k := rng.IntN(len(legs) - 1)
		old, _ := PlanTrip(EURules, start, legs...)
		at := time.Duration(-1) // when it is there and has done everything on the road
		for _, s := range old {
			if s.Leg == k && s.DriveTo == legs[k].Drive && s.Way == Main && (s.Kind == Drive || s.Hold > 0) {
				at = s.End
			}
		}
		if at < 0 {
			continue
		}
		with := slices.Clone(legs)
		with[k].Turn = &Turn{}
		segs, _ := PlanTrip(EURules, start, with...)
		if !slices.Equal(before(old, at), before(segs, at)) || segs[len(segs)-1].Leg != k {
			t.Fatalf("case %d: ending after leg %d changes what was before\nhours %+v\nlegs  %+v%s%s", i, k, start, with, list(old), list(segs))
		}
		n++
	}
	if n < 5_000 {
		t.Errorf("only %d trips", n)
	}
}
