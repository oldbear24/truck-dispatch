package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type entry struct {
	account string
	gain    sim.Money // positive makes the company richer
}

// book records one money transaction. The cash account takes the total and
// every other account the opposite of its part.
func book(ctx context.Context, tx pgx.Tx, companyID int64, at time.Time, kind string, tripID *int64, entries ...entry) error {
	return bookFor(ctx, tx, companyID, at, kind, tripID, nil, entries...)
}

// bookFor also tells the player a reason. Corrections always have one.
func bookFor(ctx context.Context, tx pgx.Tx, companyID int64, at time.Time, kind string, tripID *int64, reason *string, entries ...entry) error {
	return bookAll(ctx, tx, companyID, at, kind, about{trip: tripID}, reason, entries...)
}

// bookVehicle is for money that is about a vehicle and not about a trip.
func bookVehicle(ctx context.Context, tx pgx.Tx, companyID int64, at time.Time, kind string, truckID *int64, reason *string, entries ...entry) error {
	return bookAll(ctx, tx, companyID, at, kind, about{truck: truckID}, reason, entries...)
}

// about says what money is about. Only one of the ids is set, or none.
type about struct {
	trip, truck, trailer, yard *int64

	carrier, order *int64 // of a line
	land           *int64 // at a stop of a line

	what string // in a yard or on land, empty for everything else
}

func bookAll(ctx context.Context, tx pgx.Tx, companyID int64, at time.Time, kind string, a about, reason *string, entries ...entry) error {
	var id int64
	if err := tx.QueryRow(ctx, `INSERT INTO money_transaction (company_id, at, kind, trip_id, truck_id, trailer_id, reason, yard_id, what, carrier_id, line_order, land_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, nullif($9, ''), $10, $11, $12) RETURNING id`,
		companyID, at, kind, a.trip, a.truck, a.trailer, reason, a.yard, a.what, a.carrier, a.order, a.land).Scan(&id); err != nil {
		return err
	}
	var total sim.Money
	for _, e := range entries {
		total += e.gain
		if _, err := tx.Exec(ctx, `INSERT INTO ledger_entry VALUES ($1, $2, $3)`, id, e.account, int64(-e.gain)); err != nil {
			return err
		}
	}
	_, err := tx.Exec(ctx, `INSERT INTO ledger_entry VALUES ($1, 'cash', $2)`, id, int64(total))
	return err
}

// Balance returns what a company has in the bank.
func (g *Game) Balance(ctx context.Context, companyID int64) (sim.Money, error) {
	return balance(ctx, g.db, companyID)
}

func balance(ctx context.Context, q querier, companyID int64) (sim.Money, error) {
	var cents int64
	err := q.QueryRow(ctx, `SELECT coalesce(sum(e.amount), 0)::bigint FROM money_transaction t
		JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'cash' WHERE t.company_id = $1`, companyID).Scan(&cents)
	return sim.Money(cents), err
}
