package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Errands are the small loads for vans. They stay in and around one city, they
// are alike in every city, and nothing about them follows from its secret
// character.

// usualErrand is a condition for them. The loads for sights come on top, see sights.go.
var usualErrand = fmt.Sprintf(`vehicle = 'van' AND cargo <> '%s'`, sim.SightLoad.ID)

// vanWays lists the roads in and around a city that a van needs: from every
// place to every other one. The first one starts at the main place, where new
// vans stand. After that, each starts at another place than the one before, so
// that the first few loads do not all begin at the same place.
func (g *Game) vanWays(city string) (ways []way) {
	places := g.atlas[city].placesFor(sim.Van)
	for i := range max(len(places)-1, 0) {
		for j, from := range places {
			ways = append(ways, way{from.ID, places[(j+i+1)%len(places)].ID, routing.Van35})
		}
	}
	return ways
}

// findErrandRoad makes sure that one road is known on which a new van can start
// to work.
func (g *Game) findErrandRoad(ctx context.Context, city string) error {
	for _, w := range g.vanWays(city) {
		if w.from != g.atlas[city].places[0].ID || g.isClosed(w) {
			continue
		}
		if _, err := g.road(ctx, w); !errors.Is(err, routing.ErrNoRoute) {
			return err
		}
	}
	return nil
}

// stockErrands puts small loads on the market of a city when a new road for vans
// is known. It reports whether there are as many as usual now.
func (g *Game) stockErrands(ctx context.Context, city string) (full bool, err error) {
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockMarket(ctx, tx, city); err != nil {
			return err
		}
		if err := g.offerErrands(ctx, tx, city, g.now(), sim.Errands); err != nil {
			return err
		}
		return tx.QueryRow(ctx, `SELECT count(*) >= $2 FROM freight WHERE from_city = $1 AND `+usualErrand+` AND company_id IS NULL AND expires_at > $3`,
			city, sim.Errands, g.now()).Scan(&full)
	})
	return full, err
}

// welcomeVan makes sure that a load waits where a van is going, so that the
// player can already choose the next one on the way.
func (g *Game) welcomeVan(ctx context.Context, tx pgx.Tx, p plan) error {
	if p.vehicle.ID != sim.Van.ID {
		return nil
	}
	if err := lockMarket(ctx, tx, p.to); err != nil {
		return err
	}
	return g.offerErrands(ctx, tx, p.to, g.now(), 0)
}

// offerErrands fills the market of a city up to a number of small loads. After
// that, at least one waits at every place where a van stands or will arrive. The
// caller has locked the market. Like all offers they need roads that are known
// already.
func (g *Game) offerErrands(ctx context.Context, tx pgx.Tx, city string, now time.Time, atLeast int) error {
	roads, legs, err := roadsFrom(ctx, tx, city, true, routing.Van35)
	if err != nil || len(roads) == 0 {
		return err
	}
	// Every load has a road of its own, so that the player can choose.
	taken := map[string]bool{}
	starts := map[string]bool{} // places with a load that stays for a while
	open := 0
	rows, err := tx.Query(ctx, `SELECT from_place, to_place, expires_at > $3 FROM freight
		WHERE from_city = $1 AND `+usualErrand+` AND company_id IS NULL AND expires_at > $2`, city, now, now.Add(g.clock.Real(alwaysOpen)))
	if err != nil {
		return err
	}
	var from, to string
	var stays bool
	if _, err := pgx.ForEachRow(rows, []any{&from, &to, &stays}, func() error {
		open++
		taken[from+" "+to] = true
		starts[from] = starts[from] || stays
		return nil
	}); err != nil {
		return err
	}
	add := func(suits func(i int) bool) error {
		var some []sim.Road
		var index []int
		for i, r := range roads {
			if suits(i) {
				some, index = append(some, r), append(index, i)
			}
		}
		c, n, ok := sim.PickErrand(g.rng, some)
		if !ok {
			return nil
		}
		road := legs[index[n]]
		work := road.work(&freightOrder{handling: sim.Van.Handling})
		o := sim.Van.NewOffer(g.rng, sim.EURules, c, g.freightPay(), road.Meters, work)
		open++
		taken[*road.FromPlace+" "+*road.ToPlace] = true
		starts[*road.FromPlace] = true
		return g.publish(ctx, tx, city, now, []invention{{o, city, road, sim.Van.ID, sim.Van.Handling, nil, "", nil}})
	}
	detour := func(i int) time.Duration { return sim.ErrandDetour(time.Duration(legs[i].DriveMs) * time.Millisecond) }
	isFree := func(i int) bool { return !taken[roads[i].From.ID+" "+roads[i].To.ID] }
	for range max(atLeast-open, 0) {
		if err := add(func(i int) bool { return isFree(i) && detour(i) == 0 }); err != nil {
			return err
		}
	}

	places, err := vansAt(ctx, tx, city)
	if err != nil {
		return err
	}
	for _, p := range places {
		if starts[p] {
			continue
		}
		// If every road from there is too short or too long, the best one has to do.
		best := -1
		for i, r := range roads {
			if r.From.ID == p && (best < 0 || detour(i) < detour(best)) {
				best = i
			}
		}
		if best < 0 {
			continue
		}
		if err := add(func(i int) bool { return roads[i].From.ID == p && detour(i) == detour(best) }); err != nil {
			return err
		}
	}
	return nil
}

// vansAt returns the places of a city where vans stand or will arrive.
func vansAt(ctx context.Context, tx pgx.Tx, city string) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT DISTINCT p.id FROM place p JOIN (
			SELECT k.place_id AS id FROM truck k WHERE k.type = 'van'
			UNION ALL
			SELECT t.to_place FROM truck k JOIN trip t ON t.truck_id = k.id AND t.state = 'active' WHERE k.type = 'van'
		) van USING (id) WHERE p.city_id = $1 ORDER BY p.id`, city)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}
