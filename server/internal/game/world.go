package game

import (
	"context"
	"math/rand/v2"
	"slices"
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
	sim.Flavour             // from the first version on. Its order decides where the main place is and which roads come first.
	Seasonal    []string    // cargo that it also sends in the season in which it is wanted
	More        sim.Flavour // what came with the special trailers
}

// Special returns what a city sends and needs for special trailers.
func (c StartCity) Special() (f sim.Flavour) {
	_, sends := sim.Split(c.Sends)
	_, needs := sim.Split(c.Needs)
	return sim.Flavour{Sends: append(sends, c.More.Sends...), Needs: append(needs, c.More.Needs...)}
}

// StartCities are the first places to drive between. Everybody can read this
// source code, so it does not say which cities are good, and not all that they
// need: that is different in every world, see dealCharacters. Milestone 1
// replaces the list with generated region data.
var StartCities = []StartCity{
	{City{"prague", "Prague", "CZ", 14.6100, 50.1100}, sim.Flavour{
		Sends: []string{"beverages", "pallets", "machinery"}, Needs: []string{"containers", "food", "furniture", "paper"}}, []string{"building_material", "cooled_food"},
		sim.Flavour{Sends: []string{"sea_goods", "frozen_food"}, Needs: []string{"fish", "dairy", "sand"}}},
	{City{"brno", "Brno", "CZ", 16.6500, 49.1700}, sim.Flavour{
		Sends: []string{"machinery", "car_parts", "pallets"}, Needs: []string{"steel", "containers", "parcels", "timber"}}, []string{"plants", "potatoes"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{"coal"}}},
	{City{"ostrava", "Ostrava", "CZ", 18.2700, 49.8000}, sim.Flavour{
		Sends: []string{"steel", "paper"}, Needs: []string{"food", "machinery", "beverages"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"coal"}, Needs: []string{"sand", "grain"}}},
	{City{"plzen", "Plzeň", "CZ", 13.3600, 49.7200}, sim.Flavour{
		Sends: []string{"beverages", "machinery"}, Needs: []string{"steel", "grain", "paper", "furniture"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"sand", "dairy"}, Needs: []string{"coal"}}},
	{City{"dresden", "Dresden", "DE", 13.7200, 51.0800}, sim.Flavour{
		Sends: []string{"machinery", "paper", "food"}, Needs: []string{"steel", "containers", "beverages", "parcels"}}, []string{"plants", "heating_material"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{"coal", "fish"}}},
	{City{"leipzig", "Leipzig", "DE", 12.3900, 51.4000}, sim.Flavour{
		Sends: []string{"parcels", "car_parts", "food", "furniture", "pallets"}, Needs: []string{"containers", "steel", "paper", "beverages"}}, []string{"cooled_food", "heating_material"},
		sim.Flavour{Sends: []string{"sea_goods", "frozen_food"}, Needs: []string{"fish", "dairy"}}},
	{City{"berlin", "Berlin", "DE", 13.3300, 52.4400}, sim.Flavour{
		Sends: []string{"pallets", "furniture"}, Needs: []string{"food", "beverages", "parcels", "timber"}}, []string{"cooled_food", "potatoes"},
		sim.Flavour{Sends: []string{"frozen_food"}, Needs: []string{"fish", "dairy", "sand"}}},
	{City{"magdeburg", "Magdeburg", "DE", 11.6500, 52.1800}, sim.Flavour{
		Sends: []string{"grain", "food", "machinery"}, Needs: []string{"steel", "timber", "car_parts"}}, []string{"potatoes", "salt"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal"}}},
	{City{"hanover", "Hanover", "DE", 9.7300, 52.4300}, sim.Flavour{
		Sends: []string{"car_parts", "machinery", "food"}, Needs: []string{"steel", "grain", "parcels", "paper"}}, []string{"potatoes", "salt"},
		sim.Flavour{Sends: []string{"frozen_food", "sea_goods"}, Needs: []string{"containers", "fish"}}},
	{City{"hamburg", "Hamburg", "DE", 10.0700, 53.5300}, sim.Flavour{
		Sends: []string{"containers", "food", "paper"}, Needs: []string{"machinery", "car_parts", "grain", "steel"}}, []string{"plants", "salt"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"sea_goods", "frozen_food", "dairy"}}},
	{City{"kiel", "Kiel", "DE", 10.1300, 54.3000}, sim.Flavour{
		Sends: []string{"food", "paper"}, Needs: []string{"beverages", "car_parts", "furniture", "pallets"}}, []string{"plants", "cooled_food"},
		sim.Flavour{Sends: []string{"fish", "dairy"}, Needs: []string{"frozen_food", "sea_goods"}}},
	{City{"rostock", "Rostock", "DE", 12.1000, 54.1300}, sim.Flavour{
		Sends: []string{"timber", "grain", "paper"}, Needs: []string{"machinery", "food", "pallets"}}, []string{"building_material", "cooled_food", "heating_material"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"sea_goods", "sand", "frozen_food"}}},
	{City{"olomouc", "Olomouc", "CZ", 17.2500, 49.5900}, sim.Flavour{
		Sends: []string{"food", "grain", "machinery"}, Needs: []string{"steel", "paper", "containers", "car_parts"}}, []string{"potatoes", "building_material"},
		sim.Flavour{Needs: []string{"coal", "sand"}}},
	{City{"hradec", "Hradec Králové", "CZ", 15.8300, 50.2100}, sim.Flavour{
		Sends: []string{"machinery", "pallets", "furniture"}, Needs: []string{"steel", "containers", "timber", "food"}}, []string{"potatoes", "plants"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal", "grain"}}},
	{City{"budejovice", "České Budějovice", "CZ", 14.4800, 48.9800}, sim.Flavour{
		Sends: []string{"beverages", "timber", "paper"}, Needs: []string{"grain", "car_parts", "containers", "food", "parcels"}}, []string{"cooled_food", "heating_material"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"frozen_food"}}},
	{City{"usti", "Ústí nad Labem", "CZ", 14.0300, 50.6600}, sim.Flavour{
		Sends: []string{"pallets", "paper", "car_parts"}, Needs: []string{"timber", "grain", "food", "machinery"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal", "frozen_food"}}},
	{City{"jihlava", "Jihlava", "CZ", 15.5900, 49.4000}, sim.Flavour{
		Sends: []string{"car_parts", "timber", "machinery"}, Needs: []string{"steel", "beverages", "paper"}}, []string{"potatoes", "cooled_food"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"frozen_food"}}},
	{City{"chemnitz", "Chemnitz", "DE", 12.9200, 50.8300}, sim.Flavour{
		Sends: []string{"machinery", "car_parts", "furniture"}, Needs: []string{"steel", "food", "beverages"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{"containers"}}},
	{City{"cottbus", "Cottbus", "DE", 14.3300, 51.7500}, sim.Flavour{
		Sends: []string{"paper", "food", "timber"}, Needs: []string{"machinery", "parcels", "furniture"}}, []string{"potatoes", "heating_material"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal", "grain"}}},
	{City{"luebeck", "Lübeck", "DE", 10.6900, 53.8700}, sim.Flavour{
		Sends: []string{"paper", "timber", "containers", "food"}, Needs: []string{"machinery", "car_parts", "beverages"}}, []string{"cooled_food", "salt"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"sea_goods", "dairy"}}},
	{City{"bremen", "Bremen", "DE", 8.8000, 53.0800}, sim.Flavour{
		Sends: []string{"containers", "food", "beverages", "machinery"}, Needs: []string{"car_parts", "grain", "timber", "paper"}}, []string{"plants", "cooled_food"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"sea_goods", "dairy"}}},
	{City{"braunschweig", "Braunschweig", "DE", 10.5200, 52.2700}, sim.Flavour{
		Sends: []string{"steel", "car_parts", "machinery"}, Needs: []string{"grain", "parcels", "pallets", "food"}}, []string{"salt", "potatoes"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{"containers"}}},
	{City{"stralsund", "Stralsund", "DE", 13.0800, 54.3000}, sim.Flavour{
		Sends: []string{"grain", "timber", "food"}, Needs: []string{"steel", "machinery", "beverages"}}, []string{"building_material", "cooled_food"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"frozen_food", "sand", "sea_goods"}}},
	{City{"goettingen", "Göttingen", "DE", 9.9300, 51.5300}, sim.Flavour{
		Sends: []string{"parcels", "machinery", "timber"}, Needs: []string{"food", "furniture", "beverages"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"frozen_food", "fish"}}},
	{City{"szczecin", "Szczecin", "PL", 14.5500, 53.4300}, sim.Flavour{
		Sends: []string{"containers", "machinery", "timber"}, Needs: []string{"grain", "steel", "furniture", "food"}}, []string{"salt", "cooled_food"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"sea_goods", "dairy"}}},
	{City{"zielonagora", "Zielona Góra", "PL", 15.5100, 51.9400}, sim.Flavour{
		Sends: []string{"furniture", "timber", "beverages"}, Needs: []string{"machinery", "steel", "parcels"}}, []string{"plants", "heating_material"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal", "grain"}}},
	{City{"wroclaw", "Wrocław", "PL", 17.0300, 51.1100}, sim.Flavour{
		Sends: []string{"parcels", "machinery", "car_parts", "food"}, Needs: []string{"steel", "containers", "paper", "beverages"}}, []string{"cooled_food", "plants"},
		sim.Flavour{Sends: []string{"sea_goods", "frozen_food"}, Needs: []string{"fish", "coal"}}},
	{City{"opole", "Opole", "PL", 17.9300, 50.6700}, sim.Flavour{
		Sends: []string{"food", "machinery", "car_parts"}, Needs: []string{"grain", "steel", "timber", "beverages"}}, []string{"building_material", "potatoes"},
		sim.Flavour{Sends: []string{"sand", "dairy"}, Needs: []string{"coal", "containers"}}},
	{City{"katowice", "Katowice", "PL", 19.0200, 50.2600}, sim.Flavour{
		Sends: []string{"steel", "car_parts", "machinery"}, Needs: []string{"timber", "food", "beverages"}}, []string{"heating_material", "building_material"},
		sim.Flavour{Sends: []string{"coal"}, Needs: []string{"sand", "containers", "frozen_food"}}},
	{City{"liberec", "Liberec", "CZ", 15.0500, 50.7600}, sim.Flavour{
		Sends: []string{"car_parts", "pallets", "machinery"}, Needs: []string{"steel", "food", "containers", "paper"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{}}},
	{City{"frankfurtoder", "Frankfurt (Oder)", "DE", 14.5300, 52.3400}, sim.Flavour{
		Sends: []string{"steel", "paper", "pallets"}, Needs: []string{"timber", "machinery", "furniture"}}, []string{"potatoes", "heating_material"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal", "grain"}}},
	{City{"erfurt", "Erfurt", "DE", 11.0300, 50.9800}, sim.Flavour{
		Sends: []string{"parcels", "furniture", "machinery", "food"}, Needs: []string{"containers", "steel", "beverages", "paper"}}, []string{"plants", "potatoes"},
		sim.Flavour{Sends: []string{"grain", "dairy"}, Needs: []string{"fish", "sand"}}},
	{City{"jena", "Jena", "DE", 11.5900, 50.9300}, sim.Flavour{
		Sends: []string{"machinery", "pallets", "paper"}, Needs: []string{"food", "timber", "containers", "parcels"}}, []string{"building_material", "cooled_food"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{"sand", "frozen_food"}}},
	{City{"gera", "Gera", "DE", 12.0800, 50.8800}, sim.Flavour{
		Sends: []string{"beverages", "machinery", "furniture"}, Needs: []string{"grain", "steel", "parcels", "car_parts"}}, []string{"potatoes", "heating_material"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"coal", "dairy"}}},
	{City{"bratislava", "Bratislava", "SK", 17.1700, 48.1700}, sim.Flavour{
		Sends: []string{"car_parts", "containers", "beverages", "parcels"}, Needs: []string{"steel", "grain", "furniture", "paper"}}, []string{"plants", "cooled_food"},
		sim.Flavour{Sends: []string{"sand", "dairy"}, Needs: []string{"sea_goods", "frozen_food"}}},
	{City{"zilina", "Žilina", "SK", 18.7600, 49.2100}, sim.Flavour{
		Sends: []string{"car_parts", "paper", "timber"}, Needs: []string{"steel", "food", "containers", "beverages"}}, []string{"building_material", "heating_material"},
		sim.Flavour{Sends: []string{"sand", "sea_goods"}, Needs: []string{"coal", "frozen_food"}}},
	{City{"kosice", "Košice", "SK", 21.2600, 48.6800}, sim.Flavour{
		Sends: []string{"steel", "machinery", "car_parts"}, Needs: []string{"food", "beverages", "parcels"}}, []string{"salt", "building_material"},
		sim.Flavour{Sends: []string{"containers", "frozen_food", "grain"}, Needs: []string{"coal", "fish"}}},
	{City{"banskabystrica", "Banská Bystrica", "SK", 19.1500, 48.7000}, sim.Flavour{
		Sends: []string{"timber", "furniture", "pallets"}, Needs: []string{"grain", "machinery", "paper", "steel"}}, []string{"heating_material", "building_material"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"coal", "frozen_food"}}},
	{City{"poprad", "Poprad", "SK", 20.3000, 49.0600}, sim.Flavour{
		Sends: []string{"machinery", "food", "pallets"}, Needs: []string{"steel", "paper", "beverages"}}, []string{"potatoes", "cooled_food"},
		sim.Flavour{Sends: []string{"dairy", "sand"}, Needs: []string{"fish", "grain"}}},
	{City{"munich", "Munich", "DE", 11.7000, 48.2000}, sim.Flavour{
		Sends: []string{"car_parts", "beverages", "machinery", "parcels"}, Needs: []string{"steel", "paper", "furniture", "food"}}, []string{"cooled_food", "plants"},
		sim.Flavour{Sends: []string{"sea_goods", "dairy"}, Needs: []string{"containers", "fish", "frozen_food"}}},
	{City{"nuremberg", "Nuremberg", "DE", 11.0700, 49.4000}, sim.Flavour{
		Sends: []string{"parcels", "machinery", "pallets", "food"}, Needs: []string{"steel", "beverages", "paper", "timber"}}, []string{"building_material", "cooled_food"},
		sim.Flavour{Sends: []string{"sea_goods"}, Needs: []string{"containers", "fish", "sand"}}},
	{City{"regensburg", "Regensburg", "DE", 12.1500, 49.0200}, sim.Flavour{
		Sends: []string{"car_parts", "machinery", "pallets"}, Needs: []string{"steel", "food", "paper", "furniture"}}, []string{"building_material", "potatoes"},
		sim.Flavour{Sends: []string{"grain", "sea_goods"}, Needs: []string{"coal", "containers"}}},
	{City{"augsburg", "Augsburg", "DE", 10.8900, 48.4100}, sim.Flavour{
		Sends: []string{"machinery", "paper", "car_parts"}, Needs: []string{"steel", "timber", "beverages", "parcels"}}, []string{"cooled_food", "potatoes"},
		sim.Flavour{Sends: []string{"sand", "dairy"}, Needs: []string{"coal", "frozen_food"}}},
	{City{"wuerzburg", "Würzburg", "DE", 9.9600, 49.8000}, sim.Flavour{
		Sends: []string{"machinery", "beverages", "furniture"}, Needs: []string{"steel", "paper", "parcels", "food"}}, []string{"plants", "potatoes"},
		sim.Flavour{Sends: []string{"grain", "sand"}, Needs: []string{"coal", "dairy"}}},
	{City{"passau", "Passau", "DE", 13.4000, 48.5800}, sim.Flavour{
		Sends: []string{"timber", "car_parts", "machinery"}, Needs: []string{"steel", "food", "furniture", "parcels"}}, []string{"heating_material", "cooled_food"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"grain", "frozen_food"}}},
	{City{"vienna", "Vienna", "AT", 16.4500, 48.1500}, sim.Flavour{
		Sends: []string{"parcels", "food", "pallets", "machinery"}, Needs: []string{"beverages", "furniture", "paper", "car_parts"}}, []string{"plants", "cooled_food"},
		sim.Flavour{Sends: []string{"sea_goods", "frozen_food"}, Needs: []string{"containers", "fish", "dairy"}}},
	{City{"linz", "Linz", "AT", 14.3300, 48.2800}, sim.Flavour{
		Sends: []string{"steel", "machinery", "food"}, Needs: []string{"timber", "car_parts", "beverages", "paper"}}, []string{"salt", "building_material"},
		sim.Flavour{Sends: []string{"containers", "grain"}, Needs: []string{"coal", "sea_goods"}}},
	{City{"salzburg", "Salzburg", "AT", 13.0300, 47.8300}, sim.Flavour{
		Sends: []string{"beverages", "parcels", "timber"}, Needs: []string{"machinery", "paper", "food", "steel"}}, []string{"salt", "cooled_food"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"frozen_food", "grain", "fish"}}},
	{City{"graz", "Graz", "AT", 15.4400, 47.0200}, sim.Flavour{
		Sends: []string{"car_parts", "paper", "machinery"}, Needs: []string{"steel", "food", "timber", "beverages"}}, []string{"plants", "building_material"},
		sim.Flavour{Sends: []string{"sand", "sea_goods"}, Needs: []string{"coal", "containers"}}},
	{City{"innsbruck", "Innsbruck", "AT", 11.4300, 47.2700}, sim.Flavour{
		Sends: []string{"timber", "machinery", "food"}, Needs: []string{"beverages", "furniture", "parcels", "steel"}}, []string{"heating_material", "building_material"},
		sim.Flavour{Sends: []string{"sand", "dairy"}, Needs: []string{"frozen_food", "fish"}}},
	{City{"klagenfurt", "Klagenfurt", "AT", 14.3200, 46.6300}, sim.Flavour{
		Sends: []string{"timber", "pallets", "machinery"}, Needs: []string{"food", "car_parts", "furniture", "paper"}}, []string{"heating_material", "cooled_food"},
		sim.Flavour{Sends: []string{"dairy", "containers"}, Needs: []string{"frozen_food", "sea_goods"}}},
	{City{"warsaw", "Warsaw", "PL", 20.8800, 52.2500}, sim.Flavour{
		Sends: []string{"parcels", "food", "machinery", "pallets"}, Needs: []string{"beverages", "furniture", "paper", "car_parts"}}, []string{"plants", "cooled_food"},
		sim.Flavour{Sends: []string{"frozen_food", "sea_goods"}, Needs: []string{"fish", "sand", "containers"}}},
	{City{"lodz", "Łódź", "PL", 19.5200, 51.8000}, sim.Flavour{
		Sends: []string{"machinery", "furniture", "parcels"}, Needs: []string{"steel", "food", "timber", "beverages"}}, []string{"building_material", "plants"},
		sim.Flavour{Sends: []string{"sea_goods", "sand"}, Needs: []string{"containers", "frozen_food"}}},
	{City{"poznan", "Poznań", "PL", 17.0200, 52.3700}, sim.Flavour{
		Sends: []string{"car_parts", "food", "parcels"}, Needs: []string{"steel", "paper", "timber", "beverages"}}, []string{"potatoes", "cooled_food"},
		sim.Flavour{Sends: []string{"dairy", "sea_goods"}, Needs: []string{"fish", "containers"}}},
	{City{"gdansk", "Gdańsk", "PL", 18.5500, 54.4000}, sim.Flavour{
		Sends: []string{"timber", "machinery", "paper"}, Needs: []string{"food", "furniture", "car_parts", "steel"}}, []string{"building_material", "salt"},
		sim.Flavour{Sends: []string{"containers", "fish"}, Needs: []string{"sea_goods", "grain", "dairy"}}},
	{City{"krakow", "Kraków", "PL", 19.9900, 50.0600}, sim.Flavour{
		Sends: []string{"steel", "beverages", "parcels"}, Needs: []string{"timber", "car_parts", "furniture", "paper"}}, []string{"salt", "building_material"},
		sim.Flavour{Sends: []string{"frozen_food", "sea_goods"}, Needs: []string{"containers", "sand", "fish"}}},
	{City{"bydgoszcz", "Bydgoszcz", "PL", 18.0300, 53.1000}, sim.Flavour{
		Sends: []string{"machinery", "paper", "pallets"}, Needs: []string{"steel", "food", "beverages", "parcels"}}, []string{"building_material", "potatoes"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"grain", "frozen_food"}}},
	{City{"torun", "Toruń", "PL", 18.6500, 53.0500}, sim.Flavour{
		Sends: []string{"food", "pallets", "machinery"}, Needs: []string{"paper", "timber", "furniture", "steel"}}, []string{"plants", "heating_material"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"grain", "fish"}}},
	{City{"lublin", "Lublin", "PL", 22.6200, 51.2400}, sim.Flavour{
		Sends: []string{"food", "beverages", "machinery"}, Needs: []string{"steel", "furniture", "car_parts", "paper"}}, []string{"potatoes", "cooled_food"},
		sim.Flavour{Sends: []string{"grain"}, Needs: []string{"coal", "sand"}}},
	{City{"rzeszow", "Rzeszów", "PL", 21.9900, 50.0700}, sim.Flavour{
		Sends: []string{"machinery", "car_parts", "furniture"}, Needs: []string{"food", "steel", "parcels", "beverages"}}, []string{"building_material", "potatoes"},
		sim.Flavour{Sends: []string{"sand", "grain"}, Needs: []string{"dairy", "frozen_food"}}},
	{City{"bialystok", "Białystok", "PL", 23.1100, 53.1300}, sim.Flavour{
		Sends: []string{"timber", "machinery", "beverages"}, Needs: []string{"food", "paper", "parcels", "car_parts"}}, []string{"heating_material", "plants"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"grain", "coal"}}},
	{City{"olsztyn", "Olsztyn", "PL", 20.5000, 53.7800}, sim.Flavour{
		Sends: []string{"furniture", "car_parts", "timber"}, Needs: []string{"machinery", "beverages", "parcels", "steel"}}, []string{"cooled_food", "heating_material"},
		sim.Flavour{Sends: []string{"dairy", "frozen_food"}, Needs: []string{"coal", "sand"}}},
	{City{"helsinki", "Helsinki", "FI", 25.1000, 60.2300}, sim.Flavour{
		Sends: []string{"parcels", "food", "machinery"}, Needs: []string{"beverages", "furniture", "paper", "timber"}}, []string{"plants", "cooled_food"},
		sim.Flavour{Sends: []string{"sea_goods", "frozen_food"}, Needs: []string{"containers", "fish", "dairy"}}},
	{City{"turku", "Turku", "FI", 22.2600, 60.4700}, sim.Flavour{
		Sends: []string{"machinery", "food", "pallets"}, Needs: []string{"steel", "furniture", "parcels", "beverages"}}, []string{"building_material", "cooled_food"},
		sim.Flavour{Sends: []string{"fish", "sea_goods"}, Needs: []string{"grain", "frozen_food"}}},
	{City{"tampere", "Tampere", "FI", 23.7300, 61.4700}, sim.Flavour{
		Sends: []string{"machinery", "paper", "parcels"}, Needs: []string{"food", "steel", "beverages", "car_parts"}}, []string{"building_material", "plants"},
		sim.Flavour{Sends: []string{"containers"}, Needs: []string{"sea_goods", "fish", "dairy"}}},
	{City{"lahti", "Lahti", "FI", 25.6600, 60.9700}, sim.Flavour{
		Sends: []string{"furniture", "beverages", "timber"}, Needs: []string{"machinery", "paper", "parcels", "steel"}}, []string{"potatoes", "heating_material"},
		sim.Flavour{Sends: []string{"grain", "sand"}, Needs: []string{"frozen_food"}}},
	{City{"jyvaskyla", "Jyväskylä", "FI", 25.7500, 62.2600}, sim.Flavour{
		Sends: []string{"paper", "machinery", "timber"}, Needs: []string{"food", "beverages", "furniture", "car_parts"}}, []string{"heating_material", "building_material"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"dairy", "grain"}}},
	{City{"kuopio", "Kuopio", "FI", 27.6700, 62.8700}, sim.Flavour{
		Sends: []string{"timber", "food", "pallets"}, Needs: []string{"machinery", "beverages", "steel", "parcels"}}, []string{"heating_material", "cooled_food"},
		sim.Flavour{Sends: []string{"dairy"}, Needs: []string{"fish", "sand"}}},
	{City{"vaasa", "Vaasa", "FI", 21.6700, 63.0800}, sim.Flavour{
		Sends: []string{"machinery", "car_parts", "pallets"}, Needs: []string{"steel", "food", "furniture", "timber"}}, []string{"potatoes", "salt"},
		sim.Flavour{Sends: []string{"grain"}, Needs: []string{"frozen_food", "sea_goods"}}},
	{City{"oulu", "Oulu", "FI", 25.4700, 65.0000}, sim.Flavour{
		Sends: []string{"paper", "steel", "machinery"}, Needs: []string{"food", "parcels", "beverages", "furniture"}}, []string{"salt", "building_material"},
		sim.Flavour{Sends: []string{"fish"}, Needs: []string{"containers", "dairy"}}},
	{City{"rovaniemi", "Rovaniemi", "FI", 25.7100, 66.4900}, sim.Flavour{
		Sends: []string{"timber", "parcels", "furniture"}, Needs: []string{"food", "beverages", "machinery", "pallets"}}, []string{"heating_material", "plants"},
		sim.Flavour{Sends: []string{"sand"}, Needs: []string{"frozen_food", "grain"}}},
}

// createWorld fills an empty database. On an existing one it only adds what is
// missing and returns the stored clock: speed applies to new worlds, because
// changing it later would shift every trip already on the road.
func createWorld(ctx context.Context, db *pgxpool.Pool, now time.Time, speed float64, rng *rand.Rand, only []string) (clock sim.Clock, a atlas, err error) {
	err = pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error {
		_, err := tx.Exec(ctx, `INSERT INTO world (epoch, speed) VALUES ($1, $2) ON CONFLICT DO NOTHING`, now, speed)
		if err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT epoch, speed FROM world`).Scan(&clock.Epoch, &clock.Speed); err != nil {
			return err
		}
		for _, c := range StartCities {
			if only != nil && !slices.Contains(only, c.ID) {
				continue
			}
			if _, err := tx.Exec(ctx, `INSERT INTO city (id, name, country, lon, lat) VALUES ($1, $2, $3, $4, $5)
				ON CONFLICT (id) DO NOTHING`, c.ID, c.Name, c.Country, c.Lon, c.Lat); err != nil {
				return err
			}
		}
		if err := dealCharacters(ctx, tx, rng); err != nil {
			return err
		}
		if err := addPlaces(ctx, tx, only); err != nil {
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
