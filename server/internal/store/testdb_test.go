package store_test

import (
	"errors"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// Tests hand their database on to the next one. That one must find only what the
// migrations made, whatever happened before.
func TestDatabasesAreLikeNew(t *testing.T) {
	last, reused := "", 0
	for _, leaves := range []string{
		`INSERT INTO company (name, home_city, created_at) SELECT i, 'a', now() FROM generate_series(1, 5000) i`,
		`ALTER TABLE company ALTER COLUMN id RESTART WITH 7`,
		`SET session_replication_role = replica; DELETE FROM city`,
		`CREATE TABLE more (id int)`, // so nobody gets this one again
		`INSERT INTO company (name, home_city, created_at) VALUES ('Two', 'a', now())`,
		``,
	} {
		t.Run("", func(t *testing.T) {
			db := testdb.New(t)
			var name, role string
			var tables, rows, company int
			if err := db.QueryRow(t.Context(), `SELECT current_database(), current_setting('session_replication_role'), (SELECT count(*) FROM pg_class WHERE relname = 'more'),
				(SELECT count(*) FROM city) + (SELECT count(*) FROM company)`).Scan(&name, &role, &tables, &rows); err != nil {
				t.Fatal(err)
			}
			if role != "origin" || tables != 0 || rows != 0 {
				t.Errorf("the role is %s, and there are %d more tables and %d rows", role, tables, rows)
			}
			if _, err := db.Exec(t.Context(), `INSERT INTO city VALUES ('a', 'A', 'CZ', 14, 50)`); err != nil {
				t.Fatal(err)
			}
			if err := db.QueryRow(t.Context(), `INSERT INTO company (name, home_city, created_at) VALUES ('One', 'a', now()) RETURNING id`).Scan(&company); err != nil || company != 1 {
				t.Errorf("the first company is %d, %v", company, err)
			}
			if name == last {
				reused++
			}
			last = name
			if _, err := db.Exec(t.Context(), leaves); err != nil {
				t.Fatal(err)
			}
		})
	}
	// Four, unless PostgreSQL tidies up at the wrong moment.
	if reused == 0 {
		t.Error("no test got the database of the one before")
	}
}

func TestLikeNewSeesEveryChange(t *testing.T) {
	db := testdb.New(t)
	for _, change := range []string{
		``,
		`INSERT INTO city VALUES ('a', 'A', 'CZ', 14, 50)`,
		`SELECT nextval(pg_get_serial_sequence('company', 'id'))`,
		`CREATE TABLE more (id int)`,
		`CREATE SCHEMA more`,
		`CREATE FUNCTION more() RETURNS int LANGUAGE sql AS 'SELECT 1'`,
		`ALTER TABLE city ADD COLUMN more int`,
		`ALTER TABLE city ALTER COLUMN name SET DEFAULT 'x'`,
		`ALTER TABLE city ALTER COLUMN name DROP NOT NULL`,
		`ALTER TABLE company DROP CONSTRAINT company_home_city_fkey`,
		`ALTER TABLE admin_log DISABLE TRIGGER USER`,
		`DROP INDEX route_cache_stops`,
		`GRANT SELECT ON city TO PUBLIC`,
		`DELETE FROM schema_migration WHERE name = (SELECT max(name) FROM schema_migration)`,
		`DROP SCHEMA public CASCADE; CREATE SCHEMA public; CREATE TABLE schema_migration (name text PRIMARY KEY)`,
	} {
		undo := errors.New("undo")
		if err := pgx.BeginFunc(t.Context(), db, func(tx pgx.Tx) error {
			if _, err := tx.Exec(t.Context(), change); err != nil {
				return err
			}
			if is, err := testdb.LikeNew(t.Context(), tx); err != nil || is != (change == "") {
				t.Errorf("like new after %q: %v, %v", change, is, err)
			}
			return undo
		}); err != undo {
			t.Errorf("%s: %v", change, err)
		}
	}
}
