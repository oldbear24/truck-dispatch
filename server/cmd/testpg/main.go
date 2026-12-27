// Command testpg runs a PostgreSQL that is only for tests, until it is stopped.
// With TEST_POSTGRES=postgres://postgres:postgres@localhost:5434/ all test runs
// share it, instead of each one starting its own. It keeps nothing.
package main

import (
	"log"
	"os"
	"os/signal"
	"path/filepath"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"
)

func main() {
	dir, err := os.MkdirTemp("", "truck-dispatch-testpg")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(dir)
	db := embeddedpostgres.NewDatabase(embeddedpostgres.DefaultConfig().
		Version(embeddedpostgres.V17).Port(5434).CachePath("../.tools/postgres").
		RuntimePath(filepath.Join(dir, "runtime")).DataPath(filepath.Join(dir, "data")).
		StartParameters(map[string]string{"fsync": "off", "max_connections": "500"}).
		Logger(nil))
	if err := db.Start(); err != nil {
		log.Fatal(err)
	}
	log.Print("ready: postgres://postgres:postgres@localhost:5434/")
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt)
	<-stop
	if err := db.Stop(); err != nil {
		log.Print(err)
	}
}
