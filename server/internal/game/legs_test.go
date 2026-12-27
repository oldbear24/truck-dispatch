package game

import (
	"encoding/json"
	"math"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// far is a place in Prague where our truck does not stand.
const far = "prague-lipence"

func stagesOf(segments []SegmentView) string {
	var kinds []string
	for _, s := range segments {
		kinds = append(kinds, s.Kind)
	}
	return strings.Join(kinds, " ")
}

// positionAt places a truck as the browser does it: from the times of the
// stages and the roads of the legs, and nothing else.
func (w *world) positionAt(legs []LegView, segments []SegmentView, at int64) routing.LonLat {
	w.t.Helper()
	s := segments[0]
	for _, next := range segments[1:] {
		if next.StartsAt <= at {
			s = next
		}
	}
	share := min(1, max(0, float64(at-s.StartsAt)/float64(s.EndsAt-s.StartsAt)))
	driven := time.Duration(float64(s.DriveFrom)+share*float64(s.DriveTo-s.DriveFrom)) * time.Millisecond
	data, err := w.RoutePoints(w.t.Context(), legs[s.Leg].RouteID)
	if err != nil {
		w.t.Fatal(err)
	}
	var points []routing.Point
	if err := json.Unmarshal(data, &points); err != nil || len(points) != 2 {
		w.t.Fatalf("points = %s, %v", data, err)
	}
	a, b := points[0], points[1]
	along := float64(driven) / float64(b.Drive)
	return routing.LonLat{Lon: a.Lon + along*(b.Lon-a.Lon), Lat: a.Lat + along*(b.Lat-a.Lat)}
}

func near(a, b routing.LonLat) bool { return math.Hypot(a.Lon-b.Lon, a.Lat-b.Lat) < 0.0001 }

func TestTripStartsWithAShortDrive(t *testing.T) {
	w := newWorld(t)
	w.exec(`DELETE FROM route_cache`) // to have roads with points
	w.router = fakeRouter{drive: 4 * time.Hour}
	here := w.quote(Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_000*sim.Euro, day, 3*day)})
	order := Order{TruckID: 1, FreightID: w.offerAt(far, "hamburg-billbrook", 1_000*sim.Euro, day, 3*day)}
	q := w.quote(order)

	if len(here.Legs) != 1 || !here.Legs[0].Loaded || here.Segments[0].Kind != "load" {
		t.Errorf("a load where the truck stands: %+v, want no short drive", here)
	}
	if len(q.Legs) != 2 {
		t.Fatalf("legs = %+v, want a short drive and the main one", q.Legs)
	}
	short, main := q.Legs[0], q.Legs[1]
	if *short.FromPlace != "prague-malesice" || *short.ToPlace != far || short.Loaded || short.Meters != shortMeters ||
		*main.FromPlace != far || *main.ToPlace != "hamburg-billbrook" || !main.Loaded || main.Meters != 650_000 || short.RouteID == main.RouteID {
		t.Errorf("legs = %+v", q.Legs)
	}
	if q.From != "prague" || q.To != "hamburg" || q.Meters != 650_000+shortMeters {
		t.Errorf("quote = %+v", q)
	}

	// It costs time, hours of the driver, fuel and everything else.
	if got := stagesOf(q.Segments); got != "drive load drive unload" {
		t.Errorf("stages = %s", got)
	}
	if later := time.Duration(q.ArrivesAt-here.ArrivesAt) * time.Millisecond; later != shortDrive/4 {
		t.Errorf("it arrives %v later, want %v", later, shortDrive/4)
	}
	for i, want := range []struct {
		leg      int
		from, to time.Duration
	}{{0, 0, shortDrive}, {1, 0, 0}, {1, 0, 4 * time.Hour}, {1, 4 * time.Hour, 4 * time.Hour}} {
		if s := q.Segments[i]; s.Leg != want.leg || s.DriveFrom != want.from.Milliseconds() || s.DriveTo != want.to.Milliseconds() {
			t.Errorf("stage %d = %+v, want %+v", i, s, want)
		}
	}
	extra := sim.TripCosts{Fuel: 630, Tolls: 280, Wages: 467, Upkeep: 70} // 14 km and 20 minutes
	if got := (sim.TripCosts{Fuel: q.Costs.Fuel - here.Costs.Fuel, Tolls: q.Costs.Tolls - here.Costs.Tolls,
		Wages: q.Costs.Wages - here.Costs.Wages, Upkeep: q.Costs.Upkeep - here.Costs.Upkeep}); got != extra {
		t.Errorf("it costs %+v more, want %+v", got, extra)
	}
	if q.Profit != here.Profit-extra.Total() {
		t.Errorf("profit %d, want %d less than %d", q.Profit, extra.Total(), here.Profit)
	}

	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Errorf("repeating the request must succeed: %v", err)
	}
	k := w.truck()
	if k.Trip == nil || k.CityID != nil || k.PlaceID != nil {
		t.Fatalf("truck = %+v, want it on the road", k)
	}
	if !reflect.DeepEqual(k.Trip.Legs, q.Legs) || !reflect.DeepEqual(k.Trip.Segments, q.Segments) || k.Trip.Meters != q.Meters || k.Trip.From != "prague" {
		t.Errorf("trip = %+v, quoted %+v", k.Trip, q)
	}

	// The browser finds the truck at the right place at any time.
	for i, want := range []string{"prague-malesice", far, far, "hamburg-billbrook"} {
		if got := w.positionAt(q.Legs, q.Segments, q.Segments[i].StartsAt); !near(got, w.position(want)) {
			t.Errorf("stage %d starts at %v, want %s", i, got, want)
		}
	}
	middle := (q.Segments[0].StartsAt + q.Segments[0].EndsAt) / 2
	a, b := w.position("prague-malesice"), w.position(far)
	if got := w.positionAt(q.Legs, q.Segments, middle); !near(got, routing.LonLat{Lon: (a.Lon + b.Lon) / 2, Lat: (a.Lat + b.Lat) / 2}) {
		t.Errorf("in the middle of the short drive the truck is at %v", got)
	}

	w.arrive()
	if k := w.truck(); k.CityID == nil || *k.CityID != "hamburg" || *k.PlaceID != "hamburg-billbrook" {
		t.Errorf("truck = %+v, want it where the load went", k)
	}
	if got := w.cash(); got != sim.StartCapital+q.Profit {
		t.Errorf("balance %d, want %d as quoted", got, sim.StartCapital+q.Profit)
	}
	if r := w.report(1); !reflect.DeepEqual(r.Legs, q.Legs) || !reflect.DeepEqual(r.Segments, q.Segments) || r.Meters != q.Meters || r.Costs != q.Costs || r.Profit != q.Profit {
		t.Errorf("report = %+v, quoted %+v", r, q)
	}
}

// Where the truck stands can decide whether a delivery is late.
func TestShortDriveMakesADeliveryLate(t *testing.T) {
	w := newWorld(t)
	w.exec(`DELETE FROM route_cache`)
	w.router = fakeRouter{drive: 4 * time.Hour}
	order := Order{TruckID: 1, FreightID: w.offerAt(far, "hamburg-billbrook", 1_000*sim.Euro, day, 6*time.Hour)} // exactly the time of the main drive
	if q := w.quote(order); q.Penalty != 50*sim.Euro {
		t.Errorf("penalty %d, want one started hour", q.Penalty)
	}
	w.parkAt(1, far)
	if q := w.quote(order); q.Penalty != 0 || len(q.Legs) != 1 {
		t.Errorf("quote = %+v, want it on time without a short drive", q)
	}
}

func TestBookedLoadAtAnotherPlace(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA) // to the main place of Hamburg
	id := w.offerAt("hamburg-billbrook", "kiel-wellsee", 1_000*sim.Euro, 2*day, 5*day)
	q := w.quote(next(id))
	if len(q.Legs) != 2 || *q.Legs[0].FromPlace != "hamburg-altenwerder" || *q.Legs[0].ToPlace != "hamburg-billbrook" || q.DepartsAt != w.truck().Trip.ArrivesAt {
		t.Fatalf("quote = %+v, want a short drive after the arrival", q)
	}
	w.book(id, keyB)
	n := w.truck().Next
	if n == nil || !reflect.DeepEqual(n.Legs, q.Legs) || n.Meters != q.Meters || n.Costs != q.Costs || n.Profit != q.Profit || n.DepartsAt != q.DepartsAt || n.ArrivesAt != q.ArrivesAt {
		t.Errorf("next = %+v, quoted %+v", n, q)
	}
	w.router = nil // the arrival must not need it
	w.arrive()
	if k := w.truck(); k.Trip == nil || !reflect.DeepEqual(k.Trip.Legs, q.Legs) || !reflect.DeepEqual(k.Trip.Segments, q.Segments) || k.Trip.ArrivesAt != q.ArrivesAt {
		t.Errorf("trip = %+v, quoted %+v", k.Trip, q)
	}
	before := w.cash()
	w.arrive()
	if k := w.truck(); k.PlaceID == nil || *k.PlaceID != "kiel-wellsee" || w.cash()-before != q.Profit {
		t.Errorf("truck = %+v with %d earned, quoted %d", k, w.cash()-before, q.Profit)
	}
}

// The server is down from before the short drive ends until the truck is on its
// main leg, and then until long after the arrival.
func TestDowntimeAcrossAShortDrive(t *testing.T) {
	for _, tc := range []struct {
		name string
		down func(q Quote) []time.Time // when the server comes back
	}{
		{"in the short drive and again on the road", func(q Quote) []time.Time {
			return []time.Time{time.UnixMilli(q.Segments[0].StartsAt).Add(time.Minute), time.UnixMilli(q.Segments[2].StartsAt).Add(time.Minute), time.UnixMilli(q.ArrivesAt).Add(day)}
		}},
		{"while it loads", func(q Quote) []time.Time {
			return []time.Time{time.UnixMilli(q.Segments[1].StartsAt).Add(time.Minute), time.UnixMilli(q.ArrivesAt).Add(day)}
		}},
		{"across everything", func(q Quote) []time.Time { return []time.Time{time.UnixMilli(q.ArrivesAt).Add(10 * day)} }},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t)
			w.dispatch(keyA)
			first := time.UnixMilli(w.truck().Trip.ArrivesAt)
			id := w.offerAt("hamburg-billbrook", "kiel-wellsee", 2_000*sim.Euro, 2*day, 5*day)
			q := w.quote(next(id))
			w.book(id, keyB)
			for _, back := range tc.down(q) {
				w.clock.advance(back.Sub(w.clock.now()))
				w.start(w.db)
				w.router = nil
				if err := w.processDue(); err != nil {
					t.Fatal(err)
				}
				if k := w.truck(); k.Trip == nil {
					continue // it has arrived
				} else if !reflect.DeepEqual(k.Trip.Segments, q.Segments) || k.Trip.DepartedAt != first.UnixMilli() {
					t.Fatalf("trip = %+v, want it as quoted: %+v", k.Trip, q)
				}
				now, at := w.clock.now().UnixMilli(), w.count(`SELECT current_seq FROM trip WHERE state = 'active'`)
				if s := q.Segments[at]; now < s.StartsAt || now >= s.EndsAt {
					t.Errorf("at %d the server is at stage %d: %+v", now, at, s)
				}
			}
			if k := w.truck(); k.PlaceID == nil || *k.PlaceID != "kiel-wellsee" {
				t.Fatalf("truck = %+v, want it in Kiel", k)
			}
			w.wantBooks(first, time.UnixMilli(q.ArrivesAt))
			if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
				t.Errorf("%d events failed", n)
			}
		})
	}
}

// Somebody else moved the truck to another place of the same city after the
// player saw the plan. The old plan must not start.
func TestPlanIsForOnePlace(t *testing.T) {
	w := newWorld(t)
	order := Order{TruckID: 1, FreightID: w.offerAt(far, "hamburg-billbrook", 1_000*sim.Euro, day, 3*day)}
	p, err := w.prepare(t.Context(), w.ours, order)
	if err != nil {
		t.Fatal(err)
	}
	w.parkAt(1, "prague-uhrineves")
	tx, err := w.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	if _, err := w.complete(t.Context(), tx, w.ours, order, p); err != ErrBusy {
		t.Errorf("got %v, want ErrBusy", err)
	}
}

func TestLoadThatCannotBeReachedNow(t *testing.T) {
	w := newWorld(t)
	order := Order{TruckID: 1, FreightID: w.offerAt(far, "hamburg-billbrook", 1_000*sim.Euro, day, 3*day)}
	w.exec(`DELETE FROM route_cache WHERE from_city = to_city`)
	w.router = mapRouter{routing.ErrUnavailable}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err == nil || w.truck().Trip != nil || !w.onMarket(order.FreightID) {
		t.Errorf("dispatch: %v; want nothing to happen", err)
	}
	w.router = mapRouter{}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Errorf("dispatch: %v; want the missing road to be planned now", err)
	}
}
