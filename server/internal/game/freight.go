package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrFreightGone      = errors.New("this freight is no longer available")
	ErrFreightElsewhere = errors.New("this freight waits in another city")
	ErrNoMoney          = errors.New("not enough money for an empty trip, take a paid one instead")
)

const (
	marketTick = "market_tick"
	// Each city keeps this many offers open. When some are gone, new ones come
	// a few at a time.
	offersPerCity  = 7
	offersPerTick  = 2
	marketInterval = time.Hour // game time
)

type marketTickPayload struct {
	City string `json:"city"`
}

// openMarkets makes sure that every city has a scheduled market, also cities
// that were added to an existing world.
func (g *Game) openMarkets(ctx context.Context) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT id FROM city c WHERE NOT EXISTS (
			SELECT FROM game_event e WHERE e.kind = $1 AND e.done_at IS NULL AND e.payload->>'city' = c.id) ORDER BY id`, marketTick)
		if err != nil {
			return err
		}
		cities, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		for _, c := range cities {
			if err := schedule(ctx, tx, g.now(), marketTick, marketTickPayload{c}); err != nil {
				return err
			}
		}
		return nil
	})
}

// tickMarket clears expired offers in a city and adds new ones.
func (g *Game) tickMarket(ctx context.Context, tx pgx.Tx, p marketTickPayload) error {
	now := g.now()
	if _, err := tx.Exec(ctx, `DELETE FROM freight WHERE from_city = $1 AND company_id IS NULL AND expires_at <= $2`, p.City, now); err != nil {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE from_city = $1 AND company_id IS NULL`, p.City).Scan(&open); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT id FROM city WHERE id <> $1 ORDER BY id`, p.City)
	if err != nil {
		return err
	}
	cities, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	missing := offersPerCity - open
	if open > 0 {
		missing = min(missing, offersPerTick)
	}
	for missing > 0 && len(cities) > 0 {
		i := g.rng.IntN(len(cities))
		to := cities[i]
		r, err := g.route(ctx, p.City, to)
		if errors.Is(err, routing.ErrNoRoute) {
			// One place without a road must not close the whole market.
			cities = slices.Delete(cities, i, i+1)
			continue
		}
		if err != nil {
			return fmt.Errorf("route for an offer from %s to %s: %w", p.City, to, err)
		}
		o := sim.NewOffer(g.rng, sim.EURules, r.meters, tripWork(r))
		if _, err := tx.Exec(ctx, `INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, p.City, to, o.Cargo, o.Tonnes, int64(o.Reward), r.meters,
			now.Add(g.clock.Real(o.OpenFor)), now.Add(g.clock.Real(o.DueIn))); err != nil {
			return err
		}
		missing--
	}
	return schedule(ctx, tx, now.Add(g.clock.Real(marketInterval)), marketTick, p)
}

// globalSource is the random source of the running program. Unlike a seeded
// one, it may be used by several goroutines.
type globalSource struct{}

func (globalSource) Uint64() uint64 { return rand.Uint64() }

type freightOrder struct {
	id     int64
	from   string
	to     string
	reward sim.Money
	dueAt  time.Time
}

// inSight is a condition for freight that the company in $1 may know about: a
// truck of its own stands in the city or is on its way there. The next load of
// a truck does not count before that trip has started.
const inSight = `from_city IN (
	SELECT k.city_id FROM truck k WHERE k.company_id = $1
	UNION ALL
	SELECT r.to_city FROM truck k JOIN trip t ON t.truck_id = k.id AND t.state = 'active' JOIN route_cache r ON r.id = t.route_id
	WHERE k.company_id = $1)`

// openFreight reads an offer that can still be taken. One that the company
// cannot see counts as gone, so that nobody can find it by trying numbers.
func (g *Game) openFreight(ctx context.Context, q querier, companyID, id int64) (freightOrder, error) {
	f := freightOrder{id: id}
	var reward int64
	err := q.QueryRow(ctx, `SELECT from_city, to_city, reward, due_at FROM freight
		WHERE `+inSight+` AND id = $2 AND company_id IS NULL AND expires_at > $3`, companyID, id, g.now()).Scan(&f.from, &f.to, &reward, &f.dueAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return f, ErrFreightGone
	}
	f.reward = sim.Money(reward)
	return f, err
}

// take removes the offer of a plan from the market, for one company only.
func take(ctx context.Context, tx pgx.Tx, companyID int64, p plan) error {
	tag, err := tx.Exec(ctx, `UPDATE freight SET company_id = $2 WHERE id = $1 AND company_id IS NULL AND expires_at > $3`,
		p.freight.id, companyID, p.ordered)
	if err == nil && tag.RowsAffected() == 0 {
		return ErrFreightGone
	}
	return err
}

// Freight is an offer on the market.
type Freight struct {
	ID        int64     `json:"id"`
	From      string    `json:"from"`
	To        string    `json:"to"`
	Cargo     string    `json:"cargo"`
	Tonnes    int       `json:"tonnes"`
	Reward    sim.Money `json:"reward"`
	Meters    int64     `json:"meters"`
	RouteID   *int64    `json:"routeId"` // null until the route is planned again after a change
	ExpiresAt int64     `json:"expiresAt"`
	DueAt     int64     `json:"dueAt"`
}

// Market returns the open offers that a company may know about.
func (g *Game) Market(ctx context.Context, companyID int64) ([]Freight, error) {
	rows, err := g.db.Query(ctx, `SELECT id, from_city, to_city, cargo, tonnes, reward, meters,
			(SELECT r.id FROM route_cache r WHERE r.from_city = freight.from_city AND r.to_city = freight.to_city AND r.vehicle_class = $3),
			expires_at, due_at
		FROM freight WHERE `+inSight+` AND company_id IS NULL AND expires_at > $2 ORDER BY from_city, reward DESC, id`,
		companyID, g.now(), routing.Artic40)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (f Freight, err error) {
		var expires, due time.Time
		var reward int64
		err = row.Scan(&f.ID, &f.From, &f.To, &f.Cargo, &f.Tonnes, &reward, &f.Meters, &f.RouteID, &expires, &due)
		f.Reward, f.ExpiresAt, f.DueAt = sim.Money(reward), expires.UnixMilli(), due.UnixMilli()
		return f, err
	})
}

// Transaction is one line of a company's bank statement.
type Transaction struct {
	ID      int64          `json:"id"`
	At      int64          `json:"at"`
	Kind    string         `json:"kind"`
	From    *string        `json:"from"` // of the trip, if there is one
	To      *string        `json:"to"`
	Amount  sim.Money      `json:"amount"`
	Balance sim.Money      `json:"balance"` // afterwards
	Parts   map[string]int `json:"parts"`   // by account, positive is a gain
}

type Finance struct {
	Balance      sim.Money     `json:"balance"`
	Transactions []Transaction `json:"transactions"` // newest first
}

const statementLength = 100

// Finance returns a company's balance and its latest transactions.
func (g *Game) Finance(ctx context.Context, companyID int64) (Finance, error) {
	rows, err := g.db.Query(ctx, `
		SELECT * FROM (
			SELECT t.id, t.at, t.kind, r.from_city, r.to_city, c.amount,
				(sum(c.amount) OVER (ORDER BY t.id))::bigint,
				(SELECT json_object_agg(e.account, -e.amount) FROM ledger_entry e WHERE e.transaction_id = t.id AND e.account <> 'cash')
			FROM money_transaction t
			JOIN ledger_entry c ON c.transaction_id = t.id AND c.account = 'cash'
			LEFT JOIN trip p ON p.id = t.trip_id
			LEFT JOIN route_cache r ON r.id = p.route_id
			WHERE t.company_id = $1
		) ORDER BY id DESC LIMIT $2`, companyID, statementLength)
	if err != nil {
		return Finance{}, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (t Transaction, err error) {
		var at time.Time
		var amount, after int64
		err = row.Scan(&t.ID, &at, &t.Kind, &t.From, &t.To, &amount, &after, &t.Parts)
		t.At, t.Amount, t.Balance = at.UnixMilli(), sim.Money(amount), sim.Money(after)
		return t, err
	})
	f := Finance{Transactions: list}
	if len(list) > 0 {
		f.Balance = list[0].Balance
	}
	return f, err
}
