package store_test

import (
	"os"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestMain(m *testing.M) { testdb.Main(m) }

// A world from version 0.2.x keeps its trips, and its companies get the same
// start capital as new ones.
func TestMoneyComesToExistingWorlds(t *testing.T) {
	db := testdb.New(t)
	ctx := t.Context()
	migration, err := os.ReadFile("migrations/004_money_and_freight.sql")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, `
		ALTER TABLE trip DROP COLUMN freight_id, DROP COLUMN fuel, DROP COLUMN tolls, DROP COLUMN wages, DROP COLUMN upkeep;
		DROP TABLE ledger_entry, money_transaction, freight;
		DROP FUNCTION ledger_must_balance;
		INSERT INTO city VALUES ('a', 'A', 'CZ', 14, 50), ('b', 'B', 'CZ', 15, 50);
		INSERT INTO company (name, home_city, created_at) VALUES ('One', 'a', now()), ('Two', 'b', now());
		INSERT INTO truck (company_id, number, hours, hours_at) VALUES (1, 1, '{}', now());
		INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points) VALUES ('a', 'b', 'artic40', 1000, 60000, '[]');
		INSERT INTO trip (truck_id, route_id, idempotency_key, departed_at, arrives_at, hours_after)
			VALUES (1, 1, '00000000-0000-4000-8000-000000000001', now(), now(), '{}')`); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Exec(ctx, string(migration)); err != nil {
		t.Fatal(err)
	}
	var companies, trips int
	if err := db.QueryRow(ctx, `SELECT
		(SELECT count(*) FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id WHERE e.account = 'cash' AND e.amount = 1000000),
		(SELECT count(*) FROM trip WHERE state = 'active' AND freight_id IS NULL AND fuel = 0)`).Scan(&companies, &trips); err != nil {
		t.Fatal(err)
	}
	if companies != 2 || trips != 1 {
		t.Errorf("%d companies with capital and %d trips, want 2 and 1", companies, trips)
	}
}
