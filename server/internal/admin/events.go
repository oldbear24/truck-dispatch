package admin

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Event is one that an admin starts now.
type Event struct {
	Kind       string `json:"kind"`       // only "drought" so far
	HasWarning bool   `json:"hasWarning"` // starts one game day after a warning, and not at once
	Days       *int   `json:"days"`       // how long it lasts. With null only the server knows it.
	Reason     string `json:"reason"`
	Key        string `json:"key"`
}

// eventEntry is what the log says about an event.
type eventEntry struct {
	ID         int64  `json:"id"`
	State      string `json:"state"`
	StartsAt   int64  `json:"startsAt"`
	EndsAt     *int64 `json:"endsAt"` // null if only the server knew it
	GoalTonnes int    `json:"goalTonnes"`
	Tonnes     int    `json:"tonnes"`
}

func entryOf(e game.EventForAdmin) eventEntry {
	return eventEntry{e.ID, string(e.State), e.StartsAt, e.EndsAt, e.GoalTonnes, e.Tonnes}
}

// Events returns the latest events. It says neither that the server has planned
// one nor when it will end one, because the owner plays too.
func (a *Admin) Events(ctx context.Context) ([]game.EventForAdmin, error) { return a.game.Events(ctx) }

// StartEvent starts an event for all players. A repeated key changes nothing.
func (a *Admin) StartEvent(ctx context.Context, me account.Me, in Event) ([]game.EventForAdmin, error) {
	reason, err := optional(in.Reason)
	if err != nil {
		return nil, err
	}
	if in.Kind != "drought" {
		return nil, game.Invalid(fmt.Sprintf("there is no event with the name %.40q", in.Kind))
	}
	e := Entry{Action: "start_event", Subject: in.Kind, After: map[string]any{"hasWarning": in.HasWarning, "days": in.Days}, Reason: reason,
		Spoiler: in.Days != nil, key: &in.Key}
	if err := a.once(ctx, me, e, func() error {
		return a.game.StartDrought(ctx, in.Days, in.HasWarning, func(tx pgx.Tx, started game.EventForAdmin) error {
			e.After = struct {
				eventEntry
				HasWarning bool `json:"hasWarning"`
				Days       *int `json:"days"`
			}{entryOf(started), in.HasWarning, in.Days}
			return a.record(ctx, tx, me, e)
		})
	}); err != nil {
		return nil, err
	}
	return a.game.Events(ctx)
}

// EndEvent chooses another end for an event that has not ended yet.
func (a *Admin) EndEvent(ctx context.Context, me account.Me, id int64, endsAt int64, reason string) ([]game.EventForAdmin, error) {
	reason, err := optional(reason)
	if err != nil {
		return nil, err
	}
	if err := a.game.EndEvent(ctx, id, time.UnixMilli(endsAt), a.logChange(ctx, me, "end_event", reason, true)); err != nil {
		return nil, err
	}
	return a.game.Events(ctx)
}

// StopEvent ends an event at once.
func (a *Admin) StopEvent(ctx context.Context, me account.Me, id int64, reason string) ([]game.EventForAdmin, error) {
	reason, err := optional(reason)
	if err != nil {
		return nil, err
	}
	if err := a.game.StopEvent(ctx, id, a.logChange(ctx, me, "stop_event", reason, false)); err != nil {
		return nil, err
	}
	return a.game.Events(ctx)
}

func (a *Admin) logChange(ctx context.Context, me account.Me, action, reason string, isSpoiler bool) func(tx pgx.Tx, before, after game.EventForAdmin) error {
	return func(tx pgx.Tx, before, after game.EventForAdmin) error {
		return a.record(ctx, tx, me, Entry{Action: action, Subject: before.Kind, Before: entryOf(before), After: entryOf(after), Reason: reason, Spoiler: isSpoiler})
	}
}
