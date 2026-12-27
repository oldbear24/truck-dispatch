package admin

import (
	"context"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Market is what a city offers now. Whoever reads it learns something about the
// secret character of the city, so the panel must ask before it shows this.
type Market struct {
	City    string             `json:"city"`
	Spoiler string             `json:"spoiler"` // what somebody learns who looks at the offers
	Offers  []game.MarketOffer `json:"offers"`
}

func (a *Admin) Market(ctx context.Context, city string) (Market, error) {
	offers, err := a.game.MarketOf(ctx, city)
	return Market{city, "The offers show how many loads this city has and how well it pays. Players only find that out by driving there.", offers}, err
}

// Freight is a load that an admin invents.
type Freight struct {
	game.NewFreight
	Reason string `json:"reason"`
	Key    string `json:"key"`
}

// AddFreight puts a load on the market. A repeated key changes nothing.
func (a *Admin) AddFreight(ctx context.Context, me account.Me, in Freight) error {
	reason, err := optional(in.Reason)
	if err != nil {
		return err
	}
	asked := map[string]any{"from": in.From, "to": in.To, "cargo": in.Cargo}
	if in.FromPlace != "" {
		asked["fromPlace"] = in.FromPlace
	}
	if in.ToPlace != "" {
		asked["toPlace"] = in.ToPlace
	}
	if in.Tonnes != 0 {
		asked["tonnes"] = in.Tonnes
	}
	if in.Reward != 0 {
		asked["reward"] = in.Reward
	}
	e := Entry{Action: "add_freight", Subject: in.From + " to " + in.To, After: asked, Reason: reason, key: &in.Key}
	return a.once(ctx, me, e, func() error {
		return a.game.AddOffer(ctx, in.NewFreight, func(tx pgx.Tx, o game.MarketOffer) error {
			e.After = o
			return a.record(ctx, tx, me, e)
		})
	})
}

// RemoveFreight takes an open offer off the market.
func (a *Admin) RemoveFreight(ctx context.Context, me account.Me, id int64, reason string) error {
	reason, err := optional(reason)
	if err != nil {
		return err
	}
	return a.game.RemoveOffer(ctx, id, func(tx pgx.Tx, o game.MarketOffer) error {
		return a.record(ctx, tx, me, Entry{Action: "remove_freight", Subject: o.From + " to " + o.To, Before: o, Reason: reason, Spoiler: true})
	})
}

func (a *Admin) Prices() []game.Price { return a.game.Prices() }

// ChangePrices sets some prices. Null goes back to the value in the code.
func (a *Admin) ChangePrices(ctx context.Context, me account.Me, changes map[string]*int64, reason string) ([]game.Price, error) {
	reason, err := optional(reason)
	if err != nil {
		return nil, err
	}
	err = a.game.ChangePrices(ctx, changes, func(tx pgx.Tx, before, after map[string]int64) error {
		return a.record(ctx, tx, me, Entry{Action: "prices", Subject: "all companies", Before: before, After: after, Reason: reason})
	})
	return a.game.Prices(), err
}

// News is a message for all players.
type News struct {
	Text     string `json:"text"`
	StartsAt int64  `json:"startsAt"` // 0 is now
	EndsAt   *int64 `json:"endsAt"`   // null stays until an admin removes it
	Reason   string `json:"reason"`
	Key      string `json:"key"`
}

// Announce shows a message to all players. A repeated key changes nothing.
func (a *Admin) Announce(ctx context.Context, me account.Me, in News) ([]game.News, error) {
	reason, err := optional(in.Reason)
	if err != nil {
		return nil, err
	}
	asked := map[string]any{"endsAt": in.EndsAt}
	if text, err := game.CleanText(in.Text, "message", 0, 1000); err == nil {
		asked["text"] = text // as it is stored
	}
	e := Entry{Action: "add_news", Subject: "all players", After: asked, Reason: reason, key: &in.Key}
	if err := a.once(ctx, me, e, func() error {
		return a.game.Announce(ctx, game.News{Text: in.Text, StartsAt: in.StartsAt, EndsAt: in.EndsAt}, func(tx pgx.Tx, n game.News) error {
			e.After = n
			return a.record(ctx, tx, me, e)
		})
	}); err != nil {
		return nil, err
	}
	return a.game.PlannedNews(ctx)
}

// News returns the messages that players see now or later.
func (a *Admin) News(ctx context.Context) ([]game.News, error) { return a.game.PlannedNews(ctx) }

func (a *Admin) RemoveNews(ctx context.Context, me account.Me, id int64, reason string) ([]game.News, error) {
	reason, err := optional(reason)
	if err != nil {
		return nil, err
	}
	if err := a.game.RemoveNews(ctx, id, func(tx pgx.Tx, n game.News) error {
		return a.record(ctx, tx, me, Entry{Action: "remove_news", Subject: "all players", Before: n, Reason: reason})
	}); err != nil {
		return nil, err
	}
	return a.game.PlannedNews(ctx)
}
