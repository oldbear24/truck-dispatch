package store_test

import (
	"reflect"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A world as version 0.6.0 left it. The truck of company 1 is on the road to
// Hamburg with freight, and has a next load whose prices an admin has changed
// since. Its van is on the way, too. Company 2 has finished a trip, and its truck
// waits in Hamburg with a tired driver, while the van has only had a short day.
const beforeModels = `
	INSERT INTO world (epoch, speed) VALUES ('2027-01-01 00:00Z', 4);
	INSERT INTO city VALUES ('prague', 'Prague', 'CZ', 14.61, 50.11), ('hamburg', 'Hamburg', 'DE', 10.07, 53.53);
	INSERT INTO place VALUES ('prague-malesice', 'prague', 'industrial', 'Malešice', 14.52904, 50.08281), ('prague-uhrineves', 'prague', 'rail', 'Uhříněves', 14.6, 50.03),
		('hamburg-billbrook', 'hamburg', 'industrial', 'Billbrook', 10.09025, 53.5335), ('hamburg-altenwerder', 'hamburg', 'port', 'Altenwerder', 9.93, 53.5);
	INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) VALUES
		('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'artic40', 650000, 32400000, '[]'),
		('hamburg', 'prague', 'hamburg-altenwerder', 'prague-uhrineves', 'artic40', 640000, 31000000, '[]'),
		('hamburg', 'hamburg', 'hamburg-billbrook', 'hamburg-altenwerder', 'artic40', 20000, 1800000, '[]'),
		('prague', 'prague', 'prague-malesice', 'prague-uhrineves', 'van35', 12000, 1500000, '[]');
	INSERT INTO company (name, home_city, created_at) VALUES ('One', 'prague', '2027-01-01 00:00Z'), ('Two', 'hamburg', '2027-01-01 00:00Z');
	INSERT INTO truck (company_id, number, type, name, city_id, place_id, hours, hours_at) VALUES
		(1, 1, 'truck', 'Božena', NULL, NULL, '{"sinceBreak": 0, "drivenToday": 0, "onShift": 0, "extensionsLeft": 2}', '2027-01-01 00:00Z'),
		(1, 2, 'van', 'Flea', NULL, NULL, '{"sinceBreak": 0, "drivenToday": 0, "onShift": 0, "extensionsLeft": 2}', '2027-01-01 00:00Z'),
		(2, 1, 'truck', 'Božena', 'hamburg', 'hamburg-billbrook', '{"sinceBreak": 3600000000000, "drivenToday": 30600000000000, "onShift": 39600000000000, "extensionsLeft": 1}', '2027-01-04 12:00Z'),
		(2, 2, 'van', 'Flea', 'hamburg', 'hamburg-billbrook', '{"sinceBreak": 1800000000000, "drivenToday": 1800000000000, "onShift": 4200000000000, "extensionsLeft": 2}', '2027-01-04 12:15Z');
	INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, company_id, vehicle, handling_ms) VALUES
		('prague', 'hamburg', 'prague-malesice', 'hamburg-billbrook', 'steel', 24, 104000, 650000, '2027-01-04 13:00Z', '2027-01-05 13:00Z', 1, 'truck', 3600000),
		('hamburg', 'prague', 'hamburg-altenwerder', 'prague-uhrineves', 'containers', 21, 131000, 640000, '2027-01-04 20:00Z', '2027-01-08 13:00Z', 1, 'truck', 3600000),
		('prague', 'prague', 'prague-malesice', 'prague-uhrineves', 'bread', 0.35, 4400, 12000, '2027-01-04 20:00Z', '2027-01-08 13:00Z', 1, 'van', 1200000);
	INSERT INTO trip (truck_id, from_city, to_city, to_place, idempotency_key, state, departed_at, arrives_at, hours_after, freight_id, fuel, tolls, wages, upkeep, told) VALUES
		(3, 'prague', 'hamburg', 'hamburg-billbrook', '00000000-0000-4000-8000-000000000001', 'done', '2027-01-04 09:15Z', '2027-01-04 12:00Z',
			'{"sinceBreak": 3600000000000, "drivenToday": 30600000000000, "onShift": 39600000000000, "extensionsLeft": 1}', NULL, 29250, 13000, 15400, 3250, true),
		(1, 'prague', 'hamburg', 'hamburg-billbrook', '00000000-0000-4000-8000-000000000002', 'active', '2027-01-04 10:00Z', '2027-01-04 13:00Z',
			'{"sinceBreak": 16200000000000, "drivenToday": 32400000000000, "onShift": 42300000000000, "extensionsLeft": 2}', 1, 29250, 13000, 16450, 3250, false),
		(2, 'prague', 'prague', 'prague-uhrineves', '00000000-0000-4000-8000-000000000003', 'active', '2027-01-04 12:20Z', '2027-01-04 12:40Z',
			'{"sinceBreak": 1500000000000, "drivenToday": 1500000000000, "onShift": 3900000000000, "extensionsLeft": 2}', 3, 180, 0, 1517, 36, false);
	INSERT INTO trip_leg VALUES (1, 0, 1, false), (2, 0, 1, true), (3, 0, 4, true);
	INSERT INTO trip_segment (trip_id, seq, kind, leg, starts_at, ends_at, drive_from_ms, drive_to_ms) VALUES
		(1, 0, 'drive', 0, '2027-01-04 09:15Z', '2027-01-04 12:00Z', 0, 32400000),
		(2, 0, 'drive', 0, '2027-01-04 10:00Z', '2027-01-04 13:00Z', 0, 32400000), (3, 0, 'drive', 0, '2027-01-04 12:20Z', '2027-01-04 12:40Z', 0, 1500000);
	WITH t AS (INSERT INTO money_transaction (company_id, at, kind, trip_id) VALUES (1, '2027-01-01 00:00Z', 'capital', NULL), (2, '2027-01-01 00:00Z', 'capital', NULL) RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', 1000000), ('capital', -1000000)) AS e (account, amount);
	WITH t AS (INSERT INTO money_transaction (company_id, at, kind, trip_id) VALUES (2, '2027-01-04 12:00Z', 'trip_costs', 1) RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', -60900), ('fuel', 29250), ('tolls', 13000), ('wages', 15400), ('upkeep', 3250)) AS e (account, amount);
	WITH t AS (INSERT INTO money_transaction (company_id, at, kind, reason) VALUES (2, '2027-01-04 12:01Z', 'correction', 'A present') RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', 5000), ('correction', -5000)) AS e (account, amount);
	INSERT INTO booking (idempotency_key, truck_id, freight_id, approach_id, route_id, state, booked_at, rates) VALUES
		('00000000-0000-4000-8000-000000000004', 1, 2, 3, 2, 'waiting', '2027-01-04 12:10Z',
			'{"litresPer100Km": 30, "fuelPerLitre": 183, "tollPerKm": 27, "wagePerHour": 1777, "upkeepPerKm": 7}');
	INSERT INTO price VALUES ('fuelPerLitre', 201), ('wagePerHour', 1500);
	INSERT INTO game_event (run_at, kind, payload) VALUES ('2027-01-04 13:00Z', 'segment_end', '{"tripId": 2, "seq": 0}'), ('2027-01-04 12:40Z', 'segment_end', '{"tripId": 3, "seq": 0}');`

// Every vehicle of a world of version 0.6.0 gets a driver who has its hours, and
// everything that was going on ends with the same money as before.
func TestFleetComesToTheReleasedWorld(t *testing.T) {
	db := upgraded(t, 11, beforeModels)
	ctx := t.Context()
	now := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
	g, err := game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }})
	if err != nil {
		t.Fatal(err)
	}
	clock := sim.Clock{Epoch: time.Date(2027, 1, 1, 0, 0, 0, 0, time.UTC), Speed: 4}
	hour := time.Hour
	truckHours := sim.DriverHours{SinceBreak: 4*hour + 30*time.Minute, DrivenToday: 9 * hour, OnShift: 11*hour + 45*time.Minute, ExtensionsLeft: 2}
	hoursOf := func(truck int64) (h sim.DriverHours, at time.Time) {
		t.Helper()
		if err := db.QueryRow(ctx, `SELECT d.hours, d.hours_at FROM truck k JOIN driver d ON d.id = k.driver_id WHERE k.id = $1`, truck).Scan(&h, &at); err != nil {
			t.Fatal(err)
		}
		return h, at.UTC()
	}
	balance := func(company int64) sim.Money {
		t.Helper()
		b, err := g.Balance(ctx, company)
		if err != nil {
			t.Fatal(err)
		}
		return b
	}

	for company := range int64(2) {
		p, err := g.People(ctx, company+1)
		if err != nil || len(p.Drivers) != 2 {
			t.Fatalf("people = %+v, %v", p, err)
		}
		you, helper := p.Drivers[0], p.Drivers[1]
		first := 2*company + 1
		if you.Name != "You" || !you.IsOwner || *you.VehicleID != first || helper.IsOwner || helper.Name == "" || helper.Name == "You" || *helper.VehicleID != first+1 {
			t.Errorf("drivers = %+v", p.Drivers)
		}
		for _, d := range p.Drivers {
			if d.CanLeave || len(d.Traits) != 0 || d.WagePerHour != 1500 || d.HomeCity != []string{"prague", "hamburg"}[company] || d.Age < 20 || d.City != nil || *d.ReadyAt > now.UnixMilli() {
				t.Errorf("driver = %+v, want the usual wage, which an admin has changed", d)
			}
		}
		if trips := []int{0, 1}[company]; you.Trips != trips || helper.Trips != 0 {
			t.Errorf("%d and %d trips, want %d and 0", you.Trips, helper.Trips, trips)
		}
	}
	trucks, err := g.Trucks(ctx, 1)
	if err != nil || len(trucks) != 4 {
		t.Fatalf("trucks = %+v, %v", trucks, err)
	}
	for i, k := range trucks {
		if k.Model != []string{"bozena", "flea"}[i%2] || len(k.Look.Parts) != 0 || (k.Own != nil) != (i < 2) || k.Own != nil && (!k.Own.IsInherited || k.Own.Value != nil || k.Own.Lease != nil) {
			t.Errorf("vehicle = %+v", k)
		}
	}
	// Those that stand have the drivers' hours of before.
	if h, at := hoursOf(3); h != (sim.DriverHours{SinceBreak: hour, DrivenToday: 8*hour + 30*time.Minute, OnShift: 11 * hour, ExtensionsLeft: 1}) || !at.Equal(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)) {
		t.Errorf("hours = %+v at %v", h, at)
	}
	if h, at := hoursOf(4); h != (sim.DriverHours{SinceBreak: 30 * time.Minute, DrivenToday: 30 * time.Minute, OnShift: 70 * time.Minute, ExtensionsLeft: 2}) || !at.Equal(time.Date(2027, 1, 4, 12, 15, 0, 0, time.UTC)) {
		t.Errorf("hours of the van = %+v at %v", h, at)
	}

	// What version 0.6.0 would have paid for the booked load, by its own formula.
	arrived := time.Date(2027, 1, 4, 13, 0, 0, 0, time.UTC)
	promised := sim.Rates{LitresPer100Km: 30, FuelPerLitre: 183, TollPerKm: 27, WagePerHour: 1777, UpkeepPerKm: 7}
	segments, after := sim.PlanTrip(sim.EURules, truckHours, sim.Leg{Drive: 30 * time.Minute}, sim.Leg{Load: hour, Drive: 31_000 * time.Second, Unload: hour})
	costs := sim.CostOf(promised, 660_000, segments)
	next := trucks[0].Next
	if next == nil || next.Costs != costs || next.Income != 131_000 || next.DepartsAt != arrived.UnixMilli() {
		t.Fatalf("next = %+v, want costs of %+v", next, costs)
	}

	now = time.Date(2027, 1, 4, 12, 45, 0, 0, time.UTC)
	process := func() {
		t.Helper()
		if _, err := g.ProcessDue(ctx); err != nil {
			t.Fatal(err)
		}
	}
	process()
	const vanProfit = 4_400 - 180 - 1_517 - 36
	if got := balance(1); got != 1_000_000+vanProfit {
		t.Errorf("balance %d after the trip of the van", got)
	}
	if h, _ := hoursOf(2); h.DrivenToday != 25*time.Minute || h.OnShift != 65*time.Minute {
		t.Errorf("hours of the van = %+v", h)
	}
	now = arrived
	process()
	const truckProfit = 104_000 - 29_250 - 13_000 - 16_450 - 3_250
	if got := balance(1); got != 1_000_000+vanProfit+truckProfit {
		t.Errorf("balance %d after the trip of the truck", got)
	}
	if h, at := hoursOf(1); h != truckHours || !at.Equal(arrived) {
		t.Errorf("hours = %+v at %v, want %+v", h, at, truckHours)
	}
	list, err := g.Trucks(ctx, 1, 1)
	if err != nil || list[0].Trip == nil || list[0].Trip.To != "prague" || list[0].Trip.DepartedAt != arrived.UnixMilli() || list[0].Next != nil {
		t.Fatalf("truck = %+v, %v; want it on its next trip", list, err)
	}
	now = arrived.Add(clock.Real(segments[len(segments)-1].End))
	process()
	if got, want := balance(1), sim.Money(1_000_000+vanProfit+truckProfit+131_000)-costs.Total(); got != want {
		t.Errorf("balance %d after the booked load, want %d", got, want)
	}
	if h, _ := hoursOf(1); h != after {
		t.Errorf("hours = %+v, want %+v", h, after)
	}
	p, err := g.People(ctx, 1)
	if err != nil || p.Drivers[0].Trips != 2 || p.Drivers[1].Trips != 1 || *p.Drivers[0].VehicleID != 1 {
		t.Errorf("people = %+v, %v", p.Drivers, err)
	}

	// The company goes on: with a reason in an old correction, a new vehicle and a
	// new driver.
	f, err := g.Finance(ctx, 2)
	if err != nil || f.Balance != 1_000_000-60_900+5_000 || *f.Transactions[0].Reason != "A present" || f.Transactions[1].Vehicle != nil {
		t.Errorf("statement = %+v, %v", f, err)
	}
	if _, err := g.Acquire(ctx, 1, game.Purchase{Model: "van", How: "lease", Name: "Rosa"}, "00000000-0000-4000-8000-0000000000b1"); err != nil {
		t.Error(err)
	}
	if err := g.Advertise(ctx, 1, "00000000-0000-4000-8000-0000000000b2"); err != nil {
		t.Error(err)
	}
	if err := g.Sell(ctx, 1, 1, "00000000-0000-4000-8000-0000000000b3"); err != game.ErrInherited {
		t.Errorf("selling the truck of grandfather: %v", err)
	}
	var failed int
	if err := db.QueryRow(ctx, `SELECT count(*) FROM game_event WHERE attempts > 0`).Scan(&failed); err != nil || failed != 0 {
		t.Errorf("%d events failed, %v", failed, err)
	}
}

// The same happens to a world from any older version.
func TestDriversComeToExistingWorlds(t *testing.T) {
	for _, tc := range oldWorlds {
		t.Run(tc.version, func(t *testing.T) {
			t.Parallel()
			db := upgraded(t, tc.known, tc.rows)
			rows, err := db.Query(t.Context(), `SELECT concat_ws(' ', c.id, k.type, k.model, d.is_owner, k.is_inherited, d.name = 'You', d.can_leave, d.wage,
					(SELECT string_agg(t.state, ',') FROM trip t WHERE t.truck_id = k.id AND t.driver_id = d.id))
				FROM company c JOIN truck k ON k.company_id = c.id LEFT JOIN driver d ON d.id = k.driver_id ORDER BY k.company_id, k.number`)
			if err != nil {
				t.Fatal(err)
			}
			got, err := pgx.CollectRows(rows, pgx.RowTo[string])
			if err != nil {
				t.Fatal(err)
			}
			want := []string{"1 truck bozena t t t f 100 active", "1 van flea f t f f 100", "2 truck bozena t t t f 100", "2 van flea f t f f 100"}
			if !reflect.DeepEqual(got, want) {
				t.Errorf("vehicles = %q, want %q", got, want)
			}
			var free int
			if err := db.QueryRow(t.Context(), `SELECT count(*) FROM driver d WHERE NOT EXISTS (SELECT FROM truck k WHERE k.driver_id = d.id)`).Scan(&free); err != nil || free != 0 {
				t.Errorf("%d drivers without a vehicle, %v", free, err)
			}
		})
	}
}
