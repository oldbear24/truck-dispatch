package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

func TestClosedRunways(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	n := map[string]int{}
	const days = 20_000
	for on := 1; on <= days; on++ {
		for _, hasTwo := range []bool{true, false} {
			c, ok := MaintenanceOn(rng, on, hasTwo)
			if !ok {
				continue
			}
			if n["maintenance "+map[bool]string{true: "of two", false: "of one"}[hasTwo]]++; !hasTwo && !c.IsUsual {
				t.Fatal("the second runway of an airport with one is closed")
			}
			midnight, lasts := Moment(on)*day, c.To.Sub(c.From)
			if c.Known != midnight.Add(-6*time.Hour) || c.From < midnight.Add(6*time.Hour) || c.To > midnight.Add(20*time.Hour) || lasts < 6*time.Hour || lasts > 10*time.Hour || !hasTwo && lasts < 8*time.Hour {
				t.Fatalf("maintenance on day %d: %+v", on, c)
			}
		}
		isSnowing := on%2 == 0
		list := SuddenOn(rng, on, isSnowing)
		for i, c := range list {
			if c.From.Sub(c.Known) != 30*time.Minute || c.Known < Moment(on)*day || c.To > Moment(on+1)*day || c.To <= c.From || c.Kind == SnowClear && !isSnowing {
				t.Fatalf("day %d: %+v", on, c)
			}
			if i > 0 && (c.From < list[i-1].To || c.IsUsual == list[i-1].IsUsual) {
				t.Fatalf("both runways are closed at once: %+v", list)
			}
		}
		if len(list) > 0 {
			n[list[0].Kind]++
		}
	}
	for kind, want := range map[string][2]int{"maintenance of two": {10, 14}, "maintenance of one": {6, 10}, BrokenPlane: {3, 6}, SnowClear: {23, 27}} {
		if share := 100 * n[kind] / days; share < want[0] || share > want[1] {
			t.Errorf("%s on %d%% of the days, want %v", kind, share, want)
		}
	}
}

// Planes that come over from a closed runway change nothing for all others, and there is still room for ours.
func TestDivertedPlanes(t *testing.T) {
	for _, airport := range []string{"prague-airport", "vienna-airport", "brno-airport"} {
		for hour := range int64(24 * 60) {
			list := planeWay.PlanesIn(luckOf(int(hour), len(airport)), airport, hour)
			n := slices.IndexFunc(list, func(o Other) bool { return o.IsDiverted })
			if n < 0 {
				n = len(list)
			}
			if n != planeWay.Airports[airport].Usual.at(int(hour%24)) || len(list)-n != planeWay.Airports[airport].Diverted.at(int(hour%24)) || len(list) > 26 {
				t.Fatalf("%s at %d: %d planes and %d more", airport, hour%24, n, len(list)-n)
			}
			seen := map[Slot]bool{}
			for i, o := range list {
				if seen[o.Slots[0]] || (i >= n) != o.IsDiverted {
					t.Fatalf("%+v has the slot of somebody else", o)
				}
				seen[o.Slots[0]] = true
			}
		}
	}
}

// With one runway closed at both airports all day, a flight still never gets more than a quarter longer, and hardly any
// finds no place.
func TestFlightsWhileARunwayIsClosed(t *testing.T) {
	for _, isClosed := range []bool{false, true} {
		trips, full, busiest := 0, 0, map[int][2]int{}
		var waits, longest time.Duration
		for on := 1; on <= 120; on++ {
			taken := map[Slot]*Who{}
			for hour := int64(on) * 24; hour < int64(on+1)*24+3; hour++ {
				for _, a := range airStops {
					for _, o := range planeWay.PlanesIn(luckOf(int(hour), len(a)), a, hour) {
						if isClosed || !o.IsDiverted {
							taken[o.Slots[0]] = &o.Who
						}
					}
				}
			}
			for h := range 24 {
				r := Run{Starts: Moment(on)*day + Moment(h)*Moment(time.Hour) + Moment(11*time.Minute), Moves: Plane.Air.Flight(airMeters), IsBack: on%2 == 0, Meters: airMeters, From: airStops[0], To: airStops[1], Loads: Plane.Closes, Unload: Plane.Unload}
				if r.IsBack {
					r.From, r.To = r.To, r.From
				}
				f := planeWay.PlanAir(r, nil, func(s Slot) *Who { return taken[s] })
				x := busiest[h]
				if trips++; !f.IsOk {
					full++
					x[1]++
				} else {
					waits, longest = waits+f.waited, max(longest, f.waited)
				}
				x[0]++
				busiest[h] = x
			}
		}
		t.Logf("closed %v: %d flights, %d without a place, %v on average, %v at most", isClosed, trips, full, (waits / time.Duration(trips-full)).Round(time.Second), longest.Round(time.Minute))
		if full*12 > trips || longest > 21*time.Minute {
			t.Errorf("closed %v: %d of %d flights have no place, and one waits for %v. By hour: %v", isClosed, full, trips, longest, busiest)
		}
	}
}
