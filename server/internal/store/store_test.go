package store_test

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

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
