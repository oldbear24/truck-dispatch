package sim

import (
	"math"
	"math/rand/v2"
	"reflect"
	"slices"
	"testing"
	"time"
)

var (
	railStops  = [2]string{"prague-uhrineves", "hamburg-billwerder"}
	airStops   = [2]string{"prague-airport", "vienna-airport"}
	riverStops = [2]string{"dresden-alberthafen", "magdeburg-hansehafen"}
)

const railMeters, airMeters, riverMeters = 694_523, 291_047, 275_561

func luckOf(a, b int) *rand.Rand { return rand.New(rand.NewPCG(uint64(a)+77, uint64(b))) }

func ourRiver() *River {
	return boatWay.River(riverMeters, riverStops, Boat.Closes, Boat.Unload, luckOf)
}

// takes1 puts cells together and fails if two have the same one.
func takes1(t *testing.T, all map[Slot]*Who, who *Who, list []Slot) {
	t.Helper()
	for _, s := range list {
		if x := all[s]; x != nil {
			t.Fatalf("%+v and %+v both have %+v", *x, *who, s)
		}
		all[s] = who
	}
}

func TestMomentsAndCells(t *testing.T) {
	c := Clock{Epoch: time.Date(2027, 1, 4, 12, 34, 56, 789_000_000, time.UTC), Speed: 4}
	for h := range 200 {
		m := Moment(h)*Moment(17*time.Minute) + 12*Moment(time.Hour) + Moment(40*time.Minute)
		if back := c.Moment(c.At(m)); back < m || back > m.Add(4*time.Millisecond) {
			t.Fatalf("%v comes back as %v", time.Duration(m), time.Duration(back))
		}
		if d := c.Day(c.At(m)); d != m.Day() || c.Game(c.At(m)).UTC().Hour() != m.Hour() {
			t.Fatalf("%v is on day %d", time.Duration(m), d)
		}
	}
	at := 6 * Moment(time.Hour)
	if at.up(5*time.Minute) != at || at.Add(3*time.Millisecond).up(5*time.Minute) != at || at.Add(time.Minute).up(5*time.Minute) != at.Add(5*time.Minute) {
		t.Error("a cell begins at another time")
	}
	if n := len(Track.Slots("x", 1, at, time.Hour)); n != 4 {
		t.Errorf("an hour has %d cells", n)
	}
	if n := len(Track.Slots("x", 1, at.Add(time.Minute), time.Hour)); n != 5 {
		t.Errorf("an hour in between touches %d cells", n)
	}
}

// No two of the others are ever in the same cell, and everybody always gets the same answer.
func TestOthersNeverShareACell(t *testing.T) {
	const days = 400
	all := map[Slot]*Who{}
	kinds := map[string]int{}
	for on := range days {
		for _, o := range trainWay.TrainsOn(luckOf(on, 0), on, railMeters, railStops, Train.Closes, Train.Unload) {
			takes1(t, all, &o.Who, o.Slots)
			kinds[o.Kind]++
		}
	}
	for _, a := range []string{"prague-airport", "vienna-airport", "brno-airport"} {
		for hour := range int64(days * 24) {
			for _, o := range planeWay.PlanesIn(luckOf(int(hour), len(a)), a, hour) {
				takes1(t, all, &o.Who, o.Slots)
				kinds[a]++
			}
		}
	}
	r, late := ourRiver(), ourRiver()
	waits, longest := time.Duration(0), time.Duration(0)
	for on := range days {
		for _, o := range r.On(on) {
			takes1(t, all, &o.Who, o.Slots)
			kinds[o.Kind]++
			for _, p := range o.Passes {
				d := p.Leaves.Sub(p.At)
				if d > 0 && (!o.IsBack || p.By == nil) {
					t.Fatalf("%+v waits with the stream, or for nobody", o)
				}
				waits, longest = waits+d, max(longest, d)
			}
			if o.Ends().Sub(o.Starts()) > riverDays*24*time.Hour {
				t.Fatalf("a boat needs %v", o.Ends().Sub(o.Starts()))
			}
		}
	}
	if a, b := r.On(days-1), late.On(days-1); !reflect.DeepEqual(a, b) {
		t.Error("somebody who asks later gets other boats")
	}
	t.Logf("in %d days: %v, a boat against the stream waits for %v on average, and for %v at most at one place", days, kinds, waits/time.Duration(kinds["barge"]/2), longest)
}

// othersFor are the trains around a day.
func othersFor(on int) (trains []Other, taken Taken) {
	all := map[Slot]*Who{}
	for d := on - 1; d <= on+1; d++ {
		trains = append(trains, trainWay.TrainsOn(luckOf(d, 0), d, railMeters, railStops, Train.Closes, Train.Unload)...)
	}
	for i := range trains {
		for _, s := range trains[i].Slots {
			all[s] = &trains[i].Who
		}
	}
	return trains, func(s Slot) *Who { return all[s] }
}

// plans is an own trip at some hour of some day, with the others and without them.
type plans struct {
	kind  string
	hour  int
	found Found
	run   Run
}

func ourTrips(days int, each func(p plans, taken Taken, others []Other)) {
	for on := 1; on <= days; on++ {
		trains, rails := othersFor(on)
		for h := 0; h < 24; h += 6 {
			for _, isBack := range []bool{false, true} {
				for _, m := range trainWay.Modes {
					run := Run{Starts: Moment(on)*day + Moment(h)*Moment(time.Hour), Moves: takes(railMeters, 70), IsBack: isBack, Meters: railMeters, From: railStops[0], To: railStops[1], Loads: Train.Closes, Unload: Train.Unload}
					if isBack {
						run.From, run.To = run.To, run.From
					}
					each(plans{"train " + m.ID, h, trainWay.PlanRail(run, trains, m, nil, rails), run}, rails, trains)
				}
			}
		}
		planes := map[Slot]*Who{}
		var fleet []Other
		for hour := int64(on) * 24; hour < int64(on+1)*24+3; hour++ {
			for _, a := range airStops {
				for _, o := range planeWay.PlanesIn(luckOf(int(hour), len(a)), a, hour) {
					if o.IsDiverted {
						continue // both runways are open
					}
					fleet = append(fleet, o)
					planes[o.Slots[0]] = &o.Who
				}
			}
		}
		sky := func(s Slot) *Who { return planes[s] }
		for h := range 24 {
			run := Run{Starts: Moment(on)*day + Moment(h)*Moment(time.Hour) + Moment(11*time.Minute), Moves: Plane.Air.Flight(airMeters), IsBack: on%2 == 0, Meters: airMeters, From: airStops[0], To: airStops[1], Loads: Plane.Closes, Unload: Plane.Unload}
			if run.IsBack {
				run.From, run.To = run.To, run.From
			}
			each(plans{"plane", h, planeWay.PlanAir(run, nil, sky), run}, sky, fleet)
		}
	}
	r := ourRiver()
	for on := 1; on <= days; on++ {
		var boats []Other
		for d := max(on-riverDays, 0); d <= on+riverDays; d++ {
			boats = append(boats, r.On(d)...)
		}
		river := func(s Slot) *Who { return r.Taken(s, on+riverDays) }
		for h := 0; h < 24; h += 3 {
			for _, isBack := range []bool{false, true} {
				run := Run{Starts: Moment(on)*day + Moment(h)*Moment(time.Hour), Moves: takes(riverMeters, 12), IsBack: isBack, Meters: riverMeters, From: riverStops[0], To: riverStops[1], Loads: Boat.Closes, Unload: Boat.Unload}
				name := "boat with the stream"
				if isBack {
					run.From, run.To, run.Moves, name = run.To, run.From, takes(riverMeters, 8), "boat against the stream"
				}
				each(plans{name, h, boatWay.PlanRiver(run, RiverStops{}, river), run}, river, boats)
			}
		}
	}
}

// Every own trip finds a place. It has no cell of somebody else, and for everybody whom it waits for, somebody
// is really there at that time.
func TestOwnTripsAmongOthers(t *testing.T) {
	type sum struct {
		trips, full           int
		waits, longest, moves time.Duration
		atOnce                time.Duration // at one place
		kinds                 map[string]time.Duration
	}
	sums := map[string]*sum{}
	byHour := map[string][24]time.Duration{}
	trips := map[string][24]int{}
	ourTrips(200, func(p plans, taken Taken, others []Other) {
		s := sums[p.kind]
		if s == nil {
			s = &sum{kinds: map[string]time.Duration{}}
			sums[p.kind] = s
		}
		if s.trips++; !p.found.IsOk {
			s.full++
			return
		}
		mine := map[Slot]bool{}
		for _, x := range p.found.Slots {
			if who := taken(x); who != nil || mine[x] {
				t.Fatalf("%s on %v has the cell %+v of %+v", p.kind, time.Duration(p.run.Starts), x, who)
			}
			mine[x] = true
		}
		all, at := time.Duration(0), p.run.Starts
		for _, x := range p.found.Stays {
			all += x.Takes
			s.kinds[x.Kind] += x.Takes
			s.atOnce = max(s.atOnce, x.Takes)
			if x.At < at-rounded || x.Takes <= 0 {
				t.Fatalf("the stops are not in their order: %+v", p.found.Stays)
			}
			at = x.At
			if x.By == nil {
				if x.Takes > Runway.Cell {
					t.Fatalf("%s waits for nobody: %+v", p.kind, x)
				}
				continue
			}
			i := slices.IndexFunc(others, func(o Other) bool { return o.ID == x.By.ID })
			if i < 0 {
				t.Fatalf("%s waits for somebody who does not exist: %+v, %+v", p.kind, x, *x.By)
			}
			if o, end := others[i], x.At.Add(x.Takes); x.Kind == StayPassing {
				if passes := o.when(x.Spot.Meters); o.IsBack != p.run.IsBack || passes < x.At-rounded-Moment(headway) || passes > end {
					t.Fatalf("%s lets a train pass from %v to %v, and that comes at %v", p.kind, time.Duration(x.At), time.Duration(end), time.Duration(passes))
				}
			} else if x.Kind == StayOncoming && !slices.ContainsFunc(o.Slots, func(c Slot) bool {
				return c.Place == Narrow.place(x.Spot.Name, 1) && Narrow.until(c.Cell) > x.At && Moment(c.Cell)*Moment(Narrow.Cell) < end.Add(NarrowTakes)
			}) {
				t.Fatalf("%s waits for a boat that is not there: %+v", p.kind, x)
			}
		}
		if all != p.found.waited || all > p.run.most() {
			t.Fatalf("%s waits for %v, at most %v are fine", p.kind, all, p.run.most())
		}
		s.waits, s.longest, s.moves = s.waits+all, max(s.longest, all), s.moves+p.run.Moves+p.run.Unload
		h, n := byHour[p.kind], trips[p.kind]
		h[p.hour], n[p.hour] = h[p.hour]+all, n[p.hour]+1
		byHour[p.kind], trips[p.kind] = h, n
	})
	for kind, s := range sums {
		if s.atOnce > time.Hour || s.full*20 > s.trips {
			t.Errorf("%s: it waits for up to %v at one place, and %d of %d trips have no place", kind, s.atOnce, s.full, s.trips)
		}
		n := time.Duration(s.trips - s.full)
		t.Logf("%-24s %5d trips, %4d without a place, longer by %4.1f%% (%v) on average and %v at most, %v of that at one place. By kind: %v", kind, s.trips, s.full, 100*float64(s.waits)/float64(s.moves), (s.waits / n).Round(time.Minute), s.longest.Round(time.Minute), s.atOnce.Round(time.Minute), func() map[string]time.Duration {
			m := map[string]time.Duration{}
			for k, d := range s.kinds {
				m[k] = (d / n).Round(time.Second)
			}
			return m
		}())
		var hours []float64
		for h := range 24 {
			if n := trips[kind][h]; n > 0 {
				hours = append(hours, math.Round(byHour[kind][h].Minutes()/float64(n)))
			}
		}
		t.Logf("%-24s minutes by hour: %v", kind, hours)
	}
}

// A trip that goes on after an emergency always finds its way, however long that takes.
func TestTripsThatGoOnInTheMiddle(t *testing.T) {
	r := ourRiver()
	for on := 3; on < 60; on++ {
		var trains []Other
		for d := on - 1; d <= on+1; d++ {
			trains = append(trains, trainWay.TrainsOn(luckOf(d, 0), d, railMeters, railStops, Train.Closes, Train.Unload)...)
		}
		for i := range 10 {
			behind, isBack := float64(i)/10+0.03, on%2 == 0
			start := Moment(on)*day + Moment(i)*Moment(97*time.Minute)
			of := func(meters int64, stops [2]string, kmh float64, k LineKind) Run {
				x := Run{Starts: start, Moves: takes(int64(float64(meters)*(1-behind)), kmh), IsBack: isBack, Meters: meters, From: stops[0], To: stops[1], Loads: k.Closes, Unload: k.Unload, Behind: behind, IsUnderway: true}
				if isBack {
					x.From, x.To = x.To, x.From
				}
				return x
			}
			rail, water, air := of(railMeters, railStops, 70, Train), of(riverMeters, riverStops, 10, Boat), of(airMeters, airStops, 300, Plane)
			taken := func(s Slot) *Who {
				for i := range trains {
					if slices.Contains(trains[i].Slots, s) {
						return &trains[i].Who
					}
				}
				return nil
			}
			hour := map[int64][]Other{}
			sky := func(s Slot) *Who {
				space, stop, _ := s.Space()
				if space != Runway {
					return nil
				}
				h := int64(s.Starts() / Moment(time.Hour))
				if hour[h] == nil {
					hour[h] = planeWay.PlanesIn(luckOf(int(h), 1), stop, h)
				}
				for i := range hour[h] {
					if hour[h][i].Slots[0] == s {
						return &hour[h][i].Who
					}
				}
				return nil
			}
			for name, f := range map[string]Found{"train": trainWay.PlanRail(rail, trains, trainWay.Modes[1], nil, taken), "boat": boatWay.PlanRiver(water, RiverStops{Bridge: true}, func(s Slot) *Who { return r.Taken(s, on+3) }), "plane": planeWay.PlanAir(air, nil, sky)} {
				if !f.IsOk || len(f.Slots) == 0 {
					t.Fatalf("%s from %.2f finds no place: %+v", name, behind, f)
				}
				for _, x := range f.Stays {
					if x.At < start-rounded || x.Kind == StayTrack || x.Kind == StayQueue {
						t.Fatalf("%s from %.2f stops for %+v", name, behind, x)
					}
				}
			}
		}
	}
}

// Somebody who comes a moment before a place gets free does not wait, but the place that he gets is never the
// one that somebody else still has.
func TestNobodyGetsACellThatIsTaken(t *testing.T) {
	r := ourRiver()
	rng := rand.New(rand.NewPCG(8, 9))
	for range 20_000 {
		on := 3 + rng.IntN(40)
		river := func(s Slot) *Who { return r.Taken(s, on+riverDays) }
		start := Moment(on)*day + Moment(rng.Int64N(int64(day)/int64(time.Millisecond)))*Moment(time.Millisecond)
		run := Run{Starts: start, Moves: takes(riverMeters, 8+5*rng.Float64()), IsBack: rng.IntN(2) == 0, Meters: riverMeters, From: riverStops[0], To: riverStops[1], Loads: Boat.Closes, Unload: Boat.Unload}
		if run.IsBack {
			run.From, run.To = run.To, run.From
		}
		if rng.IntN(3) == 0 {
			run.IsUnderway, run.Behind = true, rng.Float64()
		}
		f := boatWay.PlanRiver(run, RiverStops{Bridge: rng.IntN(5) == 0, Lock: rng.IntN(2) == 0}, river)
		for _, s := range f.Slots {
			if who := river(s); who != nil {
				t.Fatalf("a boat from %v gets %+v of %+v", time.Duration(start), s, *who)
			}
		}
	}
}

// Whatever happens on a trip, others never keep it waiting again for longer than a quote says.
func TestNobodyWaitsAgainForLongerThanAQuoteSays(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	river := ourRiver()
	most := map[string]time.Duration{}
	check := func(name string, k LineKind, r Run, m WayMode, f Found) {
		limit := k.WaitsAgain(time.Duration(float64(r.Moves)/(1-r.Behind)), r.Unload, m)
		if most[name] = max(most[name], f.waited); !f.IsOk || f.waited > limit {
			t.Fatalf("%s waits for %v after %.2f of its way, and a quote says at most %v (found %v)", name, f.waited, r.Behind, limit, f.IsOk)
		}
	}
	for n := range 6000 {
		on, behind := 2+rng.IntN(150), rng.Float64()*0.999
		if n%3 == 0 {
			behind = 0
		}
		start := Moment(on)*day + Moment(rng.Int64N(int64(day)/int64(time.Millisecond)))*Moment(time.Millisecond)
		under := func(k LineKind, moves time.Duration, meters int64, stops [2]string) Run {
			r := Run{Starts: start, Moves: time.Duration(float64(moves) * (1 - behind)), IsBack: rng.IntN(2) == 0, Meters: meters, From: stops[0], To: stops[1], Loads: k.Closes, Unload: k.Unload, IsUnderway: true, Behind: behind}
			if r.IsBack {
				r.From, r.To = r.To, r.From
			}
			return r
		}
		trains, taken := othersFor(on)
		for _, m := range trainWay.Modes {
			r := under(Train, takes(railMeters, 70), railMeters, railStops)
			check("train "+m.ID, Train, r, m, trainWay.PlanRail(r, trains, m, nil, taken))
		}
		r := under(Boat, takes(riverMeters, 8+5*rng.Float64()), riverMeters, riverStops)
		check("boat", Boat, r, WayMode{}, boatWay.PlanRiver(r, RiverStops{Lock: n%2 == 0}, func(s Slot) *Who { return river.Taken(s, on+riverDays) }))
		r = under(Plane, Plane.Air.Flight(airMeters), airMeters, airStops)
		check("plane", Plane, r, WayMode{}, planeWay.PlanAir(r, nil, func(s Slot) *Who {
			hour := int64(Moment(s.Cell) * Moment(Runway.Cell) / Moment(time.Hour))
			for _, a := range airStops {
				for _, o := range planeWay.PlanesIn(luckOf(int(hour), len(a)), a, hour) {
					if slices.Contains(o.Slots, s) && !o.IsDiverted {
						return &o.Who
					}
				}
			}
			return nil
		}))
	}
	t.Logf("at most: %v", most)
}

// A plane that lands first takes the next slot that no player has, whatever the others need.
func TestLandsFirst(t *testing.T) {
	rng := rand.New(rand.NewPCG(7, 8))
	waited, behind := 0, 0
	for n := range 5000 {
		hour := int64(24 + rng.IntN(500))
		taken := map[Slot]*Who{}
		for h := hour; h < hour+6; h++ {
			for _, o := range planeWay.PlanesIn(luckOf(int(h), 1), airStops[1], h) {
				taken[o.Slots[0]] = &o.Who
			}
			for range rng.IntN(12) {
				taken[Slot{"runway " + airStops[1], h*30 + rng.Int64N(30)}] = &Who{ID: "trip-1", IsPlayer: true}
			}
		}
		r := Run{Starts: Moment(hour)*Moment(time.Hour) + Moment(rng.Int64N(int64(time.Hour))), Moves: 20 * time.Minute, Meters: airMeters, From: airStops[0], To: airStops[1], Unload: Plane.Unload, IsUnderway: true, IsFirst: n%5 != 0}
		f := planeWay.PlanAir(r, nil, func(s Slot) *Who { return taken[s] })
		there := r.Starts.Add(r.Moves)
		for c := int64(there.up(Runway.Cell) / Moment(Runway.Cell)); c < f.Slots[0].Cell; c++ {
			who := taken[Slot{f.Slots[0].Place, c}]
			if who == nil || r.IsFirst && !who.IsPlayer {
				t.Fatalf("it lands in %+v, and %d was free for it: %+v", f.Slots[0], c, who)
			}
			if r.IsFirst {
				behind++
			}
		}
		if who := taken[f.Slots[0]]; who != nil && (who.IsPlayer || !r.IsFirst) {
			t.Fatalf("it takes the slot of %+v (first: %v)", *who, r.IsFirst)
		}
		if r.IsFirst && f.waited > Runway.Cell {
			waited++
		}
	}
	if waited == 0 || behind == 0 {
		t.Error("no plane of a player was before it")
	}
}

// The river has become shorter at its end. All others still go through the seven narrow places when they did before, so
// whoever is on his way waits for somebody who is really there.
func TestAShorterRiverChangesNobodyElse(t *testing.T) {
	old := boatWay
	old.Shorter = 0
	before := old.River(riverMeters+boatWay.Shorter, riverStops, Boat.Closes, Boat.Unload, luckOf)
	now, seen := ourRiver(), 0
	for day := range 400 {
		a, b := before.On(day), now.On(day)
		if len(a) != len(b) {
			t.Fatalf("day %d: %d boats, and there were %d", day, len(b), len(a))
		}
		for i := range a {
			if a[i].ID != b[i].ID || len(a[i].Passes) != len(b[i].Passes) {
				t.Fatalf("%+v was %+v", b[i], a[i])
			}
			for n := 1; n < len(a[i].Passes)-1; n++ {
				if x, y := a[i].Passes[n], b[i].Passes[n]; x.Meters != y.Meters || x.At != y.At || x.Leaves != y.Leaves {
					t.Fatalf("%s is at %+v, and was at %+v", b[i].ID, y, x)
				}
				seen++
			}
			for _, s := range a[i].Slots {
				if space, _, _ := s.Space(); space == Narrow && !slices.Contains(b[i].Slots, s) {
					t.Fatalf("%s has lost %+v", b[i].ID, s)
				}
			}
			if last := b[i].Passes[len(b[i].Passes)-1]; max(b[i].Passes[0].Meters, last.Meters) != riverMeters {
				t.Fatalf("%s goes from %+v to %+v", b[i].ID, b[i].Passes[0], last)
			}
		}
	}
	if seen < 10_000 {
		t.Errorf("only %d passes", seen)
	}
}
