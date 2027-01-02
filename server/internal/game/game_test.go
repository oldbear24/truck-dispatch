package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestMain(m *testing.M) {
	testdb.Tracer = locks
	testdb.Main(watched{m})
}

// watched also fails if somebody has taken locks in the wrong order.
type watched struct{ *testing.M }

func (m watched) Run() int {
	result := m.M.Run()
	if locks.report() && result == 0 {
		result = 1
	}
	return result
}

// fakeRouter knows two kinds of roads: from city to city, and short ones within
// a city.
type fakeRouter struct {
	drive   time.Duration
	islands []routing.LonLat // no road leads there
}

func (f fakeRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	if slices.Contains(f.islands, from) || slices.Contains(f.islands, to) {
		return routing.Route{}, routing.ErrNoRoute
	}
	meters, took := int64(650_000), f.drive
	if math.Hypot(from.Lon-to.Lon, from.Lat-to.Lat) < 0.5 {
		meters, took = shortMeters, shortDrive
	}
	return routing.Route{Meters: meters, Drive: took, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: took}}}, nil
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

// The small map has something of everything, so that a test finds there what it
// would find on the whole one.
func TestSmallMap(t *testing.T) {
	var cities []StartCity
	countries, cargo := map[string]bool{}, map[string]bool{}
	for _, c := range StartCities {
		if landOf(c.ID) != "" {
			continue // the tests about a land behind the sea have a world of their own, see newFinland
		}
		in := slices.Contains(testdb.SmallMap, c.ID)
		if in {
			cities = append(cities, c)
		}
		countries[c.Country] = countries[c.Country] || in
		for _, id := range slices.Concat(c.Sends, c.Needs, c.Seasonal, c.Special().Sends, c.Special().Needs) {
			cargo[id] = cargo[id] || in
		}
	}
	if len(cities) != len(testdb.SmallMap) || len(cities) < nearCities+3 {
		t.Errorf("%d of %d cities exist, want all, and far ones for each", len(cities), len(testdb.SmallMap))
	}
	for id, in := range countries {
		if !in {
			t.Errorf("no city in %s", id)
		}
	}
	for id, in := range cargo {
		if !in {
			t.Errorf("nobody sends or needs %s", id)
		}
	}
	for _, id := range RiverPorts {
		if !slices.Contains(testdb.SmallMap, id) {
			t.Errorf("the river port %s is missing", id)
		}
	}
	w := newSmallEarth(t)
	if n := w.count(`SELECT count(*) FROM city`); n != len(cities) || len(w.atlas) != n || w.count(`SELECT count(DISTINCT city_id) FROM place`) != n || len(w.characters()) != n {
		t.Errorf("the world has %d cities, want %d with places and characters", n, len(cities))
	}
}

type world struct {
	*Game
	t           *testing.T
	clock       *fakeClock
	ours, rival int64
	cities      []string // the only ones on the map, or nil for all
}

const (
	// An empty trip: drive 9 h 15 min with two breaks on an extended day. Freight
	// adds an hour each for loading and unloading.
	drive    = 9*time.Hour + 15*time.Minute
	tripTime = (drive + 2*45*time.Minute) / 4 // real time at 4x
	loading  = time.Hour / 4

	// From one place to another in the same city.
	shortDrive  = 20 * time.Minute
	shortMeters = 14_000

	keyA = "00000000-0000-4000-8000-00000000000a"
	keyB = "00000000-0000-4000-8000-00000000000b"
)

// newWorld has two companies: ours with truck 1 in Prague, and a rival with
// truck 2 in Hamburg. All roads for trucks are known. There are no vans, which
// have a world of their own, see newVanWorld, and no training trips. The map is
// small. A test about all cities, characters or roads needs newWholeWorld.
func newWorld(t *testing.T) *world {
	t.Helper()
	return withCompanies(newSmallEarth(t))
}

// newWholeWorld is the same with all cities.
func newWholeWorld(t *testing.T) *world {
	t.Helper()
	return withCompanies(newEarth(t))
}

func withCompanies(w *world) *world {
	w.t.Helper()
	w.knowRoads()
	w.ours = w.found("Ours", "prague")
	w.exec(`DELETE FROM truck WHERE type = 'van'`)
	w.exec(`ALTER TABLE truck ALTER COLUMN id RESTART WITH 2`)
	w.rival = w.found("Rival", "hamburg")
	w.exec(`DELETE FROM truck WHERE type = 'van'`)
	w.exec(`DELETE FROM freight WHERE vehicle = 'van' OR training_for IS NOT NULL`)
	w.exec(`DELETE FROM route_cache WHERE vehicle_class = 'van35'`)
	w.park(1, "prague")
	w.park(2, "hamburg")
	return w
}

// newEarth is a world that has just begun, without any roads and companies. It
// has all cities.
func newEarth(t *testing.T) *world {
	t.Helper()
	return begin(t, nil)
}

// newSmallEarth is the same with only a few cities.
func newSmallEarth(t *testing.T) *world {
	t.Helper()
	return begin(t, testdb.SmallMap)
}

func begin(t *testing.T, cities []string) *world {
	t.Helper()
	t.Parallel() // every test has its own database
	w := &world{t: t, clock: &fakeClock{t: time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)}, cities: cities}
	w.start(testdb.New(t))
	return w
}

// knowRoads stores the roads for trucks that fakeRouter would find, all at once.
// Towns and customers are only for short trips. The database does not look up the
// cities and places of these thousands of rows, which would take most of the time
// of many tests.
func (w *world) knowRoads() {
	w.t.Helper()
	if err := pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(w.t.Context(), `SET LOCAL session_replication_role = replica`); err != nil {
			return err
		}
		_, err := tx.Exec(w.t.Context(), `INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points)
		SELECT a.city_id, b.city_id, a.id, b.id, 'artic40', CASE WHEN a.city_id = b.city_id THEN $1::bigint ELSE 650000 END,
			CASE WHEN a.city_id = b.city_id THEN $2::bigint ELSE $3 END, '[]' FROM place a, place b
		WHERE a.id <> b.id AND (a.city_id = b.city_id OR a.kind NOT IN ('town', 'customer', 'special') AND b.kind NOT IN ('town', 'customer', 'special'))
			AND ((SELECT country FROM city WHERE id = a.city_id) = 'FI') = ((SELECT country FROM city WHERE id = b.city_id) = 'FI') ON CONFLICT DO NOTHING`,
			shortMeters, shortDrive.Milliseconds(), drive.Milliseconds())
		return err
	}); err != nil {
		w.t.Fatal(err)
	}
}

// main returns the main place of a city, where test offers and trucks are
// unless a test says something else.
func (w *world) main(city string) string { return w.atlas[city].places[0].ID }

// park puts a truck at the main place of a city.
func (w *world) park(truck int64, city string) {
	w.t.Helper()
	w.parkAt(truck, w.main(city))
}

func (w *world) parkAt(truck int64, place string) {
	w.t.Helper()
	w.exec(`UPDATE truck SET city_id = $2, place_id = $3 WHERE id = $1`, truck, w.atlas.cityOf(place), place)
}

func (w *world) found(name, city string) (id int64) {
	w.t.Helper()
	err := w.FoundCompany(w.t.Context(), name, city, func(_ pgx.Tx, companyID int64) error {
		id = companyID
		return nil
	})
	if err != nil {
		w.t.Fatal(err)
	}
	return id
}

// start creates the game server on a database, also after a "crash".
func (w *world) start(db *pgxpool.Pool) {
	w.t.Helper()
	g, err := New(w.t.Context(), db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	if err != nil {
		w.t.Fatal(err)
	}
	w.Game = g
}

// process handles everything that is due and checks how many trip stages ended.
func (w *world) process(want int) {
	w.t.Helper()
	const ended = `SELECT count(*) FROM game_event WHERE kind = 'segment_end' AND done_at IS NOT NULL`
	before := w.count(ended)
	if _, err := w.ProcessDue(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
	if n := w.count(ended) - before; n != want {
		w.t.Fatalf("%d stages ended, want %d", n, want)
	}
}

func (w *world) dispatch(key string) {
	w.t.Helper()
	if err := w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, key); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) truck() TruckView {
	w.t.Helper()
	trucks, err := w.Trucks(w.t.Context(), w.ours, 1)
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
	if trip == nil || len(trip.Segments) != 5 {
		t.Fatalf("trip = %+v, want 5 segments", trip)
	}
	if got := time.Duration(trip.ArrivesAt-trip.DepartedAt) * time.Millisecond; got != tripTime {
		t.Errorf("trip takes %v, want %v", got, tripTime)
	}

	w.clock.advance(75 * time.Minute) // five game hours: on the first break
	w.process(1)
	if n := w.count(`SELECT current_seq FROM trip`); n != 1 {
		t.Errorf("current segment = %d, want 1", n)
	}

	w.clock.advance(5 * time.Hour) // server is down well past the arrival
	w.start(w.db)
	w.process(4)
	w.wantIn("hamburg")

	var hoursAt time.Time
	if err := w.db.QueryRow(t.Context(), `SELECT d.hours_at FROM truck k JOIN driver d ON d.id = k.driver_id WHERE k.id = 1`).Scan(&hoursAt); err != nil {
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
		wg.Go(func() { errs[i] = w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, keyA) })
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		t.Errorf("repeating a request must succeed: %v", err)
	}
	if n := w.count(`SELECT count(*) FROM trip`); n != 1 {
		t.Errorf("%d trips, want 1", n)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, keyB); !errors.Is(err, ErrBusy) {
		t.Errorf("second trip: %v, want ErrBusy", err)
	}
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, To: "berlin"}, keyA); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("key reused for another truck: %v, want ErrKeyUsed", err)
	}
}

func TestDifferentKeysStartOneTrip(t *testing.T) {
	w := newWorld(t)
	var wg sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		wg.Go(func() {
			errs[i] = w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, fmt.Sprintf("00000000-0000-4000-8000-%012d", i))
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
	w.process(5)
	w.wantIn("hamburg")

	cash := w.cash()
	if _, err := w.db.Exec(t.Context(), `UPDATE game_event SET done_at = NULL WHERE kind = 'segment_end'`); err != nil {
		t.Fatal(err)
	}
	w.process(5) // all skipped, and none schedules a follow-up
	w.wantIn("hamburg")
	if again := w.cash(); again != cash {
		t.Errorf("balance went from %d to %d, a trip must be booked once", cash, again)
	}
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
	q, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"})
	if err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT count(*) FROM trip`) + w.count(`SELECT count(*) FROM game_event WHERE kind = 'segment_end'`); n != 0 {
		t.Fatal("a quote must not change the world")
	}
	w.dispatch(keyA)
	if trip := w.truck().Trip; trip.ArrivesAt != q.ArrivesAt || len(trip.Segments) != len(q.Segments) {
		t.Errorf("quoted %+v, dispatched %+v", q, trip)
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}); !errors.Is(err, ErrBusy) {
		t.Errorf("quote on the road: %v, want ErrBusy", err)
	}
	if _, err := w.Quote(t.Context(), w.rival, Order{TruckID: 2, To: "hamburg"}); !errors.Is(err, ErrSameCity) {
		t.Errorf("quote to the same city: %v, want ErrSameCity", err)
	}
	if _, err := w.Quote(t.Context(), w.rival, Order{TruckID: 2, To: "atlantis"}); !errors.Is(err, ErrNotFound) {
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
	for i := range 6 { // the dispatch and five segments
		select {
		case <-changed:
		case <-time.After(10 * time.Second):
			t.Fatalf("only %d changes arrived", i)
		}
	}
	w.wantIn("hamburg")
}

func TestCompaniesCommandOnlyTheirOwnTrucks(t *testing.T) {
	w := newWorld(t)
	if _, err := w.Quote(t.Context(), w.rival, Order{TruckID: 1, To: "berlin"}); !errors.Is(err, ErrNotFound) {
		t.Errorf("quote for a foreign truck: %v, want ErrNotFound", err)
	}
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 1, To: "berlin"}, keyA); !errors.Is(err, ErrNotFound) {
		t.Errorf("dispatch of a foreign truck: %v, want ErrNotFound", err)
	}
	w.wantIn("prague")
}

func TestFoundCompany(t *testing.T) {
	w := newWorld(t)
	nothing := func(pgx.Tx, int64) error { return nil }
	for _, tc := range []struct {
		name, city string
		want       error
	}{
		{"  oURS ", "berlin", ErrCompanyNameTaken},
		{"No", "berlin", Invalid("the company name needs 3 to 40 characters")},
		{"Hidden\u202ename", "berlin", Invalid("the company name contains characters that cannot be shown")},
		{"Lost", "atlantis", Invalid("choose a home city from the list")},
	} {
		if err := w.FoundCompany(t.Context(), tc.name, tc.city, nothing); err != tc.want {
			t.Errorf("%q in %s: %v, want %v", tc.name, tc.city, err, tc.want)
		}
	}
	failure := errors.New("sign-up failed")
	if err := w.FoundCompany(t.Context(), "Short Lived", "berlin", func(pgx.Tx, int64) error { return failure }); err != failure {
		t.Errorf("got %v, want the failure of the caller", err)
	}
	if n := w.count(`SELECT count(*) FROM company`) + w.count(`SELECT count(*) FROM truck`); n != 4 {
		t.Errorf("%d companies and trucks, want only the first two of each", n)
	}
}

func (w *world) cash() sim.Money {
	w.t.Helper()
	b, err := balance(w.t.Context(), w.db, w.ours)
	if err != nil {
		w.t.Fatal(err)
	}
	return b
}

// offer puts freight on the market, from the main place of a city to that of
// another. The times are game time from now.
func (w *world) offer(from, to string, reward sim.Money, openFor, dueIn time.Duration) (id int64) {
	w.t.Helper()
	return w.offerAt(w.main(from), w.main(to), reward, openFor, dueIn)
}

func (w *world) offerAt(from, to string, reward sim.Money, openFor, dueIn time.Duration) (id int64) {
	w.t.Helper()
	now := w.clock.now()
	if err := w.db.QueryRow(w.t.Context(), `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ($1, $2, $3, $4, 'steel', 24, $5, 650000, $6, $7) RETURNING id`,
		w.atlas.cityOf(from), w.atlas.cityOf(to), from, to, int64(reward), now.Add(openFor/4), now.Add(dueIn/4)).Scan(&id); err != nil {
		w.t.Fatal(err)
	}
	return id
}

func TestFreightIsPaidOnDelivery(t *testing.T) {
	w := newWorld(t)
	if got := w.cash(); got != sim.StartCapital {
		t.Fatalf("a new company has %d, want %d", got, sim.StartCapital)
	}
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_040*sim.Euro, 10*time.Hour, 24*time.Hour)}
	q, err := w.Quote(t.Context(), w.ours, order)
	if err != nil {
		t.Fatal(err)
	}
	if q.To != "hamburg" || q.Income != 1_040*sim.Euro || q.Penalty != 0 || q.Profit != q.Income-q.Costs.Total() || q.Profit < 200*sim.Euro {
		t.Errorf("quote = %+v", q)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Errorf("repeating the request must succeed: %v", err)
	}
	if trip := w.truck().Trip; trip.Cargo == nil || *trip.Cargo != "steel" || *trip.Reward != 1_040*sim.Euro {
		t.Errorf("trip = %+v, want the freight on it", trip)
	}
	if got := w.cash(); got != sim.StartCapital {
		t.Errorf("balance %d on the road, want no booking before the delivery", got)
	}
	w.clock.advance(tripTime + 2*loading)
	w.process(7)
	w.wantIn("hamburg")
	if got, want := w.cash(), sim.StartCapital+q.Profit; got != want {
		t.Errorf("balance %d, want %d as quoted", got, want)
	}

	f, err := w.Finance(t.Context(), w.ours)
	if err != nil || len(f.Transactions) != 3 || f.Balance != w.cash() {
		t.Fatalf("statement = %+v, %v", f, err)
	}
	costs, pay, start := f.Transactions[0], f.Transactions[1], f.Transactions[2]
	if costs.Kind != "trip_costs" || costs.Amount != -q.Costs.Total() || costs.Parts["fuel"] != -int(q.Costs.Fuel) || *costs.To != "hamburg" {
		t.Errorf("costs = %+v", costs)
	}
	if pay.Kind != "freight" || pay.Amount != q.Income || pay.Balance != sim.StartCapital+q.Income {
		t.Errorf("payment = %+v", pay)
	}
	if start.Kind != "capital" || start.Amount != sim.StartCapital || start.To != nil {
		t.Errorf("start = %+v", start)
	}
}

func TestLateDeliveryCostsMoney(t *testing.T) {
	w := newWorld(t)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_000*sim.Euro, 10*time.Hour, 11*time.Hour)} // the trip takes 12.75 h
	q, err := w.Quote(t.Context(), w.ours, order)
	if err != nil || q.Penalty != 100*sim.Euro || q.Income != 900*sim.Euro {
		t.Fatalf("quote = %+v, %v; want two started hours of penalty", q, err)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if trip := w.truck().Trip; trip.Income == nil || *trip.Income != q.Income || *trip.Reward != 1_000*sim.Euro {
		t.Errorf("trip = %+v, want the income after the penalty", trip)
	}
	w.clock.advance(tripTime + 2*loading)
	w.process(7)
	if got, want := w.cash(), sim.StartCapital+q.Profit; got != want {
		t.Errorf("balance %d, want %d as quoted", got, want)
	}
}

func TestFreightGoesToOneCompany(t *testing.T) {
	w := newWorld(t)
	w.park(2, "prague")
	id := w.offer("prague", "berlin", 500*sim.Euro, 10*time.Hour, 48*time.Hour)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Go(func() { errs[0] = w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, keyA) })
	wg.Go(func() { errs[1] = w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: id}, keyB) })
	wg.Wait()
	if (errs[0] == nil) == (errs[1] == nil) || !errors.Is(errors.Join(errs...), ErrFreightGone) {
		t.Errorf("errors = %v, want one success and one ErrFreightGone", errs)
	}
	if n := w.count(`SELECT count(*) FROM truck WHERE city_id = 'prague'`); n != 1 {
		t.Errorf("%d trucks left, want the loser's truck to stay", n)
	}
}

func TestFreightThatCannotBeTaken(t *testing.T) {
	w := newWorld(t)
	for _, tc := range []struct {
		id   int64
		want error
	}{
		{w.offer("berlin", "kiel", 500*sim.Euro, 10*time.Hour, 48*time.Hour), ErrFreightGone}, // we cannot see it
		{w.offer("prague", "kiel", 500*sim.Euro, 0, 48*time.Hour), ErrFreightGone},
		{999_999, ErrFreightGone},
	} {
		if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: tc.id}); !errors.Is(err, tc.want) {
			t.Errorf("quote: %v, want %v", err, tc.want)
		}
		if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: tc.id}, keyA); !errors.Is(err, tc.want) {
			t.Errorf("dispatch: %v, want %v", err, tc.want)
		}
	}
	w.wantIn("prague")
}

func TestBrokeCompaniesStillGetPaidWork(t *testing.T) {
	w := newWorld(t)
	err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		return book(t.Context(), tx, w.ours, w.clock.now(), "trip_costs", nil, entry{"fuel", -12_000 * sim.Euro})
	})
	if err != nil {
		t.Fatal(err)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, keyA); !errors.Is(err, ErrNoMoney) {
		t.Errorf("empty trip: %v, want ErrNoMoney", err)
	}
	paid := Order{TruckID: 1, FreightID: w.offer("prague", "berlin", 900*sim.Euro, 10*time.Hour, 48*time.Hour)}
	if err := w.Dispatch(t.Context(), w.ours, paid, keyB); err != nil {
		t.Errorf("paid trip: %v", err)
	}
}

func TestLedgerRefusesUnbalancedTransactions(t *testing.T) {
	w := newWorld(t)
	_, err := w.db.Exec(t.Context(), `UPDATE ledger_entry SET amount = amount + 1 WHERE account = 'cash'`)
	if err == nil {
		t.Error("money must not appear from nowhere")
	}
}
