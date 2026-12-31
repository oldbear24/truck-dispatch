package game

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// FeeReason is why it costs so much to give a load back.
type FeeReason string

const (
	FeeFirst FeeReason = "first" // the company has given nothing back in the last real day
	FeeLater FeeReason = "later" // it has, or another load goes back together with this one
	FeeOld   FeeReason = "old"   // agreed before version 0.21.0, so it stays
)

// LoadFee is what giving one load back costs.
type LoadFee struct {
	FreightID int64     `json:"freightId"`
	Fee       sim.Money `json:"fee"`
	Why       FeeReason `json:"why"`
}

// Fees is the price for all loads that go back together, and how it is made up.
type Fees struct {
	Loads   []LoadFee `json:"cancelFees"`
	FallsAt *int64    `json:"feeFallsAt"` // when the first of them costs less again, if nothing goes back until then. Null if it does not cost more now.

	sum sim.Money
}

// returned is a load that could go back.
type returned struct {
	freight int64
	agreed  sim.Money // for a load from an older version
	isOld   bool
}

func returnedOf(loads []booked) (list []returned) {
	for _, l := range loads {
		if !l.isEmpty() { // an empty drive is free
			list = append(list, returned{l.ID, l.Fee, l.OldFee})
		}
	}
	return list
}

// feesFor is the only place that knows the price. The loads go back in their order, and each one
// counts for those after it. To let all loads of one click count as one, take the line with "again
// = true" away.
func (g *Game) feesFor(loads []returned, last *time.Time) Fees {
	f := Fees{Loads: []LoadFee{}}
	again := last != nil && last.Add(sim.CancelFeeFalls).After(g.now())
	for _, l := range loads {
		fee := LoadFee{l.freight, sim.CancelFee, FeeFirst}
		switch {
		case l.isOld:
			fee.Fee, fee.Why = l.agreed, FeeOld
		case again:
			if fee.Fee, fee.Why = g.laterFee, FeeLater; f.FallsAt == nil && f.sum == 0 {
				f.FallsAt = new(last.Add(sim.CancelFeeFalls).UnixMilli())
			}
		}
		if fee.Fee > 0 {
			again = true
		}
		f.Loads, f.sum = append(f.Loads, fee), f.sum+fee.Fee
	}
	return f
}

// lastGivenBack reads when a company has paid such a fee. To change something, lock the company
// before, or two trucks would both have the first load.
func lastGivenBack(ctx context.Context, q querier, companyID int64) (at *time.Time, err error) {
	err = q.QueryRow(ctx, `SELECT gave_back_at FROM company WHERE id = $1`, companyID).Scan(&at)
	return at, err
}

// lockFees comes before anybody works out the price of loads that really go back.
func lockFees(ctx context.Context, tx pgx.Tx, companyID int64, loads []returned) error {
	var ids []int64
	for _, l := range loads {
		ids = append(ids, l.freight)
	}
	if err := lockYardsOf(ctx, tx, ids); err != nil { // see dropOwnLoads, which needs them later
		return err
	}
	return holdCompany(ctx, tx, companyID)
}

// feeFalls is the event of a company whose loads cost less again. Its pages get the new prices.
const feeFalls = "fee_falls"

type feeFallsPayload struct {
	CompanyID int64 `json:"companyId"`
}

// payFees books the price for loads that go back. The caller has locked the company.
func (g *Game) payFees(ctx context.Context, tx pgx.Tx, companyID, truckID int64, fee sim.Money, now time.Time) error {
	if fee == 0 {
		return nil
	}
	if err := bookVehicle(ctx, tx, companyID, now, "cancel_fee", &truckID, nil, entry{"cancel_fees", -fee}); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE company SET gave_back_at = $2 WHERE id = $1`, companyID, now); err != nil {
		return err
	}
	if g.laterFee == sim.CancelFee {
		return nil
	}
	return schedule(ctx, tx, now.Add(sim.CancelFeeFalls), feeFalls, feeFallsPayload{companyID})
}

// feesChanged does so after a command. The price itself is safe, so a failure is no reason to say
// that the command has failed.
func (g *Game) feesChanged(ctx context.Context, companyID int64, paid sim.Money) {
	if paid == 0 {
		return
	}
	if err := g.tellFees(ctx, companyID); err != nil && ctx.Err() == nil {
		slog.Warn("tell the new price of giving loads back", "error", err)
	}
}

// tellFees sends all vehicles of a company again that have next loads, because their price has
// changed.
func (g *Game) tellFees(ctx context.Context, companyID int64) error {
	return g.sendNextLoads(ctx, `k.company_id = $1`, companyID)
}
