package sim

import (
	"reflect"
	"testing"
	"time"
)

// What one trip leaves with so many loads waiting, and for how long it keeps the carrier. The trucks are
// paid already.
func tripOf(k LineKind, meters int64, waiting int, tonnes float64, each Money, cm int) (left Money, takes time.Duration, loads int) {
	m := k.Usual()
	loads = min(waiting, m.MaxLoads)
	most := m.MaxTonnes
	if k.Water != nil {
		most = min(most, k.Water.Most(cm))
	}
	if a := k.Air; a != nil {
		way, reserve := a.Fuel(float64(meters), 124_000, 1) // to Brno
		most = a.MostTonnes - a.EmptyTonnes - float64(way+reserve)/1000
	}
	for loads > 0 && float64(loads)*(tonnes+m.Empty) > most {
		loads--
	}
	freight := float64(loads) * (tonnes + m.Empty)
	var drive time.Duration
	var needs int
	switch {
	case k.Air != nil:
		drive = k.Air.Flight(float64(meters))
		needs, _ = k.Air.Fuel(float64(meters), 124_000, 1)
	default:
		kmh := m.Speed(freight)
		if k.Water != nil {
			kmh = k.Water.Kmh
		}
		drive = time.Duration(float64(meters) / 1000 / kmh * float64(time.Hour))
		needs = k.Machine.Energy.Needs(meters, freight, drive, 1)
	}
	care := Money(float64(k.Machine.PerKm) * float64(meters) / 1000)
	left = each*Money(loads) - k.Cost(meters, loads) - k.Machine.Energy.Costs(needs, k.Machine.Energy.Price) - care
	return left, drive + k.Closes + k.Unload + 2*time.Hour, loads
}

// No model is the best one for everything: each of them is the best choice for some number of loads that
// wait, if one counts the money for each hour. And a small one has paid for itself sooner when few wait.
func TestEveryModelHasItsUse(t *testing.T) {
	for _, tc := range []struct {
		kind    LineKind
		meters  int64
		tonnes  float64
		each    Money // of a load, without its trucks
		waiting []int
		cm      int
	}{
		{Train, 694_523, 16, 333 * Euro, []int{4, 6, 8, 10, 12, 16, 20, 24, 28, 32, 40}, 0},
		{Plane, 291_047, 0.75, 656 * Euro, []int{1, 2, 3, 4, 5, 6, 8, 10, 12, 16, 20}, 0},
		{Boat, 275_561, 25, 120 * Euro, []int{8, 10, 14, 18, 24, 30, 40, 50, 60, 80, 110}, 250},
	} {
		best, soonest := map[string][]int{}, map[string][]int{}
		for _, n := range tc.waiting {
			var top, top2 string
			var most, least float64
			for _, m := range tc.kind.Models {
				left, takes, loads := tripOf(tc.kind.With(m.ID), tc.meters, n, tc.tonnes, tc.each, tc.cm)
				perHour := float64(left) / 100 / takes.Hours()
				trips := float64(m.Price) / float64(max(left, 1)) * takes.Hours() // hours until it has paid for itself
				if top == "" || perHour > most {
					top, most = m.ID, perHour
				}
				if left > 0 && (top2 == "" || trips < least) {
					top2, least = m.ID, trips
				}
				if n == tc.waiting[len(tc.waiting)-1] {
					t.Logf("%s, as full as it can be with usual loads: %d, EUR %d for a trip, %.0f for an hour, paid after %.0f hours of the game", m.ID, loads, left/Euro, perHour, trips)
				}
			}
			best[top], soonest[top2] = append(best[top], n), append(soonest[top2], n)
		}
		t.Logf("%s: the best one for an hour %v, and paid first %v", tc.kind.ID, best, soonest)
		for i, m := range tc.kind.Models {
			if len(best[m.ID]) == 0 {
				t.Errorf("%s is never the best one for an hour", m.ID)
			}
			if i == 0 && len(soonest[m.ID]) == 0 {
				t.Errorf("%s never pays for itself first", m.ID)
			}
		}
	}
}

func TestModelsAreWhatTheyShouldBe(t *testing.T) {
	for _, k := range []LineKind{Train, Plane, Boat, Ship} {
		if k.Usual().ID[len(k.Usual().ID)-1] != '1' || len(k.Models) != 3 {
			t.Errorf("the usual one of %s is %s", k.ID, k.Usual().ID)
		}
		same := k.With(k.Usual().ID)
		if same.PerTrip != k.PerTrip || same.PerKm != k.PerKm || same.Machine.PerKm != k.Machine.PerKm || !reflect.DeepEqual(same.Machine.Energy, k.Machine.Energy) || same.Air != k.Air || !reflect.DeepEqual(same.Water, k.Water) || same.Machine.UsualTonnes != k.Machine.UsualTonnes {
			t.Errorf("the usual one of %s is different from before", k.ID)
		}
		for i, m := range k.Models {
			x := k.With(m.ID)
			if x.Usual().ID != m.ID || x.With(m.ID).PerTrip != x.PerTrip || x.Carries() > m.MaxTonnes {
				t.Errorf("%s = %+v", m.ID, x.Usual())
			}
			if i > 0 && m.Price <= k.Models[i-1].Price {
				t.Errorf("%s is not dearer than the one before", m.ID)
			}
			if m.Terms != nil {
				if year := m.Terms.Payment * 16; year > m.Price*3/10 || m.Terms.Deposit < 2*m.Terms.Payment || m.Terms.Deposit > m.Price*3/10 {
					t.Errorf("the lease of %s: %+v", m.ID, *m.Terms)
				}
			}
			if v := m.Value(m.Price, 0, 0); v >= m.Price || v < m.Price*85/100 {
				t.Errorf("a new %s is worth %d", m.ID, v)
			}
			for _, p := range x.Machine.Parts {
				if price := x.Machine.Price(p, false); price > x.Machine.UpTo {
					t.Errorf("the rule of %s cannot pay %s for %d", m.ID, p.ID, price)
				}
			}
			if x.Machine.Energy.Tank < x.Machine.Energy.New {
				t.Errorf("%s comes with more than its tank takes", m.ID)
			}
			t.Logf("%s: %d %s for 100 km, %d cents of care for a km", m.ID, x.EnergyPer100Km(), x.Machine.Energy.Unit, x.Machine.PerKm)
		}
	}
	// A part that somebody has left at 80 costs nothing to bring there, and a worn one about its price.
	m := Train.Machine
	p, _ := m.Part("brakes")
	if m.ToKept(p, 85) != 0 || m.ToKept(p, 0) < m.Price(p, false) || m.ToKept(p, 50) >= m.ToKept(p, 40) {
		t.Errorf("to the usual condition: %d, %d, %d", m.ToKept(p, 85), m.ToKept(p, 50), m.ToKept(p, 0))
	}
}

// Nobody is punished for a trip that is nearly empty: with a fifth of the loads that fit, it costs a few
// hundred euros at most, and a train or a plane with half of them leaves something. Before 1 January 2027, a
// large part of a trip cost the same with any load, and with the lower pay, a train needed ten of twenty.
func TestNearlyEmptyTripsCostLittle(t *testing.T) {
	for _, tc := range []struct {
		kind   LineKind
		meters int64
		tonnes float64
		each   Money // as in TestEveryModelHasItsUse
	}{
		{Train, 694_523, 16, 333 * Euro}, {Plane, 291_047, 0.65, 656 * Euro}, {Boat, 275_561, 25, 120 * Euro},
	} {
		for _, m := range tc.kind.Models {
			k := tc.kind.With(m.ID)
			leaves := func(loads int) Money {
				left, _, _ := tripOf(k, tc.meters, loads, tc.tonnes, tc.each, 250)
				return left
			}
			fifth, least := leaves((m.MaxLoads+2)/5), 1 // so many loads leave something
			for leaves(least) < 0 && least < m.MaxLoads {
				least++
			}
			t.Logf("%-8s EUR %5d empty, and %5d with %2d of %3d loads. From %d on, it loses nothing", m.ID, leaves(0)/Euro, fifth/Euro, (m.MaxLoads+2)/5, m.MaxLoads, least)
			if fifth < -700*Euro || least*2 > m.MaxLoads+1 { // two of three is half of them, too
				t.Errorf("%s: a nearly empty trip costs %d, and it needs %d loads", m.ID, -fifth/Euro, least)
			}
		}
	}
}
