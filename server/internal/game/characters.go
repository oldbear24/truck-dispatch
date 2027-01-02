package game

import (
	"context"
	"math/rand/v2"
	"slices"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// characterOf reads what the market of a city is really like. That is a secret:
// it must not get into an answer, an error or the log.
func characterOf(ctx context.Context, q querier, city string) (c sim.Character, err error) {
	err = q.QueryRow(ctx, `SELECT sends, needs, loads, pay FROM city_character WHERE city_id = $1`, city).
		Scan(&c.Sends, &c.Needs, &c.Loads, &c.Pay)
	return c, err
}

// flavourOf returns the public part.
func flavourOf(city string) sim.Flavour {
	for _, c := range StartCities {
		if c.ID == city {
			return c.Flavour
		}
	}
	return sim.Ordinary.Flavour
}

// dealCharacters gives a character to every city without one. These are all
// cities of a new world, or of one from before there were characters, and later
// only those that were added.
func dealCharacters(ctx context.Context, tx pgx.Tx, rng *rand.Rand) error {
	rows, err := tx.Query(ctx, `SELECT id FROM city c WHERE NOT EXISTS (SELECT FROM city_character h WHERE h.city_id = c.id) ORDER BY id`)
	if err != nil {
		return err
	}
	cities, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	flavours := make([]sim.Flavour, len(cities))
	for i, id := range cities {
		flavours[i] = flavourOf(id)
	}
	for i, c := range sim.Deal(rng, flavours) {
		if _, err := tx.Exec(ctx, `INSERT INTO city_character (city_id, sends, needs, loads, pay) VALUES ($1, $2, $3, $4, $5)`,
			cities[i], c.Sends, c.Needs, c.Loads, c.Pay); err != nil {
			return err
		}
	}
	return nil
}

// changeCharacters gives a few cities a new character and returns which. The
// next season will start with it. Offers that are open already stay.
func (g *Game) changeCharacters(ctx context.Context, tx pgx.Tx, n int) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT city_id, sends, needs, loads, pay FROM city_character WHERE city_id <> ALL ($1) ORDER BY city_id FOR UPDATE`, g.citiesBehind())
	if err != nil {
		return nil, err
	}
	cities, err := pgx.CollectRows(rows, scanCity)
	if err != nil {
		return nil, err
	}
	characters, flavours := make([]sim.Character, len(cities)), make([]sim.Flavour, len(cities))
	for i, c := range cities {
		characters[i], flavours[i] = c.Character, flavourOf(c.ID)
	}
	var changed []string
	for i, c := range sim.Change(g.rng, characters, flavours, n) {
		if _, err := tx.Exec(ctx, `UPDATE city_character SET sends = $2, needs = $3, loads = $4, pay = $5 WHERE city_id = $1`,
			cities[i].ID, c.Sends, c.Needs, c.Loads, c.Pay); err != nil {
			return nil, err
		}
		changed = append(changed, cities[i].ID)
	}
	slices.Sort(changed)
	return changed, nil
}

func scanCity(row pgx.CollectableRow) (c sim.City, err error) {
	err = row.Scan(&c.ID, &c.Sends, &c.Needs, &c.Loads, &c.Pay)
	return c, err
}
