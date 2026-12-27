package sim

import (
	"math/rand/v2"
	"slices"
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
			segs, _ := PlanTrip(EURules, tc.hours, TripWork{Load: h, Drive: tc.drive, Unload: h})
			if got := kinds(segs); !slices.Equal(got, tc.want) {
				t.Errorf("segments = %v, want %v", got, tc.want)
			}
			if got := segs[len(segs)-1].End; got != tc.total {
				t.Errorf("total = %v, want %v", got, tc.total)
			}
		})
	}
}

// Replays random plans against the rules independently of how they were built.
func TestPlanTripIsAlwaysLegal(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	minutes := func(n int) time.Duration { return time.Duration(rng.IntN(n)) * time.Minute }
	for i := range 20000 {
		start := DriverHours{SinceBreak: minutes(271), ExtensionsLeft: rng.IntN(3)}
		start.DrivenToday = start.SinceBreak + minutes(541-int(start.SinceBreak.Minutes()))
		start.OnShift = start.DrivenToday + minutes(781-int(start.DrivenToday.Minutes()))
		w := TripWork{Load: minutes(180), Drive: 1 + minutes(60*60), Unload: minutes(180)}

		segs, end := PlanTrip(EURules, start, w)
		since, today, shift, extended := start.SinceBreak, start.DrivenToday, start.OnShift, 0
		var clock, driven time.Duration
		for _, s := range segs {
			d := s.End - s.Start
			if s.Start != clock || s.DriveFrom != driven || d <= 0 {
				t.Fatalf("case %d: gap or empty segment %+v in %+v", i, s, segs)
			}
			clock, driven = s.End, s.DriveTo
			switch s.Kind {
			case Drive:
				since, today, shift = since+d, today+d, shift+d
			case Break:
				since, shift = 0, shift+d
			case Rest:
				if today > EURules.DailyDrive {
					extended++
				}
				since, today, shift = 0, 0, 0
			default:
				shift += d
			}
			if since > EURules.MaxContinuousDrive || today > EURules.ExtendedDailyDrive || shift > EURules.MaxShift {
				t.Fatalf("case %d: illegal at %+v (since %v, today %v, shift %v)", i, s, since, today, shift)
			}
		}
		if today > EURules.DailyDrive {
			extended++
		}
		if driven != w.Drive {
			t.Fatalf("case %d: drove %v, want %v", i, driven, w.Drive)
		}
		if used := start.ExtensionsLeft - end.ExtensionsLeft; used != extended || end.ExtensionsLeft < 0 {
			t.Fatalf("case %d: %d extended days, %d extensions charged", i, extended, used)
		}
		if end.SinceBreak != since || end.DrivenToday != today || end.OnShift != shift {
			t.Fatalf("case %d: reported hours %+v, replay gives %v/%v/%v", i, end, since, today, shift)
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
