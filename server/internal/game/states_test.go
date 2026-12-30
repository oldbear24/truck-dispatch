package game

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A vehicle can be in more places than a city or on the road to one: it can stand at a stop,
// wait there with a load, be on its way to do so, or stand in a museum. These tests are for
// code that is older than that. Somebody else has found nearly all of these mistakes.

// A truck that is going to stand at a stop never gets to its old goal. So it can take no next
// load there, and the dispatcher books none.
func TestNoNextLoadForATruckThatStops(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	w.has(w.ours, "bozena", "hamburg") // so that we see the loads there
	w.hire(50)
	w.rules(1, 0)
	load := w.offer("hamburg", "kiel", 2_000*sim.Euro, 20*day, 40*day)
	next := Order{TruckID: 1, FreightID: load, Next: true}
	w.dispatch(keyA) // empty to Hamburg
	w.steps(time.Hour)
	if _, err := w.Quote(t.Context(), w.ours, next); err != nil {
		t.Fatal(err)
	}
	q := w.stop(stopHere, 1)
	if _, err := w.Quote(t.Context(), w.ours, next); !errors.Is(err, ErrStopsSoon) {
		t.Errorf("a quote for the next load: %v", err)
	}
	if err := w.Book(t.Context(), w.ours, 1, load, keyB); !errors.Is(err, ErrStopsSoon) {
		t.Errorf("a next load: %v", err)
	}
	must(t, w.SetPlanned(t.Context(), w.ours, 1, true, 1))
	w.events()
	if n := w.truck().Next; n != nil {
		t.Errorf("the dispatcher has booked %+v", n)
	}
	w.untilThere(q)
	if k := w.truck(); k.At == nil || k.Trip != nil || k.Next != nil {
		t.Fatalf("it stands at %+v, with trip %+v", k.At, k.Trip)
	}
	// From there, the load is an order like any other, with the whole way to it.
	must(t, w.SetPlanned(t.Context(), w.ours, 1, false, 1))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, key(2)))
	if trip := w.truck().Trip; len(trip.Legs) != 2 || trip.Segments[0].Kind != "drive" {
		t.Errorf("trip = %+v", trip)
	}
}

// Next loads that were booked before a wait begin where the trip ends, and not at the stop.
func TestNextLoadsComeAfterAWait(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.quiet()
	w.has(w.ours, "bozena", "hamburg")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 9*day)}, keyA))
	load := w.offer("hamburg", "kiel", 2_000*sim.Euro, 20*day, 40*day)
	must(t, w.Book(t.Context(), w.ours, 1, load, keyB))
	usual := *w.truck().Next
	w.steps(2 * time.Hour)
	q := w.stop(later, 1)
	same := func(when string, least int64) {
		t.Helper()
		n := w.truck().Next
		if n == nil || n.DepartsAt < least || len(n.Legs) != 1 || n.From != "hamburg" {
			t.Errorf("%s, the next load is %+v, and it cannot begin before %d", when, n, least)
		}
		f, err := w.FuelOf(t.Context(), w.ours, 1, load)
		must(t, err)
		if f == nil || !slices.ContainsFunc(f.Options, func(o FuelOption) bool { return o.City != nil && *o.City == "hamburg" }) {
			t.Errorf("%s, the fuel for the next load is %+v", when, f)
		}
		must(t, w.SetFuel(t.Context(), w.ours, 1, load, &FuelChoice{inTheCity, fillUp}, key(int(least%1000)+10)))
		if err := w.Book(t.Context(), w.ours, 1, w.offer("kiel", "berlin", 900*sim.Euro, 20*day, 40*day), key(900)); !errors.Is(err, ErrStopsSoon) && !errors.Is(err, ErrPaused) {
			t.Errorf("%s, one more load: %v", when, err)
		}
	}
	same("on its way to the stop", usual.DepartsAt)
	w.untilThere(q)
	w.clock.advance(time.Hour)
	same("at the stop", usual.DepartsAt+time.Hour.Milliseconds()/2)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(3)))
	w.arrive()
	if trip := w.truck().Trip; trip == nil || trip.From != "hamburg" || trip.To != "kiel" {
		t.Errorf("after its goal, it is on %+v", trip)
	}
	_ = along
}

// Going back to the usual care pays for the whole trip that a vehicle is on. Nobody knows how
// long that is as long as it waits on the way.
func TestNobodyChangesTheCareInAPause(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	w.earn(20_000 * sim.Euro)
	w.looksAfter(sim.CareSelf, 1)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, 20*day, 40*day)}, keyA))
	w.steps(2 * time.Hour)
	whole := w.care().ToAll
	no := func(when string) {
		t.Helper()
		if err := w.SetCare(t.Context(), w.ours, 1, sim.CareAll, w.care().ToAll, key(10)); !errors.Is(err, ErrWaits) {
			t.Errorf("%s: %v", when, err)
		}
		f, err := w.FleetCare(t.Context(), w.ours)
		must(t, err)
		if err := w.SetAllCare(t.Context(), w.ours, sim.CareAll, f.ToAll, key(11)); !errors.Is(err, ErrWaits) {
			t.Errorf("%s, for all: %v", when, err)
		}
	}
	q := w.stop(later, 2)
	no("on its way to the stop")
	w.untilThere(q)
	no("at the stop")
	if v := w.care(); v.ToAll <= 0 || v.ToAll >= whole {
		t.Errorf("until the stop, the parts have worn for %d cents, and the whole trip would be %d", v.ToAll, whole)
	}
	must(t, w.SetCare(t.Context(), w.ours, 1, sim.CareRules, 0, key(12))) // that is no question of money
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(4)))
	w.arrive()
	w.wantIn("hamburg")
	if got := w.care().ToAll; got != whole {
		t.Errorf("after the trip, it costs %d, want %d", got, whole)
	}
	w.wantBooksInOrder()
}

// Whoever takes the care over again before the next departure has changed nothing.
func TestTheCareCanBeTakenBack(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(20_000 * sim.Euro)
	w.looksAfter(sim.CareSelf, 1)
	w.wearOut(20_000)
	w.exec(`UPDATE truck SET defect = '{"part": "gearbox", "price": 300000, "seller": "alois"}'`)
	job := w.care().shop(cityShop).Jobs["engine"].Original.Price
	must(t, w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: []ItemView{{"engine", original}}, Price: job, IsNow: true}, key(2)))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, 20*day, 40*day)}, keyA))
	w.clock.advance(time.Hour)
	w.events()
	before, cash := asText(t, w.care()), w.cash()
	for i := range 2 { // also twice on one trip
		paid := w.looksAfter(sim.CareAll, 3+2*i)
		if v := w.care(); v.Undo == nil || *v.Undo != paid || paid < 300_000 || w.cash() != cash-paid || v.Defect != nil {
			t.Errorf("after paying %d: %+v", paid, v)
		}
		w.looksAfter(sim.CareRules, 4+2*i)
		must(t, w.SetCare(t.Context(), w.ours, 1, sim.CareSelf, 0, key(20+i)))
		if now := asText(t, w.care()); now != before || w.cash() != cash {
			t.Errorf("it is not as before, and %d cents are missing\nfrom %s\nto   %s", cash-w.cash(), before, now)
		}
	}
	w.arrive()
	// After a departure, it is a new beginning.
	w.looksAfter(sim.CareAll, 8)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, keyC))
	if v := w.care(); v.Undo != nil {
		t.Errorf("it has left, and %d cents can still come back", *v.Undo)
	}
	cash = w.cash()
	w.looksAfter(sim.CareSelf, 9)
	if v := w.care(); w.cash() != cash || v.part("engine").Percent != sim.KeptAt || v.Defect != nil {
		t.Errorf("care = %+v, and %d cents came back", v, w.cash()-cash)
	}
	w.arrive()
	w.wantBooksInOrder()
}

func (w *world) stand(yard int64, k int, ids ...int64) error {
	list := make([]*int64, len(ids))
	for i, id := range ids {
		if id != 0 {
			list[i] = &id
		}
	}
	_, err := w.SetStands(w.t.Context(), w.ours, yard, list, key(k))
	return err
}

// A truck that comes out of the museum leaves its trailer to somebody who is on the way to it.
func TestAGuestLeavesAReservedTrailer(t *testing.T) {
	for _, how := range []string{"fetch", "next load", "tear down"} {
		t.Run(how, func(t *testing.T) {
			w := newWorld(t)
			w.quiet()
			yard := w.home().ID
			w.stands(2, sim.Museum, 1)
			ox, third := w.has(w.ours, "heavy", "prague"), w.has(w.ours, "regional", "hamburg")
			var trailer int64
			if how == "next load" { // the third truck has a tipper behind it, and its own trailer stands in Hamburg
				must(t, w.ChangeTrailer(t.Context(), w.ours, third, w.trailer(sim.Tipper, "hamburg"), key(1)))
				w.clock.advance(time.Hour)
			}
			must(t, w.stand(yard, 2, ox))
			w.scan(&trailer, `SELECT id FROM trailer WHERE comes_with = $1 AND city_id = 'prague'`, ox)
			if how == "next load" {
				must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: third, To: "prague"}, key(3)))
				must(t, w.Book(t.Context(), w.ours, third, w.need(sim.Curtain, "prague", "kiel", 20), key(4)))
			} else {
				must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: third, Fetch: trailer}, key(3)))
			}
			if how == "tear down" {
				_, err := w.TearDown(t.Context(), w.ours, yard, 2, key(5))
				must(t, err)
			} else {
				must(t, w.stand(yard, 5, 0))
			}
			if k := w.vehicle(ox); k.Trailer != nil || k.IsShown {
				t.Errorf("it has come out as %+v", k)
			}
			w.clock.advance(time.UnixMilli(w.vehicle(third).Trip.ArrivesAt).Sub(w.clock.now()))
			w.events() // fails if any event does
			if k := w.vehicle(third); *k.Trailer != sim.Curtain || k.Trip != nil && k.Trip.To != "kiel" {
				t.Errorf("the other truck is %+v", k)
			}
		})
	}
}

// While a truck changes to the trailer that it has fetched, nobody can stop it. A moment before
// that, it stays there with the old one.
func TestStoppingBeforeAndDuringAChange(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	tipper := w.trailer(sim.Tipper, "berlin")
	w.has(w.ours, "bozena", "kiel")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, Fetch: tipper, FreightID: w.need(sim.Tipper, "kiel", "hamburg", 20)}, key(1)))
	s := stageOf(w.truck().Trip.Segments, "swap")
	w.clock.advance(time.UnixMilli(s.StartsAt).Sub(w.clock.now()) + time.Minute)
	w.events()
	q, err := w.StopQuote(t.Context(), w.ours, 1)
	must(t, err)
	if q.CanStop || *q.Why != alreadyThere || *q.FreeAt != s.EndsAt {
		t.Errorf("quote = %+v", q)
	}
	w.clock.advance(time.UnixMilli(s.EndsAt).Sub(w.clock.now()))
	w.events()
	if k := w.truck(); *k.Trailer != sim.Tipper {
		t.Errorf("it has a %s behind it", *k.Trailer)
	}
	w.untilThere(w.stop(stopHere, 2))
	if k := w.truck(); *k.Trailer != sim.Tipper || k.Trip != nil {
		t.Errorf("it is stopped as %+v", k)
	}
}

type noPlanner struct{ fakeRouter }

func (noPlanner) Route(context.Context, routing.LonLat, routing.LonLat, string) (routing.Route, error) {
	return routing.Route{}, routing.ErrUnavailable
}

// To wait at a stop needs no road, so that works without the route planner, too.
func TestWaitingNeedsNoRoutePlanner(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 9*day)}, keyA))
	w.steps(2 * time.Hour)
	w.router = noPlanner{}
	q, err := w.StopQuote(t.Context(), w.ours, 1)
	must(t, err)
	if len(q.Choices) != 1 || q.Choices[0].ID != later {
		t.Fatalf("quote = %+v", q)
	}
	if err := w.StopTrip(t.Context(), w.ours, 1, StopOrder{Choice: giveUp, Stop: q.Stop.ID}, key(1)); !errors.Is(err, ErrOtherStop) {
		t.Errorf("without a road to a city: %v", err)
	}
	w.untilThere(w.stop(later, 2))
	if k := w.truck(); k.At == nil || k.At.Load == nil {
		t.Errorf("it stands at %+v", k.At)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(3)))
}

// The dispatcher leaves a guest of the museum alone.
func TestTheDispatcherAndTheMuseum(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(50_000 * sim.Euro)
	w.stands(2, sim.Museum, 1)
	ox := w.has(w.ours, "heavy", "prague")
	w.hire(50)
	w.events()
	must(t, w.SetPlanned(t.Context(), w.ours, ox, true, 1)) // makes an event
	must(t, w.stand(w.home().ID, 2, ox))                    // before anybody has handled it
	w.events()                                              // fails if any event does
}

// Whoever gives up a yard takes the locks in the same order as an arrival: the trucks before the
// trailers.
func TestLeavingAYardDuringAnArrival(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(500_000 * sim.Euro)
	w.visited(w.ours, "berlin")
	id, err := w.BuyYard(t.Context(), w.ours, "berlin", "", key(1))
	must(t, err)
	w.standsIn(id, 1, sim.Office, 2)
	w.standsIn(id, 2, sim.Museum, 1)
	ox, planned := w.has(w.ours, "heavy", "berlin"), w.has(w.ours, "bozena", "hamburg")
	must(t, w.HireDispatcher(t.Context(), w.ours, 1, key(2)))
	must(t, w.HireDispatcher(t.Context(), w.ours, 2, key(3)))
	must(t, w.SetPlanned(t.Context(), w.ours, planned, true, 2))
	w.events()
	must(t, w.stand(id, 4, ox))

	tx, err := w.db.Begin(t.Context()) // an arrival: first the truck, then the trailers
	must(t, err)
	defer tx.Rollback(t.Context())
	_, err = tx.Exec(t.Context(), `SELECT FROM truck WHERE id = $1 FOR NO KEY UPDATE`, planned)
	must(t, err)
	done := make(chan error, 1)
	go func() { _, err := w.LeaveYard(t.Context(), w.ours, id, key(5)); done <- err }()
	for i := 0; w.count(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) == 0; i++ {
		if i > 500 {
			t.Fatal("nobody waits")
		}
		time.Sleep(10 * time.Millisecond)
	}
	must(t, lockTrailers(t.Context(), tx, w.ours))
	must(t, tx.Commit(t.Context()))
	must(t, <-done)
	if k := w.vehicle(ox); k.IsShown || k.Trailer == nil {
		t.Errorf("the guest is %+v", k)
	}
}

// What a rival reads about our truck, and when he gets a message about it.
func TestWhatRivalsReadAboutAStoppedTruck(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	asRival := func() string {
		data, err := json.Marshal(w.as(w.rival, 1))
		must(t, err)
		return string(data)
	}
	w.dispatch(keyA)
	w.steps(10 * time.Minute)
	w.untilThere(w.stop(stopHere, 1))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, key(2)))
	if text := asRival(); !strings.Contains(text, `"opensMarket":null`) || *w.truck().Trip.OpensMarket {
		t.Errorf("a rival reads whether we see the market: %s", text)
	}
	w.arrive()
	w.looksAfter(sim.CareSelf, 3)
	w.wearOut(9_000)
	var all, own int
	w.OnTruckChange, w.OnNextChange = func(int64) { all++ }, func(int64, int64) { own++ }
	order := RepairOrder{Shop: cityShop, Items: []ItemView{{"oil", original}}, Price: w.care().shop(cityShop).Jobs["oil"].Original.Price}
	must(t, w.Repair(t.Context(), w.ours, 1, order, key(4)))
	if all != 0 || own != 1 {
		t.Errorf("a list for the next departure makes %d messages for everybody and %d for us", all, own)
	}
	order.IsNow = true
	must(t, w.Repair(t.Context(), w.ours, 1, order, key(5)))
	if all != 1 {
		t.Errorf("new parts make %d messages for everybody", all)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, key(6)))
	for _, word := range []string{`"wear"`, `"repairs"`, `"defect"`, `"care"`, `"looksLater`, `"marketAt":1`} {
		if text := asRival(); strings.Contains(text, word) {
			t.Errorf("a rival reads %s", word)
		}
	}
}

// A truck at a stop does not fill up there while the station has no diesel.
func TestNoFuelAtAClosedStation(t *testing.T) {
	w, _ := newPumps(t, 25*time.Minute)
	w.quiet()
	w.dispatch(keyA)
	w.steps(time.Hour)
	w.untilThere(w.stop(stopHere, 1))
	stop := w.truck().At.Stop
	if !stop.Fuel {
		t.Fatalf("stop %s sells no fuel", stop.ID)
	}
	w.exec(`UPDATE truck SET tank_ml = 60000, tank_value = 9000 WHERE id = 1`)
	o := Order{TruckID: 1, To: "berlin", Fuel: &FuelChoice{At: whereItIs, Amount: fillUp}}
	if b, err := w.Quote(t.Context(), w.ours, o); err != nil || b.Fuel == nil || b.Fuel.Stop == nil || b.Fuel.Stop.At != whereItIs {
		t.Errorf("quote = %+v, %v", b.Fuel, err)
	}
	w.closeStop(stop.ID, "no_diesel", 16*time.Hour)
	if b, err := w.Quote(t.Context(), w.ours, o); err == nil {
		t.Errorf("it fills up at a station without diesel: %+v", b.Fuel)
	}
	o.Fuel = nil
	b, err := w.Quote(t.Context(), w.ours, o)
	must(t, err)
	if slices.ContainsFunc(b.Fuel.Options, func(x FuelOption) bool { return x.At == whereItIs }) {
		t.Errorf("the station without diesel is among %+v", b.Fuel.Options)
	}
}

// A complete service book is worth something only after a while.
func TestAClickBeforeTheSaleBringsNothing(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(200_000 * sim.Euro)
	id := w.acquire("buy", "longhaul", 1)
	usual := *w.view(id).Own.Value
	must(t, w.SetCare(t.Context(), w.ours, id, sim.CareSelf, 0, key(2)))
	book := func() ServiceBook {
		b, err := w.ServiceBook(t.Context(), w.ours, id)
		must(t, err)
		return b
	}
	if v, b := *w.view(id).Own.Value, book(); v != usual || !b.IsComplete || b.KmToBonus != 5_000 {
		t.Errorf("after one click it is worth %d instead of %d, book %+v", v, usual, b)
	}
	w.exec(`UPDATE truck SET worn_meters = 5000000, worn_meter_tonnes = 85000000 WHERE id = $1`, id)
	owes, err := w.Care(t.Context(), w.ours, id)
	must(t, err)
	if v, b := *w.view(id).Own.Value, book(); v != usual-owes.ToAll+usual/100 || !b.IsComplete || b.KmToBonus != 0 {
		t.Errorf("after 5,000 km it is worth %d, usually %d, and owes %d, book %+v", v, usual, owes.ToAll, b)
	}
}

// The diary counts the time in every workshop.
func TestTheDiaryCountsNewParts(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.looksAfter(sim.CareSelf, 1)
	w.wearOut(9_000)
	must(t, w.Repair(t.Context(), w.ours, 1, RepairOrder{Shop: cityShop, Items: []ItemView{{"oil", original}}, Price: w.care().shop(cityShop).Jobs["oil"].Original.Price}, key(2)))
	w.dispatch(keyA)
	w.arrive()
	if ms := w.life(w.ours, 1).WorkshopMs; ms != (20 * time.Minute).Milliseconds() {
		t.Errorf("the diary says %d ms", ms)
	}
}

// When an admin moves a guest away, the museum keeps what it has earned.
func TestAnAdminMovesAGuest(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(2, sim.Museum, 1)
	ox := w.has(w.ours, "heavy", "prague")
	must(t, w.stand(w.home().ID, 1, ox))
	all := w.home().Books.Earns
	w.clock.advance(time.Duration(w.between()) * time.Millisecond * 6 / 7)
	w.events()
	must(t, w.PlayerIsHere(t.Context(), w.ours))
	must(t, w.MoveTruck(t.Context(), ox, "berlin", "", func(pgx.Tx, TruckMove, string) error { return nil }))
	if got := w.home().Books.Earns; got != all*6/7 {
		t.Errorf("after six of seven days, it has earned %d, want %d", got, all*6/7)
	}
}
