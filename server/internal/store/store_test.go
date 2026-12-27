package store_test

import (
	"context"
	"os"
	"path/filepath"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestMain(m *testing.M) { testdb.Main(m) }

// upgraded returns a world that an older version, which knew only the first
// migrations, filled with some rows, and that this version then opened.
func upgraded(t *testing.T, known int, rows string) *pgxpool.Pool {
	t.Helper()
	db := testdb.New(t)
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	exec(`DROP SCHEMA public CASCADE`)
	exec(`CREATE SCHEMA public`)
	exec(`CREATE TABLE schema_migration (name text PRIMARY KEY)`)
	files, err := filepath.Glob("migrations/*.sql")
	if err != nil || len(files) <= known {
		t.Fatalf("migrations = %v, %v", files, err)
	}
	for _, file := range files[:known] {
		sql, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		exec(string(sql))
		exec(`INSERT INTO schema_migration VALUES ($1)`, filepath.ToSlash(file))
	}
	exec(rows)
	current, err := store.Open(t.Context(), db.Config().ConnString())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(current.Close)
	return current
}

// A world from version 0.2.x keeps its trips, and its companies get the same
// start capital as new ones.
func TestMoneyComesToExistingWorlds(t *testing.T) {
	db := upgraded(t, 3, `
		INSERT INTO city VALUES ('a', 'A', 'CZ', 14, 50), ('b', 'B', 'CZ', 15, 50);
		INSERT INTO company (name, home_city, created_at) VALUES ('One', 'a', now()), ('Two', 'b', now());
		INSERT INTO truck (company_id, number, hours, hours_at) VALUES (1, 1, '{}', now());
		INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points) VALUES ('a', 'b', 'artic40', 1000, 60000, '[]');
		INSERT INTO trip (truck_id, route_id, idempotency_key, departed_at, arrives_at, hours_after)
			VALUES (1, 1, '00000000-0000-4000-8000-000000000001', now(), now(), '{}')`)
	var companies, trips int
	if err := db.QueryRow(t.Context(), `SELECT
		(SELECT count(*) FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id WHERE e.account = 'cash' AND e.amount = 1000000),
		(SELECT count(*) FROM trip WHERE state = 'active' AND freight_id IS NULL AND fuel = 0)`).Scan(&companies, &trips); err != nil {
		t.Fatal(err)
	}
	if companies != 2 || trips != 1 {
		t.Errorf("%d companies with capital and %d trips, want 2 and 1", companies, trips)
	}
}

type fakeRouter struct{}

func (fakeRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	return routing.Route{Meters: 100_000, Drive: 2 * time.Hour, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: 2 * time.Hour}}}, nil
}

// A world from version 0.3.0 has a truck on the road with paid freight, and a
// trip from before there was money. The truck arrives as planned, and it can
// already get a next load.
func TestNextLoadComesToExistingWorlds(t *testing.T) {
	db := upgraded(t, 4, `
		INSERT INTO world (epoch, speed) VALUES ('2027-01-01 00:00Z', 4);
		INSERT INTO city VALUES ('prague', 'Prague', 'CZ', 14.61, 50.11), ('hamburg', 'Hamburg', 'DE', 10.07, 53.53);
		INSERT INTO company (name, home_city, created_at) VALUES ('One', 'prague', '2027-01-01 00:00Z');
		INSERT INTO truck (company_id, number, hours, hours_at) VALUES (1, 1, '{"extensionsLeft": 2}', '2027-01-04 11:00Z');
		INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points) VALUES
			('hamburg', 'prague', 'artic40-0.2.0', 640000, 7200000, '[]'), ('prague', 'hamburg', 'artic40', 650000, 14400000, '[]');
		INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at, company_id)
			VALUES ('prague', 'hamburg', 'steel', 24, 100000, 650000, '2027-01-04 13:00Z', '2027-01-05 13:00Z', 1);
		INSERT INTO trip (truck_id, route_id, idempotency_key, state, departed_at, arrives_at, hours_after)
			VALUES (1, 1, '00000000-0000-4000-8000-000000000001', 'done', '2027-01-04 10:30Z', '2027-01-04 11:00Z', '{}');
		INSERT INTO trip (truck_id, route_id, idempotency_key, departed_at, arrives_at, hours_after, freight_id, fuel, tolls, wages, upkeep)
			VALUES (1, 2, '00000000-0000-4000-8000-000000000002', '2027-01-04 12:00Z', '2027-01-04 13:00Z',
				'{"sinceBreak": 14400000000000, "drivenToday": 14400000000000, "onShift": 14400000000000, "extensionsLeft": 2}', 1, 29250, 13000, 5600, 3250);
		INSERT INTO trip_segment VALUES (1, 0, 'drive', '2027-01-04 10:30Z', '2027-01-04 11:00Z', 0, 7200000),
			(2, 0, 'drive', '2027-01-04 12:00Z', '2027-01-04 13:00Z', 0, 14400000);
		INSERT INTO game_event (run_at, kind, payload) VALUES ('2027-01-04 13:00Z', 'segment_end', '{"tripId": 2, "seq": 0}')`)
	ctx := t.Context()
	now := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
	arrival := now.Add(30 * time.Minute)
	g, err := game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	truck := func() game.TruckView {
		t.Helper()
		trucks, err := g.Trucks(ctx, 1)
		if err != nil || len(trucks) != 1 {
			t.Fatalf("trucks = %+v, %v", trucks, err)
		}
		return trucks[0]
	}
	if k := truck(); k.Trip == nil || k.Trip.ArrivesAt != arrival.UnixMilli() || k.Next != nil {
		t.Fatalf("truck = %+v, want it on the road without a next load", k)
	}

	var next int64
	if err := db.QueryRow(ctx, `INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ('hamburg', 'kiel', 'paper', 20, 50000, 100000, '2027-01-04 12:45Z', '2027-01-06 12:00Z') RETURNING id`).Scan(&next); err != nil {
		t.Fatal(err)
	}
	if err := g.Book(ctx, 1, 1, next, "00000000-0000-4000-8000-000000000003"); err != nil {
		t.Fatal(err)
	}
	now = arrival.Add(time.Minute)
	if _, err := g.ProcessDue(ctx); err != nil {
		t.Fatal(err)
	}
	if k := truck(); k.Trip == nil || k.Trip.To != "kiel" || k.Trip.DepartedAt != arrival.UnixMilli() {
		t.Errorf("truck = %+v, want it on the next trip since %v", k, arrival)
	}

	trips, err := g.FinishedTrips(ctx, 1)
	if err != nil || len(trips) != 2 || trips[0].Profit != 100_000-51_100 || trips[1].From != "hamburg" || trips[1].Profit != 0 {
		t.Errorf("trips = %+v, %v; want the paid one and the one from before there was money", trips, err)
	}
	for _, trip := range trips {
		if r, err := g.TripReport(ctx, 1, trip.ID); err != nil || r.Profit != trip.Profit || len(r.Segments) != 1 {
			t.Errorf("report = %+v, %v", r, err)
		}
	}
}
