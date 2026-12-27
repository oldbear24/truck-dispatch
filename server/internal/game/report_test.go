package game

import (
	"errors"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) report(id int64) TripReport {
	w.t.Helper()
	r, err := w.TripReport(w.t.Context(), w.ours, id)
	if err != nil {
		w.t.Fatal(err)
	}
	return r
}

func (w *world) finished() []TripSummary {
	w.t.Helper()
	trips, err := w.FinishedTrips(w.t.Context(), w.ours)
	if err != nil {
		w.t.Fatal(err)
	}
	return trips
}

func TestTripReportMatchesTheBank(t *testing.T) {
	w := newWorld(t)
	if trips := w.finished(); trips == nil || len(trips) != 0 {
		t.Errorf("trips = %v, want an empty list", trips)
	}
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, day, 30*time.Hour)
	q := w.quote(next(id))
	w.book(id, keyB)
	w.arrive()
	w.arrive()
	w.wantIn("kiel")

	// Every amount of the statement appears in the report with the same value.
	statement, err := w.Finance(t.Context(), w.ours)
	if err != nil || len(statement.Transactions) != 4 {
		t.Fatalf("statement = %+v, %v", statement, err)
	}
	costs, pay, emptyCosts := statement.Transactions[0], statement.Transactions[1], statement.Transactions[2]

	trips := w.finished()
	if len(trips) != 2 || trips[0].To != "kiel" || trips[1].To != "hamburg" {
		t.Fatalf("trips = %+v, want the newest first", trips)
	}
	paid, empty := w.report(trips[0].ID), w.report(trips[1].ID)
	if paid.TripSummary.Profit != trips[0].Profit || paid.Income != trips[0].Income || !trips[0].Late || trips[1].Late {
		t.Errorf("list %+v and report %+v differ", trips, paid)
	}
	if paid.Income != pay.Amount || paid.Profit != pay.Amount+costs.Amount || paid.Costs.Total() != -costs.Amount ||
		int(paid.Costs.Fuel) != -costs.Parts["fuel"] || int(paid.Costs.Tolls) != -costs.Parts["tolls"] ||
		int(paid.Costs.Wages) != -costs.Parts["wages"] || int(paid.Costs.Upkeep) != -costs.Parts["upkeep"] {
		t.Errorf("report = %+v, bank says %+v and %+v", paid, pay, costs)
	}
	if empty.Income != 0 || empty.Profit != emptyCosts.Amount || empty.Costs.Total() != -emptyCosts.Amount {
		t.Errorf("empty trip = %+v, bank says %+v", empty, emptyCosts)
	}
	if got := sim.StartCapital + trips[0].Profit + trips[1].Profit; got != statement.Balance {
		t.Errorf("the profits lead to %d, the bank says %d", got, statement.Balance)
	}

	// The rest explains it.
	if paid.TruckNumber != 1 || paid.From != "hamburg" || *paid.Cargo != "steel" || *paid.Tonnes != 24 || paid.Meters != 650_000 ||
		paid.DepartedAt != q.DepartsAt || paid.ArrivedAt != q.ArrivesAt || len(paid.Segments) != len(q.Segments) || paid.Segments[0] != q.Segments[0] {
		t.Errorf("report = %+v, quoted %+v", paid, q)
	}
	late := 4 * (paid.ArrivedAt - *paid.DueAt)
	hours := (late + time.Hour.Milliseconds() - 1) / time.Hour.Milliseconds()
	if paid.LateBy != late || *paid.Reward != 1_000*sim.Euro || paid.Penalty != q.Penalty || paid.Penalty != 50*sim.Euro*sim.Money(hours) || hours < 1 {
		t.Errorf("late by %d ms with a penalty of %d, want %d ms and 5%% for each of %d hours", paid.LateBy, paid.Penalty, late, hours)
	}
	if empty.Cargo != nil || empty.Reward != nil || empty.DueAt != nil || empty.LateBy != 0 || empty.Penalty != 0 || len(empty.Segments) != 5 {
		t.Errorf("empty trip = %+v", empty)
	}
}

func TestReportOfAnOnTimeDelivery(t *testing.T) {
	w := newWorld(t)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_000*sim.Euro, day, 12*time.Hour+45*time.Minute)} // to the minute
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	if r := w.report(1); r.Late || r.LateBy != 0 || r.Penalty != 0 || r.Income != *r.Reward || *r.DueAt != r.ArrivedAt {
		t.Errorf("report = %+v, want it on time", r)
	}
}

func TestReportsOfOldTrips(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	if _, err := w.db.Exec(t.Context(), `UPDATE trip SET fuel = 0, tolls = 0, wages = 0, upkeep = 0`); err != nil { // like before version 0.3.0
		t.Fatal(err)
	}
	w.arrive()
	if r := w.report(1); r.Profit != 0 || r.Costs != (sim.TripCosts{}) || r.Reward != nil || len(r.Segments) != 5 {
		t.Errorf("report = %+v, want a trip without money", r)
	}
	if trips := w.finished(); len(trips) != 1 || trips[0].Profit != 0 || trips[0].Income != 0 {
		t.Errorf("trips = %+v", trips)
	}
}

func TestReportsArePrivate(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	notFound := func(company, trip int64) {
		t.Helper()
		if r, err := w.TripReport(t.Context(), company, trip); !errors.Is(err, ErrNotFound) {
			t.Errorf("company %d reads trip %d: %+v, %v, want ErrNotFound", company, trip, r, err)
		}
	}
	notFound(w.ours, 1) // still on the road
	if trips := w.finished(); len(trips) != 0 {
		t.Errorf("trips = %+v, want none before the arrival", trips)
	}
	w.arrive()
	w.report(1)
	notFound(w.rival, 1)
	notFound(w.ours, 2)
	if trips, err := w.FinishedTrips(t.Context(), w.rival); err != nil || len(trips) != 0 {
		t.Errorf("a rival sees %+v, %v", trips, err)
	}
}

func TestTripListIsLimited(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.arrive()
	if _, err := w.db.Exec(t.Context(), `INSERT INTO trip (truck_id, from_city, to_city, state, departed_at, arrives_at, hours_after)
		SELECT 1, from_city, to_city, 'done', departed_at, arrives_at - i * interval '1 hour', '{}' FROM trip, generate_series(1, 60) i`); err != nil {
		t.Fatal(err)
	}
	w.exec(`INSERT INTO trip_leg SELECT t.id, l.seq, l.route_id, l.loaded FROM trip t, trip_leg l WHERE t.id <> 1`)
	trips := w.finished()
	if len(trips) != 50 || trips[0].ID != 1 {
		t.Fatalf("%d trips from %+v, want the latest 50", len(trips), trips[0])
	}
	for i, trip := range trips[1:] {
		if trip.ArrivedAt >= trips[i].ArrivedAt {
			t.Fatalf("trip %d is out of order", i+1)
		}
	}
}
