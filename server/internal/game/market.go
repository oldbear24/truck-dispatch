package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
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
		rows, err := tx.Query(ctx, `SELECT id FROM city c WHERE id <> ALL ($2) AND NOT EXISTS (
			SELECT FROM game_event e WHERE e.kind = $1 AND e.done_at IS NULL AND e.payload->>'city' = c.id) ORDER BY random()`, marketTick, g.citiesBehind())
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

// tickMarket clears expired offers in a city and adds new ones. Like all timed
// events it never asks the routing engine, so a slow one cannot hold up trips
// and markets. While no road from the city is known, there are no offers.
func (g *Game) tickMarket(ctx context.Context, tx pgx.Tx, p marketTickPayload) error {
	now := g.now()
	character, err := characterOf(ctx, tx, p.City)
	if err != nil {
		return err
	}
	if err := lockMarket(ctx, tx, p.City); err != nil {
		return err
	}
	open, err := openOffers(ctx, tx, p.City, now)
	if err != nil {
		return err
	}
	offers, err := g.invent(ctx, tx, p.City, sim.Restock(g.rng, character, open), sim.MarketOffer)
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
	if err := g.offerSpecial(ctx, tx, p.City, character, now); err != nil {
		return err
	}
	if err := g.offerAid(ctx, tx, p.City, now); err != nil {
		return err
	}
	if err := g.offerForBorder(ctx, tx, p.City, now); err != nil {
		return err
	}
	if err := g.offerOverSea(ctx, tx, p.City, now); err != nil {
		return err
	}
	if err := g.offerErrands(ctx, tx, p.City, now, sim.Errands); err != nil {
		return err
	}
	if err := g.offerSightLoads(ctx, tx, p.City, now); err != nil {
		return err
	}
	return schedule(ctx, tx, now.Add(g.clock.Real(marketInterval)), marketTick, p)
}

// stock puts offers on the market of a city when its first roads are known: one
// load, so that nobody has to wait there, and in the end all that it usually
// has.
func (g *Game) stock(ctx context.Context, city string, all bool) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		character, err := characterOf(ctx, tx, city)
		if err != nil {
			return err
		}
		if err := lockMarket(ctx, tx, city); err != nil {
			return err
		}
		now := g.now()
		if all {
			open, err := openOffers(ctx, tx, city, now)
			if err != nil {
				return err
			}
			offers, err := g.invent(ctx, tx, city, character.Loads-open, sim.MarketOffer)
			if err != nil {
				return err
			}
			if err := g.publish(ctx, tx, city, now, offers); err != nil {
				return err
			}
		}
		return g.keepOneOpen(ctx, tx, city, now)
	})
}

// usualOffer is a condition for freight that every truck can take, without any
// risk. How many of them a city has follows from its character. Loads for special
// trailers, those that are too heavy and those that help in an event come on top.
var usualOffer = fmt.Sprintf(`vehicle = 'truck' AND trailer = '%s' AND tonnes <= %d AND training_for IS NULL AND own_for IS NULL AND event_id IS NULL AND NOT over_sea`, sim.Curtain, sim.MaxTonnes)

// openOffers counts the usual offers in a city that stay open until some moment.
func openOffers(ctx context.Context, tx pgx.Tx, city string, until time.Time) (n int, err error) {
	err = tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE from_city = $1 AND `+usualOffer+` AND company_id IS NULL AND expires_at > $2`, city, until).Scan(&n)
	return n, err
}

// offerSpecial adds loads for special trailers, one by one and never all at once.
// The caller has locked the market.
func (g *Game) offerSpecial(ctx context.Context, tx pgx.Tx, city string, c sim.Character, now time.Time) error {
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE from_city = $1 AND vehicle = 'truck' AND trailer <> $3 AND NOT over_sea AND company_id IS NULL AND expires_at > $2`,
		city, now, sim.Curtain).Scan(&open); err != nil {
		return err
	}
	n := sim.RestockSpecial(g.rng, c, open)
	if n == 0 {
		return nil
	}
	l, err := g.lanesFrom(ctx, tx, city)
	if err != nil {
		return err
	}
	l.goods, l.cities = l.special, l.buyers
	var offers []invention
	for range n {
		if o, ok := l.invent(g.rng, sim.MarketOffer); ok {
			offers = append(offers, o)
		}
	}
	return g.publish(ctx, tx, city, now, offers)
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
	if open, err := openOffers(ctx, tx, city, now.Add(g.clock.Real(alwaysOpen))); err != nil || open > 0 {
		return err
	}
	offers, err := g.invent(ctx, tx, city, 1, sim.NewOffer) // never too heavy
	if err != nil {
		return err
	}
	return g.publish(ctx, tx, city, now, offers)
}

// invention is an offer that is not on the market yet.
type invention struct {
	sim.Offer
	to       string // city
	road     leg
	vehicle  string // type
	handling time.Duration
	training *int64 // the company that may see it, or nil for everybody
	trailer  sim.TrailerKind
	ownFor   *int64 // the company whose warehouse has it, nil for all others
}

// lanes is what the offers of a city are made of. It contains secrets.
type lanes struct {
	from   sim.Character
	goods  []sim.Good // that the city sends in this season
	cities []sim.City

	special []sim.Good // the same for special trailers
	buyers  []sim.City

	roads []sim.Road // that are known already
	legs  []leg      // the same
	pay   float64    // see freightPay

	onRoad func(o sim.Offer, road leg) sim.Offer // see Game.onRoad
}

func (g *Game) lanesFrom(ctx context.Context, q querier, city string) (l lanes, err error) {
	return g.lanesOver(ctx, q, city, false)
}

// lanesOver only has the roads over the sea, or only all others.
func (g *Game) lanesOver(ctx context.Context, q querier, city string, sea bool) (l lanes, err error) {
	l.pay = g.freightPay()
	l.onRoad = func(o sim.Offer, road leg) sim.Offer { return g.onRoad(o, city, road) }
	if l.from, err = characterOf(ctx, q, city); err != nil {
		return l, err
	}
	date, _ := g.today()
	sends, special := sim.Split(l.from.Sends)
	also, alsoSpecial := sim.Split(seasonal(city))
	l.goods = date.Season.Goods(sends, also)
	l.special = date.Season.Goods(append(special, moreOf(city).Sends...), alsoSpecial)
	rows, err := q.Query(ctx, `SELECT city_id, sends, needs, loads, pay FROM city_character WHERE city_id <> $1 ORDER BY city_id`, city)
	if err != nil {
		return l, err
	}
	if l.cities, err = pgx.CollectRows(rows, scanCity); err != nil {
		return l, err
	}
	for _, c := range l.cities {
		c.Needs = slices.Concat(c.Needs, moreOf(c.ID).Needs)
		l.buyers = append(l.buyers, c)
	}
	l.roads, l.legs, err = roadsOver(ctx, q, city, false, routing.Artic40, sea)
	return l, err
}

// roadsFrom returns the known roads of a city that freight can use, either to
// other places of the same city or to other cities. Both lists have the same
// order. None of them leads over the sea.
func roadsFrom(ctx context.Context, q querier, city string, within bool, class string) (roads []sim.Road, legs []leg, err error) {
	return roadsOver(ctx, q, city, within, class, false)
}

func roadsOver(ctx context.Context, q querier, city string, within bool, class string, sea bool) (roads []sim.Road, legs []leg, err error) {
	rows, err := q.Query(ctx, `SELECT a.id, a.kind, b.id, b.kind, b.city_id, r.id, r.public_id::text, r.meters, r.drive_ms, r.sea
		FROM route_cache r JOIN place a ON a.id = r.from_place JOIN place b ON b.id = r.to_place
		WHERE r.from_city = $1 AND (r.to_city = $1) = $2 AND r.vehicle_class = $3 AND NOT r.is_replaced AND (r.sea IS NOT NULL) = $4 ORDER BY a.id, b.id`, city, within, class, sea)
	if err != nil {
		return nil, nil, err
	}
	var r sim.Road
	var way leg
	_, err = pgx.ForEachRow(rows, []any{&r.From.ID, &r.From.Kind, &r.To.ID, &r.To.Kind, &r.City, &way.RoadID, &way.RouteID, &way.Meters, &way.DriveMs, &way.Sea}, func() error {
		way.FromPlace, way.ToPlace, way.Loaded = new(r.From.ID), new(r.To.ID), true
		roads, legs = append(roads, r), append(legs, way)
		way.Sea = nil // or the next row would be written into the same memory
		return nil
	})
	return roads, legs, err
}

// inventor is one of the ways to make an offer, see sim.NewOffer.
type inventor = func(*rand.Rand, sim.HoursRules, sim.Cargo, float64, int64, sim.Leg) sim.Offer

// invent makes an offer that fits the characters of the cities, if there is a
// road for it.
func (l lanes) invent(rng *rand.Rand, offer inventor) (invention, bool) {
	c, ok := sim.PickLoad(rng, l.goods, l.cities, l.roads)
	if !ok {
		return invention{}, false
	}
	road := l.legs[c.Road]
	work := road.work(&freightOrder{handling: sim.Truck.Handling})
	o := offer(rng, sim.EURules, c.Cargo, l.pay*sim.PayFactor(l.from, c.To.Character), road.Meters, work)
	return invention{l.onRoad(o, road), c.To.ID, road, sim.Truck.ID, sim.Truck.Handling, nil, c.Cargo.Trailer, nil}, true
}

// only keeps a single road.
func (l lanes) only(road int) lanes {
	l.roads, l.legs = l.roads[road:road+1], l.legs[road:road+1]
	return l
}

// shortest returns the shortest road that suits some cargo from here, or -1. If
// possible, it starts at the given place.
func (l lanes) shortest(at string) int {
	short := -1
	for i, r := range l.roads {
		if !slices.ContainsFunc(l.goods, func(c sim.Good) bool { return c.Carries(r.From, r.To) }) {
			continue
		}
		if short < 0 {
			short = i
			continue
		}
		here, before := r.From.ID == at, l.roads[short].From.ID == at
		if here && !before || here == before && l.legs[i].Meters < l.legs[short].Meters {
			short = i
		}
	}
	return short
}

// invent makes some usual offers. Those that are too heavy come on top of them, so
// that nobody has a smaller choice who never takes one. It never waits for the
// routing engine, so it uses only roads that are known already. Without any it makes
// none.
func (g *Game) invent(ctx context.Context, tx pgx.Tx, city string, n int, offer inventor) ([]invention, error) {
	if n <= 0 {
		return nil, nil
	}
	l, err := g.lanesFrom(ctx, tx, city)
	if err != nil {
		return nil, err
	}
	var offers []invention
	for usual := 0; usual < n; {
		o, ok := l.invent(g.rng, offer)
		if !ok {
			break // nothing from here suits any road
		}
		if offers = append(offers, o); sim.TooHeavy(o.Tonnes) == 0 {
			usual++
		}
	}
	return offers, nil
}

func (g *Game) publish(ctx context.Context, tx pgx.Tx, city string, now time.Time, offers []invention) error {
	return g.publishFor(ctx, tx, nil, city, now, offers)
}

// publishFor also marks the offers as help in an event.
func (g *Game) publishFor(ctx context.Context, tx pgx.Tx, event *int64, city string, now time.Time, offers []invention) error {
	for _, o := range offers {
		if _, err := tx.Exec(ctx, `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, vehicle, handling_ms, training_for, event_id, road_id, trailer, own_for, over_sea)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) ON CONFLICT (training_for) DO NOTHING`, city, o.to, o.road.FromPlace, o.road.ToPlace, o.Cargo, o.Tonnes, int64(o.Reward), o.road.Meters,
			now.Add(g.clock.Real(o.OpenFor)), now.Add(g.clock.Real(o.DueIn)), o.vehicle, o.handling.Milliseconds(), o.training, event, o.road.RoadID, o.trailer, o.ownFor, o.road.Sea != nil); err != nil {
			return err
		}
	}
	return nil
}

// findShortRoad makes sure that a road to the nearest city that can be reached
// is known.
func (g *Game) findShortRoad(ctx context.Context, city string) error {
	for {
		ways := g.firstWays(city)
		if len(ways) == 0 {
			return nil // an island, where nothing can be done
		}
		// After ErrNoRoute, the list contains another way.
		if _, err := g.road(ctx, ways[0]); !errors.Is(err, routing.ErrNoRoute) {
			return err
		}
	}
}

// welcomeCompany prepares the home city of a new company: a few loads, one of
// them short and surely profitable, and the first page of the notebook. That
// load waits where the truck stands. If no road from there is known, the truck
// starts somewhere else, and welcomeCompany returns it.
func (g *Game) welcomeCompany(ctx context.Context, tx pgx.Tx, companyID int64) (moved int64, err error) {
	var city string
	var founded time.Time
	var before bool
	if err := tx.QueryRow(ctx, `SELECT home_city, created_at, EXISTS (SELECT FROM city_visit v WHERE v.company_id = c.id AND v.trip_id IS NULL)
		FROM company c WHERE id = $1`, companyID).Scan(&city, &founded, &before); err != nil || before {
		return 0, err
	}
	// The truck may get another place below, and comes before the market.
	if _, err := tx.Exec(ctx, `SELECT FROM truck WHERE company_id = $1 AND is_inherited ORDER BY id FOR NO KEY UPDATE`, companyID); err != nil {
		return 0, err
	}
	if err := lockMarket(ctx, tx, city); err != nil {
		return 0, err
	}
	now := g.now()
	l, err := g.lanesFrom(ctx, tx, city)
	if err != nil {
		return 0, err
	}
	if short := l.shortest(g.atlas[city].places[0].ID); short >= 0 {
		// Always a new one, because an older one may be gone in a moment.
		o, _ := l.only(short).invent(g.rng, g.safeOffer)
		if err := g.publish(ctx, tx, city, now, []invention{o}); err != nil {
			return 0, err
		}
		err := tx.QueryRow(ctx, `UPDATE truck k SET place_id = $3 WHERE company_id = $1 AND type = 'truck' AND is_inherited AND city_id = $2 AND place_id <> $3
			AND NOT EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id) RETURNING id`, companyID, city, o.road.FromPlace).Scan(&moved)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return 0, err
		}
	}
	open, err := openOffers(ctx, tx, city, now.Add(g.clock.Real(alwaysOpen)))
	if err != nil {
		return 0, err
	}
	offers, err := g.invent(ctx, tx, city, welcomeOffers-open, sim.NewOffer)
	if err != nil {
		return 0, err
	}
	if err := g.publish(ctx, tx, city, now, offers); err != nil {
		return 0, err
	}
	return moved, g.recordVisit(ctx, tx, companyID, city, nil, founded)
}

var errNoRoads = errors.New("no road from the home city is known yet")

// welcomeLater does the same for a company that was founded while the routing
// engine did not answer. It leaves the search to LearnRoads, which begins with
// the nearest city.
func (g *Game) welcomeLater(ctx context.Context, tx pgx.Tx, p welcomePayload) (moved int64, err error) {
	var city string
	if err := tx.QueryRow(ctx, `SELECT home_city FROM company WHERE id = $1`, p.CompanyID).Scan(&city); err != nil {
		return 0, err
	}
	l, err := g.lanesFrom(ctx, tx, city)
	if err != nil {
		return 0, err
	}
	if l.shortest("") < 0 && len(g.firstWays(city)) > 0 {
		return 0, errNoRoads // try again soon
	}
	if moved, err = g.welcomeCompany(ctx, tx, p.CompanyID); err != nil {
		return 0, err
	}
	return moved, g.offerTraining(ctx, tx, p.CompanyID)
}
