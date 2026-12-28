// Package testdb gives tests a real PostgreSQL without Docker.
package testdb

import (
	"context"
	"fmt"
	"log"
	"net"
	"os"
	"path/filepath"
	"runtime"
	"sync"
	"sync/atomic"
	"testing"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/store"
)

var (
	serverURL string
	databases atomic.Int64

	// template is a migrated database that all others are copies of. That takes a
	// tenth of the time of running every migration again.
	template = sync.OnceValues(func() (string, error) {
		name := fmt.Sprintf("test_%d_template", os.Getpid())
		if err := admin(context.Background(), "CREATE DATABASE "+name); err != nil {
			return "", err
		}
		db, err := store.Open(context.Background(), serverURL+name)
		if err != nil {
			return "", err
		}
		db.Close() // nobody can copy it while somebody is connected
		return name, nil
	})
)

// Main runs a package's tests with one PostgreSQL server. Call it from TestMain.
// It starts its own server, which can take a minute on Windows. To save that
// time, TEST_POSTGRES can be the address of a running one that is only for tests,
// such as postgres://postgres@localhost:5434/. See cmd/testpg.
func Main(m *testing.M) { os.Exit(run(m)) }

func run(m *testing.M) int {
	if url := os.Getenv("TEST_POSTGRES"); url != "" {
		serverURL = url
		// Not the server, but only this one goes away with its tests.
		defer admin(context.Background(), fmt.Sprintf("DROP DATABASE IF EXISTS test_%d_template WITH (FORCE)", os.Getpid()))
		return m.Run()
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
	_, here, _, _ := runtime.Caller(0)
	db := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V17).Port(uint32(port)).
		CachePath(filepath.Join(filepath.Dir(here), "../../../.tools/postgres")).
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

// New returns an empty, migrated database for one test.
func New(t *testing.T) *pgxpool.Pool {
	t.Helper()
	from, err := template()
	if err != nil {
		t.Fatal(err)
	}
	return copyOf(t, from)
}

// Copy returns another database with the same content. Nobody may use the first
// one at the same time.
func Copy(t *testing.T, db *pgxpool.Pool) *pgxpool.Pool {
	t.Helper()
	db.Reset() // it connects again when somebody needs it
	return copyOf(t, db.Config().ConnConfig.Database)
}

func copyOf(t *testing.T, from string) *pgxpool.Pool {
	t.Helper()
	// The process is in the name, because several packages can share a server.
	name := fmt.Sprintf("test_%d_%d", os.Getpid(), databases.Add(1))
	if err := admin(t.Context(), "CREATE DATABASE "+name+" TEMPLATE "+from); err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(t.Context(), serverURL+name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		db.Close()
		if err := admin(context.Background(), "DROP DATABASE "+name+" WITH (FORCE)"); err != nil {
			t.Error(err)
		}
	})
	return db
}
