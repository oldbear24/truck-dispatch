package game

import (
	"fmt"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const oldRiverMeters = 287_468

// oldRiver lets the boats go as they did before they stayed on the Elbe: a longer way, no lock, and nothing that has
// to stay free below the keel.
func (w *world) oldRiver() {
	for i := range w.Game.lines {
		if l := &w.Game.lines[i]; l.kind.Water != nil {
			rules := *l.kind.Water
			rules.KeelCm = 0
			l.kind.Water, l.kind.Way.Lock, l.kind.Way.Shorter = &rules, sim.WaySpot{}, 0
			l.way = lines.Way{Meters: oldRiverMeters, Points: l.way.Points}
		}
	}
}

// metersAt is where a boat is at a moment.
func metersAt(parts []LinePart, at int64) float64 {
	for _, p := range parts {
		if at >= p.StartsAt && at <= p.EndsAt && p.EndsAt > p.StartsAt {
			return float64(p.FromMeters) + float64(p.ToMeters-p.FromMeters)*float64(at-p.StartsAt)/float64(p.EndsAt-p.StartsAt)
		}
	}
	return -1
}

// A new map makes the way of the boats shorter, and a new rule wants more water below them. A trip from before keeps
// all of its times, its stops, its costs and its tonnes, wherever it is at that moment.
func TestABoatKeepsTheWayOfItsPlan(t *testing.T) {
	for _, isBack := range []bool{false, true} {
		for _, share := range []float64{-1, 0.05, 0.5, 0.93} { // -1 is a plan that has not left yet
			for _, atAnchor := range []bool{false, true} {
				t.Run(fmt.Sprintf("back %v, after %.2f, at anchor %v", isBack, share, atAnchor), func(t *testing.T) {
					w := newRiver(t, LinesOn)
					w.real()
					w.oldRiver()
					ctx := t.Context()
					from := "dresden-alberthafen"
					if isBack {
						from = "magdeburg-hansehafen"
					}
					id := w.buysBoat(from)
					o := w.bigOrder(from, 31, 25, 1) // 775 tonnes. 840 are possible, and 720 after the update.
					for day := -2; day <= 3; day++ {
						w.rain(day, 0)
					}
					w.luck = luckIs(false, 0.5)
					order := CarrierOrder{Loads: ids(o, "inStore"), AtAnchor: atAnchor}
					p, err := w.QuoteCarrier(ctx, w.ours, id, order)
					w.ok(err)
					if p.NextAt != nil {
						order.DepartsAt = p.NextAt
						p, err = w.QuoteCarrier(ctx, w.ours, id, order)
						w.ok(err)
					}
					if p.Why != nil || p.Water.Start.MostTonnes != 840 {
						t.Fatalf("%v at %+v", p.Why, p.Water.Start)
					}
					_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(50))
					w.ok(err)
					if share >= 0 {
						w.waitUntil(p.DepartsAt + int64(share*float64(p.ComesAt-p.DepartsAt)))
					}
					if n := w.count(`SELECT count(*) FROM carrier_trip WHERE way_meters = 287468 AND keel_cm = 0`); n != 1 {
						t.Fatal("it is not a trip as from before")
					}
					l, err := w.lineFor("river", "river_1")
					w.ok(err)
					trip, err := openTripOf(ctx, w.db, id)
					w.ok(err)
					old, cash := w.timeTable(l, trip), w.cash()

					w.again(LinesOn)
					w.real()
					w.luck = luckIs(false, 0.5)
					v := w.river()
					x, today := v.Carriers[0].Trip, lines.WayOf("river")
					if v.Meters != 275_561 || v.Water.KeelCm != 20 || v.Water.Today.MostTonnes != 720 || x.ArrivesAt != old.arrives.UnixMilli() || x.Tonnes != p.Tonnes || x.Cost != p.Cost {
						t.Fatalf("after the update, %d m and %+v, its trip %+v", v.Meters, v.Water.Today, x)
					}
					w.wantParts(x)
					before := today.Before(oldRiverMeters)
					for at := p.DepartsAt; at <= p.ArrivesAt; at += 30_000 {
						was, is := metersAt(old.parts, at), metersAt(x.Parts, at)
						if want := float64(before.Today(int64(was))); is-want > 3 || want-is > 3 {
							t.Fatalf("at %d, it is at %.0f, want %.0f, and before that was %.0f", at, is, want, was)
						} else if was < 238_000 && (is-was > 3 || was-is > 3) {
							t.Fatalf("it has jumped from %.0f to %.0f", was, is)
						}
					}
					if last, hold := w.sails(); last.ArrivesAt != p.ArrivesAt || hold != nil || last.Emergency != nil {
						t.Errorf("it arrives at %d, want %d (%+v)", last.ArrivesAt, p.ArrivesAt, hold)
					}
					c := w.river().Carriers[0]
					if w.cash() != cash || c.Stop == nil || *c.Stop == from || w.count(`SELECT meters FROM carrier_trip`) != oldRiverMeters {
						t.Errorf("after the trip %+v, and %d was paid", c, cash-w.cash())
					}
				})
			}
		}
	}
}

// An emergency in a trip from before, with the update while the question is open: it never costs more and never gets
// later than its quote has said.
func TestAnEmergencyOnTheWayOfBefore(t *testing.T) {
	for _, part := range []float64{0, 0.5, 1} {
		t.Run(fmt.Sprint(part), func(t *testing.T) {
			w := newRiver(t, LinesOn)
			w.real()
			w.oldRiver()
			ctx := t.Context()
			id := w.buysBoat("dresden-alberthafen")
			o := w.bigOrder("dresden-alberthafen", 31, 25, 1)
			for day := -2; day <= 3; day++ {
				w.rain(day, 0)
			}
			order := CarrierOrder{Loads: ids(o, "inStore")}
			p, err := w.QuoteCarrier(ctx, w.ours, id, order)
			w.ok(err)
			if p.NextAt != nil {
				order.DepartsAt = p.NextAt
				p, err = w.QuoteCarrier(ctx, w.ours, id, order)
				w.ok(err)
			}
			w.luck = luckIs(true, part)
			_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(50))
			w.ok(err)
			w.waitUntil(p.DepartsAt)
			cash := w.cash()
			for w.river().Carriers[0].Trip.Emergency == nil {
				w.waitUntil(w.clock.now().Add(time.Minute).UnixMilli())
			}
			w.again(LinesOn)
			w.real()
			e := w.river().Carriers[0].Trip.Emergency
			if m := e.Meters; m <= 0 || m >= 275_561 {
				t.Errorf("the emergency is at %d", m)
			}
			w.ok(w.ChooseForCarrier(ctx, w.ours, id, "tug", 2_000*sim.Euro, key(51)))
			last, hold := w.sails()
			most, costs := int64(0), sim.Money(0)
			for _, r := range p.Risks {
				if r.Kind != "lowWaterAtStart" {
					most, costs = most+r.LateAtMost, costs+r.CostsAtMost
				}
			}
			if last.ArrivesAt-p.ArrivesAt > most+100 || cash-w.cash() > costs || hold != nil {
				t.Errorf("it is %d ms late and has cost %d, at most %d and %d (%+v)", last.ArrivesAt-p.ArrivesAt, cash-w.cash(), most, costs, hold)
			}
		})
	}
}

// At low water, a boat goes through the lock before the port. The quote knows it, and the boat really stops there.
func TestTheLockAtLowWater(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.real()
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	id := w.buysBoat("dresden-alberthafen")
	o := w.bigOrder("dresden-alberthafen", 12, 20, 1)
	lock := func(p CarrierPlan) *StayView {
		for i, s := range p.Way.Stays {
			if s.Kind == sim.StayLock {
				return &p.Way.Stays[i]
			}
		}
		return nil
	}
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore")})
	w.ok(err)
	if p.Water.Start.Cm != 200 || lock(p) != nil {
		t.Fatalf("at %d cm, it stops at %+v", p.Water.Start.Cm, lock(p))
	}
	// A drought for some days: 160 cm.
	day := w.Game.clock.Day(w.clock.now())
	w.exec(`INSERT INTO world_event (kind, number, cities, warns_at, starts_at, ends_at, over_at, goal) VALUES ('drought', 1, '{dresden}', $1, $1, $2, $2, 1)`, w.Game.clock.DayStart(day-20), w.Game.clock.DayStart(day+20))
	p, err = w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore")})
	w.ok(err)
	if p.NextAt != nil {
		p, err = w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore"), DepartsAt: p.NextAt})
		w.ok(err)
	}
	s := lock(p)
	if p.Water.Start.Cm >= sim.DresdenMagdeburg.Stream.LockCm || p.Why != nil || s == nil || s.Where != "Magdeburg" || s.Meters != 273_978 || s.Lasts != w.Game.clock.Real(30*time.Minute).Milliseconds() || s.By != nil || s.Price != 0 {
		t.Fatalf("at %d cm, it stops at %+v (%v)", p.Water.Start.Cm, s, p.Why)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{Loads: ids(o, "inStore"), DepartsAt: &p.DepartsAt}, p.Cost, key(50))
	w.ok(err)
	w.waitUntil(p.DepartsAt)
	last, _ := w.sails()
	stood := int64(0)
	for _, x := range last.Parts {
		if x.Phase == sim.StayLock {
			if stood += x.EndsAt - x.StartsAt; x.FromMeters < 273_880 || x.ToMeters > 274_076 {
				t.Errorf("the lock is at %+v", x)
			}
		}
	}
	if stood < s.Lasts-2 || stood > s.Lasts+2 || last.ArrivesAt != p.ArrivesAt {
		t.Errorf("it was in the lock for %d ms and arrived at %d: %+v", stood, last.ArrivesAt, last.Parts)
	}
}
