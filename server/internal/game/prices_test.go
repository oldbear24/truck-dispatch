package game

import (
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type changes = map[string]*int64

func (w *world) change(c changes) {
	w.t.Helper()
	if err := w.ChangePrices(w.t.Context(), c, func(pgx.Tx, map[string]int64, map[string]int64) error { return nil }); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) price(name string) Price {
	w.t.Helper()
	for _, p := range w.Prices() {
		if p.Name == name {
			return p
		}
	}
	w.t.Fatalf("no price with the name %s", name)
	return Price{}
}

func TestPromisedCostsStay(t *testing.T) {
	w := newWorld(t)
	first := w.quote(Order{TruckID: 1, To: "hamburg"})
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	second := w.quote(next(id))
	w.book(id, keyB)

	w.change(changes{"fuelPerLitre": new(int64(300)), "tollPerKm": new(int64(40)), "wagePerHour": new(int64(2800)), "upkeepPerKm": new(int64(10))})
	offered := w.offer("hamburg", "berlin", 1_000*sim.Euro, 4*day, 9*day)
	check := func(when string) {
		t.Helper()
		if n := w.truck().Next; n == nil || n.Costs != second.Costs || n.Profit != second.Profit {
			t.Errorf("%s: next = %+v, want the costs that were promised: %+v", when, n, second.Costs)
		}
	}
	check("after the change")
	w.start(w.db)
	check("after a restart")

	w.arrive()
	if got, want := w.cash(), sim.StartCapital-first.Costs.Total(); got != want {
		t.Errorf("balance %d after the trip that had started, want %d", got, want)
	}
	w.change(changes{"fuelPerLitre": new(int64(75))})
	w.arrive()
	w.wantIn("kiel")
	if got, want := w.cash(), sim.StartCapital-first.Costs.Total()+second.Profit; got != want {
		t.Errorf("balance %d after the booked trip, want %d", got, want)
	}

	// Whatever is planned now has the new costs.
	w.change(changes{"fuelPerLitre": new(int64(300))})
	w.fillTanks(300)
	w.move("hamburg")
	w.clock.advance(day / 4) // rested, like before the first trip
	order := Order{TruckID: 1, FreightID: offered}
	if q, old := w.quote(order).Costs, second.Costs; q.Fuel != 2*old.Fuel || q.Tolls != 2*old.Tolls || q.Upkeep != 2*old.Upkeep || q.Wages <= old.Wages {
		t.Errorf("costs = %+v, want twice the old ones: %+v", q, old)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyC); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT fuel FROM trip WHERE state = 'active'`); n != 650*30/100*300 {
		t.Errorf("fuel for %d, want the new price", n)
	}
}

func TestChangePrices(t *testing.T) {
	w := newWorld(t)
	for _, p := range w.Prices() {
		if p.Value != p.Default || p.Value < p.Min || p.Value > p.Max || p.Unit == "" {
			t.Errorf("price = %+v, want the value from the code", p)
		}
	}
	var log []string
	try := func(c changes, want string) {
		t.Helper()
		err := w.ChangePrices(t.Context(), c, func(_ pgx.Tx, before, after map[string]int64) error {
			log = append(log, fmt.Sprint(before, after))
			return nil
		})
		if want == "" && err != nil || want != "" && (!errors.As(err, new(Invalid)) || !strings.Contains(err.Error(), want)) {
			t.Errorf("%v: %v, want %q", c, err, want)
		}
	}
	try(changes{"fuelPerLitre": new(int64(200)), "tollPerKm": new(int64(20))}, "") // only one of them is new
	try(changes{"fuelPerLitre": new(int64(200))}, "")                              // nothing is
	try(changes{}, "")
	try(changes{"tollPerKm": new(int64(30)), "fuelPerLitre": new(int64(401))}, "fuelPerLitre must be from 75 to 400 cents per litre")
	try(changes{"tollPerKm": new(int64(-1))}, "must be from 0 to 80")
	try(changes{"freightPay": new(int64(49))}, "must be from 50 to 200 percent")
	try(changes{"litresPer100Km": new(int64(10))}, "no price with the name")
	if fuel, toll := w.price("fuelPerLitre"), w.price("tollPerKm"); fuel.Value != 200 || fuel.Default != 150 || toll.Value != 20 {
		t.Errorf("fuel = %+v, tolls = %+v", fuel, toll)
	}
	w.start(w.db)
	if fuel := w.price("fuelPerLitre"); fuel.Value != 200 {
		t.Errorf("fuel = %+v after a restart, want 200", fuel)
	}

	failure := errors.New("the log is full")
	if err := w.ChangePrices(t.Context(), changes{"fuelPerLitre": new(int64(210))}, func(pgx.Tx, map[string]int64, map[string]int64) error { return failure }); err != failure {
		t.Errorf("got %v, want the failure of the caller", err)
	}
	if fuel := w.price("fuelPerLitre"); fuel.Value != 200 {
		t.Errorf("fuel = %+v after a change that failed, want 200", fuel)
	}
	try(changes{"fuelPerLitre": nil, "tollPerKm": nil}, "")
	if want := []string{"map[fuelPerLitre:150] map[fuelPerLitre:200]", "map[fuelPerLitre:200] map[fuelPerLitre:150]"}; !reflect.DeepEqual(log, want) {
		t.Errorf("log = %q, want %q", log, want)
	}
	// Without a row, a later version can bring another value.
	if n := w.count(`SELECT count(*) FROM price`); n != 0 || w.price("fuelPerLitre").Value != 150 {
		t.Errorf("%d rows, want the code to decide again", n)
	}
	w.exec(`INSERT INTO price VALUES ('snowTyres', 5)`) // from another version
	w.start(w.db)
}

func TestFreightPay(t *testing.T) {
	w := newWholeWorld(t)
	const mainland = ` AND from_city NOT IN (SELECT id FROM city WHERE country = 'FI')` // without tolls, see TestNoTollsInFinland
	w.exec(`UPDATE city_character SET sends = '{pallets}', needs = '{}', loads = 5, pay = 1`)
	const usual = 650*160 + 6_000
	old := w.offer("prague", "kiel", usual, 3*day, 9*day)
	for _, tc := range []struct{ percent, least, most int64 }{
		{200, usual * 168 / 100, usual * 252 / 100},
		{50, usual * 42 / 100, usual * 63 / 100},
	} {
		w.change(changes{"freightPay": &tc.percent})
		w.exec(`DELETE FROM freight WHERE company_id IS NULL AND id <> $1`, old)
		w.clock.advance(marketInterval / 4)
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		if n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE company_id IS NULL AND id <> %d`, old)); n < len(StartCities) {
			t.Fatalf("%d offers", n)
		}
		// Seasonal cargo pays a bit more or less.
		if n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE company_id IS NULL AND cargo = 'pallets' AND id <> %d AND reward NOT BETWEEN %d AND %d`, old, tc.least, tc.most) + mainland); n != 0 {
			t.Errorf("%d offers do not pay %d%%", n, tc.percent)
		}
	}
	if q := w.quote(Order{TruckID: 1, FreightID: old}); q.Income != usual {
		t.Errorf("income = %d, want an open offer to keep its pay", q.Income)
	}
}

func TestFirstLoadPaysAtAnyPrice(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE city_character SET pay = 0.3`)
	w.change(changes{"fuelPerLitre": new(int64(400)), "tollPerKm": new(int64(80)), "wagePerHour": new(int64(4000)), "upkeepPerKm": new(int64(30)), "freightPay": new(int64(50))})
	company := w.found("Newcomer", "prague")
	offers, err := w.Market(t.Context(), company)
	if err != nil {
		t.Fatal(err)
	}
	truck := int64(w.count(fmt.Sprint(`SELECT id FROM truck WHERE type = 'truck' AND company_id = `, company)))
	best := sim.Money(-1 << 40)
	for _, f := range offersFor(sim.Truck, offers) {
		q, err := w.Quote(t.Context(), company, Order{TruckID: truck, FreightID: f.ID})
		if err != nil {
			t.Fatal(err)
		}
		best = max(best, q.Profit)
	}
	if best < 100*sim.Euro {
		t.Errorf("the best of %d loads earns %d, want a profit", len(offers), best)
	}
}
