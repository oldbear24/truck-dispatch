package sim_test

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// finnish are cities behind the sea, as long as the map of the game has none.
var finnish = []game.City{{ID: "helsinki", Lon: 24.94, Lat: 60.17}, {ID: "lahti", Lon: 25.66, Lat: 60.98}, {ID: "turku", Lon: 22.27, Lat: 60.45}, {ID: "tampere", Lon: 23.76, Lat: 61.50}, {ID: "jyvaskyla", Lon: 25.75, Lat: 62.24},
	{ID: "kuopio", Lon: 27.68, Lat: 62.89}, {ID: "vaasa", Lon: 21.62, Lat: 63.10}, {ID: "oulu", Lon: 25.47, Lat: 65.01}, {ID: "rovaniemi", Lon: 25.72, Lat: 66.50}}

// roadKm guesses how long the road is between two points.
func roadKm(aLon, aLat, bLon, bLat float64) float64 {
	return 1.25 * 111.2 * math.Hypot((aLon-bLon)*math.Cos((aLat+bLat)/2*math.Pi/180), aLat-bLat)
}

func driveFor(km float64) time.Duration { return time.Duration(km / 72 * float64(time.Hour)) }

// A load over the sea is worth about as much for each hour as a long one on land, for somebody who leaves at any time
// of the day. Whoever looks at the timetable first gets a little more.
func TestFerryIsNoTrapAndNoGoldMine(t *testing.T) {
	rng := rand.New(rand.NewPCG(12, 34))
	crew := sim.Crew{Model: sim.ModelByID("bozena"), Driver: sim.Usual, Trailer: sim.TrailerOf(sim.Curtain)}
	type sum struct{ profit, hours, trips, best float64 }
	earns := func(l sim.Leg, meters int64, departs time.Duration) (profit, hours float64, late bool) {
		l.Load, l.Unload = time.Hour, time.Hour
		o := sim.NewOffer(rng, sim.EURules, sim.Cargoes[rng.IntN(len(sim.Cargoes))], 1, meters, l)
		segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{ExtensionsLeft: 2}, l)
		costs := crew.CostOf(sim.StandardRates, meters, segments)
		if l.Sea != nil {
			costs.Ferry = l.Sea.Fare
		}
		took := segments[len(segments)-1].End
		return float64(o.Reward-costs.Total()) / float64(sim.Euro), took.Hours(), took > o.DueIn
	}
	for _, f := range sim.Ferries {
		near := slices.Clone(game.StartCities)
		slices.SortFunc(near, func(a, b game.StartCity) int {
			return int(roadKm(a.Lon, a.Lat, f.Ports[0].Lon, f.Ports[0].Lat) - roadKm(b.Lon, b.Lat, f.Ports[0].Lon, f.Ports[0].Lat))
		})
		far := slices.DeleteFunc(slices.Clone(near), func(c game.StartCity) bool { return !slices.Contains(f.Far[0], c.ID) })
		near = near[:f.Near[0]]
		var land, sea, planned, farther sum
		for range 20_000 {
			a, b := game.StartCities[rng.IntN(len(game.StartCities))], game.StartCities[rng.IntN(len(game.StartCities))]
			if km := roadKm(a.Lon, a.Lat, b.Lon, b.Lat); km > 600 && km < 1_400 {
				profit, hours, _ := earns(sim.Leg{Drive: driveFor(km)}, int64(km*1000), 0)
				land.profit, land.hours, land.trips = land.profit+profit, land.hours+hours, land.trips+1
			}
			from, to := near[rng.IntN(len(near))], finnish[rng.IntN(f.Near[1])]
			isFar := rng.IntN(3) == 0
			if isFar {
				from = far[rng.IntN(len(far))]
			}
			one, two := roadKm(from.Lon, from.Lat, f.Ports[0].Lon, f.Ports[0].Lat), roadKm(to.Lon, to.Lat, f.Ports[1].Lon, f.Ports[1].Lat)
			side := rng.IntN(2)
			if side == 1 {
				one, two = two, one
			}
			over := func(departs time.Duration) sim.Leg {
				at := driveFor(one)
				return sim.Leg{Drive: at + sim.Landed + driveFor(two), Sea: f.Crossing(side, at, departs, sim.Truck.Length(true))}
			}
			departs := time.Duration(rng.IntN(24*60)) * time.Minute
			profit, hours, isLate := earns(over(departs), int64((one+two)*1000), departs)
			if isLate {
				t.Fatalf("a load over the sea is late without any trouble")
			}
			if isFar {
				farther.profit, farther.hours, farther.trips = farther.profit+profit, farther.hours+hours, farther.trips+1
				continue
			}
			sea.profit, sea.hours, sea.trips = sea.profit+profit, sea.hours+hours, sea.trips+1
			// Somebody who takes another load first, or comes later, so that he waits only two hours in the port.
			segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{ExtensionsLeft: 2}, over(departs))
			for _, s := range segments {
				if s.Kind == sim.Harbour {
					hours -= max((s.End - s.Start - 210*time.Minute).Hours(), 0)
				}
			}
			planned.profit, planned.hours, planned.trips = planned.profit+profit, planned.hours+hours, planned.trips+1
		}
		for _, x := range []struct {
			name string
			sum
		}{{"600 to 1,400 km on land", land}, {"from near the port, at any time", sea}, {"the same, by the timetable", planned}, {"from far away, at any time", farther}} {
			t.Logf("%s: %-32s %4.0f EUR in %3.0f h, %.1f EUR an hour", f.Name, x.name, x.profit/x.trips, x.hours/x.trips, x.profit/x.hours)
			if got := x.profit / x.hours / (land.profit / land.hours); got < 0.85 || got > 1.15 {
				t.Errorf("%s, %s: an hour brings %.0f%% of an hour of long trips on land, want about as much", f.Name, x.name, 100*got)
			}
		}
	}
}
