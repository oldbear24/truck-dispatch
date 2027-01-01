package game

import (
	"os"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A whole year of the game with a boat, a train and a plane, in the real game: with its weather, its water
// and its seasons, also in winter. Somebody looks in every three real hours. It takes long, and runs if
// somebody asks for it with LINE_YEAR=1.
func TestAYearOnTheLines(t *testing.T) {
	if os.Getenv("LINE_YEAR") == "" {
		t.Skip("only if somebody asks for it: LINE_YEAR=1")
	}
	w := newWorld(t)
	w.again(LinesOn)
	w.real()
	w.vanRoads()
	ctx := t.Context()
	w.gift(w.ours, 1_500_000*sim.Euro)
	w.events()
	k := 10_000
	next := func() string { k++; return key(k) }
	for _, in := range []CarrierPurchase{{"river_1", "buy", "", dresden}, {"rail_1", "buy", "", "prague-uhrineves"}, {"air_1", "buy", "", "prague-airport"}} {
		_, err := w.AcquireCarrier(ctx, w.ours, in, w.offerOf(in.Model).Price, next())
		w.ok(err)
	}
	type season struct {
		trips, stayed, held, emergencies, lowest, highest, tooHigh, slower int
		brings                                                             sim.Money
	}
	of := map[sim.Season]*season{}
	for _, s := range sim.Seasons {
		of[s] = &season{lowest: 1_000}
	}
	refused := map[string]int{}
	last := map[int64]int64{}
	const look = 3 * time.Hour
	for step := range int(sim.GameYear / (sim.DefaultSpeed * look)) {
		date := sim.DateOf(w.Game.clock.Day(w.clock.now()))
		s := of[date.Season]
		list, err := w.Lines(ctx, w.ours)
		w.ok(err)
		for _, v := range list {
			if v.Water != nil {
				s.lowest, s.highest = min(s.lowest, v.Water.Today.Cm), max(s.highest, v.Water.Today.Cm)
			}
			for _, o := range v.Orders {
				if far := ids(o, "inFarStore"); len(far) > 0 {
					w.ok(w.HireTrucks(ctx, w.ours, far, sim.Money(len(far))*o.Hire.Last.Price, next()))
				}
				var brno []int64
				for _, l := range o.Items {
					if l.State == "inStore" && l.Stop != nil {
						brno = append(brno, l.ID)
					}
				}
				if len(brno) > 0 {
					w.ok(w.HireTrucks(ctx, w.ours, brno, sim.Money(len(brno))*o.Hire.Brno.Price, next()))
				}
			}
			for _, c := range v.Carriers {
				if x := c.Last; x != nil && last[c.ID] != x.At {
					last[c.ID] = x.At
					if x.Why != nil {
						s.stayed++
					}
				}
				if c.Trip != nil || c.Stop == nil {
					if c.Trip != nil && c.Trip.Hold != nil {
						s.held++
					}
					continue
				}
				m := v.Models[slices.IndexFunc(v.Models, func(m LineModel) bool { return m.ID == c.Model })]
				var loads []int64
				tonnes, most := 0.0, m.MaxTonnes
				if v.Water != nil {
					most = min(v.Water.Today.Most[c.Model], v.Water.Next[0].Most[c.Model])
				}
				if m.Air != nil {
					most = m.MaxTonnes - m.Air.EmptyTonnes - 0.66
				}
				for _, o := range v.Offers {
					more := float64(o.Loads) * (o.Tonnes + m.EmptyTonnes)
					if o.From != *c.Stop || len(loads)+o.Loads > m.MaxLoads || tonnes+more > most {
						continue
					}
					w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, next()))
					mine := w.lineOf(v.ID, w.ours).Orders
					x := mine[slices.IndexFunc(mine, func(x LineOrderView) bool { return x.ID == o.ID })]
					got := ids(x, "atCustomer")
					w.ok(w.HireTrucks(ctx, w.ours, got, sim.Money(len(got))*x.Hire.First.Price, next()))
					loads, tonnes = append(loads, got...), tonnes+more
				}
				// Loads that could not leave the last time go first.
				for _, o := range v.Orders {
					if waiting := ids(o, "inStore"); o.From == *c.Stop && len(loads)+len(waiting) <= m.MaxLoads && tonnes+float64(len(waiting))*(o.Tonnes+m.EmptyTonnes) <= most {
						loads, tonnes = append(loads, waiting...), tonnes+float64(len(waiting))*(o.Tonnes+m.EmptyTonnes)
					}
				}
				order := CarrierOrder{Loads: loads}
				if v.Alternate != nil && *c.Stop == v.Alternate.ID {
					order.To = v.Stops[1].ID
				}
				var p CarrierPlan
				for _, at := range append(slices.Clone(v.Departures), 0) {
					if order.DepartsAt = nil; at > 0 {
						order.DepartsAt = &at
					} else if v.ID == "rail" {
						break
					}
					if p, err = w.QuoteCarrier(ctx, w.ours, c.ID, order); err != nil || p.Why == nil {
						break
					}
				}
				w.ok(err)
				if p.Why != nil {
					refused[*p.Why]++
					if len(refused) > 60 {
						t.Fatalf("too many reasons: %v", refused)
					}
					continue
				}
				if p.Way.Slower != nil {
					s.slower++
				}
				if v.Water != nil && v.Water.Today.Cm > sim.FloodCm {
					t.Errorf("it leaves in a flood with %d cm", v.Water.Today.Cm)
				}
				_, err := w.PlanCarrierTrip(ctx, w.ours, c.ID, order, p.Cost, next())
				w.ok(err)
				s.trips++
			}
		}
		before := w.cash()
		// In steps, so that everything happens near its time.
		for range 6 {
			w.clock.advance(look / 6)
			w.events()
		}
		s.brings += w.cash() - before
		if step%40 == 0 {
			w.wantLinesFit(ctx)
			w.wantCrewFits(ctx)
			if t.Failed() {
				t.Fatalf("on %+v", date)
			}
		}
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
	for _, s := range sim.Seasons {
		x := of[s]
		t.Logf("%s: %d trips, %d never left or ended elsewhere, %d looks at one that waits, %d planned slower by fog or ice. The water was between %d and %d cm", s, x.trips, x.stayed, x.held, x.slower, x.lowest, x.highest)
		if x.trips < 40 {
			t.Errorf("only %d trips in %s", x.trips, s)
		}
	}
	t.Logf("why a trip was not possible: %v", refused)
	t.Logf("in the end, the company has EUR %d", w.cash()/sim.Euro)
}
