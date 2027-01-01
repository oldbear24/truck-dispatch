package game

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Letter is one that a company has received.
type Letter struct {
	ID    string `json:"id"`
	At    int64  `json:"at"`
	Title string `json:"title"`
	Text  string `json:"text"` // paragraphs with an empty line between them
	Read  bool   `json:"read"`
}

// sendFirstLetters gives the first letter to companies from before there were
// letters, and the one about the second truck to those that had two before it was written.
func (g *Game) sendFirstLetters(ctx context.Context) error {
	if _, err := g.db.Exec(ctx, `INSERT INTO letter (company_id, id, at) SELECT id, $1, $2 FROM company ON CONFLICT DO NOTHING`, story.Start, g.now()); err != nil {
		return err
	}
	_, err := g.db.Exec(ctx, `INSERT INTO letter (company_id, id, at) SELECT company_id, $1, $2 FROM truck WHERE type = $3 AND gone_at IS NULL GROUP BY company_id HAVING count(*) > 1 ON CONFLICT DO NOTHING`,
		story.SecondTruck, g.now(), sim.Truck.ID)
	return err
}

// letterLock is held by whoever sends a letter, see send.
const letterLock = 7_283_007 // any constant, together with a number for the company and the letter

// send delivers a letter to a company, unless it has it already. It never waits, because it can come
// before and after any other lock: if somebody else sends the same letter in this very moment, one of
// them is enough. Should that one fail, the letter comes the next time.
func send(ctx context.Context, tx pgx.Tx, companyID int64, letter string, at time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO letter (company_id, id, at) SELECT $1, $2, $3
		WHERE pg_try_advisory_xact_lock($4, hashtext($1::bigint || ' ' || $2::text)) ON CONFLICT DO NOTHING`, companyID, letter, at, int32(letterLock))
	return err
}

// Letters returns what a company has received, the latest first.
func (g *Game) Letters(ctx context.Context, companyID int64) ([]Letter, error) {
	rows, err := g.db.Query(ctx, `SELECT id, at, read_at IS NOT NULL FROM letter WHERE company_id = $1`, companyID)
	if err != nil {
		return nil, err
	}
	type received struct {
		at   time.Time
		read bool
	}
	all := map[string]received{}
	var id string
	var r received
	if _, err := pgx.ForEachRow(rows, []any{&id, &r.at, &r.read}, func() error { all[id] = r; return nil }); err != nil {
		return nil, err
	}
	letters := []Letter{}
	for _, l := range slices.Backward(story.Letters) { // so that the later one of two at the same time comes first
		if r, ok := all[l.ID]; ok {
			letters = append(letters, Letter{ID: l.ID, At: r.at.UnixMilli(), Title: l.Title, Text: l.Text, Read: r.read})
		}
	}
	slices.SortStableFunc(letters, func(a, b Letter) int { return int(max(-1, min(1, b.At-a.At))) })
	return letters, nil
}

// UnreadLetters counts what a company has not read yet.
func (g *Game) UnreadLetters(ctx context.Context, companyID int64) (n int, err error) {
	letters, err := g.Letters(ctx, companyID)
	for _, l := range letters {
		if !l.Read {
			n++
		}
	}
	return n, err
}

// ReadLetter marks a letter as read. One that the company has not received
// counts as not found, like one that does not exist.
func (g *Game) ReadLetter(ctx context.Context, companyID int64, id string) error {
	tag, err := g.db.Exec(ctx, `UPDATE letter SET read_at = coalesce(read_at, $3) WHERE company_id = $1 AND id = $2`, companyID, id, g.now())
	if err == nil && tag.RowsAffected() == 0 {
		return fmt.Errorf("letter: %w", ErrNotFound)
	}
	return err
}
