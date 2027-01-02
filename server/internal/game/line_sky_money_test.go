package game

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// airWay is the way of planes with the weather of its regions, in one direction.
type airWay struct {
	line      line
	from, to  string
	elsewhere string // the airport beside it
	list      []stretch
}

func (w airWay) meters() float64 { return float64(w.line.way.Meters) }
func (w airWay) course() float64 { return course(w.line.position(w.from), w.line.position(w.to)) }

// airWays are those of all lines, always both directions after each other.
func airWays() (list []airWay) {
	g := &Game{atlas: atlas{}}
	for _, c := range StartCities {
		g.atlas[c.ID] = &town{name: c.Name, lon: c.Lon, lat: c.Lat}
	}
	for _, l := range allLines {
		if l.kind.Air == nil {
			continue
		}
		for i := range 2 {
			from, to := l.stops[i], l.stops[1-i]
			list = append(list, airWay{l, from, to, l.alternate.ID, g.stretches(l, from, to, float64(l.way.Meters))})
		}
	}
	return list
}

// flights are some days of a way with the weather that the game deals, and a flight at any hour. Nobody takes off on the
// day of a storm.
func (w airWay) flights(days int, do func(pieces []sim.AirPiece)) {
	rng := rand.New(rand.NewPCG(uint64(len(w.list)), 6))
	now, climates := make([]sim.Weather, len(w.list)), make([]sim.Climate, len(w.list))
	for i, x := range w.list {
		climates[i] = Regions[slices.IndexFunc(Regions, func(r Region) bool { return r.ID == x.region })].climate
		now[i] = climates[i].Typical(sim.DateOf(0))
	}
	for day := range days {
		for i, c := range climates {
			now[i] = c.Next(rng, sim.DateOf(day), now[i], false)
		}
		luck, hour := sim.AirLuck{rng.Float64(), rng.Float64()}, time.Duration(rng.Float64()*24*float64(time.Hour))
		if now[0].Sky == sim.Storm {
			continue
		}
		var pieces []sim.AirPiece
		for i, x := range now {
			pieces = append(pieces, sim.AirPiece{Meters: w.list[i].to - w.list[i].from, Air: sim.AirDay{Kind: x.Sky, Season: sim.DateOf(day).Season, Luck: luck}.At(hour), Degrees: x.Temperature, Ends: i == 0 || i == len(now)-1})
		}
		do(pieces)
	}
}

// costs are EUR for the energy and the ice of a flight.
func (w airWay) costs(k sim.LineKind, pieces []sim.AirPiece, m sim.WayMode) float64 {
	a := *k.Air
	f := a.Fly(pieces, m.High, w.course())
	a.UpAndDown += m.Climbs
	kg, _ := f.Fuel(a, w.meters(), straight(w.line.position(w.to), w.line.position(w.elsewhere)), m.Energy)
	return (float64(k.Machine.Energy.Price)/100*float64(kg) + float64(f.Price(a))) / float64(sim.Euro)
}

// Each line goes through the regions that one knows from the map, without a gap.
func TestRegionsOnTheWayOfAPlane(t *testing.T) {
	want := map[string][]string{"air": {"bohemia", "moravia", "danube"}, "air-2": {"plain", "saxony", "bohemia", "upperdanube", "bavaria"}, "air-3": {"saxony", "bohemia", "moravia", "danube"}, "air-4": {"southfinland", "lakeland", "ostrobothnia", "lapland"}}
	for i, w := range airWays() {
		var regions []string
		at := 0.0
		for _, x := range w.list {
			if x.from != at || x.to-x.from < shortestAir {
				t.Errorf("%s from %s: %+v begins at %v", w.line.id, w.from, x, at)
			}
			regions, at = append(regions, x.region), x.to
		}
		if i%2 == 1 {
			slices.Reverse(regions)
		}
		if at != w.meters() || !slices.Equal(regions, want[w.line.id]) {
			t.Errorf("%s from %s goes %v m through %v", w.line.id, w.from, at, regions)
		}
	}
}

// Each of the three heights is the best one on some days, for each plane on each line, and it pays a little to choose. No
// height is the best one nearly always. Everything else would be no choice.
func TestEachHeightIsTheBestOneSometimes(t *testing.T) {
	const days, most = 3_000, 70
	ways := airWays()
	for i := 0; i < len(ways); i += 2 {
		for _, model := range []string{"air_0", "air_1", "air_2"} {
			n, best, usual, chosen, calm := 0, [3]int{}, 0.0, 0.0, 0.0
			for _, w := range ways[i : i+2] {
				k := w.line.kind.With(model)
				w.flights(days, func(pieces []sim.AirPiece) {
					var costs [3]float64
					for j, m := range k.Way.Modes {
						costs[j] = w.costs(k, pieces, m)
					}
					least := slices.Min(costs[:])
					best[slices.Index(costs[:], least)]++
					n, usual, chosen, calm = n+1, usual+costs[1], chosen+least, calm+w.costs(k, nil, k.Way.Modes[1])
				})
			}
			share := func(x int) float64 { return 100 * float64(x) / float64(n) }
			text := fmt.Sprintf("%-5s %s: best low %.0f%%, usual %.0f%%, high %.0f%%. Energy and ice EUR %.0f, %.0f in calm air, and with the best height %.0f less", ways[i].line.id, model, share(best[0]), share(best[1]), share(best[2]), usual/float64(n), calm/float64(n), (usual-chosen)/float64(n))
			t.Log(text)
			// The climb to the high one is paid once, and the lower use of fuel up there counts for the whole way. So on a
			// long flight, it wins more often, and the low one less. Real long flights go high for the same reason.
			least := 10.0
			if ways[i].meters() > 600_000 {
				least = 5
			}
			if share(slices.Min(best[:])) < least || share(slices.Max(best[:])) > most {
				t.Errorf("one height hardly ever is the best, or nearly always: %s", text)
			}
		}
	}
}

// Whoever buys a plane can use it: the air alone hardly ever keeps one on the ground, in any size and on all lines. The
// flight to Munich needs much fuel, because Leipzig is far from there.
func TestPlanesFlyAgainstTheWind(t *testing.T) {
	for _, w := range airWays() {
		for _, m := range append(slices.Clone(sim.Plane.Models), sim.Plane.Old()) {
			k, stays, days, sum := w.line.kind.With(m.ID), 0, 0, 0.0
			w.flights(2_000, func(pieces []sim.AirPiece) {
				room := 0.0
				for _, mode := range k.Way.Modes {
					a := *k.Air
					f := a.Fly(pieces, mode.High, w.course())
					a.UpAndDown += mode.Climbs
					if fly, reserve := f.Fuel(a, w.meters(), straight(w.line.position(w.to), w.line.position(w.elsewhere)), mode.Energy); fly+reserve <= a.TankKg {
						room = max(room, a.MostTonnes-a.EmptyTonnes-float64(fly+reserve)/1000)
					}
				}
				days++
				if sum += room; room <= 0.3 {
					stays++
				}
			})
			if stays*200 > days {
				t.Errorf("%s from %s: %s stays on %d of %d days because of the wind", w.line.id, w.from, m.ID, stays, days)
			}
			t.Logf("%s from %s: %-7s stays on %d of %d days, and has room for %.2f t", w.line.id, w.from, m.ID, stays, days, sum/float64(days))
		}
	}
}
