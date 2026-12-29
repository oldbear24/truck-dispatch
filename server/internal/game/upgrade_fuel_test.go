package game

import (
	"regexp"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// outcomeWithTrailers is like outcome, with everything that came in version 0.12.0.
func (w *world) outcomeWithTrailers() []string {
	w.t.Helper()
	list := w.outcome()
	for _, sql := range []string{
		`SELECT concat_ws(' ', 'behind', id, trailer_id, left_trailer, fines) FROM trip ORDER BY id`,
		`SELECT concat_ws(' ', 'trailer', id, kind, city_id, truck_id, comes_with, gone_at IS NULL) FROM trailer ORDER BY id`,
		`SELECT concat_ws(' ', 'fine', id, fine) FROM incident WHERE kind <> 'radio' ORDER BY id`,
	} {
		rows, err := w.db.Query(w.t.Context(), sql)
		must(w.t, err)
		lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
		must(w.t, err)
		list = append(list, lines...)
	}
	return list
}

// A world of version 0.12.0 in the middle of everything: trips on the road, next loads,
// other trailers, loads that are too heavy, weight checks, trouble and breakdowns. See
// testdata/make-world-0.12.0.txt. All of it ends as that version would have ended it, to
// the cent and to the minute, and every tank is still full after that. Whatever is
// planned from now on burns fuel out of the tank.
func TestWorldWithoutTanksGoesOn(t *testing.T) {
	t.Parallel()
	o := readOldWorld(t, "0.12.0")
	o.migrations, o.cities = 17, 39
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

	// An admin had changed the usual price there.
	full := func(when string) {
		t.Helper()
		if n := w.count(`SELECT count(*) FROM truck WHERE type = 'truck' AND (tank_ml, tank_value) <> (600000, 108000) OR type = 'van' AND (tank_ml, tank_value) <> (80000, 14400)`); n != 0 {
			t.Errorf("%s, %d tanks are not full", when, n)
		}
	}
	full("after the update")
	list, err := w.Trucks(t.Context(), w.ours)
	must(t, err)
	trips, loads := 0, 0
	for _, k := range list {
		if k.CompanyID != w.ours {
			continue
		}
		if k.Fuel.Litres != k.Fuel.Tank || k.Fuel.Price != 180 {
			t.Errorf("%s has %+v", k.Name, k.Fuel)
		}
		if k.Trip != nil {
			if trips++; k.Trip.Fuel != nil {
				t.Errorf("an old trip has %+v", k.Trip.Fuel)
			}
		}
		for _, n := range []*NextView{k.Next, k.AfterNext} {
			if n == nil {
				continue
			}
			if loads++; n.Fuel != nil {
				t.Errorf("an old next load has %+v", n.Fuel)
			}
			if err := w.SetFuel(t.Context(), w.ours, k.ID, n.FreightID, &FuelChoice{"none", ""}, key(700+loads)); !isInvalid(err) {
				t.Errorf("one can choose for an old next load: %v", err)
			}
			if f, err := w.FuelOf(t.Context(), w.ours, k.ID, n.FreightID); f != nil || err != nil {
				t.Errorf("choices for an old next load: %+v, %v", f, err)
			}
		}
	}
	if trips < 20 || loads < 15 {
		t.Errorf("only %d trips and %d next loads, so this shows nothing", trips, loads)
	}

	at := slices.IndexFunc(list, func(k TruckView) bool {
		return k.CompanyID == w.ours && k.Type == sim.Truck.ID && k.Trip != nil && k.Next == nil && k.Own.Lease == nil && k.Trailer != nil && *k.Trailer == sim.Curtain
	})
	truck := list[at]

	w.goOnFor(o.Leased, o.Bought)
	// Since then, some drivers ask because of what they hear on the radio, so everything
	// that happens later has got another number.
	number := regexp.MustCompile(`^(incident|fine) [0-9]+`)
	withoutNumbers := func(list []string) []string {
		list = slices.Clone(list)
		for i := range list {
			list[i] = number.ReplaceAllString(list[i], "$1")
		}
		return list
	}
	same("everything after some days", withoutNumbers(w.outcomeWithTrailers()), withoutNumbers(o.After))
	if n := w.count(`SELECT count(*) FROM closure`); n != 0 {
		t.Errorf("%d stops have closed", n)
	}
	full("after everything old")
	w.wantBooksInOrder()

	id := w.offer(*w.vehicle(truck.ID).CityID, "dresden", 1_500*sim.Euro, 10*day, 20*day)
	q := w.quote(Order{TruckID: truck.ID, FreightID: id})
	if q.Fuel.Start != 600 || q.Fuel.Price != 180 || q.Fuel.Stop != nil {
		t.Errorf("the first new trip = %+v", q.Fuel)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: truck.ID, FreightID: id}, key(900)))
	w.clock.advance(20 * time.Hour)
	w.events()
	if k := w.vehicle(truck.ID); k.Trip != nil || k.Fuel.Litres != q.Fuel.End || k.Fuel.Litres >= 600 {
		t.Errorf("after it, the truck has %+v, want %d litres", k.Fuel, q.Fuel.End)
	}
}
