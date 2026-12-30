package sim_test

import (
	"math/rand/v2"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The real ways of a van to the sights, from the main place of the city.
var sightWays = map[string]struct{ km, minutes float64 }{
	"grossglockner": {149, 116}, "hallstatt": {89, 59}, "bastei": {43, 43}, "koenigsstuhl": {61, 47},
	"adrspach": {77, 72}, "snezka": {68, 54}, "strbske-pleso": {30, 22}, "ksiaz": {80, 79},
	"koenigssee": {40, 31}, "cesky-krumlov": {34, 22}, "neuschwanstein": {130, 88},
}

// A load for a sight is worth it, but nobody gets rich with it. A good errand is the best one
// of those that wait in a city, and after it the next one waits where the van is. From a sight,
// it has to drive back first.
func TestSightsPayLikeAGoodErrand(t *testing.T) {
	perHour := func(km float64, work sim.Leg, reward sim.Money, back bool) float64 {
		meters := int64(km * 1000)
		legs := []sim.Leg{work}
		if back {
			meters, legs = 2*meters, append(legs, sim.Leg{Drive: work.Drive})
		}
		segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, legs...)
		profit := reward - sim.CostOf(sim.Van.Rates(sim.StandardRates), meters, segments).Total()
		return float64(profit) / float64(sim.Euro) / segments[len(segments)-1].End.Hours()
	}
	work := func(minutes float64) sim.Leg {
		return sim.Leg{Load: sim.Van.Handling, Drive: time.Duration(minutes * float64(time.Minute)), Unload: sim.Van.Handling}
	}
	rng := rand.New(rand.NewPCG(31, 1))
	const n = 4_000
	var usual, good float64
	for range n {
		var best float64
		for range sim.Errands {
			minutes := 20 + 60*rng.Float64()
			km, leg := (minutes-5)/0.98, work(minutes) // see vanRoad
			o := sim.Van.NewOffer(rng, sim.EURules, sim.SmallCargoes[rng.IntN(len(sim.SmallCargoes))], 1, int64(km*1000), leg)
			earns := perHour(km, leg, o.Reward, false)
			usual += earns / n / sim.Errands
			best = max(best, earns)
		}
		good += best / n
	}
	t.Logf("an errand earns %.1f EUR an hour, and a good one %.1f", usual, good)
	for _, p := range places.Sights() {
		w := sightWays[p.ID]
		var sum, most float64
		var least, highest sim.Money
		for i := range n {
			o := sim.NewSightOffer(rng, sim.EURules, 1, int64(w.km*1000), work(w.minutes))
			earns := perHour(w.km, work(w.minutes), o.Reward, true)
			sum, most, highest = sum+earns/n, max(most, earns), max(highest, o.Reward)
			if i == 0 || o.Reward < least {
				least = o.Reward
			}
			if o.OpenFor != sim.SightLoadStays || o.DueIn < o.OpenFor+time.Duration(w.minutes)*time.Minute || o.Cargo != "special" || o.Tonnes < 0.05 || o.Tonnes > 0.5 {
				t.Fatalf("%s: %+v", p.ID, o)
			}
		}
		t.Logf("%-14s %3.0f km: %3d to %3d EUR, %.1f EUR an hour with the way back, %.1f at most", p.ID, w.km, least/sim.Euro, highest/sim.Euro, sum, most)
		// What a usual load pays for the way there and back, with a cargo that pays well.
		if both := sim.Money((2*w.km*55 + 3_000) * 1.15); sum < usual || sum > good || most > 1.25*good || highest > both*5/4 {
			t.Errorf("%s earns %.1f EUR an hour, and %.1f at most", p.ID, sum, most)
		}
	}
}

func TestSightLoadsComeNowAndThen(t *testing.T) {
	rng := rand.New(rand.NewPCG(31, 2))
	const day = 24 * time.Hour
	for range 1_000 {
		if d := sim.NextSightLoad(rng, false); d < 4*day || d > 8*day {
			t.Fatalf("the next one after %v", d)
		}
		if d := sim.NextSightLoad(rng, true); d < 0 || d > 2*day {
			t.Fatalf("the first one after %v", d)
		}
	}
}
