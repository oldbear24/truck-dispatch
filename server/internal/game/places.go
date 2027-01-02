package game

import (
	"cmp"
	"context"
	"math"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Place is where vehicles load and unload.
type Place struct {
	ID   string        `json:"id"`
	Name string        `json:"name"`
	Kind sim.PlaceKind `json:"kind"`
	Lon  float64       `json:"lon"`
	Lat  float64       `json:"lat"`
}

func (p Place) rules() sim.Place { return sim.Place{ID: p.ID, Kind: p.Kind} }

// town is what everybody may know about a city. Of its character, that is only
// what it sends.
type town struct {
	name     string
	country  string
	land     string // see growth. Only ferries lead from one to another.
	lon, lat float64
	sends    []string // the most common first
	seasonal []string // what it sends in some seasons
	more     []string // what it sends besides, for special trailers
	isPort   bool     // on a river, so that it sends more during a drought
	places   []Place  // first the main one, where most freight starts
	others   []string // the other cities, the nearest first
	land     string   // see growth, not for players
}

// atlas holds all cities with their places. It does not change while the server
// runs.
type atlas map[string]*town

// placesFor returns the places where a type of vehicle finds freight, the main
// one first.
func (t *town) placesFor(v sim.VehicleType) (list []Place) {
	for _, p := range t.places {
		if v.Suits(p.Kind) {
			list = append(list, p)
		}
	}
	return list
}

func (a atlas) cityOf(place string) string {
	for city, t := range a {
		if slices.ContainsFunc(t.places, func(p Place) bool { return p.ID == place }) {
			return city
		}
	}
	return ""
}

// suitable returns the places of a city for a cargo, the main one first.
func (a atlas) suitable(city, cargo string) (list []Place) {
	for _, p := range a[city].places {
		if sim.CargoByID(cargo).Suits(p.Kind) {
			list = append(list, p)
		}
	}
	return list
}

// useful reports whether freight from a city can go from one place to another, at
// any time of the year.
func (a atlas) useful(city string, from, to Place) bool {
	t := a[city]
	carries := func(id string) bool { return sim.CargoByID(id).Carries(from.rules(), to.rules()) }
	return slices.ContainsFunc(t.sends, carries) || slices.ContainsFunc(t.seasonal, carries) || slices.ContainsFunc(t.more, carries) ||
		t.isPort && len(sim.AidRoads([]sim.Road{{From: from.rules(), To: to.rules()}})) > 0
}

// startsAt reports whether freight from a city can start at a place.
func (a atlas) startsAt(city string, p Place) bool {
	t := a[city]
	suits := func(id string) bool { return sim.CargoByID(id).Suits(p.Kind) }
	return slices.ContainsFunc(t.sends, suits) || slices.ContainsFunc(t.seasonal, suits) || slices.ContainsFunc(t.more, suits) || t.isPort && p.Kind == sim.Port
}

// addPlaces stores the places that are not known yet. One that is there never
// changes, because roads and trips lead to it.
func addPlaces(ctx context.Context, tx pgx.Tx, only []string) error {
	all := places.All()
	for _, s := range places.Sights() {
		all = append(all, places.Place{ID: s.ID, City: s.City, Kind: string(sim.Sight), Name: s.Name, Lon: s.Lon, Lat: s.Lat})
	}
	for _, p := range all {
		if only != nil && !slices.Contains(only, p.City) {
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO place (id, city_id, kind, name, lon, lat) VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (id) DO NOTHING`, p.ID, p.City, p.Kind, p.Name, p.Lon, p.Lat); err != nil {
			return err
		}
	}
	return nil
}

func readAtlas(ctx context.Context, q querier) (atlas, error) {
	a := atlas{}
	rows, err := q.Query(ctx, `SELECT c.id, c.name, c.country, c.lon, c.lat, h.sends FROM city c JOIN city_character h ON h.city_id = c.id ORDER BY c.id`)
	if err != nil {
		return nil, err
	}
	var id string
	var t town
	if _, err := pgx.ForEachRow(rows, []any{&id, &t.name, &t.country, &t.lon, &t.lat, &t.sends}, func() error {
		t.seasonal, t.more, t.isPort = seasonal(id), moreOf(id).Sends, slices.Contains(RiverPorts, id)
		t.land = landOf(id)
		a[id] = new(t)
		return nil
	}); err != nil {
		return nil, err
	}
	rows, err = q.Query(ctx, `SELECT city_id, id, name, kind, lon, lat FROM place ORDER BY id`)
	if err != nil {
		return nil, err
	}
	var p Place
	if _, err := pgx.ForEachRow(rows, []any{&id, &p.ID, &p.Name, &p.Kind, &p.Lon, &p.Lat}, func() error {
		a[id].places = append(a[id].places, p)
		return nil
	}); err != nil {
		return nil, err
	}
	for id, t := range a {
		t.sortPlaces()
		for other := range a {
			if other != id {
				t.others = append(t.others, other)
			}
		}
		slices.SortFunc(t.others, func(x, y string) int {
			// Leipzig and Liberec are equally far from Dresden, and the order must
			// always be the same.
			return cmp.Or(cmp.Compare(t.distance(a[x]), t.distance(a[y])), cmp.Compare(x, y))
		})
	}
	return a, nil
}

func (t *town) sortPlaces() {
	byID, list := map[string]Place{}, make([]sim.Place, len(t.places))
	for i, p := range t.places {
		byID[p.ID], list[i] = p, p.rules()
	}
	for i, p := range (sim.Flavour{Sends: t.sends}).Sort(list) {
		t.places[i] = byID[p.ID]
	}
}

// distance is in degrees of latitude, as the crow flies.
func (t *town) distance(to *town) float64 {
	return math.Hypot((to.lon-t.lon)*math.Cos(t.lat*math.Pi/180), to.lat-t.lat)
}

// placeOldRows gives a place to everything from before version 0.6.0 that still
// needs one. Trucks stand at the main place of their city and trips on the road
// end there. Freight waits where its cargo suits. Later it finds nothing to do.
func placeOldRows(ctx context.Context, tx pgx.Tx, a atlas) error {
	for city, t := range a {
		if len(t.places) == 0 {
			continue
		}
		main := t.places[0].ID
		if _, err := tx.Exec(ctx, `UPDATE truck SET place_id = $2 WHERE city_id = $1 AND place_id IS NULL`, city, main); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE trip SET to_place = $2 WHERE to_city = $1 AND to_place IS NULL AND state = 'active'`, city, main); err != nil {
			return err
		}
	}
	// Freight on the road needs no place any more, but a booked load can still
	// return to the market.
	rows, err := tx.Query(ctx, `SELECT id, from_city, to_city, cargo FROM freight f WHERE from_place IS NULL AND (company_id IS NULL
		OR EXISTS (SELECT FROM booking b WHERE b.freight_id = f.id AND b.state = 'waiting'))`)
	if err != nil {
		return err
	}
	type old struct {
		ID              int64
		From, To, Cargo string
	}
	freight, err := pgx.CollectRows(rows, pgx.RowToStructByPos[old])
	if err != nil {
		return err
	}
	for _, f := range freight {
		from, to := a.suitable(f.From, f.Cargo), a.suitable(f.To, f.Cargo)
		if len(from) == 0 || len(to) == 0 {
			continue
		}
		if _, err := tx.Exec(ctx, `UPDATE freight SET from_place = $2, to_place = $3 WHERE id = $1`, f.ID, from[0].ID, to[0].ID); err != nil {
			return err
		}
	}
	// Nobody could take the rest, and the market replaces it.
	_, err = tx.Exec(ctx, `DELETE FROM freight WHERE from_place IS NULL AND company_id IS NULL`)
	return err
}
