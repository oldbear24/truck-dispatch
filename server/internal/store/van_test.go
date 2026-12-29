package store_test

import (
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

const (
	// Another company, whose truck waits at home.
	second = `
		INSERT INTO company (name, home_city, created_at) VALUES ('Two', 'hamburg', '2027-01-01 00:00Z');
		INSERT INTO truck (company_id, number, city_id, hours, hours_at) VALUES (2, 1, 'hamburg', '{"extensionsLeft": 2}', '2027-01-04 11:00Z');`

	// The same world as in the other constants after there were places: company 1
	// has a truck on the road to Hamburg with freight and a next load.
	placed = `
		INSERT INTO world (epoch, speed) VALUES ('2027-01-01 00:00Z', 4);
		INSERT INTO city VALUES ('prague', 'Prague', 'CZ', 14.61, 50.11), ('hamburg', 'Hamburg', 'DE', 10.07, 53.53);
		INSERT INTO place VALUES ('prague-malesice', 'prague', 'industrial', 'Malešice', 14.52904, 50.08281), ('hamburg-billbrook', 'hamburg', 'industrial', 'Billbrook', 10.09025, 53.5335);
		INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) VALUES
			('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'artic40', 650000, 14400000, '[]'),
			('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'artic40', 650000, 14400000, '[]');
		INSERT INTO company (name, home_city, created_at) VALUES ('One', 'prague', '2027-01-01 00:00Z'), ('Two', 'hamburg', '2027-01-01 00:00Z');
		INSERT INTO truck (company_id, number, city_id, place_id, hours, hours_at) VALUES
			(1, 1, NULL, NULL, '{"extensionsLeft": 2}', '2027-01-04 11:00Z'), (2, 1, 'hamburg', 'hamburg-billbrook', '{"extensionsLeft": 2}', '2027-01-04 11:00Z');
		INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, company_id) VALUES
			('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'steel', 21, 130000, 650000, '2027-01-04 20:00Z', '2027-01-06 13:00Z', 1),
			('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'steel', 24, 100000, 650000, '2027-01-04 13:00Z', '2027-01-05 13:00Z', 1);
		INSERT INTO trip (truck_id, from_city, to_city, to_place, idempotency_key, departed_at, arrives_at, hours_after, freight_id, fuel, tolls, wages, upkeep)
			VALUES (1, 'prague', 'hamburg', 'hamburg-billbrook', '00000000-0000-4000-8000-000000000001', '2027-01-04 12:00Z', '2027-01-04 13:00Z', '{"extensionsLeft": 2}', 2, 29250, 13000, 5600, 3250);
		INSERT INTO trip_leg VALUES (1, 0, 1, true);
		INSERT INTO trip_segment (trip_id, seq, kind, starts_at, ends_at, drive_from_ms, drive_to_ms, leg) VALUES (1, 0, 'drive', '2027-01-04 12:00Z', '2027-01-04 13:00Z', 0, 14400000, 0);
		INSERT INTO booking (idempotency_key, truck_id, freight_id, route_id, state, booked_at) VALUES ('00000000-0000-4000-8000-000000000002', 1, 1, 2, 'waiting', '2027-01-04 12:10Z');
		INSERT INTO game_event (run_at, kind, payload) VALUES ('2027-01-04 13:00Z', 'segment_end', '{"tripId": 1, "seq": 0}');`
)

// oldWorlds are from every version that had companies. In each, the truck of
// company 1 is on the road to Hamburg and that of company 2 waits there.
var oldWorlds = []struct {
	version string
	known   int // migrations
	rows    string
	paid    bool // carries freight
	next    bool
}{
	{"0.2.0", 2, company + onTheRoad + road + second, false, false},
	{"0.2.1", 3, company + onTheRoad + road + second, false, false},
	{"0.3.0", 4, company + freight + road + second, true, false},
	{"0.4.0", 5, company + freight + road + booked + second, true, true},
	{"notebook", 6, company + freight + road + booked + second, true, true},
	{"0.5.0", 7, company + freight + road + booked + second, true, true},
	{"places", 8, placed, true, true},
}

func TestVanTrainingAndLettersComeToExistingWorlds(t *testing.T) {
	for _, tc := range oldWorlds {
		t.Run(tc.version, func(t *testing.T) {
			t.Parallel()
			db := upgraded(t, tc.known, tc.rows)
			ctx := t.Context()
			now := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
			var g *game.Game
			start := func() {
				t.Helper()
				var err error
				if g, err = game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }, Cities: testdb.SmallMap}); err != nil {
					t.Fatal(err)
				}
			}
			process := func() {
				t.Helper()
				if _, err := g.ProcessDue(ctx); err != nil {
					t.Fatal(err)
				}
			}
			vans := func() (list []game.TruckView) {
				t.Helper()
				all, err := g.Trucks(ctx, 1)
				if err != nil {
					t.Fatal(err)
				}
				for _, k := range all {
					if k.Type == "van" {
						list = append(list, k)
					} else if k.Name != "Božena" || k.Type != "truck" || k.Number != 1 {
						t.Errorf("truck = %+v", k)
					}
				}
				return list
			}
			// Which letters a company has, the latest first, and when the last one came.
			letters := func(company int64) string {
				t.Helper()
				list, err := g.Letters(ctx, company)
				if err != nil || len(list) == 0 {
					t.Fatalf("letters = %+v, %v", list, err)
				}
				text := fmt.Sprint(time.UnixMilli(list[0].At).UTC().Format("15:04"))
				for _, l := range list {
					text += " " + l.ID
				}
				return text
			}
			start()
			for company := range int64(2) {
				if got := letters(company + 1); got != "12:30 start" {
					t.Errorf("company %d has the letters %s, want the first one now", company+1, got)
				}
			}
			for i, k := range vans() {
				home := []string{"prague", "hamburg"}[i]
				if k.CompanyID != int64(i+1) || k.Number != 2 || k.Name != "Flea" || k.CityID == nil || *k.CityID != home || k.PlaceID == nil || !strings.HasPrefix(*k.PlaceID, home+"-") {
					t.Errorf("van = %+v, want it at home in %s", k, home)
				}
			}
			again, err := store.Open(ctx, db.Config().ConnString()) // an update that changes nothing
			if err != nil {
				t.Fatal(err)
			}
			again.Close()
			start()
			if n := len(vans()); n != 2 {
				t.Fatalf("%d vans after a restart, want one for each of the two companies", n)
			}

			// The truck goes on as before, also with a load from the old version.
			process()
			g.LearnRoads(ctx)
			now = time.Date(2027, 1, 4, 13, 0, 0, 0, time.UTC)
			process()
			trucks, err := g.Trucks(ctx, 1, 1)
			if err != nil || (trucks[0].Trip != nil) != tc.next {
				t.Fatalf("truck = %+v, %v", trucks, err)
			}
			if tc.next && (trucks[0].Trip.To != "prague" || time.UnixMilli(trucks[0].Trip.ArrivesAt).Sub(now) != 90*time.Minute || *trucks[0].Trip.Tonnes < 8) {
				t.Errorf("trip = %+v, want 6 game hours with an hour each for loading and unloading", trucks[0].Trip)
			}
			var before int
			if err := db.QueryRow(ctx, `SELECT count(*) FROM money_transaction WHERE company_id = 1`).Scan(&before); err != nil {
				t.Fatal(err)
			}

			// The arrival in Hamburg brings a letter, but none about a loss: the trip had
			// a profit, or it is from before version 0.3.0 and cost nothing.
			if got := letters(1); got != "13:00 first_city start" {
				t.Errorf("letters = %s, want one about the visit to Hamburg", got)
			}
			if got := letters(2); got != "12:30 start" {
				t.Errorf("letters = %s, want no other one for a company that did nothing", got)
			}

			// The van can work at once.
			van := vans()[0]
			offers, err := g.Market(ctx, 1)
			if err != nil {
				t.Fatal(err)
			}
			var load *game.Freight
			for _, f := range offers {
				if f.Vehicle == "van" && f.FromPlace == *van.PlaceID {
					load = &f
				}
			}
			if load == nil {
				t.Fatalf("nothing waits for the van in %+v", offers)
			}
			if err := g.Dispatch(ctx, 1, game.Order{TruckID: van.ID, FreightID: load.ID}, "00000000-0000-4000-8000-0000000000aa"); err != nil {
				t.Fatal(err)
			}
			now = now.Add(time.Hour)
			process()
			if k := vans()[0]; k.PlaceID == nil || *k.PlaceID != load.ToPlace {
				t.Errorf("van = %+v, want it at %s", k, load.ToPlace)
			}
			trips, err := g.FinishedTrips(ctx, 1)
			if err != nil || len(trips) != 2 || trips[0].TruckType != "van" || trips[0].Income != load.Reward || trips[1].TruckName != "Božena" || (trips[1].Cargo != nil) != tc.paid {
				t.Errorf("trips = %+v, %v; want the one of the van and the old one", trips, err)
			}
			var after, failed int
			if err := db.QueryRow(ctx, `SELECT (SELECT count(*) FROM money_transaction WHERE company_id = 1), (SELECT count(*) FROM game_event WHERE attempts > 0)`).
				Scan(&after, &failed); err != nil || after != before+2 || failed != 0 {
				t.Errorf("%d money transactions after %d, %d failed events, %v", after, before, failed, err)
			}

			// Whoever loses the van later, for example by selling it, gets no other one.
			if _, err := db.Exec(ctx, `DELETE FROM truck WHERE type = 'van' AND company_id = 2`); err != nil {
				t.Fatal(err)
			}
			start()
			if n := len(vans()); n != 1 {
				t.Errorf("%d vans, want no new one", n)
			}

			// Company 2 has never driven, so Mr. Novák still waits for it. Company 1
			// has, and it gets no training trip, also when its truck is at home.
			training := func(company int64) (n int) {
				t.Helper()
				offers, err := g.Market(ctx, company)
				if err != nil {
					t.Fatal(err)
				}
				for _, f := range offers {
					if f.Training {
						n++
					}
				}
				return n
			}
			now = now.Add(10 * time.Hour)
			process()
			start()
			if trucks, err := g.Trucks(ctx, 1, 1); err != nil || trucks[0].Trip != nil || tc.next != (*trucks[0].CityID == "prague") {
				t.Errorf("truck = %+v, %v", trucks, err)
			}
			if one, two := training(1), training(2); one != 0 || two != 1 {
				t.Errorf("%d and %d training trips, want one for the company that has never finished a trip", one, two)
			}
			var newcomer int64
			if err := g.FoundCompany(ctx, "Newcomer", "kiel", func(_ pgx.Tx, id int64) error { newcomer = id; return nil }); err != nil {
				t.Fatal(err)
			}
			if list := vans(); len(list) != 2 || list[1].CompanyID != newcomer {
				t.Errorf("vans = %+v, want one for the new company", list)
			}
			if n := training(newcomer); n != 1 {
				t.Errorf("%d training trips for the new company", n)
			}
		})
	}
}

// Freight from before there were types is for trucks, and nothing about it
// changes.
func TestOldFreightIsForTrucks(t *testing.T) {
	db := upgraded(t, 8, placed)
	var got string
	if err := db.QueryRow(t.Context(), `SELECT string_agg(concat_ws(' ', vehicle, tonnes, handling_ms), ', ' ORDER BY id) FROM freight`).Scan(&got); err != nil {
		t.Fatal(err)
	}
	hour := sim.Truck.Handling.Milliseconds()
	if want := fmt.Sprintf("truck 21 %d, truck 24 %d", hour, hour); got != want {
		t.Errorf("freight = %s, want %s", got, want)
	}
}
