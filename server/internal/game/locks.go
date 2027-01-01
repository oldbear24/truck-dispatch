package game

import (
	"context"

	"github.com/jackc/pgx/v5"
)

// lockKind is something that a transaction locks for itself. Whoever needs more than one takes
// them in the order below, and those of the same kind in the order of their ids. As long as all do
// so, two transactions can never wait for each other for ever. A lock that somebody has already may
// be asked for again at any time.
//
// Single loads are not in the list, because nobody waits for one: an open load only changes with
// its market in hand, and a load that is taken with its truck.
//
// The tests of this package look at every statement and fail if somebody takes the locks in
// another order, see lockWatch.
type lockKind int

const (
	lockWorld      lockKind = iota // days and events for everybody
	lockCharacters                 // of the cities, when a season begins
	lockFleetOf                    // which vehicles, people and trailers a company has, see lockFleet
	lockTrip                       // before its truck, because a trip that ends knows only itself
	lockTruck                      // together with its next steps
	lockLinesOf                    // the trains, planes, boats, orders and stored loads of a company, see lockLines
	lockSignsOf                    // for everybody who gives a sign to one of them, see lockSigns
	lockTrafficOn                  // who has which place on a line, of all companies, see lockTraffic
	lockTrailersOf                 // which trailer goes where, see lockTrailers
	lockYard                       // with its tank, see lockYards, lockYardsOf and lockTank
	lockBooks                      // what the yards of a company have earned until now
	lockCity                       // its market, see lockMarket. The only kind of which one trip can need several.
	lockMoney                      // of a company, so that nobody spends the same money twice, see canAfford. Always the last one.
)

func (k lockKind) String() string {
	return []string{"world", "characters", "fleet", "trip", "truck", "lines", "signs", "traffic", "trailers", "yard", "books", "market", "company"}[k]
}

// lockYardsOf locks the yards whose warehouses some loads come from. Most loads come from none.
func lockYardsOf(ctx context.Context, tx pgx.Tx, loads []int64) error {
	var yards []int64
	if err := tx.QueryRow(ctx, `SELECT array_agg(DISTINCT y.id ORDER BY y.id) FROM yard y JOIN freight f ON f.own_for = y.company_id AND f.from_city = y.city_id WHERE f.id = ANY ($1) AND y.left_at IS NULL`, loads).Scan(&yards); err != nil {
		return err
	}
	for _, id := range yards {
		if _, err := tx.Exec(ctx, `SELECT FROM yard WHERE id = $1 FOR NO KEY UPDATE`, id); err != nil {
			return err
		}
	}
	return nil
}
