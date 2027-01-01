package game

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Wagons of a company on its railway, see the package sim. Nobody has to choose them: each trip takes those
// that stand free at its stop, and rents the rest.

// WagonView is everything about one kind for a company.
type WagonView struct {
	Kind      sim.WagonKind  `json:"kind"`
	Price     sim.Money      `json:"price"`
	Saves     sim.Money      `json:"saves"`     // with each trip with a load on it
	PaysAfter int            `json:"paysAfter"` // trips, until it has paid for itself
	PaysMs    int64          `json:"paysMs"`    // the same in real time, for one that is used on every trip
	Useful    int            `json:"useful"`    // so many of this kind could go along at once with all trains of the company. More rarely help.
	Most      int            `json:"most"`      // that the company can still buy
	Here      map[string]int `json:"here"`      // own ones that stand free at each stop
	Away      int            `json:"away"`      // on a trip, or planned for one
	Worth     sim.Money      `json:"worth"`     // of the one that the dealer would take next, 0 without any
}

// WagonPlan is one kind on a trip.
type WagonPlan struct {
	Kind   sim.WagonKind `json:"kind"`
	Own    int           `json:"own"`
	Rented int           `json:"rented"`
	Saves  sim.Money     `json:"saves"` // that is in the cost of the trip already
}

// BalancePlan is how the loads of a plane stand, both in percent.
type BalancePlan struct {
	Shift      int `json:"shift"`      // more than 0 for too much weight in the front
	MoreEnergy int `json:"moreEnergy"` // compared with the best order
}

// wagonsFor says which wagons some loads take, for how many of each kind. It changes nothing.
func wagonsFor(ctx context.Context, q querier, companyID int64, l line, stop string, needs map[sim.WagonKind]int) (list []WagonPlan, err error) {
	if l.kind.ID != sim.Train.ID {
		return nil, nil
	}
	free := map[sim.WagonKind]int{}
	rows, err := q.Query(ctx, `SELECT kind, count(*)::int FROM line_wagon WHERE company_id = $1 AND line = $2 AND stop = $3 AND trip_id IS NULL AND gone_at IS NULL GROUP BY kind`, companyID, l.id, stop)
	if err != nil {
		return nil, err
	}
	var kind sim.WagonKind
	var n int
	if _, err := pgx.ForEachRow(rows, []any{&kind, &n}, func() error { free[kind] = n; return nil }); err != nil {
		return nil, err
	}
	list = []WagonPlan{}
	for _, w := range sim.Wagons {
		if n := needs[w.Kind]; n > 0 {
			own := min(n, free[w.Kind])
			list = append(list, WagonPlan{w.Kind, own, n - own, w.Saves * sim.Money(own)})
		}
	}
	return list, nil
}

// wagonsOn are those of a trip that is planned or on its way: the own ones, and a rented one for each other
// load.
func wagonsOn(ctx context.Context, q querier, l line, t carrierTrip) ([]WagonPlan, error) {
	if l.kind.ID != sim.Train.ID {
		return nil, nil
	}
	own, loads := map[sim.WagonKind]int{}, map[sim.WagonKind]int{}
	rows, err := q.Query(ctx, `SELECT kind, count(*)::int, '' FROM line_wagon WHERE trip_id = $1 GROUP BY kind
		UNION ALL SELECT '', count(*)::int, o.cargo FROM line_load x JOIN line_order o ON o.id = x.order_id WHERE x.trip_id = $1 GROUP BY o.cargo`, t.id)
	if err != nil {
		return nil, err
	}
	var kind sim.WagonKind
	var n int
	var cargo string
	if _, err := pgx.ForEachRow(rows, []any{&kind, &n, &cargo}, func() error {
		if cargo == "" {
			own[kind] = n
		} else {
			loads[sim.WagonFor(sim.CargoByID(cargo))] += n
		}
		return nil
	}); err != nil {
		return nil, err
	}
	list := []WagonPlan{}
	for _, w := range sim.Wagons {
		if own[w.Kind]+loads[w.Kind] > 0 { // a load that came too late has left its own wagon empty
			list = append(list, WagonPlan{w.Kind, own[w.Kind], max(loads[w.Kind]-own[w.Kind], 0), w.Saves * sim.Money(own[w.Kind])})
		}
	}
	return list, nil
}

// takeWagons keeps the own ones for a trip that somebody has just planned. The caller has locked the lines.
func takeWagons(ctx context.Context, tx pgx.Tx, companyID int64, l line, stop string, tripID int64, list []WagonPlan) error {
	for _, w := range list {
		if w.Own == 0 {
			continue
		}
		tag, err := tx.Exec(ctx, `UPDATE line_wagon SET trip_id = $5 WHERE id IN (SELECT id FROM line_wagon WHERE company_id = $1 AND line = $2 AND stop = $3 AND kind = $4 AND trip_id IS NULL AND gone_at IS NULL ORDER BY id LIMIT $6)`,
			companyID, l.id, stop, w.Kind, tripID, w.Own)
		if err != nil {
			return err
		}
		if int(tag.RowsAffected()) != w.Own {
			return fmt.Errorf("trip %d: %d of %d %s wagons", tripID, tag.RowsAffected(), w.Own, w.Kind)
		}
	}
	return nil
}

// leaveWagons lets those of a trip stand free at a stop.
func leaveWagons(ctx context.Context, tx pgx.Tx, tripID int64, stop string) error {
	_, err := tx.Exec(ctx, `UPDATE line_wagon SET trip_id = NULL, stop = $2 WHERE trip_id = $1`, tripID, stop)
	return err
}

// wagonViews returns all kinds for the page of a line, or nil for one without wagons.
func (g *Game) wagonViews(ctx context.Context, q querier, companyID int64, l line) ([]WagonView, error) {
	if l.kind.ID != sim.Train.ID {
		return nil, nil
	}
	rows, err := q.Query(ctx, `SELECT kind, stop, trip_id IS NOT NULL, paid, since FROM line_wagon WHERE company_id = $1 AND line = $2 AND gone_at IS NULL ORDER BY id`, companyID, l.id)
	if err != nil {
		return nil, err
	}
	list, all, useful := []WagonView{}, 0, 0
	for _, w := range sim.Wagons {
		list = append(list, WagonView{Kind: w.Kind, Price: w.Price, Saves: w.Saves, PaysAfter: w.PaysAfter(), PaysMs: g.clock.Real(w.PaysWithin()).Milliseconds(), Here: map[string]int{l.stops[0]: 0, l.stops[1]: 0}})
	}
	var kind sim.WagonKind
	var stop string
	var isAway bool
	var paid sim.Money
	var since time.Time
	if _, err := pgx.ForEachRow(rows, []any{&kind, &stop, &isAway, &paid, &since}, func() error {
		i := slices.IndexFunc(list, func(v WagonView) bool { return v.Kind == kind })
		if all++; isAway {
			list[i].Away++
			return nil
		}
		if list[i].Here[stop]++; list[i].Worth == 0 {
			list[i].Worth = sim.Wagons[i].Value(paid, g.ageOf(since))
		}
		return nil
	}); err != nil {
		return nil, err
	}
	trains, err := q.Query(ctx, `SELECT model FROM carrier WHERE company_id = $1 AND line = $2 AND gone_at IS NULL`, companyID, l.id)
	if err != nil {
		return nil, err
	}
	var model string
	if _, err := pgx.ForEachRow(trains, []any{&model}, func() error {
		m, _ := l.kind.Model(model)
		useful += m.MaxLoads
		return nil
	}); err != nil {
		return nil, err
	}
	for i := range list {
		list[i].Most, list[i].Useful = max(sim.MostWagons-all, 0), useful
	}
	return list, nil
}

func (g *Game) ageOf(since time.Time) time.Duration {
	return g.clock.Game(g.now()).Sub(g.clock.Game(since))
}

// wagonOrder checks what somebody wants to buy or to sell.
func (g *Game) wagonOrder(lineID string, kind sim.WagonKind, stop string, count int) (l line, w sim.Wagon, err error) {
	if l, err = g.line(lineID); err != nil {
		return l, w, err
	}
	w, ok := sim.WagonByKind(kind)
	if !ok || l.kind.ID != sim.Train.ID || !slices.Contains(l.stops[:], stop) {
		return l, w, Invalid("choose a kind of wagon and one of the two stops from the list")
	}
	if count < 1 || count > sim.MostWagons {
		return l, w, Invalid("choose at least one wagon")
	}
	return l, w, nil
}

func someWagons(count int, kind sim.WagonKind) about {
	if count == 1 {
		return about{what: fmt.Sprintf("1 %s wagon", kind)}
	}
	return about{what: fmt.Sprintf("%d %s wagons", count, kind)}
}

// BuyWagons buys some of a kind, which stand at a stop then. The price is that of all of them.
func (g *Game) BuyWagons(ctx context.Context, companyID int64, lineID string, kind sim.WagonKind, stop string, count int, price sim.Money, key string) error {
	l, w, err := g.wagonOrder(lineID, kind, stop, count)
	if err != nil {
		return err
	}
	_, err = g.onLines(ctx, companyID, key, map[string]any{"do": "buy wagons", "line": lineID, "kind": kind, "stop": stop, "count": count, "price": price}, func(tx pgx.Tx) (int64, error) {
		if price != w.Price*sim.Money(count) {
			return 0, ErrOtherPrice
		}
		var has int
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM line_wagon WHERE company_id = $1 AND line = $2 AND gone_at IS NULL`, companyID, l.id).Scan(&has); err != nil {
			return 0, err
		}
		if has+count > sim.MostWagons {
			return 0, Invalid(fmt.Sprintf("there is only room for %d wagons of your own on this line, and you have %d", sim.MostWagons, has))
		}
		if _, err := tx.Exec(ctx, `INSERT INTO line_wagon (company_id, line, kind, stop, paid, since) SELECT $1, $2, $3, $4, $5, $6 FROM generate_series(1, $7)`, companyID, l.id, kind, stop, int64(w.Price), g.now(), count); err != nil {
			return 0, err
		}
		return 0, g.spendOn(ctx, tx, companyID, "wagons", someWagons(count, kind), entry{"lines", -price})
	})
	return err
}

// soldWagons are those that the dealer would take, the oldest first, and what he pays for them.
func (g *Game) soldWagons(ctx context.Context, q querier, companyID int64, l line, w sim.Wagon, stop string, count int) (ids []int64, price sim.Money, err error) {
	rows, err := q.Query(ctx, `SELECT id, paid, since FROM line_wagon WHERE company_id = $1 AND line = $2 AND kind = $3 AND stop = $4 AND trip_id IS NULL AND gone_at IS NULL ORDER BY id LIMIT $5`, companyID, l.id, w.Kind, stop, count)
	if err != nil {
		return nil, 0, err
	}
	var id int64
	var paid sim.Money
	var since time.Time
	if _, err := pgx.ForEachRow(rows, []any{&id, &paid, &since}, func() error {
		ids, price = append(ids, id), price+w.Value(paid, g.ageOf(since))
		return nil
	}); err != nil {
		return nil, 0, err
	}
	if len(ids) < count {
		return nil, 0, Invalid(fmt.Sprintf("only %d of them stand free there", len(ids)))
	}
	return ids, price, nil
}

// QuoteWagonSale says what the dealer pays for some wagons.
func (g *Game) QuoteWagonSale(ctx context.Context, companyID int64, lineID string, kind sim.WagonKind, stop string, count int) (sim.Money, error) {
	l, w, err := g.wagonOrder(lineID, kind, stop, count)
	if err != nil {
		return 0, err
	}
	_, price, err := g.soldWagons(ctx, g.db, companyID, l, w, stop, count)
	return price, err
}

// SellWagons gives some that stand free at a stop to the dealer.
func (g *Game) SellWagons(ctx context.Context, companyID int64, lineID string, kind sim.WagonKind, stop string, count int, price sim.Money, key string) error {
	l, w, err := g.wagonOrder(lineID, kind, stop, count)
	if err != nil {
		return err
	}
	_, err = g.onLines(ctx, companyID, key, map[string]any{"do": "sell wagons", "line": lineID, "kind": kind, "stop": stop, "count": count, "price": price}, func(tx pgx.Tx) (int64, error) {
		ids, pays, err := g.soldWagons(ctx, tx, companyID, l, w, stop, count)
		if err != nil {
			return 0, err
		}
		if price != pays {
			return 0, ErrOtherPrice
		}
		if _, err := tx.Exec(ctx, `UPDATE line_wagon SET gone_at = $2 WHERE id = ANY ($1)`, ids, g.now()); err != nil {
			return 0, err
		}
		return 0, bookAll(ctx, tx, companyID, g.now(), "sale", someWagons(count, kind), nil, entry{"lines", pays})
	})
	return err
}
