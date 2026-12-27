package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// News is a short message for all players, or for a single company.
type News struct {
	ID       int64  `json:"id"`
	Personal bool   `json:"personal"` // nobody else gets it
	Text     string `json:"text"`
	StartsAt int64  `json:"startsAt"`
	EndsAt   *int64 `json:"endsAt"` // null stays until an admin removes it
}

// News returns what a company should read now, the newest first.
func (g *Game) News(ctx context.Context, companyID int64) ([]News, error) {
	return g.readNews(ctx, `AND starts_at <= $1 AND (company_id IS NULL OR company_id = $2)`, companyID)
}

// PlannedNews returns the messages for everybody, also those that no player may
// see yet.
func (g *Game) PlannedNews(ctx context.Context) ([]News, error) {
	return g.readNews(ctx, `AND company_id IS NULL`)
}

const newsRow = `id, company_id IS NOT NULL, text, starts_at, ends_at`

func (g *Game) readNews(ctx context.Context, which string, args ...any) ([]News, error) {
	rows, err := g.db.Query(ctx, `SELECT `+newsRow+` FROM news WHERE (ends_at IS NULL OR ends_at > $1) `+which+` ORDER BY starts_at DESC, id DESC`,
		append([]any{g.now()}, args...)...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanNews)
}

func scanNews(row pgx.CollectableRow) (n News, err error) {
	var starts time.Time
	var ends *time.Time
	err = row.Scan(&n.ID, &n.Personal, &n.Text, &starts, &ends)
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
		rows, err := tx.Query(ctx, `INSERT INTO news (text, starts_at, ends_at) VALUES ($1, $2, $3) RETURNING `+newsRow, text, starts, ends)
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

// noticeLength leaves time for players who are away.
const noticeLength = 30 * 24 * time.Hour

// Tell leaves a message for a single company, about something that an admin has
// changed in the same transaction.
func (g *Game) Tell(ctx context.Context, tx pgx.Tx, companyID int64, text string) error {
	now := g.now()
	_, err := tx.Exec(ctx, `INSERT INTO news (company_id, text, starts_at, ends_at) VALUES ($1, $2, $3, $4)`, companyID, text, now, now.Add(noticeLength))
	return err
}

// RemoveNews takes a message for everybody back.
func (g *Game) RemoveNews(ctx context.Context, id int64, also func(tx pgx.Tx, n News) error) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `DELETE FROM news WHERE id = $1 AND company_id IS NULL RETURNING `+newsRow, id)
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
