// Package store opens the database and keeps its schema up to date.
package store

import (
	"context"
	"embed"
	"errors"
	"fmt"
	"io/fs"
	"log/slog"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/jackc/pgx/v5/pgxpool"
)

//go:embed migrations/*.sql
var migrations embed.FS

const migrationLock = 7_283_001 // any constant, shared by all servers on one database

// Open connects, waiting up to a minute for the database to start, and applies
// any missing migrations.
func Open(ctx context.Context, url string) (*pgxpool.Pool, error) {
	db, err := pgxpool.New(ctx, url)
	if err != nil {
		return nil, fmt.Errorf("database config: %w", err)
	}
	deadline := time.Now().Add(time.Minute)
	for {
		if err = db.Ping(ctx); err == nil {
			break
		}
		if ctx.Err() != nil || time.Now().After(deadline) {
			db.Close()
			return nil, fmt.Errorf("connect to database: %w", err)
		}
		time.Sleep(500 * time.Millisecond)
	}
	for n := 1; ; n++ {
		err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
			defer endDeadlocks(ctx, db, tx.Conn().PgConn().PID())()
			return migrate(ctx, tx)
		})
		if err == nil {
			return db, nil
		}
		if n == migrationTries || !isDeadlock(err) || ctx.Err() != nil {
			db.Close()
			return nil, fmt.Errorf("migrate: %w", err)
		}
		slog.Warn("the migrations and another server wait for each other, so they begin again", "error", err)
		time.Sleep(time.Duration(n) * 200 * time.Millisecond)
	}
}

// migrationTries is how often the migrations can begin again. They change tables that an
// older server may be using, if it was not stopped before. Then PostgreSQL ends one of the
// two, and nothing of what that one has done stays.
const migrationTries = 10

// endDeadlocks cancels what another server does if it holds up the migrations and waits for
// them at the same time. PostgreSQL also notices that, but only after a second, and then it
// can end the migrations instead. The function that it returns stops it.
func endDeadlocks(ctx context.Context, db *pgxpool.Pool, migrations uint32) func() {
	ctx, cancel := context.WithCancel(ctx)
	var wg sync.WaitGroup
	wg.Go(func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(100 * time.Millisecond):
			}
			// An error here is no problem, because then PostgreSQL ends one of the two.
			_, _ = db.Exec(ctx, `
				WITH RECURSIVE ahead (pid) AS (
					SELECT unnest(pg_blocking_pids($1))
					UNION SELECT unnest(pg_blocking_pids(pid)) FROM ahead
				)
				SELECT pg_cancel_backend(pid) FROM ahead WHERE pid <> $1 AND $1 = ANY (pg_blocking_pids(pid))`, int32(migrations))
		}
	})
	return func() { cancel(); wg.Wait() }
}

func isDeadlock(err error) bool {
	pg, ok := errors.AsType[*pgconn.PgError](err)
	return ok && pg.Code == "40P01"
}

func migrate(ctx context.Context, tx pgx.Tx) error {
	if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1)`, migrationLock); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `CREATE TABLE IF NOT EXISTS schema_migration (name text PRIMARY KEY)`); err != nil {
		return err
	}
	files, err := fs.Glob(migrations, "migrations/*.sql") // sorted by name
	if err != nil {
		return err
	}
	for _, name := range files {
		tag, err := tx.Exec(ctx, `INSERT INTO schema_migration VALUES ($1) ON CONFLICT DO NOTHING`, name)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			continue
		}
		sql, err := migrations.ReadFile(name)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, string(sql)); err != nil {
			return fmt.Errorf("%s: %w", name, err)
		}
	}
	return nil
}
