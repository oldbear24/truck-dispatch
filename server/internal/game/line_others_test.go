package game

import (
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Somebody who rides along with a carrier of another company learns whose it is and when it is there. Both is nothing
// new: the name stands on its sign, and the arrival is where anybody finds it who asks hour by hour.
func TestWhoseCarrierItIsAndWhenItIsThere(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.real()
	w.fairSky()
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	w.gift(w.ours, 500_000*sim.Euro)
	w.exec(`UPDATE company SET name = 'Fast & Kind' WHERE id = $1`, w.ours)
	for i, tc := range []struct{ line, model, stop string }{{"river", "river_1", dresden}, {"rail", "rail_1", uhrineves}, {"air", "air_1", "prague-airport"}} {
		l, err := w.lineFor(tc.line, tc.model)
		w.ok(err)
		id, err := w.BuyCarrier(ctx, w.ours, tc.line, tc.model, tc.stop, l.kind.Usual().Price, key(10*i))
		w.ok(err)
		order := CarrierOrder{}
		if d := w.lineOf(tc.line, w.ours).Departures; len(d) > 0 {
			order.DepartsAt = &d[0]
		}
		p, err := w.QuoteCarrier(ctx, w.ours, id, order)
		w.ok(err)
		if p.NextAt != nil {
			order.DepartsAt = p.NextAt
			p, err = w.QuoteCarrier(ctx, w.ours, id, order)
			w.ok(err)
		}
		if p.Why != nil {
			t.Fatalf("%s: %s", tc.line, *p.Why)
		}
		order.DepartsAt = &p.DepartsAt
		_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(10*i+1))
		w.ok(err)
		see := func(from time.Time) (ours *Movement, all TrafficView) {
			t.Helper()
			v, err := w.Traffic(ctx, w.rival, tc.line, from, from.Add(w.Game.clock.Real(trafficFor)))
			w.ok(err)
			if i := slices.IndexFunc(v.Movements, func(m Movement) bool { return m.IsPlayer }); i >= 0 {
				return &v.Movements[i], v
			}
			return nil, v
		}
		if m, _ := see(w.clock.now()); m != nil {
			t.Errorf("%s: before it leaves, somebody sees %+v", tc.line, m)
		}
		w.waitUntil(p.DepartsAt)
		w.clock.advance(w.Game.clock.Real(20 * time.Minute)) // it can still be in a queue at first
		w.events()
		m, all := see(w.clock.now())
		if m == nil || m.Company == nil || *m.Company != "Fast & Kind" || m.ArrivesAt == nil {
			t.Fatalf("%s: under way, somebody sees %+v", tc.line, m)
		}
		text := asText(t, m)
		for _, secret := range []string{"cost", "price", "tonnes", "loads", "orders", "companyId"} {
			if strings.Contains(strings.ToLower(text), strings.ToLower(`"`+secret)) {
				t.Errorf("%s: it tells something about %s: %s", tc.line, secret, text)
			}
		}
		// Hour by hour, as anybody can do it today.
		found := int64(0)
		for from := w.clock.now(); found == 0 && from.Before(w.clock.now().Add(w.Game.clock.Real(trafficTo-trafficFor))); from = from.Add(w.Game.clock.Real(trafficFor)) {
			if x, _ := see(from); x != nil {
				for _, y := range x.Parts {
					if y.Phase == phaseUnloading {
						found = y.StartsAt
						break
					}
				}
			}
		}
		if found != *m.ArrivesAt {
			t.Errorf("%s: it arrives at %d, and who asks hour by hour finds %d", tc.line, *m.ArrivesAt, found)
		}
		for _, o := range all.Movements {
			if o.IsPlayer {
				continue
			}
			last := o.Parts[len(o.Parts)-1]
			if o.Company != nil || last.Phase == phaseClimb && o.ArrivesAt != nil || last.Phase != phaseClimb && o.ArrivesAt != nil && *o.ArrivesAt < last.StartsAt {
				t.Errorf("%s: one of the others: %s", tc.line, asText(t, o))
			}
		}
	}
}
