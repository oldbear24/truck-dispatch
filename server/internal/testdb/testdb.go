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
)

// Main runs a package's tests with one PostgreSQL server. Call it from TestMain.
func Main(m *testing.M) { os.Exit(run(m)) }

func run(m *testing.M) int {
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

// New returns an empty, migrated database for one test.
func New(t *testing.T) *pgxpool.Pool {
	t.Helper()
	ctx := t.Context()
	admin, err := pgx.Connect(ctx, serverURL+"postgres")
	if err != nil {
		t.Fatal(err)
	}
	defer admin.Close(context.Background())
	name := fmt.Sprintf("test_%d", databases.Add(1))
	if _, err := admin.Exec(ctx, "CREATE DATABASE "+name); err != nil {
		t.Fatal(err)
	}
	db, err := store.Open(ctx, serverURL+name)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(db.Close)
	return db
}
