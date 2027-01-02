package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

func TestMachines(t *testing.T) {
	for _, k := range []LineKind{Train, Plane, Boat, Ship} {
		share, risk, much := 0.0, 0.0, map[string]float64{}
		for _, p := range k.Machine.Parts {
			share, risk = share+p.Share, risk+p.risk
			much[p.Does] += p.Much
			if price := k.Machine.Price(p, false); price > k.Machine.UpTo || price < 100*Euro || k.Machine.Price(p, true) >= price {
				t.Errorf("%s: %s costs %d, and the usual rule pays %d", k.ID, p.ID, price, k.Machine.UpTo)
			}
			if p.Takes > 24*time.Hour || p.Takes < time.Hour {
				t.Errorf("%s: %s takes %v", k.ID, p.ID, p.Takes)
			}
		}
		if share != 100 || risk < 0.99 || risk > 1.01 {
			t.Errorf("%s: the shares are %.0f, and the risks %.2f", k.ID, share, risk)
		}
		for does, sum := range much {
			if does != CanBurn && (sum < 0.99 || sum > 1.01) {
				t.Errorf("%s: %s is %.2f together", k.ID, does, sum)
			}
		}
		new, worn := make([]float64, len(k.Machine.Parts)), make([]float64, len(k.Machine.Parts))
		for i := range new {
			new[i] = 100
		}
		good, bad := k.Machine.Effects(new, false), k.Machine.Effects(worn, true)
		t.Logf("%s: an emergency on %.0f of 100 trips with new parts, and on %.0f with worn ones", k.ID, 100*k.Machine.ChanceOf(good), 100*k.Machine.ChanceOf(bad))
		if good.Energy+good.Slower+good.Weight+good.Stop != 0 || k.Machine.ChanceOf(good) > 0.06 || k.Machine.ChanceOf(bad) < 0.4 || bad.Slower > worstSlower+1e-9 || bad.Energy > worstEnergy+1e-9 {
			t.Errorf("%s: effects %+v and %+v", k.ID, good, bad)
		}
	}
}

// Each flight wears a plane by its take-off and its landing, and less by the time high up. So each km after the first
// 300 counts half, and a short flight as it always did. Nothing else has such a rule.
func TestLongFlightsWearLess(t *testing.T) {
	for _, tc := range []struct {
		m      Machine
		meters int64
		want   float64
	}{
		{Plane.Machine, 291_047, 291_047}, {Plane.Machine, 300_000, 300_000}, {Plane.Machine, 486_962, 393_481}, {Plane.Machine, 515_846, 407_923},
		{Train.Machine, 856_600, 856_600}, {Boat.Machine, 295_900, 295_900}, {Plane.With("air_2").Machine, 486_962, 393_481},
	} {
		if got := tc.m.Wears(tc.meters); got != tc.want {
			t.Errorf("%d m count as %.0f, want %.0f", tc.meters, got, tc.want)
		}
	}
	if s := Plane.Machine.Strain(486_962, 3, 1.2); s != (Strain{472_177, 1_416_532}) {
		t.Errorf("a hard flight with 3 t is %+v", s)
	}
}

func TestWhatFails(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	m := Boat.Machine
	conditions := []float64{80, 80, 80, 80, 5, 80} // the pumps
	e, n := m.Effects(conditions, false), 0
	for range 1000 {
		p := m.Fails(rng, e)
		if p.risk == 0 {
			t.Fatalf("%s cannot fail", p.ID)
		}
		if p.ID == "pumps" {
			n++
		}
	}
	if n < 600 {
		t.Errorf("worn pumps fail in only %d of 1000 cases", n)
	}
}

// Somebody careful, somebody normal and somebody careless drive the same trips for a long time. Nobody
// loses money with normal care, and nobody earns more by letting everything go.
func TestThreePlayersAndTheirMachines(t *testing.T) {
	type player struct {
		name  string
		below float64 // of which condition on a part is replaced, -1 for never
		check bool
	}
	players := []player{{"careful", 45, true}, {"normal", 35, true}, {"careless", -1, false}}
	for _, tc := range []struct {
		kind     LineKind
		meters   int64
		loads    float64 // on average
		tonnes   float64 // of each, with what comes along
		net      Money   // what a load brings without its trucks
		trips    int
		fee      Money // of an emergency
		waits    time.Duration
		between  time.Duration // trips, for loading and looking
		perEuros Money         // for the price of energy
	}{
		{Train, 694_523, 18, 34, 333 * Euro, 400, 400 * Euro, 5 * time.Hour, 3 * time.Hour, 0},
		{Plane, 291_047, 4, 0.75, 656 * Euro, 600, 900 * Euro, 5 * time.Hour, 90 * time.Minute, 0},
		{Boat, 275_561, 37, 25, 120 * Euro, 200, 600 * Euro, 9 * time.Hour, 8 * time.Hour, 0},
	} {
		m := tc.kind.Machine
		var left []float64
		var each []Money
		for _, who := range players {
			rng := rand.New(rand.NewPCG(3, 4))
			sum := Strain{}
			states := make([]PartState, len(m.Parts))
			since := make([]Strain, len(m.Parts))
			for i := range states {
				states[i].From = 100
			}
			var money, care, energy Money
			var hours time.Duration
			var lastCheck int64
			emergencies := 0
			for range tc.trips {
				conditions := make([]float64, len(m.Parts))
				for i, p := range m.Parts {
					states[i].Since = sum.Minus(since[i])
					if conditions[i] = m.Of(p, states[i]); conditions[i] < who.below {
						care += m.Price(p, false)
						hours += p.Takes / 3 // some of it is at times when nobody would have left
						since[i], states[i].Since, conditions[i] = sum, Strain{}, 100
					}
				}
				isLate := sum.Meters-lastCheck > m.CheckEvery
				if isLate && who.check {
					care, lastCheck, isLate = care+m.CheckPrice, sum.Meters, false
					hours += m.CheckTakes / 3
				}
				e := m.Effects(conditions, isLate)
				loads := tc.loads
				if most := float64(tc.kind.Usual().MaxTonnes) * (1 - e.Weight) * 0.8; loads*tc.tonnes > most { // on many trips it is fuller than on average
					loads = most / tc.tonnes
				}
				tonnes := loads * tc.tonnes
				var drive time.Duration
				var needs int
				if a := tc.kind.Air; a != nil {
					drive = a.Flight(float64(tc.meters))
					needs = int(float64(a.kg(drive)) * (1 + e.Energy))
				} else {
					kmh := tc.kind.Usual().Speed(tonnes)
					if w := tc.kind.Water; w != nil {
						kmh = w.Kmh
					}
					drive = time.Duration(float64(tc.meters) / 1000 / (kmh * (1 - e.Slower)) * float64(time.Hour))
					needs = m.Energy.Needs(tc.meters, tonnes, drive, 1+e.Energy)
				}
				cost := m.Energy.Costs(needs, m.Energy.Price)
				energy += cost
				money += Money(loads*float64(tc.net)) - cost - tc.kind.Cost(tc.meters, int(loads+0.5))
				hours += drive + time.Duration(float64(tc.kind.Unload+tc.kind.Closes)*(1+e.Stop)) + tc.between
				if rng.Float64() < m.ChanceOf(e) {
					emergencies++
					fee := tc.fee
					failed := m.Fails(rng, e)
					if i := slices.IndexFunc(m.Parts, func(p CarrierPart) bool { return p.ID == failed.ID }); conditions[i] < WornAt {
						fee = WornFee(tc.fee)
					}
					money -= fee
					hours += tc.waits
				}
				sum = sum.Plus(m.Strain(tc.meters, tonnes, 1))
			}
			money -= care
			perHour := float64(money) / 100 / hours.Hours()
			left, each = append(left, perHour), append(each, money)
			n := Money(tc.trips) * Euro
			t.Logf("%s, %-8s EUR %5d for a trip and %4.0f for each hour of the game. Energy %4d, care %3d, an emergency on %2d of 100 trips", tc.kind.ID, who.name, money/n, perHour, energy/n, care/n, 100*emergencies/tc.trips)
			if money < 0 {
				t.Errorf("%s: somebody %s loses money", tc.kind.ID, who.name)
			}
		}
		// Until 1 January 2027, this was 0.95. Since then, a trip leaves about a quarter of what it did before,
		// and a part that is replaced too early still costs the same, so the same euros are a larger share.
		if left[0] < 0.85*left[1] || left[0] > 1.1*left[1] || left[2] > 0.95*left[1] || each[2] >= each[1] {
			t.Errorf("%s: for each hour %.0f, %.0f and %.0f", tc.kind.ID, left[0], left[1], left[2])
		}
	}
}
