package admin

import (
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestMain(m *testing.M) { testdb.Main(m) }

func TestLogCanOnlyBeAddedTo(t *testing.T) {
	db := testdb.New(t)
	const insert = `INSERT INTO admin_log (at, admin, action, subject, reason, spoiler, key)
		VALUES (now(), 'David', 'test', 'nobody', '', false, '00000000-0000-4000-8000-00000000000a')`
	if _, err := db.Exec(t.Context(), insert); err != nil {
		t.Fatal(err)
	}
	entries := func() (s string) {
		t.Helper()
		if err := db.QueryRow(t.Context(), `SELECT string_agg(l::text, ' ') FROM admin_log l`).Scan(&s); err != nil {
			t.Fatal(err)
		}
		return s
	}
	before := entries()
	for _, sql := range []string{
		`UPDATE admin_log SET reason = 'innocent'`,
		`UPDATE admin_log SET reason = 'innocent' WHERE false`,
		`DELETE FROM admin_log`,
		`TRUNCATE admin_log`,
		insert + ` ON CONFLICT (key) DO UPDATE SET reason = 'innocent'`,
		`MERGE INTO admin_log l USING (SELECT 1) o ON true WHEN MATCHED THEN DELETE`,
		`INSERT INTO admin_log (id, at, admin, action, subject, reason, spoiler) VALUES (1000, now(), 'David', 'test', 'nobody', '', false)`,
	} {
		// Neither for the game nor for a copy of the database that skips other rules.
		for _, role := range []string{"origin", "replica"} {
			err := pgx.BeginFunc(t.Context(), db, func(tx pgx.Tx) error {
				if _, err := tx.Exec(t.Context(), `SET LOCAL session_replication_role = `+role); err != nil {
					t.Fatal(err)
				}
				_, err := tx.Exec(t.Context(), sql)
				return err
			})
			if err == nil {
				t.Errorf("possible as %s: %s", role, sql)
			} else if !strings.Contains(err.Error(), "can only be added to") && !strings.Contains(err.Error(), "GENERATED ALWAYS") && !strings.Contains(err.Error(), "non-DEFAULT value") {
				t.Errorf("%s: %v", sql, err)
			}
		}
	}
	if after := entries(); after != before {
		t.Errorf("log = %s, want %s", after, before)
	}
}
