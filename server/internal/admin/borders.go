package admin

import (
	"context"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Borders returns the borders of this world as every player sees them.
func (a *Admin) Borders(ctx context.Context, me account.Me) ([]game.BorderView, error) {
	return a.game.Borders(ctx, me.Company.ID)
}

// StartBorder lets the cities send for material at once, without waiting for the news.
func (a *Admin) StartBorder(ctx context.Context, me account.Me, region, reason string) ([]game.BorderView, error) {
	return a.changeBorder(ctx, me, "start_border", region, reason, func(log logBorder) error { return a.game.StartBorder(ctx, region, log) })
}

// SetBorderGoal changes how many tonnes are needed.
func (a *Admin) SetBorderGoal(ctx context.Context, me account.Me, region string, tonnes int, reason string) ([]game.BorderView, error) {
	return a.changeBorder(ctx, me, "change_border_goal", region, reason, func(log logBorder) error { return a.game.SetBorderGoal(ctx, region, tonnes, log) })
}

// OpenBorder opens it at once.
func (a *Admin) OpenBorder(ctx context.Context, me account.Me, region, reason string) ([]game.BorderView, error) {
	return a.changeBorder(ctx, me, "open_border", region, reason, func(log logBorder) error { return a.game.OpenBorder(ctx, region, log) })
}

type logBorder = func(tx pgx.Tx, before, after game.BorderForAdmin) error

func (a *Admin) changeBorder(ctx context.Context, me account.Me, action, region, reason string, change func(logBorder) error) ([]game.BorderView, error) {
	reason, err := optional(reason)
	if err != nil {
		return nil, err
	}
	if err := change(func(tx pgx.Tx, before, after game.BorderForAdmin) error {
		return a.record(ctx, tx, me, Entry{Action: action, Subject: region, Before: before, After: after, Reason: reason})
	}); err != nil {
		return nil, err
	}
	return a.Borders(ctx, me)
}
