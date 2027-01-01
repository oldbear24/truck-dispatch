package sim

import (
	"math/rand/v2"
	"testing"
	"time"
)

func TestStopsOfATrain(t *testing.T) {
	sum := map[string]time.Duration{}
	days := 0
	for n := range uint64(2000) {
		works, has := trainWay.WorksOn(rand.New(rand.NewPCG(n, 1)))
		if works.Takes < 45*time.Minute || works.Takes > 90*time.Minute {
			t.Fatalf("works for %v", works.Takes)
		}
		if has {
			days++
		}
		for _, m := range trainWay.Modes {
			for _, hour := range []int{0, 6, 12, 18} {
				list := trainWay.RailStays(rand.New(rand.NewPCG(n, 2)), hour, m, nil, Clear)
				for i, s := range list {
					sum[m.ID] += s.Takes
					if i > 0 && s.Spot.Meters <= list[i-1].Spot.Meters {
						t.Fatalf("the stops are not in their order: %+v", list)
					}
				}
			}
		}
	}
	if days < 400 || days > 600 {
		t.Errorf("works on %d of 2000 days", days)
	}
	if each := sum[UsualMode] / 8000; sum["express"] != 0 || each != 45*time.Minute || sum["goods"]/8000 != 90*time.Minute {
		t.Errorf("a usual train waits for %v, all = %v", each, sum)
	}
	if list := trainWay.RailStays(rand.New(rand.NewPCG(1, 2)), 0, trainWay.Modes[0], &Stay{Kind: StayWorks, Spot: trainWay.Spots[3], Takes: time.Hour}, Snow); len(list) != 2 || list[0].Kind != StaySnow || list[1].Kind != StayWorks {
		t.Errorf("an express train in the snow stops for %+v", list)
	}
}

// To Vienna, the wind helps on most days, and back it hinders just as much.
func TestWindBetweenPragueAndVienna(t *testing.T) {
	helps, sum := 0, 0.0
	for n := range uint64(1000) {
		there, back := planeWay.TailWind(rand.New(rand.NewPCG(n, 1)), Clouds, 140), planeWay.TailWind(rand.New(rand.NewPCG(n, 1)), Clouds, 320)
		if d := there + back; d > 1e-9 || d < -1e-9 {
			t.Fatalf("%.1f km/h there and %.1f back", there, back)
		}
		if sum += there; there > 0 {
			helps++
		}
	}
	if helps < 700 || sum/1000 < 20 || sum/1000 > 40 {
		t.Errorf("it helps on %d of 1000 days, by %.0f km/h on average", helps, sum/1000)
	}
}

func TestStopsOfABoat(t *testing.T) {
	at := func(h int) func(WaySpot) int { return func(WaySpot) int { return h } }
	sum := time.Duration(0)
	for n := range uint64(1000) {
		for _, s := range boatWay.RiverStays(rand.New(rand.NewPCG(n, 1)), at(12), 250, true) {
			if sum += s.Takes; s.Kind != StayOncoming || s.Takes > 30*time.Minute {
				t.Fatalf("stop = %+v", s)
			}
		}
		if list := boatWay.RiverStays(rand.New(rand.NewPCG(n, 1)), at(23), 350, false); len(list) != 0 {
			t.Fatalf("at night = %+v", list)
		}
	}
	if each := sum / 1000; each < 40*time.Minute || each > 90*time.Minute {
		t.Errorf("by day, a boat waits for %v", each)
	}
	if list := boatWay.RiverStays(rand.New(rand.NewPCG(1, 1)), at(23), 350, true); len(list) != 1 || list[0].Kind != StayBridge || list[0].Spot.Name != "Torgau" {
		t.Errorf("containers at high water = %+v", list)
	}
}

func TestStopsOfAPlane(t *testing.T) {
	at := WaySpot{Name: "Prague Airport"}
	for n := range uint64(200) {
		if list := planeWay.AirStays(rand.New(rand.NewPCG(n, 1)), 7, Frost, -5, at); len(list) != 2 || list[0].Kind != StayIce || list[0].Price != 180*Euro || list[1].Takes > 20*time.Minute {
			t.Fatalf("on a cold morning = %+v", list)
		}
		if list := planeWay.AirStays(rand.New(rand.NewPCG(n, 1)), 12, Clear, 20, at); len(list) > 1 || len(list) == 1 && list[0].Takes > 5*time.Minute {
			t.Fatalf("at noon = %+v", list)
		}
	}
}

// Somebody who thinks chooses the best way for each trip, somebody normal always the usual one, and
// somebody careless takes whatever comes. Thinking is worth a little, and nobody loses much without it.
func TestThreePlayersOnTheWay(t *testing.T) {
	type way struct {
		money Money
		takes time.Duration
	}
	for _, tc := range []struct {
		name  string
		left  Money         // for a trip without anything on its way
		takes time.Duration // from one trip to the next
		of    func(n uint64, m WayMode) way
		kind  LineKind
	}{
		{"train", 1_320 * Euro, 15 * time.Hour, func(n uint64, m WayMode) (w way) {
			w.money = -m.Price
			for _, s := range trainWay.RailStays(rand.New(rand.NewPCG(n, 2)), int(n%4)*6, m, nil, Clear) {
				w.takes += s.Takes
			}
			return w
		}, Train},
		{"plane", 775 * Euro, 4 * time.Hour, func(n uint64, m WayMode) way {
			a := *Plane.Air
			usual := a.Flight(291_047)
			sky := []Sky{Clear, Clouds, Rain, Storm, Clear, Clouds}[n%6]
			a.Kmh += planeWay.TailWind(rand.New(rand.NewPCG(n, 1)), sky, []float64{140, 320}[n%2]) * m.Wind
			a.UpAndDown += m.Climbs
			d := a.Flight(291_047)
			kg := d.Minutes()*a.KgPerMinute*m.Energy - usual.Minutes()*a.KgPerMinute
			return way{-Money(kg * float64(Plane.Machine.Energy.Price) / 100), d - usual}
		}, Plane},
		{"boat", 2_250 * Euro, 42 * time.Hour, func(n uint64, m WayMode) way {
			isDown, cm, tonnes := n%2 == 0, 180+int(n%7)*25, float64(n%4)*400 // it goes back empty now and then
			r := *Boat.Water
			usual := time.Duration(287.468 / r.Speed(cm, isDown) * float64(time.Hour))
			d := time.Duration(float64(usual) / m.Speed)
			e := Boat.Machine.Energy
			return way{e.Costs(e.Needs(287_468, tonnes, usual, 1), e.Price) - e.Costs(e.Needs(287_468, tonnes, d, m.Energy), e.Price), d - usual}
		}, Boat},
	} {
		sums, counts := make([]way, 3), map[string]int{}
		perHour := float64(tc.left) / tc.takes.Hours()
		for n := range uint64(3000) {
			worth := func(w way) float64 { return float64(w.money) - perHour*w.takes.Hours() }
			best, worst := tc.of(n, tc.kind.Way.Modes[0]), tc.of(n, tc.kind.Way.Modes[0])
			id := tc.kind.Way.Modes[0].ID
			for _, m := range tc.kind.Way.Modes {
				w := tc.of(n, m)
				if worth(w) > worth(best) {
					best, id = w, m.ID
				}
				if worth(w) < worth(worst) {
					worst = w
				}
				if m.ID == UsualMode {
					sums[1].money, sums[1].takes = sums[1].money+w.money, sums[1].takes+w.takes
				}
			}
			counts[id]++
			sums[0].money, sums[0].takes = sums[0].money+best.money, sums[0].takes+best.takes
			sums[2].money, sums[2].takes = sums[2].money+worst.money, sums[2].takes+worst.takes
		}
		var left []float64
		for i, who := range []string{"careful", "normal", "careless"} {
			money, takes := tc.left+sums[i].money/3000, tc.takes+sums[i].takes/3000
			left = append(left, float64(money)/100/takes.Hours())
			t.Logf("%s, %-8s EUR %d for a trip and %.0f for each hour of the game, and the way takes %.0f minutes", tc.name, who, money/Euro, left[i], (sums[i].takes / 3000).Minutes())
		}
		t.Logf("%s: the best choice is %v", tc.name, counts)
		if left[0] < left[1]*1.002 || left[0] > left[1]*1.10 || left[2] < left[1]*0.85 || left[2] >= left[1] {
			t.Errorf("%s: %.0f, %.0f and %.0f", tc.name, left[0], left[1], left[2])
		}
		for _, m := range tc.kind.Way.Modes {
			if counts[m.ID] < 150 {
				t.Errorf("%s: %s is the best one on only %d of 3000 trips", tc.name, m.ID, counts[m.ID])
			}
		}
	}
}
