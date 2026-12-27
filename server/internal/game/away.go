package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Away is what happened to a company while its player was not there. What needs
// a decision is not in it, because that is a question of now.
type Away struct {
	From        int64     `json:"from"`
	Until       int64     `json:"until"`
	Trips       int       `json:"trips"` // that ended
	Late        int       `json:"late"`
	Money       sim.Money `json:"money"`       // by how much the account changed
	FirstVisits []string  `json:"firstVisits"` // cities that no truck had seen before
}

func (a Away) IsEmpty() bool { return a.Trips == 0 && a.Money == 0 }

// Away sums up a time from the finished trips, the ledger and the notebook. An
// arrival counts at its planned time, so after downtime it still belongs to the
// time in which it should have been.
func (g *Game) Away(ctx context.Context, companyID int64, from, until time.Time) (Away, error) {
	a := Away{From: from.UnixMilli(), Until: until.UnixMilli(), FirstVisits: []string{}}
	// One look at everything, or a trip could be there without its money.
	err := pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, finishedTrips+` AND t.arrives_at > $2 AND t.arrives_at <= $3`, companyID, from, until)
		if err != nil {
			return err
		}
		trips, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (TripReport, error) { return g.scanReport(row) })
		if err != nil {
			return err
		}
		a.Trips = len(trips)
		for _, t := range trips {
			if t.Late {
				a.Late++
			}
		}
		var cents int64
		if err := tx.QueryRow(ctx, `SELECT coalesce(sum(e.amount), 0)::bigint FROM money_transaction t
			JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'cash'
			WHERE t.company_id = $1 AND t.at > $2 AND t.at <= $3`, companyID, from, until).Scan(&cents); err != nil {
			return err
		}
		a.Money = sim.Money(cents)
		rows, err = tx.Query(ctx, `SELECT v.city_id FROM city_visit v WHERE v.company_id = $1 AND v.at > $2 AND v.at <= $3 AND v.trip_id IS NOT NULL
			AND NOT EXISTS (SELECT FROM city_visit o WHERE o.company_id = $1 AND o.city_id = v.city_id AND (o.at, o.id) < (v.at, v.id))
			ORDER BY v.at, v.id`, companyID, from, until)
		if err != nil {
			return err
		}
		a.FirstVisits, err = pgx.AppendRows(a.FirstVisits, rows, pgx.RowTo[string])
		return err
	})
	return a, err
}
