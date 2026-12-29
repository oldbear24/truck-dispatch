package admin

import (
	"context"
	"strconv"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Closures are the stops that are closed now, and why an admin can close one.
type Closures struct {
	Now     []ClosureNow `json:"now"`
	Reasons []string     `json:"reasons"`
}

// ClosureNow also says who has closed it.
type ClosureNow struct {
	game.ClosureView
	ByAdmin bool `json:"byAdmin"`
}

// NewClosure is one that an admin starts now.
type NewClosure struct {
	Reason string `json:"reason"`
	City   string `json:"city"`
	Hours  int    `json:"hours"` // of the game
	Key    string `json:"key"`
}

func (a *Admin) Closures(ctx context.Context) (Closures, error) {
	c := Closures{Now: []ClosureNow{}, Reasons: game.ClosingReasons()}
	list, err := a.game.Closures(ctx)
	for _, v := range list {
		c.Now = append(c.Now, ClosureNow{v, v.ByAdmin})
	}
	return c, err
}

// closuresAfter returns them once a command has worked.
func (a *Admin) closuresAfter(ctx context.Context, err error) (Closures, error) {
	if err != nil {
		return Closures{}, err
	}
	return a.Closures(ctx)
}

// StartClosure closes a busy stop near a city. A repeated key changes nothing.
func (a *Admin) StartClosure(ctx context.Context, me account.Me, in NewClosure) (Closures, error) {
	about := map[string]any{"city": in.City, "hours": in.Hours}
	e := Entry{Action: "start_closure", Subject: in.Reason, After: about, key: &in.Key}
	err := a.once(ctx, me, e, func() error {
		return a.game.StartClosure(ctx, in.Reason, in.City, in.Hours, func(tx pgx.Tx, c game.ClosureView) error {
			about["id"], about["near"] = c.ID, near(c)
			return a.record(ctx, tx, me, e)
		})
	})
	return a.closuresAfter(ctx, err)
}

// EndClosure opens a stop again.
func (a *Admin) EndClosure(ctx context.Context, me account.Me, id int64, key string) (Closures, error) {
	e := Entry{Action: "end_closure", Subject: strconv.FormatInt(id, 10), After: map[string]any{"id": id}, key: &key}
	err := a.once(ctx, me, e, func() error {
		return a.game.EndClosure(ctx, id, func(tx pgx.Tx, c game.ClosureView) error {
			e.Before = map[string]any{"reason": c.Reason, "near": near(c)}
			return a.record(ctx, tx, me, e)
		})
	})
	return a.closuresAfter(ctx, err)
}

func near(c game.ClosureView) string {
	if c.Stop == nil {
		return "" // a newer map does not have it any more
	}
	return c.Stop.Near
}
