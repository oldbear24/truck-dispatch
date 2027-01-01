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
