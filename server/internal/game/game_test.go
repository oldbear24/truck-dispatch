package game

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
)

var (
	serverURL string // a real PostgreSQL, started once for all tests
	databases atomic.Int64
)

func TestMain(m *testing.M) { os.Exit(withPostgres(m.Run)) }

func withPostgres(run func() int) int {
	dir, err := os.MkdirTemp("", "truck-dispatch-test")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(dir)
	l, err := net.Listen("tcp", "localhost:0")
	if err != nil {
		log.Fatal(err)
	}
	port := l.Addr().(*net.TCPAddr).Port
	l.Close()
	cache, err := filepath.Abs("../../../.tools/postgres")
	if err != nil {
		log.Fatal(err)
	}
	db := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V17).Port(uint32(port)).CachePath(cache).
		RuntimePath(filepath.Join(dir, "runtime")).DataPath(filepath.Join(dir, "data")).
		Logger(nil))
	if err := db.Start(); err != nil {
		log.Fatal(err)
	}
	defer db.Stop()
	serverURL = fmt.Sprintf("postgres://postgres:postgres@localhost:%d/", port)
	return run()
}

type fakeRouter struct{ drive time.Duration }

func (f fakeRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	return routing.Route{Meters: 650_000, Drive: f.drive, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: f.drive}}}, nil
}

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) advance(d time.Duration) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = c.t.Add(d)
}

type world struct {
	*Game
	t     *testing.T
	clock *fakeClock
}

const (
	// Load 1 h, drive 9 h 15 min with two breaks on an extended day, unload 1 h.
	drive    = 9*time.Hour + 15*time.Minute
	tripTime = (drive + 2*45*time.Minute + 2*time.Hour) / 4 // real time at 4x
	keyA     = "00000000-0000-4000-8000-00000000000a"
	keyB     = "00000000-0000-4000-8000-00000000000b"
)

func newWorld(t *testing.T) *world {
	t.Helper()
	t.Parallel() // every test has its own database
	ctx := t.Context()
	admin, err := pgx.Connect(ctx, serverURL+"postgres")
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(ctx)
	name := fmt.Sprintf("test_%d", databases.Add(1))
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(ctx, serverURL+name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	w := &world{t: t, clock: &fakeClock{t: time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)}}
	w.start(db)
	return w
}

// start creates the game server on a database, also after a "crash".
func (w *world) start(db *pgxpool.Pool) {
	w.t.Helper()
	g, err := New(w.t.Context(), db, fakeRouter{drive}, Config{Now: w.clock.now})
	if err != nil {
		w.t.Fatal(err)
	}
	w.Game = g
}

func (w *world) process(want int) {
	w.t.Helper()
	if n, err := w.ProcessDue(w.t.Context()); err != nil || n != want {
		w.t.Fatalf("processed %d events, %v; want %d", n, err, want)
	}
}

func (w *world) dispatch(key string) {
	w.t.Helper()
	if err := w.Dispatch(w.t.Context(), 1, "hamburg", key); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) truck() TruckView {
	w.t.Helper()
	trucks, err := w.Trucks(w.t.Context(), 1)
	if err != nil || len(trucks) != 1 {
		w.t.Fatalf("trucks = %v, %v", trucks, err)
	}
	return trucks[0]
}

func (w *world) count(query string) (n int) {
	w.t.Helper()
	if err := w.db.QueryRow(w.t.Context(), query).Scan(&n); err != nil {
		w.t.Fatal(err)
	}
	return n
}

func (w *world) wantIn(city string) {
	w.t.Helper()
	if k := w.truck(); k.CityID == nil || *k.CityID != city || k.Trip != nil {
		w.t.Fatalf("truck = %+v, want it standing in %s", k, city)
	}
}

func TestTripSurvivesRestart(t *testing.T) {
	w := newWorld(t)
	departed := w.clock.now()
	w.dispatch(keyA)
	trip := w.truck().Trip
	if trip == nil || len(trip.Segments) != 7 {
		t.Fatalf("trip = %+v, want 7 segments", trip)
	}
	if got := time.Duration(trip.ArrivesAt-trip.DepartedAt) * time.Millisecond; got != tripTime {
		t.Errorf("trip takes %v, want %v", got, tripTime)
	}

	w.clock.advance(time.Hour) // four game hours: loaded and driving
	w.process(1)
	if n := w.count(`SELECT current_seq FROM trip`); n != 1 {
		t.Errorf("current segment = %d, want 1", n)
	}

	w.clock.advance(24 * time.Hour) // server is down well past the arrival
	w.start(w.db)
	w.process(6)
	w.wantIn("hamburg")

	var hoursAt time.Time
	if err := w.db.QueryRow(t.Context(), `SELECT hours_at FROM truck WHERE id = 1`).Scan(&hoursAt); err != nil {
		t.Fatal(err)
	}
	if want := departed.Add(tripTime); !hoursAt.Equal(want) {
		t.Errorf("driver has rested since %v, want the planned arrival %v", hoursAt, want)
	}
}

func TestSameKeyStartsOneTrip(t *testing.T) {
	w := newWorld(t)
	var wg sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		wg.Go(func() { errs[i] = w.Dispatch(t.Context(), 1, "hamburg", keyA) })
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		t.Errorf("repeating a request must succeed: %v", err)
	}
	if n := w.count(`SELECT count(*) FROM trip`); n != 1 {
		t.Errorf("%d trips, want 1", n)
	}
	if err := w.Dispatch(t.Context(), 1, "berlin", keyB); !errors.Is(err, ErrBusy) {
		t.Errorf("second trip: %v, want ErrBusy", err)
	}
	if err := w.Dispatch(t.Context(), 2, "berlin", keyA); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("key reused for another truck: %v, want ErrKeyUsed", err)
	}
}

func TestDifferentKeysStartOneTrip(t *testing.T) {
	w := newWorld(t)
	var wg sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		wg.Go(func() {
			errs[i] = w.Dispatch(t.Context(), 1, "hamburg", fmt.Sprintf("00000000-0000-4000-8000-%012d", i))
		})
	}
	wg.Wait()
	started := 0
	for _, err := range errs {
		if err == nil {
			started++
		} else if !errors.Is(err, ErrBusy) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	if n := w.count(`SELECT count(*) FROM trip`); n != 1 || started != 1 {
		t.Errorf("%d trips and %d successes, want one of each", n, started)
	}
}

func TestEventsCanRepeat(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.clock.advance(tripTime)
	w.process(7)
	w.wantIn("hamburg")

	if _, err := w.db.Exec(t.Context(), `UPDATE game_event SET done_at = NULL`); err != nil {
		t.Fatal(err)
	}
	w.process(7) // all skipped, and none schedules a follow-up
	w.wantIn("hamburg")
}

func TestFailedEventDoesNotBlockOthers(t *testing.T) {
	w := newWorld(t)
	if _, err := w.db.Exec(t.Context(), `INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'nonsense', '{}')`,
		w.clock.now()); err != nil {
		t.Fatal(err)
	}
	w.dispatch(keyA)
	w.clock.advance(tripTime)
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	w.wantIn("hamburg")
	if n := w.count(`SELECT count(*) FROM game_event WHERE done_at IS NULL AND attempts = 1 AND last_error <> ''`); n != 1 {
		t.Errorf("%d failed events recorded, want 1", n)
	}
}

func TestQuoteMatchesDispatchAndChangesNothing(t *testing.T) {
	w := newWorld(t)
	q, err := w.Quote(t.Context(), 1, "hamburg")
	if err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT count(*) FROM trip`) + w.count(`SELECT count(*) FROM game_event`); n != 0 {
		t.Fatal("a quote must not change the world")
	}
	w.dispatch(keyA)
	if trip := w.truck().Trip; trip.ArrivesAt != q.ArrivesAt || len(trip.Segments) != len(q.Segments) {
		t.Errorf("quoted %+v, dispatched %+v", q, trip)
	}
	if _, err := w.Quote(t.Context(), 1, "berlin"); !errors.Is(err, ErrBusy) {
		t.Errorf("quote on the road: %v, want ErrBusy", err)
	}
	if _, err := w.Quote(t.Context(), 2, "hamburg"); !errors.Is(err, ErrSameCity) {
		t.Errorf("quote to the same city: %v, want ErrSameCity", err)
	}
	if _, err := w.Quote(t.Context(), 2, "atlantis"); !errors.Is(err, ErrNotFound) {
		t.Errorf("quote to an unknown city: %v, want ErrNotFound", err)
	}
}

func TestRunWakesUpForNewTrips(t *testing.T) {
	w := newWorld(t)
	changed := make(chan int64, 100)
	w.OnTruckChange = func(id int64) { changed <- id }
	ctx, cancel := context.WithCancel(t.Context())
	var worker sync.WaitGroup
	worker.Go(func() { w.Run(ctx) })
	defer worker.Wait()
	defer cancel()

	time.Sleep(100 * time.Millisecond) // the worker is idle now
	w.dispatch(keyA)
	w.clock.advance(tripTime)
	w.wakeWorker()
	for i := range 8 { // the dispatch and seven segments
		select {
		case <-changed:
		case <-time.After(10 * time.Second):
			t.Fatalf("only %d changes arrived", i)
		}
	}
	w.wantIn("hamburg")
}
