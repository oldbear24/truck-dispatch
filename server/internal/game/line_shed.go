package game

import (
	"context"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The customers of an own goods shed have orders that only its company sees, as those of a warehouse in a yard. They
// come beside the market and never take the place of an offer. They are small, pay a bit more, and everything about
// them is pure luck, so nobody learns anything from them.

const lineShed = "line_shed" // the customers look what they have

type lineShedPayload struct {
	LandID int64 `json:"landId"`
	At     int64 `json:"at"` // when it is due, so that an event counts only once
}

// shedOrders is how many of them wait at most on some land, and whether cooled goods can be among them.
func (l *land) shedOrders() (n int, isCooled bool) {
	for _, b := range l.buildings {
		if b.What == sim.GoodsShed {
			n, isCooled = n+b.terms().Orders, isCooled || b.Level >= sim.CooledFrom
		}
	}
	return n, isCooled
}

// nextShedOrders lets them come at some moment. An event from before does not count any more.
func nextShedOrders(ctx context.Context, tx pgx.Tx, landID int64, at time.Time) error {
	if _, err := tx.Exec(ctx, `UPDATE line_land SET orders_at = $2 WHERE id = $1`, landID, at); err != nil {
		return err
	}
	return schedule(ctx, tx, at, lineShed, lineShedPayload{landID, at.UnixMilli()})
}

// bringShedOrders fills up what the customers of the sheds on some land have, and looks again later. It returns the
// company if something is new.
func (g *Game) bringShedOrders(ctx context.Context, tx pgx.Tx, p lineShedPayload) (owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM line_land WHERE id = $1`, p.LandID).Scan(&companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	lands, err := readLands(ctx, tx, `a.id = $1 AND a.left_at IS NULL AND a.orders_at = $2`, p.LandID, time.UnixMilli(p.At))
	if err != nil || len(lands) == 0 {
		return 0, err
	}
	x := lands[0]
	most, isCooled := x.shedOrders()
	if most == 0 {
		return 0, nil
	}
	l, err := g.line(x.line)
	if err != nil {
		return 0, err // the lines are switched off, so it is tried again
	}
	now := g.now()
	next := g.inGameTime(l.kind.ShedEvery())
	b, err := readBooks(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	// Nobody brings anything while the buildings sleep, or to somebody who is away for long.
	if b == nil || b.isAsleep || now.After(b.seen.Add(sim.DispatcherWaits)) {
		return 0, nextShedOrders(ctx, tx, x.id, next)
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM line_order WHERE own_for = $1 AND line = $2 AND from_stop = $3 AND state = 'open' AND expires_at > $4`, companyID, l.id, x.stop, now).Scan(&open); err != nil {
		return 0, err
	}
	first, err := g.lineRoads(ctx, tx, l, x.stop, true)
	if err != nil {
		return 0, err
	}
	last, err := g.lineRoads(ctx, tx, l, l.other(x.stop), false)
	if err != nil {
		return 0, err
	}
	l.kind.Orders = l.kind.Orders.OfShed()
	if !isCooled {
		l.kind.Orders.Goods = slices.DeleteFunc(slices.Clone(l.kind.Orders.Goods), func(c sim.Cargo) bool { return c.Trailer == sim.Reefer })
	}
	luck := g.orderLuck(l, x.stop, now.UnixMilli(), companyID)
	for ; open < most; open++ {
		o, from, to, ok := g.inventLineOrder(luck, l, x.stop, first, last, false)
		if !ok {
			next = now.Add(retryDelay) // the roads are not known yet
			break
		}
		const step = 10 * sim.Euro
		o.Pay = o.Pay * (100 + sim.OwnLoadPercent) / 100 / step * step
		if err := g.addLineOffer(ctx, tx, l, x.stop, o, from, to, false, &companyID, now); err != nil {
			return 0, err
		}
		owner = companyID
	}
	return owner, nextShedOrders(ctx, tx, x.id, next)
}

// endShedOrders takes back what nobody has taken, when the last shed on some land has gone.
func endShedOrders(ctx context.Context, tx pgx.Tx, l *land) error {
	if _, err := tx.Exec(ctx, `DELETE FROM line_order WHERE own_for = $1 AND line = $2 AND from_stop = $3 AND state = 'open'`, l.companyID, l.line, l.stop); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE line_land SET orders_at = NULL WHERE id = $1`, l.id)
	return err
}
