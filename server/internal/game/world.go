package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type City struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Country string  `json:"country"`
	Lon     float64 `json:"lon"`
	Lat     float64 `json:"lat"`
}

// First places to drive between. Milestone 1 replaces this list with generated
// region data.
var startCities = []City{
	{"prague", "Prague", "CZ", 14.6100, 50.1100},
	{"brno", "Brno", "CZ", 16.6500, 49.1700},
	{"ostrava", "Ostrava", "CZ", 18.2700, 49.8000},
	{"plzen", "Plzeň", "CZ", 13.3600, 49.7200},
	{"dresden", "Dresden", "DE", 13.7200, 51.0800},
	{"leipzig", "Leipzig", "DE", 12.3900, 51.4000},
	{"berlin", "Berlin", "DE", 13.3300, 52.4400},
	{"magdeburg", "Magdeburg", "DE", 11.6500, 52.1800},
	{"hanover", "Hanover", "DE", 9.7300, 52.4300},
	{"hamburg", "Hamburg", "DE", 10.0700, 53.5300},
	{"kiel", "Kiel", "DE", 10.1300, 54.3000},
	{"rostock", "Rostock", "DE", 12.1000, 54.1300},
}

var startTrucks = []struct{ name, city string }{
	{"Truck 1", "prague"},
	{"Truck 2", "hamburg"},
}

// createWorld fills an empty database. On an existing one it only returns the
// stored clock: speed applies to new worlds, because changing it later would
// shift every trip already on the road.
func createWorld(ctx context.Context, db *pgxpool.Pool, now time.Time, speed float64) (sim.Clock, error) {
	var clock sim.Clock
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `INSERT INTO world (epoch, speed) VALUES ($1, $2) ON CONFLICT DO NOTHING`, now, speed)
		if err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT epoch, speed FROM world`).Scan(&clock.Epoch, &clock.Speed); err != nil {
			return err
		}
		for _, c := range startCities {
			if _, err := tx.Exec(ctx, `INSERT INTO city (id, name, country, lon, lat) VALUES ($1, $2, $3, $4, $5)
				ON CONFLICT (id) DO NOTHING`, c.ID, c.Name, c.Country, c.Lon, c.Lat); err != nil {
				return err
			}
		}
		if tag.RowsAffected() == 0 {
			return nil
		}
		rested := sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}
		for _, t := range startTrucks {
			if _, err := tx.Exec(ctx, `INSERT INTO truck (name, city_id, hours, hours_at) VALUES ($1, $2, $3, $4)`,
				t.name, t.city, rested, now); err != nil {
				return err
			}
		}
		return nil
	})
	return clock, err
}

// Now returns the server's real time.
func (g *Game) Now() time.Time { return g.now() }

// Speed returns how many game hours pass per real hour in this world.
func (g *Game) Speed() float64 { return g.clock.Speed }
