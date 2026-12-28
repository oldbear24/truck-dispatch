package sim

import (
	"math"
	"math/rand/v2"
	"reflect"
	"slices"
	"testing"
	"time"
)

func TestRestock(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	c := Character{Loads: 8}
	if n := Restock(rng, c, 0); n != 8 {
		t.Errorf("an empty market gets %d offers, want all 8 at once", n)
	}
	for _, open := range []int{8, 12} { // more than usual after an update or a cancelled booking
		if n := Restock(rng, c, open); n != 0 {
			t.Errorf("a market with %d offers gets %d more", open, n)
		}
	}
	const hours = 20_000
	sum := 0
	for range hours {
		n := Restock(rng, c, 3)
		if n < 0 || n > 5 {
			t.Fatalf("%d new offers for 5 free places", n)
		}
		sum += n
	}
	if got, want := float64(sum)/hours, 5*restockChance; math.Abs(got-want) > 0.05 {
		t.Errorf("%.2f new offers an hour, want about %.2f", got, want)
	}
}

// roadsTo returns roads for every cargo to each of the cities.
func roadsTo(cities []City) (roads []Road) {
	for _, c := range cities {
		for _, from := range PlaceKinds {
			for _, to := range PlaceKinds {
				roads = append(roads, Road{Place{"here-" + string(from), from}, Place{c.ID + "-" + string(to), to}, c.ID})
			}
		}
	}
	return roads
}

func TestLoadsGoWhereTheyAreNeeded(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	goods := Season("").Goods([]string{"steel", "paper"}, nil)
	cities := []City{{"a", Ordinary}, {"mill", Character{Flavour: Flavour{Needs: []string{"food", "steel"}}, Loads: 5, Pay: 1}}, {"b", Ordinary}}
	roads := roadsTo(cities)
	const n = 30_000
	count := map[string]float64{}
	for range n {
		c, ok := PickLoad(rng, goods, cities, roads)
		if r := roads[c.Road]; !ok || r.City != c.To.ID || !c.Cargo.Carries(r.From, r.To) {
			t.Fatalf("%+v along %+v", c, r)
		}
		count[c.Cargo.ID]++
		count[c.Cargo.ID+" to "+c.To.ID]++
		count[c.Cargo.ID+" from "+roads[c.Road].From.ID]++
	}
	for what, want := range map[string]float64{
		"steel": 2. / 3, "paper": 1. / 3, // the first one is the most common
		"steel to mill": 2. / 3 * needWeight / (needWeight + 2), "steel to a": 2. / 3 / (needWeight + 2),
		"paper to mill": 1. / 9, "paper to b": 1. / 9, // nobody needs paper more than others
		"steel from here-industrial": 2. / 3, "paper from here-port": 1. / 9, "paper from here-warehouse": 1. / 9,
	} {
		if got := count[what] / n; math.Abs(got-want) > 0.01 {
			t.Errorf("%s: %.3f of all loads, want %.3f", what, got, want)
		}
	}
}

// The places decide only between those cargoes and cities that are possible.
func TestLoadsNeedARoadThatSuitsThem(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	goods := Season("").Goods([]string{"steel", "parcels", "containers"}, nil)
	cities := []City{{"a", Ordinary}, {"b", Ordinary}}
	mill, depot, harbour := Place{"mill", Industrial}, Place{"depot", Warehouse}, Place{"harbour", Port}
	for _, tc := range []struct {
		roads []Road
		want  []string // each possible load
	}{
		{nil, nil},
		{[]Road{{mill, depot, "a"}, {depot, harbour, "b"}, {harbour, mill, "a"}}, nil}, // nothing suits both ends
		{[]Road{{mill, Place{"works", Industrial}, "b"}}, []string{"steel to works in b"}},
		{[]Road{{depot, Place{"hub", Warehouse}, "a"}, {harbour, Place{"quay", Rail}, "b"}, {mill, depot, "b"}}, []string{"parcels to hub in a", "containers to quay in b"}},
	} {
		seen := map[string]int{}
		for range 200 {
			if c, ok := PickLoad(rng, goods, cities, tc.roads); ok {
				seen[c.Cargo.ID+" to "+tc.roads[c.Road].To.ID+" in "+c.To.ID]++
			}
		}
		if len(seen) != len(tc.want) {
			t.Errorf("roads %+v lead to %v, want %v", tc.roads, seen, tc.want)
		}
		for _, w := range tc.want {
			if seen[w] < 30 {
				t.Errorf("%s: %d of 200 loads", w, seen[w])
			}
		}
	}
}

func TestLoadsToPoorCitiesPayMore(t *testing.T) {
	few, cheap, good := Ordinary, Ordinary, Ordinary
	few.Loads, cheap.Pay = 1, 0.65
	good.Loads, good.Pay = 10, 1.2
	if f := PayFactor(Ordinary, Ordinary); f != 1 {
		t.Errorf("between ordinary cities: %.3f, want the usual rate", f)
	}
	for name, hard := range map[string]Character{"few loads": few, "poor loads": cheap} {
		if f := PayFactor(Ordinary, hard); f < 1.02 {
			t.Errorf("to a city with %s: %.3f, want clearly more than usual", name, f)
		}
		// But together with the next load, it is still worse than an ordinary trip.
		if sum := PayFactor(Ordinary, hard) + hard.onward()/Ordinary.onward(); sum >= 2 {
			t.Errorf("a city with %s makes up for everything: %.3f", name, sum)
		}
	}
	if f := PayFactor(Ordinary, good); f >= 1 {
		t.Errorf("to a good city: %.3f, want less than usual", f)
	}
	if f := PayFactor(good, Ordinary); math.Abs(f-1.2) > 1e-9 {
		t.Errorf("from a city that pays well: %.3f, want 1.2", f)
	}
}

func TestSafeOfferAlwaysPays(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 5_000 {
		meters := int64(60_000 + rng.IntN(300_000))
		work := Leg{Load: h, Drive: time.Duration(float64(meters) / 70_000 * float64(h)), Unload: h}
		pay := 0.3 + rng.Float64()
		o := SafeOffer(rng, EURules, StandardRates, Cargoes[rng.IntN(len(Cargoes))], pay, meters, work)
		segments, _ := PlanTrip(EURules, DriverHours{ExtensionsLeft: 2}, work)
		if cost := CostOf(StandardRates, meters, segments).Total(); o.Reward < cost*5/4 || o.Reward%payStep != 0 {
			t.Fatalf("%+v over %d m costs %d, want a clear profit", o, meters, cost)
		}
	}
}

// Twelve cities with cheap and with expensive cargo.
func someFlavours() (list []Flavour) {
	for range 4 {
		list = append(list, Flavour{Sends: []string{"machinery", "steel"}, Needs: []string{"food", "paper"}},
			Flavour{Sends: []string{"timber", "grain", "paper"}, Needs: []string{"parcels", "steel", "food"}},
			Flavour{Sends: []string{"parcels", "car_parts", "food", "furniture", "pallets"}, Needs: []string{"steel", "paper", "grain"}})
	}
	return list
}

// checkCharacter returns whether a city is good, and reports one that is
// neither good nor poor, or that does not fit its flavour.
func checkCharacter(t *testing.T, f Flavour, c Character) (good bool) {
	t.Helper()
	good = c.Loads >= 5
	if c.Loads < fewLoads || c.Loads > manyLoads || c.level() < poorPay-1e-9 || c.level() > goodPay+1e-9 {
		t.Fatalf("%+v is off the scale", c)
	}
	if good && (c.Loads < 6 || c.level() < 1) || !good && (c.Loads > 4 || c.level() > 0.75) {
		t.Fatalf("%+v pays %.2f and is neither good nor poor", c, c.level())
	}
	secret := c.Needs[min(len(f.Needs), len(c.Needs)):]
	if !slices.Equal(c.Sends, f.Sends) || !slices.Equal(c.Needs[:len(c.Needs)-len(secret)], f.Needs) || len(secret) == 0 || len(secret) > 3 {
		t.Fatalf("%+v does not fit %+v and some secret needs", c, f)
	}
	for i, id := range secret {
		if slices.Contains(f.Sends, id) || slices.Contains(f.Needs, id) || slices.Contains(secret[:i], id) || !slices.ContainsFunc(Cargoes, func(c Cargo) bool { return c.ID == id }) {
			t.Fatalf("%+v has a strange secret need: %s", c, id)
		}
	}
	return good
}

func TestEveryWorldIsDifferentAndNoneIsDull(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	flavours := someFlavours()
	b := []City{{"b", Ordinary}}
	roads := roadsTo(b)
	const worlds = 3_000
	wasGood, paid := make([]float64, len(flavours)), make([]float64, len(flavours))
	seen := map[string]bool{}
	for range worlds {
		good := 0
		which := ""
		for i, c := range Deal(rng, flavours) {
			if checkCharacter(t, flavours[i], c) {
				good++
				wasGood[i]++
				which += string(rune('a' + i))
			}
			normal, _ := Split(c.Sends)
			load, _ := PickLoad(rng, Season("").Goods(normal, nil), b, roads)
			paid[i] += load.Cargo.Pay * c.Pay / worlds
		}
		if good != len(flavours)/2 {
			t.Fatalf("%d of %d cities are good, want one half", good, len(flavours))
		}
		seen[which] = true
	}
	for i, n := range wasGood {
		if share := n / worlds; share < 0.45 || share > 0.55 {
			t.Errorf("city %d with %v is good in %.0f%% of all worlds, so its flavour tells something", i, flavours[i].Sends, share*100)
		}
	}
	for i, p := range paid {
		if math.Abs(p/paid[0]-1) > 0.03 {
			t.Errorf("loads from city %d with %v pay %.3f and from city 0 %.3f, so cheap cargo makes a city poor", i, flavours[i].Sends, p, paid[0])
		}
	}
	if len(seen) < 800 { // of 924
		t.Errorf("only %d different ways to deal", len(seen))
	}

	alone := 0 // one city that is added later
	for range worlds {
		if checkCharacter(t, flavours[1], Deal(rng, flavours[1:2])[0]) {
			alone++
		}
	}
	if alone < worlds*45/100 || alone > worlds*55/100 {
		t.Errorf("a single new city is good %d of %d times, want about one half", alone, worlds)
	}
	if got := Deal(rng, nil); len(got) != 0 {
		t.Errorf("no cities get %v", got)
	}
	if a, b := Deal(rand.New(rand.NewPCG(5, 6)), flavours), Deal(rand.New(rand.NewPCG(5, 6)), flavours); !reflect.DeepEqual(a, b) {
		t.Error("the same source must lead to the same world")
	}
}

func TestChangeKeepsTheContrast(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	flavours := someFlavours()
	cities := Deal(rng, flavours)
	touched := map[int]int{}
	for season := range 400 {
		n := 1 + season%4
		changed := Change(rng, cities, flavours, n)
		if len(changed) != n {
			t.Fatalf("%d cities changed, want %d", len(changed), n)
		}
		for i, c := range changed {
			if checkCharacter(t, flavours[i], c) == checkCharacter(t, flavours[i], cities[i]) {
				t.Fatalf("nobody would notice how %+v became %+v", cities[i], c)
			}
			cities[i] = c
			touched[i]++
		}
		good := 0
		for i, c := range cities {
			if checkCharacter(t, flavours[i], c) {
				good++
			}
		}
		if good < 5 || good > 7 {
			t.Fatalf("%d of 12 cities are good after %d seasons", good, season+1)
		}
	}
	for i := range cities {
		if touched[i] < 40 { // of about 83
			t.Errorf("city %d changed only %d times in 400 seasons", i, touched[i])
		}
	}
	if got := Change(rng, cities, flavours, 50); len(got) != len(cities) {
		t.Errorf("%d cities changed, want all %d and not more", len(got), len(cities))
	}
	if got := Change(rng, cities, flavours, 0); len(got) != 0 {
		t.Errorf("%d cities changed, want none", len(got))
	}
}
