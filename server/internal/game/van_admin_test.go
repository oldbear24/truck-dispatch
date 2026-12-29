package game

import (
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What an admin does has to count for vans too.

func TestPricesCountForVans(t *testing.T) {
	w := newVanWorld(t)
	order := Order{TruckID: van, FreightID: w.errand("prague-malesice", kladno, 50*sim.Euro, 10*time.Hour, 24*time.Hour)}
	before, err := w.Quote(t.Context(), w.ours, order)
	if err != nil {
		t.Fatal(err)
	}
	w.change(changes{"fuelPerLitre": new(int64(300)), "freightPay": new(int64(200))})
	w.fillTanks(300)
	after, err := w.Quote(t.Context(), w.ours, order)
	if err != nil {
		t.Fatal(err)
	}
	if after.Costs.Fuel < 2*before.Costs.Fuel-1 || after.Costs.Fuel > 2*before.Costs.Fuel+1 || after.Costs.Tolls != 0 {
		t.Errorf("costs went from %+v to %+v, want twice the fuel and still no tolls", before.Costs, after.Costs)
	}

	pay := func() (perLoad sim.Money) {
		w.exec(`DELETE FROM freight WHERE vehicle = 'van' AND company_id IS NULL`)
		for range 30 {
			if _, err := w.stockErrands(t.Context(), "prague"); err != nil {
				t.Fatal(err)
			}
			perLoad += sim.Money(w.count(`SELECT sum(reward) FROM freight WHERE vehicle = 'van' AND company_id IS NULL`))
			w.exec(`DELETE FROM freight WHERE vehicle = 'van' AND company_id IS NULL`)
		}
		return perLoad
	}
	high := pay()
	w.change(changes{"freightPay": nil})
	if usual := pay(); float64(high)/float64(usual) < 1.8 || float64(high)/float64(usual) > 2.2 {
		t.Errorf("small loads pay %d at 200%%, and %d at the usual price", high, usual)
	}
}

func TestBookedVanLoadKeepsItsCosts(t *testing.T) {
	w := newVanWorld(t)
	first := Order{TruckID: van, FreightID: w.errand(w.standsAt(van), kladno, 50*sim.Euro, 10*time.Hour, 24*time.Hour)}
	if err := w.Dispatch(t.Context(), w.ours, first, keyA); err != nil {
		t.Fatal(err)
	}
	next := w.errand(kladno, ricany, 60*sim.Euro, 10*time.Hour, 24*time.Hour)
	if err := w.Book(t.Context(), w.ours, van, next, keyB); err != nil {
		t.Fatal(err)
	}
	promised := w.vehicle(van).Next.Costs
	w.change(changes{"fuelPerLitre": new(int64(300)), "wagePerHour": new(int64(2800))})
	if now := w.vehicle(van).Next.Costs; now != promised {
		t.Errorf("costs of the booked load went from %+v to %+v", promised, now)
	}
	w.clock.advance(vanTrip)
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	var fuel int64
	if err := w.db.QueryRow(t.Context(), `SELECT fuel FROM trip WHERE freight_id = $1`, next).Scan(&fuel); err != nil || sim.Money(fuel) != promised.Fuel {
		t.Errorf("fuel = %d, %v, want the promised %d", fuel, err, promised.Fuel)
	}
}

func TestMovedVanFindsALoad(t *testing.T) {
	w := newVanWorld(t)
	w.exec(`DELETE FROM freight WHERE vehicle = 'van'`)
	if err := w.MoveTruck(t.Context(), van, "prague", ricany, func(pgx.Tx, TruckMove, string) error { return nil }); err != nil {
		t.Fatal(err)
	}
	w.wantErrandAt(ricany)
	offer := w.errands(w.ours)[0]
	if err := w.remove(offer.ID); err != nil {
		t.Fatal(err)
	}
	w.wantErrandAt(ricany) // another one takes its place
}

func TestAdminsLeaveTrainingTripsAlone(t *testing.T) {
	w := newEarth(t)
	w.router = streetRouter{}
	company := w.found("Newcomer", "prague")
	training := w.trainingOf(company)
	if training == nil {
		t.Fatal("no training trip")
	}
	offers, err := w.MarketOf(t.Context(), "prague")
	if err != nil || len(offers) == 0 {
		t.Fatalf("offers = %+v, %v", offers, err)
	}
	for _, o := range offers {
		if o.ID == training.ID {
			t.Errorf("the panel lists the training trip %+v", o)
		}
	}
	if err := w.remove(training.ID); !errors.Is(err, ErrFreightGone) {
		t.Errorf("removing it: %v", err)
	}
	w.wantTraining(company, true)
}

func (w *world) standsAt(id int64) string {
	w.t.Helper()
	k := w.vehicle(id)
	if k.PlaceID == nil {
		w.t.Fatalf("vehicle %d stands nowhere: %+v", id, k)
	}
	return *k.PlaceID
}
