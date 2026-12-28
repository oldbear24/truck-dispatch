package sim

import (
	"math"
	"reflect"
	"slices"
	"testing"
	"time"
)

func TestDateFollowsFromTheDay(t *testing.T) {
	for day, want := range map[int]Date{
		0: {1, Spring, 1}, 27: {1, Spring, 28}, 28: {1, Summer, 1}, 83: {1, Autumn, 28}, 84: {1, Winter, 1}, 111: {1, Winter, 28}, 112: {2, Spring, 1}, 1000: {9, Winter, 21},
	} {
		if got := DateOf(day); got != want {
			t.Errorf("day %d is %+v, want %+v", day, got, want)
		}
	}
	var lights []Date
	for day := range 224 {
		if d := DateOf(day); d.IsChristmas() {
			lights = append(lights, d)
		}
	}
	if len(lights) != 16 || lights[0] != (Date{1, Winter, 3}) || lights[7] != (Date{1, Winter, 10}) {
		t.Errorf("the lights are on at %+v", lights)
	}
}

func TestDaysChangeAtMidnightOfTheGame(t *testing.T) {
	prague, err := time.LoadLocation("Europe/Prague")
	if err != nil {
		prague = time.FixedZone("CET", 3600)
	}
	for _, c := range []Clock{
		{time.Date(2026, 12, 27, 21, 13, 5, 123e6, time.UTC), DefaultSpeed},
		{time.Date(2026, 12, 28, 0, 30, 0, 0, prague), DefaultSpeed}, // the game counts in UTC, whatever the server does
		{time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC), DefaultSpeed},
		{time.Date(2027, 3, 28, 1, 59, 59, 999e6, time.UTC), 7},
		{time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC), 1},
	} {
		if got := c.Day(c.Epoch); got != 0 {
			t.Errorf("a world begins on day %d", got)
		}
		for _, day := range []int{1, 2, 28, 112, 5_000} {
			start := c.DayStart(day)
			if game := c.Game(start).UTC(); game.Hour() != 0 || game.Minute() != 0 || c.Day(start) != day || c.Day(start.Add(-time.Millisecond)) != day-1 {
				t.Errorf("speed %v: day %d begins at %v in the game, and it is day %d and just before day %d", c.Speed, day, game, c.Day(start), c.Day(start.Add(-time.Millisecond)))
			}
			if start.Nanosecond()%1e6 != 0 {
				t.Errorf("day %d begins at %v, want whole milliseconds", day, start)
			}
		}
	}
}

func TestSeasonsChangeWhatACitySends(t *testing.T) {
	sends, seasonal := []string{"timber", "food", "parcels"}, []string{"plants", "salt"}
	salt := CargoByID("salt").Pay
	list := func(s Season) (got map[string]int) {
		got = map[string]int{}
		for _, g := range s.Goods(sends, seasonal) {
			got[g.ID] = g.Often
		}
		return got
	}
	for s, want := range map[Season]map[string]int{
		"":     {"timber": 3, "food": 2, "parcels": 1},
		Spring: {"timber": 6, "food": 2, "parcels": 1, "plants": 3},
		Summer: {"timber": 3, "food": 2, "parcels": 2},
		Autumn: {"timber": 3, "food": 2, "parcels": 1},
		Winter: {"timber": 3, "food": 4, "parcels": 2, "salt": 3},
	} {
		if got := list(s); !reflect.DeepEqual(got, want) {
			t.Errorf("in %q: %v, want %v", s, got, want)
		}
		for _, g := range s.Goods(sends, seasonal) {
			usual := CargoByID(g.ID)
			if more := g.Pay > usual.Pay; more != slices.Contains(s.Wanted(), g.ID) || math.Abs(g.Pay/usual.Pay-1) > 0.15 {
				t.Errorf("in %q, %s pays %.3f instead of %.3f", s, g.ID, g.Pay, usual.Pay)
			}
		}
	}
	if got := Winter.Goods([]string{"salt"}, []string{"salt"}); len(got) != 1 {
		t.Errorf("a city that always sends salt has it twice: %+v", got)
	}
	if CargoByID("salt").Pay != salt {
		t.Error("asking for the pay of a season must not change the cargo")
	}
}

func TestEverySeasonalCargoHasASeason(t *testing.T) {
	seen := map[string]int{}
	for _, s := range Seasons {
		if normal, _ := Split(s.Wanted()); len(s.Wanted()) < 3 || len(s.Wanted()) > 4 || len(normal) < 2 {
			t.Errorf("%s wants %v", s, s.Wanted())
		}
		for _, id := range s.Wanted() {
			seen[id]++
			if !slices.ContainsFunc(Truck.Cargoes, func(c Cargo) bool { return c.ID == id }) {
				t.Errorf("%s wants %s, which no truck carries", s, id)
			}
		}
	}
	for _, c := range SeasonalCargoes {
		if seen[c.ID] != 1 {
			t.Errorf("%s is wanted in %d seasons", c.ID, seen[c.ID])
		}
		if slices.ContainsFunc(Cargoes, func(o Cargo) bool { return o.ID == c.ID }) {
			t.Errorf("%s is there twice", c.ID)
		}
	}
	Spring.Wanted()[0] = "nonsense"
	if Spring.Wanted()[0] == "nonsense" {
		t.Error("somebody can change what a season wants")
	}
}
