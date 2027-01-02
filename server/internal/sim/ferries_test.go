package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// overSea is a leg with a ferry every day at 2:00 from the departure of the trip on.
func overSea(before, after time.Duration) Leg {
	return Leg{Drive: before + Landed + after, Sea: &Crossing{At: before, First: 2 * time.Hour, Every: 24 * time.Hour, Closes: 90 * time.Minute, Takes: 31 * time.Hour, Fare: 1_000 * Euro, Pays: 2_000 * Euro}}
}

func TestWhichFerry(t *testing.T) {
	c := overSea(0, 0).Sea
	for _, tc := range []struct{ comes, leaves time.Duration }{
		{0, 2 * time.Hour}, {30 * time.Minute, 2 * time.Hour}, {30*time.Minute + 1, 26 * time.Hour}, {2 * time.Hour, 26 * time.Hour}, {24*time.Hour + 30*time.Minute, 26 * time.Hour}, {25 * time.Hour, 50 * time.Hour},
	} {
		for _, days := range []time.Duration{-3, 0, 5} { // the first one can be any of them
			c.First = 2*time.Hour + days*24*time.Hour
			if got := c.Leaves(tc.comes); got != tc.leaves {
				t.Errorf("who comes after %v gets the ferry after %v, want %v (first %v)", tc.comes, got, tc.leaves, c.First)
			}
		}
	}
}

func TestOverTheSea(t *testing.T) {
	segments, after := PlanTrip(EURules, DriverHours{}, overSea(5*time.Hour, 3*time.Hour))
	want := []Segment{
		{Kind: Drive, End: 4*time.Hour + 30*time.Minute, DriveTo: 4*time.Hour + 30*time.Minute},
		{Kind: Break, Start: 4*time.Hour + 30*time.Minute, End: 5*time.Hour + 15*time.Minute, DriveFrom: 4*time.Hour + 30*time.Minute, DriveTo: 4*time.Hour + 30*time.Minute},
		{Kind: Drive, Start: 5*time.Hour + 15*time.Minute, End: 5*time.Hour + 45*time.Minute, DriveFrom: 4*time.Hour + 30*time.Minute, DriveTo: 5 * time.Hour},
		{Kind: Harbour, Start: 5*time.Hour + 45*time.Minute, End: 26 * time.Hour, DriveFrom: 5 * time.Hour, DriveTo: 5 * time.Hour},
		{Kind: AtSea, Start: 26 * time.Hour, End: 57 * time.Hour, DriveFrom: 5 * time.Hour, DriveTo: 5*time.Hour + Landed},
		{Kind: Drive, Start: 57 * time.Hour, End: 60 * time.Hour, DriveFrom: 5*time.Hour + Landed, DriveTo: 8*time.Hour + Landed},
	}
	if !slices.Equal(segments, want) {
		t.Errorf("segments = %+v", segments)
	}
	if after.DrivenToday != 3*time.Hour || after.SinceBreak != 3*time.Hour || after.OnShift != 3*time.Hour || after.ExtensionsLeft != 0 {
		t.Errorf("after the sea, the driver has %+v", after)
	}
	if costs := CostOf(StandardRates, 600_000, segments); costs.Wages != cents((8*time.Hour+45*time.Minute).Hours()*float64(StandardRates.WagePerHour)) {
		t.Errorf("the wages are %d, want only those on the road", costs.Wages)
	}
}

// Nobody rests shortly before the port, and the longer day counts only until there.
func TestHoursBeforeThePort(t *testing.T) {
	kinds := func(h DriverHours, l Leg) (list []SegmentKind) {
		segments, _ := PlanTrip(EURules, h, l)
		for _, s := range segments {
			list = append(list, s.Kind)
		}
		return list[:slices.Index(list, AtSea)]
	}
	far := overSea(10*time.Hour, 10*time.Hour)
	if got := kinds(DriverHours{ExtensionsLeft: 2}, far); slices.Contains(got, Rest) {
		t.Errorf("with two longer days, it is %v", got)
	}
	if got := kinds(DriverHours{}, far); !slices.Contains(got, Rest) {
		t.Errorf("without a longer day, it is %v", got)
	}
	near := overSea(9*time.Hour, time.Hour)
	near.Stops = []Stop{{At: 4 * time.Hour, Back: 4 * time.Hour}, {At: 8*time.Hour + 50*time.Minute, Back: 8*time.Hour + 50*time.Minute}, {At: 9 * time.Hour, Back: 9 * time.Hour}}
	near.Sea.Stop = 3
	segments, _ := PlanTrip(EURules, DriverHours{}, near)
	for _, s := range segments {
		if s.Kind == Rest || s.Kind == Harbour && s.Stop != 3 {
			t.Errorf("%+v in %+v", s, segments)
		}
	}
}

// A breakdown before the port can cost a whole day, and nothing after it is different.
func TestMissedFerry(t *testing.T) {
	l := overSea(time.Hour, time.Hour)
	l.Sea.First += time.Hour // so the port closes half an hour after it gets there
	plan, _ := PlanTrip(EURules, DriverHours{}, l)
	l.Holds = []Hold{{Kind: Repair, At: 30 * time.Minute, For: 20 * time.Minute}}
	same, _ := PlanTrip(EURules, DriverHours{}, l)
	if end := plan[len(plan)-1].End; same[len(same)-1].End != end || end != 35*time.Hour {
		t.Errorf("a short repair: %v instead of %v", same[len(same)-1].End, end)
	}
	l.Holds[0].For = 31 * time.Minute
	later, _ := PlanTrip(EURules, DriverHours{}, l)
	if got := later[len(later)-1].End; got != 59*time.Hour {
		t.Errorf("one minute too late: %v", got)
	}
}

// Somebody can turn in the port on this side as long as the ferry has not left, and then only in the other one.
func TestTurnAtThePorts(t *testing.T) {
	l := overSea(time.Hour, time.Hour)
	l.Stops = []Stop{{At: time.Hour, Back: time.Hour}, {At: time.Hour + Landed, Back: time.Hour + Landed}}
	for stop, want := range map[int]Segment{1: {Kind: Drive, End: time.Hour, DriveTo: time.Hour}, 2: {Kind: AtSea, Start: 26 * time.Hour, End: 57 * time.Hour, DriveFrom: time.Hour, DriveTo: time.Hour + Landed}} {
		l.Turn = &Turn{Stop: stop, AtOnce: true}
		segments, _ := PlanTrip(EURules, DriverHours{}, l)
		if last := segments[len(segments)-1]; last != want {
			t.Errorf("turning at stop %d, it ends with %+v, want %+v", stop, last, want)
		}
	}
}

// Any offer over the sea has enough time for somebody who leaves in the last minute and then misses a ferry.
func TestDeadlineOverTheSea(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 2_000 {
		before, after := time.Duration(10+rng.IntN(700))*time.Minute, time.Duration(10+rng.IntN(600))*time.Minute
		l := overSea(before, after)
		l.Load, l.Unload = time.Hour, time.Hour
		o := NewOffer(rng, EURules, Cargoes[rng.IntN(len(Cargoes))], 1, int64((before+after).Minutes()*1_200), l)
		l.Sea.First = time.Duration(rng.IntN(24*60)) * time.Minute
		segments, _ := PlanTrip(EURules, DriverHours{}, l)
		took := segments[len(segments)-1].End
		if o.OpenFor+took+24*time.Hour > o.DueIn {
			t.Fatalf("%+v is late with one ferry missed: it takes %v", o, took)
		}
		if o.Reward < l.Sea.Pays {
			t.Fatalf("%+v does not pay for the ferry", o)
		}
	}
}

func TestFerriesMakeSense(t *testing.T) {
	ids := map[string]bool{}
	for _, f := range Ferries {
		if got, ok := FerryByID(f.ID); !ok || got.Name != f.Name || ids[f.ID] {
			t.Errorf("%s has no id of its own", f.Name)
		}
		ids[f.ID] = true
		for i, p := range f.Ports {
			if ids[p.ID] || p.Name == "" || p.Near == "" || p.City == "" {
				t.Errorf("%+v is strange", p)
			}
			ids[p.ID] = true
			if s := f.Sails[i]; s.LeavesAt < 0 || s.LeavesAt >= 24*time.Hour || s.Takes <= 0 {
				t.Errorf("%s leaves %s at %v", f.ID, p.ID, s.LeavesAt)
			}
			list, side := FerriesBetween(p.Land, f.Ports[1-i].Land)
			if n := slices.IndexFunc(list, func(x Ferry) bool { return x.ID == f.ID }); n < 0 || side[n] != i {
				t.Errorf("nobody finds %s from %s", f.ID, p.ID)
			}
		}
		if f.Ports[0].Land == f.Ports[1].Land || f.Fare(Truck.Length(true)) <= f.Fare(Van.Length(false)) || f.Fare(CarLength)%(5*Euro) != 0 {
			t.Errorf("%s: %d for a truck", f.ID, f.Fare(Truck.Length(true)))
		}
		for i, p := range [][2]float64{f.Way[0], f.Way[len(f.Way)-1]} {
			if d := routing.Distance(routing.LonLat{Lon: p[0], Lat: p[1]}, routing.LonLat{Lon: f.Ports[i].Lon, Lat: f.Ports[i].Lat}); d > 1_000 {
				t.Errorf("the ship comes only to %.0f m from %s", d, f.Ports[i].Name)
			}
		}
		t.Logf("%s: %d EUR for a truck, %d without its trailer, %d for a van and %d for a small car", f.Name, f.Fare(Truck.Length(true))/Euro, f.Fare(Truck.Length(false))/Euro, f.Fare(Van.Length(false))/Euro, f.Fare(CarLength)/Euro)
	}
}

// The driver sleeps on board, so a ferry cuts a trip into two. Until the port, it is like a trip that ends there, and after
// it like one that begins. That both are legal says replay, which knows nothing of the planner.
func TestTheSeaCutsATripInTwo(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	waited := 0
	for i := range 20_000 {
		start, before := randomTrip(rng)
		_, after := randomTrip(rng)
		n := len(before) - 1
		a, b := &before[n], &after[0]
		a.Unload, b.Load = 0, 0
		a.Holds = slices.DeleteFunc(a.Holds, func(x Hold) bool { return x.At > a.Drive })
		for k, s := range a.Stops {
			if s.At >= a.Drive || s.Back > a.Drive {
				a.Stops[k] = Stop{At: -1, Back: -1}
			}
		}
		if len(a.Stops) == 0 || len(b.Stops) == 0 { // one leg has stops that somebody has looked for, or none
			a.Stops, a.Pumps, a.Shut, b.Stops = nil, nil, nil, nil
		}
		for k := range after { // nothing that happens at some time of the day, or only once on a trip
			l := &after[k]
			l.Refuel, l.Pumps, l.Shut = 0, nil, nil
			for m := range l.Holds {
				l.Holds[m].From, l.Holds[m].Until = 0, 0
			}
		}
		if !a.Around.leadsSomewhere(*a) {
			a.Around = nil
		} else {
			b.Around = nil
		}
		sea := Crossing{At: a.Drive, First: time.Duration(rng.IntN(48)-24) * h, Every: 24 * h, Closes: 90 * time.Minute, Takes: time.Duration(11+rng.IntN(25)) * h}

		landed := a.Drive + Landed
		both := *a
		both.Drive, both.Unload, both.Sea = landed+b.Drive, b.Unload, &sea
		both.Stops, both.Holds = slices.Clone(a.Stops), slices.Clone(a.Holds)
		for _, s := range b.Stops {
			s.At, s.Back = s.At+landed, s.Back+landed
			both.Stops = append(both.Stops, s)
		}
		for _, x := range b.Holds {
			x.At += landed
			both.Holds = append(both.Holds, x)
		}
		if b.Around != nil {
			x := *b.Around
			x.At, x.Back = x.At+landed, x.Back+landed
			both.Around = &x
		}
		legs := slices.Concat(before[:n], []Leg{both}, after[1:])

		want, inPort := PlanTrip(EURules, start, before...)
		if err := replay(start, inPort, before, want); err != nil {
			t.Fatalf("case %d, until the port: %v", i, err)
		}
		rested := DriverHours{ExtensionsLeft: inPort.ExtensionsLeft}
		then, end := PlanTrip(EURules, rested, after...)
		if err := replay(rested, end, after, then); err != nil {
			t.Fatalf("case %d, after the sea: %v", i, err)
		}
		came := want[len(want)-1].End
		leaves := sea.Leaves(came)
		if leaves < came+sea.Closes || leaves >= came+sea.Closes+sea.Every || (leaves-sea.First)%sea.Every != 0 {
			t.Fatalf("case %d: it comes at %v, and the ferry leaves at %v", i, came, leaves)
		}
		if leaves > came {
			waited++
			want = append(want, Segment{Kind: Harbour, Leg: n, Start: came, End: leaves, DriveFrom: a.Drive, DriveTo: a.Drive})
		}
		want = append(want, Segment{Kind: AtSea, Leg: n, Start: leaves, End: leaves + sea.Takes, DriveFrom: a.Drive, DriveTo: landed})
		for _, s := range then {
			if s.Leg == 0 {
				if s.Way == Main {
					s.DriveFrom, s.DriveTo = s.DriveFrom+landed, s.DriveTo+landed
				}
				if s.Stop > 0 {
					s.Stop += len(a.Stops)
				}
				if s.Hold > 0 {
					s.Hold += len(a.Holds)
				}
			}
			s.Start, s.End, s.Leg = s.Start+leaves+sea.Takes, s.End+leaves+sea.Takes, s.Leg+n
			want = append(want, s)
		}
		got, gotEnd := PlanTrip(EURules, start, legs...)
		if !slices.Equal(got, want) || gotEnd != end {
			t.Fatalf("case %d: another plan over the sea\nhours %+v, in the end %+v, want %+v\nlegs %+v%s\nwant%s", i, start, gotEnd, end, legs, list(got), list(want))
		}
	}
	if waited < 10_000 {
		t.Errorf("only %d of them wait for a ferry", waited)
	}
}
