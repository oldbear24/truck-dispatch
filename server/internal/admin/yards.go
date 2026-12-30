package admin

import (
	"context"
	"strconv"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// FinishYard lets everything be ready at once that is built in a yard now. A repeated key
// changes nothing.
func (a *Admin) FinishYard(ctx context.Context, me account.Me, id int64, reason, key string) error {
	reason, err := optional(reason)
	if err != nil {
		return err
	}
	e := Entry{Action: "finish_yard", Subject: strconv.FormatInt(id, 10), After: map[string]any{"id": id}, Reason: reason, key: &key}
	return a.once(ctx, me, e, func() error {
		return a.game.FinishYard(ctx, id, func(tx pgx.Tx, f game.FinishedYard) error {
			e.After = f
			return a.record(ctx, tx, me, e)
		})
	})
}

// AddCall lets a stranger call the workshop of a yard now. A repeated key changes nothing.
func (a *Admin) AddCall(ctx context.Context, me account.Me, id int64, key string) error {
	e := Entry{Action: "add_call", Subject: strconv.FormatInt(id, 10), After: map[string]any{"id": id}, key: &key}
	return a.once(ctx, me, e, func() error {
		return a.game.AddCall(ctx, id, func(tx pgx.Tx, f game.FinishedYard) error {
			e.After = f
			return a.record(ctx, tx, me, e)
		})
	})
}
