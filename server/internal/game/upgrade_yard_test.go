package game

import (
	"testing"

	"github.com/jackc/pgx/v5"
)

// outcomeWithFuel is like outcomeWithTrailers, with everything that came in version 0.13.0.
func (w *world) outcomeWithFuel() []string {
	w.t.Helper()
	list := w.outcomeWithTrailers()
	for _, sql := range []string{
		`SELECT concat_ws(' ', 'fuel', id, tank->'before', tank->'after', tank->'burns', tank->'costs', tank->'stop', tank->'extra') FROM trip ORDER BY id`,
		`SELECT concat_ws(' ', 'tank', id, tank_ml, tank_value) FROM truck ORDER BY id`,
		`SELECT concat_ws(' ', 'closed', stop_id, reason, extract(epoch FROM ends_at) * 1000, opened_at IS NULL) FROM closure ORDER BY id`,
		`SELECT concat_ws(' ', 'happened', id, trip_id, kind, cause, trouble_id, closure_id, leg, at_ms, extract(epoch FROM happened_at) * 1000, hold_ms, price, fine, choice) FROM incident ORDER BY id`,
		`SELECT concat_ws(' ', 'stages', trip_id, count(*), md5(string_agg(concat_ws(' ', kind, leg, extract(epoch FROM starts_at) * 1000, extract(epoch FROM ends_at) * 1000, drive_from_ms, drive_to_ms, stop_id, cause, detour), ';' ORDER BY seq))) FROM trip_segment GROUP BY trip_id ORDER BY trip_id`,
		`SELECT concat_ws(' ', 'heard', company_id, check_id, extract(epoch FROM heard_at) * 1000, by_own) FROM radio ORDER BY company_id, check_id`,
	} {
		rows, err := w.db.Query(w.t.Context(), sql)
		must(w.t, err)
		lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
		must(w.t, err)
		list = append(list, lines...)
	}
	return list
}

// A world of version 0.13.0 in the middle of everything: tanks that are not full, chosen
// fuel stations, closed stops, warnings on the radio and trucks that go around the police.
// See testdata/make-world-0.13.0.txt. All of it ends as that version would have ended it, to
// the cent, to the millilitre and to the millisecond.
func TestWorldWithFuelGoesOn(t *testing.T) {
	t.Parallel()
	o := readOldWorld(t, "0.13.0")
	o.migrations, o.cities = 19, 39
	w := o.open(t)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
	same := func(what string, got, want []string) {
		t.Helper()
		for i := range max(len(got), len(want)) {
			if i >= len(got) || i >= len(want) || got[i] != want[i] {
				t.Fatalf("%s: %d lines, want %d. The first difference is line %d:\ngot  %q\nwant %q", what, len(got), len(want), i, got[min(i, len(got)):min(i+1, len(got))], want[min(i, len(want)):min(i+1, len(want))])
			}
		}
	}
	same("plans", w.promised(), o.Promised)
	if n := w.count(`SELECT count(*) FROM yard y JOIN company c ON c.id = y.company_id AND c.home_city = y.city_id WHERE y.is_home AND y.size = 'small' AND y.paid = 0`); n == 0 || n != w.count(`SELECT count(*) FROM company`) || n != w.count(`SELECT count(*) FROM yard`) {
		t.Errorf("%d companies have their small yard at home", n)
	}
	if n := w.count(`SELECT (SELECT count(*) FROM truck) + (SELECT count(*) FROM trailer) + (SELECT count(*) FROM service_truck) - (SELECT count(*) FROM plate)`); n != 0 {
		t.Errorf("%d vehicles have no number plate", n)
	}
	w.wantDiaries()
	w.goOnFor(o.Leased, o.Bought)
	w.wantDiaries()
	same("everything after some days", w.outcomeWithFuel(), o.After)
	w.wantBooksInOrder()
}
