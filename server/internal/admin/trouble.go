package admin

import (
	"context"
	"strconv"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Troubles are what is on the roads now, and what an admin can start.
type Troubles struct {
	Now   []TroubleNow `json:"now"`
	Kinds []string     `json:"kinds"`
}

type TroubleNow struct {
	game.TroubleView
	ByAdmin bool `json:"byAdmin"`
}

// NewTrouble is one that an admin starts now.
type NewTrouble struct {
	Kind         string `json:"kind"`
	City         string `json:"city"`
	Hours        int    `json:"hours"`        // of the game
	DelayMinutes int    `json:"delayMinutes"` // the same, for each vehicle
	Key          string `json:"key"`
}

// Troubles returns what every player can see, too, and where the police weighs
// trucks. What chance has planned for later stays a secret, because the owner plays
// as well.
func (a *Admin) Troubles(ctx context.Context) (Troubles, error) {
	t := Troubles{Now: []TroubleNow{}, Kinds: append(game.TroubleKinds(), game.WeightCheck)}
	checks, err := a.game.Checks(ctx)
	for _, v := range append(a.game.Trouble(), checks...) {
		t.Now = append(t.Now, TroubleNow{v, v.ByAdmin})
	}
	return t, err
}

// troublesAfter returns them once a command has worked.
func (a *Admin) troublesAfter(ctx context.Context, err error) (Troubles, error) {
	if err != nil {
		return Troubles{}, err
	}
	return a.Troubles(ctx)
}

// StartTrouble puts trouble on a road near a city. A repeated key changes nothing.
func (a *Admin) StartTrouble(ctx context.Context, me account.Me, in NewTrouble) (Troubles, error) {
	about := map[string]any{"city": in.City, "hours": in.Hours, "delayMinutes": in.DelayMinutes}
	e := Entry{Action: "start_trouble", Subject: in.Kind, After: about, key: &in.Key}
	err := a.once(ctx, me, e, func() error {
		return a.game.StartTrouble(ctx, in.Kind, in.City, in.Hours, in.DelayMinutes, func(tx pgx.Tx, t game.TroubleView) error {
			about["id"], about["near"] = t.ID, t.Near
			return a.record(ctx, tx, me, e)
		})
	})
	return a.troublesAfter(ctx, err)
}

// EndTrouble takes trouble off the road.
func (a *Admin) EndTrouble(ctx context.Context, me account.Me, id int64, key string) (Troubles, error) {
	e := Entry{Action: "end_trouble", Subject: strconv.FormatInt(id, 10), After: map[string]any{"id": id}, key: &key}
	err := a.once(ctx, me, e, func() error {
		return a.game.EndTrouble(ctx, id, func(tx pgx.Tx, t game.TroubleView) error {
			e.Before = map[string]any{"kind": t.Kind, "near": t.Near}
			return a.record(ctx, tx, me, e)
		})
	})
	return a.troublesAfter(ctx, err)
}
