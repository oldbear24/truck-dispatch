package game

import (
	"context"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Work in the background that crashes begins again, until it ends by itself or the server stops.
func TestACrashInTheBackground(t *testing.T) {
	began := 0
	guard(t.Context(), "a test", time.Millisecond, func(context.Context) {
		if began++; began < 4 {
			var points []routing.Point
			_ = points[began]
		}
	})
	if began != 4 {
		t.Errorf("it began %d times, want 4", began)
	}
	ctx, stop := context.WithCancel(t.Context())
	guard(ctx, "a test", time.Hour, func(context.Context) { stop(); panic("the server stops") })
}

// What an event tells everybody comes after it is stored. If that crashes, the event is done, and the next one comes.
func TestACrashAfterAnEvent(t *testing.T) {
	w, _ := newWays(t)
	w.dispatch(keyA)
	tells := w.OnNextChange
	w.OnNextChange = func(int64, int64) { panic("nobody listens") }
	truck := w.OnTruckChange
	w.OnTruckChange = func(int64) { panic("nobody listens") }
	w.clock.advance(time.UnixMilli(w.truck().Trip.ArrivesAt).Sub(w.clock.now()))
	crashes := 0
	for {
		n, err := w.ProcessDue(t.Context())
		if err == nil {
			break
		}
		if crashes++; !strings.HasPrefix(err.Error(), "crashed: ") || crashes > 100 {
			t.Fatalf("after %d events: %v", n, err)
		}
	}
	w.OnNextChange, w.OnTruckChange = tells, truck
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); crashes == 0 || n != 0 {
		t.Errorf("%d crashes, and %d events have failed", crashes, n)
	}
	w.wantIn("hamburg")
}

// A route service that answers with nonsense is one that does not answer.
func TestACrashOfAnAnswer(t *testing.T) {
	q := (&roadPlan{g: &Game{}}).begin(t.Context(), way{class: routing.Artic40}, routing.LonLat{}, routing.LonLat{})
	<-q.done
	if q.err == nil || !strings.HasPrefix(q.err.Error(), "crashed: ") {
		t.Errorf("the answer is %v", q.err)
	}
}

// Nobody stores a trip without any leg, or a slot of a place that nobody knows. But they must not stop the others.
func TestStoredNonsenseOnALine(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	ctx := t.Context()
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(901))
	w.ok(err)
	w.luck = luckIs(false, 0.5)
	p := w.takesOff(id, CarrierOrder{}, 902)
	w.exec(`UPDATE carrier_trip SET legs = '[]'`)
	w.exec(`INSERT INTO line_slot (line, place, cell, trip_id, is_going) SELECT 'air', x, 5, t.id, false FROM carrier_trip t, unnest(ARRAY['', 'moon', 'moon base 1', 'track']) x`)
	if x := w.flight(); x == nil || x.ArrivesAt != p.ArrivesAt || len(x.Parts) == 0 {
		t.Errorf("the flight = %+v", x)
	}
	if _, err := w.Traffic(ctx, w.rival, "air", w.clock.now(), w.clock.now().Add(time.Minute)); err != nil {
		t.Error(err)
	}
	// Everybody else plans on, and no event crashes.
	w.gift(w.rival, 900_000*sim.Euro)
	other, err := w.BuyCarrier(ctx, w.rival, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(903))
	w.ok(err)
	q, err := w.QuoteCarrier(ctx, w.rival, other, CarrierOrder{})
	w.ok(err)
	_, err = w.PlanCarrierTrip(ctx, w.rival, other, CarrierOrder{DepartsAt: &q.DepartsAt}, q.Cost, key(904))
	w.ok(err)
	w.waitUntil(q.ArrivesAt)
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events have failed", n)
	}
}
