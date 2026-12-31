package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

// Every yard has a real place on the map. A site belongs to one company. Only when a city
// has no free one left, a new company shares one with others, because everybody must be able
// to begin. Whoever chooses a site in a city locks its market, so that two companies cannot
// both get the same one.
//
// Where a yard is, is no secret. Everything else in the game counts for the whole city, as
// if nobody knew the site.

var (
	ErrSiteTaken = errors.New("somebody else has this place by now, choose another one")
	ErrNoLand    = errors.New("there is no land left in this city")
	ErrSameSite  = errors.New("the yard is there already")
	errNoSite    = Invalid("choose a place from the map")
)

// SiteView is the place of a yard.
type SiteView struct {
	ID              string  `json:"id"`
	Name            string  `json:"name"` // of the area or the street
	Lon             float64 `json:"lon"`
	Lat             float64 `json:"lat"`
	MotorwayMinutes int     `json:"motorwayMinutes"`
}

func viewOfSite(s sites.Site) SiteView {
	return SiteView{s.ID, s.Name, s.Lon, s.Lat, s.MotorwayMinutes}
}

// siteView returns nil for a yard without a place, which only happens in a city that the
// list does not know.
func siteView(id *string) *SiteView {
	if id == nil {
		return nil
	}
	s, ok := sites.ByID(*id)
	if !ok {
		return nil
	}
	return new(viewOfSite(s))
}

// yardsOn says how many yards there are on each site of a city.
func yardsOn(ctx context.Context, q querier, city string) (map[string]int, error) {
	rows, err := q.Query(ctx, `SELECT site_id, count(*) FROM yard WHERE city_id = $1 AND left_at IS NULL AND site_id IS NOT NULL GROUP BY site_id`, city)
	if err != nil {
		return nil, err
	}
	count := map[string]int{}
	var id string
	var n int
	_, err = pgx.ForEachRow(rows, []any{&id, &n}, func() error { count[id] = n; return nil })
	return count, err
}

// siteAtHome chooses a place for somebody who cannot choose: the free one nearest to where
// the vehicles of the city stand, or else the one with the fewest yards. The caller has
// locked the market of the city.
func (g *Game) siteAtHome(ctx context.Context, tx pgx.Tx, city string) (id *string, isShared bool, err error) {
	count, err := yardsOn(ctx, tx, city)
	if err != nil {
		return nil, false, err
	}
	center := routing.LonLat{}
	if t := g.atlas[city]; t != nil {
		center = routing.LonLat{Lon: t.lon, Lat: t.lat}
		if len(t.places) > 0 {
			center = routing.LonLat{Lon: t.places[0].Lon, Lat: t.places[0].Lat}
		}
	}
	far := func(s sites.Site) float64 { return routing.Distance(center, routing.LonLat{Lon: s.Lon, Lat: s.Lat}) }
	var best *sites.Site
	for _, s := range sites.In(city) {
		if best == nil || count[s.ID] < count[best.ID] || count[s.ID] == count[best.ID] && far(s) < far(*best) {
			best = &s
		}
	}
	if best == nil {
		return nil, false, nil
	}
	return &best.ID, count[best.ID] > 0, nil
}

// freeSite checks what a player has chosen. The caller has locked the market.
func freeSite(ctx context.Context, tx pgx.Tx, city, id string) error {
	if s, ok := sites.ByID(id); !ok || s.City != city {
		return errNoSite
	}
	count, err := yardsOn(ctx, tx, city)
	if err == nil && count[id] > 0 {
		err = ErrSiteTaken
	}
	return err
}

// giveSites gives every yard a place that has none: those from before there were any, and
// those whose site is not in the list any more.
func (g *Game) giveSites(ctx context.Context) error {
	rows, err := g.db.Query(ctx, `SELECT id, city_id, site_id FROM yard WHERE left_at IS NULL ORDER BY id`)
	if err != nil {
		return err
	}
	type homeless struct {
		ID   int64
		City string
		Site *string
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[homeless])
	if err != nil {
		return err
	}
	list = slices.DeleteFunc(list, func(y homeless) bool { return siteView(y.Site) != nil || len(sites.In(y.City)) == 0 })
	for _, y := range list {
		if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
			if _, err := tx.Exec(ctx, `SELECT FROM yard WHERE id = $1 FOR NO KEY UPDATE`, y.ID); err != nil {
				return err
			}
			if err := lockMarket(ctx, tx, y.City); err != nil {
				return err
			}
			id, isShared, err := g.siteAtHome(ctx, tx, y.City)
			if err != nil {
				return err
			}
			// Another server can have done it a moment ago.
			_, err = tx.Exec(ctx, `UPDATE yard SET site_id = $2, shares_site = $3 WHERE id = $1 AND site_id IS NOT DISTINCT FROM $4`, y.ID, id, isShared, y.Site)
			return err
		}); err != nil {
			return err
		}
	}
	if len(list) > 0 {
		slog.Info("gave yards a place", "count", len(list))
		return g.mapHasChanged(ctx)
	}
	return nil
}

// FreeSites returns where a company can have a yard in a city.
func (g *Game) FreeSites(ctx context.Context, city string) ([]SiteView, error) {
	if g.atlas[city] == nil {
		return nil, fmt.Errorf("city: %w", ErrNotFound)
	}
	if g.isBehind(city) {
		return nil, ErrBorder
	}
	count, err := yardsOn(ctx, g.db, city)
	if err != nil {
		return nil, err
	}
	list := []SiteView{}
	for _, s := range sites.In(city) {
		if count[s.ID] == 0 {
			list = append(list, viewOfSite(s))
		}
	}
	return list, nil
}

// movePrice is what another place in the same city costs for a yard. The one at home got
// its first place without being asked, so the first move is free.
func (g *Game) movePrice(y *yard) sim.Money {
	if y.isHome && y.moves == 0 {
		return 0
	}
	return g.yardPrices().price(sim.YardMove)
}

// MoveYard moves a yard with everything in it to a free place in the same city.
func (g *Game) MoveYard(ctx context.Context, companyID, yardID int64, site string, price sim.Money, key string) error {
	_, err := g.inYard(ctx, companyID, yardID, key, map[string]any{"do": "move yard", "site": site, "price": price}, func(tx pgx.Tx, y *yard) (int64, error) {
		if y.site != nil && *y.site == site {
			return 0, ErrSameSite
		}
		if err := lockMarket(ctx, tx, y.city); err != nil {
			return 0, err
		}
		if err := freeSite(ctx, tx, y.city, site); err != nil {
			return 0, err
		}
		if price != g.movePrice(y) {
			return 0, ErrOtherPrice
		}
		if price > 0 {
			if err := g.spendOn(ctx, tx, companyID, "land", about{yard: &y.id, what: "Move"}, entry{"property", -price}); err != nil {
				return 0, err
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET site_id = $2, shares_site = false, moves = moves + 1 WHERE id = $1`, y.id, site); err != nil {
			return 0, err
		}
		if y.callsAt != nil { // from the new place, the roads are others
			if err := endCalls(ctx, tx, y.id); err != nil {
				return 0, err
			}
			if err := g.nextCalls(ctx, tx, y.id, g.now()); err != nil {
				return 0, err
			}
		}
		return 0, remember(ctx, tx, y.id, g.now(), yardChange{what: "moved", site: y.site})
	})
	return err
}

// YardOnMap is a yard of any company as the map shows it.
type YardOnMap struct {
	ID         int64        `json:"id"`
	CompanyID  int64        `json:"companyId"`
	Name       string       `json:"name"` // of the company
	City       string       `json:"city"`
	Size       sim.YardSize `json:"size"`
	Site       SiteView     `json:"site"`
	Colours    [2]string    `json:"colours"`    // those of the first vehicle of the company
	IsBuilding bool         `json:"isBuilding"` // something is built there now
}

// YardMap returns the yards of everybody.
func (g *Game) YardMap(ctx context.Context) ([]YardOnMap, error) {
	rows, err := g.db.Query(ctx, `SELECT y.id, y.company_id, c.name, y.city_id, y.size, y.site_id, coalesce(k.model, $1), coalesce(k.look, '{}'),
			y.grows_until IS NOT NULL OR EXISTS (SELECT FROM building b WHERE b.yard_id = y.id AND b.site_until IS NOT NULL)
		FROM yard y JOIN company c ON c.id = y.company_id
		LEFT JOIN LATERAL (SELECT model, look FROM truck WHERE company_id = c.id AND gone_at IS NULL ORDER BY number LIMIT 1) k ON true
		WHERE y.left_at IS NULL AND y.site_id IS NOT NULL ORDER BY y.id`, inheritance[0].model)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v YardOnMap, err error) {
		var site *string
		var model string
		var look catalogue.Look
		err = row.Scan(&v.ID, &v.CompanyID, &v.Name, &v.City, &v.Size, &site, &model, &look, &v.IsBuilding)
		if s := siteView(site); s != nil {
			v.Site = *s
		}
		colours := catalogue.ModelByID(model).Colours(look)
		v.Colours = [2]string{colours["main"], colours["second"]}
		return v, err
	})
	return slices.DeleteFunc(list, func(v YardOnMap) bool { return v.Site.ID == "" }), err
}

// YardNews changes when something on that map has changed. The page asks for the whole
// list then.
func (g *Game) YardNews(ctx context.Context) (n int64, err error) {
	err = g.db.QueryRow(ctx, `SELECT last_value + is_called::int FROM yard_news`).Scan(&n)
	return n, err
}

// mapHasChanged has to come after the change, so that nobody reads the old map with the new
// number.
func (g *Game) mapHasChanged(ctx context.Context) error {
	_, err := g.db.Exec(ctx, `SELECT nextval('yard_news')`)
	return err
}
