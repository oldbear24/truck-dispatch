package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
)

// The rules of each kind as they are on the first line of that kind, for all tests of ways and traffic.
var (
	trainWay = Train.On(PragueHamburg).Way
	planeWay = Plane.On(PragueVienna).Way
	boatWay  = Boat.On(DresdenMagdeburg).Way
	elbe     = *Boat.On(DresdenMagdeburg).Water
)

// The same for the second line of each kind.
var (
	rail2  = Train.On(NurembergVienna)
	air2   = Plane.On(BerlinMunich)
	river2 = Boat.On(LinzBratislava)
)

// A new line takes its places from the map. Here is what the rules need from them.
func TestRoutesAreComplete(t *testing.T) {
	for _, tc := range []struct {
		name  string
		r     Route
		line  string
		spots int
	}{{"Prague to Hamburg", PragueHamburg, "rail", 7}, {"Nuremberg to Vienna", NurembergVienna, "rail-2", 7}, {"the Elbe", DresdenMagdeburg, "river", 7}, {"the Danube", LinzBratislava, "river-2", 7}} {
		end := lines.WayOf(tc.line).Meters
		all := slices.Concat(tc.r.Spots, tc.r.Sides)
		slices.SortFunc(all, func(a, b WaySpot) int { return int(a.Meters - b.Meters) })
		last, longest := int64(0), int64(0)
		for _, s := range all {
			if s.Name == "" || s.Meters <= last || s.Meters >= end {
				t.Errorf("%s: %+v comes after metre %d of %d", tc.name, s, last, end)
			}
			last, longest = s.Meters, max(longest, s.Meters-last)
		}
		if len(tc.r.Spots) != tc.spots || longest > 110_000 {
			t.Errorf("%s: %d spots, and up to %d m without any", tc.name, len(tc.r.Spots), longest)
		}
		if tc.r.Stream == nil && !slices.ContainsFunc(all, func(s WaySpot) bool { return s.Name == tc.r.Snowy }) {
			t.Errorf("%s: nobody knows where %q is", tc.name, tc.r.Snowy)
		}
		if s := tc.r.Stream; s != nil && (s.ShallowMeters <= 0 || s.ShallowMeters >= float64(end) || s.Shallow == "" || s.LeastCm >= s.MostCm || tc.r.Boats.Day == 0) {
			t.Errorf("%s: %+v", tc.name, *s)
		}
	}
	for name, r := range map[string]Route{"air": PragueVienna, "air-2": BerlinMunich} {
		for airport, a := range r.Airports {
			for h := range 24 {
				if n := a.Usual.at(h) + a.Diverted.at(h); n > 26 {
					t.Errorf("%s: %s has %d movements at %d o'clock, and hardly any cell is free", name, airport, n, h)
				}
			}
			if !slices.ContainsFunc(lines.Places(), func(p lines.Place) bool { return p.Line == name && p.Kind == "runway" && p.Stop == airport }) {
				t.Errorf("%s has no runway on the map", airport)
			}
		}
		if len(r.Airports) != 3 {
			t.Errorf("%s has %d airports", name, len(r.Airports))
		}
	}
	// What is for one line only does not change the kind, and not the other line.
	if Boat.Water.FloodCm != 0 || len(Train.Way.Spots) != 0 || elbe.Shallow != "Coswig" || river2.Water.Shallow == elbe.Shallow || river2.Water.EmptyCm != elbe.EmptyCm {
		t.Error("a route has changed something else")
	}
	a, _ := Plane.On(PragueVienna).Emergency.Choice("brno")
	b, _ := air2.Emergency.Choice("elsewhere")
	if a != (LineChoice{ID: "brno", Price: 900 * Euro, Ends: AtAlternate}) || b.Price != a.Price || b.Ends != AtAlternate {
		t.Errorf("the choices are %+v and %+v", a, b)
	}
}

// Each boat on the Danube goes through all seven locks, and never three of them are in one. Nobody waits there for long.
func TestBoatsGoThroughLocks(t *testing.T) {
	const days = 200
	w, meters := lines.WayOf("river-2"), int64(0)
	meters = w.Meters
	way, stops := river2.Way, [2]string{"linz-stadthafen", "bratislava-palenisko"}
	for i := range way.Spots { // as the game does it, see withPlaces
		way.Spots = slices.Clone(way.Spots)
		way.Spots[i].Stands = [2]int64{way.Spots[i].Gate - 680, way.Spots[i].Gate + 680}
	}
	r := way.River(meters, stops, Boat.Closes, Boat.Unload, luckOf)
	all := map[Slot]*Who{}
	var boats int
	var waits, longest time.Duration
	for d := range days {
		for _, o := range r.On(d) {
			boats++
			takes1(t, all, &o.Who, o.Slots)
			in, late := 0, time.Duration(0)
			for i, p := range o.Passes {
				if i > 0 && p.At < o.Passes[i-1].Leaves {
					t.Fatalf("%s is at %d before it has left the place before: %+v", o.ID, p.Meters, o.Passes)
				}
				if slices.ContainsFunc(way.Spots, func(s WaySpot) bool { return s.Gate == p.Meters }) {
					if in++; p.Leaves.Sub(p.At) != lockTakes {
						t.Fatalf("%s is in a lock for %v", o.ID, p.Leaves.Sub(p.At))
					}
				} else {
					late += p.Leaves.Sub(p.At)
				}
			}
			if in != 7 {
				t.Fatalf("%s goes through %d locks", o.ID, in)
			}
			waits, longest = waits+late, max(longest, late)
		}
	}
	t.Logf("%.1f other boats a day, each waits %v on average and %v at most", float64(boats)/days, (waits / time.Duration(boats)).Round(time.Minute), longest.Round(time.Minute))
	for _, isBack := range []bool{false, true} {
		trips, full, sum, most, atOnce := 0, 0, time.Duration(0), time.Duration(0), time.Duration(0)
		for on := riverKept; on < days; on++ {
			for h := range 24 {
				run := Run{Starts: Moment(on)*day + Moment(h)*Moment(time.Hour), Moves: takes(meters, 12), IsBack: isBack, Meters: meters, From: stops[0], To: stops[1], Loads: Boat.Closes, Unload: Boat.Unload}
				if isBack {
					run.From, run.To, run.Moves = run.To, run.From, takes(meters, 8)
				}
				f := way.PlanRiver(run, RiverStops{}, func(s Slot) *Who { return all[s] })
				if on > days-2*riverDays {
					continue // the others of later days are not known here
				}
				if trips++; !f.IsOk {
					full++
					continue
				}
				in, wait := 0, time.Duration(0)
				for _, s := range f.Stays {
					if s.Kind == StayChamber {
						in++
					} else {
						wait, atOnce = wait+s.Takes, max(atOnce, s.Takes)
					}
				}
				for _, s := range f.Slots {
					if all[s] != nil {
						t.Fatalf("we have the cell %+v of %+v", s, *all[s])
					}
				}
				if in != 7 {
					t.Fatalf("we go through %d locks: %+v", in, f.Stays)
				}
				sum, most = sum+wait, max(most, wait)
			}
		}
		t.Logf("back %v: %d trips, %d without a place, each waits %v on average, %v at most, and %v at one place. The locks take %v of %v", isBack, trips, full, (sum / time.Duration(trips-full)).Round(time.Minute), most.Round(time.Minute), atOnce.Round(time.Minute), 7*lockTakes, takes(meters, []float64{12, 8}[asInt(isBack)]).Round(time.Minute))
		if full*20 > trips || atOnce > 2*time.Hour {
			t.Errorf("%d of %d trips have no place, and one waits %v at one place", full, trips, atOnce)
		}
	}
}

func asInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// Whoever buys a plane can use it: the wind alone hardly ever keeps one on the ground, in any size and on both lines. The
// flight to Munich needs much fuel, because Leipzig is far from there.
func TestPlanesFlyAgainstTheWind(t *testing.T) {
	prague, vienna, berlin, munich := Climate{Swing: 1.1, Wind: 0.7}, Climate{Warmth: 1.5, Swing: 1.15, Wind: 1.2}, Climate{Warmth: 0.5, Swing: 1, Wind: 1}, Climate{Warmth: -0.5, Swing: 1.05, Wind: 1}
	for _, w := range []struct {
		name              string
		line              LineKind
		from              Climate
		course            float64
		meters, elsewhere float64
	}{
		{"Prague to Vienna", Plane.On(PragueVienna), prague, 139, 291_047, 124_000}, {"Vienna to Prague", Plane.On(PragueVienna), vienna, 319, 291_047, 203_000},
		{"Berlin to Munich", air2, berlin, 197, 486_962, 333_000}, {"Munich to Berlin", air2, munich, 16, 486_962, 139_000},
	} {
		for _, m := range append(slices.Clone(Plane.Models), Plane.Old()) {
			k, stays, sum := w.line.With(m.ID), 0, 0.0
			rng, sky := rand.New(rand.NewPCG(5, 6)), w.from.Typical(DateOf(0))
			const days = 2_000
			for day := range days {
				sky = w.from.Next(rng, DateOf(day), sky, false)
				wind, room := k.Way.TailWind(rand.New(rand.NewPCG(uint64(day), 9)), sky.Sky, w.course), 0.0
				for _, mode := range k.Way.Modes {
					a := *k.Air
					a.Kmh, a.UpAndDown = a.Kmh+wind*mode.Wind, a.UpAndDown+mode.Climbs
					if fly, reserve := a.Fuel(w.meters, w.elsewhere, mode.Energy); fly+reserve <= a.TankKg {
						room = max(room, a.MostTonnes-a.EmptyTonnes-float64(fly+reserve)/1000)
					}
				}
				if sum += room; room <= 0.3 {
					stays++
				}
			}
			if stays*200 > days {
				t.Errorf("%s: %s stays on %d of %d days because of the wind", w.name, m.ID, stays, days)
			}
			t.Logf("%s: %-7s stays on %d of %d days, and has room for %.2f t", w.name, m.ID, stays, days, sum/days)
		}
	}
}
