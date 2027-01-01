package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"
)

var riverRegions = []Climate{{Swing: 1.1, Wind: 0.7}, {Swing: 1.05, Wind: 1}} // Bohemia and Saxony

// Waiting for more water has to be worth it sometimes, and sometimes not. And what players are told about
// the days to come has to be true.
func TestTheWaterOfAHundredYears(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	last := []Weather{riverRegions[0].Typical(DateOf(0)), riverRegions[1].Typical(DateOf(0))}
	n := 100 * 4 * DaysInSeason
	days, skies := make([]WaterDay, n), make([][2]Weather, n)
	early, late := make([][2]Outlook, n), make([][2]Outlook, n)
	for day := range n {
		date := DateOf(day)
		days[day].Season = date.Season
		for i, c := range riverRegions {
			next := c.Next(rng, date, last[i], false)
			early[day][i], late[day][i] = c.Foretell(rng, date, last[i], next, false)
			days[day].Rain += next.Rain / 2
			days[day].Melted += max(0, last[i].Snow-next.Snow) / 2
			last[i], skies[day][i] = next, next
		}
	}
	levels := elbe.WaterAfter(days) // of the next day
	// Two days of which only the forecast is known: how often a level is not reached, and what was said.
	said, were, tries, off := 0.0, 0.0, 0.0, 0.0
	for day := 60; day < n-4; day++ {
		if short := elbe.WaterAfter(days[day-WaterRemembers+1 : day+1]); short[len(short)-1].Cm != levels[day].Cm {
			t.Fatalf("a river with a longer memory has %d cm, and not %d", levels[day].Cm, short[len(short)-1].Cm)
		}
		odds := elbe.SureWater(levels[day].Cm)
		level := slices.Clone(days[day-WaterRemembers+1 : day+1])
		snow := [2]float64{skies[day][0].Snow, skies[day][1].Snow}
		for ahead := 1; ahead <= 2; ahead++ {
			d, sky := WaterDay{Season: days[day+ahead].Season}, []RiverSky{}
			for i, c := range riverRegions {
				s := RiverSky{[]Outlook{late[day+ahead][i], early[day+ahead][i]}[ahead-1], ahead}
				rain, left := s.Expect(c, DateOf(day+ahead), snow[i], false)
				d.Rain, d.Melted = d.Rain+rain/2, d.Melted+max(0, snow[i]-left)/2
				snow[i], sky = left, append(sky, s)
			}
			level, odds = append(level, d), elbe.OddsAfter(odds, d, sky)
		}
		all := elbe.WaterAfter(level)
		needs := levels[day].Cm - 15
		said += odds.Below(needs)
		if levels[day+2].Cm < needs {
			were++
		}
		tries++
		off += math.Abs(float64(all[len(all)-1].Cm - levels[day+2].Cm))
	}
	t.Logf("15 cm less two days after the last sure level: %.1f of 100, and the quote says %.1f. The forecast is wrong by %.0f cm on average", 100*were/tries, 100*said/tries, off/tries)
	if math.Abs(said-were)/tries > 0.05 || off/tries > 35 {
		t.Error("players are told something wrong")
	}
	for _, tc := range []struct {
		season     Season
		from, to   int // the middle
		more, less int // of 100 days, at least: 30 cm two days later
	}{{Spring, 250, 290, 20, 20}, {Summer, 170, 205, 15, 20}, {Autumn, 215, 250, 18, 20}, {Winter, 170, 200, 0, 0}} {
		var l []int
		more, less, whys := 0, 0, map[WaterWhy]int{}
		for i := range n - 2 {
			if days[i].Season == tc.season {
				l = append(l, levels[i].Cm)
				whys[levels[i].Why]++
				if levels[i+2].Cm >= levels[i].Cm+30 {
					more++
				} else if levels[i+2].Cm <= levels[i].Cm-30 {
					less++
				}
			}
		}
		slices.Sort(l)
		more, less = 100*more/len(l), 100*less/len(l)
		middle := l[len(l)/2]
		t.Logf("%s: %d cm in the middle, from %d to %d on 90 of 100 days. Two days later, it is 30 cm more on %d of 100 days and 30 cm less on %d. %v", tc.season, middle, l[len(l)/20], l[len(l)*19/20], more, less, whys)
		if middle < tc.from || middle > tc.to || more < tc.more || less < tc.less {
			t.Error("the river is not as it should be")
		}
		if l[0] < int(elbe.LeastCm) || l[len(l)-1] > int(elbe.MostCm) {
			t.Error("too low or too high")
		}
	}
}

func TestWhyTheWaterChanges(t *testing.T) {
	still := slices.Repeat([]WaterDay{{Season: Spring}}, 10)
	for _, tc := range []struct {
		name string
		then []WaterDay
		want WaterLevel
	}{
		{"nothing", nil, WaterLevel{200, 0, WaterSame}},
		{"rain", []WaterDay{{Season: Spring, Rain: 0.5}}, WaterLevel{270, 70, WaterRain}},
		{"melting snow", []WaterDay{{Season: Spring, Rain: 0.1, Melted: 0.4}}, WaterLevel{274, 74, WaterSnow}},
		{"after the rain", []WaterDay{{Season: Spring, Rain: 0.5}, {Season: Spring}}, WaterLevel{249, -21, WaterUsual}},
		{"a drought", []WaterDay{{Season: Spring, IsDry: true}}, WaterLevel{188, -12, WaterDrought}},
		{"less rain than before", []WaterDay{{Season: Spring, Rain: 1}, {Season: Spring, Rain: 0.1}}, WaterLevel{312, -28, WaterUsual}},
		{"after a drought", append(slices.Repeat([]WaterDay{{Season: Spring, IsDry: true}}, 20), WaterDay{Season: Spring}), WaterLevel{172, 12, WaterUsual}},
	} {
		list := elbe.WaterAfter(append(slices.Clone(still), tc.then...))
		if got := list[len(list)-1]; got != tc.want {
			t.Errorf("%s: %+v, want %+v", tc.name, got, tc.want)
		}
	}
}

func TestHowDeepABoatIsLoaded(t *testing.T) {
	w := &elbe
	for _, tc := range []struct {
		cm       int
		name     string
		most     float64
		down, up float64 // hours
	}{{130, "low", 300, 25, 28}, {180, "normal", 600, 24, 29}, {230, "normal", 900, 23, 31}, {285, "normal", 1_230, 22, 33}, {330, "high", 1_500, 21, 34}} {
		down, up := 275.561/w.Speed(tc.cm, true), 275.561/w.Speed(tc.cm, false)
		if elbe.WaterName(tc.cm) != tc.name || w.Most(tc.cm) != tc.most || w.Needs(tc.most) != tc.cm || w.Needs(tc.most+1) != tc.cm+1 || math.Abs(down-tc.down) > 0.5 || math.Abs(up-tc.up) > 0.5 {
			t.Errorf("%d cm: %s, %.0f t, %.1f hours down and %.1f up, want %+v", tc.cm, elbe.WaterName(tc.cm), w.Most(tc.cm), down, up, tc)
		}
	}
	if w.Lighten(610, 180) != 200*Euro || w.Lighten(780, 180) != 360*Euro {
		t.Errorf("a second boat costs %d for 10 tonnes and %d for 180", w.Lighten(610, 180), w.Lighten(780, 180))
	}
	// The easy order fits also at the lowest water.
	if heaviest := float64(Boat.Orders.EasyLoads) * Boat.Orders.EasyTonnes; heaviest > w.Most(int(elbe.LeastCm)) {
		t.Errorf("an easy order has %.0f t, and %.0f are possible", heaviest, w.Most(int(elbe.LeastCm)))
	}
}
