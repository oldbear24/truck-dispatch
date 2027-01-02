package store_test

import (
	"path/filepath"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// A test world with the first trains and planes, before they had a name, a tank and parts: a train that
// has been to Hamburg and back, another one with a plan, and a plane in the air.
const firstLines = `
	INSERT INTO world (epoch, speed) VALUES ('2027-01-01 00:00Z', 4);
	INSERT INTO city VALUES ('prague', 'Prague', 'CZ', 14.61, 50.11), ('hamburg', 'Hamburg', 'DE', 10.07, 53.53), ('vienna', 'Vienna', 'AT', 16.4, 48.2);
	INSERT INTO company (name, home_city, created_at) VALUES ('One', 'prague', '2027-01-01 00:00Z');
	WITH t AS (INSERT INTO money_transaction (company_id, at, kind) VALUES (1, '2027-01-01 00:00Z', 'capital') RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', 10000000), ('capital', -10000000)) AS e (account, amount);
	INSERT INTO carrier (company_id, line, number, model, stop, bought_at, price) VALUES
		(1, 'rail', 1, 'rail_1', 'prague-uhrineves', '2027-01-02 00:00Z', 12000000), (1, 'rail', 2, 'rail_1', 'hamburg-billwerder', '2027-01-02 00:00Z', 12000000),
		(1, 'air', 3, 'air_1', NULL, '2027-01-03 00:00Z', 18000000);
	INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, fuel_kg) VALUES
		(1, 'prague-uhrineves', 'hamburg-billwerder', 'done', '2027-01-02 06:00Z', 8000000, 900000, '2027-01-02 08:28:20Z', 360, 300000, NULL),
		(1, 'hamburg-billwerder', 'prague-uhrineves', 'done', '2027-01-03 06:00Z', 8000000, 900000, '2027-01-03 08:28:20Z', 0, 180000, NULL),
		(2, 'hamburg-billwerder', 'prague-uhrineves', 'planned', '2027-01-04 13:30Z', 8000000, 900000, '2027-01-04 15:58:20Z', 0, 180000, NULL),
		(3, 'prague-airport', 'vienna-airport', 'underway', '2027-01-04 12:25Z', 858000, 450000, '2027-01-04 12:46:48Z', 1, 210800, 590);
	INSERT INTO place (id, city_id, kind, name, lon, lat) VALUES ('old-a', 'prague', 'warehouse', 'A', 14.6, 50.1), ('old-b', 'hamburg', 'warehouse', 'B', 10.1, 53.5);
	INSERT INTO line_order (line, from_stop, to_stop, from_place, to_place, first_meters, first_ms, last_meters, last_ms, cargo, loads, tonnes, pay, is_easy, expires_at, due_ms, company_id, state, due_at) VALUES
		('rail', 'prague-uhrineves', 'hamburg-billwerder', 'old-a', 'old-b', 9000, 600000, 9000, 600000, 'furniture', 4, 10, 777000, true, '2027-01-06 00:00Z', 9000000, NULL, 'open', NULL),
		('rail', 'prague-uhrineves', 'hamburg-billwerder', 'old-a', 'old-b', 9000, 600000, 9000, 600000, 'furniture', 4, 10, 888000, true, '2027-01-06 00:00Z', 90000000, 1, 'taken', '2027-01-09 00:00Z');`

// They go on as if nothing had happened, and get what they did not have.
func TestCarriersOfTheFirstLinesGoOn(t *testing.T) {
	files, err := filepath.Glob("migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	// That test world had no plan for the day, which comes only now.
	files = slices.DeleteFunc(files, func(f string) bool { return filepath.Base(f)[:3] == "036" || filepath.Base(f)[:3] > "038" })
	db := upgradedFrom(t, files, firstLines)
	ctx, now := t.Context(), time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
	g, err := game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }, Cities: testdb.SmallMap, Lines: game.LinesOn})
	if err != nil {
		t.Fatal(err)
	}
	lines := func() (rail, air game.LineView) {
		t.Helper()
		list, err := g.Lines(ctx, 1)
		// Newer ones come behind them, if their cities are on the map.
		if err != nil || len(list) < 3 || list[0].ID != "rail" || list[1].ID != "air" || list[2].ID != "river" {
			t.Fatalf("%d lines, %v", len(list), err)
		}
		return list[0], list[1]
	}
	rail, air := lines()
	// An order that somebody has taken keeps its pay, and all others have gone.
	if len(rail.Orders) != 1 || rail.Orders[0].Pay != 888_000 || rail.Orders[0].State != "taken" {
		t.Errorf("orders = %+v", rail.Orders)
	}
	for _, o := range rail.Offers {
		if o.Pay == 777_000 {
			t.Error("an offer still has the old pay")
		}
	}
	one, two, plane := rail.Carriers[0], rail.Carriers[1], air.Carriers[0]
	if one.Sign == "" || one.Sign == two.Sign || plane.Sign[:3] != "OK-" || one.Home != "prague-uhrineves" || plane.Home != "prague-airport" || plane.Number != 3 || one.Tank != nil || plane.Tank.Amount != 590 {
		t.Errorf("trains %+v, %+v, plane %+v", one, two, plane)
	}
	if one.Parts["collector"] >= 97 || one.Parts["collector"] < 90 || two.Parts["collector"] != 100 || plane.Parts["left"] != 100 {
		t.Errorf("parts of the trains %v, %v, of the plane %v", one.Parts, two.Parts, plane.Parts)
	}
	// Hired people sit in all seats, also on the trips that have begun without any.
	for _, c := range []game.CarrierView{one, two, plane} {
		if len(c.Crew) != 2 || c.Crew[0].Member != nil || c.Crew[1].Member != nil || c.Trip != nil && (len(c.Trip.Crew) != 2 || c.Trip.Crew[0].Member != nil || c.Trip.Crew[0].Name != nil) {
			t.Errorf("the crew of %d = %+v, %+v", c.ID, c.Crew, c.Trip)
		}
	}
	if v, err := g.Crew(ctx, 1); err != nil || len(v.Members)+len(v.Applicants)+len(v.Messages) != 0 || len(v.Adverts) != 5 {
		t.Errorf("the people = %+v, %v", v, err)
	}
	life, err := g.CarrierLife(ctx, 1, one.ID)
	if err != nil || life.Trips != 2 || life.Meters != 2*rail.Meters || life.First.To != "hamburg-billwerder" {
		t.Errorf("the diary = %+v, %v", life, err)
	}

	// The plan comes back with all of its money, and the plane lands.
	cash := func() (n int64) {
		t.Helper()
		if err := db.QueryRow(ctx, `SELECT sum(amount) FROM ledger_entry WHERE account = 'cash'`).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	before := cash()
	if err := g.CancelCarrierTrip(ctx, 1, two.ID, "00000000-0000-4000-8000-000000000001"); err != nil || cash() != before+180_000 {
		t.Errorf("the plan brings %d back, %v", cash()-before, err)
	}
	for range 40 {
		now = now.Add(5 * time.Minute)
		if _, err := g.ProcessDue(ctx); err != nil {
			t.Fatal(err)
		}
	}
	if _, air = lines(); air.Carriers[0].Trip != nil || air.Carriers[0].Stop == nil || air.Carriers[0].Tank.Amount >= 590 || air.Carriers[0].Tank.Amount < 200 {
		t.Errorf("the plane = %+v with %+v", air.Carriers[0], air.Carriers[0].Tank)
	}
}

// Each trip of a boat from before keeps the length that its way had, whether it is over, on its way or only planned.
// All others count with the way of today, and no trip from before has to keep water free below its keel.
func TestTripsKeepTheRiverOfBefore(t *testing.T) {
	files, err := filepath.Glob("migrations/*.sql")
	if err != nil {
		t.Fatal(err)
	}
	files = slices.DeleteFunc(files, func(f string) bool { return filepath.Base(f)[:3] > "052" })
	db := upgradedFrom(t, files, `
		INSERT INTO world (epoch, speed) VALUES ('2027-01-01 00:00Z', 4);
		INSERT INTO city VALUES ('dresden', 'Dresden', 'DE', 13.74, 51.05);
		INSERT INTO company (name, home_city, created_at) VALUES ('One', 'dresden', '2027-01-01 00:00Z');
		INSERT INTO carrier (company_id, line, number, model, stop, bought_at, price, home, sign) VALUES
			(1, 'river', 1, 'river_1', NULL, '2027-01-02 00:00Z', 12000000, 'dresden-alberthafen', 'A'), (1, 'river', 2, 'river_1', 'dresden-alberthafen', '2027-01-02 00:00Z', 12000000, 'dresden-alberthafen', 'B'),
			(1, 'rail', 1, 'rail_1', NULL, '2027-01-02 00:00Z', 12000000, 'prague-uhrineves', 'C');
		INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, meters) VALUES
			(1, 'magdeburg-hansehafen', 'dresden-alberthafen', 'done', '2027-01-02 06:00Z', 8000000, 900000, '2027-01-02 08:28:20Z', 360, 300000, 287468),
			(1, 'dresden-alberthafen', 'magdeburg-hansehafen', 'underway', '2027-01-03 06:00Z', 8000000, 900000, '2027-01-03 08:28:20Z', 780, 300000, NULL),
			(2, 'dresden-alberthafen', 'magdeburg-hansehafen', 'planned', '2027-01-04 06:00Z', 8000000, 900000, '2027-01-04 08:28:20Z', 780, 300000, NULL),
			(3, 'prague-uhrineves', 'hamburg-billwerder', 'underway', '2027-01-03 06:00Z', 8000000, 900000, '2027-01-03 08:28:20Z', 100, 300000, NULL);`)
	var boats, trains, tonnes int
	if err := db.QueryRow(t.Context(), `SELECT count(*) FILTER (WHERE way_meters = 287468 AND keel_cm = 0), count(*) FILTER (WHERE way_meters IS NULL AND keel_cm = 0), sum(tonnes) FROM carrier_trip`).Scan(&boats, &trains, &tonnes); err != nil || boats != 3 || trains != 1 || tonnes != 2020 {
		t.Errorf("%d boats and %d trains keep their way, with %d tonnes, %v", boats, trains, tonnes, err)
	}
}
