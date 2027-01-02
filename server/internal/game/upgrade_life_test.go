package game

import "testing"

// A world of version 0.14.0 with a yard goes on as that version would have gone on with it,
// to the cent: whoever changes nothing does not notice number plates, the diary, stopped
// trips or the wear.
//
// See testdata/make-world-0.14.0.txt.
func TestWorldWithYardGoesOn(t *testing.T) {
	t.Parallel()
	o := readOldWorld(t, "0.14.0")
	o.migrations, o.cities = 22, 51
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
	// Its roads are on the map after the update, and that changes nothing else.
	if m := w.roadMap(w.ours); m.Meters == 0 || m.Percent.All == 0 || len(m.Lines) == 0 {
		t.Errorf("the road map of an old company is %+v", m)
	}
	if n := w.count(`SELECT count(*) FROM trip WHERE state = 'done' AND great_roads = 0`); n != 0 {
		t.Errorf("nobody has looked for great roads on %d old trips", n)
	}
	w.wantDiaries()
	w.goOnFor(o.Leased, o.Bought)
	w.draws()
	same("everything after some days", w.outcomeWithYard(), o.After)
	if n := w.count(`SELECT count(*) FROM truck WHERE care <> 'all' OR worn_meters > 0 OR at_stop IS NOT NULL`) + w.count(`SELECT count(*) FROM part_work`); n != 0 {
		t.Errorf("%d things have begun to wear", n)
	}
	w.wantDiaries()
	w.wantBooksInOrder()
}

// outcomeWithYard is the same with what a yard does for the vehicles.
func (w *world) outcomeWithYard() []string {
	w.t.Helper()
	list := w.outcomeWithFuel()
	for _, sql := range []string{
		`SELECT concat_ws(' ', 'yard', company_id, city_id, tank_ml, tank_value) FROM yard ORDER BY id`,
		`SELECT concat_ws(' ', 'service', id, serviced_meters, service_level, meters) FROM truck ORDER BY id`,
	} {
		var lines []string
		w.scan(&lines, `SELECT coalesce(array_agg(x), '{}') FROM (`+sql+`) q (x)`)
		list = append(list, lines...)
	}
	return list
}
