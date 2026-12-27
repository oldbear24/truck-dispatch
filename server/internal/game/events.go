package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
)

const segmentEnd = "segment_end"

type segmentEndPayload struct {
	TripID int64 `json:"tripId"`
	Seq    int   `json:"seq"`
}

const (
	maxSleep   = 30 * time.Second // upper bound, in case a wake-up is missed
	retryDelay = 10 * time.Second
)

func schedule(ctx context.Context, tx pgx.Tx, at time.Time, kind string, payload any) error {
	_, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) VALUES ($1, $2, $3)`, at, kind, payload)
	return err
}

func (g *Game) wakeWorker() {
	select {
	case g.wake <- struct{}{}:
	default: // a wake-up is already pending
	}
}

// Run processes events until ctx ends. After downtime it works through
// everything that became due, in order.
func (g *Game) Run(ctx context.Context) {
	for ctx.Err() == nil {
		n, err := g.ProcessDue(ctx)
		if n > 0 {
			slog.Info("processed events", "count", n)
		}
		if err != nil && ctx.Err() == nil {
			slog.Error("process events", "error", err)
		}
		timer := time.NewTimer(g.untilNext(ctx))
		select {
		case <-ctx.Done():
		case <-g.wake:
		case <-timer.C:
		}
		timer.Stop()
	}
}

func (g *Game) untilNext(ctx context.Context) time.Duration {
	var next *time.Time
	err := g.db.QueryRow(ctx, `SELECT min(greatest(run_at, retry_at)) FROM game_event WHERE done_at IS NULL`).Scan(&next)
	if err != nil {
		return time.Second
	}
	if next == nil {
		return maxSleep
	}
	// The extra millisecond makes up for truncating the clock.
	return min(max(next.Sub(g.now())+time.Millisecond, time.Millisecond), maxSleep)
}

// ProcessDue handles every event that is due and returns how many succeeded.
func (g *Game) ProcessDue(ctx context.Context) (int, error) {
	for n := 0; ; n++ {
		more, err := g.processOne(ctx)
		if err != nil || !more {
			return n, err
		}
	}
}

// processOne handles the oldest due event. The event and its effects commit
// together, so a crash leaves both undone and the event runs again.
func (g *Game) processOne(ctx context.Context) (bool, error) {
	var id, changed int64
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var kind string
		var payload json.RawMessage
		err := tx.QueryRow(ctx, `SELECT id, kind, payload FROM game_event
			WHERE done_at IS NULL AND run_at <= $1 AND (retry_at IS NULL OR retry_at <= $1)
			ORDER BY run_at, id LIMIT 1 FOR UPDATE SKIP LOCKED`, g.now()).Scan(&id, &kind, &payload)
		if err != nil {
			return err
		}
		switch kind {
		case segmentEnd:
			var p segmentEndPayload
			if err := json.Unmarshal(payload, &p); err != nil {
				return err
			}
			changed, err = endSegment(ctx, tx, p)
		default:
			err = fmt.Errorf("unknown event kind %q", kind)
		}
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE game_event SET done_at = $2 WHERE id = $1`, id, g.now())
		return err
	})
	if errors.Is(err, pgx.ErrNoRows) && id == 0 {
		return false, nil
	}
	if err != nil {
		if id == 0 || ctx.Err() != nil {
			return false, err
		}
		// Set the event aside for a while so that it cannot block the others.
		slog.Error("event failed", "event", id, "error", err)
		_, err = g.db.Exec(ctx, `UPDATE game_event SET attempts = attempts + 1, last_error = $2, retry_at = $3 WHERE id = $1`,
			id, err.Error(), g.now().Add(retryDelay))
		return err == nil, err
	}
	if changed != 0 {
		g.OnTruckChange(changed)
	}
	return true, nil
}

// endSegment moves a trip to its next stage, or completes it. It returns the
// truck that changed, or 0 when the event was already applied.
func endSegment(ctx context.Context, tx pgx.Tx, p segmentEndPayload) (int64, error) {
	var truckID int64
	var state string
	var current int
	if err := tx.QueryRow(ctx, `SELECT truck_id, state, current_seq FROM trip WHERE id = $1 FOR UPDATE`, p.TripID).
		Scan(&truckID, &state, &current); err != nil {
		return 0, fmt.Errorf("trip %d: %w", p.TripID, err)
	}
	if state != "active" || current != p.Seq {
		return 0, nil
	}
	var endsAt time.Time
	err := tx.QueryRow(ctx, `SELECT ends_at FROM trip_segment WHERE trip_id = $1 AND seq = $2`, p.TripID, p.Seq+1).Scan(&endsAt)
	if err == nil {
		if _, err := tx.Exec(ctx, `UPDATE trip SET current_seq = $2 WHERE id = $1`, p.TripID, p.Seq+1); err != nil {
			return 0, err
		}
		return truckID, schedule(ctx, tx, endsAt, segmentEnd, segmentEndPayload{p.TripID, p.Seq + 1})
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return 0, err
	}
	// Arrival counts from the planned time, not from when the server got to it.
	if _, err := tx.Exec(ctx, `UPDATE truck SET city_id = r.to_city, hours = t.hours_after, hours_at = t.arrives_at
		FROM trip t JOIN route_cache r ON r.id = t.route_id WHERE t.id = $1 AND truck.id = t.truck_id`, p.TripID); err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `UPDATE trip SET state = 'done' WHERE id = $1`, p.TripID)
	return truckID, err
}
