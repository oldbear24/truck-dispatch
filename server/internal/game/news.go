package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// News is a short message for all players.
type News struct {
	ID       int64  `json:"id"`
	Text     string `json:"text"`
	StartsAt int64  `json:"startsAt"`
	EndsAt   *int64 `json:"endsAt"` // null stays until an admin removes it
}

// News returns what players should read now, the newest first.
func (g *Game) News(ctx context.Context) ([]News, error) {
	return g.readNews(ctx, `WHERE starts_at <= $1 AND (ends_at IS NULL OR ends_at > $1)`)
}

// PlannedNews also returns the messages that no player may see yet.
func (g *Game) PlannedNews(ctx context.Context) ([]News, error) {
	return g.readNews(ctx, `WHERE ends_at IS NULL OR ends_at > $1`)
}

func (g *Game) readNews(ctx context.Context, where string) ([]News, error) {
	rows, err := g.db.Query(ctx, `SELECT id, text, starts_at, ends_at FROM news `+where+` ORDER BY starts_at DESC, id DESC`, g.now())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanNews)
}

func scanNews(row pgx.CollectableRow) (n News, err error) {
	var starts time.Time
	var ends *time.Time
	err = row.Scan(&n.ID, &n.Text, &starts, &ends)
	n.StartsAt = starts.UnixMilli()
	if ends != nil {
		n.EndsAt = new(ends.UnixMilli())
	}
	return n, err
}

// Announce shows a message to all players, from now on unless it starts later.
// The also function runs in the same transaction.
func (g *Game) Announce(ctx context.Context, n News, also func(tx pgx.Tx, n News) error) error {
	text, err := CleanText(n.Text, "message", 3, 300)
	if err != nil {
		return err
	}
	now := g.now()
	starts := now
	if n.StartsAt > now.UnixMilli() {
		starts = time.UnixMilli(n.StartsAt)
	}
	var ends *time.Time
	if n.EndsAt != nil {
		if ends = new(time.UnixMilli(*n.EndsAt)); !ends.After(starts) {
			return Invalid("the message must end after it starts, and not in the past")
		}
	}
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `INSERT INTO news (text, starts_at, ends_at) VALUES ($1, $2, $3)
			RETURNING id, text, starts_at, ends_at`, text, starts, ends)
		if err != nil {
			return err
		}
		stored, err := pgx.CollectExactlyOneRow(rows, scanNews)
		if err != nil {
			return err
		}
		return also(tx, stored)
	})
}

// RemoveNews takes a message back.
func (g *Game) RemoveNews(ctx context.Context, id int64, also func(tx pgx.Tx, n News) error) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `DELETE FROM news WHERE id = $1 RETURNING id, text, starts_at, ends_at`, id)
		if err != nil {
			return err
		}
		removed, err := pgx.CollectOneRow(rows, scanNews)
		if err != nil {
			return missing("message", err)
		}
		return also(tx, removed)
	})
}
