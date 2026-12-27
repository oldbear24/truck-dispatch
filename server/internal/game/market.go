package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const (
	marketTick = "market_tick"
	welcome    = "welcome"

	marketInterval = time.Hour // game time
	// One offer in every city stays open for at least this long, so the last
	// one cannot expire before the next tick, even if the server is a bit late.
	alwaysOpen    = 2 * marketInterval
	welcomeOffers = 3 // at least, in the home city of a new company
)

type marketTickPayload struct {
	City string `json:"city"`
}

type welcomePayload struct {
	CompanyID int64 `json:"companyId"`
}

// openMarkets makes sure that every city has a scheduled market, also cities
// that were added to an existing world. They open in a random order, because
// the numbers of the offers would tell how many there are in the next city.
func (g *Game) openMarkets(ctx context.Context) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT id FROM city c WHERE NOT EXISTS (
			SELECT FROM game_event e WHERE e.kind = $1 AND e.done_at IS NULL AND e.payload->>'city' = c.id) ORDER BY random()`, marketTick)
		if err != nil {
			return err
		}
		cities, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return err
		}
		for _, c := range cities {
			if err := schedule(ctx, tx, g.now(), marketTick, marketTickPayload{c}); err != nil {
				return err
			}
		}
		return nil
	})
}

// tickMarket clears expired offers in a city and adds new ones.
func (g *Game) tickMarket(ctx context.Context, tx pgx.Tx, p marketTickPayload) error {
	now := g.now()
	character, err := characterOf(ctx, tx, p.City)
	if err != nil {
		return err
	}
	// Before the lock, because the routing engine can take seconds.
	if err := g.learnRoads(ctx, p.City); err != nil {
		return err
	}
	if err := lockMarket(ctx, tx, p.City); err != nil {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE from_city = $1 AND company_id IS NULL AND expires_at > $2`,
		p.City, now).Scan(&open); err != nil {
		return err
	}
	offers, err := g.invent(ctx, tx, p.City, sim.Restock(g.rng, character, open))
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM freight WHERE from_city = $1 AND company_id IS NULL AND expires_at <= $2`, p.City, now); err != nil {
		return err
	}
	if err := g.publish(ctx, tx, p.City, now, offers); err != nil {
		return err
	}
	if err := g.keepOneOpen(ctx, tx, p.City, now); err != nil {
		return err
	}
	return schedule(ctx, tx, now.Add(g.clock.Real(marketInterval)), marketTick, p)
}

// lockMarket lets only one transaction at a time change what a city offers.
// Without it, two companies that take the last two offers would each believe
// that the other one is still there.
func lockMarket(ctx context.Context, tx pgx.Tx, city string) error {
	_, err := tx.Exec(ctx, `SELECT FROM city WHERE id = $1 FOR NO KEY UPDATE`, city)
	return err
}

// keepOneOpen adds an offer if a city would run out of them, so that nobody
// can get stuck there. The caller has locked the market.
func (g *Game) keepOneOpen(ctx context.Context, tx pgx.Tx, city string, now time.Time) error {
	var enough bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM freight WHERE from_city = $1 AND company_id IS NULL AND expires_at > $2)`,
		city, now.Add(g.clock.Real(alwaysOpen))).Scan(&enough); err != nil || enough {
		return err
	}
	offers, err := g.invent(ctx, tx, city, 1)
	if err != nil {
		return err
	}
	return g.publish(ctx, tx, city, now, offers)
}

// invention is an offer that is not on the market yet.
type invention struct {
	sim.Offer
	to    string
	route cachedRoute
}

// invent makes offers that fit the characters of the cities. It never waits for
// the routing engine, so it uses only roads that are known already. Without any
// it makes none.
func (g *Game) invent(ctx context.Context, tx pgx.Tx, city string, n int) ([]invention, error) {
	from, err := characterOf(ctx, tx, city)
	if err != nil {
		return nil, err
	}
	places, known, err := destinations(ctx, tx, city)
	if err != nil {
		return nil, err
	}
	places = slices.DeleteFunc(places, func(p sim.Place) bool { _, ok := known[p.ID]; return !ok })
	var offers []invention
	for len(offers) < n && len(places) > 0 {
		cargo, to := sim.PickLoad(g.rng, from, places)
		r := known[to.ID]
		offers = append(offers, invention{sim.NewOffer(g.rng, sim.EURules, cargo, sim.PayFactor(from, to.Character), r.meters, tripWork(r)), to.ID, r})
	}
	return offers, nil
}

// learnRoads asks the routing engine for all roads from a city that are not
// known yet. It does not wait until a load needs them: players can read roads by
// their numbers, and counting them would show how many loads a city has.
func (g *Game) learnRoads(ctx context.Context, city string) error {
	places, known, err := destinations(ctx, g.db, city)
	if err != nil {
		return err
	}
	for _, p := range places {
		if _, ok := known[p.ID]; ok {
			continue
		}
		r, err := g.route(ctx, city, p.ID)
		switch {
		case err == nil:
			known[p.ID] = r
		case errors.Is(err, routing.ErrNoRoute):
			// One place without a road must not close the whole market.
		case errors.Is(err, routing.ErrUnavailable) && len(known) > 0:
			return nil // nor must a break of the routing engine
		default:
			return fmt.Errorf("road from %s to %s: %w", city, p.ID, err)
		}
	}
	return nil
}

// destinations returns all other cities, and the known roads to them.
func destinations(ctx context.Context, q querier, city string) ([]sim.Place, map[string]cachedRoute, error) {
	rows, err := q.Query(ctx, `SELECT c.city_id, c.sends, c.needs, c.loads, c.pay, coalesce(r.id, 0), coalesce(r.meters, 0), coalesce(r.drive_ms, 0)
		FROM city_character c LEFT JOIN route_cache r ON r.from_city = $1 AND r.to_city = c.city_id AND r.vehicle_class = $2
		WHERE c.city_id <> $1 ORDER BY c.city_id`, city, routing.Artic40)
	if err != nil {
		return nil, nil, err
	}
	var places []sim.Place
	known := map[string]cachedRoute{}
	var p sim.Place
	var r cachedRoute
	var ms int64
	_, err = pgx.ForEachRow(rows, []any{&p.ID, &p.Sends, &p.Needs, &p.Loads, &p.Pay, &r.id, &r.meters, &ms}, func() error {
		places = append(places, p)
		if r.id != 0 {
			r.drive = time.Duration(ms) * time.Millisecond
			known[p.ID] = r
		}
		return nil
	})
	return places, known, err
}

func (g *Game) publish(ctx context.Context, tx pgx.Tx, city string, now time.Time, offers []invention) error {
	for _, o := range offers {
		if _, err := tx.Exec(ctx, `INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`, city, o.to, o.Cargo, o.Tonnes, int64(o.Reward), o.route.meters,
			now.Add(g.clock.Real(o.OpenFor)), now.Add(g.clock.Real(o.DueIn))); err != nil {
			return err
		}
	}
	return nil
}

// findShortRoad makes sure that the road to the nearest city that can be
// reached is known.
func (g *Game) findShortRoad(ctx context.Context, city string) error {
	rows, err := g.db.Query(ctx, `SELECT b.id FROM city a, city b WHERE a.id = $1 AND b.id <> a.id
		ORDER BY power((b.lon - a.lon) * cos(radians(a.lat)), 2) + power(b.lat - a.lat, 2), b.id`, city)
	if err != nil {
		return err
	}
	nearest, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	for _, to := range nearest {
		if _, err := g.route(ctx, city, to); !errors.Is(err, routing.ErrNoRoute) {
			return err
		}
	}
	return nil // an island, where nothing can be done
}

// welcomeCompany prepares the home city of a new company: a few loads, one of
// them short and surely profitable, and the first page of the notebook.
func (g *Game) welcomeCompany(ctx context.Context, tx pgx.Tx, companyID int64) error {
	var city string
	var founded time.Time
	var before bool
	if err := tx.QueryRow(ctx, `SELECT home_city, created_at, EXISTS (SELECT FROM city_visit v WHERE v.company_id = c.id AND v.trip_id IS NULL)
		FROM company c WHERE id = $1`, companyID).Scan(&city, &founded, &before); err != nil || before {
		return err
	}
	if err := lockMarket(ctx, tx, city); err != nil {
		return err
	}
	now := g.now()
	places, known, err := destinations(ctx, tx, city)
	if err != nil {
		return err
	}
	var short *sim.Place
	for i, p := range places {
		if r, ok := known[p.ID]; ok && (short == nil || r.meters < known[short.ID].meters) {
			short = &places[i]
		}
	}
	if short != nil {
		// Always a new one, because an older one may be gone in a moment.
		from, err := characterOf(ctx, tx, city)
		if err != nil {
			return err
		}
		r := known[short.ID]
		cargo, _ := sim.PickLoad(g.rng, from, []sim.Place{*short})
		o := sim.SafeOffer(g.rng, sim.EURules, cargo, sim.PayFactor(from, short.Character), r.meters, tripWork(r))
		if err := g.publish(ctx, tx, city, now, []invention{{o, short.ID, r}}); err != nil {
			return err
		}
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE from_city = $1 AND company_id IS NULL AND expires_at > $2`,
		city, now.Add(g.clock.Real(alwaysOpen))).Scan(&open); err != nil {
		return err
	}
	offers, err := g.invent(ctx, tx, city, welcomeOffers-open)
	if err != nil {
		return err
	}
	if err := g.publish(ctx, tx, city, now, offers); err != nil {
		return err
	}
	return g.recordVisit(ctx, tx, companyID, city, nil, founded)
}

// welcomeLater does the same for a company that was founded while the routing
// engine did not answer.
func (g *Game) welcomeLater(ctx context.Context, tx pgx.Tx, p welcomePayload) error {
	var city string
	if err := tx.QueryRow(ctx, `SELECT home_city FROM company WHERE id = $1`, p.CompanyID).Scan(&city); err != nil {
		return err
	}
	if err := g.findShortRoad(ctx, city); err != nil {
		return err // and try again soon
	}
	return g.welcomeCompany(ctx, tx, p.CompanyID)
}
