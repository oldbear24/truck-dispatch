package account

import (
	"context"
	"time"
)

const (
	// longAway is an absence after which a player wants to know what happened.
	longAway = time.Hour
	// A visit this short, for example to one notification, does not use up the
	// summary of the absence before it. Many short visits must not add up for ever.
	shortVisit = 5 * time.Minute
	joinedAway = 24 * time.Hour
)

// Absence is the last longer time without the player, on any device.
type Absence struct{ From, Until time.Time }

// Here notes that a player has the game open and in front of them, which the
// page tells once a minute. It returns the last longer absence, or nil if there
// was none or if the player has put its summary away.
func (a *Accounts) Here(ctx context.Context, accountID int64) (*Absence, error) {
	now := a.now()
	var from, until *time.Time
	// All in one statement, so that two devices at the same moment count once.
	err := a.db.QueryRow(ctx, `INSERT INTO presence AS p (account_id, seen_at) VALUES ($1, $2)
		ON CONFLICT (account_id) DO UPDATE SET seen_at = greatest(p.seen_at, $2),
			away_from = CASE WHEN p.seen_at > $3 THEN p.away_from WHEN p.seen_at < p.away_until + $4 AND p.away_from > $5 THEN p.away_from
				ELSE p.seen_at END,
			away_until = CASE WHEN p.seen_at > $3 THEN p.away_until ELSE $2 END
		RETURNING away_from, away_until`, accountID, now, now.Add(-longAway), shortVisit, now.Add(-joinedAway)).Scan(&from, &until)
	if err != nil || from == nil {
		return nil, err
	}
	return &Absence{*from, *until}, nil
}

// PutAway ends the summary of an absence on all devices. A newer one stays.
func (a *Accounts) PutAway(ctx context.Context, accountID int64, until time.Time) error {
	_, err := a.db.Exec(ctx, `UPDATE presence SET away_from = NULL, away_until = NULL WHERE account_id = $1 AND away_until <= $2`, accountID, until)
	return err
}
