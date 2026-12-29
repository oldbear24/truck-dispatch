package game

import (
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// anotherTruck gives our company a second truck with a driver of its own, as if
// it had bought one some time ago.
func (w *world) anotherTruck(city string) (id int64) {
	w.t.Helper()
	return w.has(w.ours, "bozena", city)
}

func (w *world) has(company int64, model, city string) (id int64) {
	w.t.Helper()
	m := sim.ModelByID(model)
	w.scan(&id, `INSERT INTO truck (company_id, number, type, model, name, city_id, place_id, driver_id, is_inherited, paid, since, tank_ml, tank_value)
		VALUES ($1, (SELECT max(number) + 1 FROM truck WHERE company_id = $1), $2, $3, 'Second', $4, $5, $6, false, $7, $8, $9::bigint, $9::bigint * 150 / 1000) RETURNING id`,
		company, m.Type.ID, m.ID, city, w.main(city), w.driver(company, city, 100), int64(max(m.Price, 1)), w.clock.now(), m.Type.Tank)
	if m.Type.ID == sim.Truck.ID {
		w.give(func(tx pgx.Tx) error { return giveTrailer(w.t.Context(), tx, company, id, false, w.clock.now()) })
	}
	return id
}

func (w *world) give(what func(tx pgx.Tx) error) {
	w.t.Helper()
	if err := pgx.BeginFunc(w.t.Context(), w.db, what); err != nil {
		w.t.Fatal(err)
	}
}

// trailer puts another trailer of our company into a city, as if it had bought it.
func (w *world) trailer(kind sim.TrailerKind, city string) (id int64) {
	w.t.Helper()
	w.scan(&id, `INSERT INTO trailer (company_id, number, kind, city_id, is_inherited, paid, since) VALUES ($1, `+nextTrailer+`, $2, $3, false, $4, $5) RETURNING id`,
		w.ours, kind, city, int64(sim.TrailerOf(kind).Price), w.clock.now())
	return id
}

// driver adds somebody who is rested and has no vehicle yet.
func (w *world) driver(company int64, home string, wage int, traits ...string) (id int64) {
	w.t.Helper()
	w.scan(&id, `INSERT INTO driver (company_id, name, age, face, home_city, city_id, is_owner, can_leave, wage, traits, hours, hours_at, ready_at)
		VALUES ($1, 'Driver ' || (SELECT count(*) FROM driver), 40, 7, $2, $2, false, true, $3, $4, '{"extensionsLeft": 2}', $5, $5) RETURNING id`,
		company, home, wage, append([]string{}, traits...), w.clock.now())
	return id
}

func (w *world) scan(into any, query string, args ...any) {
	w.t.Helper()
	if err := w.db.QueryRow(w.t.Context(), query, args...).Scan(into); err != nil {
		w.t.Fatal(err)
	}
}

// key returns a different request key for every number.
func key(n int) string { return fmt.Sprintf("00000000-0000-4000-9000-%012d", n) }
