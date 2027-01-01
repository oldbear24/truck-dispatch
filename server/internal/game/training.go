package game

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The training trip is ordinary freight that only one company can see. It goes
// from the place where its new truck stands to Mr. Novák, who lives nearby in
// every home city. Every company gets it once: whoever has finished a trip does
// not get it, and the freight itself stays in the database when it was taken.

// customer returns the place of Mr. Novák, or nothing in a city without him.
func (t *town) customer() string {
	for _, p := range t.places {
		if p.Kind == sim.Customer {
			return p.ID
		}
	}
	return ""
}

// trainingWays lists the roads to Mr. Novák, first the one from the main place,
// where new trucks stand, and then those that lead away from him.
func (g *Game) trainingWays(city string) (there, back []way) {
	customer := g.atlas[city].customer()
	if customer == "" {
		return nil, nil
	}
	for _, p := range g.atlas[city].placesFor(sim.Truck) {
		there = append(there, way{p.ID, customer, routing.Artic40})
		back = append(back, way{customer, p.ID, routing.Artic40})
	}
	return there, back
}

// findTrainingRoad makes sure that the road from the main place is known.
func (g *Game) findTrainingRoad(ctx context.Context, city string) error {
	there, _ := g.trainingWays(city)
	if len(there) == 0 {
		return nil
	}
	if _, err := g.road(ctx, there[0]); !errors.Is(err, routing.ErrNoRoute) {
		return err
	}
	return nil
}

// offerTrainings makes up for what offerTraining could not do before: when the
// server starts, for companies from an older version, and when a road to Mr.
// Novák has become known.
func (g *Game) offerTrainings(ctx context.Context) error {
	rows, err := g.db.Query(ctx, `SELECT id FROM company c WHERE `+neverTrained+` ORDER BY id`)
	if err != nil {
		return err
	}
	companies, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range companies {
		if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.offerTraining(ctx, tx, id) }); err != nil {
			return err
		}
	}
	return nil
}

// neverTrained is a condition for company c, which has neither finished a trip
// nor got the training trip.
const neverTrained = `NOT EXISTS (SELECT FROM freight f WHERE f.training_for = c.id)
	AND NOT EXISTS (SELECT FROM trip t JOIN truck o ON o.id = t.truck_id WHERE o.company_id = c.id AND t.state = 'done')`

// offerTraining puts the training trip on the market for a company that may
// have it and whose truck stands at home. It does nothing while the road is not
// known, or as long as the truck may still start at another place.
func (g *Game) offerTraining(ctx context.Context, tx pgx.Tx, companyID int64) error {
	if err := holdCompany(ctx, tx, companyID); err != nil {
		return err
	}
	var city, place string
	err := tx.QueryRow(ctx, `SELECT k.city_id, k.place_id
		FROM company c JOIN truck k ON k.company_id = c.id AND k.type = 'truck' AND k.city_id = c.home_city
		WHERE c.id = $1 AND `+neverTrained+`
			AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = $2 AND e.done_at IS NULL AND (e.payload->>'companyId')::bigint = c.id
				AND NOT EXISTS (SELECT FROM city_visit v WHERE v.company_id = c.id))
		ORDER BY k.number LIMIT 1`, companyID, welcome).Scan(&city, &place)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	road, err := knownRoad(ctx, tx, way{place, g.atlas[city].customer(), routing.Artic40})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	return g.publish(ctx, tx, city, g.now(), []invention{{sim.TrainingLoad, city, road, sim.Truck.ID, sim.TrainingHandling, &companyID, sim.Curtain, nil}})
}

// holdCompany makes sure that nobody offers a training trip while the company
// finishes another one.
func holdCompany(ctx context.Context, tx pgx.Tx, companyID int64) error {
	_, err := tx.Exec(ctx, `SELECT FROM company WHERE id = $1 FOR NO KEY UPDATE`, companyID)
	return err
}

// endTraining takes the training trip off the market when a truck or van of the
// company has finished another trip. If the player takes it in this very moment with
// another truck, it stays: that one has the load and waits for the company.
func endTraining(ctx context.Context, tx pgx.Tx, companyID int64) error {
	if err := holdCompany(ctx, tx, companyID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM freight WHERE id IN (SELECT id FROM freight WHERE training_for = $1 AND company_id IS NULL FOR UPDATE SKIP LOCKED)`, companyID)
	return err
}
