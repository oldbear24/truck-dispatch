package game

import (
	"context"
	"math/rand/v2"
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

// StartCity is a city with the public part of its character.
type StartCity struct {
	City
	sim.Flavour
	Seasonal []string // cargo that it also sends in the season in which it is wanted
}

// StartCities are the first places to drive between. Everybody can read this
// source code, so it does not say which cities are good, and not all that they
// need: that is different in every world, see dealCharacters. Milestone 1
// replaces the list with generated region data.
var StartCities = []StartCity{
	{City{"prague", "Prague", "CZ", 14.6100, 50.1100}, sim.Flavour{
		Sends: []string{"beverages", "pallets", "machinery"}, Needs: []string{"containers", "food", "furniture"}}, []string{"building_material", "cooled_food"}},
	{City{"brno", "Brno", "CZ", 16.6500, 49.1700}, sim.Flavour{
		Sends: []string{"machinery", "car_parts", "pallets"}, Needs: []string{"steel", "containers", "parcels"}}, []string{"plants", "potatoes"}},
	{City{"ostrava", "Ostrava", "CZ", 18.2700, 49.8000}, sim.Flavour{
		Sends: []string{"steel", "paper"}, Needs: []string{"food", "machinery", "beverages"}}, []string{"building_material", "heating_material"}},
	{City{"plzen", "Plzeň", "CZ", 13.3600, 49.7200}, sim.Flavour{
		Sends: []string{"beverages", "machinery"}, Needs: []string{"steel", "grain", "paper"}}, []string{"building_material", "heating_material"}},
	{City{"dresden", "Dresden", "DE", 13.7200, 51.0800}, sim.Flavour{
		Sends: []string{"machinery", "paper", "food"}, Needs: []string{"steel", "containers", "beverages"}}, []string{"plants", "heating_material"}},
	{City{"leipzig", "Leipzig", "DE", 12.3900, 51.4000}, sim.Flavour{
		Sends: []string{"parcels", "car_parts", "food", "furniture", "pallets"}, Needs: []string{"containers", "steel", "paper"}}, []string{"cooled_food", "heating_material"}},
	{City{"berlin", "Berlin", "DE", 13.3300, 52.4400}, sim.Flavour{
		Sends: []string{"pallets", "furniture"}, Needs: []string{"food", "beverages", "parcels", "timber"}}, []string{"cooled_food", "potatoes"}},
	{City{"magdeburg", "Magdeburg", "DE", 11.6500, 52.1800}, sim.Flavour{
		Sends: []string{"grain", "food", "machinery"}, Needs: []string{"steel", "timber", "car_parts"}}, []string{"potatoes", "salt"}},
	{City{"hanover", "Hanover", "DE", 9.7300, 52.4300}, sim.Flavour{
		Sends: []string{"car_parts", "machinery", "food"}, Needs: []string{"steel", "grain", "parcels"}}, []string{"potatoes", "salt"}},
	{City{"hamburg", "Hamburg", "DE", 10.0700, 53.5300}, sim.Flavour{
		Sends: []string{"containers", "food", "paper"}, Needs: []string{"machinery", "car_parts", "grain"}}, []string{"plants", "salt"}},
	{City{"kiel", "Kiel", "DE", 10.1300, 54.3000}, sim.Flavour{
		Sends: []string{"food", "paper"}, Needs: []string{"beverages", "car_parts", "furniture", "pallets"}}, []string{"plants", "cooled_food"}},
	{City{"rostock", "Rostock", "DE", 12.1000, 54.1300}, sim.Flavour{
		Sends: []string{"timber", "grain"}, Needs: []string{"machinery", "food", "pallets"}}, []string{"building_material", "cooled_food", "heating_material"}},
}

// createWorld fills an empty database. On an existing one it only adds what is
// missing and returns the stored clock: speed applies to new worlds, because
// changing it later would shift every trip already on the road.
func createWorld(ctx context.Context, db *pgxpool.Pool, now time.Time, speed float64, rng *rand.Rand) (clock sim.Clock, a atlas, err error) {
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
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
		if err := dealCharacters(ctx, tx, rng); err != nil {
			return err
		}
		if err := addPlaces(ctx, tx); err != nil {
			return err
		}
		if a, err = readAtlas(ctx, tx); err != nil {
			return err
		}
		return placeOldRows(ctx, tx, a)
	})
	return clock, a, err
}

// Now returns the server's real time.
func (g *Game) Now() time.Time { return g.now() }

// Speed returns how many game hours pass per real hour in this world.
func (g *Game) Speed() float64 { return g.clock.Speed }
