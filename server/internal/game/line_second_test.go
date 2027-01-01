package game

import (
	"testing"
	"time"
)

// Only a boat has enough time to bring an order in two trips: one for a train or a plane would be late then. Two real
// trips of a boat, with the way back, are not longer than what the page hears, and not much shorter.
func TestAnOrderInTwoTrips(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.luck = luckIs(false, 0.5)
	list, err := w.Lines(ctx, w.ours)
	w.ok(err)
	for _, v := range list {
		for _, o := range v.Offers {
			x, isFine := v.Trips[o.From], v.Kind == "boat"
			takes := o.Hire.First.Lasts + x.First + x.Again + o.Hire.Last.Lasts
			if x.First <= 0 || x.Again <= x.First || (takes < o.DueMs) != isFine || (x.AgainAtAnchor != nil) != isFine || isFine && *x.AgainAtAnchor <= x.Again {
				t.Errorf("%s: an order in two trips takes %v, and has %v: %+v", v.ID, time.Duration(takes)*time.Millisecond, time.Duration(o.DueMs)*time.Millisecond, x)
			}
		}
	}
	boat := w.buysBoat(dresden)
	said := w.river().Trips[dresden]
	trip := func(k int) int64 {
		t.Helper()
		p := w.leavesAs(boat, CarrierOrder{}, k)
		w.sails()
		return p.ArrivesAt
	}
	start := w.clock.now().UnixMilli()
	first := trip(10)
	w.clock.advance(looksAgain)
	w.events()
	trip(11)
	w.clock.advance(looksAgain)
	w.events()
	again := trip(12) - first
	if first -= start; first > said.First || first < said.First*8/10 || again > said.Again || again < said.Again*8/10 {
		t.Errorf("the first trip takes %d ms and the next one is there %d ms later, and the page hears %+v", first, again, said)
	}
}

// The small boat is slower than the usual one, so whoever has one needs more time for two trips. The page says so to him, and
// to nobody else. On a line where somebody has no boat, it is that of the usual one.
func TestTwoTripsOfASlowBoat(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	trips := func(company int64, id string) TripTimes {
		return w.lineOf(id, company).Trips[w.lineOf(id, company).Stops[1].ID]
	}
	usual, other := trips(w.ours, "river"), trips(w.ours, "river-2")
	w.buysBoat(dresden)
	if x := trips(w.ours, "river"); x.First != usual.First || x.Again != usual.Again {
		t.Errorf("with the usual boat, it is %+v, and was %+v", x, usual)
	}
	_, err := w.BuyCarrier(ctx, w.ours, "river", "river_0", dresden, w.offerOf("river_0").Price, key(950))
	w.ok(err)
	x := trips(w.ours, "river")
	if x.First <= usual.First || x.Again <= usual.Again || *x.AgainAtAnchor <= *usual.AgainAtAnchor {
		t.Errorf("with a small boat beside it, it is %+v, and the usual one needs %+v", x, usual)
	}
	if r := trips(w.rival, "river"); r.Again != usual.Again {
		t.Errorf("the rival has no boat, and hears %+v", r)
	}
	if y := trips(w.ours, "river-2"); y.Again != other.Again {
		t.Errorf("there is no boat on the other river, and it is %+v, not %+v", y, other)
	}
}
