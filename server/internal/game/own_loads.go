package game

import (
	"context"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The customers of a warehouse have loads that only its company sees. They come on top of
// the market of the city and count nowhere there, not in the number of its offers, not in
// the notebook, and nobody else ever hears of them.
//
// What they are says nothing about the city: every destination and every usual cargo is as
// likely as the next one, and they pay the same everywhere. See sim.PickOwnLoad.

const ownLoads = "own_loads" // the customers of a yard look what they have

type ownLoadsPayload struct {
	YardID int64 `json:"yardId"`
	At     int64 `json:"at"` // when it is due, so that an event counts only once
}

// ownLoads is how many of them wait at most at the warehouses of a yard.
func (y *yard) ownLoads() (n int) {
	for _, b := range y.buildings {
		n += b.terms().Loads
	}
	return n
}

// beginOwnLoads lets the first ones come at once when a warehouse is finished.
func (g *Game) beginOwnLoads(ctx context.Context, tx pgx.Tx, y *yard, at time.Time) error {
	// Another warehouse there, or a larger one, has new loads at once, too. The event from
	// before does not count any more.
	return g.nextOwnLoads(ctx, tx, y.id, at)
}

func (g *Game) nextOwnLoads(ctx context.Context, tx pgx.Tx, yardID int64, at time.Time) error {
	if _, err := tx.Exec(ctx, `UPDATE yard SET loads_at = $2 WHERE id = $1`, yardID, at); err != nil {
		return err
	}
	return schedule(ctx, tx, at, ownLoads, ownLoadsPayload{yardID, at.UnixMilli()})
}

// endOwnLoads takes back what nobody has booked, when the last warehouse has gone.
func (g *Game) endOwnLoads(ctx context.Context, tx pgx.Tx, y *yard) error {
	if err := lockMarket(ctx, tx, y.city); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM freight WHERE own_for = $1 AND from_city = $2 AND company_id IS NULL AND line_load IS NULL`, y.companyID, y.city); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE yard SET loads_at = NULL WHERE id = $1`, y.id)
	return err
}

// dropOwnLoads deletes those of some loads that a truck has just given back and whose
// warehouse has gone in the meantime. Whoever tears one down holds the lock of the yard, so
// one of the two always sees what the other one has done.
func dropOwnLoads(ctx context.Context, tx pgx.Tx, loads []int64) error {
	const ours = `FROM yard y JOIN freight f ON f.own_for = y.company_id AND f.from_city = y.city_id WHERE f.id = ANY ($1) AND f.company_id IS NULL AND y.left_at IS NULL`
	if _, err := tx.Exec(ctx, `SELECT FROM yard WHERE id IN (SELECT y.id `+ours+`) ORDER BY id FOR NO KEY UPDATE`, loads); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM freight WHERE id = ANY ($1) AND own_for IS NOT NULL AND line_load IS NULL AND company_id IS NULL
		AND id NOT IN (SELECT f.id `+ours+` AND EXISTS (SELECT FROM building b WHERE b.yard_id = y.id AND b.kind = 'warehouse' AND b.level > 0))`, loads)
	return err
}

// bringOwnLoads adds new ones until there are as many as the warehouses have room for. It
// returns the company if there are some.
func (g *Game) bringOwnLoads(ctx context.Context, tx pgx.Tx, p ownLoadsPayload) (owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM yard WHERE id = $1`, p.YardID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("yard %d: %w", p.YardID, err)
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	yards, err := yardsOf(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	i := slices.IndexFunc(yards, func(y *yard) bool { return y.id == p.YardID })
	if i < 0 || yards[i].loadsAt == nil || !yards[i].loadsAt.Equal(time.UnixMilli(p.At)) {
		return 0, nil
	}
	y, now := yards[i], g.now()
	b, err := readBooks(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	if b == nil || b.isAsleep || now.After(b.seen.Add(sim.DispatcherWaits)) {
		if err := restYard(ctx, tx, y.id); err != nil {
			return 0, err
		}
		return 0, g.nextOwnLoads(ctx, tx, y.id, g.inGameTime(askAgain)) // nobody would take them
	}
	if err := lockMarket(ctx, tx, y.city); err != nil {
		return 0, err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE own_for = $1 AND from_city = $2 AND company_id IS NULL AND line_load IS NULL AND expires_at > $3`, companyID, y.city, now).Scan(&open); err != nil {
		return 0, err
	}
	if missing := y.ownLoads() - open; missing > 0 {
		roads, legs, err := roadsFrom(ctx, tx, y.city, false, routing.Artic40)
		if err != nil {
			return 0, err
		}
		var offers []invention
		for range missing {
			cargo, road, ok := sim.PickOwnLoad(g.own, roads)
			if !ok {
				break // no road is known yet
			}
			l := legs[road]
			o := sim.NewOffer(g.own, sim.EURules, cargo, g.freightPay()*sim.OwnLoadPay, l.Meters, l.work(&freightOrder{handling: sim.Truck.Handling}))
			offers = append(offers, invention{Offer: o, to: roads[road].City, road: l, vehicle: sim.Truck.ID, handling: sim.Truck.Handling, trailer: cargo.Trailer, ownFor: &companyID})
		}
		if err := g.publish(ctx, tx, y.city, now, offers); err != nil {
			return 0, err
		}
		if len(offers) > 0 {
			owner = companyID
		}
	}
	return owner, g.nextOwnLoads(ctx, tx, y.id, g.inGameTime(sim.NewOwnLoads))
}
