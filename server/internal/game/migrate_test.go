package game

import (
	"context"
	"errors"
	"math/rand/v2"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/store"
)

// Somebody starts the new version and has forgotten to stop the old one, which goes on
// locking trips and trucks, in the order of an event or in the order of a command. The new
// one has to start anyway, and only once with each migration.
func TestMigrationsWhileAnOldServerWorks(t *testing.T) {
	o := readOldWorld(t, "0.12.0")
	o.migrations, o.cities = 17, 39
	var ended, worked atomic.Int64
	for range 3 {
		db := o.before(t)
		rows, err := db.Query(t.Context(), `SELECT id, truck_id FROM trip WHERE state = 'active'`)
		must(t, err)
		trips, err := pgx.CollectRows(rows, pgx.RowToStructByPos[struct{ ID, Truck int64 }])
		must(t, err)
		ctx, stop := context.WithCancel(t.Context())
		var old sync.WaitGroup
		for worker := range 6 {
			old.Go(func() {
				for ctx.Err() == nil {
					x := trips[rand.IntN(len(trips))]
					locks := []struct {
						sql string
						id  int64
					}{{`SELECT FROM trip WHERE id = $1 FOR UPDATE`, x.ID}, {`SELECT FROM truck WHERE id = $1 FOR NO KEY UPDATE`, x.Truck}}
					if worker%2 == 0 {
						locks[0], locks[1] = locks[1], locks[0]
					}
					if pgx.BeginFunc(context.Background(), db, func(tx pgx.Tx) error {
						for _, l := range locks {
							if _, err := tx.Exec(context.Background(), l.sql, l.id); err != nil {
								return err
							}
							time.Sleep(2 * time.Millisecond)
						}
						return nil
					}) != nil {
						ended.Add(1)
					} else {
						worked.Add(1)
					}
				}
			})
		}
		time.Sleep(100 * time.Millisecond)
		current, err := store.Open(t.Context(), db.Config().ConnString())
		stop()
		old.Wait()
		if err != nil {
			t.Fatal(err)
		}
		var migrations, tanks int
		must(t, current.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM schema_migration), (SELECT count(*) FROM truck WHERE tank_ml > 0)`).Scan(&migrations, &tanks))
		if migrations < 19 || tanks < 20 {
			t.Errorf("%d migrations and %d tanks", migrations, tanks)
		}
		current.Close()
	}
	t.Logf("%d transactions of the old server worked, and %d had to end for the new one", worked.Load(), ended.Load())
}

// The old server has locked a truck, and wants its trip when the migrations already have
// the table of the trips and wait for the trucks. PostgreSQL would notice that after a
// second and end one of the two, often the new server. That one has to be quicker.
func TestMigrationsEndWhatWaitsForThem(t *testing.T) {
	o := readOldWorld(t, "0.12.0")
	o.migrations, o.cities = 17, 39
	db := o.before(t)
	var trip, truck int64
	must(t, db.QueryRow(t.Context(), `SELECT id, truck_id FROM trip WHERE state = 'active' ORDER BY id LIMIT 1`).Scan(&trip, &truck))
	var canceled, others atomic.Int64
	ctx, stop := context.WithCancel(t.Context())
	hasTruck := make(chan struct{})
	first := sync.OnceFunc(func() { close(hasTruck) })
	var old sync.WaitGroup
	old.Go(func() {
		for ctx.Err() == nil {
			err := pgx.BeginFunc(context.Background(), db, func(tx pgx.Tx) error {
				if _, err := tx.Exec(context.Background(), `SELECT FROM truck WHERE id = $1 FOR NO KEY UPDATE`, truck); err != nil {
					return err
				}
				first()
				for waits := false; !waits && ctx.Err() == nil; time.Sleep(5 * time.Millisecond) {
					if err := db.QueryRow(context.Background(), `SELECT EXISTS (SELECT FROM pg_locks WHERE NOT granted AND relation = 'truck'::regclass
						AND database = (SELECT oid FROM pg_database WHERE datname = current_database()))`).Scan(&waits); err != nil {
						return err
					}
				}
				_, err := tx.Exec(context.Background(), `SELECT FROM trip WHERE id = $1 FOR UPDATE`, trip)
				return err
			})
			if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.Code == "57014" {
				canceled.Add(1)
			} else if err != nil {
				others.Add(1)
				t.Log(err)
			}
		}
	})
	<-hasTruck
	current, err := store.Open(t.Context(), db.Config().ConnString())
	stop()
	old.Wait()
	if err != nil {
		t.Fatal(err)
	}
	current.Close()
	if canceled.Load() == 0 || others.Load() > 0 {
		t.Errorf("the migrations ended %d transactions of the old server, and PostgreSQL %d", canceled.Load(), others.Load())
	}
}
