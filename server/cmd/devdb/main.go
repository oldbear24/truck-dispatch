// Command devdb runs PostgreSQL for local development without Docker. The data
// stays in data/pg between runs. The first time, it needs POSTGRES_DOWNLOAD=yes to
// load PostgreSQL.
package main

import (
	"log"
	"os"
	"os/signal"
	"path/filepath"

	embeddedpostgres "github.com/fergusstrange/embedded-postgres"

	"github.com/oldbear24/truck-dispatch/server/internal/pgarchive"
)

func main() {
	dir, err := filepath.Abs("../data/pg")
	if err != nil {
		log.Fatal(err)
	}
	home, err := os.UserHomeDir()
	if err != nil {
		log.Fatal(err)
	}
	config, err := pgarchive.Config(filepath.Join(home, ".embedded-postgres-go"))
	if err != nil {
		log.Fatal(err)
	}
	db := embeddedpostgres.NewDatabase(config.Port(5433).
		Username("game").Password("game").Database("game").
		RuntimePath(filepath.Join(dir, "runtime")).DataPath(filepath.Join(dir, "data")))
	if err := db.Start(); err != nil {
		log.Fatal(err)
	}
	log.Print("ready: postgres://game:game@localhost:5433/game")
	stop := make(chan os.Signal, 1)
	signal.Notify(stop, os.Interrupt)
	<-stop
	if err := db.Stop(); err != nil {
		log.Fatal(err)
	}
}
