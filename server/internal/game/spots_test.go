package game

import (
	"context"
	"errors"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// putBetween starts a jam somewhere between a stop and the next one of newRoad now.
func (w *world) putBetween(along []stops.Stop, i int, share float64, lasts, delay time.Duration) (id int64) {
	w.t.Helper()
	const every = 25 * time.Minute
	var points []routing.Point
	w.scan(&points, `SELECT points FROM route_cache WHERE from_city = 'prague' AND to_city = 'hamburg' LIMIT 1`)
	here := pointAt(points, time.Duration(float64(i+1)*float64(every)+share*float64(every)))
	s := spot{stop: along[i].ID, next: along[i+1].ID, share: share, between: every, lon: here.Lon, lat: here.Lat, near: "Dobkovice"}
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) (err error) {
		id, err = w.beginAt(w.t.Context(), tx, "jam", s, lasts, delay, false)
		return err
	}))
	must(w.t, w.loadTrouble(w.t.Context()))
	w.events()
	return id
}

// Whoever shares the stretch meets the trouble at the same point, and nobody else.
func TestWhichRoadsLeadOverASpot(t *testing.T) {
	road := func(list ...any) (l leg) {
		for i := 0; i < len(list); i += 2 {
			l.Stops = append(l.Stops, roadStop{ID: list[i].(string), At: (time.Duration(list[i+1].(int)) * time.Minute).Milliseconds()})
		}
		return l
	}
	s := spot{stop: "a", next: "b", share: 0.25, between: 40 * time.Minute}
	away := road("a", 20, "b", 60)
	away.Stops[1].In = 7
	for name, tc := range map[string]struct {
		l    leg
		want []time.Duration
	}{
		"the same road":                      {road("x", 10, "a", 20, "b", 60, "y", 80), []time.Duration{30 * time.Minute}},
		"from somewhere else":                {road("a", 200, "b", 240), []time.Duration{210 * time.Minute}},
		"with one more stop between them":    {road("a", 20, "x", 41, "b", 60), []time.Duration{30 * time.Minute}},
		"a bit longer":                       {road("a", 20, "b", 64), []time.Duration{31 * time.Minute}},
		"much longer":                        {road("a", 20, "b", 65), nil},
		"much shorter":                       {road("a", 20, "b", 55), nil},
		"it turns off":                       {road("a", 20, "x", 60), nil},
		"it comes from another road":         {road("x", 20, "b", 60), nil},
		"the other way":                      {road("b", 20, "a", 60), nil},
		"the second one is not at the road":  {away, nil},
		"no stops":                           {leg{}, nil},
		"twice, on a road with a round trip": {road("a", 20, "b", 60, "a", 100, "b", 140), []time.Duration{30 * time.Minute, 110 * time.Minute}},
	} {
		if got := s.on(tc.l, sim.Truck); !slices.Equal(got, tc.want) {
			t.Errorf("%s: %v, want %v", name, got, tc.want)
		}
	}
	if on, far := s.on(road("a", 20, "b", 46), sim.Van), s.on(road("a", 20, "b", 45), sim.Van); !slices.Equal(on, []time.Duration{26*time.Minute + 30*time.Second}) || far != nil {
		t.Errorf("a van, which is faster: %v and %v", on, far)
	}
	if got := (spot{stop: "a"}).on(road("x", 10, "a", 20), sim.Truck); !slices.Equal(got, []time.Duration{20 * time.Minute}) {
		t.Errorf("right beside a stop: %v", got)
	}
}

func TestTroubleBetweenTwoStops(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	w.dispatch(keyA)
	planned := w.truck().Trip
	w.clock.advance(time.Hour) // the truck has driven for 240 minutes
	w.events()
	w.putBetween(along, 8, 0.4, time.Hour, 40*time.Minute) // after 235
	if w.truck().Trip.ArrivesAt != planned.ArrivesAt || len(w.messages(w.ours)) != 0 {
		t.Error("trouble behind a truck does not matter")
	}
	w.putBetween(along, 11, 0.4, 12*time.Hour, 40*time.Minute)
	const at = 310 * time.Minute
	k := w.truck().Trip
	stage := stageOf(k.Segments, "wait")
	if stage == nil || *stage.Cause != "jam" || stage.Stop != nil || stage.DriveFrom != at.Milliseconds() || stage.EndsAt-stage.StartsAt != (10*time.Minute).Milliseconds() {
		t.Fatalf("stages = %+v, want it to wait after %v", k.Segments, at)
	}
	if m := w.messages(w.ours); len(m) != 1 || m[0].Kind != trouble || m[0].Near != "Dobkovice" || !strings.Contains(m[0].Text, "Dobkovice") {
		t.Errorf("messages = %+v", m)
	}
	list := w.Trouble()
	if x := list[len(list)-1]; x.Near != "Dobkovice" || math.Abs(x.Lon-(14.4-4.4*310/555)) > 0.01 || math.Abs(x.Lat-(50.1+3.4*310/555)) > 0.01 {
		t.Errorf("everybody sees %+v", x)
	}

	// Whoever plans now knows it, also on another server. One stop more or less at the end
	// changes nothing, but without the next stop, it is another road.
	order := Order{TruckID: 2, To: "prague"}
	must(t, other.loadTrouble(t.Context()))
	quotes := func(want bool) {
		t.Helper()
		for i, g := range []*Game{w.Game, other} {
			q, err := g.Quote(t.Context(), w.rival, order)
			must(t, err)
			if s := stageOf(q.Segments, "wait"); (s != nil) != want || s != nil && s.DriveFrom != at.Milliseconds() {
				t.Errorf("server %d: stages = %+v, want it to wait: %v", i, q.Segments, want)
			}
		}
	}
	quotes(true)
	w.exec(`UPDATE route_cache SET stops = stops - 12, stop_ids = array_remove(stop_ids, $1) WHERE from_city = 'hamburg'`, along[12].ID)
	quotes(false)
	w.arrive()
	w.wantIn("hamburg")
	w.wantBooksInOrder()
}

// lineRouter knows one other road, over some places.
type lineRouter struct {
	fakeRouter
	over func(from, to, avoid routing.LonLat) []routing.LonLat
}

func (r lineRouter) RouteAvoiding(_ context.Context, from, to, avoid routing.LonLat, _ string) (routing.Route, error) {
	road := routing.Route{Meters: 40_000, Drive: 40 * time.Minute}
	line := append(append([]routing.LonLat{from}, r.over(from, to, avoid)...), to)
	for i, p := range line {
		road.Points = append(road.Points, routing.Point{LonLat: p, Drive: road.Drive * time.Duration(i) / time.Duration(len(line)-1)})
	}
	return road, nil
}

// The other road really has to lead around that point.
func TestWayAroundASpot(t *testing.T) {
	aside := func(p routing.LonLat, lat float64) routing.LonLat {
		return routing.LonLat{Lon: p.Lon, Lat: p.Lat + lat}
	}
	for name, tc := range map[string]struct {
		over func(from, to, avoid routing.LonLat) []routing.LonLat
		want bool
	}{
		"over the same point": {func(_, _, avoid routing.LonLat) []routing.LonLat { return []routing.LonLat{avoid} }, false},
		"the same road":       {func(_, _, _ routing.LonLat) []routing.LonLat { return nil }, false},
		"another road":        {func(_, _, avoid routing.LonLat) []routing.LonLat { return []routing.LonLat{aside(avoid, 0.05)} }, true},
		"a bridge over it": {func(from, _, avoid routing.LonLat) []routing.LonLat {
			return []routing.LonLat{aside(from, 0.02), aside(avoid, 0.02), aside(avoid, -0.02)}
		}, true},
	} {
		t.Run(name, func(t *testing.T) {
			w, along := newRoad(t, 25*time.Minute)
			w.router = lineRouter{fakeRouter{drive: drive}, tc.over}
			w.dispatch(keyA)
			w.putBetween(along, 9, 0.5, 12*time.Hour, 60*time.Minute)
			w.ways()
			m := w.messages(w.ours)
			if len(m) != 1 || m[0].HasWay != tc.want || m[0].IsOpen != tc.want {
				t.Fatalf("messages = %+v, want another road: %v", m, tc.want)
			}
			if !tc.want {
				return
			}
			around := option(m[0], goAround)
			must(t, w.Answer(t.Context(), w.ours, m[0].ID, goAround))
			k := w.truck().Trip
			if k.ArrivesAt != around.ArrivesAt || stageOf(k.Segments, "wait") != nil || len(k.Detours) != 1 {
				t.Errorf("trip = %+v, want it on the other road", k)
			}
			w.arrive()
			w.wantIn("hamburg")
		})
	}
}

// Chance puts two of three somewhere on the way between two stops.
func TestChancePutsTroubleAnywhere(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	between, last, n := 0, 0, 1_500
	shares := 0.0
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		for range n {
			s, ok, err := w.busySpot(t.Context(), tx)
			if err != nil {
				return err
			}
			i := slices.IndexFunc(along, func(x stops.Stop) bool { return x.ID == s.stop })
			if !ok || i < 0 || s.near == "" {
				t.Fatalf("spot = %+v, %v", s, ok)
			}
			if s.next == "" {
				if x := along[i]; s.lon != x.Lon || s.lat != x.Lat || s.near != x.Near {
					t.Fatalf("spot = %+v, want it at %+v", s, x)
				}
				if time.Duration(i+2)*25*time.Minute >= drive {
					last++
				}
				continue
			}
			between++
			shares += s.share
			at := (float64(i+1) + s.share) * 25 / 555
			if s.next != along[i+1].ID || s.share < 0.1 || s.share > 0.9 || s.between != 25*time.Minute || math.Abs(s.lon-(14.4-4.4*at)) > 0.01 || math.Abs(s.lat-(50.1+3.4*at)) > 0.01 {
				t.Fatalf("spot = %+v, want it after %.0f minutes", s, at*555)
			}
		}
		return nil
	}))
	if part := float64(between) / float64(n-last); math.Abs(part-sim.TroubleBetweenStops) > 0.05 || math.Abs(shares/float64(between)-0.5) > 0.03 {
		t.Errorf("%d of %d are between two stops, at %.2f of the way", between, n, shares/float64(between))
	}
}

// An admin gets both kinds, always near the city.
func TestAdminStartsTroubleAnywhere(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	all := stops.All()
	near := all[slices.IndexFunc(all, func(s stops.Stop) bool {
		return canHaveTrouble(s.ID) && s.Near != "" && math.Abs(s.Lon-14.4) < 0.3 && math.Abs(s.Lat-50.1) < 0.2
	})]
	list := []roadStop{{ID: near.ID, At: (10 * time.Minute).Milliseconds()}, {ID: along[1].ID, At: (50 * time.Minute).Milliseconds()}}
	w.setStops(list, []string{near.ID, along[1].ID})
	seen := map[bool]int{}
	for i := 0; i < 60 && (seen[true] == 0 || seen[false] == 0); i++ {
		var made TroubleView
		must(t, w.StartTrouble(t.Context(), "jam", "prague", 5, 40, func(_ pgx.Tx, v TroubleView) error { made = v; return nil }))
		x := w.Trouble()[0]
		if made.ID != x.ID || made.Near != x.Near || x.Near == "" || x.stop != near.ID || x.next != "" && x.next != along[1].ID {
			t.Fatalf("started %+v and sees %+v", made, x)
		}
		seen[x.next != ""]++
		if err := w.StartTrouble(t.Context(), "jam", "prague", 5, 40, quietly); !errors.As(err, new(Invalid)) {
			t.Fatalf("one more at the same stop: %v", err)
		}
		must(t, w.EndTrouble(t.Context(), x.ID, func(_ pgx.Tx, v TroubleView) error {
			if v.Near != x.Near {
				t.Errorf("ended near %s, want %s", v.Near, x.Near)
			}
			return nil
		}))
	}
	if seen[true] == 0 || seen[false] == 0 {
		t.Errorf("between two stops: %v", seen)
	}

	// The time on a road for vans is another one, so it stands right beside the stop there.
	w.exec(`UPDATE route_cache SET is_replaced = true WHERE vehicle_class = 'van35' AND from_city <> to_city`)
	w.exec(`UPDATE route_cache SET vehicle_class = 'van35' WHERE vehicle_class = 'artic40' AND from_city <> to_city AND from_place IS NOT NULL AND NOT is_replaced`)
	for range 12 {
		must(t, w.StartTrouble(t.Context(), "jam", "prague", 5, 40, quietly))
		x := w.Trouble()[0]
		if x.stop != near.ID || x.next != "" || x.Near != near.Near {
			t.Fatalf("on a road for vans: %+v", x)
		}
		must(t, w.EndTrouble(t.Context(), x.ID, quietly))
	}
}
