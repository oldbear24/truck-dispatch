package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

// Whatever goes into a tank is burned and paid for later, or still there, to the cent.
func TestTankLosesNothing(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for range 2_000 {
		tank := Truck.FullTank(Money(75 + rng.IntN(326)))
		in, paid, burned := tank, Money(0), int64(0)
		for range 30 {
			f := Fuel{Tank: tank, Size: Truck.Tank, Burns: rng.Int64N(500_000), Usual: 150}
			if rng.IntN(20) == 0 {
				f.Burns = []int64{0, 1, tank.Ml, tank.Ml + 1}[rng.IntN(4)]
			}
			if before := rng.Int64N(f.Burns + 1); rng.IntN(2) == 0 && f.Reaches(before) && f.Room(before) > 0 {
				f.Fill = &Fill{Before: before, Ml: f.Room(before), Price: Money(100 + rng.IntN(100))}
				if rng.IntN(2) == 0 {
					f.Fill.Ml = 1 + rng.Int64N(f.Fill.Ml)
				}
				in = in.Fill(f.Fill.Ml, f.Fill.Price)
			}
			u := f.Result()
			if u.After.Ml < 0 || u.After.Ml > f.Size || u.After.Value < 0 || u.Costs < 0 || u.After.Ml == 0 && u.After.Value != 0 {
				t.Fatalf("%+v becomes %+v", f, u)
			}
			if u.Extra.Ml > 0 && u.After.Ml != 0 {
				t.Fatalf("%+v buys %+v, and there is something left: %+v", f, u.Extra, u.After)
			}
			in, paid, burned, tank = in.add(u.Extra), paid+u.Costs, burned+f.Burns, u.After
		}
		if in.Ml != burned+tank.Ml || in.Value != paid+tank.Value {
			t.Fatalf("%+v went in, %d ml for %d were burned, and %+v is left", in, burned, paid, tank)
		}
	}
}

func TestFuelOfATrip(t *testing.T) {
	full := Truck.FullTank(150)
	for _, tc := range []struct {
		name string
		fuel Fuel
		want Used
	}{
		{"as before there were tanks", Fuel{Tank: full, Burns: 195_000}, Used{After: Tank{405_000, 60_750}, Costs: 29_250, Price: 150}},
		{"nothing at all", Fuel{Tank: full}, Used{After: full, Price: 150}},
		{"everything", Fuel{Tank: full, Burns: 600_000}, Used{Costs: 90_000, Price: 150}},
		{"fills up first", Fuel{Tank: Tank{100_000, 15_000}, Burns: 200_000, Fill: &Fill{0, 500_000, 120, 0}}, Used{After: Tank{400_000, 50_000}, Costs: 25_000, Price: 125}},                   // 100 l for 1.50 and 500 l for 1.20 are 1.25 on average
		{"fills up on the way", Fuel{Tank: Tank{100_000, 15_000}, Burns: 200_000, Fill: &Fill{50_000, 550_000, 120, 0}}, Used{After: Tank{450_000, 55_125}, Costs: 7_500 + 18_375, Price: 130}}, // then 1.225
		{"buys some on the way", Fuel{Tank: Tank{100_000, 15_000}, Burns: 110_000, Usual: 150}, Used{Costs: 15_000 + 2_025, Extra: Tank{10_000, 2_025}, Price: 155}},                            // 135%
		{"gets there with less than planned", Fuel{Tank: Tank{100_000, 15_000}, Burns: 210_000, Usual: 200, Fill: &Fill{50_000, 100_000, 100, 0}}, Used{Costs: 27_700, Extra: Tank{10_000, 2_700}, Price: 132}},
		{"an empty tank", Fuel{Burns: 1_000, Usual: 150}, Used{Costs: 203, Extra: Tank{1_000, 203}, Price: 203}},
	} {
		tc.fuel.Size = Truck.Tank
		if got := tc.fuel.Result(); got != tc.want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

// With a tank that is full of fuel for the usual price, a trip costs what it did
// before there were tanks, for every vehicle and driver.
func TestFullTankCostsWhatFuelDid(t *testing.T) {
	segments, _ := PlanTrip(EURules, DriverHours{}, Leg{Drive: 4 * time.Hour})
	for _, m := range Models {
		for _, trait := range Traits {
			for _, x := range Trailers {
				c := Crew{Model: m, Driver: Driver{Wage: 100, Traits: []string{trait.ID}}, Trailer: x}
				for _, meters := range []int64{1_000, 14_000, 83_333, 325_000} {
					if m.Type.ID == Van.ID {
						meters /= 2
					}
					f := Fuel{Tank: m.Type.FullTank(150), Size: m.Type.Tank, Burns: c.Burns(StandardRates, meters)}
					if got, want := f.Result().Costs, c.CostOf(StandardRates, meters, segments).Fuel; got < want-1 || got > want+1 {
						t.Errorf("%s with %s and a %s: %d m cost %d, want %d", m.ID, trait.ID, x.Kind, meters, got, want)
					}
				}
			}
		}
	}
}

func TestRoomInTheTank(t *testing.T) {
	f := Fuel{Tank: Tank{Ml: 300_000}, Size: 600_000, Burns: 250_000}
	for _, tc := range []struct{ before, room, needed int64 }{
		{0, 300_000, 10_000}, {100_000, 400_000, 10_000}, {250_000, 550_000, 10_000},
	} {
		if room, needed := f.Room(tc.before), f.Needed(tc.before, 60_000); room != tc.room || needed != tc.needed {
			t.Errorf("after %d ml: %d and %d, want %+v", tc.before, room, needed, tc)
		}
	}
	f.Burns = 240_500
	if n := f.Needed(0, 60_000); n != 0 {
		t.Errorf("a driver stops for %d ml", n)
	}
	f.Tank.Ml = 599_100
	if n := f.Room(0); n != 0 {
		t.Errorf("a driver stops for %d ml", n)
	}
	f.Tank.Ml, f.Burns = 580_000, 590_000 // a trip that takes nearly the whole tank
	if n := f.Needed(0, 60_000); n != 20_000 {
		t.Errorf("%d ml go into a tank that has room for 20 litres", n)
	}
}

func testPrices(secret string) FuelPrices {
	return FuelPrices{[]byte(secret), StandardRates.FuelPerLitre, FuelCountries}
}

func TestFuelPrices(t *testing.T) {
	p, q := testPrices("one world"), testPrices("another world")
	const days = 4 * 28 * 5
	same := 0
	for _, country := range []string{"DE", "CZ", "PL", "SK", "AT"} {
		low, high, was := int64(math.MaxInt64), int64(math.MinInt64), int64(0)
		var steps, guesses []float64
		for day := range days {
			w := p.Wave(country, day)
			low, high = min(low, w), max(high, w)
			if w < -600 || w > 600 {
				t.Fatalf("day %d in %s: %d", day, country, w)
			}
			if day > 0 {
				steps = append(steps, math.Abs(float64(w-was)))
			}
			if day > 1 { // as if it went on like yesterday
				guesses = append(guesses, math.Abs(float64(w-2*was+p.Wave(country, day-2))))
			}
			if w == q.Wave(country, day) {
				same++
			}
			was = w
		}
		average := func(list []float64) (sum float64) {
			for _, x := range list {
				sum += x / float64(len(list))
			}
			return sum
		}
		if low > -350 || high < 350 {
			t.Errorf("the wave in %s goes from %d to %d", country, low, high)
		}
		if s, g := average(steps), average(guesses); s > 200 || g < 60 {
			t.Errorf("in %s, the price changes by %.2f%% in a day, and a good guess is wrong by %.2f%%", country, s/100, g/100)
		}
	}
	if same > days/50 {
		t.Errorf("two worlds have the same waves on %d days", same)
	}
	if p.Wave("DE", 10) == p.Wave("PL", 10) && p.Wave("DE", 50) == p.Wave("PL", 50) {
		t.Error("the countries go up and down together")
	}

	low, high, sum := int64(0), int64(0), int64(0)
	for i := range 2_000 {
		x := p.Luck("fuel", string(rune('a'+i%26))+string(rune('0'+i)))
		low, high, sum = min(low, x), max(high, x), sum+x
	}
	if low < -300 || high > 300 || low > -280 || high < 280 || sum/2_000 > 15 || sum/2_000 < -15 {
		t.Errorf("luck goes from %d to %d, and is %d on average", low, high, sum/2_000)
	}
	// 200 cents x 104% x 106%, 3% more because of luck and 6% less because of the wave.
	r := FuelPrices{Usual: 200, Countries: map[string]int64{"DE": 104}}
	if got := r.At("services", "DE", 300, -600); got != 213 { // 213.47
		t.Errorf("price = %d", got)
	}
	if got := r.At(CityStation, "AT", 0, 0); got != 202 {
		t.Errorf("in another country, the price is %d, want the usual one", got)
	}
	if a, b := p.Of("n1", "fuel", "DE", -1), p.Of("n1", "fuel", "DE", -1); a != b || a < 100 || a > 250 {
		t.Errorf("the day before the first one: %d and %d", a, b)
	}
}

func TestChooseWhereToFillUp(t *testing.T) {
	type trip struct {
		others Money
		isLate bool
	}
	usual := trip{20_000, false}
	f := Fuel{Tank: Tank{200_000, 30_000}, Size: 600_000, Burns: 300_000, Usual: 150}
	places := []Station{{Price: 151}, {Before: 50_000, Price: 160}, {Before: 100_000, Price: 139}, {Before: 200_000, Price: 139}, {Before: 200_001, Price: 100}}
	for _, tc := range []struct {
		name  string
		tank  int64
		trips []trip
		want  int
	}{
		{"nothing if the tank is enough with the reserve", 360_000, nil, -1},
		{"but not without it", 359_999, []trip{usual, usual, usual, usual, usual}, 4},
		{"the cheapest one that it reaches", 200_000, []trip{usual, usual, usual, usual, usual}, 3},
		{"the time costs more than the fuel", 200_000, []trip{usual, usual, usual, {21_400, false}, usual}, 2},
		{"never late if there is another way", 200_000, []trip{usual, {20_500, true}, {20_000, true}, {20_000, true}, usual}, 0},
		{"late everywhere", 200_000, []trip{{20_000, true}, {20_000, true}, {20_000, true}, {20_000, true}, usual}, 3},
		{"only the city is near", 10_000, []trip{usual, usual, usual, usual, usual}, 0},
	} {
		f.Tank.Ml = tc.tank
		if got := f.Choose(60_000, places, func(i int) (Money, bool) { return tc.trips[i].others, tc.trips[i].isLate }); got != tc.want {
			t.Errorf("%s: place %d, want %d", tc.name, got, tc.want)
		}
	}
	// A trip that is longer than a full tank. What is missing in the end costs more than
	// a few cents for each litre.
	f = Fuel{Tank: Tank{100_000, 15_000}, Size: 600_000, Burns: 700_000, Usual: 150}
	if got := f.Choose(60_000, []Station{{Price: 145}, {Before: 95_000, Price: 146}}, func(int) (Money, bool) { return 0, false }); got != 1 {
		t.Errorf("a very long trip fills up at %d", got)
	}
}

// The best place by trying all of them is the one that the plan takes, although it does
// not look at all.
func TestChooseLeavesOutOnlyBadPlaces(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	tries, all := 0, 0
	for range 3_000 {
		f := Fuel{Tank: Tank{Ml: rng.Int64N(300_000)}, Size: 600_000, Burns: 300_000, Usual: 150}
		var places []Station
		var others []Money
		var late []bool
		for range 1 + rng.IntN(20) {
			places = append(places, Station{Before: rng.Int64N(300_000), Price: Money(125 + rng.IntN(50))})
			others = append(others, 20_000+Money(rng.IntN(2)*1_050))
			late = append(late, rng.IntN(4) == 0)
		}
		costs := func(i int) float64 {
			ml := f.Room(places[i].Before)
			return float64(others[i]) + float64(ml)*float64(places[i].Price-150)/1000
		}
		best := -1
		for i, s := range places {
			if s.Before > f.Tank.Ml || f.Room(s.Before) == 0 {
				continue
			}
			if all++; best < 0 || late[best] && !late[i] || late[best] == late[i] && costs(i) < costs(best)-1 {
				best = i
			}
		}
		got := f.Choose(60_000, places, func(i int) (Money, bool) { tries++; return others[i], late[i] })
		if (got < 0) != (best < 0) || got >= 0 && (late[got] != late[best] || costs(got) > costs(best)+2) {
			t.Fatalf("%+v: %d of %+v for %v, want %d", f, got, places, others, best)
		}
	}
	if tries > all*2/3 {
		t.Errorf("it tries %d of %d places", tries, all)
	}
}

// Where the driver fills up, and what comes first there.
func TestFillingUpOnTheWay(t *testing.T) {
	const m = time.Minute
	road := func(at ...int) (list []Stop) {
		for _, n := range at {
			list = append(list, Stop{At: time.Duration(n) * m, Back: time.Duration(n) * m})
		}
		return list
	}
	away := func(at, back, in, out time.Duration) Stop { return Stop{at * m, back * m, in * m, out * m} }
	pump := func(stop int) []Pump { return []Pump{{Stop: stop, For: 15 * m}} }
	wait := func(at time.Duration) []Hold { return []Hold{{Wait, at * m, 30 * m, 0, 0}} }
	for _, tc := range []struct {
		name  string
		hours DriverHours
		leg   Leg
		want  string
	}{
		{"in the city", DriverHours{}, Leg{Swap: 30 * m, Refuel: 15 * m, Load: h, Drive: 2 * h, Unload: h}, "swap30 refuel15 load60 120 unload60"},
		{"at the road", DriverHours{}, Leg{Drive: 3 * h, Stops: road(60, 90), Pumps: pump(2)}, "90 refuel15@2 90"},
		{"after the break", DriverHours{}, Leg{Drive: 6 * h, Stops: road(100, 260), Pumps: pump(2)}, "260 break@2 refuel15@2 100"},
		{"it is no break", DriverHours{}, Leg{Drive: 6 * h, Stops: road(200, 260), Pumps: pump(1)}, "200 refuel15@1 60 break@2 100"},
		{"before trouble at the same place", DriverHours{}, Leg{Drive: 3 * h, Stops: road(90), Holds: wait(90), Pumps: pump(1)}, "90 refuel15@1 wait30 90"},
		{"the rest comes first if the day is too short", DriverHours{SinceBreak: 0, DrivenToday: h, OnShift: 11 * h}, Leg{Drive: 200 * m, Stops: road(110), Pumps: pump(1)}, "110 rest@1 refuel15@1 90"},
		{"and in the city", DriverHours{DrivenToday: h, OnShift: 12*h + 50*m}, Leg{Refuel: 15 * m, Drive: h}, "rest refuel15 60"},
		{"no detour that leads around the pump", DriverHours{}, Leg{Drive: 6 * h, Stops: append([]Stop{away(260, 275, 8, 8)}, road(272)...), Pumps: pump(2)}, "270 break 2 refuel15@2 88"},
		{"another road leads around it", DriverHours{}, Leg{Drive: 3 * h, Stops: road(75), Holds: wait(75), Around: &Bypass{At: 60 * m, Back: 90 * m, Take: 45 * m}, Pumps: pump(1)}, "60 ~45 90"},
		{"or ends right there", DriverHours{}, Leg{Drive: 3 * h, Stops: road(90), Around: &Bypass{At: 60 * m, Back: 90 * m, Take: 45 * m}, Pumps: pump(1)}, "60 ~45 refuel15@1 90"},
		{"or begins there", DriverHours{}, Leg{Drive: 3 * h, Stops: road(60), Around: &Bypass{At: 60 * m, Back: 90 * m, Take: 45 * m}, Pumps: pump(1)}, "60 refuel15@1 ~45 90"},
	} {
		segs, after := PlanTrip(EURules, tc.hours, tc.leg)
		if got := sketch(segs); got != tc.want {
			t.Errorf("%s: %s, want %s", tc.name, got, tc.want)
		}
		if err := replay(tc.hours, after, []Leg{tc.leg}, segs); err != nil {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	legs := []Leg{{Drive: h, Stops: road(30)}, {Load: h, Drive: h}}
	if got, _ := PlanTrip(EURules, DriverHours{}, Station{}.Pump(Van, legs)...); !slices.Equal(kinds(got), []SegmentKind{Refuel, Drive, Load, Drive}) || got[0].End != 5*m {
		t.Errorf("a van in the city: %s", sketch(got))
	}
	if got, _ := PlanTrip(EURules, DriverHours{}, Station{Leg: 0, Stop: 1}.Pump(Truck, legs)...); !slices.Equal(kinds(got), []SegmentKind{Drive, Refuel, Drive, Load, Drive}) || got[1].End-got[1].Start != 10*m {
		t.Errorf("a truck on the way: %s", sketch(got))
	}
	if legs[0].Pumps != nil || legs[0].Refuel != 0 {
		t.Error("the legs of somebody else have changed")
	}
}

// Whoever runs dry pays more than at the most expensive station on the worst day. Or it
// would be a plan.
func TestRunningDryIsNeverCheaper(t *testing.T) {
	p := FuelPrices{Usual: 1_000, Countries: FuelCountries}
	most, where := Money(0), ""
	for country := range FuelCountries {
		for kind := range Pumps {
			if price := p.At(kind, country, luck, slowWave+dailyWave); price > most {
				most, where = price, kind+" in "+country
			}
		}
	}
	dry := Fuel{Burns: 1_000, Usual: p.Usual, Size: Truck.Tank}.Result()
	t.Logf("at most %d%% of the usual price, for %s, and %d%% for who runs dry", most/10, where, dry.Costs/10)
	if dry.Costs <= most {
		t.Error("it is cheaper to run dry")
	}
}
