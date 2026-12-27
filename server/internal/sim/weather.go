package sim

import (
	"math"
	"math/rand/v2"
	"slices"
)

// Sky is a kind of weather.
type Sky string

const (
	Clear  Sky = "clear"
	Clouds Sky = "clouds"
	Rain   Sky = "rain"
	Storm  Sky = "storm"
	Heat   Sky = "heat"
	Fog    Sky = "fog"
	Frost  Sky = "frost"
	Snow   Sky = "snow"
)

// Weather is one day in one region. All amounts go from 0 to 1. It changes
// neither driving times nor costs yet.
type Weather struct {
	Sky         Sky     `json:"kind"`
	Temperature int     `json:"temperature"` // at noon, in degrees Celsius
	Snow        float64 `json:"snow"`        // on the ground
	Snowfall    float64 `json:"snowfall"`
	Rain        float64 `json:"rain"`
	Fog         float64 `json:"fog"`
}

// Outlook is what people expect of a day. It does not say how sure they are,
// and nothing about it may show whether they are right.
type Outlook struct {
	Sky         Sky
	Temperature int
}

// Climate is how a region differs from the others.
type Climate struct {
	Warmth float64 // degrees more than elsewhere, over the whole year
	Swing  float64 // how much hotter the summer and colder the winter are, 1 is usual
	Wind   float64 // how much more often a storm comes, 1 is usual
}

type skyRule struct {
	sky        Sky
	often      [4]int  // by season
	warmer     float64 // than the usual temperature of the day
	from, to   int     // degrees at which it is possible
	isWet      bool    // never comes during a drought
	rain, snow [2]float64
	fog        [2]float64
}

var skies = []skyRule{
	{sky: Clear, often: [4]int{28, 38, 16, 9}, warmer: 2, from: 0, to: 27},
	{sky: Clouds, often: [4]int{26, 17, 26, 24}, warmer: -1, from: -6, to: 26},
	{sky: Rain, often: [4]int{27, 14, 25, 12}, warmer: -2, from: 2, to: 24, isWet: true, rain: [2]float64{0.3, 0.9}},
	{sky: Storm, often: [4]int{5, 10, 11, 4}, warmer: -2, from: 3, to: 28, isWet: true, rain: [2]float64{0.6, 1}},
	{sky: Heat, often: [4]int{0, 22, 0, 0}, warmer: 7, from: 28, to: 38},
	{sky: Fog, often: [4]int{10, 0, 18, 9}, warmer: -2, from: -4, to: 14, fog: [2]float64{0.4, 1}},
	{sky: Frost, often: [4]int{8, 0, 8, 26}, warmer: -4, from: -18, to: -1},
	{sky: Snow, often: [4]int{5, 0, 4, 25}, warmer: -2, from: -12, to: 1, isWet: true, snow: [2]float64{0.3, 1}},
}

func ruleOf(s Sky) skyRule {
	return skies[slices.IndexFunc(skies, func(r skyRule) bool { return r.sky == s })]
}

const (
	stays      = 0.4  // chance that a day is like the one before, but no storm lasts
	almost     = 3    // degrees that a kind of weather may be off and still come
	lasting    = 0.6  // how much of an unusual temperature is left on the next day
	unrest     = 2.0  // degrees, how much the temperature moves on its own
	freshSnow  = 0.4  // of the most, on a day with the heaviest snowfall
	thaw       = 0.07 // for every degree
	rainThaw   = 0.2
	hottestDay = 42 // of the game year, in the middle of summer
)

// usual returns the temperature that everybody expects of a day.
func (c Climate) usual(d Date) float64 {
	day := slices.Index(Seasons, d.Season)*DaysInSeason + d.Day - 1
	year := float64(len(Seasons) * DaysInSeason)
	return 10 + c.Warmth + 12*c.Swing*math.Cos(2*math.Pi*(float64(day)-hottestDay)/year)
}

// Typical returns a day to begin with, when nobody knows what came before.
func (c Climate) Typical(d Date) Weather {
	return Weather{Sky: Clouds, Temperature: int(math.Round(c.usual(d))) - 1}
}

// Next returns the weather of a day from that of the day before, so that it does
// not jump. While it is dry, there is no rain.
func (c Climate) Next(rng *rand.Rand, d Date, before Weather, isDry bool) Weather {
	// What was unusual about yesterday, without what its kind of weather explains.
	unusual := float64(before.Temperature) - ruleOf(before.Sky).warmer - c.usual(d)
	base := c.usual(d) + lasting*max(-6, min(unusual, 6)) + unrest*rng.NormFloat64()

	season := slices.Index(Seasons, d.Season)
	often := func(i int) int {
		r := skies[i]
		t := base + r.warmer
		if t < float64(r.from-almost) || t > float64(r.to+almost) || isDry && r.isWet {
			return 0
		}
		if r.sky == Storm {
			return int(math.Round(10 * c.Wind * float64(r.often[season])))
		}
		return 10 * r.often[season]
	}
	r := ruleOf(Clouds) // if nothing else is possible
	possible, same := 0, false
	for i := range skies {
		possible += often(i)
		same = same || skies[i].sky == before.Sky && often(i) > 0
	}
	if same && before.Sky != Storm && rng.Float64() < stays {
		r = ruleOf(before.Sky)
	} else if possible > 0 {
		r = skies[pick(rng, len(skies), often)]
	}
	amount := func(between [2]float64) float64 {
		return hundredths(between[0] + rng.Float64()*(between[1]-between[0]))
	}
	w := Weather{Sky: r.sky, Temperature: max(r.from, min(int(math.Round(base+r.warmer)), r.to)),
		Rain: amount(r.rain), Snowfall: amount(r.snow), Fog: amount(r.fog)}
	melts := thaw*max(float64(w.Temperature), 0) + rainThaw*w.Rain
	w.Snow = hundredths(max(0, min(before.Snow+freshSnow*w.Snowfall-melts, 1)))
	return w
}

func hundredths(v float64) float64 { return math.Round(v*100) / 100 }

const (
	sureTomorrow = 0.9 // that a forecast for the next day is right
	sureLater    = 0.6 // the same for the day after it
)

// Foretell returns the forecasts of a day: the one that people read two days
// before, and the one of the day before. A wrong one is weather that could have
// come just as well, so nobody can see that it is wrong.
func (c Climate) Foretell(rng *rand.Rand, d Date, before, real Weather, isDry bool) (early, late Outlook) {
	tell := func(sure float64, off int) Outlook {
		w := real
		if rng.Float64() >= sure {
			for range 50 { // almost always one is enough
				if other := c.Next(rng, d, before, isDry); other.Sky != real.Sky {
					w = other
					break
				}
			}
		}
		r := ruleOf(w.Sky)
		return Outlook{w.Sky, max(r.from, min(w.Temperature+rng.IntN(2*off+1)-off, r.to))}
	}
	return tell(sureLater, 2), tell(sureTomorrow, 1)
}
