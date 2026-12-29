package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

// What a driver does when a stop is closed, and from which moment on.
func TestClosedStops(t *testing.T) {
	const m = time.Minute
	road := func(at ...int) (list []Stop) {
		for _, n := range at {
			list = append(list, Stop{At: time.Duration(n) * m, Back: time.Duration(n) * m})
		}
		return list
	}
	shut := func(stop int, from, until, heard time.Duration) []Shut {
		return []Shut{{Stop: stop, From: from * m, Until: until * m, Heard: heard * m}}
	}
	fuel := func(stop int, from, until, heard time.Duration) []Shut {
		list := shut(stop, from, until, heard)
		list[0].OnlyFuel = true
		return list
	}
	pump := func(stop int, from, until time.Duration) Pump {
		return Pump{Stop: stop, For: 15 * m, From: from * m, Until: until * m}
	}
	const drive = 6 * h
	at := road(100, 200, 260)
	for _, tc := range []struct {
		name string
		leg  Leg
		want string
	}{
		{"nothing is closed", Leg{Drive: drive, Stops: at}, "260 break@3 100"},
		{"known from the beginning", Leg{Drive: drive, Stops: at, Shut: shut(3, -60, 600, 0)}, "200 break@2 160"},
		{"open again when the vehicle gets there", Leg{Drive: drive, Stops: at, Shut: shut(3, -60, 260, 0)}, "260 break@3 100"},
		{"closed one minute longer", Leg{Drive: drive, Stops: at, Shut: shut(3, -60, 261, 0)}, "200 break@2 160"},
		{"it closes only after the vehicle was there", Leg{Drive: drive, Stops: at, Shut: shut(3, 261, 600, 0)}, "260 break@3 100"},
		{"heard on the way", Leg{Drive: drive, Stops: at, Shut: shut(3, 150, 600, 150)}, "200 break@2 160"},
		{"heard right at the other stop", Leg{Drive: drive, Stops: at, Shut: shut(3, 200, 600, 200)}, "200 break@2 160"},
		{"heard too late for the other stop", Leg{Drive: drive, Stops: at, Shut: shut(3, 201, 600, 201)}, "270 break 90"},
		{"heard when the vehicle comes to it", Leg{Drive: drive, Stops: at, Shut: shut(3, 260, 600, 260)}, "270 break 90"},
		{"heard during the break, which goes on", Leg{Drive: drive, Stops: at, Shut: shut(3, 270, 600, 270)}, "260 break@3 100"},
		{"heard after the break", Leg{Drive: drive, Stops: at, Shut: shut(3, 310, 600, 310)}, "260 break@3 100"},
		{"nobody has told the driver yet, and it is over before", Leg{Drive: drive, Stops: at, Shut: shut(3, 100, 250, 260)}, "260 break@3 100"},
		{"without fuel, one can still sleep there", Leg{Drive: drive, Stops: at, Shut: fuel(3, -60, 600, 0)}, "260 break@3 100"},

		{"no fuel at the pump", Leg{Drive: 4 * h, Stops: at, Pumps: []Pump{pump(1, 0, 0)}, Shut: fuel(1, -60, 600, 0)}, "240"},
		{"the pumps stop when the vehicle comes", Leg{Drive: 4 * h, Stops: at, Pumps: []Pump{pump(1, 0, 0)}, Shut: fuel(1, 100, 600, 100)}, "240"},
		{"the pumps stop while it fills up", Leg{Drive: 4 * h, Stops: at, Pumps: []Pump{pump(1, 0, 0)}, Shut: fuel(1, 101, 600, 101)}, "100 refuel15@1 140"},
		{"another place from some moment on", Leg{Drive: 4 * h, Stops: at, Pumps: []Pump{pump(1, 0, 50), pump(2, 50, 0)}, Shut: fuel(1, 50, 600, 50)}, "200 refuel15@2 40"},
		{"another place, but the vehicle has filled up already", Leg{Drive: 4 * h, Stops: at, Pumps: []Pump{pump(1, 0, 105), pump(2, 105, 0)}, Shut: fuel(1, 105, 600, 105)}, "100 refuel15@1 140"},
		{"a break where there is no fuel any more", Leg{Drive: drive, Stops: at, Pumps: []Pump{pump(3, 0, 0)}, Shut: fuel(3, 270, 600, 270)}, "260 break@3 100"},
		{"with trouble before it, it is open again", Leg{Drive: 4 * h, Stops: at, Holds: []Hold{{Wait, 50 * m, 30 * m, 0, 0}}, Pumps: []Pump{pump(1, 0, 0)}, Shut: fuel(1, -60, 130, 0)}, "50 wait30 50 refuel15@1 140"},
		{"after a breakdown, it is closed", Leg{Drive: drive, Stops: at, Holds: []Hold{{Repair, 50 * m, 30 * m, 0, 0}}, Shut: shut(3, 270, 600, 0)}, "50 repair30 150 break@2 160"},
	} {
		segs, after := PlanTrip(EURules, DriverHours{}, tc.leg)
		if got := sketch(segs); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
		if err := replay(DriverHours{}, after, []Leg{tc.leg}, segs); err != nil {
			t.Errorf("%s: %v", tc.name, err)
		}
	}

	// The driver has left the road for a stop when he hears that it is closed.
	away := Leg{Drive: drive, Stops: []Stop{{At: 200 * m, Back: 200 * m}, {At: 255 * m, Back: 260 * m, In: 10 * m, Out: 10 * m}}}
	open, _ := PlanTrip(EURules, DriverHours{}, away)
	away.Shut = shut(2, 258, 600, 258)
	if late, _ := PlanTrip(EURules, DriverHours{}, away); !slices.Equal(open, late) {
		t.Errorf("%s, want him to get in as in %s", sketch(late), sketch(open))
	}
	away.Shut = shut(2, 254, 600, 254)
	if got, _ := PlanTrip(EURules, DriverHours{}, away); slices.ContainsFunc(got, func(s Segment) bool { return s.Way != Main }) {
		t.Errorf("%s, want him to stay on the road", sketch(got))
	}
}

// About 1.5 of 100 stops are closed at a time, whatever part of them has fuel.
func TestHowManyStopsAreClosed(t *testing.T) {
	for _, withFuel := range []int{3_600, 2_000, 100} {
		const stops, days = 3_600, 2_000
		rng := rand.New(rand.NewPCG(1, 2))
		pause := PauseBetweenClosures(stops, withFuel)
		closed, onlyFuel, fewest := 0.0, 0.0, time.Hour*24*365
		for now := time.Duration(0); now < days*24*time.Hour; {
			why, lasts := PickClosing(rng)
			if why.OnlyFuel && rng.IntN(stops) >= withFuel {
				continue // this stop has none, so chance takes another one
			}
			now += time.Duration(rng.ExpFloat64() * float64(pause))
			if closed += lasts.Hours(); why.OnlyFuel {
				onlyFuel += lasts.Hours()
			}
			if fewest = min(fewest, lasts); lasts > ClosureHours*time.Hour {
				t.Fatalf("%s lasts for %v", why.ID, lasts)
			}
		}
		share := closed / (days * 24) / stops
		t.Logf("%d of %d have fuel: one closes every %v, and %.2f%% are closed, %.2f%% only for fuel", withFuel, stops, pause.Round(time.Minute), 100*share, 100*onlyFuel/(days*24)/stops)
		if share < 0.0145 || share > 0.0155 || fewest < 3*time.Hour {
			t.Errorf("%.2f%% are closed", 100*share)
		}
	}
}
