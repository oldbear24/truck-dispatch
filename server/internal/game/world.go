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
	{City{"olomouc", "Olomouc", "CZ", 17.2500, 49.5900}, sim.Flavour{
		Sends: []string{"food", "grain", "machinery"}, Needs: []string{"steel", "paper", "containers"}}, []string{"potatoes", "building_material"}},
	{City{"hradec", "Hradec Králové", "CZ", 15.8300, 50.2100}, sim.Flavour{
		Sends: []string{"machinery", "pallets", "furniture"}, Needs: []string{"steel", "containers", "timber"}}, []string{"potatoes", "plants"}},
	{City{"budejovice", "České Budějovice", "CZ", 14.4800, 48.9800}, sim.Flavour{
		Sends: []string{"beverages", "timber", "paper"}, Needs: []string{"grain", "car_parts", "containers"}}, []string{"cooled_food", "heating_material"}},
	{City{"usti", "Ústí nad Labem", "CZ", 14.0300, 50.6600}, sim.Flavour{
		Sends: []string{"pallets", "paper", "car_parts"}, Needs: []string{"timber", "grain", "food"}}, []string{"building_material", "heating_material"}},
	{City{"jihlava", "Jihlava", "CZ", 15.5900, 49.4000}, sim.Flavour{
		Sends: []string{"car_parts", "timber", "machinery"}, Needs: []string{"steel", "beverages", "paper"}}, []string{"potatoes", "cooled_food"}},
	{City{"chemnitz", "Chemnitz", "DE", 12.9200, 50.8300}, sim.Flavour{
		Sends: []string{"machinery", "car_parts", "furniture"}, Needs: []string{"steel", "food", "beverages"}}, []string{"building_material", "heating_material"}},
	{City{"cottbus", "Cottbus", "DE", 14.3300, 51.7500}, sim.Flavour{
		Sends: []string{"paper", "food", "timber"}, Needs: []string{"machinery", "parcels", "furniture"}}, []string{"potatoes", "heating_material"}},
	{City{"luebeck", "Lübeck", "DE", 10.6900, 53.8700}, sim.Flavour{
		Sends: []string{"paper", "timber", "containers", "food"}, Needs: []string{"machinery", "car_parts", "beverages"}}, []string{"cooled_food", "salt"}},
	{City{"bremen", "Bremen", "DE", 8.8000, 53.0800}, sim.Flavour{
		Sends: []string{"containers", "food", "beverages"}, Needs: []string{"car_parts", "grain", "timber"}}, []string{"plants", "cooled_food"}},
	{City{"braunschweig", "Braunschweig", "DE", 10.5200, 52.2700}, sim.Flavour{
		Sends: []string{"steel", "car_parts", "machinery"}, Needs: []string{"grain", "parcels", "pallets"}}, []string{"salt", "potatoes"}},
	{City{"stralsund", "Stralsund", "DE", 13.0800, 54.3000}, sim.Flavour{
		Sends: []string{"grain", "timber", "food"}, Needs: []string{"steel", "machinery", "beverages"}}, []string{"building_material", "cooled_food"}},
	{City{"goettingen", "Göttingen", "DE", 9.9300, 51.5300}, sim.Flavour{
		Sends: []string{"parcels", "machinery", "timber"}, Needs: []string{"food", "furniture", "beverages"}}, []string{"building_material", "heating_material"}},
	{City{"szczecin", "Szczecin", "PL", 14.5500, 53.4300}, sim.Flavour{
		Sends: []string{"containers", "machinery", "timber"}, Needs: []string{"grain", "steel", "furniture"}}, []string{"salt", "cooled_food"}},
	{City{"zielonagora", "Zielona Góra", "PL", 15.5100, 51.9400}, sim.Flavour{
		Sends: []string{"furniture", "timber", "beverages"}, Needs: []string{"machinery", "steel", "parcels"}}, []string{"plants", "heating_material"}},
	{City{"wroclaw", "Wrocław", "PL", 17.0300, 51.1100}, sim.Flavour{
		Sends: []string{"parcels", "machinery", "car_parts", "food"}, Needs: []string{"steel", "containers", "paper"}}, []string{"cooled_food", "plants"}},
	{City{"opole", "Opole", "PL", 17.9300, 50.6700}, sim.Flavour{
		Sends: []string{"food", "machinery", "car_parts"}, Needs: []string{"grain", "steel", "timber"}}, []string{"building_material", "potatoes"}},
	{City{"katowice", "Katowice", "PL", 19.0200, 50.2600}, sim.Flavour{
		Sends: []string{"steel", "car_parts", "machinery"}, Needs: []string{"timber", "food", "beverages"}}, []string{"heating_material", "building_material"}},
	{City{"liberec", "Liberec", "CZ", 15.0500, 50.7600}, sim.Flavour{
		Sends: []string{"car_parts", "pallets", "machinery"}, Needs: []string{"steel", "food", "containers"}}, []string{"building_material", "heating_material"}},
	{City{"frankfurtoder", "Frankfurt (Oder)", "DE", 14.5300, 52.3400}, sim.Flavour{
		Sends: []string{"steel", "paper", "pallets"}, Needs: []string{"timber", "machinery", "furniture"}}, []string{"potatoes", "heating_material"}},
	{City{"erfurt", "Erfurt", "DE", 11.0300, 50.9800}, sim.Flavour{
		Sends: []string{"parcels", "furniture", "machinery", "food"}, Needs: []string{"containers", "steel", "beverages"}}, []string{"plants", "potatoes"}},
	{City{"jena", "Jena", "DE", 11.5900, 50.9300}, sim.Flavour{
		Sends: []string{"machinery", "pallets", "paper"}, Needs: []string{"food", "timber", "containers"}}, []string{"building_material", "cooled_food"}},
	{City{"gera", "Gera", "DE", 12.0800, 50.8800}, sim.Flavour{
		Sends: []string{"beverages", "machinery", "furniture"}, Needs: []string{"grain", "steel", "parcels"}}, []string{"potatoes", "heating_material"}},
	{City{"bratislava", "Bratislava", "SK", 17.1700, 48.1700}, sim.Flavour{
		Sends: []string{"car_parts", "containers", "beverages", "parcels"}, Needs: []string{"steel", "grain", "furniture"}}, []string{"plants", "cooled_food"}},
	{City{"zilina", "Žilina", "SK", 18.7600, 49.2100}, sim.Flavour{
		Sends: []string{"car_parts", "paper", "timber"}, Needs: []string{"steel", "food", "containers"}}, []string{"building_material", "heating_material"}},
	{City{"kosice", "Košice", "SK", 21.2600, 48.6800}, sim.Flavour{
		Sends: []string{"steel", "machinery", "car_parts"}, Needs: []string{"food", "beverages", "parcels"}}, []string{"salt", "building_material"}},
	{City{"banskabystrica", "Banská Bystrica", "SK", 19.1500, 48.7000}, sim.Flavour{
		Sends: []string{"timber", "furniture", "pallets"}, Needs: []string{"grain", "machinery", "paper"}}, []string{"heating_material", "building_material"}},
	{City{"poprad", "Poprad", "SK", 20.3000, 49.0600}, sim.Flavour{
		Sends: []string{"machinery", "food", "pallets"}, Needs: []string{"steel", "paper", "beverages"}}, []string{"potatoes", "cooled_food"}},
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
		if err := placeOldRows(ctx, tx, a); err != nil {
			return err
		}
		return giveOffersTheirRoads(ctx, tx)
	})
	return clock, a, err
}

// Now returns the server's real time.
func (g *Game) Now() time.Time { return g.now() }

// Speed returns how many game hours pass per real hour in this world.
func (g *Game) Speed() float64 { return g.clock.Speed }
