// Package testdb gives tests a real PostgreSQL without Docker.
package testdb

import (
	"context"
	"errors"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/pgarchive"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
)

// SmallMap has the ids of a few cities. A test that is not about the map gets a
// world with only these, because all roads between all cities take most of the time
// of a test. Every country, all river ports and every kind of cargo are there, and
// more neighbours than get all roads. See game.Config and TestSmallMap.
var SmallMap = []string{"prague", "plzen", "ostrava", "dresden", "berlin", "magdeburg", "hamburg", "kiel", "rostock", "wroclaw", "katowice", "bratislava", "vienna", "linz", "regensburg", "warsaw", "bydgoszcz"}

var (
	serverURL string
	databases atomic.Int64

	// template is a migrated database that all others are copies of. That takes a
	// tenth of the time of running every migration again.
	template = sync.OnceValues(func() (from source, err error) {
		name := fmt.Sprintf("test_%d_template", os.Getpid())
		if err := admin(context.Background(), "CREATE DATABASE "+name); err != nil {
			return from, err
		}
		db, err := store.Open(context.Background(), serverURL+name)
		if err != nil {
			return from, err
		}
		defer db.Close() // nobody can copy it while somebody is connected
		from.name = name
		return from, db.QueryRow(context.Background(), state).Scan(&from.state)
	})

	// free are databases that a test has given back, as empty as a new one. For the
	// others that came back, see Bare.
	free, used stack
)

type source struct{ name, state string }

// stack has names of databases that nobody uses at the moment.
type stack struct {
	mu    sync.Mutex
	names []string
}

func (s *stack) push(name string) {
	s.mu.Lock()
	defer s.mu.Unlock()
	s.names = append(s.names, name)
}

func (s *stack) pop() (name string, ok bool) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if n := len(s.names) - 1; n >= 0 {
		name, s.names = s.names[n], s.names[:n]
		return name, true
	}
	return "", false
}

// Main runs a package's tests with one PostgreSQL server. Call it from TestMain.
// It starts its own server, which can take a minute on Windows. To save that
// time, TEST_POSTGRES can be the address of a running one that is only for tests,
// such as postgres://postgres@localhost:5434/. See cmd/testpg. Without the archive
// for its own one it stops, see pgarchive.
func Main(m interface{ Run() int }) { os.Exit(run(m)) }

func run(m interface{ Run() int }) int {
	if url := os.Getenv("TEST_POSTGRES"); url != "" {
		serverURL = url
		// Not the server, but only these go away with its tests.
		defer func() {
			for _, name := range append(append(free.names, used.names...), fmt.Sprintf("test_%d_template", os.Getpid())) {
				admin(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)")
			}
		}()
		return m.Run()
	}
	_, here, _, _ := runtime.Caller(0)
	config, err := pgarchive.Config(filepath.Join(filepath.Dir(here), "../../../.tools/postgres"))
	if err != nil {
		log.Fatal(err)
	}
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
	db := embeddedpostgres.NewDatabase(config.Port(uint32(port)).
		RuntimePath(filepath.Join(dir, "runtime")).DataPath(filepath.Join(dir, "data")).
		StartParameters(map[string]string{"fsync": "off"}). // the data is thrown away
		Logger(nil))
	if err := db.Start(); err != nil {
		log.Fatal(err)
	}
	defer db.Stop()
	serverURL = fmt.Sprintf("postgres://postgres:postgres@localhost:%d/", port)
	return m.Run()
}

func admin(ctx context.Context, sql string) error {
	conn, err := pgx.Connect(ctx, serverURL+"postgres")
	if err != nil {
		return err
	}
	defer conn.Close(ctx)
	_, err = conn.Exec(ctx, sql)
	return err
}

// Tracer sees all statements of the databases that a package gets from then on. Set it before Main.
var Tracer pgx.QueryTracer

// New returns an empty, migrated database for one test. An earlier test may have had
// it, see empty.
func New(t *testing.T) *pgxpool.Pool {
	t.Helper()
	from, err := template()
	if err != nil {
		t.Fatal(err)
	}
	if name, ok := free.pop(); ok {
		return open(t, name)
	}
	return open(t, create(t, from.name))
}

// Bare returns a database without any tables, for a test that fills it like an
// older version did. It takes one that is not like new any more, if there is one.
func Bare(t *testing.T) *pgxpool.Pool {
	t.Helper()
	name, ok := used.pop()
	if !ok {
		name, ok = free.pop()
	}
	if !ok {
		name = create(t, "template1")
	}
	db, err := pgxpool.New(t.Context(), serverURL+name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Close()
		used.push(name)
	})
	if _, err := db.Exec(t.Context(), disconnect); err != nil {
		t.Fatal(err)
	}
	var left int
	if _, err := db.Exec(t.Context(), `DROP SCHEMA public CASCADE; CREATE SCHEMA public`); err != nil {
		t.Fatal(err)
	}
	if err := db.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM pg_class WHERE oid >= 16384) + (SELECT count(*) FROM pg_proc WHERE oid >= 16384)
		+ (SELECT count(*) FROM pg_type WHERE oid >= 16384) + (SELECT count(*) FROM pg_namespace WHERE oid >= 16384 AND nspname <> 'public' AND NOT starts_with(nspname, 'pg_'))`).Scan(&left); err != nil || left != 0 {
		t.Fatalf("%d things are left in a database without tables, %v", left, err)
	}
	return db
}

// Plain returns a database without any tables, too, in which texts have the same order and times the
// same zone on every computer. It is for a test that compares with something stored. A test can give
// it functions that the server takes instead of those of PostgreSQL.
func Plain(t *testing.T) *pgxpool.Pool {
	t.Helper()
	name := fmt.Sprintf("test_%d_%d", os.Getpid(), databases.Add(1))
	for _, sql := range []string{"CREATE DATABASE " + name + " TEMPLATE template0 ENCODING 'UTF8' LC_COLLATE 'C' LC_CTYPE 'C'", "ALTER DATABASE " + name + " SET timezone = 'UTC'",
		"ALTER DATABASE " + name + " SET search_path = public, pg_catalog"} {
		if err := admin(t.Context(), sql); err != nil {
			t.Fatal(err)
		}
	}
	db, err := pgxpool.New(t.Context(), serverURL+name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Close()
		admin(context.Background(), "DROP DATABASE IF EXISTS "+name+" WITH (FORCE)") // nobody else may get it
	})
	return db
}

// Copy returns another database with the same content. Nobody may use the first
// one at the same time.
func Copy(t *testing.T, db *pgxpool.Pool) *pgxpool.Pool {
	t.Helper()
	db.Reset() // it connects again when somebody needs it
	return open(t, create(t, db.Config().ConnConfig.Database))
}

func create(t *testing.T, from string) string {
	t.Helper()
	// The process is in the name, because several packages can share a server.
	name := fmt.Sprintf("test_%d_%d", os.Getpid(), databases.Add(1))
	if err := admin(t.Context(), "CREATE DATABASE "+name+" TEMPLATE "+from); err != nil {
		t.Fatal(err)
	}
	return name
}

func open(t *testing.T, name string) *pgxpool.Pool {
	t.Helper()
	db, err := store.Open(t.Context(), serverURL+name)
	if err != nil {
		t.Fatal(err)
	}
	if Tracer != nil {
		config := db.Config()
		db.Close()
		config.ConnConfig.Tracer = Tracer
		if db, err = pgxpool.NewWithConfig(t.Context(), config); err != nil {
			t.Fatal(err)
		}
	}
	t.Cleanup(func() { // another test can have it now
		err := empty(context.Background(), db)
		if err != nil { // perhaps PostgreSQL was tidying up a table itself
			err = empty(context.Background(), db)
		}
		db.Close()
		if err == nil {
			free.push(name)
		} else {
			used.push(name)
		}
	})
	return db
}

// state is a sum of everything in a database that a test could leave behind for the
// next one: how tables, columns, rules, triggers and functions are defined, the next
// numbers, and which tables have had a row since they were cleaned. Rows are
// only in the list of migrations. PostgreSQL has made schemas for temporary things,
// which it keeps.
const state = `SELECT md5(concat_ws('|',
	(SELECT string_agg(concat_ws(' ', oid, relname, relkind, relacl, reloptions, CASE WHEN relkind = 'r' AND relname <> 'schema_migration' THEN concat(pg_relation_size(oid), ' ', reltuples) END), ',' ORDER BY oid)
		FROM pg_class WHERE oid >= 16384),
	(SELECT string_agg(a::text, ',' ORDER BY attrelid, attnum) FROM pg_attribute a WHERE attrelid >= 16384),
	(SELECT string_agg(d::text, ',' ORDER BY oid) FROM pg_attrdef d),
	(SELECT string_agg(c::text, ',' ORDER BY oid) FROM pg_constraint c WHERE oid >= 16384),
	(SELECT string_agg(i::text, ',' ORDER BY indexrelid) FROM pg_index i WHERE indexrelid >= 16384),
	(SELECT string_agg(g::text, ',' ORDER BY oid) FROM pg_trigger g),
	(SELECT string_agg(p::text, ',' ORDER BY oid) FROM pg_proc p WHERE oid >= 16384),
	(SELECT string_agg(y::text, ',' ORDER BY oid) FROM pg_type y WHERE oid >= 16384),
	(SELECT string_agg(n::text, ',' ORDER BY oid) FROM pg_namespace n WHERE NOT starts_with(nspname, 'pg_')),
	(SELECT string_agg(s::text, ',' ORDER BY schemaname, sequencename) FROM pg_sequences s),
	(SELECT string_agg(name, ',' ORDER BY name) FROM schema_migration)))`

// disconnect ends all other connections to a database.
const disconnect = `SELECT pg_terminate_backend(pid, 5000) FROM pg_stat_activity
	WHERE datname = current_database() AND pid <> pg_backend_pid() AND backend_type = 'client backend'`

// empty takes all rows out of a database and checks that it is like a new one then.
// Windows needs a second to create and remove the hundreds of files of a database,
// and does that for one after the other, however many tests run at the same time.
func empty(ctx context.Context, db *pgxpool.Pool) error {
	ctx, cancel := context.WithTimeout(ctx, time.Minute)
	defer cancel()
	conn, err := db.Acquire(ctx)
	if err != nil {
		return err
	}
	defer conn.Release()
	if _, err := conn.Exec(ctx, disconnect); err != nil {
		return err
	}
	list := func(sql string) ([]string, error) {
		rows, err := conn.Query(ctx, sql)
		if err != nil {
			return nil, err
		}
		return pgx.CollectRows(rows, pgx.RowTo[string])
	}
	tables, err := list(`SELECT oid::regclass::text FROM pg_class
		WHERE relnamespace = 'public'::regnamespace AND relkind = 'r' AND relname <> 'schema_migration' AND pg_relation_size(oid) > 0`)
	if err != nil {
		return err
	}
	// These also protect rows from a replica.
	triggers, err := list(`SELECT format('ALTER TABLE %s %%s TRIGGER %I', tgrelid::regclass, tgname) FROM pg_trigger WHERE tgenabled = 'A'`)
	if err != nil {
		return err
	}
	work := []string{`SET session_replication_role = replica`} // in any order
	for _, alter := range triggers {
		work = append(work, fmt.Sprintf(alter, "DISABLE"))
	}
	for _, table := range tables {
		work = append(work, `DELETE FROM `+table)
	}
	for _, alter := range triggers {
		work = append(work, fmt.Sprintf(alter, "ENABLE ALWAYS"))
	}
	work = append(work, `SELECT setval(seqrelid, seqstart, false) FROM pg_sequence`)
	if _, err := conn.Exec(ctx, strings.Join(work, "; ")); err != nil {
		return err
	}
	if len(tables) > 0 {
		// Without this, the next rows would fill gaps, and come in another order.
		if _, err := conn.Exec(ctx, `VACUUM `+strings.Join(tables, ", ")); err != nil {
			return err
		}
	}
	// PostgreSQL would remember that the tables are empty, plan to read them from the
	// first row to the last, and go on like that when they are full.
	if _, err := conn.Exec(ctx, `UPDATE pg_class SET relpages = 0, reltuples = -1 WHERE oid >= 16384 AND relkind = 'r' AND relname <> 'schema_migration' AND (relpages <> 0 OR reltuples <> -1);
		DELETE FROM pg_statistic WHERE starelid >= 16384`); err != nil {
		return err
	}
	if is, err := LikeNew(ctx, conn); err != nil {
		return err
	} else if !is {
		return errors.New("something is different")
	}
	return nil
}

// LikeNew reports whether a database is as the migrations made it.
func LikeNew(ctx context.Context, q interface {
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}) (bool, error) {
	from, err := template()
	if err != nil {
		return false, err
	}
	var is string
	err = q.QueryRow(ctx, state).Scan(&is)
	return is == from.state, err
}
