package sim

import (
	"math/rand/v2"
	"testing"
	"time"
)

func TestStopsOfATrain(t *testing.T) {
	days := 0
	for n := range uint64(2000) {
		works, has := trainWay.WorksOn(rand.New(rand.NewPCG(n, 1)))
		if works.Takes < 45*time.Minute || works.Takes > 90*time.Minute {
			t.Fatalf("works for %v", works.Takes)
		}
		if has {
			days++
		}
	}
	if days < 400 || days > 600 {
		t.Errorf("works on %d of 2000 days", days)
	}
	if list := trainWay.RailStays(&Stay{Kind: StayWorks, Spot: trainWay.Spots[3], Takes: time.Hour}, Snow); len(list) != 2 || list[0].Kind != StaySnow || list[1].Kind != StayWorks {
		t.Errorf("a train in the snow stops for %+v", list)
	}
	if list := trainWay.RailStays(nil, Clear); len(list) != 0 {
		t.Errorf("on a quiet day, a train stops for %+v", list)
	}
}

// To Vienna, the wind helps on most days, and back it hinders just as much.
func TestWindBetweenPragueAndVienna(t *testing.T) {
	helps, sum := 0, 0.0
	for n := range uint64(1000) {
		rng := rand.New(rand.NewPCG(n, 1))
		wind := AirDay{Kind: Clouds, Season: Autumn, Luck: AirLuck{rng.Float64(), rng.Float64()}}.At(12 * time.Hour).Wind(MiddleHeight)
		there, back := wind.Along(140), wind.Along(320)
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
	if elbe.NeedsWater(elbe.BridgeCm, true) || !elbe.NeedsWater(elbe.BridgeCm+1, true) || elbe.NeedsWater(elbe.BridgeCm+1, false) {
		t.Error("the bridge has another height")
	}
	nobody := func(Slot) *Who { return nil }
	run := Run{Starts: day, Moves: 24 * time.Hour, Meters: riverMeters, From: riverStops[0], To: riverStops[1], Loads: Boat.Closes, Unload: Boat.Unload}
	if f := boatWay.PlanRiver(run, RiverStops{Bridge: true}, nobody); !f.IsOk || len(f.Stays) != 1 || f.Stays[0].Kind != StayBridge || f.Stays[0].Spot.Name != "Torgau" || f.Stays[0].Takes != bridgeTakes {
		t.Errorf("containers at high water, alone on the river = %+v", f.Stays)
	}
}

func TestStopsOfAPlane(t *testing.T) {
	at := WaySpot{Name: "prague-airport"}
	if s := planeWay.AirStays(Frost, -5, at); s == nil || s.Kind != StayIce || s.Price != 180*Euro || s.Takes != 20*time.Minute {
		t.Errorf("on a cold morning = %+v", s)
	}
	if s := planeWay.AirStays(Clear, 20, at); s != nil {
		t.Errorf("at noon = %+v", s)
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
			trains, taken := othersFor(int(n/4) + 1)
			run := Run{Starts: Moment(n/4+1)*day + Moment(n%4)*Moment(6*time.Hour), Moves: takes(railMeters, 70), Meters: railMeters, From: railStops[0], To: railStops[1], Loads: Train.Closes, Unload: Train.Unload}
			f := trainWay.PlanRail(run, trains, m, nil, taken)
			if w.takes = f.waited; !f.IsOk {
				w.takes = 6 * time.Hour // the next one
			}
			return w
		}, Train},
		{"plane", 775 * Euro, 4 * time.Hour, func(n uint64, m WayMode) way {
			a, rng := *Plane.Air, rand.New(rand.NewPCG(n, 1))
			usual, sky := a.Flight(291_047), []Sky{Clear, Clouds, Rain, Storm, Clear, Clouds}[n%6]
			air := AirDay{Kind: sky, Season: Seasons[n/6%4], Luck: AirLuck{rng.Float64(), rng.Float64()}}.At(time.Duration(n%24) * time.Hour)
			f := a.Fly([]AirPiece{{Meters: 291_047, Air: air, Degrees: 10, Ends: true}}, m.High, []float64{140, 320}[n%2])
			d := f.Takes(a, 291_047) + m.Climbs
			kg := (d.Minutes()+iceBurns*f.Ice.Minutes())*a.KgPerMinute*m.Energy - usual.Minutes()*a.KgPerMinute
			return way{-Money(kg*float64(Plane.Machine.Energy.Price)/100) - f.Price(a), d - usual}
		}, Plane},
		{"boat", 2_250 * Euro, 42 * time.Hour, func(n uint64, m WayMode) way {
			isDown, cm, tonnes := n%2 == 0, 180+int(n%7)*25, float64(n%4)*400 // it goes back empty now and then
			r := elbe
			usual := time.Duration(275.561 / r.Speed(cm, isDown) * float64(time.Hour))
			d := time.Duration(float64(usual) / m.Speed)
			e := Boat.Machine.Energy
			return way{e.Costs(e.Needs(275_561, tonnes, usual, 1), e.Price) - e.Costs(e.Needs(275_561, tonnes, d, m.Energy), e.Price), d - usual}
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
