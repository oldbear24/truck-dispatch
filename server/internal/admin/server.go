package admin

import (
	"context"
	"encoding/json"
	"time"

	"github.com/jackc/pgx/v5"
)

// Server is the state of the running server.
type Server struct {
	Version         *string       `json:"version"` // null if nobody knows
	StartedAt       int64         `json:"startedAt"`
	Now             int64         `json:"now"`
	Players         int           `json:"players"`
	PlayersToday    int           `json:"playersToday"` // seen in the last 24 hours
	TrucksOnTheRoad int           `json:"trucksOnTheRoad"`
	DatabaseBytes   int64         `json:"databaseBytes"`
	WaitingEvents   []Waiting     `json:"waitingEvents"`
	FailedEvents    []FailedEvent `json:"failedEvents"` // that are still tried again, at most 50
	Router          RouterState   `json:"router"`
	Backup          Backup        `json:"backup"`
}

// Waiting counts the timed events of one kind that have not happened yet.
type Waiting struct {
	Kind    string `json:"kind"`
	Count   int    `json:"count"`
	Overdue int    `json:"overdue"` // by more than five minutes
	NextAt  int64  `json:"nextAt"`
}

type FailedEvent struct {
	ID       int64           `json:"id"`
	Kind     string          `json:"kind"`
	About    json.RawMessage `json:"about"`
	RunAt    int64           `json:"runAt"`
	Attempts int             `json:"attempts"`
	RetryAt  *int64          `json:"retryAt"`
	Error    string          `json:"error"`
}

type RouterState struct {
	Answers   bool     `json:"answers"`
	Error     *string  `json:"error"`
	TookMs    int64    `json:"tookMs"`
	HasOldMap *bool    `json:"hasOldMap"` // a part of the map is missing that this version knows. Null if nobody knows yet.
	NotOpen   []string `json:"notOpen"`   // names of the cities that wait for the new map
}

type Backup struct {
	LastAt *int64 `json:"lastAt"`
	Note   string `json:"note"`
}

// The service "backup" in the Compose files writes to a volume that the game
// cannot see.
var noBackup = Backup{Note: "The game server cannot see the backups. Look at the log of the service \"backup\": after each one it says \"backup: done\"."}

const (
	routerPatience = 3 * time.Second
	failedList     = 50
)

func (a *Admin) Server(ctx context.Context) (Server, error) {
	now := a.game.Now()
	s := Server{StartedAt: a.started.UnixMilli(), Now: now.UnixMilli(), Backup: noBackup}
	if a.cfg.Version != "" {
		s.Version = &a.cfg.Version
	}
	if err := a.db.QueryRow(ctx, `SELECT (SELECT count(*) FROM account), (SELECT count(*) FROM account WHERE last_visit_at > $1),
			(SELECT count(*) FROM trip WHERE state = 'active'), pg_database_size(current_database())`, now.Add(-24*time.Hour)).
		Scan(&s.Players, &s.PlayersToday, &s.TrucksOnTheRoad, &s.DatabaseBytes); err != nil {
		return s, err
	}
	// What chance has planned stays a secret unless it is overdue, because the
	// owner plays, too.
	rows, err := a.db.Query(ctx, `SELECT kind, count(*), count(*) FILTER (WHERE run_at < $1), min(run_at) FROM game_event
		WHERE done_at IS NULL AND (kind NOT IN ('break_down', 'next_trouble', 'next_check', 'check_ahead', 'weigh_truck', 'radio_warns', 'next_closure', 'others_see') OR run_at < $1) GROUP BY kind ORDER BY kind`, now.Add(-late))
	if err != nil {
		return s, err
	}
	if s.WaitingEvents, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (w Waiting, err error) {
		var next time.Time
		err = row.Scan(&w.Kind, &w.Count, &w.Overdue, &next)
		w.NextAt = next.UnixMilli()
		return w, err
	}); err != nil {
		return s, err
	}
	rows, err = a.db.Query(ctx, `SELECT id, kind, payload, run_at, attempts, retry_at, coalesce(last_error, '') FROM game_event
		WHERE done_at IS NULL AND attempts > 0 ORDER BY run_at, id LIMIT $1`, failedList)
	if err != nil {
		return s, err
	}
	if s.FailedEvents, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (e FailedEvent, err error) {
		var run time.Time
		var retry *time.Time
		err = row.Scan(&e.ID, &e.Kind, &e.About, &run, &e.Attempts, &retry, &e.Error)
		e.RunAt = run.UnixMilli()
		if retry != nil {
			e.RetryAt = new(retry.UnixMilli())
		}
		return e, err
	}); err != nil {
		return s, err
	}
	s.Router = a.askRouter(ctx)
	return s, nil
}

func (a *Admin) askRouter(ctx context.Context) (r RouterState) {
	m := a.game.MapState()
	r.HasOldMap, r.NotOpen = m.IsOld, m.NotOpen
	if a.cfg.Router == nil {
		r.Error = new("there is no routing engine")
		return r
	}
	ctx, cancel := context.WithTimeout(ctx, routerPatience)
	defer cancel()
	asked := time.Now()
	err := a.cfg.Router.Status(ctx)
	r.TookMs = time.Since(asked).Milliseconds()
	if r.Answers = err == nil; !r.Answers {
		r.Error = new(err.Error())
	}
	return r
}
