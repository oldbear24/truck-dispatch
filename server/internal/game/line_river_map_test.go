package game

import (
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The map of the water and the plan of a trip never say different things: for many days with all kinds of weather, for
// many loads, on both rivers, up and down. And the map knows no day that the line does not show.
func TestTheRiverMapAndThePlanSayTheSame(t *testing.T) {
	for _, tc := range []struct{ line, stop string }{{"river", dresden}, {"river", magdeburg}, {"river-2", "linz-stadthafen"}, {"river-2", "bratislava-palenisko"}} {
		t.Run(tc.line+" from "+tc.stop, func(t *testing.T) {
			w := newRiver(t, LinesOn)
			w.real()
			ctx := t.Context()
			w.gift(w.ours, 5_000_000*sim.Euro)
			l, err := w.lineFor(tc.line, "river_1")
			w.ok(err)
			id, err := w.BuyCarrier(ctx, w.ours, tc.line, "river_1", tc.stop, l.kind.Usual().Price, key(1))
			w.ok(err)
			w.byHand()
			// An order of 54 loads, all of them in the store.
			v := w.lineOf(tc.line, w.ours)
			o := v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == tc.stop })]
			w.exec(`UPDATE line_order SET loads = 54, tonnes = 25, cargo = 'coal' WHERE id = $1`, o.ID)
			w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(2)))
			mine := func() LineOrderView {
				list := w.lineOf(tc.line, w.ours).Orders
				return list[slices.IndexFunc(list, func(x LineOrderView) bool { return x.ID == o.ID })]
			}
			w.ok(w.HireTrucks(ctx, w.ours, ids(mine(), "atCustomer"), 54*o.Hire.First.Price, key(3)))
			w.waitUntil(*mine().Items[0].ArrivesAt)
			loads := ids(mine(), "inStore")

			rng := rand.New(rand.NewPCG(uint64(len(tc.stop)), 21))
			kinds := []sim.Sky{sim.Clear, sim.Clouds, sim.Rain, sim.Storm, sim.Snow}
			saw := map[string]int{}
			for round := range 40 {
				today := w.Game.clock.Day(w.clock.now())
				wet := rng.Float64() * 0.9
				for _, region := range l.kind.Water.Regions {
					for day := today - 42; day <= today+2; day++ {
						rain := max(0, rng.Float64()*2-1) * wet
						if day > today-6 && round%3 == 0 { // the days that count most
							rain = wet * rng.Float64()
						}
						k := func() string { return string(kinds[rng.IntN(len(kinds))]) }
						w.exec(`INSERT INTO weather (region, day, kind, temperature, snow, snowfall, rain, fog, early_kind, early_temperature, late_kind, late_temperature) VALUES ($1, $2, 'clear', 10, 0, 0, $3, 0, $4, 8, $5, 8)
							ON CONFLICT (region, day) DO UPDATE SET kind = 'clear', temperature = 10, snow = 0, snowfall = 0, rain = $3, fog = 0, early_kind = $4, early_temperature = 8, late_kind = $5, late_temperature = 8`, region, day, rain, k(), k())
					}
				}
				w.exec(`DELETE FROM world_event WHERE kind = 'drought'`)
				if round%5 == 4 {
					w.exec(`INSERT INTO world_event (kind, number, cities, warns_at, starts_at, ends_at, over_at, goal) VALUES ('drought', $3, $4, $1, $1, $2, $2, 1)`, w.Game.clock.DayStart(today-30), w.Game.clock.DayStart(today+20), 100+round, []string{w.atlas.cityOf(l.stops[0])})
				}
				m, err := w.RiverMap(ctx, w.ours, tc.line)
				w.ok(err)
				water := w.lineOf(tc.line, w.ours).Water
				shown := append([]Water{water.Today}, water.Next...)
				if len(m.Days) != len(shown) || m.Shallow != water.Shallow {
					t.Fatalf("the map has %d days, and the line %d", len(m.Days), len(shown))
				}
				// at is the day of the map in some moment, its stretch at the shallow place, and whether its rain has fallen already.
				at := func(ms int64) (*RiverDay, RiverStretch, bool) {
					for i, d := range m.Days {
						if d.StartsAt <= ms && ms < w.Game.clock.DayStart(today+i+1).UnixMilli() {
							for _, s := range d.Stretches {
								if s.From <= m.Shallow.Meters && m.Shallow.Meters < s.To {
									return &m.Days[i], s, i < 2
								}
							}
						}
					}
					return nil, RiverStretch{}, false
				}
				for i, d := range m.Days {
					if x := shown[i]; d.Cm != x.Cm || d.StartsAt != x.StartsAt || d.Day != x.Day || d.Sure != x.Sure {
						t.Errorf("day %d is %+v on the map, and %+v on the line", i, d, x)
					}
					for _, s := range d.Stretches {
						if s.LeastCm > s.DepthCm || i < 2 && s.LeastCm != s.DepthCm {
							t.Errorf("day %d: %+v", i, s)
						}
					}
				}
				for range 5 {
					n := 1 + rng.IntN(len(loads))
					departs := w.clock.now().Add(time.Duration(rng.Int64N(int64(w.Game.clock.Real(80 * time.Hour))))).UnixMilli()
					p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: loads[:n], DepartsAt: &departs})
					w.ok(err)
					d, s, _ := at(p.DepartsAt)
					if d == nil {
						saw["a departure after the map"]++
						continue
					}
					what := fmt.Sprintf("round %d, %.0f t, leaves on a day with %+v: %v", round, p.Tonnes, s, asText(t, p.Why))
					needs, tooShallow := p.Water.NeedsCm, false
					for _, x := range d.Stretches {
						tooShallow = tooShallow || needs > x.DepthCm
					}
					why := ""
					if p.Why != nil {
						why = *p.Why
					}
					isFlood, isHeavy := strings.Contains(why, "too high"), strings.Contains(why, "with the water of that day")
					if p.Water.Start.Cm != d.Cm || isFlood && !d.IsFlood || why == "" && d.IsFlood {
						t.Errorf("a flood on the map: %v. %s", d.IsFlood, what)
					}
					if p.Tonnes <= l.kind.Usual().MaxTonnes && (why == "" || isHeavy) && isHeavy != tooShallow {
						t.Errorf("too shallow on the map: %v. %s", tooShallow, what)
					}
					if stands := slices.ContainsFunc(p.Way.Stays, func(x StayView) bool { return x.Kind == sim.StayLock }); why == "" && stands != d.IsLockNeeded {
						t.Errorf("the lock on the map: %v. %s", d.IsLockNeeded, what)
					}
					saw[fmt.Sprintf("heavy %v", isHeavy)]++
					if isFlood {
						saw["flood"]++
					}
					d, s, isSure := at(p.Water.CrossesAt)
					if d == nil {
						saw["it crosses after the map"]++
						continue
					}
					chance := p.Risks[0].Chance
					switch {
					case s.DepthCm != p.Water.Crossing.Cm:
						t.Errorf("at the shallow place, the plan has %d cm: %s", p.Water.Crossing.Cm, what)
					case needs <= s.LeastCm && chance > 1: // 1 is for a day after it, if there is an emergency
						t.Errorf("deep enough on the map, and %d of 100 in the plan. %s", chance, what)
					case needs > s.DepthCm && (isSure && chance != 100 || chance < 30): // on a later day, more rain than people expect can still come
						t.Errorf("too shallow on the map, and %d of 100 in the plan. %s", chance, what)
					case needs > s.LeastCm && chance == 0:
						t.Errorf("perhaps too shallow on the map, and never in the plan. %s", what)
					}
					switch {
					case needs <= s.LeastCm:
						saw["deep enough"]++
					case needs <= s.DepthCm:
						saw["just enough"]++
					default:
						saw["too shallow"]++
					}
				}
				w.clock.advance(w.Game.clock.Real(time.Duration(20+rng.IntN(60)) * time.Hour))
			}
			t.Logf("%v", saw)
			for _, what := range []string{"heavy true", "heavy false", "deep enough", "just enough", "too shallow"} {
				if saw[what] < 3 {
					t.Errorf("%s was there only %d times, so this test sees too little", what, saw[what])
				}
			}
		})
	}
}

// A trip that is planned is on the map with what it needs, only for its own company, and the locks are there.
func TestOwnBoatsAndLocksOnTheRiverMap(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.real()
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	id := w.buysBoat(dresden)
	o := w.bigOrder(dresden, 20, 25, 10)
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore")})
	w.ok(err)
	if p.NextAt != nil {
		p, err = w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore"), DepartsAt: p.NextAt})
		w.ok(err)
	}
	trip, err := w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore"), DepartsAt: &p.DepartsAt}, p.Cost, key(50))
	w.ok(err)
	see := func(company int64, line string) RiverMap {
		t.Helper()
		m, err := w.RiverMap(ctx, company, line)
		w.ok(err)
		return m
	}
	check := func(when string, crosses *int64) {
		t.Helper()
		m := see(w.ours, "river")
		if len(m.Boats) != 1 || m.Boats[0].TripID != trip || m.Boats[0].CarrierID != id || m.Boats[0].NeedsCm != p.Water.NeedsCm || m.Boats[0].Tonnes != p.Tonnes || asText(t, m.Boats[0].CrossesAt) != asText(t, crosses) {
			t.Errorf("%s: %s, want %d cm and %s", when, asText(t, m.Boats), p.Water.NeedsCm, asText(t, crosses))
		}
		if other := see(w.rival, "river"); len(other.Boats) != 0 {
			t.Errorf("%s: somebody else sees %+v", when, other.Boats)
		}
	}
	check("planned", &p.Water.CrossesAt)
	w.waitUntil(p.DepartsAt)
	check("under way", &p.Water.CrossesAt)
	w.waitUntil(p.Water.CrossesAt + 1000)
	check("behind the shallow place", nil)
	w.sails()
	if m := see(w.ours, "river"); len(m.Boats) != 0 || len(m.Locks) != 1 || m.Locks[0].IsAlways || m.Locks[0].Name != "Magdeburg" {
		t.Errorf("after the trip: %s", asText(t, m))
	}
	danube := see(w.ours, "river-2")
	waits := int64(0)
	for i, x := range danube.Locks {
		if !x.IsAlways || x.TakesMs != w.Game.clock.Real(30*time.Minute).Milliseconds() || x.WaitMs < 0 || x.WaitMs > w.Game.clock.Real(2*time.Hour).Milliseconds() || i > 0 && x.Meters <= danube.Locks[i-1].Meters {
			t.Errorf("lock %+v", x)
		}
		waits += x.WaitMs
	}
	if len(danube.Locks) != 7 || waits == 0 {
		t.Errorf("locks = %+v", danube.Locks)
	}
	t.Logf("locks = %+v", danube.Locks)
	if _, err := w.RiverMap(ctx, w.ours, "rail"); err == nil {
		t.Error("the train has a river")
	}
}
