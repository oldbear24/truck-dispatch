package game

import (
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestServiceInTheWorkshop(t *testing.T) {
	w := newWorld(t)
	if k := w.truck(); k.Service != nil {
		t.Errorf("service = %+v without a workshop", k.Service)
	}
	if q := w.quote(Order{TruckID: 1, To: "hamburg"}); q.Service != nil {
		t.Errorf("quote = %+v without a workshop", q.Service)
	}
	w.stands(1, sim.Workshop, 1)
	if k := w.truck(); *k.Service != (ServiceView{true, 0}) {
		t.Errorf("service = %+v, want one now", k.Service)
	}
	usual := w.quote(Order{TruckID: 1, To: "hamburg", Service: new(false)})
	q := w.quote(Order{TruckID: 1, To: "hamburg"})
	if q.Segments[0].Kind != "service" || q.Segments[0].EndsAt-q.Segments[0].StartsAt != (15*time.Minute).Milliseconds() || *q.Service != (ServiceQuote{60, true}) || q.ArrivesAt != usual.ArrivesAt+(15*time.Minute).Milliseconds() {
		t.Errorf("quote = %+v, %+v", q.Segments, q.Service)
	}
	if usual.Segments[0].Kind != "drive" || *usual.Service != (ServiceQuote{60, false}) {
		t.Errorf("without it: %+v, %+v", usual.Segments, usual.Service)
	}
	w.dispatch(keyA)
	if k := w.truck(); k.Trip.Segments[0].Kind != "service" || k.Service.KmLeft != sim.ServiceEvery/1000 {
		t.Errorf("trip = %+v, %+v", k.Trip.Segments, k.Service)
	}
	if list, err := w.Trucks(t.Context(), w.rival, 1); err != nil || list[0].Service != nil || list[0].Trip.Segments[0].Kind != "service" {
		t.Errorf("a rival sees %+v, %v", list, err)
	}
	next := w.offer("hamburg", "prague", 1_500*sim.Euro, 5*day, 9*day)
	w.book(next, keyB)
	then := w.offer("prague", "kiel", 1_500*sim.Euro, 9*day, 19*day)
	w.book(then, keyC)
	if k := w.truck(); k.Next.Segments[0].Kind == "service" || k.AfterNext.Segments[0].Kind == "service" {
		t.Error("it needs no other service so soon")
	}
	w.exec(`UPDATE truck SET serviced_meters = $1 WHERE id = 1`, 2*650_000-sim.ServiceEvery) // it is due after two trips more
	if k := w.truck(); k.Next.Segments[0].Kind == "service" || k.AfterNext.Segments[0].Kind != "service" || k.AfterNext.DepartsAt != k.Next.ArrivesAt {
		t.Errorf("next loads = %+v, %+v; want a service before the second one", k.Next.Segments, k.AfterNext.Segments)
	}
	planned := w.truck().AfterNext.ArrivesAt
	w.arrive()
	w.arrive()
	if k := w.truck(); k.Trip.Segments[0].Kind != "service" || k.Trip.ArrivesAt != planned || k.Service.KmLeft != sim.ServiceEvery/1000 {
		t.Errorf("trip = %+v, want it with a service as planned", k.Trip.Segments)
	}
	if at := w.count(`SELECT serviced_meters FROM truck WHERE id = 1`); at != 1_300_000 {
		t.Errorf("the last service was at %d m", at)
	}

	// The player can switch it off for a truck.
	must(t, w.SetService(t.Context(), w.ours, 1, false))
	if err := w.SetService(t.Context(), w.rival, 1, true); !errors.Is(err, ErrNotFound) {
		t.Errorf("the truck of somebody else: %v", err)
	}
	w.arrive()
	w.park(1, "prague")
	w.exec(`UPDATE truck SET serviced_meters = NULL, service_level = NULL WHERE id = 1`)
	if q := w.quote(Order{TruckID: 1, To: "hamburg"}); q.Segments[0].Kind == "service" || q.Service.IsIn || w.truck().Service.IsOn {
		t.Errorf("quote = %+v although it is switched off", q.Segments)
	}
	if q := w.quote(Order{TruckID: 1, To: "hamburg", Service: new(true)}); q.Segments[0].Kind != "service" {
		t.Errorf("quote = %+v, want a service for this trip", q.Segments)
	}
	w.park(1, "kiel")
	if q := w.quote(Order{TruckID: 1, To: "hamburg", Service: new(true)}); q.Segments[0].Kind == "service" || q.Service != nil {
		t.Errorf("quote = %+v, want no service where there is no workshop", q.Segments)
	}
}

// A load that is late with a service gets its truck without one, also if it is late anyway.
func TestServiceMakesNoLoadLate(t *testing.T) {
	w := newWorld(t)
	w.stands(1, sim.Workshop, 2)
	slow, quick := w.offer("prague", "hamburg", 1_500*sim.Euro, 9*day, 9*day), int64(0)
	q := w.quote(Order{TruckID: 1, FreightID: slow})
	if q.Segments[0].Kind != "service" || q.Service.Minutes != 45 {
		t.Fatalf("quote = %+v, %+v", q.Segments, q.Service)
	}
	usual := w.quote(Order{TruckID: 1, FreightID: slow, Service: new(false)})
	due := time.UnixMilli(usual.ArrivesAt).Add(time.Minute).Sub(w.clock.now()) * 4
	quick = w.offer("prague", "hamburg", 1_500*sim.Euro, 9*day, due)
	if q := w.quote(Order{TruckID: 1, FreightID: quick}); q.Segments[0].Kind == "service" || q.Penalty != 0 || *q.Service != (ServiceQuote{45, false}) {
		t.Errorf("quote = %+v, %+v; want it in time", q.Segments, q.Service)
	}
	if q := w.quote(Order{TruckID: 1, FreightID: quick, Service: new(true)}); q.Segments[0].Kind != "service" || q.Penalty == 0 {
		t.Errorf("quote = %+v, want the service that the player wants", q)
	}
	late := w.offer("prague", "hamburg", 1_500*sim.Euro, 9*day, due-2*time.Hour)
	if q := w.quote(Order{TruckID: 1, FreightID: late}); q.Segments[0].Kind == "service" || q.Penalty == 0 || *q.Service != (ServiceQuote{45, false}) {
		t.Errorf("quote = %+v, %+v; it is late anyway, and should not get any later", q.Segments, q.Service)
	}
	if q := w.quote(Order{TruckID: 1, FreightID: late, Service: new(true)}); q.Segments[0].Kind != "service" {
		t.Errorf("quote = %+v, want the service that the player wants", q)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: quick}, keyA))
	if k := w.truck(); k.Trip.Segments[0].Kind == "service" || k.Service.KmLeft != 0 {
		t.Errorf("trip = %+v, %+v; want the service another time", k.Trip.Segments, k.Service)
	}
}

// With the same luck, a service only takes breakdowns away and never adds or moves one. Its
// own chance comes from another source, so nobody else in the world has other luck.
func TestServiceAvoidsBreakdowns(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.chances = true
	w.own = rand.New(rand.NewPCG(3, 3))
	planned := func(level int) map[string]bool {
		w.exec(`DELETE FROM game_event WHERE kind = 'break_down'`)
		w.rng = rand.New(rand.NewPCG(5, 5))
		all := map[string]bool{}
		must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
			var trip int64
			must(t, tx.QueryRow(t.Context(), `SELECT id FROM trip WHERE truck_id = 1`).Scan(&trip))
			r, err := w.lockTrip(t.Context(), tx, trip)
			must(t, err)
			r.plan.protection = level
			for range 3_000 {
				must(t, w.setOut(t.Context(), tx, w.ours, 1, trip, r.plan))
			}
			rows, err := tx.Query(t.Context(), `SELECT payload::text FROM game_event WHERE kind = 'break_down'`)
			must(t, err)
			list, err := pgx.CollectRows(rows, pgx.RowTo[string])
			for _, x := range list {
				all[x] = true
			}
			return err
		}))
		return all
	}
	usual := planned(0)
	if n := len(usual); n < 280 || n > 460 { // 9 of 85 hours
		t.Fatalf("%d of 3000 trips break down", n)
	}
	for level, l := range sim.Workshop.Levels() {
		some := planned(level + 1)
		for x := range some {
			if !usual[x] {
				t.Fatalf("with a service, there is another breakdown: %s", x)
			}
		}
		if part := 1 - float64(len(some))/float64(len(usual)); math.Abs(part-float64(l.FewerBreakdowns)/100) > 0.1 {
			t.Errorf("level %d avoids %.0f%%, want %d%%", level+1, 100*part, l.FewerBreakdowns)
		}
	}
}

func (w *world) order(litres int64, k int) error {
	w.t.Helper()
	y := w.home()
	return w.OrderFuel(w.t.Context(), w.ours, y.ID, litres, y.Fuel.Offer.Price, key(k))
}

func TestOrderFuelForTheYard(t *testing.T) {
	w := newWorld(t)
	y := w.home().ID
	if err := w.OrderFuel(t.Context(), w.ours, y, 1_000, 140, key(1)); !errors.Is(err, ErrNoStation) {
		t.Errorf("without a station: %v", err)
	}
	w.stands(1, sim.FuelStation, 1)
	cash, city := w.cash(), w.FuelToday().Cities["prague"].Price
	f := w.home().Fuel
	if f == nil || f.Litres != 0 || f.Tank != 5_000 || f.Ordered != nil || f.Offer.Price != (city*96+50)/100 || f.Offer.Until != w.FuelToday().Until {
		t.Fatalf("fuel = %+v, and it costs %d in the city", f, city)
	}
	perLitre := f.Offer.Price
	for name, tc := range map[string]struct {
		litres int64
		price  sim.Money
		want   string
	}{
		"too much":       {5_001, perLitre, "room for 5000 litres"},
		"hardly any":     {99, perLitre, "100 litres or more"},
		"less than none": {-5, perLitre, "100 litres or more"},
		"another price":  {500, perLitre - 1, "another price"},
	} {
		if err := w.OrderFuel(t.Context(), w.ours, y, tc.litres, tc.price, key(2)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	for range 2 {
		must(t, w.order(3_000, 3))
	}
	if err := w.order(500, 4); !errors.Is(err, ErrFuelComes) {
		t.Errorf("a second order: %v", err)
	}
	if o := w.home().Fuel.Ordered; o == nil || *o != (FuelOrder{3_000, perLitre, w.clock.now().Add(time.Hour).UnixMilli()}) {
		t.Errorf("order = %+v", o)
	}
	w.passGame(4 * time.Hour)
	if f := w.home().Fuel; f.Litres != 3_000 || f.Price != perLitre || f.Ordered != nil || w.cash() != cash {
		t.Errorf("fuel = %+v, and %d EUR less", f, (cash-w.cash())/sim.Euro)
	}
	if err := w.order(2_001, 5); err == nil || !strings.Contains(err.Error(), "room for 2000 litres") {
		t.Errorf("more than there is room for: %v", err)
	}
	// Whoever tears the station down loses the fuel, also what is on its way, and has not
	// paid for it.
	must(t, w.order(2_000, 6))
	back, err := w.TearDown(t.Context(), w.ours, y, 1, key(7))
	if err != nil || w.home().Fuel != nil || w.cash() != cash+back || back != price(sim.FuelStation, 1)*40/100 {
		t.Errorf("tearing it down brings %d, %v", back, err)
	}
	w.passGame(day)
	w.stands(1, sim.FuelStation, 1)
	if f := w.home().Fuel; f.Litres != 0 || f.Ordered != nil || f.Price != 0 {
		t.Errorf("fuel = %+v in a new station", f)
	}
}

// Every litre and every cent goes from the station into the truck and from there into the
// costs of a trip.
func TestFillUpAtHome(t *testing.T) {
	w, _ := newPumps(t, 25*time.Minute)
	w.exec(`UPDATE world SET fuel_secret = '00000000-0000-4000-8000-000000000001'`) // or a station at the road could be the better one
	w.start(w.db)
	w.stands(1, sim.FuelStation, 1)
	w.exec(`UPDATE yard SET tank_ml = 1000000, tank_value = 130033 WHERE id = 1`) // 1.30033 EUR for a litre
	w.tank(100)
	q := w.quote(Order{TruckID: 1, To: "hamburg"})
	yard, city := q.Fuel.option(inTheYard), q.Fuel.option(inTheCity)
	if q.Fuel.Stop == nil || q.Fuel.Stop.At != inTheYard || q.Fuel.Stop.City == nil || *q.Fuel.Stop.City != "prague" || q.Fuel.Stop.Litres != 500 || q.Fuel.Stop.Price != 130 || city == nil || yard.Full.Litres != 500 || yard.Needed.Litres != 155 {
		t.Fatalf("fuel = %+v, %+v", q.Fuel, yard)
	}
	w.dispatch(keyA)
	if k := w.truck(); k.Trip.Fuel.Stop.At != inTheYard || k.Trip.Segments[0].Kind != "refuel" {
		t.Errorf("trip = %+v", k.Trip.Fuel)
	}
	if list, err := w.Trucks(t.Context(), w.rival, 1); err != nil || list[0].Trip.Fuel != nil || list[0].Trip.Segments[0].Stop != nil {
		t.Errorf("a rival sees %+v, %v", list, err)
	}
	var ml, value int64
	w.scan(&ml, `SELECT tank_ml FROM yard WHERE id = 1`)
	w.scan(&value, `SELECT tank_value FROM yard WHERE id = 1`)
	if ml != 500_000 || value != 65_016 { // half of it, rounded
		t.Errorf("%d ml for %d cents are left", ml, value)
	}
	w.arrive()
	costs := w.count(`SELECT fuel FROM trip WHERE truck_id = 1`)
	if in := w.count(`SELECT tank_value FROM truck WHERE id = 1`); in+costs != 130_033-65_016+100*150 {
		t.Errorf("%d cents are in the tank and %d were paid", in, costs)
	}
	adds(t, w.report(int64(w.count(`SELECT max(id) FROM trip WHERE truck_id = 1`))).Fuel)

	// Only what is there.
	w.park(1, "prague")
	w.tank(200)
	w.exec(`UPDATE yard SET tank_ml = 50999, tank_value = 7000 WHERE id = 1`)
	if q := w.quote(Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{inTheYard, fillUp}}); q.Fuel.Stop.Litres != 51 || q.Fuel.option(inTheYard).Full.Litres != 51 {
		t.Errorf("fuel = %+v", q.Fuel)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{inTheYard, fillUp}}, keyB))
	if n := w.count(`SELECT tank_ml + tank_value FROM yard WHERE id = 1`); n != 0 {
		t.Errorf("%d are left in an empty tank", n)
	}
	w.arrive()
	w.park(1, "prague")
	if q := w.quote(Order{TruckID: 1, To: "hamburg"}); q.Fuel.option(inTheYard) != nil {
		t.Errorf("an empty station is on the list: %+v", q.Fuel.Options)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{inTheYard, fillUp}}, keyC); !errors.Is(err, ErrNewPlan) {
		t.Errorf("filling up at an empty station: %v", err)
	}
	w.wantBooksInOrder()
}

// The station is gone, or empty, when a next load wants to fill up there. The truck finds
// another place, and nobody stands still.
func TestStationIsGoneWhenTheTruckComes(t *testing.T) {
	for name, gone := range map[string]func(w *world){
		"torn down": func(w *world) { _, err := w.TearDown(w.t.Context(), w.ours, 1, 1, key(5)); must(w.t, err) },
		"empty":     func(w *world) { w.exec(`UPDATE yard SET tank_ml = 0, tank_value = 0`) },
		"asleep":    func(w *world) { w.exec(`UPDATE yard_books SET is_asleep = true`) },
	} {
		t.Run(name, func(t *testing.T) {
			w, _ := newPumps(t, 25*time.Minute)
			w.stands(1, sim.FuelStation, 1)
			w.stands(2, sim.Workshop, 1)
			w.exec(`UPDATE yard SET tank_ml = 2000000, tank_value = 200000 WHERE id = 1`)
			w.park(1, "hamburg")
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "prague"}, keyA))
			load := w.need(sim.Curtain, "prague", "hamburg", 20)
			must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: load, Fuel: &FuelChoice{inTheYard, fillUp}}, keyB))
			if n := w.truck().Next; n.Fuel.Stop == nil || n.Fuel.Stop.At != inTheYard || n.Segments[0].Kind != "service" {
				t.Fatalf("next = %+v, %+v", n.Fuel, n.Segments)
			}
			w.tank(100)
			gone(w)
			if n := w.truck().Next; n.Fuel.Stop != nil && n.Fuel.Stop.At == inTheYard || (n.Segments[0].Kind == "service") != (name != "asleep") {
				t.Errorf("next = %+v, %+v although it is gone", n.Fuel, n.Segments)
			}
			w.arrive()
			w.events()
			k := w.truck()
			if k.Trip == nil || k.Trip.To != "hamburg" || k.Trip.Fuel.Stop != nil && k.Trip.Fuel.Stop.At == inTheYard {
				t.Fatalf("truck = %+v, want it on its way", k)
			}
			w.arrive()
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

// Many trucks leave at the same moment, and there is not enough for all.
func TestTrucksShareTheStation(t *testing.T) {
	w := newWorld(t)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	w.stands(1, sim.FuelStation, 1)
	w.exec(`UPDATE yard SET tank_ml = 1234567, tank_value = 171717 WHERE id = 1`)
	trucks := []int64{1}
	for range 5 {
		trucks = append(trucks, w.has(w.ours, "bozena", "prague"))
	}
	w.exec(`UPDATE truck SET tank_ml = 100000, tank_value = 15000 WHERE company_id = $1`, w.ours)
	var wg sync.WaitGroup
	for i, id := range trucks {
		wg.Go(func() {
			g := []*Game{w.Game, other}[i%2]
			err := g.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "hamburg", Fuel: &FuelChoice{inTheYard, fillUp}}, key(20+i))
			if err != nil && !errors.Is(err, ErrNewPlan) {
				t.Errorf("truck %d: %v", id, err)
			}
		})
	}
	wg.Wait()
	const taken = `SELECT coalesce(sum((tank->'stop'->>%s)::bigint), 0) FROM trip`
	ml, value := w.count(fmt.Sprintf(taken, `'ml'`)), w.count(fmt.Sprintf(taken, `'value'`))
	if left := w.count(`SELECT tank_ml FROM yard WHERE id = 1`); left+ml != 1_234_567 || left > 1_000 {
		t.Errorf("%d ml are left, and %d were taken", left, ml)
	}
	if left := w.count(`SELECT tank_value FROM yard WHERE id = 1`); left+value != 171_717 {
		t.Errorf("%d cents are left, and %d were taken", left, value)
	}
	if n := w.count(`SELECT count(*) FROM trip`); n != 3 {
		t.Errorf("%d trucks have left, want 3", n)
	}
	w.clock.advance(2 * day)
	w.events()
	w.wantBooksInOrder()
}

func (w *world) ownLoadsOf(company int64) (list []Freight) {
	w.t.Helper()
	all, err := w.Market(w.t.Context(), company)
	must(w.t, err)
	return slices.DeleteFunc(all, func(f Freight) bool { return !f.IsOwn })
}

func TestOwnLoads(t *testing.T) {
	w := newWorld(t)
	w.park(1, "kiel") // it does not have to be there
	w.park(2, "prague")
	w.stands(1, sim.Depot, 2)
	list := w.ownLoadsOf(w.ours)
	if len(list) != 2 {
		t.Fatalf("own loads = %+v, want 2", list)
	}
	for _, f := range list {
		if f.From != "prague" || f.Vehicle != "truck" || *f.Trailer != sim.Curtain || f.TooHeavy != 0 || f.Training || f.Event != nil {
			t.Errorf("own load = %+v", f)
		}
	}
	if all, err := w.Market(t.Context(), w.rival); err != nil || slices.ContainsFunc(all, func(f Freight) bool { return f.IsOwn || f.ID == list[0].ID || f.ID == list[1].ID }) {
		t.Errorf("a rival in the city sees %+v, %v", all, err)
	}
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: list[0].ID}, keyA); !errors.Is(err, ErrFreightGone) {
		t.Errorf("a rival takes an own load: %v", err)
	}
	if offers, err := w.MarketOf(t.Context(), "prague"); err != nil || slices.ContainsFunc(offers, func(o MarketOffer) bool { return o.ID == list[0].ID }) {
		t.Errorf("an admin sees %+v, %v", offers, err)
	}
	if err := w.RemoveOffer(t.Context(), list[0].ID, func(pgx.Tx, MarketOffer) error { return nil }); !errors.Is(err, ErrFreightGone) {
		t.Errorf("an admin removes an own load: %v", err)
	}
	// They count nowhere in the city.
	w.exec(`DELETE FROM freight WHERE own_for IS NULL`)
	w.exec(`DELETE FROM city_visit`)
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		n, err := openOffers(t.Context(), tx, "prague", w.clock.now())
		if n != 0 {
			t.Errorf("%d usual offers are open", n)
		}
		must(t, w.recordVisit(t.Context(), tx, w.ours, "prague", nil, w.clock.now()))
		return err
	}))
	if n := w.count(`SELECT coalesce(max(cardinality(cargo)), 0) FROM city_visit WHERE id = (SELECT max(id) FROM city_visit)`); n != 0 {
		t.Errorf("the notebook has %d of them", n)
	}

	// One is taken, and stays when the warehouse is torn down. The other one goes.
	w.park(1, "prague")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: list[0].ID}, keyB))
	w.passGame(12*time.Hour - time.Minute)
	if n := len(w.ownLoadsOf(w.ours)); n != 1 {
		t.Errorf("%d are open, want no new one yet", n)
	}
	w.passGame(time.Minute)
	if n := len(w.ownLoadsOf(w.ours)); n != 2 {
		t.Errorf("%d are open, want a new one", n)
	}
	_, err := w.TearDown(t.Context(), w.ours, w.home().ID, 1, key(3))
	must(t, err)
	if n := len(w.ownLoadsOf(w.ours)); n != 0 || w.truck().Trip == nil {
		t.Errorf("%d are open without a warehouse", n)
	}
	w.passGame(3 * day)
	if n := len(w.ownLoadsOf(w.ours)); n != 0 || w.count(`SELECT count(*) FROM freight WHERE own_for IS NOT NULL AND company_id IS NULL`) != 0 {
		t.Errorf("%d are open", n)
	}
	if k := w.truck(); k.Trip != nil {
		t.Errorf("truck = %+v, want it there", k)
	}
	w.wantBooksInOrder()
}

// A next load from the own warehouse stays when the warehouse goes. If nobody wants it any
// more then, it is gone, because nobody has it.
func TestOwnLoadWithoutAWarehouse(t *testing.T) {
	for name, tearsDown := range map[string]bool{"the warehouse is there": false, "the warehouse has gone": true} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t)
			w.stands(1, sim.Depot, 2)
			list := w.ownLoadsOf(w.ours)
			w.park(1, "berlin")
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "prague"}, keyA))
			must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: list[0].ID}, keyB))
			want := 2
			if tearsDown {
				_, err := w.TearDown(t.Context(), w.ours, w.home().ID, 1, key(3))
				must(t, err)
				want = 0
			}
			k := w.truck()
			if k.Next == nil || k.Next.FreightID != list[0].ID {
				t.Fatalf("next = %+v, want the own load", k.Next)
			}
			must(t, w.Cancel(t.Context(), w.ours, 1, list[0].ID, k.Next.CancelFee))
			if n := w.count(`SELECT count(*) FROM freight WHERE own_for IS NOT NULL AND company_id IS NULL`); n != want || len(w.ownLoadsOf(w.ours)) != want {
				t.Errorf("%d own loads are open, want %d", n, want)
			}
			w.wantBooksInOrder()
		})
	}
}

// Two warehouses have room for more, and nobody gets more than there is room for.
func TestOwnLoadsOfManyWarehouses(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE yard SET size = 'large' WHERE id = 1`)
	w.stands(1, sim.Depot, 3)
	w.stands(2, sim.Depot, 1)
	for range 5 {
		if n := len(w.ownLoadsOf(w.ours)); n != 4 {
			t.Fatalf("%d own loads, want 4", n)
		}
		w.passGame(12 * time.Hour)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'own_loads' AND done_at IS NULL`); n != 1 {
		t.Errorf("%d events wait", n)
	}
	// Asleep, or without a player, nobody brings any.
	w.exec(`UPDATE yard_books SET is_asleep = true, next_at = next_at + interval '100 days'`) // no bill wakes them
	w.passGame(5 * day)
	if n := len(w.ownLoadsOf(w.ours)); n != 0 {
		t.Errorf("%d own loads while the buildings sleep", n)
	}
	w.exec(`UPDATE yard_books SET is_asleep = false, active_at = $1`, w.clock.now())
	w.passGame(day)
	if n := len(w.ownLoadsOf(w.ours)); n != 4 {
		t.Errorf("%d own loads after that", n)
	}
	w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now().Add(-sim.DispatcherWaits-time.Hour))
	w.passGame(5 * day)
	if n := len(w.ownLoadsOf(w.ours)); n != 0 {
		t.Errorf("%d own loads without a player", n)
	}
}

// The same luck brings the same loads, however the characters of the cities are. So nobody
// finds out anything from them.
func TestOwnLoadsTellNothing(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE yard SET size = 'large' WHERE id = 1`)
	loads := func(sends, needs []string, count int, pay float64) string {
		w.exec(`DELETE FROM building`)
		w.exec(`DELETE FROM yard_books`)
		w.exec(`DELETE FROM freight WHERE own_for IS NOT NULL`)
		w.exec(`UPDATE city_character SET sends = $1, needs = $2, loads = $3, pay = $4`, sends, needs, count, pay)
		w.own = rand.New(rand.NewPCG(8, 8))
		w.stands(1, sim.Depot, 3)
		var text string
		w.scan(&text, `SELECT string_agg(concat_ws(' ', to_place, cargo, tonnes, reward, meters, extract(epoch FROM due_at - $1), extract(epoch FROM expires_at - $1)), ', ' ORDER BY id) FROM freight WHERE own_for IS NOT NULL`, w.clock.now())
		return text
	}
	poor, rich := loads([]string{"steel", "paper"}, []string{"timber"}, 2, 0.8), loads([]string{"machinery", "food"}, []string{"parcels"}, 9, 1.3)
	if poor != rich || strings.Count(poor, ",") != 2 {
		t.Errorf("own loads of a poor city: %s\nand of a rich one: %s", poor, rich)
	}
}

func TestOfficeSeesLoads(t *testing.T) {
	w := newWorld(t)
	for _, c := range []string{"prague", "berlin", "kiel"} {
		w.offer(c, "hamburg", 1_000*sim.Euro, 9*day, 19*day)
	}
	w.park(1, "hamburg")
	sees := func() (cities []string) {
		list, err := w.Market(t.Context(), w.ours)
		must(t, err)
		for _, f := range list {
			cities = append(cities, f.From)
		}
		slices.Sort(cities)
		return slices.Compact(cities)
	}
	if got := sees(); slices.Contains(got, "prague") {
		t.Errorf("sees %v without an office", got)
	}
	w.stands(1, sim.Office, 1)
	if got := sees(); !slices.Contains(got, "prague") || slices.Contains(got, "kiel") || slices.Contains(got, "berlin") {
		t.Errorf("sees %v with an office in Prague", got)
	}
	load := w.offer("prague", "hamburg", 3_000*sim.Euro, 9*day, 19*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA)) // from Hamburg
	w.exec(`UPDATE yard SET size = 'medium' WHERE id = 1`)
	w.stands(1, sim.Office, 3)
	var near []string
	w.scan(&near, `SELECT array_agg(id) FROM (SELECT o.id FROM city o, city h WHERE h.id = 'prague' AND o.id <> h.id
		ORDER BY power((o.lon - h.lon) * cos(radians(h.lat)), 2) + power(o.lat - h.lat, 2) LIMIT 3)`)
	for _, c := range near {
		w.offer(c, "hamburg", 1_000*sim.Euro, 9*day, 19*day)
	}
	got := sees()
	for _, c := range near {
		if !slices.Contains(got, c) {
			t.Errorf("sees %v, want also %s", got, c)
		}
	}
	if slices.Contains(got, "kiel") {
		t.Errorf("sees %v, but Kiel is far away", got)
	}
	w.exec(`UPDATE yard_books SET is_asleep = true`)
	if got := sees(); slices.Contains(got, near[0]) {
		t.Errorf("sees %v while the office sleeps", got)
	}
}

func TestSecondDispatcher(t *testing.T) {
	w := newWorld(t)
	w.earn(5_000 * sim.Euro)
	second := w.has(w.ours, "bozena", "prague")
	must(t, w.HireDispatcher(t.Context(), w.ours, 1, key(1)))
	if v, err := w.Dispatcher(t.Context(), w.ours, 2); err != nil || v.Desks != 1 || v.CanHire || *v.Why != ErrNoDesk.Error() {
		t.Errorf("without an office: %+v, %v", v, err)
	}
	if err := w.HireDispatcher(t.Context(), w.ours, 2, key(2)); !errors.Is(err, ErrNoDesk) {
		t.Errorf("without an office: %v", err)
	}
	if _, err := w.Dispatcher(t.Context(), w.ours, 3); !errors.As(err, new(Invalid)) {
		t.Errorf("a third desk: %v", err)
	}
	w.stands(1, sim.Office, 2)
	for range 2 {
		must(t, w.HireDispatcher(t.Context(), w.ours, 2, key(3)))
	}
	must(t, w.SetDispatchRules(t.Context(), w.ours, 1, sim.DispatchRules{MinPerKm: 300, MaxEmptyKm: 0}))
	must(t, w.SetDispatchRules(t.Context(), w.ours, 2, sim.DispatchRules{MinPerKm: 0, MaxEmptyKm: 0}))
	one, err := w.Dispatcher(t.Context(), w.ours, 1)
	must(t, err)
	two, err := w.Dispatcher(t.Context(), w.ours, 2)
	must(t, err)
	if one.Person.Name == two.Person.Name || one.Rules == two.Rules || one.Desks != 2 || two.Person.State != "works" || two.Terms.PerLoad != sim.Office.Level(2).PerLoad {
		t.Errorf("dispatchers = %+v and %+v", one, two)
	}
	w.offer("prague", "hamburg", 1_500*sim.Euro, 9*day, 19*day) // 2.30 EUR for a km
	must(t, w.SetPlanned(t.Context(), w.ours, 1, true, 1))
	must(t, w.SetPlanned(t.Context(), w.ours, second, true, 2))
	w.events()
	if k := w.truck(); k.Trip != nil || k.Own.Desk != 1 || k.Own.PlanNote == nil {
		t.Errorf("truck of the first one = %+v, %+v", k.Trip, k.Own)
	}
	if k := w.as(w.ours, second); k.Trip == nil || !k.Trip.ByDispatcher || k.Own.Desk != 2 {
		t.Errorf("truck of the second one = %+v, %+v", k.Trip, k.Own)
	}
	// Without the office, he waits, and when it is gone, he goes.
	w.exec(`UPDATE yard_books SET is_asleep = true`)
	if v, err := w.Dispatcher(t.Context(), w.ours, 2); err != nil || v.Person.State != "waits" {
		t.Errorf("while the office sleeps: %+v, %v", v.Person, err)
	}
	w.exec(`UPDATE yard_books SET is_asleep = false`)
	_, err = w.TearDown(t.Context(), w.ours, w.home().ID, 1, key(4))
	must(t, err)
	if v, err := w.Dispatcher(t.Context(), w.ours, 2); err != nil || v.Person != nil {
		t.Errorf("without the office: %+v, %v", v.Person, err)
	}
	if v, err := w.Dispatcher(t.Context(), w.ours, 1); err != nil || v.Person == nil {
		t.Errorf("the first one: %+v, %v", v.Person, err)
	}
	if k := w.as(w.ours, second); k.Own.IsPlanned || k.Own.Desk != 1 {
		t.Errorf("truck = %+v", k.Own)
	}
	w.passGame(15 * day) // the wages of the second one end, too
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind IN ('dispatcher_looks', 'dispatcher_wage') AND done_at IS NULL`); n != 2 {
		t.Errorf("%d events wait, want those of the first one", n)
	}
	w.wantBooksInOrder()
}

// In a large office, a load costs less. What was booked before stays as it was.
func TestLargeOfficeSavesMoney(t *testing.T) {
	w := newWorld(t)
	w.quiet() // or the dispatcher may choose another load, and the truck never comes back to Prague
	w.hire(1)
	w.rules(0, 0)
	w.offer("prague", "hamburg", 1_500*sim.Euro, 9*day, 19*day)
	w.plans(1, true)
	if c := w.truck().Trip; c == nil || !c.ByDispatcher {
		t.Fatalf("trip = %+v", c)
	}
	w.offer("hamburg", "prague", 1_500*sim.Euro, 9*day, 19*day)
	w.passGame(time.Hour)
	if n := w.truck().Next; n == nil || n.Costs.Dispatcher != 50*sim.Euro {
		t.Fatalf("next = %+v", n)
	}
	w.exec(`UPDATE yard SET size = 'medium' WHERE id = 1`)
	w.stands(1, sim.Office, 3)
	if n := w.truck().Next; n.Costs.Dispatcher != 50*sim.Euro {
		t.Errorf("what is booked costs %d now", n.Costs.Dispatcher)
	}
	w.arrive()
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	w.offer("prague", "kiel", 1_500*sim.Euro, 9*day, 19*day)
	w.passGame(time.Hour)
	if n := w.truck().Next; n == nil || n.Costs.Dispatcher != sim.Office.Level(3).PerLoad {
		t.Fatalf("next = %+v, want less for the dispatcher", n)
	}
	w.arrive()
	w.arrive()
	if n := w.count(`SELECT count(*) FROM trip WHERE state = 'done' AND dispatcher < 5000 AND dispatcher > 0`); n != 1 {
		t.Errorf("%d trips paid less", n)
	}
	w.wantBooksInOrder()
}

func TestTrucksShine(t *testing.T) {
	w := newWorld(t)
	w.stands(1, sim.Wash, 1)
	if w.truck().ShinesUntil != nil {
		t.Error("it was not washed yet")
	}
	w.dispatch(keyA)
	until := w.clock.now().Add(5 * 6 * time.Hour).UnixMilli()
	for _, company := range []int64{w.ours, w.rival} { // everybody sees it
		if k := w.as(company, 1); k.ShinesUntil == nil || *k.ShinesUntil != until {
			t.Errorf("company %d sees %v", company, k.ShinesUntil)
		}
	}
	w.passGame(5 * day)
	if k := w.truck(); k.ShinesUntil != nil {
		t.Errorf("it shines until %d", *k.ShinesUntil)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "prague"}, keyB)) // from another city
	if k := w.truck(); k.ShinesUntil != nil {
		t.Error("nobody has washed it in Hamburg")
	}
}

// counting tells how often somebody asks for luck.
type counting struct {
	rand.Source
	n int
}

func (c *counting) Uint64() uint64 { c.n++; return c.Source.Uint64() }

// Nobody else in the world has other luck because somebody builds: whatever happens in
// yards never asks the common source of chance, and a trip from there asks as often as
// any other one.
func TestYardsLeaveTheLuckOfOthersAlone(t *testing.T) {
	w := newWorld(t)
	w.earn(900_000 * sim.Euro)
	second := w.has(w.ours, "bozena", "prague")
	w.exec(`DELETE FROM game_event WHERE done_at IS NULL`)
	w.exec(`UPDATE yard SET size = 'large' WHERE id = 1`)
	var luck *counting
	asks := func(what func()) int {
		luck = &counting{Source: rand.NewPCG(1, 1)}
		w.rng = rand.New(luck)
		what()
		return luck.n
	}
	w.chances = true
	without := asks(func() { w.dispatch(keyA) })
	w.exec(`DELETE FROM game_event WHERE done_at IS NULL`)
	if n := asks(func() {
		y := w.home().ID
		for i, kind := range sim.BuildingKinds {
			w.stands(i+1, kind, 3)
		}
		must(t, w.Build(t.Context(), w.ours, y, 7, sim.Depot, key(100)))
		must(t, w.order(20_000, 101))
		w.passGame(9 * day)
		_, err := w.TearDown(t.Context(), w.ours, y, 7, key(103))
		must(t, err)
	}); n != 0 || len(w.ownLoadsOf(w.ours)) < 3 || len(w.lines("yard")) != 1 {
		t.Errorf("the yards have asked %d times for luck", n)
	}
	w.exec(`UPDATE driver SET hours = '{"extensionsLeft": 2}'`)
	with := asks(func() { must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: second, To: "hamburg"}, keyB)) })
	if without != with || with == 0 || w.as(w.ours, second).Trip.Segments[0].Kind != "service" {
		t.Errorf("a trip asks %d times, and %d times when it begins in the workshop", without, with)
	}
}

// Whatever is left in the tank, an order for all the room that the page shows works, and one
// litre more does not.
func TestOrderAFullTank(t *testing.T) {
	w := newWorld(t)
	w.stands(1, sim.FuelStation, 1)
	n := 0
	for ml := int64(1_234_000); ml < 1_235_000; ml += 100 {
		w.exec(`UPDATE yard SET tank_ml = $1, tank_value = 170000, ordered_ml = NULL, ordered_value = NULL, fuel_comes_at = NULL WHERE id = 1`, ml)
		f := w.home().Fuel
		for _, more := range []int64{1, 0} {
			n++
			if err := w.OrderFuel(t.Context(), w.ours, 1, f.Room+more, f.Offer.Price, key(n)); (err == nil) != (more == 0) {
				t.Fatalf("%d ml in the tank, room for %d, %d ordered: %v", ml, f.Room, f.Room+more, err)
			}
		}
		if f := w.home().Fuel; f.Room != 0 {
			t.Fatalf("room for %d after an order for everything", f.Room)
		}
	}
}

// An order for the own station has another price at midnight, and whenever an admin says so.
// Whoever has a station hears of it, and nobody else.
func TestNewPriceOfTheStation(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE world SET fuel_secret = '00000000-0000-4000-8000-000000000001'`) // or it could cost the same on two days
	w.start(w.db)
	w.stands(1, sim.FuelStation, 1)
	told := map[int64]int{}
	w.OnNextChange = func(company, _ int64) { told[company]++ }
	old, level := w.home().Fuel.Offer, w.fuelLevel()
	next := func(when string, ours, rivals int) {
		t.Helper()
		clear(told)
		var err error
		if level, err = w.tellFuelPrices(t.Context(), level); err != nil || told[w.ours] != ours || told[w.rival] != rivals {
			t.Errorf("%s: %v, %v, want %d for us and %d for the rival", when, told, err, ours, rivals)
		}
	}
	next("nothing is new", 0, 0)
	w.clock.advance(time.UnixMilli(old.Until).Sub(w.clock.now()))
	next("at midnight", 1, 0)
	if now := w.home().Fuel.Offer; now.Price == old.Price || now.Until <= old.Until {
		t.Errorf("offer = %+v, and before %+v", now, old)
	}
	clear(told)
	if err := w.OrderFuel(t.Context(), w.ours, 1, 1000, old.Price, key(1)); !errors.Is(err, ErrOtherPrice) || told[w.ours] != 1 {
		t.Errorf("an order for the old price: %v, told %v", err, told)
	}
	w.change(changes{"fuelCzechia": new(int64(120))})
	next("an admin makes fuel dearer", 1, 0)
	w.change(changes{"yardCosts": new(int64(120))})
	next("an admin changes what yards cost", 1, 1)
}

// A truck takes the last fuel of the own station along, and the next load of another one has
// counted with it. Its page hears of that at once.
func TestTheLastOwnFuel(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(1, sim.FuelStation, 1)
	w.exec(`UPDATE yard SET tank_ml = 500000, tank_value = 40000 WHERE id = 1`) // cheap
	other := w.has(w.ours, "bozena", "hamburg")
	w.exec(`UPDATE truck SET tank_ml = 260000, tank_value = 39000 WHERE id = $1`, other)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: other, To: "prague", Fuel: &FuelChoice{At: nowhere}}, keyA))
	must(t, w.Book(t.Context(), w.ours, other, w.need(sim.Curtain, "prague", "hamburg", 20), keyB))
	before := w.as(w.ours, other).Next
	if before.Fuel.Stop == nil || before.Fuel.Stop.At != inTheYard {
		t.Fatalf("next load = %+v, want it to fill up at home", before.Fuel)
	}
	w.events()
	told := map[int64]int{}
	w.OnNextChange = func(_, truck int64) { told[truck]++ }
	w.exec(`UPDATE truck SET tank_ml = 100000, tank_value = 15000 WHERE id = 1`)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{At: inTheYard, Amount: fillUp}}, key(5)))
	w.events()
	after := w.as(w.ours, other).Next
	if told[other] != 1 || after.Fuel.Stop != nil && after.Fuel.Stop.At == inTheYard || after.Costs.Fuel == before.Costs.Fuel {
		t.Errorf("told %v, and the next load costs %d and then %d: %+v", told, before.Costs.Fuel, after.Costs.Fuel, after.Fuel.Stop)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'fuel_taken'`); n != 0 {
		t.Errorf("%d events stay for ever", n)
	}
}

// Nobody brings anything to a yard whose player is away for long. When he is back, or when
// buildings that slept have paid their bill, everything begins at once, and only once.
func TestAYardWakesUp(t *testing.T) {
	begin := func(t *testing.T) (*world, func(string, bool)) {
		w, _ := newWorkshop(t, 2)
		w.stands(2, sim.Depot, 1)
		for range 6 {
			must(t, w.findSpots(t.Context()))
		}
		return w, func(when string, wants bool) {
			t.Helper()
			w.events()
			if loads, calls := len(w.ownLoadsOf(w.ours)), len(w.calls()); (loads > 0) != wants || (calls > 0) != wants {
				t.Errorf("%s: %d own loads and %d calls", when, loads, calls)
			}
		}
	}
	t.Run("the player is back", func(t *testing.T) {
		w, bring := begin(t)
		w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now())
		w.passGame(40 * day)
		bring("after ten real days", false)
		w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now()) // as if somebody had seen him
		must(t, w.PlayerIsHere(t.Context(), w.ours))
		bring("he is back", true)
		load := w.ownLoadsOf(w.ours)[0]
		w.park(1, "prague")
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load.ID}, keyA))
		must(t, w.PlayerIsHere(t.Context(), w.ours))
		w.events()
		if n := len(w.ownLoadsOf(w.ours)); n != 0 {
			t.Errorf("%d new loads, and he has only looked again", n)
		}
	})
	t.Run("the bill is paid", func(t *testing.T) {
		w, bring := begin(t)
		w.earn(-w.cash() - sim.Overdraft + 1)
		w.exec(`UPDATE yard SET costs = 604800000 * 100000::bigint WHERE id = 1`)
		w.passGame(9 * day)
		if !w.home().IsAsleep {
			t.Fatal("they do not sleep")
		}
		w.exec(`DELETE FROM freight WHERE own_for IS NOT NULL`) // from before
		bring("asleep", false)
		must(t, w.PlayerIsHere(t.Context(), w.ours))
		bring("he is there, but has no money", false)
		w.earn(50_000 * sim.Euro)
		w.passGame(time.Hour)
		bring("paid", true)
	})
	t.Run("asleep, and away for long", func(t *testing.T) {
		w, bring := begin(t)
		w.earn(-w.cash() - sim.Overdraft + 1)
		w.exec(`UPDATE yard SET costs = 604800000 * 100000::bigint WHERE id = 1`)
		w.passGame(50*day + 6*time.Hour) // the next try is in 18 hours
		w.earn(50_000 * sim.Euro)
		w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now())
		must(t, w.PlayerIsHere(t.Context(), w.ours))
		bring("he is back", true)
		if w.home().IsAsleep {
			t.Error("they still sleep")
		}
	})
}

// A small office looks at no other city, because that costs time for every player.
func TestSmallOfficeSeesOnlyItsCity(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE yard SET size = 'large' WHERE id = 1`)
	for level, want := range []int{0, 1, 1, 4} {
		if level > 0 {
			w.stands(1, sim.Office, level)
		}
		var list []string
		w.scan(&list, `SELECT coalesce(array_agg(id), '{}') FROM (`+strings.Replace(officeSees, "$1", "1", 1)+`) x`)
		if len(list) != want || level > 0 && !slices.Contains(list, "prague") {
			t.Errorf("level %d sees %v, want %d cities", level, list, want)
		}
	}
	w.exec(`UPDATE building SET level = 1`)
	rows, err := w.db.Query(t.Context(), `EXPLAIN (ANALYZE, COSTS OFF, TIMING OFF) `+strings.Replace(officeSees, "$1", "1", 1))
	must(t, err)
	lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
	must(t, err)
	for i, l := range lines {
		if strings.Contains(l, "route_cache") && !strings.Contains(l, "never executed") {
			t.Errorf("line %d of the plan reads roads:\n%s", i, strings.Join(lines, "\n"))
		}
	}
}
