package game

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A next load is worked out with the prices and the closed stops of now, whenever somebody
// asks. So when fuel gets another price, at midnight of the game or because an admin says
// so, it costs something else although nothing has happened to its vehicle. When a stop on
// its road closes or opens, it can fill up or take a break somewhere else. Then every
// server tells that to the players who are connected to it, but only to the company of the
// vehicle.

// fuelLevel is what all prices of fuel follow from, besides the secret of the world.
type fuelLevel struct {
	day       int
	perLitre  sim.Money
	countries fuelLevels
	yards     yardLevels // and those of the yards, which only an admin changes
}

func (g *Game) fuelLevel() fuelLevel {
	now := g.prices.now.Load()
	return fuelLevel{g.clock.Day(g.now()), now.rates.FuelPerLitre, now.fuel, now.yards}
}

// watchNextLoads tells about new prices and closed stops until ctx ends.
func (g *Game) watchNextLoads(ctx context.Context) {
	told := g.fuelLevel()
	for {
		again := maxSleep
		// An admin can have changed them on another server.
		err := g.refreshPrices(ctx)
		if err == nil {
			told, err = g.tellFuelPrices(ctx, told)
		}
		if err == nil {
			err = g.tellClosedStops(ctx)
		}
		if err != nil && ctx.Err() == nil {
			slog.Warn("tell what is new for the next loads", "error", err)
			again = retryDelay
		}
		timer := time.NewTimer(min(again, max(g.clock.DayStart(told.day+1).Sub(g.now()), 0)+time.Millisecond))
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-g.loadNews:
		case <-timer.C:
		}
		timer.Stop()
	}
}

// tellFuelPrices sends all vehicles again that have a next load with a tank, if fuel has
// another price than what was told before, and the yards with a station of their own, where
// it can be ordered. If an admin has changed what yards cost, it sends all of them. It
// returns what is told now.
func (g *Game) tellFuelPrices(ctx context.Context, told fuelLevel) (fuelLevel, error) {
	now := g.fuelLevel()
	if now == told {
		return told, nil
	}
	if now.yards != told.yards {
		if err := g.sendAgain(ctx, `SELECT DISTINCT company_id, 0::bigint FROM yard WHERE left_at IS NULL ORDER BY 1`); err != nil {
			return told, err
		}
		if told.yards = now.yards; now == told {
			return now, nil
		}
	}
	if err := g.sendAgain(ctx, `SELECT k.company_id, k.id FROM truck k WHERE EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting' AND b.fuel IS NOT NULL)
		UNION SELECT y.company_id, 0 FROM yard y JOIN building b ON b.yard_id = y.id AND b.kind = 'fuel' AND b.level > 0 ORDER BY 1, 2`); err != nil {
		return told, err
	}
	return now, nil
}

// tellClosedStops does the same for next loads whose roads lead past a stop that has just
// closed or opened.
func (g *Game) tellClosedStops(ctx context.Context) error {
	changed := g.shut.takeChanged()
	if len(changed) == 0 {
		return nil
	}
	err := g.sendNextLoads(ctx, `EXISTS (SELECT FROM route_cache r WHERE r.id IN (b.fetch_id, b.approach_id, b.route_id) AND jsonb_path_query_array(r.stops, '$[*].id') ?| $1)`, changed)
	if err != nil {
		g.shut.noteChanged(changed...) // for the next time
	}
	return err
}

// sendNextLoads sends all vehicles again that have some next load b.
func (g *Game) sendNextLoads(ctx context.Context, which string, args ...any) error {
	return g.sendAgain(ctx, `SELECT k.company_id, k.id FROM truck k WHERE EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting' AND `+which+`) ORDER BY k.company_id, k.id`, args...)
}

// sendAgain sends what a query returns: a company and one of its vehicles, or 0 for only
// what belongs to the company, in the order of the companies.
func (g *Game) sendAgain(ctx context.Context, query string, args ...any) error {
	rows, err := g.db.Query(ctx, query, args...)
	if err != nil {
		return err
	}
	type vehicle struct{ Company, ID int64 }
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[vehicle])
	if err != nil {
		return err
	}
	// Not all players at the same moment, because each one reads everything again. Those of
	// one company go together, so that it gets one message.
	const between, all = 20 * time.Millisecond, 10 * time.Second
	pause := min(between, all/time.Duration(len(list)+1))
	for i, v := range list {
		if i > 0 && v.Company != list[i-1].Company {
			wait(ctx, pause)
		}
		g.OnNextChange(v.Company, v.ID)
	}
	return nil
}

// loadsChanged wakes up whoever tells about that.
func (g *Game) loadsChanged() {
	select {
	case g.loadNews <- struct{}{}:
	default:
	}
}

// refreshPrices reads what admins have changed.
func (g *Game) refreshPrices(ctx context.Context) error {
	g.prices.change.Lock()
	defer g.prices.change.Unlock()
	p, err := readPrices(ctx, g.db, g.usualPrices())
	if err == nil {
		g.prices.now.Store(&p)
	}
	return err
}
