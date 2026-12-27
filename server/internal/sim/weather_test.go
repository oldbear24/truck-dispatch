package sim

import (
	"math"
	"math/rand/v2"
	"testing"
)

var climates = map[string]Climate{"usual": {0, 1, 1}, "sea": {0, 0.85, 1.7}, "inland": {0.5, 1.15, 0.7}}

const manyDays = 300 * 4 * DaysInSeason

// observe follows the weather of a climate for many years.
func observe(rng *rand.Rand, c Climate, isDry bool, see func(d Date, before, w Weather)) {
	w := c.Typical(DateOf(0))
	for day := range manyDays {
		before := w
		w = c.Next(rng, DateOf(day), before, isDry)
		see(DateOf(day), before, w)
	}
}

func TestWeatherFitsItself(t *testing.T) {
	for name, c := range climates {
		for _, isDry := range []bool{false, true} {
			observe(rand.New(rand.NewPCG(1, 2)), c, isDry, func(d Date, before, w Weather) {
				r := ruleOf(w.Sky)
				for _, v := range []float64{w.Snow, w.Snowfall, w.Rain, w.Fog} {
					if v < 0 || v > 1 || v != hundredths(v) {
						t.Fatalf("%s, %+v: %+v is off the scale", name, d, w)
					}
				}
				if w.Temperature < r.from || w.Temperature > r.to ||
					(w.Rain > 0) != (w.Sky == Rain || w.Sky == Storm) || (w.Snowfall > 0) != (w.Sky == Snow) || (w.Fog > 0) != (w.Sky == Fog) ||
					isDry && w.Rain+w.Snowfall > 0 || w.Snow > before.Snow && w.Sky != Snow || w.Snow < before.Snow && w.Temperature <= 0 && w.Rain == 0 {
					t.Fatalf("%s, %+v: %+v after %+v, dry: %v", name, d, w, before, isDry)
				}
			})
		}
	}
}

func TestSeasonsAreClearlyDifferent(t *testing.T) {
	for name, c := range climates {
		n := map[Season]float64{}
		warmth, hot, cold, wet, white, storms := map[Season]float64{}, map[Season]float64{}, map[Season]float64{}, map[Season]float64{}, map[Season]float64{}, map[Season]float64{}
		same, jump, big := 0.0, 0.0, 0.0
		is := func(m map[Season]float64, s Season, yes bool) {
			if yes {
				m[s]++
			}
		}
		observe(rand.New(rand.NewPCG(3, 4)), c, false, func(d Date, before, w Weather) {
			s := d.Season
			n[s]++
			warmth[s] += float64(w.Temperature)
			is(hot, s, w.Sky == Heat)
			is(cold, s, w.Sky == Snow || w.Sky == Frost)
			is(wet, s, w.Sky == Rain || w.Sky == Fog)
			is(white, s, w.Snow > 0.05)
			is(storms, s, w.Sky == Storm)
			if w.Sky == before.Sky {
				same++
			}
			change := math.Abs(float64(w.Temperature - before.Temperature))
			jump += change / manyDays
			if change > 12 {
				big++
			}
		})
		share := func(m map[Season]float64, s Season) float64 { return m[s] / n[s] }
		if share(warmth, Summer) < share(warmth, Spring)+8 || share(warmth, Summer) < share(warmth, Autumn)+8 || share(warmth, Winter) > share(warmth, Autumn)-7 || share(warmth, Winter) > 2 {
			t.Errorf("%s: average temperatures %v", name, warmth)
		}
		if share(hot, Summer) < 0.08 || hot[Winter]+hot[Spring]+hot[Autumn] > 0 || share(cold, Winter) < 0.4 || cold[Summer] > 0 || share(cold, Spring) > 0.1 ||
			share(wet, Autumn) < 0.35 || share(storms, Autumn) < 0.03 || share(storms, Summer) < 0.03 {
			t.Errorf("%s: hot %v, cold %v, wet %v, storms %v of %v days", name, hot, cold, wet, storms, n)
		}
		if share(white, Winter) < 0.5 || white[Summer] > 0 || share(white, Autumn) > 0.05 {
			t.Errorf("%s: snow lies on %v of %v days", name, white, n)
		}
		// Neighbouring days are alike. With days that know nothing of each other,
		// about 20% would be the same.
		if same/manyDays < 0.4 || same/manyDays > 0.7 || jump > 3.5 || big/manyDays > 0.01 {
			t.Errorf("%s: %.0f%% of all days are like the one before, the temperature moves by %.1f degrees, and on %.1f%% of all days by more than 12",
				name, 100*same/manyDays, jump, 100*big/manyDays)
		}
	}
}

func TestSnowStaysAndMelts(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	c := climates["usual"]
	stayed, melted := 0, 0
	for range 500 {
		w := Weather{Sky: Frost, Temperature: -5, Snow: 0.5}
		for day := range 3 {
			w = c.Next(rng, Date{1, Winter, 13 + day}, w, true)
		}
		if w.Snow > 0.3 {
			stayed++
		}
		w = Weather{Sky: Clouds, Temperature: 12, Snow: 1}
		for day := range 6 {
			w = c.Next(rng, Date{1, Spring, 15 + day}, w, false)
		}
		if w.Snow == 0 {
			melted++
		}
	}
	if stayed < 450 || melted < 450 {
		t.Errorf("snow stays for three days in %d of 500 winters and is gone after six days in %d of 500 springs", stayed, melted)
	}
}

func TestForecastsAreRightAboutAsOftenAsPromised(t *testing.T) {
	for name, c := range climates {
		rng := rand.New(rand.NewPCG(7, 8))
		early, late := 0.0, 0.0
		// What can be seen of a forecast must not depend on whether it is right.
		var off [2]float64
		var wrongs [2]float64
		observe(rand.New(rand.NewPCG(9, 10)), c, false, func(d Date, before, w Weather) {
			two, one := c.Foretell(rng, d, before, w, false)
			for i, o := range []Outlook{two, one} {
				r := ruleOf(o.Sky)
				if o.Temperature < r.from || o.Temperature > r.to {
					t.Fatalf("%s, %+v: the forecast %+v is impossible, so everybody sees that it is wrong", name, d, o)
				}
				if o.Sky == w.Sky {
					if i == 0 {
						early++
					} else {
						late++
					}
				} else {
					wrongs[i]++
					off[i] += math.Abs(float64(o.Temperature) - c.usual(d) - r.warmer)
				}
			}
		})
		if early/manyDays < 0.58 || early/manyDays > 0.62 || late/manyDays < 0.88 || late/manyDays > 0.92 {
			t.Errorf("%s: %.3f of the early forecasts and %.3f of the late ones are right, want 0.6 and 0.9", name, early/manyDays, late/manyDays)
		}
		for i := range off {
			if mean := off[i] / wrongs[i]; mean > 4 {
				t.Errorf("%s: wrong forecasts are %.1f degrees away from what is usual, so they stand out", name, mean)
			}
		}
	}
}

// Whatever came before, there is always some weather.
func TestWeatherNeverRunsOut(t *testing.T) {
	rng := rand.New(rand.NewPCG(11, 12))
	for _, c := range []Climate{{40, 1, 1}, {-40, 1, 1}, {0, 3, 0}} {
		observe(rng, c, true, func(d Date, _, w Weather) {
			if w.Sky == "" {
				t.Fatalf("%+v has no weather", d)
			}
		})
	}
}
