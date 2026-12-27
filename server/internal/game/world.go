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

// StartCity is a city with the character of its market. Players find the
// character out by driving, so it must never leave the server.
type StartCity struct {
	City
	sim.Character
}

// StartCities are the first places to drive between. Milestone 1 replaces this
// list with generated region data.
var StartCities = []StartCity{
	{City{"prague", "Prague", "CZ", 14.6100, 50.1100}, sim.Character{
		Sends: []string{"beverages", "pallets", "machinery"}, Needs: []string{"containers", "food", "furniture", "parcels"},
		Loads: 6, Pay: 0.92}},
	{City{"brno", "Brno", "CZ", 16.6500, 49.1700}, sim.Character{
		Sends: []string{"machinery", "car_parts", "pallets"}, Needs: []string{"steel", "containers", "parcels"},
		Loads: 5, Pay: 0.95}},
	{City{"ostrava", "Ostrava", "CZ", 18.2700, 49.8000}, sim.Character{
		Sends: []string{"steel", "paper"}, Needs: []string{"food", "machinery", "beverages"},
		Loads: 4, Pay: 0.85}},
	{City{"plzen", "Plzeň", "CZ", 13.3600, 49.7200}, sim.Character{
		Sends: []string{"beverages", "machinery"}, Needs: []string{"steel", "grain", "paper"},
		Loads: 4, Pay: 0.90}},
	{City{"dresden", "Dresden", "DE", 13.7200, 51.0800}, sim.Character{
		Sends: []string{"machinery", "paper", "food"}, Needs: []string{"steel", "containers", "beverages"},
		Loads: 4, Pay: 0.95}},
	{City{"leipzig", "Leipzig", "DE", 12.3900, 51.4000}, sim.Character{
		Sends: []string{"parcels", "car_parts", "food", "furniture", "pallets"}, Needs: []string{"containers", "steel", "paper"},
		Loads: 9, Pay: 1.05}},
	{City{"berlin", "Berlin", "DE", 13.3300, 52.4400}, sim.Character{
		Sends: []string{"pallets", "furniture"}, Needs: []string{"food", "beverages", "parcels", "paper", "timber", "containers"},
		Loads: 2, Pay: 0.72}},
	{City{"magdeburg", "Magdeburg", "DE", 11.6500, 52.1800}, sim.Character{
		Sends: []string{"grain", "food", "machinery"}, Needs: []string{"steel", "timber"},
		Loads: 4, Pay: 0.86}},
	{City{"hanover", "Hanover", "DE", 9.7300, 52.4300}, sim.Character{
		Sends: []string{"car_parts", "machinery", "food"}, Needs: []string{"steel", "grain"},
		Loads: 6, Pay: 1.02}},
	{City{"hamburg", "Hamburg", "DE", 10.0700, 53.5300}, sim.Character{
		Sends: []string{"containers", "food", "paper"}, Needs: []string{"machinery", "car_parts", "grain"},
		Loads: 8, Pay: 1.10}},
	{City{"kiel", "Kiel", "DE", 10.1300, 54.3000}, sim.Character{
		Sends: []string{"food", "paper"}, Needs: []string{"beverages", "car_parts", "furniture", "pallets"},
		Loads: 2, Pay: 0.75}},
	{City{"rostock", "Rostock", "DE", 12.1000, 54.1300}, sim.Character{
		Sends: []string{"timber", "grain"}, Needs: []string{"machinery", "food", "pallets"},
		Loads: 3, Pay: 0.75}},
}

// characterOf is the only place that knows where characters come from.
func characterOf(city string) sim.Character {
	for _, c := range StartCities {
		if c.ID == city {
			return c.Character
		}
	}
	return sim.Ordinary
}

// createWorld fills an empty database. On an existing one it only returns the
// stored clock: speed applies to new worlds, because changing it later would
// shift every trip already on the road.
func createWorld(ctx context.Context, db *pgxpool.Pool, now time.Time, speed float64) (sim.Clock, error) {
	var clock sim.Clock
	err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO world (epoch, speed) VALUES ($1, $2) ON CONFLICT DO NOTHING`, now, speed)
		if err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT epoch, speed FROM world`).Scan(&clock.Epoch, &clock.Speed); err != nil {
			return err
		}
		for _, c := range StartCities {
			if _, err := tx.Exec(ctx, `INSERT INTO city (id, name, country, lon, lat) VALUES ($1, $2, $3, $4, $5)
				ON CONFLICT (id) DO NOTHING`, c.ID, c.Name, c.Country, c.Lon, c.Lat); err != nil {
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
