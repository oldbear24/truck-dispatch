package store_test

import (
	"fmt"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// "a long password", as an older version stored it.
const oldHash = `$argon2id$v=19$m=19456,t=2,p=1$xYJS56RuL3EASmUHhIsoBQ$kOqKFCQLjdpDvySC2L0wGHoLSItBpBICXqKpMoa3BXE`

// Rows of older worlds, in which Anna's truck arrives in Hamburg at 13:00.
const (
	annasWorld = `
		INSERT INTO world (epoch, speed) VALUES ('2027-01-01 00:00Z', 4);
		INSERT INTO city VALUES ('prague', 'Prague', 'CZ', 14.61, 50.11), ('hamburg', 'Hamburg', 'DE', 10.07, 53.53);`
	anna = annasWorld + `
		INSERT INTO company (name, home_city, created_at) VALUES ('Anna Trans', 'prague', '2027-01-01 00:00Z');
		INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('Anna', '` + oldHash + `', 1, '2027-01-01 00:00Z');
		INSERT INTO session VALUES (sha256('old session'), 1, '2027-02-02 09:00Z'), (sha256('older session'), 1, '2027-02-01 09:00Z');
		INSERT INTO truck (company_id, number, hours, hours_at) VALUES (1, 1, '{"extensionsLeft": 2}', '2027-01-04 11:00Z');`
	annasTrip = `
		INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points) VALUES
			('prague', 'hamburg', 'artic40', 650000, 14400000, '[]'), ('hamburg', 'prague', 'artic40', 650000, 14400000, '[]');
		INSERT INTO trip (truck_id, route_id, idempotency_key, departed_at, arrives_at, hours_after)
			VALUES (1, 1, '00000000-0000-4000-8000-000000000001', '2027-01-04 12:00Z', '2027-01-04 13:00Z', '{"extensionsLeft": 2}');
		INSERT INTO trip_segment VALUES (1, 0, 'drive', '2027-01-04 12:00Z', '2027-01-04 13:00Z', 0, 14400000);` + annasArrival
	annasArrival = `
		INSERT INTO game_event (run_at, kind, payload) VALUES ('2027-01-04 13:00Z', 'segment_end', '{"tripId": 1, "seq": 0}');`
	annasMoney = `
		WITH t AS (INSERT INTO money_transaction (company_id, at, kind) VALUES (1, '2027-01-01 00:00Z', 'capital') RETURNING id)
			INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', 1000000), ('capital', -1000000)) AS e (account, amount);`
	annasNext = `
		INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at, company_id)
			VALUES ('hamburg', 'prague', 'steel', 24, 150000, 650000, '2027-01-04 20:00Z', '2027-01-06 13:00Z', 1);
		INSERT INTO booking (idempotency_key, truck_id, freight_id, route_id, state, booked_at)
			VALUES ('00000000-0000-4000-8000-000000000002', 1, 1, 2, 'waiting', '2027-01-04 12:10Z');`
	// Since there are places, the next load can wait at another one.
	annasPlaces = `
		INSERT INTO place VALUES ('prague-malesice', 'prague', 'industrial', 'Malešice', 14.53, 50.08), ('prague-uhrineves', 'prague', 'rail', 'Uhříněves', 14.6, 50.03),
			('hamburg-billbrook', 'hamburg', 'industrial', 'Billbrook', 10.08, 53.53), ('hamburg-altenwerder', 'hamburg', 'port', 'Altenwerder', 9.93, 53.5);
		INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) VALUES
			('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'artic40', 650000, 14400000, '[]'),
			('hamburg', 'prague', 'hamburg-altenwerder', 'prague-uhrineves', 'artic40', 650000, 14400000, '[]'),
			('hamburg', 'hamburg', 'hamburg-billbrook', 'hamburg-altenwerder', 'artic40', 20000, 1800000, '[]');
		INSERT INTO trip (truck_id, from_city, to_city, to_place, idempotency_key, departed_at, arrives_at, hours_after)
			VALUES (1, 'prague', 'hamburg', 'hamburg-billbrook', '00000000-0000-4000-8000-000000000001', '2027-01-04 12:00Z', '2027-01-04 13:00Z', '{"extensionsLeft": 2}');
		INSERT INTO trip_leg VALUES (1, 0, 1, false);
		INSERT INTO trip_segment (trip_id, seq, kind, leg, starts_at, ends_at, drive_from_ms, drive_to_ms)
			VALUES (1, 0, 'drive', 0, '2027-01-04 12:00Z', '2027-01-04 13:00Z', 0, 14400000);` + annasArrival + annasMoney + `
		INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, company_id)
			VALUES ('hamburg', 'prague', 'hamburg-altenwerder', 'prague-uhrineves', 'containers', 24, 150000, 650000, '2027-01-04 20:00Z', '2027-01-06 13:00Z', 1);
		INSERT INTO booking (idempotency_key, truck_id, freight_id, approach_id, route_id, state, booked_at)
			VALUES ('00000000-0000-4000-8000-000000000002', 1, 1, 3, 2, 'waiting', '2027-01-04 12:10Z');`
)

// In a world from every older version, players keep their passwords and can get
// a recovery code, booked loads keep their costs, and the admin panel works.
func TestAdminPanelComesToExistingWorlds(t *testing.T) {
	for _, tc := range []struct {
		version string
		known   int // migrations
		rows    string
		player  bool
		next    int // km of the booked trip
	}{
		{"0.1.0", 1, annasWorld, false, 0},
		{"0.2.0", 2, anna + annasTrip, true, 0},
		{"0.2.1", 3, anna + annasTrip, true, 0},
		{"0.3.0", 4, anna + annasTrip + annasMoney, true, 0},
		{"0.4.0", 5, anna + annasTrip + annasMoney + annasNext, true, 650},
		{"notebook", 6, anna + annasTrip + annasMoney + annasNext, true, 650},
		{"0.5.0", 7, anna + annasTrip + annasMoney + annasNext, true, 650},
		{"places", 8, anna + annasPlaces, true, 670},
	} {
		t.Run(tc.version, func(t *testing.T) {
			t.Parallel()
			db := upgraded(t, tc.known, tc.rows)
			ctx := t.Context()
			now := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
			g, err := game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }})
			if err != nil {
				t.Fatal(err)
			}
			accounts := account.New(db, g)
			panel, err := admin.New(ctx, db, g, accounts, admin.Config{Names: "boss"})
			if err != nil {
				t.Fatal(err)
			}
			boss := account.Me{Username: "Boss"} // the admin of this test needs no company
			fuel := int64(300)
			if _, err := panel.ChangePrices(ctx, boss, map[string]*int64{"fuelPerLitre": &fuel}, ""); err != nil {
				t.Fatal(err)
			}
			if _, code, err := accounts.SignUp(ctx, account.SignUp{Username: "newcomer", Password: "a long password", Company: "Newcomer", HomeCity: "kiel"}, "10.0.0.1"); err != nil || code == "" {
				t.Errorf("sign-up: %q, %v", code, err)
			}
			if !tc.player {
				return
			}

			found, err := panel.Search(ctx, "anna", 0)
			if err != nil || found.Total != 1 {
				t.Fatalf("players = %+v, %v", found, err)
			}
			anna := found.Players[0]
			if visit := time.Date(2027, 1, 3, 9, 0, 0, 0, time.UTC).UnixMilli(); anna.LastVisitAt == nil || *anna.LastVisitAt != visit || anna.HasRecoveryCode || anna.Lock != nil ||
				anna.Balance != sim.StartCapital || anna.Trucks[0].Trip == nil || anna.Trucks[0].HasNext != (tc.next > 0) || anna.Trucks[0].Trouble != nil {
				t.Errorf("player = %+v, want the visit of the newest session at %d", anna, visit)
			}
			if me, _, err := accounts.Session(ctx, "old session"); err != nil || me.HasRecoveryCode {
				t.Errorf("session = %+v, %v", me, err)
			}
			if _, err := accounts.SignIn(ctx, "anna", "a long password", "10.0.0.1"); err != nil {
				t.Errorf("sign-in: %v", err)
			}
			code, err := accounts.RenewCode(ctx, anna.ID, "a long password")
			if err != nil {
				t.Fatal(err)
			}
			if _, _, err := accounts.Recover(ctx, account.Recovery{Username: "anna", Code: code, Password: "another password"}, "10.0.0.1"); err != nil {
				t.Errorf("recovery: %v", err)
			}

			truck := func() game.TruckView {
				t.Helper()
				trucks, err := g.Trucks(ctx, 1, 1)
				if err != nil || len(trucks) != 1 {
					t.Fatalf("trucks = %+v, %v", trucks, err)
				}
				return trucks[0]
			}
			promised := sim.Money(tc.next * 30 / 100 * 150) // at the price of the older version
			if tc.next > 0 {
				if n := truck().Next; n == nil || n.Costs.Fuel != promised {
					t.Errorf("next = %+v, want fuel for %d", n, promised)
				}
			}
			now = now.Add(31 * time.Minute) // the arrival
			if _, err := g.ProcessDue(ctx); err != nil {
				t.Fatal(err)
			}
			if tc.next > 0 {
				var paid sim.Money
				if err := db.QueryRow(ctx, `SELECT fuel FROM trip WHERE state = 'active'`).Scan(&paid); err != nil || paid != promised {
					t.Errorf("fuel for %d, %v; want %d", paid, err, promised)
				}
			}
			if _, err := panel.MoveTruck(ctx, boss, 1, admin.Spot{City: "kiel"}, ""); err != nil {
				t.Fatal(err)
			}
			if k := truck(); k.CityID == nil || *k.CityID != "kiel" || k.PlaceID == nil || k.Trip != nil {
				t.Errorf("truck = %+v, want it in Kiel", k)
			}
			if err := g.Correct(ctx, 1, -500*sim.Euro, "Too much", func(pgx.Tx, game.Company, sim.Money, sim.Money) error { return nil }); err != nil {
				t.Error(err)
			}
			if f, err := g.Finance(ctx, 1); err != nil || f.Balance != sim.StartCapital-500*sim.Euro || len(f.Transactions) != 2 || f.Transactions[1].Reason != nil {
				t.Errorf("statement = %+v, %v", f, err)
			}
			now = now.Add(48 * time.Hour)
			if _, err := g.ProcessDue(ctx); err != nil {
				t.Fatal(err)
			}
			var failed int
			if err := db.QueryRow(ctx, `SELECT count(*) FROM game_event WHERE attempts > 0`).Scan(&failed); err != nil || failed != 0 {
				t.Errorf("%d events failed, %v", failed, err)
			}
		})
	}
}

// The booked load of an older world returns to the market, where every load
// needs its places.
func TestMoveATruckInAnExistingWorld(t *testing.T) {
	for known, rows := range map[int]string{
		5: anna + annasTrip + annasMoney + annasNext, 6: anna + annasTrip + annasMoney + annasNext, 7: anna + annasTrip + annasMoney + annasNext,
		8: anna + annasPlaces,
	} {
		t.Run(fmt.Sprint(known, " migrations"), func(t *testing.T) {
			t.Parallel()
			db := upgraded(t, known, rows)
			ctx := t.Context()
			now := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
			g, err := game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }})
			if err != nil {
				t.Fatal(err)
			}
			if err := g.MoveTruck(ctx, 1, "hamburg", "hamburg-altenwerder", func(_ pgx.Tx, was game.TruckMove, _ string) error {
				if was.Trip == nil || was.Trip.To != "hamburg" || was.Next == nil || was.Next.FreightID != 1 {
					t.Errorf("the truck was %+v", was)
				}
				return nil
			}); err != nil {
				t.Fatal(err)
			}
			offers, err := g.Market(ctx, 1)
			if err != nil || len(offers) != 1 || offers[0].ID != 1 || offers[0].FromPlace == "" {
				t.Fatalf("market = %+v, %v; want the load that was booked", offers, err)
			}
			if _, err := g.Quote(ctx, 1, game.Order{TruckID: 1, FreightID: 1}); err != nil {
				t.Errorf("it cannot be taken: %v", err)
			}
			now = now.Add(24 * time.Hour)
			if _, err := g.ProcessDue(ctx); err != nil {
				t.Fatal(err)
			}
			trucks, err := g.Trucks(ctx, 1, 1)
			if err != nil || trucks[0].PlaceID == nil || *trucks[0].PlaceID != "hamburg-altenwerder" {
				t.Errorf("trucks = %+v, %v; want it to stay", trucks, err)
			}
			var failed int
			if err := db.QueryRow(ctx, `SELECT count(*) FROM game_event WHERE attempts > 0`).Scan(&failed); err != nil || failed != 0 {
				t.Errorf("%d events failed, %v", failed, err)
			}
		})
	}
}
