package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Hired trucks that go by themselves: to the stop as soon as somebody takes an order, and on to the
// customers as soon as the loads are at the goal. Both cost the same as a click at that moment, and take
// as long.

const lineGoOn = "line_go_on" // tries again to pay for the trucks that wait for money

type lineGoOnPayload struct {
	CompanyID int64 `json:"companyId"`
}

const mostOrdersAtOnce = 20

// hireLoads lets somebody else bring some loads on, from the moment that it gets, and returns what that
// costs. Nobody has paid yet. The caller has locked the lines.
func (g *Game) hireLoads(ctx context.Context, tx pgx.Tx, companyID int64, loads []lineLoad, now time.Time) (sum sim.Money, err error) {
	own, err := g.officesOf(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	saved := map[int64]sim.Money{}
	orders := map[int64]lineOrder{}
	for _, l := range loads {
		o, ok := orders[l.OrderID]
		if !ok {
			if o, err = readLineOrder(ctx, tx, companyID, l.OrderID); errors.Is(err, ErrOrderOver) {
				return 0, ErrLoadNotHere
			} else if err != nil {
				return 0, err
			}
			orders[l.OrderID] = o
		}
		if o.State != "taken" || !l.waits() && !l.isElsewhere() {
			return 0, ErrLoadNotHere
		}
		on := l.leg()
		state := "far_hired"
		if on == firstLeg {
			state = "hired"
		}
		fee, takes, _, saves := g.hireFor(own, o, on)
		sum += fee
		saved[own.at(o, on).land] += saves
		at := now.Add(takes).Truncate(time.Millisecond)
		if _, err := tx.Exec(ctx, `UPDATE line_load SET state = $2, arrives_at = $3, stop = NULL, waits_for = NULL WHERE id = $1`, l.ID, state, at); err != nil {
			return 0, err
		}
		if err := schedule(ctx, tx, at, lineTruck, lineTruckPayload{l.ID, at.UnixMilli()}); err != nil {
			return 0, err
		}
	}
	if err := noteSavings(ctx, tx, saved, now); err != nil {
		return 0, err
	}
	return sum, keepFromTrucks(ctx, tx, companyID, loads)
}

// leg is the part of its way that a load has before it now.
func (l lineLoad) leg() legOf {
	switch {
	case l.isElsewhere():
		return elseLeg
	case l.State == "far":
		return lastLeg
	}
	return firstLeg
}

func hiredFor(loads []lineLoad) about {
	return about{order: &loads[0].OrderID, what: fmt.Sprintf("%d loads", len(loads))}
}

func checkOrders(ids []int64) ([]int64, error) {
	sorted := slices.Sorted(slices.Values(ids))
	if len(ids) == 0 || len(ids) > mostOrdersAtOnce || len(slices.Compact(slices.Clone(sorted))) != len(ids) {
		return nil, Invalid(fmt.Sprintf("choose 1 to %d orders, and each only once", mostOrdersAtOnce))
	}
	return sorted, nil
}

// TakeQuote is what taking some orders costs at once.
type TakeQuote struct {
	Price     sim.Money `json:"price"`     // of the hired trucks
	ArrivesAt *int64    `json:"arrivesAt"` // the last of them is at the stop, null without any
}

// QuoteTake says what it costs to take some orders, if hired trucks leave at the same moment.
func (g *Game) QuoteTake(ctx context.Context, companyID int64, ids []int64, hires bool) (v TakeQuote, err error) {
	if !g.HasLines() {
		return v, ErrNotFound
	}
	if ids, err = checkOrders(ids); err != nil || !hires {
		return v, err
	}
	own, err := g.officesOf(ctx, g.db, companyID)
	if err != nil {
		return v, err
	}
	rows, err := g.db.Query(ctx, `SELECT line, from_stop, loads, first_meters, first_ms FROM line_order WHERE id = ANY ($1) AND state = 'open' AND expires_at > $2 AND (own_for IS NULL OR own_for = $3)`, ids, g.now(), companyID)
	if err != nil {
		return v, err
	}
	var o lineOrder
	n := 0
	var last time.Time
	if _, err := pgx.ForEachRow(rows, []any{&o.Line, &o.FromStop, &o.Loads, &o.FirstMeters, &o.FirstMs}, func() error {
		price, takes, _, _ := g.hireFor(own, o, firstLeg)
		v.Price += price * sim.Money(o.Loads)
		if at := g.now().Add(takes); at.After(last) {
			last = at
		}
		n++
		return nil
	}); err != nil {
		return v, err
	}
	if n != len(ids) {
		return v, ErrOrderGone
	}
	v.ArrivesAt = milli(&last)
	return v, nil
}

// TakeLineOrders takes some orders for one company only, all or none. Hired trucks can bring their loads
// to the stop at once, and the price is what they cost together.
func (g *Game) TakeLineOrders(ctx context.Context, companyID int64, ids []int64, hires bool, price sim.Money, key string) error {
	sorted, err := checkOrders(ids)
	if err != nil {
		return err
	}
	_, err = g.onLines(ctx, companyID, key, map[string]any{"do": "take line orders", "orders": ids, "hire": hires, "price": price}, func(tx pgx.Tx) (int64, error) {
		now := g.now()
		for _, id := range sorted {
			if err := g.takeLineOrder(ctx, tx, companyID, id, hires, now); err != nil {
				return 0, err
			}
		}
		if !hires {
			if price != 0 {
				return 0, ErrOtherPrice
			}
			return 0, nil
		}
		loads, err := readLineLoads(ctx, tx, `l.order_id = ANY ($1)`, sorted)
		if err != nil {
			return 0, err
		}
		sum, err := g.hireLoads(ctx, tx, companyID, loads, now)
		if err != nil {
			return 0, err
		}
		if sum != price {
			return 0, ErrOtherPrice
		}
		return 0, g.spendOn(ctx, tx, companyID, "hired_truck", hiredFor(loads), entry{"lines", -sum})
	})
	if err == nil {
		g.tellLines(0) // they are gone for all others
	}
	return err
}

// bringOn sends trucks for loads that have just come to the goal, or have waited there for the money. It
// takes as many whole orders as there is money for, and the others wait.
func (g *Game) bringOn(ctx context.Context, tx pgx.Tx, companyID int64, loads []lineLoad, now time.Time) error {
	loads = slices.DeleteFunc(slices.Clone(loads), func(l lineLoad) bool { return l.State != "far" && !l.isElsewhere() || l.State == "far" && !l.waits() })
	byOrder := map[int64][]lineLoad{}
	var orders []int64
	for _, l := range loads {
		if byOrder[l.OrderID] == nil {
			orders = append(orders, l.OrderID)
		}
		byOrder[l.OrderID] = append(byOrder[l.OrderID], l)
	}
	if len(orders) == 0 {
		return nil
	}
	cash, err := balance(ctx, tx, companyID)
	if err != nil {
		return err
	}
	own, err := g.officesOf(ctx, tx, companyID)
	if err != nil {
		return err
	}
	var goes []lineLoad
	var waits []int64
	for _, id := range orders {
		o, err := readLineOrder(ctx, tx, companyID, id)
		if err != nil {
			return err
		}
		var costs sim.Money
		for _, l := range byOrder[id] {
			fee, _, _, _ := g.hireFor(own, o, l.leg())
			costs += fee
		}
		if costs <= cash {
			cash, goes = cash-costs, append(goes, byOrder[id]...)
			continue
		}
		for _, l := range byOrder[id] {
			waits = append(waits, l.ID)
		}
	}
	if len(waits) > 0 {
		if _, err := tx.Exec(ctx, `UPDATE line_load SET waits_for = 'money' WHERE id = ANY ($1)`, waits); err != nil {
			return err
		}
		if err := g.tryAgain(ctx, tx, companyID); err != nil {
			return err
		}
	}
	if len(goes) == 0 {
		return nil
	}
	sum, err := g.hireLoads(ctx, tx, companyID, goes, now)
	if err != nil {
		return err
	}
	return bookAll(ctx, tx, companyID, now, "hired_truck", hiredFor(goes), nil, entry{"lines", -sum})
}

// toBringOn is what hired trucks will cost that come by themselves: for loads on a trip that is not over yet, and for
// those that wait at the goal for the money.
func (g *Game) toBringOn(ctx context.Context, q querier, companyID int64) (sum sim.Money, err error) {
	if !g.HasLines() {
		return 0, nil
	}
	loads, err := readLineLoads(ctx, q, `EXISTS (SELECT FROM line_order o WHERE o.id = l.order_id AND o.company_id = $1 AND o.state = 'taken')
		AND (l.waits_for IS NOT NULL OR EXISTS (SELECT FROM carrier_trip t WHERE t.id = l.trip_id AND t.state IN ('planned', 'underway') AND t.goes_on))`, companyID)
	if err != nil || len(loads) == 0 {
		return 0, err
	}
	own, err := g.officesOf(ctx, q, companyID)
	if err != nil {
		return 0, err
	}
	orders := map[int64]lineOrder{}
	for _, l := range loads {
		o, ok := orders[l.OrderID]
		if !ok {
			if o, err = readLineOrder(ctx, q, companyID, l.OrderID); err != nil {
				return 0, err
			}
			orders[l.OrderID] = o
		}
		on := lastLeg
		if l.isElsewhere() {
			on = elseLeg
		}
		price, _, _, _ := g.hireFor(own, o, on)
		sum += price
	}
	return sum, nil
}

// tryAgain plans the next look at loads that wait for money, if nobody has planned one.
func (g *Game) tryAgain(ctx context.Context, tx pgx.Tx, companyID int64) error {
	_, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $1, $2, $3::jsonb
		WHERE NOT EXISTS (SELECT FROM game_event WHERE done_at IS NULL AND kind = $2 AND payload = $3::jsonb AND run_at > $4)`, g.now().Add(g.clock.Real(time.Hour)), lineGoOn, lineGoOnPayload{companyID}, g.now())
	return err
}

// goOnLater is such a look. It returns the company, or 0 if nothing waits any more.
func (g *Game) goOnLater(ctx context.Context, tx pgx.Tx, p lineGoOnPayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil // it goes on with the lines, see openLines
	}
	if err := lockFleet(ctx, tx, p.CompanyID); err != nil { // nobody may count on the same money
		return 0, err
	}
	if err := lockLines(ctx, tx, p.CompanyID); err != nil {
		return 0, err
	}
	loads, err := readLineLoads(ctx, tx, `l.waits_for IS NOT NULL AND l.state IN ('far', 'stored') AND EXISTS (SELECT FROM line_order o WHERE o.id = l.order_id AND o.company_id = $1 AND o.state = 'taken')`, p.CompanyID)
	if err != nil || len(loads) == 0 {
		return 0, err
	}
	if slices.ContainsFunc(loads, func(l lineLoad) bool { return l.IsTaken }) { // by an own truck that can still be told to do something else
		if err := g.tryAgain(ctx, tx, p.CompanyID); err != nil {
			return 0, err
		}
	}
	return p.CompanyID, g.bringOn(ctx, tx, p.CompanyID, loads, g.now())
}

// goOnWithWaiting plans these looks again when the server starts.
func (g *Game) goOnWithWaiting(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `SELECT DISTINCT o.company_id FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.waits_for IS NOT NULL AND o.state = 'taken'`)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range list {
		if err := g.tryAgain(ctx, tx, id); err != nil {
			return err
		}
	}
	return nil
}

// GoOnPlan is what hired trucks will cost at the goal of a trip, if they go on by themselves.
type GoOnPlan struct {
	IsOn  bool      `json:"isOn"`
	Loads int       `json:"loads"`
	Price sim.Money `json:"price"` // paid at the goal, and not a part of the cost of the trip
}
