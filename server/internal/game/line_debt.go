package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Half now, half later. The carrier belongs to the company from the first day. A payment that is missed
// waits for the next one without any fee, so whoever is away for weeks loses nothing. See the package sim.

var ErrNoDebt = errors.New("there is nothing to pay for this one")

const lineDebt = "line_debt" // a payment is due

// HalfView is what the dealer wants for a model that way.
type HalfView struct {
	Now       sim.Money `json:"now"`
	Payment   sim.Money `json:"payment"` // the last one is smaller
	EveryDays int       `json:"everyDays"`
	Payments  int       `json:"payments"`
	Fee       sim.Money `json:"fee"` // how much more that is in all
}

func halfView(m sim.CarrierModel) HalfView {
	h := m.Half()
	return HalfView{h.Now, h.Payment, sim.HalfDays, sim.HalfPayments, h.Fee}
}

// AdviceView is a friendly word before somebody pays everything too early.
type AdviceView struct {
	Trucks      int    `json:"trucks"` // that the company has
	Weeks       *int   `json:"weeks"`  // real ones, until a company like that is ahead of one with trucks only. Null for not in 16.
	Better      string `json:"better"` // lease, half or trucks
	BetterWeeks *int   `json:"betterWeeks"`
}

// CarrierDealerFor is the dealer as a company sees him: with advice for somebody who has few trucks, and no
// carrier of that kind until now.
func (g *Game) CarrierDealerFor(ctx context.Context, companyID int64) (CarrierDealer, error) {
	d, err := g.CarrierDealer()
	if err != nil {
		return d, err
	}
	var trucks int
	var had []string
	if err := g.db.QueryRow(ctx, `SELECT (SELECT count(*) FROM truck WHERE company_id = $1 AND gone_at IS NULL), (SELECT coalesce(array_agg(DISTINCT line), '{}') FROM carrier WHERE company_id = $1)`, companyID).Scan(&trucks, &had); err != nil {
		return d, err
	}
	hadLine := map[string]bool{}
	for _, line := range had {
		hadLine[line] = true
	}
	weeks := func(n int) *int {
		if n == 0 {
			return nil
		}
		return &n
	}
	for i, o := range d.Models {
		l, err := g.line(o.Line)
		if err != nil || hadLine[o.Line] {
			continue
		}
		m, _ := l.kind.Model(o.ID)
		if a, ok := m.Advice(trucks); ok {
			d.Models[i].Advice = &AdviceView{trucks, weeks(a.Weeks), a.Better, weeks(a.BetterWeeks)}
		}
	}
	return d, nil
}

// debt is what a company still has to pay for a carrier.
type debt struct {
	sim.Debt
	nextAt time.Time
}

// CarrierDebt is that for the page.
type CarrierDebt struct {
	Payment   sim.Money `json:"payment"`
	EveryDays int       `json:"everyDays"`
	NextAt    int64     `json:"nextAt"`
	Left      int       `json:"left"` // payments, with those that are late
	Missed    int       `json:"missed"`
	Open      sim.Money `json:"open"`  // what the late ones cost
	Sum       sim.Money `json:"sum"`   // everything today, without the fee for the time that is left
	Back      sim.Money `json:"back"`  // what the company gets if it sells it today
	Short     sim.Money `json:"short"` // what it is worth less than that sum, 0 for nearly always
	Waits     bool      `json:"waits"` // it does not leave before something is paid
}

func (d debt) view(value *sim.Money) *CarrierDebt {
	v := &CarrierDebt{Payment: d.Payment, EveryDays: sim.HalfDays, NextAt: d.nextAt.UnixMilli(), Left: d.Left, Missed: d.Missed, Open: d.Open(), Sum: d.PayOff(), Waits: d.Waits()}
	if value != nil {
		v.Back, v.Short = max(*value-v.Sum, 0), max(v.Sum-*value, 0)
	}
	return v
}

// debtOf returns what is still to pay for a carrier, or nil.
func debtOf(ctx context.Context, q querier, id int64) (*debt, error) {
	var d debt
	err := q.QueryRow(ctx, `SELECT later, fee, payment, left_over, missed, next_at FROM carrier_debt WHERE carrier_id = $1 AND ended_at IS NULL`, id).Scan(&d.Later, &d.Fee, &d.Payment, &d.Left, &d.Missed, &d.nextAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &d, err
}

// save stores what is left after a payment.
func (d debt) save(ctx context.Context, tx pgx.Tx, id int64, paid sim.Money, at time.Time) error {
	_, err := tx.Exec(ctx, `UPDATE carrier_debt SET left_over = $2, missed = $3, paid = paid + $4, next_at = $5, ended_at = CASE WHEN $2 = 0 THEN $6::timestamptz END WHERE carrier_id = $1`, id, d.Left, d.Missed, int64(paid), d.nextAt, at)
	return err
}

// beginDebt is for somebody who has just paid the first half.
func (g *Game) beginDebt(ctx context.Context, tx pgx.Tx, id int64, h sim.Half) error {
	d := h.Debt()
	next := g.nextPayment(g.now(), sim.HalfDays)
	if _, err := tx.Exec(ctx, `INSERT INTO carrier_debt (carrier_id, later, fee, payment, left_over, next_at) VALUES ($1, $2, $3, $4, $5, $6)`, id, int64(d.Later), int64(d.Fee), int64(d.Payment), d.Left, next); err != nil {
		return err
	}
	return schedule(ctx, tx, next, lineDebt, lineLeasePayload{id, next.UnixMilli()})
}

func paymentFor(l line, c carrier) about {
	return about{carrier: &c.ID, what: l.kind.Usual().Name}
}

// payCarrierDebt takes a payment that is due, together with those that were missed before, as far as the
// company has the money. It returns the company, or 0 if nothing has changed.
func (g *Game) payCarrierDebt(ctx context.Context, tx pgx.Tx, e lineLeasePayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil // it goes on with the lines, see openLines
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM carrier WHERE id = $1`, e.CarrierID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("carrier %d: %w", e.CarrierID, err)
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	d, err := debtOf(ctx, tx, e.CarrierID)
	if err != nil || d == nil || d.nextAt.UnixMilli() != e.At {
		return 0, err // this payment is over
	}
	c, err := readCarrier(ctx, tx, companyID, e.CarrierID)
	if err != nil {
		return 0, err
	}
	l, err := g.lineFor(c.Line, c.Model)
	if err != nil {
		return 0, nil
	}
	cash, err := balance(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	at, didWait := d.nextAt, d.Waits()
	paid := d.Due(cash)
	if paid > 0 {
		if err := bookAll(ctx, tx, companyID, at, "line_payment", paymentFor(l, c), nil, entry{"lines", -paid}); err != nil {
			return 0, err
		}
	}
	d.nextAt = g.nextPayment(at, sim.HalfDays)
	if err := d.save(ctx, tx, c.ID, paid, at); err != nil {
		return 0, err
	}
	if d.Waits() && !didWait {
		if err := g.Tell(ctx, tx, companyID, fmt.Sprintf("%d payments for %s are late, because there was not enough money. Nothing happens to it, and there is no fee. But it does not leave again before you have paid one of them. They cost %s together.", d.Missed, l.nameOf(c), euros(d.Open()))); err != nil {
			return 0, err
		}
	}
	if d.Left == 0 {
		return companyID, nil
	}
	return companyID, schedule(ctx, tx, d.nextAt, lineDebt, lineLeasePayload{c.ID, d.nextAt.UnixMilli()})
}

// PayCarrierOff pays everything that is left for a carrier, or only the payments that are late.
func (g *Game) PayCarrierOff(ctx context.Context, companyID, carrierID int64, onlyMissed bool, price sim.Money, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "pay off carrier", "carrier": carrierID, "onlyMissed": onlyMissed, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return 0, err
		}
		d, err := debtOf(ctx, tx, c.ID)
		if err != nil {
			return 0, err
		}
		if d == nil || onlyMissed && d.Missed == 0 {
			return 0, ErrNoDebt
		}
		sum := d.PayOff()
		if onlyMissed {
			sum = d.Open()
		}
		if price != sum {
			return 0, ErrOtherPrice
		}
		if err := g.spendOn(ctx, tx, companyID, "line_payment", paymentFor(l, c), entry{"lines", -sum}); err != nil {
			return 0, err
		}
		if d.Left -= d.Missed; !onlyMissed {
			d.Left = 0
		}
		d.Missed = 0
		return 0, d.save(ctx, tx, c.ID, sum, g.now())
	})
	return err
}

// settleDebt takes what is still to pay from the price of a carrier that is sold.
func (g *Game) settleDebt(ctx context.Context, tx pgx.Tx, l line, c carrier, value sim.Money) error {
	d, err := debtOf(ctx, tx, c.ID)
	if err != nil || d == nil {
		return err
	}
	sum := d.PayOff()
	if value < sum {
		return Invalid(fmt.Sprintf("it is worth %s, and %s are still to pay for it. Pay a part of that first, then you can sell it", euros(value), euros(sum)))
	}
	if err := bookAll(ctx, tx, c.CompanyID, g.now(), "line_payment", paymentFor(l, c), nil, entry{"lines", -sum}); err != nil {
		return err
	}
	d.Left, d.Missed = 0, 0
	return d.save(ctx, tx, c.ID, sum, g.now())
}

// goOnWithDebts plans the payments again when the server starts. Those that are planned already come twice
// then, and count once.
func goOnWithDebts(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `SELECT carrier_id, next_at FROM carrier_debt WHERE ended_at IS NULL ORDER BY carrier_id`)
	if err != nil {
		return err
	}
	type due struct {
		ID int64
		At time.Time
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[due])
	if err != nil {
		return err
	}
	for _, d := range list {
		if err := schedule(ctx, tx, d.At, lineDebt, lineLeasePayload{d.ID, d.At.UnixMilli()}); err != nil {
			return err
		}
	}
	return nil
}
