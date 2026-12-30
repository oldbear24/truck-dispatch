package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// flatRouter knows a road from every place to every other one, a little longer than a
// straight line, on which a van drives 60 km in an hour.
type flatRouter struct {
	detourRouter
	mu    *sync.Mutex
	roads *[]string // that somebody has asked for, by class
	fail  error
}

func newFlatRouter() flatRouter {
	return flatRouter{detourRouter{fakeRouter: fakeRouter{drive: drive}}, &sync.Mutex{}, &[]string{}, nil}
}

func (r flatRouter) Route(_ context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	r.mu.Lock()
	defer r.mu.Unlock()
	*r.roads = append(*r.roads, class)
	if r.fail != nil {
		return routing.Route{}, r.fail
	}
	meters := routing.Distance(from, to) * 1.25
	takes := time.Duration(meters/1000*60) * time.Second
	return routing.Route{Meters: int64(meters), Drive: takes, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: takes}}}, nil
}

// newWorkshop is newRoad with a workshop in Prague, whose service trucks find their way.
func newWorkshop(t *testing.T, level int) (w *world, router flatRouter) {
	t.Helper()
	w, _ = newRoad(t, 25*time.Minute)
	router = newFlatRouter()
	w.router = router
	if level > 2 {
		w.exec(`UPDATE yard SET size = 'medium' WHERE id = 1`)
	}
	w.stands(1, sim.Workshop, level)
	return w, router
}

func (w *world) serviceTrucks(viewer int64) []ServiceTruckView {
	w.t.Helper()
	list, err := w.ServiceTrucks(w.t.Context(), viewer)
	must(w.t, err)
	return list
}

func (w *world) calls() []CallView {
	w.t.Helper()
	list, err := w.Calls(w.t.Context(), w.ours)
	must(w.t, err)
	return list
}

// breaksDown sends our truck to Hamburg and lets it stand after some minutes of driving.
func (w *world) breaksDown(at time.Duration) Message {
	w.t.Helper()
	must(w.t, w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 20), Service: new(false)}, keyA))
	w.breakDownNow(at, "belt")
	stage := stageOf(w.truck().Trip.Segments, "load")
	w.clock.advance(time.UnixMilli(stage.EndsAt).Add(at / 4).Sub(w.clock.now()))
	w.events()
	must(w.t, w.findHelp(w.t.Context()))
	return w.question()
}

func TestOwnServiceTruckHelps(t *testing.T) {
	w, _ := newWorkshop(t, 1)
	if list := w.serviceTrucks(w.ours); len(list) != 1 || list[0].Name != "Helper" || list[0].Job != nil || !*list[0].HelpsOthers || list[0].City != "prague" || len(w.serviceTrucks(w.rival)) != 0 {
		t.Fatalf("service trucks = %+v, and a rival sees %+v", list, w.serviceTrucks(w.rival))
	}
	m := w.breaksDown(40 * time.Minute)
	own, cheap := option(m, ownHelp), option(m, "cheap")
	if len(m.Options) != 3 || own.ServiceTruck == nil || own.ServiceTruck.CompanyID != w.ours || own.ServiceTruck.Name != "Helper" || cheap.ServiceTruck != nil {
		t.Fatalf("options = %+v", m.Options)
	}
	var meters, takes int64
	w.scan(&meters, `SELECT r.meters FROM help_road h JOIN route_cache r ON r.id = h.route_id`)
	w.scan(&takes, `SELECT r.drive_ms FROM help_road h JOIN route_cache r ON r.id = h.route_id`)
	now := w.clock.now()
	comes := now.Add((sim.ServiceTruckStarts + ms(takes)) / 4).UnixMilli()
	if own.Price != sim.ServiceDrive(meters) || meters < 20_000 || meters > 60_000 || own.ServiceTruck.ComesAt != comes || own.ArrivesAt >= cheap.ArrivesAt || own.Price >= cheap.Price {
		t.Errorf("own = %+v, %+v for %d m; cheap = %+v", own, own.ServiceTruck, meters, cheap)
	}
	for range 2 { // a double click
		must(t, w.Answer(t.Context(), w.ours, m.ID, ownHelp))
	}
	k := w.truck()
	stage := stageOf(k.Trip.Segments, "repair")
	list := w.serviceTrucks(w.ours)
	j := list[0].Job
	if k.Trip.ArrivesAt != own.ArrivesAt || j == nil || j.Kind != ownHelp || *j.TruckID != 1 || j.Cause != "belt" || j.Near != m.Near || j.ReadyAt != stage.EndsAt || j.ThereAt != comes || j.ReadyAt-j.ThereAt != (10*time.Minute).Milliseconds() ||
		j.ThereAt-j.StartsAt != takes/4 || j.BackAt-j.ReadyAt != takes/4 || *j.Costs != own.Price || *j.Pays != 0 {
		t.Errorf("job = %+v for the stage %+v", j, stage)
	}
	if seen := w.serviceTrucks(w.rival); len(seen) != 1 || seen[0].Job == nil || seen[0].Job.Pays != nil || seen[0].Job.Costs != nil || seen[0].HelpsOthers != nil || seen[0].CompanyName != "Ours" {
		t.Errorf("a rival sees %+v", seen)
	}
	if data, err := w.RoutePoints(t.Context(), j.RouteID); err != nil || len(data) < 10 {
		t.Errorf("road = %s, %v", data, err)
	}
	w.arrive()
	w.passGame(day)
	if list := w.serviceTrucks(w.ours); list[0].Job != nil || len(w.serviceTrucks(w.rival)) != 0 {
		t.Errorf("service trucks = %+v, want it at home", list)
	}
	trip := int64(w.count(`SELECT max(id) FROM trip WHERE truck_id = 1`))
	r := w.report(trip)
	if r.Costs.Service != own.Price || len(r.Helpers) != 1 || r.Helpers[0] != (HelperOfTrip{ownHelp, "Helper", w.ours, "Ours"}) || len(w.lines("service_job")) != 0 {
		t.Errorf("report = %+v, %+v", r.Costs, r.Helpers)
	}
	w.wantBooksInOrder()
}

// A company without a workshop sees the service trucks of others near by, and pays for them.
func TestNeighbourHelps(t *testing.T) {
	w, _ := newWorkshop(t, 1)
	w.park(2, "prague")
	must(t, w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, To: "hamburg"}, keyA))
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $1, 'break_down', jsonb_build_object('tripId', id, 'leg', 0, 'at', 2400000, 'cause', 'battery') FROM trip`, w.clock.now().Add(10*time.Minute))
	w.passGame(40 * time.Minute)
	must(t, w.findHelp(t.Context()))
	m := w.messages(w.rival)[0]
	x := option(m, neighbourHelp)
	if len(m.Options) != 3 || option(m, ownHelp).ID != "" || x.ServiceTruck == nil || x.ServiceTruck.CompanyID != w.ours || x.Price >= option(m, "quick").Price {
		t.Fatalf("options = %+v", m.Options)
	}
	helper := w.serviceTrucks(w.ours)[0].ID
	must(t, w.SetServiceTruck(t.Context(), w.ours, helper, nil, new(false)))
	if m := w.messages(w.rival)[0]; option(m, neighbourHelp).ID != "" {
		t.Errorf("it helps although its owner has switched that off: %+v", m.Options)
	}
	if err := w.Answer(t.Context(), w.rival, m.ID, neighbourHelp); !errors.Is(err, ErrServiceBusy) {
		t.Errorf("asking for it anyway: %v", err)
	}
	must(t, w.SetServiceTruck(t.Context(), w.ours, helper, new("Anton"), new(true)))
	if err := w.SetServiceTruck(t.Context(), w.rival, helper, new("Mine"), nil); !errors.Is(err, ErrNotFound) {
		t.Errorf("renaming that of somebody else: %v", err)
	}
	cash := w.cash()
	x = option(w.messages(w.rival)[0], neighbourHelp)
	must(t, w.AnswerWith(t.Context(), w.rival, m.ID, neighbourHelp, x.ServiceTruck.ID))
	if k := w.as(w.rival, 2); k.Trip.ArrivesAt != x.ArrivesAt || k.Trip.Segments[len(k.Trip.Segments)-1].EndsAt != x.ArrivesAt {
		t.Errorf("trip = %+v, want it there at %d", k.Trip, x.ArrivesAt)
	}
	v := w.serviceTrucks(w.ours)[0]
	if v.Name != "Anton" || v.Job == nil || v.Job.Kind != neighbourHelp || *v.Job.Pays != x.Price || w.cash() != cash {
		t.Fatalf("service truck = %+v, %+v", v, v.Job)
	}
	w.clock.advance(time.UnixMilli(v.Job.ReadyAt).Sub(w.clock.now()))
	w.events()
	l := w.lines("service_job")
	if len(l) != 1 || l[0].Amount != x.Price-*v.Job.Costs || w.cash() != cash+l[0].Amount || l[0].Parts["service_income"] != int(x.Price) || *l[0].What != "Empty battery, near "+m.Near || *l[0].Yard != "prague" || l[0].At != v.Job.ReadyAt {
		t.Errorf("statement = %+v", l)
	}
	w.passGame(2 * day)
	if n := w.count(`SELECT service FROM trip WHERE truck_id = 2`); n != int(x.Price) {
		t.Errorf("the trip has paid %d for the help, want %d", n, x.Price)
	}
	if n := w.count(`SELECT count(*) FROM (SELECT transaction_id FROM ledger_entry GROUP BY transaction_id HAVING sum(amount) <> 0)`); n != 0 {
		t.Errorf("%d transactions do not add up", n)
	}
}

// Whatever happens after somebody has sent a service truck: the vehicle drives on at the
// moment that was promised, and nobody waits for one that does not come.
func TestThePromiseOfAServiceTruckHolds(t *testing.T) {
	for name, happens := range map[string]func(w *world){
		"nothing":            func(*world) {},
		"trouble later":      func(w *world) { w.putTrouble(restAreas(60)[4].ID, 12*time.Hour, 50*time.Minute) },
		"trouble right here": func(w *world) { w.putBetween(restAreas(60), 1, 0.4, 12*time.Hour, 50*time.Minute) },
		"a weight check":     func(w *world) { w.putCheck(restAreas(60)[3].ID, 24*time.Hour) },
		"the workshop is torn down": func(w *world) {
			_, err := w.TearDown(w.t.Context(), w.ours, 1, 1, key(50))
			must(w.t, err)
		},
		"the buildings sleep": func(w *world) { w.exec(`UPDATE yard_books SET is_asleep = true`) },
		"the yard moves":      func(w *world) { must(w.t, w.MoveYard(w.t.Context(), w.ours, 1, w.free("prague")[1], key(50))) },
		"another breakdown":   func(w *world) { w.breakDownNow(3*time.Hour, "lights") },
		"the server is away": func(w *world) {
			w.clock.advance(20 * time.Hour)
			g, err := New(w.t.Context(), w.db, newFlatRouter(), Config{Now: w.clock.now, Cities: w.cities})
			must(w.t, err)
			w.Game = g
		},
	} {
		t.Run(name, func(t *testing.T) {
			w, _ := newWorkshop(t, 1)
			m := w.breaksDown(40 * time.Minute)
			must(t, w.Answer(t.Context(), w.ours, m.ID, ownHelp))
			trip, job := w.truck().Trip, *w.serviceTrucks(w.ours)[0].Job
			promised := stageOf(trip.Segments, "repair")
			happens(w)
			w.events()
			const stands = `SELECT count(*) FROM trip_segment WHERE trip_id = %d AND kind = 'repair' AND starts_at = to_timestamp(%d / 1000.0) AND ends_at = to_timestamp(%d / 1000.0)`
			same := func(when string) {
				t.Helper()
				if n := w.count(fmt.Sprintf(stands, trip.ID, promised.StartsAt, promised.EndsAt)); n != 1 {
					t.Errorf("%s, the vehicle does not stand from %d to %d any more: %+v", when, promised.StartsAt, promised.EndsAt, w.truck().Trip)
				}
				if n := w.count(fmt.Sprintf(`SELECT count(*) FROM service_job WHERE ready_at = to_timestamp(%d / 1000.0) AND there_at = to_timestamp(%d / 1000.0) AND back_at = to_timestamp(%d / 1000.0)`, job.ReadyAt, job.ThereAt, job.BackAt)); n != 1 {
					t.Errorf("%s, the service truck has other times", when)
				}
			}
			same("then")
			w.steps(4 * time.Hour)
			same("after some hours")
			w.clock.advance(3 * day)
			w.events()
			same("at the end")
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

// One service truck and many who want it, on two servers. One gets it, and the others can
// still choose something else.
func TestOneServiceTruckForOneVehicle(t *testing.T) {
	w, _ := newWorkshop(t, 1)
	other, err := New(t.Context(), w.db, w.router, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	trucks := []int64{1, w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague")}
	for i, id := range trucks {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "hamburg", Service: new(false)}, key(i+1)))
	}
	for w.count(`SELECT count(*) FROM call_spot`) == 0 { // not every road leads somewhere near
		must(t, w.findSpots(t.Context()))
	}
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $1, 'break_down', jsonb_build_object('tripId', id, 'leg', 0, 'at', 2400000, 'cause', 'belt') FROM trip`, w.clock.now().Add(10*time.Minute))
	w.passGame(40 * time.Minute)
	must(t, w.findHelp(t.Context()))
	list := w.messages(w.ours)
	if len(list) != len(trucks) {
		t.Fatalf("%d messages", len(list))
	}
	w.exec(`UPDATE yard SET calls_at = $1 WHERE id = 1`, w.clock.now())
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'new_calls', $2)`, w.clock.now(), newCallsPayload{1, w.clock.now().UnixMilli()})
	w.events()
	call, helper := w.calls()[0].ID, w.serviceTrucks(w.ours)[0].ID
	var wg sync.WaitGroup
	var mu sync.Mutex
	sent := 0
	try := func(what func() error) {
		wg.Go(func() {
			err := what()
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				sent++
			} else if !errors.Is(err, ErrServiceBusy) && !errors.Is(err, ErrCallGone) {
				t.Error(err)
			}
		})
	}
	for i, m := range list {
		try(func() error {
			return []*Game{w.Game, other}[i%2].AnswerWith(t.Context(), w.ours, m.ID, ownHelp, helper)
		})
	}
	try(func() error { return other.TakeCall(t.Context(), w.ours, call, helper, key(60)) })
	try(func() error { return w.TakeCall(t.Context(), w.ours, call, helper, key(61)) })
	wg.Wait()
	if n := w.count(`SELECT count(*) FROM service_job`); sent != 1 || n != 1 {
		t.Errorf("%d of them have sent it, and it has %d jobs", sent, n)
	}
	for _, m := range w.messages(w.ours) {
		if m.IsOpen {
			if option(m, ownHelp).ID != "" {
				t.Errorf("it can still be sent: %+v", m.Options)
			}
			must(t, w.Answer(t.Context(), w.ours, m.ID, "quick"))
		}
	}
	w.clock.advance(3 * day)
	w.events()
	w.wantBooksInOrder()
}

func TestNoServiceTruckComes(t *testing.T) {
	for name, tc := range map[string]struct {
		at     time.Duration
		change func(w *world, r *flatRouter)
	}{
		"too far away":          {at: 4 * time.Hour},
		"no road":               {at: 40 * time.Minute, change: func(_ *world, r *flatRouter) { r.fail = routing.ErrNoRoute }},
		"the buildings sleep":   {at: 40 * time.Minute, change: func(w *world, _ *flatRouter) { w.exec(`UPDATE yard_books SET is_asleep = true`) }},
		"the workshop has gone": {at: 40 * time.Minute, change: func(w *world, _ *flatRouter) { w.exec(`DELETE FROM building`) }},
	} {
		t.Run(name, func(t *testing.T) {
			w, router := newWorkshop(t, 1)
			if tc.change != nil {
				tc.change(w, &router)
				w.router = router
			}
			m := w.breaksDown(tc.at)
			if len(m.Options) != 2 {
				t.Errorf("options = %+v", m.Options)
			}
			if err := w.Answer(t.Context(), w.ours, m.ID, ownHelp); !errors.Is(err, ErrServiceBusy) {
				t.Errorf("sending it anyway: %v", err)
			}
			asked := len(*router.roads)
			must(t, w.findHelp(t.Context())) // once is enough
			if n := len(*router.roads); n != asked {
				t.Errorf("%d more roads", n-asked)
			}
			must(t, w.Answer(t.Context(), w.ours, m.ID, "cheap"))
			w.arrive()
			w.wantIn("hamburg")
		})
	}
	t.Run("the route planner is away", func(t *testing.T) {
		w, router := newWorkshop(t, 1)
		router.fail = routing.ErrUnavailable
		w.router = router
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Service: new(false)}, keyA))
		w.breakDownNow(40*time.Minute, "belt")
		w.passGame(40 * time.Minute)
		if err := w.findHelp(t.Context()); !errors.Is(err, routing.ErrUnavailable) || len(w.question().Options) != 2 {
			t.Errorf("without a route planner: %v", err)
		}
		w.router = newFlatRouter() // it is back
		must(t, w.findHelp(t.Context()))
		if len(w.question().Options) != 3 {
			t.Errorf("options = %+v", w.question().Options)
		}
	})
}

// callsNow lets strangers call until there are so many.
func (w *world) callsNow(n int) []CallView {
	w.t.Helper()
	for range 4 {
		must(w.t, w.findSpots(w.t.Context()))
	}
	for range 200 {
		if list := w.calls(); len(list) >= n {
			return list
		}
		w.clock.advance(sim.NewCalls)
		w.events()
	}
	w.t.Fatalf("only %d calls", len(w.calls()))
	return nil
}

func TestCallsOfStrangers(t *testing.T) {
	w, router := newWorkshop(t, 1)
	w.passGame(3 * time.Hour)
	if n := len(w.calls()); n != 0 {
		t.Errorf("%d calls, and no road is known", n)
	}
	c := w.callsNow(2)[0]
	if slices.Contains(*router.roads, routing.Artic40) {
		t.Error("a service truck has the roads of a big truck")
	}
	site := w.home().Site
	if c.YardID != 1 || c.Km < 3 || c.Km > 100 || c.DriveMinutes < 5 || c.DriveMinutes > 75 || c.WorkMinutes < 20 || c.WorkMinutes > 90 || c.Pays <= c.Costs || c.Costs < 10*sim.Euro || c.Until <= w.clock.now().UnixMilli() || c.Near == "" ||
		routing.Distance(routing.LonLat{Lon: c.Lon, Lat: c.Lat}, routing.LonLat{Lon: site.Lon, Lat: site.Lat}) > farthestSpot || c.ThereAt <= w.clock.now().Add(sim.ServiceTruckStarts/4).UnixMilli() {
		t.Errorf("call = %+v", c)
	}
	if list, err := w.Calls(t.Context(), w.rival); err != nil || list == nil || len(list) != 0 {
		t.Errorf("a rival sees %+v, %v", list, err)
	}
	helper := w.serviceTrucks(w.ours)[0].ID
	for name, tc := range map[string]struct{ err, want error }{
		"by a rival":          {w.TakeCall(t.Context(), w.rival, c.ID, helper, key(1)), ErrCallGone},
		"with another truck":  {w.TakeCall(t.Context(), w.ours, c.ID, helper+99, key(2)), ErrNotFound},
		"that does not exist": {w.TakeCall(t.Context(), w.ours, c.ID+99, helper, key(3)), ErrCallGone},
		"while the buildings sleep": {func() error {
			w.exec(`UPDATE yard_books SET is_asleep = true`)
			return w.TakeCall(t.Context(), w.ours, c.ID, helper, key(4))
		}(), ErrServiceGone},
	} {
		if !errors.Is(tc.err, tc.want) {
			t.Errorf("taking it %s: %v, want %v", name, tc.err, tc.want)
		}
	}
	w.exec(`UPDATE yard_books SET is_asleep = false`)
	cash := w.cash()
	for range 2 {
		must(t, w.TakeCall(t.Context(), w.ours, c.ID, helper, key(5)))
	}
	j := w.serviceTrucks(w.ours)[0].Job
	if j == nil || j.Kind != strangerHelp || j.TruckID != nil || *j.Vehicle != c.Vehicle || j.Near != c.Near || j.RouteID != c.RouteID || j.ThereAt/1000 != c.ThereAt/1000 || j.ReadyAt-j.ThereAt != int64(c.WorkMinutes)*15_000 || *j.Pays != c.Pays || *j.Costs != c.Costs {
		t.Fatalf("job = %+v for %+v", j, c)
	}
	rest := w.calls()
	if slices.ContainsFunc(rest, func(x CallView) bool { return x.ID == c.ID }) || len(rest) == 0 {
		t.Errorf("open calls = %+v", rest)
	}
	if err := w.TakeCall(t.Context(), w.ours, rest[0].ID, helper, key(6)); !errors.Is(err, ErrServiceBusy) {
		t.Errorf("two at once: %v", err)
	}
	if err := w.TakeCall(t.Context(), w.ours, c.ID, helper, key(7)); !errors.Is(err, ErrCallGone) {
		t.Errorf("the same one again: %v", err)
	}
	w.clock.advance(time.UnixMilli(j.ReadyAt).Sub(w.clock.now()) - time.Millisecond)
	w.events()
	if w.cash() != cash {
		t.Error("the stranger pays before the work is done")
	}
	w.clock.advance(time.Millisecond)
	w.events()
	if l := w.lines("service_job"); len(l) != 1 || l[0].Amount != c.Pays-c.Costs || w.cash() != cash+c.Pays-c.Costs || !strings.HasSuffix(*l[0].What, ", near "+c.Near) {
		t.Errorf("statement = %+v", l)
	}
	if w.serviceTrucks(w.ours)[0].Job == nil {
		t.Error("it is back already")
	}
	w.clock.advance(time.UnixMilli(j.BackAt).Sub(w.clock.now()))
	w.events()
	if w.serviceTrucks(w.ours)[0].Job != nil {
		t.Error("it is not back in time")
	}
	w.wantBooksInOrder()
}

// How many call, and when nobody does.
func TestHowManyStrangersCall(t *testing.T) {
	w, router := newWorkshop(t, 3)
	w.own = rand.New(rand.NewPCG(6, 6))
	for range 40 {
		must(t, w.findSpots(t.Context()))
	}
	if n := w.count(`SELECT count(*) FROM call_spot`); n < spotsOfSite || n >= spotsOfSite+spotsAtOnce {
		t.Errorf("%d places are known, want %d", n, spotsOfSite)
	}
	asked := len(*router.roads)
	must(t, w.findSpots(t.Context()))
	if n := len(*router.roads); n != asked {
		t.Errorf("it looks for %d more", n-asked)
	}
	w.passGame(4 * time.Hour)
	seen, count, looks := map[int64]bool{}, map[int]int{}, 150
	for range looks {
		w.clock.advance(sim.NewCalls)
		w.events()
		list := w.calls()
		count[len(list)]++
		for i, c := range list {
			seen[c.ID] = true
			if i > 0 && c.RouteID == list[i-1].RouteID {
				t.Fatalf("two stand at the same place: %+v", list)
			}
		}
	}
	if count[0] > looks/10 || count[2] < looks/10 || count[3] == 0 || count[4] != 0 || len(seen) < looks/8 {
		t.Errorf("%d different calls, and so many at once: %v", len(seen), count)
	}
	if n := w.count(`SELECT count(*) FROM service_call`); n > 5 {
		t.Errorf("%d old calls are still there", n)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'new_calls' AND done_at IS NULL`); n != 1 {
		t.Errorf("%d events wait", n)
	}

	// Two service trucks, two strangers.
	trucks := w.serviceTrucks(w.ours)
	if len(trucks) != 2 || trucks[1].Name != "Second helper" {
		t.Fatalf("service trucks = %+v", trucks)
	}
	list := w.callsNow(2)
	must(t, w.TakeCall(t.Context(), w.ours, list[0].ID, trucks[0].ID, key(70)))
	must(t, w.TakeCall(t.Context(), w.ours, list[1].ID, trucks[1].ID, key(71)))
	w.exec(`DELETE FROM service_call WHERE taken_at IS NULL`)
	w.exec(`UPDATE service_job SET back_at = back_at + interval '9 hours'`)
	for range 20 {
		w.clock.advance(sim.NewCalls)
		w.events()
	}
	if n := len(w.calls()); n != 0 {
		t.Errorf("%d call although both are away", n)
	}
	w.exec(`UPDATE service_job SET back_at = ready_at`)
	w.callsNow(1)

	// Without a player, nobody calls, and then they come back.
	w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now().Add(-sim.CallsWait))
	for range 24 {
		w.clock.advance(time.Hour)
		w.events()
	}
	if n := w.count(`SELECT count(*) FROM service_call WHERE taken_at IS NULL`); n != 0 {
		t.Errorf("%d call somebody who is not there", n)
	}
	w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now())
	w.callsNow(1)

	// Another place has other roads, and without a workshop, there are none.
	must(t, w.MoveYard(t.Context(), w.ours, 1, w.free("prague")[0], key(80)))
	if n := len(w.calls()); n != 0 {
		t.Errorf("%d calls from the old place", n)
	}
	w.callsNow(1)
	_, err := w.TearDown(t.Context(), w.ours, 1, 1, key(81))
	must(t, err)
	w.passGame(day)
	if n := len(w.calls()) + len(w.serviceTrucks(w.ours)) + w.count(`SELECT count(*) FROM game_event WHERE kind = 'new_calls' AND done_at IS NULL`) + w.count(`SELECT count(*) FROM service_call WHERE taken_at IS NULL`); n != 0 {
		t.Errorf("%d things go on without a workshop", n)
	}
	w.stands(1, sim.Workshop, 1)
	if list := w.serviceTrucks(w.ours); len(list) != 1 || list[0].ID != trucks[0].ID {
		t.Errorf("service trucks = %+v, want the same as before", list)
	}
}

// waits puts strangers on the road, however many are there already, and returns all of them.
func (w *world) waits(n int) []CallView {
	w.t.Helper()
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		for range n {
			if err := w.addCall(w.t.Context(), tx, 1, w.home().Site.ID); err != nil {
				return err
			}
		}
		return nil
	}))
	return w.calls()
}

// A mechanic helps three strangers in a day of the game and not one more, whatever the
// player does with the workshop and the yard. Vehicles that wait get help all the same.
func TestAMechanicNeedsARest(t *testing.T) {
	w, _ := newWorkshop(t, 1)
	for range 6 {
		must(t, w.findSpots(t.Context()))
	}
	_, midnight := w.midnights(w.clock.now())
	w.clock.advance(midnight.Sub(w.clock.now()))
	w.events()
	_, midnight = w.midnights(w.clock.now())
	helper, keys := w.serviceTrucks(w.ours)[0].ID, 100
	left := func(when string, want int, text string) {
		t.Helper()
		v := w.serviceTrucks(w.ours)[0]
		if v.ID != helper || *v.CallsLeft != want || *v.CallsText != text || *v.MoreCallsAt != midnight.UnixMilli() {
			t.Errorf("%s: %d calls left, %q, more at %d, want %d, %q, %d", when, *v.CallsLeft, *v.CallsText, *v.MoreCallsAt, want, text, midnight.UnixMilli())
		}
	}
	take := func() error {
		keys++
		return w.TakeCall(t.Context(), w.ours, w.waits(1)[0].ID, helper, key(keys))
	}
	home := func() { // it is back at once
		w.exec(`UPDATE service_job SET starts_at = $1, there_at = $1, ready_at = $1, back_at = $1 WHERE back_at > $1`, w.clock.now())
	}
	const enough = "The mechanic has done enough for today. New calls come after midnight."
	left("in the morning", 3, "3 more calls today.")
	must(t, take())
	left("on the way to the first one", 2, "2 more calls today.")
	w.clock.advance(time.Minute)
	home()
	must(t, take())
	w.clock.advance(time.Minute)
	home()
	left("after two", 1, "1 more call today.")

	// The third one is the last one.
	w.clock.advance(midnight.Add(-time.Hour).Sub(w.clock.now()))
	w.events()
	w.waits(1)
	must(t, take())
	left("after three", 0, enough)
	if n := w.count(`SELECT count(*) FROM service_call WHERE taken_at IS NULL`); n != 0 {
		t.Errorf("%d strangers still wait", n)
	}
	home()
	nobody := func(when string) {
		t.Helper()
		for range 3 {
			w.clock.advance(time.Minute)
			w.events()
		}
		if n := len(w.calls()); n != 0 {
			t.Errorf("%s: %d calls", when, n)
		}
		left(when, 0, enough)
		if err := w.AddCall(t.Context(), 1, func(pgx.Tx, FinishedYard) error { return nil }); !errors.Is(err, ErrServiceTired) {
			t.Errorf("%s, a call by an admin: %v", when, err)
		}
	}
	nobody("later")
	if err := take(); !errors.Is(err, ErrServiceTired) {
		t.Errorf("a fourth one: %v", err)
	}
	w.exec(`DELETE FROM service_call WHERE taken_at IS NULL`)
	must(t, w.MoveYard(t.Context(), w.ours, 1, w.free("prague")[1], key(70)))
	nobody("in another place")
	_, err := w.TearDown(t.Context(), w.ours, 1, 1, key(71))
	must(t, err)
	w.stands(1, sim.Workshop, 1)
	nobody("in a new workshop")

	// Nobody who waits on the road has to do without it.
	w.breaksDown(40 * time.Minute)
	must(t, w.Answer(t.Context(), w.ours, w.question().ID, ownHelp))
	if j := w.serviceTrucks(w.ours)[0].Job; j == nil || j.Kind != ownHelp {
		t.Errorf("job = %+v, want the own truck", j)
	}

	// A new day.
	w.clock.advance(midnight.Sub(w.clock.now()))
	w.events()
	_, midnight = w.midnights(w.clock.now())
	left("on the next day", 3, "3 more calls today.")
	home()
	w.callsNow(1)
	if list := w.serviceTrucks(w.rival); len(list) != 0 {
		t.Fatalf("a rival sees %+v", list)
	}
	must(t, take())
	if v := w.serviceTrucks(w.rival)[0]; v.CallsLeft != nil || v.MoreCallsAt != nil || v.CallsText != nil {
		t.Errorf("a rival knows that %q", *v.CallsText)
	}

	// What begins before midnight counts for that day, although it is done on the next one.
	w.clock.advance(midnight.Add(-time.Minute).Sub(w.clock.now()))
	w.events()
	home()
	must(t, take())
	left("a minute before midnight", 1, "1 more call today.")
	w.clock.advance(time.Minute)
	w.events()
	_, midnight = w.midnights(w.clock.now())
	left("at midnight", 3, "3 more calls today.")
	if w.serviceTrucks(w.ours)[0].Job == nil {
		t.Error("it is back already")
	}
	w.wantBooksInOrder()
}

// Two service trucks, two servers and many taps at once: each truck gets its last call for
// today, and then nobody waits any more.
func TestNoFourthStrangerFromTwoServers(t *testing.T) {
	w, _ := newWorkshop(t, 3)
	other, err := New(t.Context(), w.db, w.router, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	for range 12 {
		must(t, w.findSpots(t.Context()))
	}
	trucks := w.serviceTrucks(w.ours)
	for i := range 2 * (sim.CallsEachDay - 1) {
		must(t, w.TakeCall(t.Context(), w.ours, w.waits(1)[0].ID, trucks[i%2].ID, key(100+i)))
		w.exec(`UPDATE service_job SET starts_at = $1, there_at = $1, ready_at = $1, back_at = $1 WHERE back_at > $1`, w.clock.now())
		w.clock.advance(time.Second)
	}
	calls := w.waits(6)
	w.exec(`DELETE FROM game_event WHERE kind = 'new_calls' AND done_at IS NULL`)
	w.exec(`UPDATE yard SET calls_at = $1 WHERE id = 1`, w.clock.now())
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'new_calls', $2)`, w.clock.now(), newCallsPayload{1, w.clock.now().UnixMilli()})
	var wg sync.WaitGroup
	for i := range 12 {
		wg.Go(func() {
			err := []*Game{w.Game, other}[i%2].TakeCall(t.Context(), w.ours, calls[i%len(calls)].ID, trucks[i/6].ID, key(200+i))
			if err != nil && !errors.Is(err, ErrServiceBusy) && !errors.Is(err, ErrServiceTired) && !errors.Is(err, ErrCallGone) {
				t.Error(err)
			}
		})
	}
	wg.Go(func() {
		if _, err := other.ProcessDue(t.Context()); err != nil {
			t.Error(err)
		}
	})
	wg.Wait()
	for _, v := range w.serviceTrucks(w.ours) {
		if *v.CallsLeft != 0 || w.count(`SELECT count(*) FROM service_job WHERE service_truck_id = `+fmt.Sprint(v.ID)) != sim.CallsEachDay {
			t.Errorf("%s has %d calls left", v.Name, *v.CallsLeft)
		}
	}
	w.events()
	if n := w.count(`SELECT count(*) FROM service_call WHERE taken_at IS NULL`); n != 0 {
		t.Errorf("%d strangers still wait", n)
	}
}

// Whoever has no workshop never asks the route planner for anything because of it, and has
// the same answers to a breakdown as before.
func TestWithoutAWorkshopNothingChanges(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	router := newFlatRouter()
	w.router = router
	m := w.breaksDown(40 * time.Minute)
	w.lookForHelp(t.Context())
	if len(m.Options) != 2 || m.Options[0].ID != "quick" || m.Options[1].ID != "cheap" || len(*router.roads) != 0 {
		t.Errorf("options = %+v, and somebody has asked for %d roads", m.Options, len(*router.roads))
	}
	if n := w.count(`SELECT count(*) FROM service_truck`) + w.count(`SELECT count(*) FROM service_call`) + w.count(`SELECT count(*) FROM game_event WHERE kind IN ('new_calls', 'service_done')`); n != 0 {
		t.Errorf("%d things of a workshop", n)
	}
}

// The places of strangers follow from the roads of the city alone. Trouble and checks that
// are there or will come make no difference.
func TestCallsTellNothingAboutTheRoad(t *testing.T) {
	w, _ := newWorkshop(t, 1)
	calls := func() (text string) {
		w.exec(`DELETE FROM service_call`)
		w.own = rand.New(rand.NewPCG(9, 9))
		must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
			for range 3 {
				must(t, w.addCall(t.Context(), tx, 1, w.home().Site.ID))
			}
			return nil
		}))
		w.scan(&text, `SELECT string_agg(concat_ws(' ', spot_id, cause, vehicle, work_ms, pays), ', ' ORDER BY id) FROM service_call`)
		return text
	}
	for range 6 {
		must(t, w.findSpots(t.Context()))
	}
	before := calls()
	along := restAreas(60)
	for i := range 6 {
		w.putTrouble(along[i].ID, 12*time.Hour, 50*time.Minute)
	}
	w.putCheck(along[7].ID, 12*time.Hour)
	if after := calls(); after != before || strings.Count(before, ",") != 2 {
		t.Errorf("calls = %s\nand with trouble on the road %s", before, after)
	}
}

// An admin moves a truck that waits for the service truck of a neighbour. That one gets its
// money all the same, so the company of the truck has to pay it, and nothing else of the trip.
func TestSomebodyPaysTheNeighbour(t *testing.T) {
	w, _ := newWorkshop(t, 1)
	w.park(2, "prague")
	all := func() (sum int64) {
		w.scan(&sum, `SELECT coalesce(sum(e.amount), 0)::bigint FROM ledger_entry e WHERE account = 'cash'`)
		return sum
	}
	must(t, w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, To: "hamburg"}, keyA))
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $1, 'break_down', jsonb_build_object('tripId', id, 'leg', 0, 'at', 2400000, 'cause', 'battery') FROM trip`, w.clock.now().Add(10*time.Minute))
	w.passGame(40 * time.Minute)
	must(t, w.findHelp(t.Context()))
	m := w.messages(w.rival)[0]
	price := option(m, neighbourHelp).Price
	must(t, w.Answer(t.Context(), w.rival, m.ID, neighbourHelp))
	job := w.serviceTrucks(w.ours)[0].Job
	before, whole := all(), w.count(`SELECT fuel + tolls + wages + upkeep + dispatcher + service + fines FROM trip`)
	var ended *EndedTrip
	must(t, w.MoveTruck(t.Context(), 2, "berlin", "", func(_ pgx.Tx, m TruckMove, _ string) error { ended = m.Trip; return nil }))
	if got := all() - before; got != -int64(price) || ended.Costs != sim.Money(whole)-price {
		t.Errorf("the move costs %d, and %d of %d are for free, want %d for the help", got, ended.Costs, whole, price)
	}
	f, err := w.Finance(t.Context(), w.rival)
	must(t, err)
	if l := f.Transactions[0]; l.Kind != "trip_costs" || l.Amount != -price || l.Parts["service"] != -int(price) || *l.To != "hamburg" {
		t.Errorf("statement = %+v", l)
	}
	w.clock.advance(time.UnixMilli(job.ReadyAt).Sub(w.clock.now()))
	w.events()
	if got := all() - before; got != -int64(*job.Costs) {
		t.Errorf("both books together have changed by %d, want only the drive for %d", got, *job.Costs)
	}
	must(t, w.MoveTruck(t.Context(), 2, "prague", "", func(pgx.Tx, TruckMove, string) error { return nil })) // now it stands still
	if got := all() - before; got != -int64(*job.Costs) {
		t.Errorf("somebody pays again: %d", got)
	}
}

// As long as a player waits for a road, nobody looks for places where strangers could stand.
// The roads to a breakdown are for a player who waits, too.
func TestPlayersAskBeforeStrangers(t *testing.T) {
	w, router := newWorkshop(t, 1)
	answer, begun, done := make(chan struct{}), make(chan struct{}), make(chan struct{})
	go func() {
		w.planner.ask(t.Context(), func() (routing.Route, error) { close(begun); <-answer; return routing.Route{}, nil })
		close(done)
	}()
	<-begun
	found := make(chan error)
	go func() { found <- w.findSpots(t.Context()) }()
	select {
	case err := <-found:
		t.Fatalf("it does not wait for the player: %v", err)
	case <-time.After(500 * time.Millisecond):
	}
	router.mu.Lock()
	if n := len(*router.roads); n != 0 {
		t.Errorf("it has asked for %d roads", n)
	}
	router.mu.Unlock()
	m := w.breaksDown(40 * time.Minute) // asks while the other player waits
	if option(m, ownHelp).ID == "" {
		t.Errorf("options = %+v", m.Options)
	}
	close(answer)
	<-done
	must(t, <-found)
	for w.count(`SELECT count(*) FROM call_spot`) == 0 {
		must(t, w.findSpots(t.Context()))
	}
	if n, spots := w.count(`SELECT count(*) FROM route_cache WHERE detour_to = 'service' AND id NOT IN (SELECT route_id FROM help_road WHERE route_id IS NOT NULL)`), w.count(`SELECT count(*) FROM call_spot`); n != spots {
		t.Errorf("%d roads are stored for %d places", n, spots)
	}
}
