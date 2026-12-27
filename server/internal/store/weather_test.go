package store_test

import (
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/store"
)

// A world of version 0.6.0, some weeks after it began. The truck of company 1 is
// on the road to Hamburg with a next load, its van drives a small load, and
// company 2 waits in Hamburg, where three offers are open.
const released = `
	INSERT INTO city VALUES ('prague', 'Prague', 'CZ', 14.61, 50.11), ('hamburg', 'Hamburg', 'DE', 10.07, 53.53);
	INSERT INTO city_character VALUES ('prague', '{beverages,pallets,machinery}', '{containers,food,furniture,steel}', 7, 1), ('hamburg', '{containers,food,paper}', '{machinery,car_parts,grain}', 3, 0.7);
	INSERT INTO place VALUES ('prague-malesice', 'prague', 'industrial', 'Malešice', 14.52904, 50.08281), ('prague-uhrineves', 'prague', 'rail', 'Uhříněves', 14.58603, 50.03758),
		('prague-kladno', 'prague', 'town', 'Kladno', 14.10342, 50.14702), ('hamburg-billbrook', 'hamburg', 'industrial', 'Billbrook', 10.09025, 53.5335);
	INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) VALUES
		('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'artic40', 650000, 14400000, '[]'),
		('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'artic40', 650000, 14400000, '[]'),
		('prague', 'prague', 'prague-uhrineves', 'prague-kladno', 'van35', 50000, 3600000, '[]');
	INSERT INTO company (name, home_city, created_at) VALUES ('One', 'prague', '2026-12-20 00:00Z'), ('Two', 'hamburg', '2026-12-20 00:00Z');
	INSERT INTO money_transaction (company_id, at, kind) VALUES (1, '2026-12-20 00:00Z', 'capital'), (2, '2026-12-20 00:00Z', 'capital');
	INSERT INTO ledger_entry VALUES (1, 'cash', 1000000), (1, 'capital', -1000000), (2, 'cash', 1000000), (2, 'capital', -1000000);
	INSERT INTO truck (company_id, number, type, name, city_id, place_id, hours, hours_at) VALUES
		(1, 1, 'truck', 'Božena', NULL, NULL, '{"extensionsLeft": 2}', '2027-01-04 11:00Z'), (1, 2, 'van', 'Flea', NULL, NULL, '{"extensionsLeft": 2}', '2027-01-04 11:00Z'),
		(2, 1, 'truck', 'Božena', 'hamburg', 'hamburg-billbrook', '{"extensionsLeft": 2}', '2027-01-04 11:00Z');
	INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, company_id, vehicle, handling_ms) VALUES
		('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'steel', 21, 130000, 650000, '2027-01-04 20:00Z', '2027-01-06 13:00Z', 1, 'truck', 3600000),
		('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'steel', 24, 100000, 650000, '2027-01-04 13:00Z', '2027-01-05 13:00Z', 1, 'truck', 3600000),
		('prague', 'prague', 'prague-uhrineves', 'prague-kladno', 'tools', 0.35, 6000, 50000, '2027-01-04 13:00Z', '2027-01-05 13:00Z', 1, 'van', 1200000),
		('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'paper', 20, 101000, 650000, '2027-01-04 19:00Z', '2027-01-06 13:00Z', NULL, 'truck', 3600000),
		('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'machinery', 9, 102000, 650000, '2027-01-04 20:00Z', '2027-01-06 13:00Z', NULL, 'truck', 3600000),
		('hamburg', 'prague', 'hamburg-billbrook', 'prague-malesice', 'steel', 22, 103000, 650000, '2027-01-04 21:00Z', '2027-01-06 13:00Z', NULL, 'truck', 3600000);
	INSERT INTO trip (truck_id, from_city, to_city, to_place, idempotency_key, departed_at, arrives_at, hours_after, freight_id, fuel, tolls, wages, upkeep) VALUES
		(1, 'prague', 'hamburg', 'hamburg-billbrook', '00000000-0000-4000-8000-000000000001', '2027-01-04 12:00Z', '2027-01-04 13:00Z', '{"extensionsLeft": 2}', 2, 29250, 13000, 5600, 3250),
		(2, 'prague', 'prague', 'prague-kladno', '00000000-0000-4000-8000-000000000003', '2027-01-04 12:20Z', '2027-01-04 12:40Z', '{"extensionsLeft": 2}', 3, 500, 0, 2000, 150);
	INSERT INTO trip_leg VALUES (1, 0, 1, true), (2, 0, 3, true);
	INSERT INTO trip_segment (trip_id, seq, kind, starts_at, ends_at, drive_from_ms, drive_to_ms, leg) VALUES
		(1, 0, 'drive', '2027-01-04 12:00Z', '2027-01-04 13:00Z', 0, 14400000, 0), (2, 0, 'drive', '2027-01-04 12:20Z', '2027-01-04 12:40Z', 0, 3600000, 0);
	INSERT INTO booking (idempotency_key, truck_id, freight_id, route_id, state, booked_at, rates) VALUES ('00000000-0000-4000-8000-000000000002', 1, 1, 2, 'waiting', '2027-01-04 12:10Z',
		'{"litresPer100Km": 30, "fuelPerLitre": 100, "tollPerKm": 20, "wagePerHour": 1400, "upkeepPerKm": 5}');
	INSERT INTO city_visit (company_id, city_id, at, cargo, per_km) VALUES (1, 'prague', '2026-12-20 00:00Z', '{pallets}', '{160}'), (2, 'hamburg', '2026-12-20 00:00Z', '{paper}', '{110}');
	INSERT INTO letter VALUES (1, 'start', '2026-12-20 00:00Z', NULL), (2, 'start', '2026-12-20 00:00Z', NULL);
	INSERT INTO game_event (run_at, kind, payload) VALUES ('2027-01-04 13:00Z', 'segment_end', '{"tripId": 1, "seq": 0}'), ('2027-01-04 12:40Z', 'segment_end', '{"tripId": 2, "seq": 0}'),
		('2027-01-04 12:35Z', 'market_tick', '{"city": "hamburg"}'), ('2027-01-04 12:36Z', 'market_tick', '{"city": "prague"}');`

// Trips, bookings and offers of version 0.6.0 go on as before, in whichever
// season the world is when the update comes.
func TestWeatherComesToExistingWorlds(t *testing.T) {
	now0 := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
	for _, tc := range []struct {
		epoch time.Time
		date  sim.Date
	}{
		{now0.Add(-3 * time.Hour), sim.Date{Year: 1, Season: sim.Spring, Day: 1}}, // the update comes on the first day
		{now0.Add(-10 * 24 * time.Hour), sim.Date{Year: 1, Season: sim.Summer, Day: 13}},
		{now0.Add(-13*24*time.Hour - 14*time.Hour), sim.Date{Year: 1, Season: sim.Summer, Day: 28}}, // and autumn begins soon after it
		{now0.Add(-15 * 24 * time.Hour), sim.Date{Year: 1, Season: sim.Autumn, Day: 5}},
		{now0.Add(-23 * 24 * time.Hour), sim.Date{Year: 1, Season: sim.Winter, Day: 9}},
		{now0.Add(-60 * 24 * time.Hour), sim.Date{Year: 3, Season: sim.Spring, Day: 17}},
	} {
		t.Run(fmt.Sprint(tc.date), func(t *testing.T) {
			t.Parallel()
			db := upgraded(t, 11, fmt.Sprintf(`INSERT INTO world (epoch, speed) VALUES ('%s', 4);`, tc.epoch.Format(time.RFC3339))+released)
			ctx := t.Context()
			now := now0
			var g *game.Game
			start := func() {
				t.Helper()
				var err error
				if g, err = game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }}); err != nil {
					t.Fatal(err)
				}
			}
			process := func() {
				t.Helper()
				if _, err := g.ProcessDue(ctx); err != nil {
					t.Fatal(err)
				}
			}
			outside := func() game.Outside {
				t.Helper()
				o, err := g.Outside(ctx, 1)
				if err != nil {
					t.Fatal(err)
				}
				return o
			}
			offers := func(company int64) (list []string) {
				t.Helper()
				market, err := g.Market(ctx, company)
				if err != nil {
					t.Fatal(err)
				}
				for _, f := range market {
					if f.Event != nil {
						t.Errorf("offer %+v helps in an event", f)
					}
					if f.Vehicle == "truck" && !f.Training {
						list = append(list, fmt.Sprint(f.ID, " ", f.Cargo, " ", f.Tonnes, " ", f.Reward, " ", f.ExpiresAt, " ", f.DueAt))
					}
				}
				slices.Sort(list)
				return list
			}
			start()
			first := outside()
			if got := (sim.Date{Year: first.Year, Season: first.Season, Day: first.Day}); got != tc.date {
				t.Errorf("the date is %+v, want %+v", got, tc.date)
			}
			for _, r := range first.Regions {
				if r.Today.Sky == "" || len(r.Forecast) != 2 {
					t.Errorf("region = %+v", r)
				}
			}
			if len(first.Events) != 0 {
				t.Errorf("events = %+v", first.Events)
			}
			waiting := offers(2)
			if len(waiting) != 3 {
				t.Fatalf("offers in Hamburg = %v, want the three old ones", waiting)
			}
			again, err := store.Open(ctx, db.Config().ConnString()) // the update has no second effect
			if err != nil {
				t.Fatal(err)
			}
			again.Close()
			start()
			if o := outside(); !reflect.DeepEqual(o, first) {
				t.Errorf("after a restart, it is %+v outside, want %+v", o, first)
			}
			if got := offers(2); !slices.Equal(got, waiting) {
				t.Errorf("offers = %v, want %v", got, waiting)
			}

			next, err := g.Trucks(ctx, 1, 1)
			if err != nil || next[0].Next == nil {
				t.Fatalf("truck = %+v, %v", next, err)
			}
			promised := *next[0].Next
			process()
			g.LearnRoads(ctx)
			now = time.Date(2027, 1, 4, 13, 0, 0, 0, time.UTC)
			process()
			for _, o := range waiting {
				if !slices.Contains(offers(2), o) {
					t.Errorf("the offer %s is gone", o)
				}
			}
			trucks, err := g.Trucks(ctx, 1, 1, 2)
			if err != nil || trucks[0].Trip == nil || trucks[0].Trip.To != "prague" || trucks[0].Trip.ArrivesAt != promised.ArrivesAt || trucks[1].PlaceID == nil || *trucks[1].PlaceID != "prague-kladno" {
				t.Fatalf("trucks = %+v, %v", trucks, err)
			}

			// Company 2 takes an old offer, and everything arrives.
			quote, err := g.Quote(ctx, 2, game.Order{TruckID: 3, FreightID: 6})
			if err != nil || quote.Income != 103_000 {
				t.Fatalf("quote = %+v, %v", quote, err)
			}
			if err := g.Dispatch(ctx, 2, game.Order{TruckID: 3, FreightID: 6}, "00000000-0000-4000-8000-0000000000aa"); err != nil {
				t.Fatal(err)
			}
			now = now.Add(6 * time.Hour) // into the next game day
			start()
			process()
			if o := outside(); reflect.DeepEqual(o, first) || len(o.Regions) != len(first.Regions) {
				t.Errorf("the next day is %+v", o)
			}
			for company, want := range map[int64]sim.Money{
				1: 1_000_000 + 100_000 - 51_100 + 6_000 - 2_650 + promised.Profit,
				2: 1_000_000 + quote.Profit,
			} {
				if got, err := g.Balance(ctx, company); err != nil || got != want {
					t.Errorf("company %d has %d, %v; want %d as promised", company, got, err, want)
				}
			}
			var failed, days, decisions, notBalanced int
			if err := db.QueryRow(ctx, `SELECT (SELECT count(*) FROM game_event WHERE attempts > 0), (SELECT count(*) FROM game_event WHERE kind = 'new_day' AND done_at IS NULL),
				(SELECT count(*) FROM world_event), (SELECT count(*) FROM (SELECT FROM ledger_entry GROUP BY transaction_id HAVING sum(amount) <> 0))`).Scan(&failed, &days, &decisions, &notBalanced); err != nil {
				t.Fatal(err)
			}
			if wantDecisions := map[bool]int{true: 1}[tc.date.Season == sim.Summer]; failed != 0 || days != 1 || decisions != wantDecisions || notBalanced != 0 {
				t.Errorf("%d events failed, %d next days, %d decisions about a drought, %d wrong transactions", failed, days, decisions, notBalanced)
			}

			// The season also brings its own cargo to an old world.
			if _, err := db.Exec(ctx, `DELETE FROM freight WHERE company_id IS NULL`); err != nil {
				t.Fatal(err)
			}
			cargo := map[string]bool{}
			for range 12 {
				now = now.Add(15 * time.Minute)
				process()
				rows, err := db.Query(ctx, `DELETE FROM freight WHERE company_id IS NULL AND vehicle = 'truck' RETURNING cargo`)
				if err != nil {
					t.Fatal(err)
				}
				list, err := pgx.CollectRows(rows, pgx.RowTo[string])
				if err != nil {
					t.Fatal(err)
				}
				for _, c := range list {
					cargo[c] = true
				}
			}
			season := outside()
			for _, c := range season.Wanted {
				if !cargo[c] {
					t.Errorf("in %s, nobody sends %s: %v", season.Season, c, cargo)
				}
			}
		})
	}
}
