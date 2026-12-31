package game

import (
	"compress/gzip"
	"encoding/json"
	"fmt"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// oldWorlds are the versions that somebody can come from in one step.
var oldWorlds = []struct {
	version    string
	migrations int
	cities     int
}{
	{"0.10.0", 15, 24},
	{"0.11.0", 16, 31},
}

// oldWorld is a world that an older version has made, in the middle of everything:
// a truck on the road with each kind of cargo, next loads, open offers, trouble,
// breakdowns, leases, and one vehicle that has to go back to the dealer. It also has
// what that version made out of it in the days after. How it was made is in
// testdata/make-world-0.11.0.txt, a test for the code of that version. For 0.10.0, it
// only had to leave out the roads of the offers, which nobody stored then, and to go
// to Leipzig instead of Wrocław.
type oldWorld struct {
	Now      time.Time                  `json:"now"`
	Company  int64                      `json:"company"`
	Leased   int64                      `json:"leased"`
	Bought   int64                      `json:"bought"`
	Lost     int64                      `json:"lost"`
	Tables   map[string]json.RawMessage `json:"tables"`
	Promised []string                   `json:"promised"`
	After    []string                   `json:"after"`

	After2 map[string]oldTable `json:"after2"` // since 0.20.1, everything
	Log    string              `json:"log"`    // what the players have done, see plays

	migrations, cities int
	isPlain            bool // see testdb.Plain, for a world that compares everything
}

func inOldWorlds(t *testing.T, test func(t *testing.T, o oldWorld)) {
	t.Parallel()
	for _, v := range oldWorlds {
		t.Run(v.version, func(t *testing.T) {
			t.Parallel()
			o := readOldWorld(t, v.version)
			o.migrations, o.cities = v.migrations, v.cities
			test(t, o)
		})
	}
}

func readOldWorld(t *testing.T, version string) (o oldWorld) {
	t.Helper()
	f, err := os.Open("testdata/world-" + version + ".json.gz")
	must(t, err)
	defer f.Close()
	z, err := gzip.NewReader(f)
	must(t, err)
	must(t, json.NewDecoder(z).Decode(&o))
	return o
}

// before returns a database with the world as it was.
func (o oldWorld) before(t *testing.T) *pgxpool.Pool {
	t.Helper()
	db := testdb.Bare
	if o.isPlain {
		db = testdb.Plain
	}
	return o.into(t, db(t))
}

func (o oldWorld) into(t *testing.T, db *pgxpool.Pool) *pgxpool.Pool {
	t.Helper()
	exec := func(tx pgx.Tx, sql string, args ...any) {
		t.Helper()
		_, err := tx.Exec(t.Context(), sql, args...)
		must(t, err)
	}
	must(t, pgx.BeginFunc(t.Context(), db, func(tx pgx.Tx) error {
		exec(tx, `CREATE TABLE schema_migration (name text PRIMARY KEY)`)
		files, err := filepath.Glob("../store/migrations/*.sql")
		if err != nil || len(files) <= o.migrations {
			t.Fatalf("migrations = %v, %v", files, err)
		}
		for _, file := range files[:o.migrations] {
			sql, err := os.ReadFile(file)
			must(t, err)
			exec(tx, string(sql))
			exec(tx, `INSERT INTO schema_migration VALUES ($1)`, "migrations/"+filepath.Base(file))
		}
		exec(tx, `SET LOCAL session_replication_role = replica`) // in any order
		for name, rows := range o.Tables {
			exec(tx, `INSERT INTO `+name+` OVERRIDING SYSTEM VALUE SELECT * FROM json_populate_recordset(NULL::`+name+`, $1)`, rows)
			exec(tx, `DO $$ BEGIN
				PERFORM setval(pg_get_serial_sequence('`+name+`', 'id'), (SELECT max(id) FROM `+name+`));
			EXCEPTION WHEN undefined_column OR datatype_mismatch OR undefined_function THEN END $$`)
		}
		return nil
	}))
	return db
}

// upgraded is the same after this version has opened it.
func (o oldWorld) upgraded(t *testing.T) *pgxpool.Pool {
	t.Helper()
	current, err := store.Open(t.Context(), o.before(t).Config().ConnString())
	must(t, err)
	t.Cleanup(current.Close)
	// The migrations correct what cities send and pay. New ones come only now, with the
	// rules of this version, so nothing corrects them.
	var n int
	must(t, current.QueryRow(t.Context(), `SELECT count(*) FROM city_character`).Scan(&n))
	if n != o.cities {
		t.Errorf("%d cities have a character before this version starts, want %d", n, o.cities)
	}
	return current
}

func (o oldWorld) open(t *testing.T) *world {
	t.Helper()
	w := &world{t: t, clock: &fakeClock{t: o.Now.UTC()}, ours: o.Company}
	w.start(o.upgraded(t))
	w.decideWithin = 30 * time.Minute // as in all versions up to 0.13.0, and what they have promised counts with it
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	return w
}

// Everything that was going on in an older version ends as that version would have
// ended it, to the cent and to the minute. Meanwhile, the world gets the trailers, the
// new cities and shorter roads, all in one step.
func TestOldWorldGoesOn(t *testing.T) { inOldWorlds(t, testOldWorldGoesOn) }

func testOldWorldGoesOn(t *testing.T, o oldWorld) {
	w := o.open(t)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
	same := func(what string, got, want []string) {
		t.Helper()
		for i := range max(len(got), len(want)) {
			if i >= len(got) || i >= len(want) || got[i] != want[i] {
				t.Errorf("%s: %d lines, want %d. The first difference:", what, len(got), len(want))
				if i < len(got) {
					t.Errorf("got  %s", got[i])
				}
				if i < len(want) {
					t.Errorf("want %s", want[i])
				}
				return
			}
		}
	}
	same("plans", w.promised(), o.Promised)

	// Every truck has its normal trailer behind it, and no van has one.
	list, err := w.Trailers(t.Context(), w.ours)
	must(t, err)
	trucks := w.count(`SELECT count(*) FROM truck WHERE type = 'truck' AND gone_at IS NULL AND company_id = ` + fmt.Sprint(w.ours))
	if len(list) != trucks || trucks < 20 {
		t.Errorf("%d trailers for %d trucks", len(list), trucks)
	}
	for i, r := range list {
		if r.Number != i+1 || r.Kind != sim.Curtain || r.City != nil || r.Truck == nil || r.ComesWith == nil || *r.ComesWith != *r.Truck || r.IsInherited != (*r.Truck == 1) || r.Value != nil || r.Lease != nil || r.ReservedBy != nil {
			t.Errorf("trailer = %+v", r)
		}
	}
	if k := w.vehicle(1); k.Trailer == nil || *k.Trailer != sim.Curtain || k.Trip.Trailer == nil || k.Trip.Trailer.Takes || k.Trip.Trailer.Leaves != nil || k.Trip.Check != nil || k.Trip.TooHeavy != 0 {
		t.Errorf("truck = %+v with %+v", k, k.Trip)
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE trailer <> 'curtain'`); n != 0 {
		t.Errorf("%d old loads need a special trailer", n)
	}

	// It learns the map while all of them are on the road.
	characters := w.characters()
	if len(characters) != len(StartCities) {
		t.Errorf("%d cities have a character, want %d", len(characters), len(StartCities))
	}
	w.start(w.db)
	if again := w.characters(); !reflect.DeepEqual(again, characters) {
		t.Error("another start has changed the characters of the cities")
	}
	w.router = &largerMap{detourRouter: detourRouter{fakeRouter: fakeRouter{drive: drive}}}
	w.LearnRoads(t.Context())
	must(t, w.followMap(t.Context()))
	if n := len(w.plan().missing()); n != 0 {
		t.Errorf("%d roads are still missing", n)
	}
	onTheRoad := w.count(`SELECT count(*) FROM trip t JOIN trip_leg l ON l.trip_id = t.id JOIN route_cache r ON r.id = l.route_id WHERE t.state = 'active' AND r.is_replaced`)
	booked := w.count(`SELECT count(*) FROM booking b JOIN route_cache r ON r.id = b.route_id WHERE b.state = 'waiting' AND r.is_replaced`)
	if onTheRoad < 5 || booked < 5 {
		t.Errorf("only %d trips and %d next loads have a road that got shorter, so this shows nothing", onTheRoad, booked)
	}
	for _, c := range StartCities[o.cities:] {
		if n := w.open(c.ID); (n == 0) != w.isBehind(c.ID) { // the last ones wait for their border
			t.Errorf("%s has %d loads", c.Name, n)
		}
	}
	same("plans with the new map", w.promised(), o.Promised)

	w.goOnFor(o.Leased, o.Bought)
	same("everything after some days", w.outcome(), o.After)
	w.wantBooksInOrder()
	if n := w.count(`SELECT count(*) FROM trailer r LEFT JOIN truck k ON k.id = r.comes_with WHERE (r.gone_at IS NULL) <> (k.gone_at IS NULL)`); n != 0 {
		t.Errorf("%d trailers did not go together with their truck", n)
	}
	if n := w.count(`SELECT count(*) FROM truck WHERE gone_at IS NOT NULL`); n != 3 {
		t.Errorf("%d vehicles are gone, want the one that was sold, the one that was given back and the one that nobody paid for", n)
	}
}

// A normal trailer takes every open offer from before, whatever its cargo is.
func TestOldOffersFitANormalTrailer(t *testing.T) { inOldWorlds(t, testOldOffersFitANormalTrailer) }

func testOldOffersFitANormalTrailer(t *testing.T, o oldWorld) {
	w := o.open(t)
	seen := map[string]bool{}
	for _, f := range w.offersIn("prague") {
		if f.Event != nil || seen[f.Cargo] || *f.Trailer != sim.Curtain {
			continue
		}
		seen[f.Cargo] = true
		truck := w.anotherTruck("prague")
		q := w.quote(Order{TruckID: truck, FreightID: f.ID})
		if q.Trailer == nil || q.Trailer.Kind != sim.Curtain || q.Trailer.Takes || stageOf(q.Segments, "swap") != nil || q.Income != f.Reward {
			t.Errorf("quote for %s = %+v", f.Cargo, q)
		}
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: truck, FreightID: f.ID, TrailerID: q.Trailer.ID}, key(700+len(seen))))
	}
	// These are all that both versions knew.
	for _, id := range []string{"pallets", "beverages", "paper", "furniture", "food", "steel", "car_parts", "machinery", "parcels", "grain", "timber", "containers",
		"building_material", "plants", "cooled_food", "potatoes", "salt", "heating_material"} {
		if !seen[id] {
			t.Errorf("no truck could take an old load of %s", id)
		}
	}
	w.clock.advance(40 * time.Hour)
	w.events()
	if n := w.count(`SELECT count(*) FROM trip WHERE state <> 'done'`); n != 0 {
		t.Errorf("%d trips are not over", n)
	}
	w.wantBooksInOrder()
}

func (w *world) offersIn(city string) (list []Freight) {
	w.t.Helper()
	all, err := w.Market(w.t.Context(), w.ours)
	must(w.t, err)
	for _, f := range all {
		if f.From == city && f.Vehicle == sim.Truck.ID && !f.Training {
			list = append(list, f)
		}
	}
	return list
}

// goOnFor lets some days pass, in which the player does a few things.
func (w *world) goOnFor(leased, bought int64) {
	w.t.Helper()
	ctx := w.t.Context()
	keys := 500
	next := func() string { keys++; return key(keys) }
	for i := range 340 {
		w.clock.advance(12 * time.Minute)
		w.events()
		if i < 20 {
			// The old version knew no warnings on the radio, so nobody answers them.
			list := slices.DeleteFunc(w.messages(w.ours), func(m Message) bool { return m.Kind == warned })
			for n, m := range list {
				if m.IsOpen && len(m.Options) > 1 && n%2 == 0 {
					must(w.t, w.Answer(ctx, w.ours, m.ID, m.Options[0].ID))
				}
			}
		}
		if i == 6 { // give the last load of a truck back
			list, err := w.Trucks(ctx, w.ours)
			must(w.t, err)
			at := slices.IndexFunc(list, func(k TruckView) bool { return k.AfterNext != nil })
			must(w.t, w.Cancel(ctx, w.ours, list[at].ID, list[at].AfterNext.FreightID, list[at].AfterNext.CancelFee))
		}
	}
	must(w.t, w.Sell(ctx, w.ours, bought, next()))
	must(w.t, w.Return(ctx, w.ours, leased, next()))
}

// promised is what the plans say about all trips and next loads.
func (w *world) promised() (list []string) {
	w.t.Helper()
	trucks, err := w.Trucks(w.t.Context(), w.ours)
	must(w.t, err)
	for _, k := range trucks {
		if k.Trip != nil {
			stages := []string{}
			for _, s := range k.Trip.Segments {
				stages = append(stages, fmt.Sprint(s.Kind, s.Leg, s.StartsAt, s.EndsAt, s.DriveFrom, s.DriveTo))
			}
			list = append(list, fmt.Sprint(k.ID, " ", k.Trip.To, k.Trip.ArrivesAt, " ", strings.Join(stages, ";")))
		}
		for _, n := range []*NextView{k.Next, k.AfterNext} {
			if n != nil {
				list = append(list, fmt.Sprint(k.ID, " then ", n.To, n.DepartsAt, n.ArrivesAt, " ", n.Income, n.Profit, n.CancelFee))
			}
		}
	}
	return list
}

// outcome is what has come out of everything: each trip, each payment, the hours of
// the drivers and where the vehicles are.
func (w *world) outcome() (list []string) {
	w.t.Helper()
	for _, sql := range []string{
		`SELECT concat_ws(' ', 'trip', id, state, to_place, extract(epoch FROM arrives_at) * 1000, fuel, tolls, wages, upkeep, dispatcher, service, extra_meters, hours_after) FROM trip ORDER BY id`,
		`SELECT concat_ws(' ', 'money', t.company_id, t.kind, extract(epoch FROM t.at) * 1000, t.trip_id, t.truck_id, string_agg(e.account || e.amount, ' ' ORDER BY e.account)) FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id
			GROUP BY t.id ORDER BY t.at, t.kind, t.trip_id, t.truck_id`,
		`SELECT concat_ws(' ', 'driver', id, hours, extract(epoch FROM hours_at) * 1000, trips, city_id) FROM driver ORDER BY id`,
		`SELECT concat_ws(' ', 'truck', id, city_id, place_id, meters, gone_at IS NULL) FROM truck ORDER BY id`,
		`SELECT concat_ws(' ', 'lease', truck_id, extract(epoch FROM next_at) * 1000, missed) FROM lease ORDER BY truck_id`,
		`SELECT concat_ws(' ', 'incident', id, trip_id, kind, cause, hold_ms, price, choice) FROM incident WHERE kind NOT IN ('radio', 'closed') ORDER BY id`,
		`SELECT concat_ws(' ', 'booking', truck_id, freight_id, state, seq) FROM booking ORDER BY truck_id, freight_id`,
	} {
		rows, err := w.db.Query(w.t.Context(), sql)
		must(w.t, err)
		lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
		must(w.t, err)
		list = append(list, lines...)
	}
	return list
}
