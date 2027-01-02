package sim

import (
	"encoding/json"
	"math"
	"math/rand/v2"
	"os"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
)

func TestWavesAreThoseOfThePage(t *testing.T) {
	data, err := os.ReadFile("testdata/waves.json")
	if err != nil {
		t.Fatal(err)
	}
	var list struct{ Waves [][2]float64 }
	if err := json.Unmarshal(data, &list); err != nil || len(list.Waves) < 5 {
		t.Fatal(err, len(list.Waves))
	}
	for _, x := range list.Waves {
		if got := WavesOf(Wind{Kmh: x[0]}); math.Abs(got-x[1]) > 0.0005 {
			t.Errorf("%.2f km/h make %.4f m, want %.4f", x[0], got, x[1])
		}
	}
}

// seaway is a voyage on the real line with any sea.
func seaway(isBack, isBehind bool, storm string, on func(day int) []SeaNow) Voyage {
	way := lines.WayOf("sea-1")
	if isBehind {
		way = lines.WayOf("sea-1-behind")
	}
	return Voyage{Meters: way.Meters, IsBack: isBack, IsBehind: isBehind, Course: CoursesOf(way.Meters, func(m int64) [2]float64 { return way.At(float64(m)) }), Kmh: 24, Rules: *Ship.Sea, Waters: LuebeckHelsinki.Waters, Storm: storm, On: on}
}

func sameSea(kmh, from float64) func(int) []SeaNow {
	n := SeaNow{Sky: Clouds, Wind: Wind{From: from, Kmh: kmh}}
	n.Waves = WavesOf(n.Wind)
	return func(int) []SeaNow { return []SeaNow{n, n, n} }
}

func TestAWatersEndsAreThoseOfTheWays(t *testing.T) {
	w := LuebeckHelsinki.Waters
	for i, id := range []string{"sea-1", "sea-1-behind"} {
		if got := lines.WayOf(id).Meters; w[len(w)-1].Until[i] != got {
			t.Errorf("%s is %d m long, and its last water ends at %d", id, got, w[len(w)-1].Until[i])
		}
	}
	if f, ok := FerryByID(LuebeckHelsinki.Ferry); !ok || f.ID == "" {
		t.Error("nobody knows the ferry on this way")
	}
}

func TestACalmSeaAndAWindyOne(t *testing.T) {
	calm := seaway(false, false, StormBehind, sameSea(0, 270)).Sail()
	pilot := 24.0 / Ship.Sea.PilotKmh
	want := (1157.037 - 24 + 24*pilot) / 24 / (1 - 0.12*0.035)
	if got := calm.Moves.Hours(); math.Abs(got-want) > 0.3 || len(calm.Stands)+len(calm.Storms) != 0 {
		t.Errorf("%.2f h in a calm sea, want %.2f: %+v", got, want, calm)
	}
	// The wind from the west helps on the way to Helsinki, and not on the way back.
	to, back := seaway(false, false, StormBehind, sameSea(55, 242)).Sail(), seaway(true, false, StormBehind, sameSea(55, 242)).Sail()
	if to.Moves >= back.Moves || back.Moves.Hours() > 1.15*calm.Moves.Hours() || to.Moves < calm.Moves {
		t.Errorf("there %s, back %s, calm %s", to.Moves, back.Moves, calm.Moves)
	}
}

func TestThreeAnswersToAStorm(t *testing.T) {
	// A storm on the second day only
	calm, storm := sameSea(30, 250), sameSea(80, 250)
	on := func(day int) []SeaNow {
		if day == 1 {
			return storm(day)
		}
		return calm(day)
	}
	usual := seaway(false, false, StormSlow, calm).Sail()
	slow, stands, behind := seaway(false, false, StormSlow, on).Sail(), seaway(false, false, StormWait, on).Sail(), seaway(false, true, StormBehind, on).Sail()
	if len(slow.Stands) != 0 || slow.Takes() <= usual.Takes() || len(slow.Storms) == 0 {
		t.Errorf("slowly: %+v", slow)
	}
	if len(stands.Stands) != 1 || stands.Stands[0].Takes < 23*time.Hour+59*time.Minute || stands.Stands[0].Takes > 24*time.Hour {
		t.Errorf("it stands for %+v", stands.Stands)
	}
	if len(behind.Stands)+len(behind.Storms) != 0 || behind.Takes() >= stands.Takes() || behind.Takes() <= usual.Takes() {
		t.Errorf("behind the islands %s, standing %s, usual %s, storms %v", behind.Takes(), stands.Takes(), usual.Takes(), behind.Storms)
	}
	// If the storm stays, it goes on slowly after the first midnight.
	if x := seaway(false, false, StormWait, storm).Sail(); len(x.Stands) != 1 || x.Takes() > 130*time.Hour {
		t.Errorf("in a storm without an end: %+v", x)
	}
}

func TestPaces(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 300 {
		on := func(day int) []SeaNow {
			r := rand.New(rand.NewPCG(uint64(day), rng.Uint64N(1)))
			return sameSea(100*r.Float64(), 360*r.Float64())(day)
		}
		v := seaway(rng.IntN(2) == 0, rng.IntN(3) == 0, Storms[rng.IntN(3)], on)
		v.Starts = Moment(rng.IntN(20*24)) * Moment(time.Hour)
		s := v.Sail()
		last := s.Pace[len(s.Pace)-1]
		if last.Way != 1 || last.Time != 1 || !slices.IsSortedFunc(s.Pace, func(a, b PaceStep) int {
			if a.Way < b.Way && a.Time < b.Time {
				return -1
			}
			return 1
		}) {
			t.Fatalf("pace %+v", s.Pace)
		}
		for range 20 {
			x := rng.Float64()
			if y := s.Pace.WayAt(s.Pace.TimeAt(x)); math.Abs(x-y) > 1e-6 {
				t.Fatalf("%f becomes %f", x, y)
			}
		}
		// Whoever looks again at a midnight finds the same rest, if the weather is as expected.
		gone := time.Duration(0)
		m := (v.Starts/day + 1) * day
		for _, x := range s.Stands {
			if x.Meters == map[bool]int64{true: v.Meters}[v.IsBack] {
				gone = x.Takes // it has stood at the beginning
			}
		}
		if len(s.Stands) > 0 && gone == 0 {
			continue
		}
		moved := m.Sub(v.Starts) - gone
		if moved >= s.Moves {
			continue
		}
		part := s.Pace.WayAt(float64(moved) / float64(s.Moves))
		v2 := v
		v2.Starts, v2.Behind, v2.HasStood = m, int64(part*float64(v.Meters)), gone > 0
		rest := v2.Sail()
		if d := rest.Takes() - (s.Moves - moved); d > 10*time.Minute || d < -10*time.Minute {
			t.Fatalf("the rest takes %s, and before it was %s", rest.Takes(), s.Moves-moved)
		}
		if got := s.Pace.Rest(float64(moved) / float64(s.Moves)); math.Abs(got.WayAt(0.5)-rest.Pace.WayAt(0.5)) > 0.01 {
			t.Fatalf("half of the rest is at %f and %f", got.WayAt(0.5), rest.Pace.WayAt(0.5))
		}
	}
}

func TestIceComesAndGoes(t *testing.T) {
	gulf := Climate{Warmth: -3, Swing: 1, Wind: 1.3}
	rng := rand.New(rand.NewPCG(3, 4))
	const years = 40
	var some, much, most int
	w, list := gulf.Typical(DateOf(0)), []float64{}
	for day := range years * len(Seasons) * DaysInSeason {
		d := DateOf(day)
		w = gulf.Next(rng, d, w, false)
		list = append(list, float64(w.Temperature))
		cm := IceAfter(list[max(0, len(list)-IceRemembers-1):])
		if d.Season == Summer && cm > 0 {
			t.Fatalf("%.0f cm of ice on %+v", cm, d)
		}
		if next := IceAfter(append([]float64{}, list...)); next > WorstIce(IceAfter(list[:len(list)-1]), gulf, d)+1 {
			t.Errorf("%.1f cm on %+v is more than the worst", next, d)
		}
		some, much, most = some+btoi(cm >= thinIce), much+btoi(cm >= Ship.Sea.MostIce), most+btoi(cm >= 32)
	}
	t.Logf("in a year, %.1f days have ice, a usual ship needs the icebreaker on %.1f and a large one on %.1f", float64(some)/years, float64(much)/years, float64(most)/years)
	if some < 15*years || some > 35*years || much < 6*years || much > 20*years || most < years || most > 10*years {
		t.Error("that is too much or too little")
	}
}

func btoi(is bool) int {
	if is {
		return 1
	}
	return 0
}

func TestAWayThroughTheIce(t *testing.T) {
	ice := func(cm float64) func(int) []SeaNow {
		return func(day int) []SeaNow {
			list := sameSea(30, 250)(day)
			list[2].Ice = cm
			return list
		}
	}
	free, thin, thick := seaway(false, false, StormBehind, ice(0)).Sail(), seaway(false, false, StormBehind, ice(8)).Sail(), seaway(false, false, StormBehind, ice(25)).Sail()
	if len(thin.Stands) != 0 || thin.Convoy || thin.Ice != 8 || thin.Takes() < free.Takes()+time.Hour || thin.Takes() > free.Takes()+4*time.Hour {
		t.Errorf("thin ice: %s and without %s: %+v", thin.Takes(), free.Takes(), thin)
	}
	if !thick.Convoy || len(thick.Stands) > 1 || thick.Takes() < free.Takes()+4*time.Hour || thick.Takes() > free.Takes()+14*time.Hour {
		t.Errorf("behind the icebreaker: %s and without %s: %+v", thick.Takes(), free.Takes(), thick)
	}
	for _, s := range thick.Stands {
		if s.Kind != StayIcebreaker || s.Takes > 6*time.Hour {
			t.Errorf("it waits %+v", s)
		}
	}
	// Somebody who is behind it already does not wait once more.
	v := seaway(false, false, StormBehind, ice(25))
	v.Behind, v.InConvoy = 1_050_000, true
	if s := v.Sail(); len(s.Stands) != 0 {
		t.Errorf("it waits again: %+v", s.Stands)
	}
}

// Somebody looks in once a day and splits an order: there, back, and there again with the rest. One day on the way can get
// lost, whatever for, and the order is still in time. A storm can make a trip longer than until the next look.
func TestOneLostDayMakesNothingLate(t *testing.T) {
	const look = DefaultSpeed * 24 * time.Hour
	slow := Ship.Way.Modes[0]
	for _, m := range Ship.Models {
		v := seaway(true, false, StormBehind, sameSea(45, 242)) // on a windy day against the wind
		v.Kmh = float64(m.Slow) * slow.Speed
		k := Ship.With(m.ID)
		_, drive := k.Hire.For(130_000, 130*time.Minute)
		trip := drive + k.Closes + v.Sail().Takes() + k.Unload + drive
		if usual, lost := 2*look+trip, 3*look+trip; usual > look*3 || lost > k.Orders.DueIn {
			t.Errorf("%s: the rest is there after %s, and after %s with a lost day, for an order of %s", m.ID, usual, lost, k.Orders.DueIn)
		} else {
			t.Logf("%s: the rest is there after %s, and after %s with a lost day, for an order of %s", m.ID, usual, lost, k.Orders.DueIn)
		}
	}
}

// The other ships and the ferry make somebody wait now and then, and never for long.
func TestOthersAtSea(t *testing.T) {
	k := Ship.On(LuebeckHelsinki)
	meters, stops := lines.WayOf("sea-1").Meters, [2]string{"luebeck-skandinavienkai", "helsinki-vuosaari"}
	sea := k.Way.River(meters, stops, k.Closes, k.Unload, func(day, way int) *rand.Rand { return rand.New(rand.NewPCG(uint64(day), uint64(way))) })
	const days = 60
	all, ferries, cells := 0, 0, map[Slot]string{}
	for d := range days {
		for _, o := range sea.On(d) {
			if all++; o.Kind == "ferry" {
				ferries++
			}
			for _, s := range o.Slots {
				if who := cells[s]; who != "" {
					t.Fatalf("%s and %s share %+v", who, o.ID, s)
				}
				cells[s] = o.ID
			}
		}
	}
	if ferries != 2*days || all < 15*days || all > 30*days {
		t.Errorf("%d ships in %d days, %d of them ferries", all, days, ferries)
	}
	// Another one, because the first has forgotten its first days
	sea = k.Way.River(meters, stops, k.Closes, k.Unload, func(day, way int) *rand.Rand { return rand.New(rand.NewPCG(uint64(day), uint64(way))) })
	voyage := seaway(false, false, StormBehind, sameSea(35, 242)).Sail()
	n, full, waits, most, forFerry := 0, 0, time.Duration(0), time.Duration(0), 0
	for h := 24; h < days*24; h += 5 {
		run := Run{Starts: Moment(h)*Moment(time.Hour) + Moment(h%7)*Moment(8*time.Minute), Moves: voyage.Moves, Pace: voyage.Pace, IsBack: h%2 == 0, Meters: meters, From: stops[0], To: stops[1], Loads: k.Closes, Unload: k.Unload}
		if run.IsBack {
			run.From, run.To = stops[1], stops[0]
		}
		f := k.Way.PlanRiver(run, RiverStops{}, func(s Slot) *Who { return sea.Taken(s, s.Starts().Day()+1) })
		if n++; !f.IsOk {
			full++
			continue
		}
		sum := time.Duration(0)
		for _, s := range f.Stays {
			sum += s.Takes
			if s.By != nil && s.By.Kind == "ferry" {
				forFerry++
			}
		}
		waits, most = waits+sum, max(most, sum)
	}
	t.Logf("%.1f ships a day, and %d of %d trips have no place. The others wait %s on average and %s at most, %d of them for the ferry", float64(all)/days, full, n, waits/time.Duration(max(n-full, 1)), most, forFerry)
	if full > n/20 || most > voyage.Moves/4+2*time.Hour {
		t.Errorf("%d of %d trips have no place, and somebody waits %s", full, n, most)
	}
}
