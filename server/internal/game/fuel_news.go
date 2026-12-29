package game

import (
	"context"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A next load is worked out with the prices of now, whenever somebody asks. So when fuel
// gets another price, at midnight of the game or because an admin says so, it costs
// something else although nothing has happened to its vehicle. Then every server tells
// that to the players who are connected to it, but only to the company of the vehicle.

// fuelLevel is what all prices of fuel follow from, besides the secret of the world.
type fuelLevel struct {
	day       int
	perLitre  sim.Money
	countries fuelLevels
}

func (g *Game) fuelLevel() fuelLevel {
	now := g.prices.now.Load()
	return fuelLevel{g.clock.Day(g.now()), now.rates.FuelPerLitre, now.fuel}
}

// watchFuelPrices tells about new prices until ctx ends.
func (g *Game) watchFuelPrices(ctx context.Context) {
	told := g.fuelLevel()
	for {
		again := maxSleep
		// An admin can have changed them on another server.
		err := g.refreshPrices(ctx)
		if err == nil {
			told, err = g.tellFuelPrices(ctx, told)
		}
		if err != nil && ctx.Err() == nil {
			slog.Warn("tell about new prices of fuel", "error", err)
			again = retryDelay
		}
		timer := time.NewTimer(min(again, max(g.clock.DayStart(told.day+1).Sub(g.now()), 0)+time.Millisecond))
		select {
		case <-ctx.Done():
			timer.Stop()
			return
		case <-g.newPrices:
		case <-timer.C:
		}
		timer.Stop()
	}
}

// tellFuelPrices sends all vehicles again that have a next load with a tank, if fuel has
// another price than what was told before. It returns what is told now.
func (g *Game) tellFuelPrices(ctx context.Context, told fuelLevel) (fuelLevel, error) {
	now := g.fuelLevel()
	if now == told {
		return told, nil
	}
	rows, err := g.db.Query(ctx, `SELECT k.company_id, k.id FROM truck k WHERE EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting' AND b.fuel IS NOT NULL) ORDER BY k.company_id, k.id`)
	if err != nil {
		return told, err
	}
	type vehicle struct{ Company, ID int64 }
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[vehicle])
	if err != nil {
		return told, err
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
	return now, nil
}

// refreshPrices reads what admins have changed.
func (g *Game) refreshPrices(ctx context.Context) error {
	g.prices.change.Lock()
	defer g.prices.change.Unlock()
	p, err := readPrices(ctx, g.db)
	if err == nil {
		g.prices.now.Store(&p)
	}
	return err
}
