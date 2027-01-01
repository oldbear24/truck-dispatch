package game

import (
	"context"
	_ "embed"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// testStops has real stops by their ids, which never change. A part of the list of all
// stops would be another one with every new region of the map.
//
//go:embed testdata/stops-of-the-tests.txt
var testStops string

func stopsOf(heading string) (list []stops.Stop) {
	_, text, _ := strings.Cut(testStops, heading+"\n")
	for _, id := range strings.Fields(text) {
		s, ok := stops.ByID(id)
		if !ok {
			break // the next heading
		}
		list = append(list, s)
	}
	return list
}

// restAreas are some real ones, where trouble can be, too.
func restAreas(n int) []stops.Stop { return stopsOf("rest areas")[:n] }

// newRoad has roads from Prague to Hamburg and on to Kiel with stops at the road,
// one every so often, and with points, so that somebody can break down there.
func newRoad(t *testing.T, every time.Duration) (w *world, along []stops.Stop) {
	t.Helper()
	w = newWorld(t)
	return w, w.addStops(every)
}

func (w *world) addStops(every time.Duration) (along []stops.Stop) {
	w.t.Helper()
	w.quiet()
	along = restAreas(60)
	var list []roadStop
	var ids []string
	for at := every; at < drive; at += every {
		s := along[len(list)]
		list, ids = append(list, roadStop{ID: s.ID, At: at.Milliseconds()}), append(ids, s.ID)
	}
	w.setStops(list, ids)
	return along
}

func (w *world) setStops(list []roadStop, ids []string) {
	w.t.Helper()
	w.exec(`UPDATE route_cache SET stops = $1, stop_ids = $2, points = '[[14.4,50.1,0],[10.0,53.5,33300000]]' WHERE from_city <> to_city AND from_place IS NOT NULL`, list, append([]string{}, ids...))
}

func stageOf(segments []SegmentView, kind string) *SegmentView {
	if i := slices.IndexFunc(segments, func(s SegmentView) bool { return s.Kind == kind }); i >= 0 {
		return &segments[i]
	}
	return nil
}

func (w *world) messages(company int64) []Message {
	w.t.Helper()
	list, err := w.Messages(w.t.Context(), company)
	if err != nil {
		w.t.Fatal(err)
	}
	return list
}

func (w *world) question() Message {
	w.t.Helper()
	list := w.messages(w.ours)
	if len(list) == 0 || !list[0].IsOpen {
		w.t.Fatalf("messages = %+v, want an open one", list)
	}
	return list[0]
}

func option(m Message, id string) Choice {
	for _, c := range m.Options {
		if c.ID == id {
			return c
		}
	}
	return Choice{}
}

func TestBreaksAreAtRealStops(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}
	q := w.quote(order)
	stop := stageOf(q.Segments, "break")
	if stop == nil || stop.Stop == nil || stop.Stop.ID != along[9].ID || stop.Stop.Near != along[9].Near {
		t.Fatalf("the first break is %+v, want it at the last rest area before 4 h 30 min, which is %+v", stop, along[9])
	}
	if stop.DriveFrom != (250 * time.Minute).Milliseconds() {
		t.Errorf("the vehicle stands after %d ms", stop.DriveFrom)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	trip := w.truck().Trip
	if !equalJSON(trip.Segments, q.Segments) || len(trip.Detours) != 0 || trip.ArrivesAt != q.ArrivesAt {
		t.Errorf("trip = %+v, quoted %+v", trip, q)
	}
	w.arrive()
	list, err := w.FinishedTrips(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	r, err := w.TripReport(t.Context(), w.ours, list[0].ID)
	if err != nil || !equalJSON(r.Segments, q.Segments) || r.Detours == nil {
		t.Errorf("report = %+v, %v", r, err)
	}
	if n := w.count(`SELECT count(*) FROM trip WHERE plan IS NOT NULL`); n != 0 {
		t.Error("a finished trip needs no plan any more")
	}
}

func equalJSON(a, b any) bool {
	x, _ := json.Marshal(a)
	y, _ := json.Marshal(b)
	return string(x) == string(y)
}

// The only place to stop is away from the road.
func TestDetourToAStop(t *testing.T) {
	w, along := newRoad(t, 9*time.Hour)
	var in, out int64
	var inRoute, outRoute string
	add := `INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points, detour_to) VALUES ('prague', 'hamburg', 'artic40', 4000, 360000, '[[1,1,0],[2,2,360000]]', $1) RETURNING id, public_id::text`
	for _, r := range []struct {
		id    *int64
		route *string
	}{{&in, &inRoute}, {&out, &outRoute}} {
		if err := w.db.QueryRow(t.Context(), add, along[0].ID).Scan(r.id, r.route); err != nil {
			t.Fatal(err)
		}
	}
	at, back := 4*time.Hour, 4*time.Hour+5*time.Minute
	w.setStops([]roadStop{{ID: along[0].ID, At: at.Milliseconds(), Back: back.Milliseconds(), In: in, InRoute: inRoute, InMs: 360_000, Out: out, OutRoute: outRoute, OutMs: 360_000, Meters: 2_500}}, nil)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}
	q := w.quote(order)
	if len(q.Detours) != 2 || q.Detours[0].RouteID != inRoute || q.Detours[1].RouteID != outRoute || q.Meters != 652_500 {
		t.Fatalf("quote = %+v, want a detour with two roads", q)
	}
	var kinds []string
	for _, s := range q.Segments {
		text := s.Kind
		if s.Detour != nil {
			text += fmt.Sprintf(" %d", *s.Detour)
		}
		if s.Stop != nil {
			text += " " + s.Stop.ID
		}
		kinds = append(kinds, text)
	}
	id := along[0].ID
	want := "load, drive, drive 0 " + id + ", break 0 " + id + ", drive 1 " + id + ", drive, " // it stands at the end of the first detour
	if got := strings.Join(kinds, ", "); !strings.HasPrefix(got, want) {
		t.Errorf("stages = %s, want them to begin with %s", got, want)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if trip := w.truck().Trip; !equalJSON(trip.Segments, q.Segments) || !equalJSON(trip.Detours, q.Detours) || trip.Meters != q.Meters {
		t.Errorf("trip = %+v, quoted %+v", trip, q)
	}
	cash := w.cash()
	w.arrive()
	if w.cash() != cash+q.Profit {
		t.Errorf("the trip brought %d, want %d", w.cash()-cash, q.Profit)
	}
	var meters int64
	w.scan(&meters, `SELECT meters FROM truck WHERE id = 1`)
	if meters != q.Meters {
		t.Errorf("the truck has driven %d m, want %d", meters, q.Meters)
	}
}

// breakDownAfter lets our truck break down after some driving.
func (w *world) breakDownAfter(at time.Duration, cause string) {
	w.t.Helper()
	var trip int64
	w.scan(&trip, `SELECT id FROM trip WHERE truck_id = 1 AND state = 'active'`)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'break_down', $2)`, w.clock.now(), breakDownPayload{trip, 0, at.Milliseconds(), cause})
	w.events()
}

func TestBreakdown(t *testing.T) {
	for _, answer := range []string{"quick", "cheap", ""} {
		t.Run("answer "+answer, func(t *testing.T) {
			w, _ := newRoad(t, 25*time.Minute)
			id := w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
			if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, keyA); err != nil {
				t.Fatal(err)
			}
			w.book(w.offer("hamburg", "kiel", 1_500*sim.Euro, 9*day, 20*day), keyB)
			planned := w.truck()
			w.breakDownAfter(2*time.Hour, "belt") // it is only a secret so far
			if k := w.truck(); !equalJSON(k, planned) || len(w.messages(w.ours)) != 0 {
				t.Fatal("nobody may know that before it happens")
			}
			happens := time.UnixMilli(planned.Trip.DepartedAt).Add((time.Hour + 2*time.Hour) / 4)
			w.clock.advance(happens.Sub(w.clock.now()))
			w.events()

			k, m := w.truck(), w.question()
			stage := stageOf(k.Trip.Segments, "repair")
			if stage == nil || *stage.Cause != "belt" || stage.StartsAt != happens.UnixMilli() || stage.DriveFrom != (2*time.Hour).Milliseconds() {
				t.Fatalf("stages = %+v, want a repair after two hours of driving", k.Trip.Segments)
			}
			if !equalJSON(k.Trip.Segments[0], planned.Trip.Segments[0]) || k.Next.DepartsAt != k.Trip.ArrivesAt {
				t.Errorf("trip = %+v and then %+v", k.Trip, k.Next)
			}
			if m.Kind != "breakdown" || m.Cause != "belt" || m.Text == "" || m.Near == "" || m.TruckName != "Božena" || m.Until != happens.Add(sim.DecideWithin).UnixMilli() || len(m.Options) != 2 {
				t.Errorf("message = %+v", m)
			}
			if n := w.count(`SELECT count(*) FROM letter WHERE id = '` + story.FirstBreakdown + `'`); n != 1 {
				t.Error("grandfather knows something about this")
			}
			w.clock.advance(10 * time.Minute)
			m = w.question()
			quick, cheap := option(m, "quick"), option(m, "cheap")
			if quick.ArrivesAt >= cheap.ArrivesAt || cheap.ArrivesAt >= k.Trip.ArrivesAt || quick.Price <= cheap.Price {
				t.Errorf("quick = %+v, cheap = %+v, without an answer %d: want each one earlier than the next", quick, cheap, k.Trip.ArrivesAt)
			}
			price := sim.CheapService.Price
			if answer != "" {
				var changed []int64
				w.OnTruckChange = func(id int64) { changed = append(changed, id) }
				if err := w.Answer(t.Context(), w.rival, m.ID, answer); !errors.Is(err, ErrNotFound) {
					t.Errorf("an answer of somebody else: %v", err)
				}
				for range 2 { // and once more
					if err := w.Answer(t.Context(), w.ours, m.ID, answer); err != nil {
						t.Fatal(err)
					}
				}
				if err := w.Answer(t.Context(), w.ours, m.ID, map[string]string{"quick": "cheap", "cheap": "quick"}[answer]); !errors.Is(err, ErrAnswered) {
					t.Errorf("another answer: %v, want ErrAnswered", err)
				}
				if c := option(m, answer); w.truck().Trip.ArrivesAt != c.ArrivesAt || len(changed) != 1 {
					t.Errorf("arrives at %d, want %d as promised", w.truck().Trip.ArrivesAt, c.ArrivesAt)
				}
				price = option(m, answer).Price
			} else {
				w.clock.advance(20 * time.Minute)
				if err := w.Answer(t.Context(), w.ours, m.ID, "quick"); !errors.Is(err, ErrTooLate) {
					t.Errorf("a late answer: %v, want ErrTooLate", err)
				}
				if w.messages(w.ours)[0].IsOpen || w.truck().Trip.ArrivesAt != k.Trip.ArrivesAt {
					t.Error("without an answer, the cheap one comes as planned")
				}
			}
			profit := *w.truck().Trip.Income
			var costs int64
			w.scan(&costs, `SELECT fuel + tolls + wages + upkeep + service FROM trip WHERE truck_id = 1 AND state = 'active'`)
			cash := w.cash()
			w.arrive()
			w.wantTrip("kiel")
			if got := w.cash() - cash; got != profit-sim.Money(costs) {
				t.Errorf("the trip brought %d, want %d", got, profit-sim.Money(costs))
			}
			trips, _ := w.FinishedTrips(t.Context(), w.ours)
			if r, err := w.TripReport(t.Context(), w.ours, trips[0].ID); err != nil || r.Costs.Service != price || stageOf(r.Segments, "repair") == nil {
				t.Errorf("report = %+v, %v; want %d for the service truck", r, err, price)
			}
			w.arrive()
			w.wantIn("kiel")
			w.wantBooksInOrder()
			w.events()
		})
	}
}

// Up to version 0.13.0, a driver waited for an answer for 30 minutes. Whoever has such a
// question when the new version starts still has all of them.
func TestAnOpenQuestionKeepsItsTime(t *testing.T) {
	for _, answer := range []string{"quick", ""} {
		t.Run("answer "+answer, func(t *testing.T) {
			w, _ := newRoad(t, 25*time.Minute)
			w.dispatch(keyA)
			w.decideWithin = 30 * time.Minute
			w.breakDownAfter(2*time.Hour, "belt")
			happens := time.UnixMilli(w.truck().Trip.DepartedAt).Add(2 * time.Hour / 4)
			w.clock.advance(happens.Sub(w.clock.now()))
			w.events()
			promised := w.truck()

			w.clock.advance(5 * time.Minute)
			w.start(w.db)
			if w.decideWithin != sim.DecideWithin || w.decideWithin >= 25*time.Minute {
				t.Fatalf("a new question gets %v, so this test shows nothing", w.decideWithin)
			}
			w.clock.advance(20 * time.Minute)
			w.events()
			m := w.question()
			if m.Until != happens.Add(30*time.Minute).UnixMilli() || w.truck().Trip.ArrivesAt != promised.Trip.ArrivesAt {
				t.Errorf("after the update, the question ends at %d and the truck arrives at %d, want %d and %d",
					m.Until, w.truck().Trip.ArrivesAt, happens.Add(30*time.Minute).UnixMilli(), promised.Trip.ArrivesAt)
			}
			want := promised.Trip.ArrivesAt
			if answer != "" {
				want = option(m, answer).ArrivesAt
				must(t, w.Answer(t.Context(), w.ours, m.ID, answer))
			}
			w.clock.advance(10 * time.Minute)
			w.events()
			if got := w.truck().Trip.ArrivesAt; got != want || got > promised.Trip.ArrivesAt || answer != "" && got == promised.Trip.ArrivesAt {
				t.Errorf("with the answer %q, the truck arrives at %d, want %d", answer, got, want)
			}
			w.arrive()
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

// The server was down when it happened. What came after it is worked out from
// that moment and not from now.
func TestBreakdownDuringDowntime(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.dispatch(keyA)
	var trip int64
	w.scan(&trip, `SELECT id FROM trip WHERE truck_id = 1`)
	at := w.clock.now().Add(2 * time.Hour / 4)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'break_down', $2)`, at, breakDownPayload{trip, 0, (2 * time.Hour).Milliseconds(), "flat_tyre"})
	w.clock.advance(9 * time.Hour)
	w.start(w.db)
	w.events()
	w.wantIn("hamburg")
	r, err := w.TripReport(t.Context(), w.ours, trip)
	if stage := stageOf(r.Segments, "repair"); err != nil || stage == nil || stage.StartsAt != at.UnixMilli() || r.Costs.Service != sim.CheapService.Price {
		t.Errorf("report = %+v, %v", r, err)
	}
	if m := w.messages(w.ours); len(m) != 1 || m[0].IsOpen || m[0].At != at.UnixMilli() {
		t.Errorf("messages = %+v", m)
	}
}

func TestNothingHappensToOldTrips(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.dispatch(keyA)
	w.exec(`UPDATE trip SET plan = NULL`) // from before version 0.10.0
	before := w.truck()
	w.breakDownAfter(time.Hour, "belt")
	w.putTrouble(along[15].ID, 6*time.Hour, 30*time.Minute)
	w.clock.advance(time.Hour)
	w.events()
	if k := w.truck(); k.Trip.ArrivesAt != before.Trip.ArrivesAt || len(w.messages(w.ours)) != 0 {
		t.Errorf("trip = %+v, want it to go on as before", k.Trip)
	}
	w.arrive()
	w.wantIn("hamburg")
}

// The map changes, so a stop can be gone in the next version, while a vehicle
// stands there, drives to it or will meet trouble next to it.
func TestStopsThatAreGone(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.onlyRoadsOf("prague", "hamburg")
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.dispatch(keyA)
	w.putTrouble(along[15].ID, 12*time.Hour, 40*time.Minute)
	w.ways()
	before, asked := w.truck(), w.question()

	// The new version does not know any of them.
	for i, s := range along {
		old, id := s.ID, fmt.Sprintf("gone%d", i)
		w.exec(`UPDATE route_cache SET stops = replace(stops::text, '"' || $1 || '"', '"' || $2 || '"')::jsonb, stop_ids = array_replace(stop_ids, $1, $2) WHERE from_city <> to_city`, old, id)
		w.exec(`UPDATE trip SET plan = replace(plan::text, '"' || $1 || '"', '"' || $2 || '"')::jsonb`, old, id)
		w.exec(`UPDATE trip_segment SET stop_id = $2 WHERE stop_id = $1`, old, id)
		w.exec(`UPDATE trouble SET stop_id = $2 WHERE stop_id = $1`, old, id)
	}
	router := w.router
	w.start(w.db)
	w.router = router
	k := w.truck()
	if k.Trip.ArrivesAt != before.Trip.ArrivesAt || k.Trip.Meters != before.Trip.Meters || len(k.Trip.Segments) != len(before.Trip.Segments) {
		t.Errorf("trip = %+v, want %+v", k.Trip, before.Trip)
	}
	if s := stageOf(k.Trip.Segments, "break"); s == nil || s.Stop != nil {
		t.Errorf("stages = %+v, want a break without the name of a place", k.Trip.Segments)
	}
	if list := w.Trouble(); len(list) != 1 || list[0].Lon != along[15].Lon {
		t.Errorf("trouble = %+v, want it where it was", list)
	}
	if m := w.question(); m.ID != asked.ID || m.Near != asked.Near {
		t.Errorf("message = %+v, want %+v", m, asked)
	}

	// It can still go around, break down and get there, and others can plan.
	if err := w.Answer(t.Context(), w.ours, asked.ID, goAround); err != nil {
		t.Fatal(err)
	}
	if got, want := w.truck().Trip.ArrivesAt, option(asked, goAround).ArrivesAt; got != want {
		t.Errorf("it arrives at %d, want %d as promised", got, want)
	}
	w.breakDownAfter(2*time.Hour, "belt")
	if q, err := w.Quote(t.Context(), w.rival, Order{TruckID: 2, To: "prague"}); err != nil || stageOf(q.Segments, "break") == nil {
		t.Errorf("quote = %+v, %v", q, err)
	}
	w.arrive() // or it breaks down before that
	if w.truck().Trip != nil {
		w.arrive()
	}
	w.wantIn("hamburg")
	if n := w.count(`SELECT count(*) FROM incident`); n != 2 {
		t.Errorf("%d things have happened, want the trouble and the breakdown", n)
	}
	if r := w.report(1); len(r.Segments) == 0 {
		t.Error("the report has no stages")
	}
	if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.beginNextTrouble(t.Context(), tx) }); err != nil {
		t.Errorf("the next trouble: %v", err)
	}
	if err := w.EndTrouble(t.Context(), 1, quietly); err != nil && !errors.Is(err, ErrEventEnded) {
		t.Errorf("an admin ends it: %v", err)
	}
}

// putTrouble starts a jam next to a stop now.
func (w *world) putTrouble(stop string, lasts, delay time.Duration) (id int64) {
	w.t.Helper()
	if err := pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) (err error) {
		id, err = w.beginTrouble(w.t.Context(), tx, "jam", stop, lasts, delay, false)
		return err
	}); err != nil {
		w.t.Fatal(err)
	}
	if err := w.loadTrouble(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
	w.events()
	return id
}

func TestTroubleOnTheRoad(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.dispatch(keyA)
	planned := w.truck().Trip
	w.clock.advance(time.Hour) // four hours of driving
	w.events()
	w.putTrouble(along[3].ID, 6*time.Hour, 40*time.Minute) // behind the truck
	if w.truck().Trip.ArrivesAt != planned.ArrivesAt || len(w.messages(w.ours)) != 0 {
		t.Error("trouble behind a truck does not matter")
	}
	w.putTrouble(along[14].ID, time.Hour, 40*time.Minute) // over before the truck is there
	if w.truck().Trip.ArrivesAt != planned.ArrivesAt {
		t.Error("trouble that is over in time does not matter")
	}
	w.putTrouble(along[15].ID, 6*time.Hour, 40*time.Minute)
	k := w.truck()
	stage := stageOf(k.Trip.Segments, "wait")
	if stage == nil || *stage.Cause != "jam" || stage.EndsAt-stage.StartsAt != (10*time.Minute).Milliseconds() || stage.DriveFrom != (16*25*time.Minute).Milliseconds() {
		t.Fatalf("stages = %+v, want 40 game minutes in the jam", k.Trip.Segments)
	}
	if k.Trip.ArrivesAt <= planned.ArrivesAt {
		t.Error("the truck has to be later")
	}
	list := w.messages(w.ours)
	if len(list) != 1 || list[0].Kind != "trouble" || list[0].Near != along[15].Near || list[0].IsOpen {
		t.Errorf("messages = %+v, want one that needs no answer, because there is no other road", list)
	}
	if n := len(w.Trouble()); n != 3 {
		t.Errorf("everybody sees %d times trouble, want 3", n)
	}

	// Who plans now, knows it before. The truck comes to it after 6 h 40 min of driving, and one hour of loading.
	if q, err := w.Quote(t.Context(), w.rival, Order{TruckID: 2, To: "prague"}); err != nil || stageOf(q.Segments, "wait") == nil {
		t.Errorf("quote = %+v, %v; want the trouble that is there for long enough", q, err)
	}
	w.clock.advance(6 * time.Hour / 4)
	if q, err := w.Quote(t.Context(), w.rival, Order{TruckID: 2, To: "prague"}); err != nil || stageOf(q.Segments, "wait") != nil {
		t.Errorf("quote = %+v, %v; want a free road", q, err)
	}
	if n := len(w.Trouble()); n != 0 {
		t.Errorf("%d times trouble is left, want none", n)
	}
	w.arrive()
	w.wantIn("hamburg")
}

func TestAdminEndsTrouble(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.dispatch(keyA)
	planned := w.truck().Trip
	id := w.putTrouble(along[15].ID, 12*time.Hour, 40*time.Minute)
	if w.truck().Trip.ArrivesAt == planned.ArrivesAt {
		t.Fatal("want the truck to wait")
	}
	quiet := func(pgx.Tx, TroubleView) error { return nil }
	if err := w.EndTrouble(t.Context(), id, quiet); err != nil {
		t.Fatal(err)
	}
	w.events()
	if k := w.truck(); !equalJSON(k.Trip.Segments, planned.Segments) || len(w.Trouble()) != 0 {
		t.Errorf("trip = %+v, want it as before", k.Trip)
	}
	if err := w.EndTrouble(t.Context(), id, quiet); !errors.Is(err, ErrEventEnded) {
		t.Errorf("ending it again: %v", err)
	}
	for _, bad := range []error{
		w.StartTrouble(t.Context(), "ufo", "prague", 2, 30, quiet),
		w.StartTrouble(t.Context(), "jam", "atlantis", 2, 30, quiet),
		w.StartTrouble(t.Context(), "jam", "prague", 13, 30, quiet),
		w.StartTrouble(t.Context(), "jam", "prague", 2, 4, quiet),
	} {
		if !errors.As(bad, new(Invalid)) && !errors.Is(bad, ErrNotFound) {
			t.Errorf("got %v, want it refused", bad)
		}
	}
}

// The server hears a moment later that a trouble is over. A vehicle that has come there in this
// moment has not waited, and one that waited already waits as planned. Both can still be stopped.
func TestAdminEndsTheTroubleWhenATruckIsThere(t *testing.T) {
	for name, early := range map[string]time.Duration{"just before": time.Second, "while it waits": -5 * time.Minute} {
		t.Run(name, func(t *testing.T) {
			w, along := newRoad(t, 25*time.Minute)
			w.dispatch(keyA)
			planned := w.truck().Trip
			id := w.putTrouble(along[3].ID, 12*time.Hour, 40*time.Minute)
			waits := w.truck().Trip
			w.clock.advance(time.UnixMilli(stageOf(waits.Segments, "wait").StartsAt).Add(-early).Sub(w.clock.now()))
			w.events()
			must(t, w.EndTrouble(t.Context(), id, func(pgx.Tx, TroubleView) error { return nil }))
			w.clock.advance(2 * time.Second)
			w.events()
			want := planned
			if early < 0 {
				want = waits
			}
			if k := w.truck(); !equalJSON(k.Trip.Segments, want.Segments) {
				t.Errorf("trip = %+v, want %+v", k.Trip.Segments, want.Segments)
			}
			w.wantSamePast(w.Game, 0)
		})
	}
}

// The road of a trip can lead past the same place twice, such as to a trailer, back, and there
// again with the load. The vehicle waits each time.
func TestTheSameTroubleTwice(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.putTrouble(along[3].ID, 20*24*time.Hour, 40*time.Minute)
	order := Order{TruckID: 1, Fetch: w.trailer(sim.Reefer, "hamburg"), FreightID: w.need(sim.Reefer, "prague", "hamburg", 20)}
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	waits := func() (list []SegmentView) {
		for _, s := range w.truck().Trip.Segments {
			if s.Kind == "wait" {
				list = append(list, s)
			}
		}
		return list
	}
	planned := waits()
	if len(planned) != 3 || planned[0].Leg != 0 || planned[2].Leg != 2 {
		t.Fatalf("it waits %+v, want once on each of three roads", planned)
	}
	for i, s := range planned {
		w.clock.advance(time.UnixMilli(s.EndsAt).Add(time.Minute).Sub(w.clock.now()))
		w.events()
		w.wantSamePast(w.Game, i)
	}
	w.stop(later, 1)
	if !equalJSON(waits(), planned) {
		t.Errorf("after it has stopped, it has waited %+v", waits())
	}
}

// detourRouter knows a way around everything, which takes 40 minutes.
type detourRouter struct {
	fakeRouter
	asked  int
	during func() // happens while the route planner is thinking
}

func (r *detourRouter) RouteAvoiding(_ context.Context, from, to, _ routing.LonLat, _ string) (routing.Route, error) {
	r.asked++
	if r.during != nil {
		r.during()
	}
	return routing.Route{Meters: 40_000, Drive: 40 * time.Minute, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: 40 * time.Minute}}}, nil
}

func TestDriveAroundTrouble(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	router := &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.router = router
	w.dispatch(keyA)
	planned := w.truck().Trip
	w.putTrouble(along[7].ID, 12*time.Hour, 60*time.Minute) // after 3 h 20 min
	for range 2 {
		if err := w.findWays(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if router.asked != 1 {
		t.Errorf("the route planner was asked %d times, want once", router.asked)
	}
	m := w.question()
	around, stay := option(m, "around"), option(m, "wait")
	leaves := time.UnixMilli(planned.DepartedAt).Add((200*time.Minute - besideTrouble) / 4)
	if around.ArrivesAt >= stay.ArrivesAt || around.ArrivesAt <= planned.ArrivesAt || stay.ArrivesAt != w.truck().Trip.ArrivesAt || m.Until != leaves.UnixMilli() {
		t.Errorf("message = %+v, want the other road to be quicker, and an answer until %d", m, leaves.UnixMilli())
	}
	w.clock.advance(30 * time.Minute)
	w.events()
	if err := w.Answer(t.Context(), w.ours, m.ID, "around"); err != nil {
		t.Fatal(err)
	}
	k := w.truck()
	if k.Trip.ArrivesAt != around.ArrivesAt || stageOf(k.Trip.Segments, "wait") != nil || len(k.Trip.Detours) != 1 || k.Trip.Meters <= planned.Meters {
		t.Errorf("trip = %+v, want it on the other road", k.Trip)
	}
	points, err := w.RoutePoints(t.Context(), k.Trip.Detours[0].RouteID)
	if err != nil || len(points) == 0 {
		t.Errorf("the page cannot draw the other road: %v", err)
	}
	w.arrive()
	w.wantIn("hamburg")

	if err := w.Answer(t.Context(), w.ours, m.ID, "wait"); !errors.Is(err, ErrAnswered) {
		t.Errorf("another answer: %v", err)
	}
}

func TestReadMessages(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.dispatch(keyA)
	w.breakDownAfter(time.Minute, "lights")
	w.clock.advance(time.Minute)
	w.events()
	count := func(want MessageCount) {
		t.Helper()
		if c, err := w.CountMessages(t.Context(), w.ours); err != nil || c != want {
			t.Errorf("%+v, %v; want %+v", c, err, want)
		}
	}
	count(MessageCount{Open: 1, Unread: 1})
	if err := w.ReadMessages(t.Context(), w.rival, 99); err != nil {
		t.Fatal(err)
	}
	count(MessageCount{Open: 1, Unread: 1})
	if err := w.ReadMessages(t.Context(), w.ours, w.question().ID); err != nil {
		t.Fatal(err)
	}
	count(MessageCount{Open: 1})
	w.clock.advance(sim.DecideWithin)
	count(MessageCount{})
}

func TestEveryCauseHasWords(t *testing.T) {
	w := &world{Game: &Game{rng: rand.New(globalSource{})}}
	for _, cause := range strings.Fields(causes()) {
		if text := story.FromTheRoad(w.rng, cause, "Nossen", 43); !strings.Contains(text, "Nossen") || strings.ContainsAny(text, "{}|<>") || strings.HasPrefix(text, "Something is wrong") {
			t.Errorf("%s: %q", cause, text)
		}
	}
}

// Many days with everything that chance can bring. Whatever happens, no event may
// fail, the books must be in order, and every truck gets where it wanted.
func TestLongTimeOnTheRoad(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.chances = true
	if err := w.startTrouble(t.Context()); err != nil {
		t.Fatal(err)
	}
	trucks := []int64{1, w.anotherTruck("prague"), w.anotherTruck("berlin")}
	cities := []string{"prague", "hamburg", "berlin", "kiel"}
	n, answers := 0, map[string]int{}
	for hour := range 24 * 12 {
		for _, id := range trucks {
			k := w.vehicle(id)
			if k.Trip != nil || k.CityID == nil {
				continue
			}
			to := cities[(slices.Index(cities, *k.CityID)+1+hour%3)%4]
			n++
			load := w.offer(*k.CityID, to, 1_500*sim.Euro, 5*day, 9*day)
			w.exec(`UPDATE freight SET tonnes = $2 WHERE id = $1`, load, 20+n%11)
			if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: id, FreightID: load}, key(n)); err != nil {
				t.Fatal(err)
			}
		}
		if hour%7 == 0 {
			w.putTrouble(along[hour%20].ID, 3*time.Hour, 35*time.Minute)
		}
		if hour%5 == 0 {
			w.putCheck(along[(hour+11)%20].ID, 4*time.Hour)
		}
		if err := w.findWays(t.Context()); err != nil {
			t.Fatal(err)
		}
		// One after the other, because an answer can change what the next one leads to.
		for more := hour%3 > 0; more; {
			more = false
			for _, m := range w.messages(w.ours) {
				if !m.IsOpen || more {
					continue
				}
				more = true
				c := m.Options[hour%len(m.Options)]
				if err := w.Answer(t.Context(), w.ours, m.ID, c.ID); err != nil {
					t.Fatalf("answer %s to %+v: %v", c.ID, m, err)
				}
				if got := w.vehicle(m.TruckID).Trip.ArrivesAt; got != c.ArrivesAt {
					t.Errorf("arrives at %d, want %d as promised", got, c.ArrivesAt)
				}
				answers[c.ID]++
			}
		}
		w.clock.advance(gameHour)
		w.events()
	}
	happened := map[string]int{}
	for _, kind := range []string{"breakdown", "trouble", "check", "too_heavy"} {
		happened[kind] = w.count(`SELECT count(*) FROM incident WHERE kind = '` + kind + `'`)
	}
	t.Logf("%d trips with %v, answers %v", n, happened, answers)
	if happened["trouble"] == 0 || answers["wait"]+answers["around"] == 0 || happened["check"] <= happened["too_heavy"] || happened["too_heavy"] == 0 {
		t.Error("nothing happened in all this time")
	}
	if bad := w.count(`SELECT count(*) FROM trip t WHERE state <> 'active' AND (fines <> (SELECT coalesce(sum(fine), 0) FROM incident i WHERE i.trip_id = t.id)
		OR service <> (SELECT coalesce(sum(price), 0) FROM incident i WHERE i.trip_id = t.id))`); bad != 0 {
		t.Errorf("%d trips paid something else than what has happened to them", bad)
	}
	if bad := w.count(`SELECT count(*) FROM (SELECT trip_id FROM incident WHERE kind = 'too_heavy' GROUP BY trip_id HAVING count(*) > 1)`); bad != 0 {
		t.Errorf("%d trips paid a fine twice", bad)
	}
	w.wantBooksInOrder()
	if bad := w.count(`SELECT count(*) FROM (SELECT s.starts_at <> lag(s.ends_at) OVER (PARTITION BY trip_id ORDER BY seq) AS gap FROM trip_segment s) x WHERE gap`); bad != 0 {
		t.Errorf("%d gaps between the stages of trips", bad)
	}
}
