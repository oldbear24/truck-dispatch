package game

import (
	"context"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Goal is one of the first things that a new player tries. They lead through
// the game without a tutorial, and there is no reward besides the tick.
type Goal struct {
	ID  string `json:"id"`
	Now int64  `json:"now"` // never more than Of, which means that it is done
	Of  int64  `json:"of"`
}

const (
	firstCities   = 3
	firstEarnings = 2_000 * sim.Euro
)

// firstGoals say in SQL how far company $1 has come. Everything counts from
// what has happened and is never undone, so a goal that was reached stays
// reached, and nothing has to be stored.
var firstGoals = []struct {
	id, now string
	of      int64
}{
	{"delivery", `SELECT count(*) FROM trip t JOIN truck k ON k.id = t.truck_id
		WHERE k.company_id = $1 AND t.state = 'done' AND t.freight_id IS NOT NULL`, 1},
	{"other_city", `SELECT count(*) FROM trip t JOIN truck k ON k.id = t.truck_id
		WHERE k.company_id = $1 AND t.state = 'done' AND t.freight_id IS NOT NULL AND t.from_city <> t.to_city`, 1},
	{"next_load", `SELECT count(*) FROM booking b JOIN truck k ON k.id = b.truck_id
		WHERE k.company_id = $1 AND b.state = 'started' AND NOT b.by_dispatcher`, 1},
	{"cities", `SELECT count(DISTINCT v.city_id) FROM city_visit v JOIN company c ON c.id = v.company_id
		WHERE v.company_id = $1 AND v.city_id <> c.home_city`, firstCities},
	{"earnings", `SELECT coalesce(sum(e.amount), 0) FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'cash'
		WHERE t.company_id = $1 AND t.kind = 'freight'`, int64(firstEarnings)},
	// Those that are gone again stay in their tables.
	{"vehicle", `SELECT count(*) FROM truck WHERE company_id = $1 AND NOT is_inherited`, 1},
	{"driver", `SELECT count(*) FROM driver WHERE company_id = $1 AND can_leave`, 1},
}

// Goals returns the first goals in their order, and how far a company has come.
func (g *Game) Goals(ctx context.Context, companyID int64) ([]Goal, error) {
	query := "SELECT "
	goals, into := make([]Goal, len(firstGoals)), make([]any, len(firstGoals))
	for i, f := range firstGoals {
		if i > 0 {
			query += ", "
		}
		query += "(" + f.now + ")::bigint"
		goals[i] = Goal{ID: f.id, Of: f.of}
		into[i] = &goals[i].Now
	}
	if err := g.db.QueryRow(ctx, query, companyID).Scan(into...); err != nil {
		return nil, err
	}
	for i := range goals {
		goals[i].Now = min(goals[i].Now, goals[i].Of)
	}
	return goals, nil
}
