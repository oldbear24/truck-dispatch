package admin

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// ErrKeyUsed means that a browser sent something else with an old key.
var ErrKeyUsed = errors.New("this request key was used for something else")

// Entry is a line in the log. Nothing in it may ever be a password or a code.
type Entry struct {
	ID      int64  `json:"id"`
	At      int64  `json:"at"`
	Admin   string `json:"admin"`
	Action  string `json:"action"`
	Subject string `json:"subject"` // whom or what it was about, with the name of that time
	Before  any    `json:"before"`
	After   any    `json:"after"`
	Reason  string `json:"reason"`  // empty if there was none
	Spoiler bool   `json:"spoiler"` // could tell something about the character of a city, or what will happen

	key *string
}

// record adds an entry in the same transaction as the action itself, so that
// neither can happen without the other.
func (a *Admin) record(ctx context.Context, tx pgx.Tx, by account.Me, e Entry) error {
	_, err := tx.Exec(ctx, `INSERT INTO admin_log (at, admin, action, subject, before, after, reason, spoiler, key)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`, a.game.Now(), by.Username, e.Action, e.Subject, e.Before, e.After, e.Reason, e.Spoiler, e.key)
	return err
}

// once runs an action that must not happen twice, however often a browser sends
// it. The entry says how the log will describe it, as far as that is known.
func (a *Admin) once(ctx context.Context, by account.Me, e Entry, action func() error) error {
	if done, err := a.done(ctx, by, e); done || err != nil {
		return err
	}
	err := action()
	if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.ConstraintName == "admin_log_key_key" {
		// The first of two identical requests has just won.
		if done, err := a.done(ctx, by, e); done || err != nil {
			return err
		}
	}
	return err
}

func (a *Admin) done(ctx context.Context, by account.Me, e Entry) (bool, error) {
	var same bool
	err := a.db.QueryRow(ctx, `SELECT admin = $2 AND action = $3 AND subject = $4 AND reason = $5 AND after @> $6 FROM admin_log WHERE key = $1`,
		e.key, by.Username, e.Action, e.Subject, e.Reason, e.After).Scan(&same)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err == nil && !same {
		return false, ErrKeyUsed
	}
	return err == nil, err
}

const logPage = 100

// Log returns the latest entries, newest first, or those before an older one.
func (a *Admin) Log(ctx context.Context, before int64) ([]Entry, error) {
	rows, err := a.db.Query(ctx, `SELECT id, at, admin, action, subject, before, after, reason, spoiler FROM admin_log
		WHERE $1 = 0 OR id < $1 ORDER BY id DESC LIMIT $2`, before, logPage)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (e Entry, err error) {
		var at time.Time
		var before, after json.RawMessage
		err = row.Scan(&e.ID, &at, &e.Admin, &e.Action, &e.Subject, &before, &after, &e.Reason, &e.Spoiler)
		e.At, e.Before, e.After = at.UnixMilli(), before, after
		return e, err
	})
}

// optional cleans a reason that nobody has to give.
func optional(reason string) (string, error) { return game.CleanText(reason, "reason", 0, 200) }
