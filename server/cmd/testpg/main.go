// Command testpg runs a PostgreSQL that is only for tests, until it is stopped.
// With TEST_POSTGRES=postgres://postgres:postgres@localhost:5434/ all test runs
// share it, instead of each one starting its own. It keeps nothing. Removing a
// database makes all others on the same server wait, so many tests at the same
// time are quicker with more than one of them, on other ports, see PORT.
package main

import (
	"log"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"

	"github.com/oldbear24/truck-dispatch/server/internal/pgarchive"
)

func main() {
	port := uint64(5434)
	if text := os.Getenv("PORT"); text != "" {
		var err error
		if port, err = strconv.ParseUint(text, 10, 16); err != nil {
			log.Fatal(err)
		}
	}
	config, err := pgarchive.Config("../.tools/postgres")
	if err != nil {
		log.Fatal(err)
	}
	dir, err := os.MkdirTemp("", "truck-dispatch-testpg")
	if err != nil {
		log.Fatal(err)
	}
	defer os.RemoveAll(dir)
	db := embeddedpostgres.NewDatabase(config.Port(uint32(port)).
		RuntimePath(filepath.Join(dir, "runtime")).DataPath(filepath.Join(dir, "data")).
		StartParameters(map[string]string{"fsync": "off", "max_connections": "500"}).
		Logger(nil))
	if err := db.Start(); err != nil {
		log.Fatal(err)
	}
	log.Printf("ready: postgres://postgres:postgres@localhost:%d/", port)
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt)
	<-stop
	if err := db.Stop(); err != nil {
		log.Print(err)
	}
}
