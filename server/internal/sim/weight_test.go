package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

func TestOverload(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	const n = 40_000
	for _, c := range Truck.Cargoes {
		usual := Offer{Cargo: c.ID, Tonnes: c.MaxTonnes, Reward: 600 * Euro, OpenFor: h, DueIn: 9 * h}
		many, seen := 0, map[float64]int{}
		for range n {
			o := Overload(rng, usual)
			if o == usual {
				continue
			}
			many++
			seen[o.Tonnes]++
			// It pays for the real weight and a bit more, and nothing else changes.
			fair := float64(usual.Reward) * o.Tonnes / MaxTonnes
			if o.Tonnes < 26 || o.Tonnes > 30 || o.Tonnes != math.Trunc(o.Tonnes) || o.Reward%payStep != 0 || float64(o.Reward) < fair || float64(o.Reward) > 1.15*fair ||
				o.Cargo != usual.Cargo || o.OpenFor != usual.OpenFor || o.DueIn != usual.DueIn {
				t.Fatalf("%+v became %+v", usual, o)
			}
		}
		want := 0.0
		if slices.Contains(heavyCargo, c.ID) {
			want = heavyOften
			if len(seen) != 5 {
				t.Errorf("%s has %v", c.ID, seen)
			}
		}
		if got := float64(many) / n; math.Abs(got-want) > 0.01 {
			t.Errorf("%.3f of all %s is too heavy, want %.3f", got, c.ID, want)
		}
	}
	for _, id := range heavyCargo {
		if c := CargoByID(id); c.MaxTonnes < 24 {
			t.Errorf("%s fills a trailer with %v t, so it is never too heavy", id, c.MaxTonnes)
		}
	}
}

func TestFineAndChance(t *testing.T) {
	for tonnes, want := range map[float64]Money{0.3: 0, 24: 0, 25: 0, 26: 80 * Euro, 27.5: 240 * Euro, 30: 400 * Euro} {
		if got := Fine(tonnes); got != want {
			t.Errorf("%v t cost %d, want %d", tonnes, got, want)
		}
		if (TooHeavy(tonnes) > 0) != (want > 0) {
			t.Errorf("%v t are %v t too much", tonnes, TooHeavy(tonnes))
		}
	}
	before := -1.0
	for km := int64(0); km < 3_000; km += 50 {
		p := CheckChance(km * 1000)
		if p <= before || p >= 1 {
			t.Fatalf("on %d km, the chance is %.3f after %.3f", km, p, before)
		}
		before = p
	}
	if p := CheckChance(300_000); p < 0.10 || p > 0.25 {
		t.Errorf("on an ordinary road the chance is %.2f", p)
	}
	if QuickHelp.Comes >= CheapHelp.Comes || QuickHelp.Price <= CheapHelp.Price || QuickHelp.ID != QuickService.ID || CheapHelp.ID != CheapService.ID {
		t.Errorf("%+v and %+v leave no choice, or have other names than the service trucks", QuickHelp, CheapHelp)
	}
}

// The police stops a truck for some minutes, and then it waits for the other one at
// the same point of the road. The driver can sleep there, but not while the police
// works.
func TestCheckOnTheRoad(t *testing.T) {
	work := func(help time.Duration) Leg {
		l := Leg{Load: h, Drive: 4 * h, Unload: h, Holds: []Hold{{Kind: Check, At: 2 * h, For: CheckTakes}}}
		if help > 0 {
			l.Holds = append(l.Holds, Hold{Kind: UnloadRest, At: 2 * h, For: help})
		}
		return l
	}
	plan := func(help time.Duration) (kinds []SegmentKind, end time.Duration, after DriverHours) {
		segments, after := PlanTrip(EURules, DriverHours{}, work(help))
		for _, s := range segments {
			kinds = append(kinds, s.Kind)
			if (s.Kind == Check || s.Kind == UnloadRest) && (s.Hold == 0 || s.DriveFrom != 2*h || s.DriveTo != 2*h) {
				t.Errorf("%+v is at the wrong place", s)
			}
		}
		return kinds, segments[len(segments)-1].End, after
	}
	kinds, end, after := plan(0)
	if !slices.Equal(kinds, []SegmentKind{Load, Drive, Check, Drive, Unload}) || end != 6*h+CheckTakes || after.OnShift != 6*h+CheckTakes {
		t.Errorf("a legal truck: %v, %v, %+v", kinds, end, after)
	}
	kinds, end, after = plan(CheapHelp.Comes)
	if !slices.Equal(kinds, []SegmentKind{Load, Drive, Check, UnloadRest, Drive, Unload}) || end != 6*h+CheckTakes+CheapHelp.Comes || after.OnShift != 6*h+CheckTakes {
		t.Errorf("a heavy truck: %v, %v, %+v", kinds, end, after)
	}
}

func TestChecksAtOnce(t *testing.T) {
	// 100 places with as much traffic each, and a trip passes 10 of them on 400 km. It
	// has to meet 0.2 checks, so 2 of the 100 places have one.
	if got := ChecksAtOnce(400_000, 0.1); math.Abs(got-2) > 1e-9 {
		t.Errorf("%g checks at once, want 2", got)
	}
	if got := ChecksAtOnce(0, 0); got != 1 {
		t.Errorf("%g checks at once in a world without roads", got)
	}
	if few, many := ChecksAtOnce(1, 1), ChecksAtOnce(1e6, 1e-6); few <= 0 || many > 25 {
		t.Errorf("from %g to %g checks at once", few, many)
	}
}
