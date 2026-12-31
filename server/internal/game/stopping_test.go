package game

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

func (w *world) stopQuote() StopQuote {
	w.t.Helper()
	q, err := w.StopQuote(w.t.Context(), w.ours, 1)
	must(w.t, err)
	return q
}

// stop lets our truck do what the quote of now says.
func (w *world) stop(choice string, k int) StopQuote {
	w.t.Helper()
	q := w.stopQuote()
	must(w.t, w.StopTrip(w.t.Context(), w.ours, 1, q.order(w.t, choice), key(k)))
	return q
}

func (q StopQuote) order(t *testing.T, choice string) StopOrder {
	t.Helper()
	i := slices.IndexFunc(q.Choices, func(c StopChoice) bool { return c.ID == choice })
	if i < 0 {
		t.Fatalf("nobody can choose %q now: %+v", choice, q)
	}
	o := StopOrder{Choice: choice, Price: q.Choices[i].Price}
	if q.Stop != nil {
		o.Stop = q.Stop.ID
	} else {
		o.City = *q.City
	}
	return o
}

// untilThere goes on until our truck is where a quote has said.
func (w *world) untilThere(q StopQuote) {
	w.t.Helper()
	w.clock.advance(time.UnixMilli(*q.StopsAt).Sub(w.clock.now()))
	w.events()
}

func (w *world) wantAtStop(id string) *AtStop {
	w.t.Helper()
	k := w.truck()
	if k.Trip != nil || k.CityID != nil || k.PlaceID != nil || k.At == nil || k.At.Stop.ID != id {
		w.t.Fatalf("the truck is in %v, on %+v, at %+v, and not at stop %s", k.CityID, k.Trip, k.At, id)
	}
	return k.At
}

func TestStopAnEmptyTrip(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.quiet()
	w.dispatch(keyA)          // to Hamburg
	w.steps(95 * time.Minute) // later than lookAfter
	before := w.truck().Trip
	rival := w.asRival().Trip
	q := w.stopQuote()
	next := along[3] // after 100 minutes
	if !q.CanStop || q.Why != nil || q.Stop == nil || q.Stop.ID != next.ID || q.City != nil || len(q.Choices) != 1 || q.Choices[0].ID != stopHere || q.Choices[0].Price != 0 || q.LooksLater != nil {
		t.Fatalf("quote = %+v", q)
	}
	if want := before.DepartedAt + (100 * time.Minute / 4).Milliseconds(); *q.StopsAt != want {
		t.Errorf("it stops at %d, want %d", *q.StopsAt, want)
	}
	o := q.order(t, stopHere)
	for name, bad := range map[string]StopOrder{"another stop": {stopHere, along[4].ID, "", 0}, "another price": {stopHere, next.ID, "", 100}, "a city": {stopHere, "", "prague", 0}, "waits with a load": {later, next.ID, "", 0}, "nothing": {}} {
		if err := w.StopTrip(t.Context(), w.ours, 1, bad, key(1)); !errors.Is(err, ErrOtherStop) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := w.StopTrip(t.Context(), w.rival, 1, o, key(2)); !errors.Is(err, ErrNotFound) {
		t.Errorf("a rival: %v", err)
	}
	cash := w.cash()
	for range 2 {
		must(t, w.StopTrip(t.Context(), w.ours, 1, o, key(3)))
	}
	trip := w.truck().Trip
	if s := trip.StopsAt; s == nil || s.Choice != stopHere || s.Stop.ID != next.ID || s.At != *q.StopsAt || trip.ArrivesAt != *q.StopsAt || *trip.OpensMarket || trip.MarketAt != nil {
		t.Errorf("trip = %+v, %+v", trip, trip.StopsAt)
	}
	if !slices.Equal(trip.Segments[:0], before.Segments[:0]) || trip.Segments[0].StartsAt != before.Segments[0].StartsAt || len(trip.Segments) != 1 || *trip.Legs[0].UntilMs != (100*time.Minute).Milliseconds() {
		t.Errorf("stages = %+v", trip.Segments)
	}
	if r := w.asRival().Trip; r.StopsAt != nil || r.ArrivesAt != trip.ArrivesAt || r.Meters != trip.Meters || rival.ArrivesAt == r.ArrivesAt {
		t.Errorf("a rival sees %+v", r)
	}
	if again := w.stopQuote(); again.CanStop || again.Why == nil || len(again.Choices) != 0 {
		t.Errorf("after that, the quote is %+v", again)
	}
	visits := w.count(`SELECT count(*) FROM city_visit`)
	w.untilThere(q)
	at := w.wantAtStop(next.ID)
	if at.RouteID != trip.Legs[0].RouteID || at.DrivenMs != *trip.Legs[0].UntilMs {
		t.Errorf("it came on road %s for %d ms", at.RouteID, at.DrivenMs)
	}
	if at.Load != nil || at.Since != *q.StopsAt || at.Stop.Name != next.Name || w.asRival().At == nil {
		t.Errorf("at = %+v", at)
	}
	r, err := w.TripReport(t.Context(), w.ours, w.finished()[0].ID)
	must(t, err)
	want := int64(float64(before.Meters) * 100 / drive.Minutes())
	if r.Stopped == nil || r.Stopped.Stop.ID != next.ID || r.Stopped.Choice != stopHere || r.Meters < want-1 || r.Meters > want+1 || r.Costs.Wages != sim.Money(1400*100/60) || r.Costs.Tolls == 0 || w.cash() != cash-r.Costs.Total() || r.GaveUp != nil {
		t.Errorf("report = %+v, %+v", r.TripSummary, r.Costs)
	}
	if n := w.count(`SELECT count(*) FROM city_visit`); n != visits {
		t.Errorf("%d more visits", n-visits)
	}
	v := w.life(w.ours, 1)
	if v.Trips != 1 || v.Meters != r.Meters || len(v.Cities) != 1 || v.Cities[0].Where != "prague" || v.First != nil {
		t.Errorf("diary = %+v", v)
	}
	w.wantDiaries()
	w.wantBooksInOrder()

	// From there it goes anywhere, and the driver has rested in the meantime.
	w.clock.advance(12 * time.Hour / 4)
	w.events()
	order := Order{TruckID: 1, To: "berlin", Start: next.ID}
	b := w.quote(order)
	if b.FromStop == nil || b.FromStop.ID != next.ID || len(b.Legs) != 1 || b.Legs[0].FromPlace != nil || *b.Legs[0].ToPlace != w.main("berlin") || b.DepartsAt != w.clock.now().UnixMilli() || b.MarketAt != nil || kindsOf(b.Segments)[0] != "drive" {
		t.Errorf("quote from there = %+v", b)
	}
	order.Start = "w1"
	if _, err := w.Quote(t.Context(), w.ours, order); !errors.Is(err, ErrNewPlan) {
		t.Errorf("from another stop: %v", err)
	}
	order.Start = next.ID
	must(t, w.Dispatch(t.Context(), w.ours, order, keyB))
	if k := w.truck(); k.At != nil || k.Trip.FromStop.ID != next.ID || k.Trip.ArrivesAt != b.ArrivesAt || !*k.Trip.OpensMarket {
		t.Errorf("trip = %+v", k.Trip)
	}
	w.arrive()
	w.wantIn("berlin")
	if r := w.finished()[0]; r.FromPlace != nil || r.To != "berlin" || r.Stopped != nil || r.Profit != b.Profit {
		t.Errorf("report = %+v", r)
	}
	w.wantDiaries()
	w.wantBooksInOrder()
}

func TestStopOnTheWayToALoad(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.quiet()
	w.has(w.ours, "bozena", "hamburg")
	first, second := w.need(sim.Curtain, "hamburg", "kiel", 20), w.offer("kiel", "berlin", 1_000*sim.Euro, day, 10*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: first}, keyA))
	w.book(second, keyB)
	w.steps(time.Hour)
	q := w.stopQuote()
	if c := q.Choices; len(c) != 1 || c[0].ID != stopHere || c[0].Parts != (StopParts{sim.CancelFee, sim.LaterCancelFee, 0}) || c[0].Price != sim.CancelFee+sim.LaterCancelFee || c[0].NextLoads != 1 || q.Stop.ID != along[2].ID {
		t.Fatalf("quote = %+v", q)
	}
	cash := w.cash()
	w.stop(stopHere, 1)
	if w.cash() != cash-sim.CancelFee-sim.LaterCancelFee || !w.onMarket(first) || !w.onMarket(second) || w.truck().Next != nil {
		t.Errorf("it has cost %d. On the market: %v, %v. Next: %+v", cash-w.cash(), w.onMarket(first), w.onMarket(second), w.truck().Next)
	}
	w.untilThere(q)
	w.wantAtStop(along[2].ID)
	r, err := w.TripReport(t.Context(), w.ours, w.finished()[0].ID)
	if must(t, err); r.Cargo != nil || r.Income != 0 || r.Reward != nil || len(r.Legs) != 1 || r.Costs.Dispatcher != 0 || r.From != "prague" || r.To != "hamburg" {
		t.Errorf("report = %+v", r)
	}
	// It can still take one of them, with a road from there.
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: first}, key(9)))
	w.arrive()
	w.wantIn("kiel")
	w.wantBooksInOrder()
	w.wantDiaries()
}

func TestWaitWithALoadAndDriveOn(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.quiet()
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	next := w.offer("hamburg", "kiel", 1_000*sim.Euro, 5*day, 20*day)
	w.book(next, keyB)
	usual := w.truck().Trip
	w.steps(2 * time.Hour) // one of them to load
	w.breakDownNow(4*time.Hour, "belt")
	hidden := w.count(`SELECT count(*) FROM game_event WHERE kind = 'break_down' AND done_at IS NULL`)
	q := w.stopQuote()
	if len(q.Choices) != 2 || q.Choices[0].ID != later || q.Choices[0].Price != 0 || q.Choices[1].ID != giveUp || q.Choices[1].Parts != (StopParts{0, sim.CancelFee, 400 * sim.Euro}) || q.Choices[1].City == nil || *q.Choices[1].Meters == 0 || q.Stop.ID != along[2].ID {
		t.Fatalf("quote = %+v", q)
	}
	// As long as it is not there, the player can take it back.
	w.stop(later, 1)
	if s := w.truck().Trip.StopsAt; s == nil || s.Choice != later || !*w.truck().Trip.OpensMarket {
		t.Errorf("stops at %+v", s)
	}
	back := w.stopQuote()
	if len(back.Choices) != 1 || back.Choices[0].ID != driveOn {
		t.Fatalf("quote = %+v", back)
	}
	w.stop(driveOn, 2)
	if k := w.truck(); k.Trip.StopsAt != nil || k.Trip.ArrivesAt != usual.ArrivesAt || len(k.Trip.Segments) != len(usual.Segments) {
		t.Errorf("after that: %+v", k.Trip)
	}
	w.stop(later, 3)
	w.untilThere(q)
	at := w.wantAtStop(along[2].ID)
	if at.Load == nil || at.Load.Cargo != *usual.Cargo || at.Load.From != "prague" || at.Load.To != "hamburg" || at.Load.Reward != 2_000*sim.Euro || at.Load.DueAt != *usual.DueAt || len(w.finished()) != 0 {
		t.Errorf("at = %+v, %+v", at, at.Load)
	}
	if f := w.truck().Fuel; f.Litres >= usual.Fuel.Start || f.Litres <= usual.Fuel.Start-usual.Fuel.Burns {
		t.Errorf("%d litres in the tank, of %d at the departure, and the whole way burns %d", f.Litres, usual.Fuel.Start, usual.Fuel.Burns)
	}
	if r := w.asRival(); r.At == nil || r.At.Load != nil || r.Trip != nil {
		t.Errorf("a rival sees %+v", r)
	}
	w.clock.advance(3 * time.Hour / 4)
	w.events()
	// Nothing else is possible, and nobody learns anything.
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'break_down' AND done_at IS NULL`); n != hidden || hidden != 1 || len(w.messages(w.ours)) != 0 {
		t.Errorf("%d breakdowns wait, before %d", n, hidden)
	}
	for name, err := range map[string]error{
		"another trip": func() error { _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}); return err }(),
		"a next load":  w.Book(t.Context(), w.ours, 1, w.offer("hamburg", "berlin", 500*sim.Euro, day, 9*day), key(4)),
		"a sale":       w.Return(t.Context(), w.ours, 1, key(5)),
		"a driver":     w.SetDriver(t.Context(), w.ours, 1, nil),
	} {
		if !errors.Is(err, ErrPaused) {
			t.Errorf("%s: %v", name, err)
		}
	}
	on := w.quote(Order{TruckID: 1, GoOn: true})
	k := w.truck()
	if waited := (3 * time.Hour / 4).Milliseconds(); on.ArrivesAt < usual.ArrivesAt+waited-time.Hour.Milliseconds() || on.To != "hamburg" || on.Meters != usual.Meters || stageOf(on.Segments, "park") == nil || k.Next == nil || k.Next.DepartsAt != on.ArrivesAt {
		t.Errorf("quote = %+v, next load %+v", on, k.Next)
	}
	for range 2 {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(6)))
	}
	trip := w.truck().Trip
	if trip == nil || trip.ID != usual.ID || trip.ArrivesAt != on.ArrivesAt || trip.StopsAt != nil || *trip.Cargo != *usual.Cargo || w.truck().At != nil {
		t.Fatalf("trip = %+v", trip)
	}
	// The breakdown has stayed at its place on the road.
	w.steps(3*time.Hour + 30*time.Minute)
	if m := w.messages(w.ours); len(m) != 1 || m[0].Cause != "belt" {
		t.Errorf("messages = %+v", m)
	}
	for w.truck().Trip != nil && w.truck().Trip.ID == usual.ID {
		w.arrive()
	}
	list := w.finished()
	if len(list) != 1 || list[0].Stopped != nil || list[0].Meters != usual.Meters || list[0].Cargo == nil || !*w.truck().Trip.OpensMarket {
		t.Errorf("finished = %+v", list)
	}
	w.wantBooksInOrder()
	w.wantDiaries()
}

func TestGiveALoadUp(t *testing.T) {
	for _, how := range []string{"on the road", "after a wait"} {
		t.Run(how, func(t *testing.T) {
			w, along := newRoad(t, 25*time.Minute)
			w.quiet()
			load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
			next := w.offer("hamburg", "kiel", 1_000*sim.Euro, 5*day, 20*day)
			w.book(next, keyB)
			w.steps(2 * time.Hour)
			cash := w.cash()
			var city string
			var arrives int64
			if how == "on the road" {
				q := w.stop(giveUp, 1)
				city, arrives = *q.Choices[1].City, *q.Choices[1].ArrivesAt
				if s := w.truck().Trip.StopsAt; s == nil || s.Choice != giveUp || s.At != *q.StopsAt {
					t.Errorf("stops at %+v", s)
				}
			} else {
				w.untilThere(w.stop(later, 1))
				w.wantAtStop(along[2].ID)
				w.clock.advance(6 * time.Hour / 4)
				w.events()
				o := Order{TruckID: 1, GiveUp: true}
				q := w.quote(o)
				city, arrives = q.To, q.ArrivesAt
				if q.Price != 450*sim.Euro || q.Income != -400*sim.Euro {
					t.Errorf("quote = %+v", q)
				}
				if err := w.Dispatch(t.Context(), w.ours, o, key(2)); !errors.Is(err, ErrOtherPrice) {
					t.Errorf("without the price: %v", err)
				}
				o.Price = q.Price
				must(t, w.Dispatch(t.Context(), w.ours, o, key(2)))
			}
			k := w.truck()
			if k.Trip == nil || k.Trip.To != city || k.Trip.ArrivesAt != arrives || *k.Trip.Income != -400*sim.Euro || k.Trip.Cargo == nil || k.Next != nil || !w.onMarket(next) || w.cash() != cash-sim.CancelFee || w.onMarket(load) {
				t.Errorf("trip = %+v, next %+v, it has cost %d", k.Trip, k.Next, cash-w.cash())
			}
			for w.truck().Trip != nil {
				w.arrive()
			}
			w.wantIn(city)
			r, err := w.TripReport(t.Context(), w.ours, w.finished()[0].ID)
			must(t, err)
			if g := r.GaveUp; g == nil || g.Penalty != 400*sim.Euro || g.Reward != 2_000*sim.Euro || g.To != "hamburg" || r.Income != -400*sim.Euro || r.Profit != r.Income-r.Costs.Total() || r.To != city || r.Cargo != nil || r.Stopped.Choice != giveUp || len(r.Legs) != 2 || w.cash() != cash-sim.CancelFee+r.Profit {
				t.Errorf("report = %+v, %+v", r, r.GaveUp)
			}
			if b := w.records(w.ours)["longest_trip"]; b.Own != nil {
				t.Errorf("it counts as a record: %+v", b.Own)
			}
			w.wantBooksInOrder()
			w.wantDiaries()
		})
	}
}

// It stands already, so the trip is over at once, and the driver keeps the rest.
func TestStopWhileItStands(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	w.dispatch(keyA)
	s := stageOf(w.truck().Trip.Segments, "break")
	w.clock.advance(time.UnixMilli(s.StartsAt).Sub(w.clock.now()) + 20*time.Minute/4)
	w.events()
	q := w.stop(stopHere, 1)
	if q.Stop.ID != s.Stop.ID || *q.StopsAt > w.clock.now().UnixMilli()+1000 {
		t.Errorf("quote = %+v", q)
	}
	w.clock.advance(time.Second)
	w.events()
	if at := w.wantAtStop(s.Stop.ID); at.Since != s.StartsAt {
		t.Errorf("it stands there since %d, want %d", at.Since, s.StartsAt)
	}
	w.clock.advance(25 * time.Minute / 4)
	b := w.quote(Order{TruckID: 1, To: "berlin"})
	if first := b.Segments[0]; first.Kind != "drive" || first.DriveTo < time.Hour.Milliseconds() { // without a break, only some minutes are left
		t.Errorf("after 45 minutes, the driver has not rested: %+v", b.Segments)
	}
	w.wantDiaries()
	w.wantBooksInOrder()
}

func TestStopBeforeItLeaves(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	w.steps(20 * time.Minute)
	q := w.stopQuote()
	if q.Stop != nil || q.City == nil || *q.City != "prague" || len(q.Choices) != 1 || q.Choices[0].Price != sim.CancelFee {
		t.Fatalf("quote = %+v", q)
	}
	w.stop(stopHere, 1)
	w.clock.advance(time.Second)
	w.events()
	w.wantIn("prague")
	if r := w.finished()[0]; r.Meters != 0 || r.Stopped == nil || r.Stopped.Stop != nil || r.Stopped.City != "prague" || !w.onMarket(load) {
		t.Errorf("report = %+v", r)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyB))
	w.wantDiaries()
	w.wantBooksInOrder()
}

func TestStoppingIsRefused(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	if _, err := w.StopQuote(t.Context(), w.ours, 1); !errors.Is(err, ErrNotOnTrip) {
		t.Errorf("in a city: %v", err)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(1)); !errors.Is(err, ErrNotPaused) {
		t.Errorf("driving on in a city: %v", err)
	}
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 5*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	trip := w.truck().Trip
	w.clock.advance(time.UnixMilli(trip.ArrivesAt).Sub(w.clock.now()) - time.Minute)
	w.events()
	q := w.stopQuote()
	if q.CanStop || q.Why == nil || *q.FreeAt != trip.ArrivesAt || len(q.Choices) != 0 || q.Stop != nil {
		t.Errorf("while it unloads: %+v", q)
	}
	var no CannotStop
	if err := w.StopTrip(t.Context(), w.ours, 1, StopOrder{Choice: later}, key(2)); !errors.As(err, &no) || string(no) != *q.Why {
		t.Errorf("while it unloads: %v", err)
	}
	w.arrive()
	w.exec(`UPDATE freight SET training_for = 1 WHERE id = $1`, w.offer("hamburg", "prague", 100*sim.Euro, day, 5*day))
	training := w.count(`SELECT id FROM freight WHERE training_for = 1`)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: int64(training)}, keyB))
	w.steps(2 * time.Hour)
	if q := w.stopQuote(); q.CanStop {
		t.Errorf("a training trip: %+v", q)
	}
}

func (w *world) seesLoadsOf(city string) bool {
	w.t.Helper()
	offers, err := w.Market(w.t.Context(), w.ours)
	must(w.t, err)
	return slices.ContainsFunc(offers, func(o Freight) bool { return o.From == city })
}

// Somebody could send a truck away only to look at a market, and turn around at the next
// stop. So the next goals open later then.
func TestTurningAroundTooSoon(t *testing.T) {
	w, along := newRoad(t, 10*time.Minute)
	w.quiet()
	for _, city := range []string{"hamburg", "berlin", "kiel"} {
		w.offer(city, "prague", 500*sim.Euro, 5*day, 9*day)
	}
	w.dispatch(keyA)
	if !w.seesLoadsOf("hamburg") {
		t.Fatal("nobody sees the goal of a trip")
	}
	w.steps(4 * time.Minute)
	q := w.stop(stopHere, 1)
	until := w.clock.now().Add(lookPause)
	if q.Stop == nil || q.Stop.ID != along[0].ID || q.LooksLater == nil || *q.LooksLater != (LooksLater{until.UnixMilli(), 23}) {
		t.Errorf("quote = %+v, want the stop after 10 minutes", q)
	}
	if w.seesLoadsOf("hamburg") || *w.truck().Own.LooksLaterUntil != until.UnixMilli() {
		t.Error("the market of the old goal is still open")
	}
	w.untilThere(q)
	w.wantAtStop(along[0].ID)

	// The next goal opens after some time on the road, and the page hears of it.
	b := w.quote(Order{TruckID: 1, To: "berlin"})
	if b.MarketAt == nil || *b.MarketAt != b.DepartsAt+(lookAfter/4).Milliseconds() {
		t.Fatalf("quote = %+v", b)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, keyB))
	if k := w.truck().Trip; *k.OpensMarket || *k.MarketAt != *b.MarketAt || w.seesLoadsOf("berlin") || w.asRival().Trip.MarketAt != nil {
		t.Errorf("trip = %+v", k)
	}
	w.steps(lookAfter - 2*time.Minute)
	if w.seesLoadsOf("berlin") {
		t.Error("it opens too early")
	}
	var told []int64
	w.OnNextChange = func(_, truck int64) { told = append(told, truck) }
	w.steps(4 * time.Minute)
	if k := w.truck().Trip; !w.seesLoadsOf("berlin") || !*k.OpensMarket || k.MarketAt != nil || !slices.Equal(told, []int64{1}) {
		t.Errorf("after that time: %+v, told %v", k, told)
	}

	// From then on, it can stop without any consequence. After some days, all is as before.
	w.steps(30 * time.Minute)
	if q = w.stopQuote(); !q.CanStop || q.LooksLater != nil {
		t.Errorf("quote = %+v", q)
	}
	w.arrive()
	w.clock.advance(lookPause)
	w.events()
	w.offer("kiel", "prague", 500*sim.Euro, 5*day, 9*day)
	if b := w.quote(Order{TruckID: 1, To: "kiel"}); b.MarketAt != nil || w.truck().Own.LooksLaterUntil != nil {
		t.Errorf("after the pause: %+v", b)
	}
	w.dispatch(key(9))
	if !*w.truck().Trip.OpensMarket {
		t.Error("after the pause, the goal is closed")
	}
}

// The same goes for one that has not even left, and that has seen its goal for nothing. A
// load on board or a fee is another thing.
func TestStoppingBeforeItLeavesIsTooSoon(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	tipper := w.trailer(sim.Tipper, "prague")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Trailer: sim.Tipper}, keyA)) // changes the trailer first
	w.steps(4 * time.Minute)
	q := w.stop(stopHere, 1)
	if q.City == nil || *q.City != "prague" || q.LooksLater == nil || *q.StopsAt != w.truck().Trip.DepartedAt+(sim.SwapTime/4).Milliseconds() {
		t.Errorf("quote = %+v", q)
	}
	w.untilThere(q)
	w.wantIn("prague")
	w.wantBehind(tipper, 1)
	if b := w.quote(Order{TruckID: 1, To: "kiel"}); b.MarketAt == nil {
		t.Error("the next goal is open at once")
	}
}

// Nobody is stuck on the road, whatever happens to the company.
func TestLifeAtAStop(t *testing.T) {
	stand := func(t *testing.T) (*world, string) {
		w, along := newRoad(t, 25*time.Minute)
		w.quiet()
		w.dispatch(keyA)
		w.steps(time.Hour)
		w.untilThere(w.stop(stopHere, 1))
		w.wantAtStop(along[2].ID)
		return w, w.truck().At.City
	}
	t.Run("without money", func(t *testing.T) {
		w, near := stand(t)
		w.broke()
		if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: near}, keyB); err != nil {
			t.Fatalf("to the nearest city: %v", err)
		}
		w.arrive()
		w.wantIn(near)
	})
	t.Run("an admin moves it", func(t *testing.T) {
		w, _ := stand(t)
		var was TruckMove
		must(t, w.MoveTruck(t.Context(), 1, "kiel", "", func(_ pgx.Tx, m TruckMove, _ string) error { was = m; return nil }))
		w.wantIn("kiel")
		if was.Stop == nil || was.City != nil || was.Trip != nil {
			t.Errorf("it was %+v", was)
		}
	})
	t.Run("another driver", func(t *testing.T) {
		w, near := stand(t)
		other := w.driver(w.ours, near, 1400)
		must(t, w.SetDriver(t.Context(), w.ours, 1, &other))
		var city string
		w.scan(&city, `SELECT city_id FROM driver WHERE is_owner AND company_id = $1`, w.ours)
		if city != near || w.truck().Driver.ID != other {
			t.Errorf("the old driver is in %s, and now %+v", city, w.truck().Driver)
		}
	})
	t.Run("another trailer", func(t *testing.T) {
		w, near := stand(t)
		tipper := w.trailer(sim.Tipper, near)
		if err := w.ChangeTrailer(t.Context(), w.ours, 1, tipper, key(5)); err == nil {
			t.Error("it takes a trailer from another place")
		}
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, Fetch: tipper}, keyB))
		w.arrive()
		w.wantBehind(tipper, 1)
		w.wantStanding(ownTrailer, near)
	})
	t.Run("a message after a day", func(t *testing.T) {
		w, _ := stand(t)
		w.clock.advance(25 * time.Hour)
		w.events()
		if n := w.count(`SELECT count(*) FROM news WHERE company_id = 1 AND told AND text LIKE '%waits at%'`); n != 1 {
			t.Errorf("%d messages", n)
		}
	})
}

// The answer never depends on what only the server knows, and neither does what happens
// until then.
func TestStoppingTellsNoSecret(t *testing.T) {
	type said struct {
		quote   StopQuote
		arrives int64
		rival   TripView
	}
	ask := func(t *testing.T, secret string) (list []said) {
		w, along := newRoad(t, 25*time.Minute)
		w.quiet()
		load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
		w.exec(`UPDATE freight SET tonnes = 28 WHERE id = $1`, load)
		if secret == "check" {
			w.putCheck(along[2].ID, 24*time.Hour) // right at the next stop
		}
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
		if secret == "breakdown" {
			w.breakDownNow(80*time.Minute, "belt") // behind it
		}
		if n := w.count(`SELECT count(*) FROM game_event WHERE kind IN ('break_down', 'weigh_truck') AND done_at IS NULL`); (n == 1) != (secret != "") {
			t.Fatalf("%d secrets on the road with %q", n, secret)
		}
		for range 5 {
			w.steps(20 * time.Minute)
			q := w.stopQuote()
			for i := range q.Choices {
				q.Choices[i].City, q.Choices[i].Meters, q.Choices[i].ArrivesAt = nil, nil, nil // pointers
			}
			at := int64(0)
			if q.StopsAt != nil {
				at, q.StopsAt = *q.StopsAt, nil
			}
			q.Stop, q.City, q.FreeAt = nil, nil, nil
			r := *w.asRival().Trip
			list = append(list, said{q, at, TripView{ArrivesAt: r.ArrivesAt, Meters: r.Meters}})
		}
		return list
	}
	var usual, broken, checked []said
	t.Run("group", func(t *testing.T) {
		t.Run("nothing", func(t *testing.T) { usual = ask(t, "") })
		t.Run("breakdown", func(t *testing.T) { broken = ask(t, "breakdown") })
		t.Run("check", func(t *testing.T) { checked = ask(t, "check") })
	})
	for i := range usual {
		for name, x := range map[string]said{"breakdown": broken[i], "check": checked[i]} {
			if x.arrives != usual[i].arrives || !reflect.DeepEqual(x.quote.Choices, usual[i].quote.Choices) || x.rival.ArrivesAt != usual[i].rival.ArrivesAt || x.rival.Meters != usual[i].rival.Meters {
				t.Errorf("step %d: with a hidden %s, the answer is %+v, and without %+v", i, name, x, usual[i])
			}
		}
	}
}

// A check right at the stop comes first, so nobody gets around it by stopping there.
func TestACheckAtTheStopComesFirst(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	w.quiet()
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
	w.exec(`UPDATE freight SET tonnes = 28 WHERE id = $1`, load)
	w.putCheck(along[2].ID, 24*time.Hour)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	w.steps(2 * time.Hour)
	q := w.stop(later, 1)
	if q.Stop.ID != along[2].ID {
		t.Fatalf("quote = %+v", q)
	}
	w.untilThere(q)
	for i := 0; w.truck().Trip != nil && i < 20; i++ {
		w.steps(30 * time.Minute)
	}
	w.wantAtStop(along[2].ID)
	w.clock.advance(time.Hour)
	w.events()
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(2)))
	for w.truck().Trip != nil {
		w.arrive()
	}
	r, err := w.TripReport(t.Context(), w.ours, w.finished()[0].ID)
	if must(t, err); r.Costs.Fines == 0 {
		t.Errorf("no fine: %+v, %v", r.Costs, kindsOf(r.Segments))
	}
}

func TestDispatcherAndDealerAtAStop(t *testing.T) {
	t.Run("the dispatcher leaves it alone", func(t *testing.T) {
		w, _ := newRoad(t, 25*time.Minute)
		w.quiet()
		w.earn(50_000 * sim.Euro)
		w.hire(1)
		w.dispatch(keyA)
		w.plans(1, true)
		w.offer("hamburg", "kiel", 1_200*sim.Euro, 9*day, 9*day)
		w.steps(time.Hour)
		q := w.stopQuote()
		if len(q.Choices) != 1 {
			t.Fatalf("quote = %+v", q)
		}
		w.stop(stopHere, 2)
		w.untilThere(q)
		w.wantAtStop(q.Stop.ID)
		w.clock.advance(12 * time.Hour)
		w.events()
		if k := w.truck(); k.At == nil || k.Next != nil {
			t.Errorf("the dispatcher has sent it away: %+v, %+v", k.Trip, k.Next)
		}
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, keyB))
		w.clock.advance(time.Hour)
		w.events()
		if k := w.truck(); k.Next == nil || !k.Next.ByDispatcher {
			t.Errorf("after the next order, the dispatcher does nothing: %+v", k.Next)
		}
	})
	for _, choice := range []string{stopHere, later} {
		t.Run("the end of a lease, "+choice, func(t *testing.T) {
			w, _ := newRoad(t, 25*time.Minute)
			w.quiet()
			w.earn(50_000 * sim.Euro)
			id := w.acquire("lease", "regional", 1)
			driver := w.driver(w.ours, "prague", 100)
			must(t, w.SetDriver(t.Context(), w.ours, id, &driver))
			o := Order{TruckID: id, To: "hamburg"}
			if choice == later {
				o = Order{TruckID: id, FreightID: w.offer("prague", "hamburg", 1_000*sim.Euro, day, 20*day)}
			}
			must(t, w.Dispatch(t.Context(), w.ours, o, keyA))
			w.steps(4 * time.Hour)
			q, err := w.StopQuote(t.Context(), w.ours, id)
			must(t, err)
			must(t, w.StopTrip(t.Context(), w.ours, id, q.order(t, choice), key(2)))
			w.untilThere(q)
			if w.view(id).At == nil {
				t.Fatalf("it is not at a stop: %+v", w.view(id))
			}
			w.exec(`UPDATE lease SET missed = 2 WHERE truck_id = $1`, id)
			w.give(func(tx pgx.Tx) error { return sendBack(t.Context(), tx, id, w.clock.now()) })
			w.events()
			if choice == later {
				if w.view(id) == nil {
					t.Fatal("it is gone together with its load")
				}
				must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, GoOn: true}, key(3)))
				w.clock.advance(5 * time.Hour)
				w.events()
			}
			if w.view(id) != nil {
				t.Errorf("%s: it is still here", choice)
			}
			var city *string
			w.scan(&city, `SELECT city_id FROM driver WHERE id = $1`, driver)
			if city == nil {
				t.Errorf("%s: nobody knows where the driver is", choice)
			}
			w.wantBooksInOrder()
			w.wantDiaries()
		})
	}
	t.Run("a sale", func(t *testing.T) {
		w, _ := newRoad(t, 25*time.Minute)
		w.quiet()
		w.earn(100_000 * sim.Euro)
		id := w.acquire("buy", "regional", 1)
		driver := w.driver(w.ours, "prague", 100)
		must(t, w.SetDriver(t.Context(), w.ours, id, &driver))
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, To: "hamburg"}, keyA))
		w.steps(2 * time.Hour)
		q, err := w.StopQuote(t.Context(), w.ours, id)
		must(t, err)
		must(t, w.StopTrip(t.Context(), w.ours, id, q.order(t, stopHere), key(2)))
		w.untilThere(q)
		value, cash := *w.view(id).Own.Value, w.cash()
		must(t, w.Sell(t.Context(), w.ours, id, key(3)))
		if w.view(id) != nil || w.cash() != cash+value {
			t.Errorf("it brought %d, want %d", w.cash()-cash, value)
		}
	})
}

// Two orders at the same moment: one of them counts, and nothing gets lost.
func TestStopTwiceAtOnce(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.quiet()
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	w.steps(2 * time.Hour)
	q := w.stopQuote()
	errs := make(chan error, 6)
	for i := range 6 {
		go func() {
			errs <- w.StopTrip(t.Context(), w.ours, 1, q.order(t, []string{later, giveUp}[i%2]), key(10+i))
		}()
	}
	worked := 0
	var no CannotStop
	for range 6 {
		if err := <-errs; err == nil {
			worked++
		} else if !errors.Is(err, ErrOtherStop) && !errors.As(err, &no) {
			t.Error(err)
		}
	}
	if worked != 1 {
		t.Errorf("%d orders have worked", worked)
	}
	w.untilThere(q)
	w.wantBooksInOrder()
}

// What comes to the road while a truck waits is there for it, too.
func TestWaitingIsNoFreePass(t *testing.T) {
	wait := func(t *testing.T) (*world, []stops.Stop) {
		w, along := newRoad(t, 25*time.Minute)
		w.quiet()
		load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
		w.exec(`UPDATE freight SET tonnes = 28 WHERE id = $1`, load)
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
		w.steps(2 * time.Hour)
		w.untilThere(w.stop(later, 1))
		w.wantAtStop(along[2].ID)
		return w, along
	}
	t.Run("a check", func(t *testing.T) {
		w, along := wait(t)
		w.putCheck(along[4].ID, 24*time.Hour)
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(2)))
		for w.truck().Trip != nil {
			w.arrive()
		}
		if r, err := w.TripReport(t.Context(), w.ours, w.finished()[0].ID); err != nil || r.Costs.Fines == 0 {
			t.Errorf("no fine: %+v, %v", r.Costs, err)
		}
	})
	t.Run("trouble", func(t *testing.T) {
		w, along := wait(t)
		before := w.quote(Order{TruckID: 1, GoOn: true})
		w.putTrouble(along[4].ID, 24*time.Hour, 40*time.Minute)
		on := w.quote(Order{TruckID: 1, GoOn: true})
		if on.ArrivesAt < before.ArrivesAt+(30*time.Minute/4).Milliseconds() || stageOf(on.Segments, "wait") == nil {
			t.Errorf("the quote says nothing of it: %d and before %d, %v", on.ArrivesAt, before.ArrivesAt, kindsOf(on.Segments))
		}
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(2)))
		if k := w.truck(); k.Trip.ArrivesAt != on.ArrivesAt || len(w.messages(w.ours)) != 1 {
			t.Errorf("trip = %+v, messages %+v", k.Trip, w.messages(w.ours))
		}
	})
}

// Trips are stopped, go on and are given up at any moment, while things happen on the road.
// Nothing may break, and no money or load gets lost.
func TestStoppingAtRandom(t *testing.T) {
	const worlds = 4
	var all [worlds]map[string]int
	t.Run("group", func(t *testing.T) {
		for seed := range worlds {
			t.Run(fmt.Sprint(seed), func(t *testing.T) { all[seed] = stopAtRandom(t, uint64(seed)) })
		}
	})
	did := map[string]int{}
	for _, one := range all {
		for x, n := range one {
			did[x] += n
		}
	}
	t.Logf("%v", did)
	for _, x := range []string{stopHere, later, giveUp, "from a wait", "load", "parts", "care"} {
		if did[x] < worlds/2 {
			t.Errorf("only %d times %q", did[x], x)
		}
	}
}

func stopAtRandom(t *testing.T, seed uint64) map[string]int {
	w, along := newRoad(t, 25*time.Minute)
	w.chances = true
	w.earn(50_000 * sim.Euro)
	trucks := []int64{1, w.has(w.ours, "bozena", "prague"), w.has(w.ours, "regional", "hamburg")}
	w.trailer(sim.Tipper, "berlin")
	rng := rand.New(rand.NewPCG(seed, 1))
	must(t, w.SetCare(t.Context(), w.ours, trucks[1], sim.CareRules, 0, key(1)))
	must(t, w.SetCare(t.Context(), w.ours, trucks[2], sim.CareSelf, 0, key(2)))
	w.stands(1, sim.Workshop, 1)
	w.exec(`UPDATE truck SET worn_meters = 8000000, worn_meter_tonnes = 100000000, defect = '{"part": "brakes", "price": 250000, "seller": "bruno"}' WHERE care <> 'all'`)
	fine := func(err error) bool {
		var no CannotStop
		var none NoTrailer
		var inv Invalid
		return err == nil || errors.As(err, &no) || errors.As(err, &none) || errors.As(err, &inv) || slices.ContainsFunc([]error{ErrBusy, ErrPaused, ErrNotPaused, ErrNotOnTrip, ErrSameCity, ErrFreightGone, ErrNoMoney,
			ErrNextBooked, ErrNoNext, ErrFee, ErrOtherPrice, ErrOtherStop, ErrTrailerBusy, ErrTrailerHere, ErrAnswered, ErrTooLate, ErrNewPlan, ErrNoDriver, ErrAllCare, ErrPartGone, ErrNoBuilding, ErrTooExpensive, ErrStopsSoon, ErrWaits}, func(x error) bool { return errors.Is(err, x) })
	}
	did := map[string]int{}
	cities := []string{"prague", "hamburg", "berlin", "kiel"}
	for i := range 260 {
		truck, k, what := trucks[rng.IntN(3)], key(1000+i), ""
		var err error
		switch rng.IntN(11) {
		case 0, 1, 2:
			var q StopQuote
			if q, err = w.StopQuote(t.Context(), w.ours, truck); err == nil && q.CanStop {
				c := q.Choices[rng.IntN(len(q.Choices))].ID
				what = c
				err = w.StopTrip(t.Context(), w.ours, truck, q.order(t, c), k)
			}
		case 3:
			o := Order{TruckID: truck, GoOn: rng.IntN(2) == 0}
			o.GiveUp = !o.GoOn
			var q Quote
			if q, err = w.Quote(t.Context(), w.ours, o); err == nil {
				what, o.Price = "from a wait", q.Price
				if err = w.Dispatch(t.Context(), w.ours, o, k); err == nil {
					if now := w.as(w.ours, truck).Trip; now == nil || now.ArrivesAt != q.ArrivesAt {
						t.Errorf("step %d: promised %d, and now %+v", i, q.ArrivesAt, now)
					}
				}
			}
		case 4:
			what, err = "empty", w.Dispatch(t.Context(), w.ours, Order{TruckID: truck, To: cities[rng.IntN(4)]}, k)
		case 5, 6:
			at := w.as(w.ours, truck)
			from := cities[rng.IntN(4)]
			if at.CityID != nil {
				from = *at.CityID
			}
			load := w.offer(from, cities[rng.IntN(4)], sim.Money(300+rng.IntN(1500))*sim.Euro, day, 2*day)
			w.exec(`UPDATE freight SET tonnes = $2 WHERE id = $1`, load, 10+rng.IntN(19))
			what, err = "load", w.Dispatch(t.Context(), w.ours, Order{TruckID: truck, FreightID: load}, k)
			if errors.Is(err, ErrBusy) {
				what, err = "next", w.Book(t.Context(), w.ours, truck, load, k)
			}
		case 7:
			if rng.IntN(2) == 0 {
				w.putCheck(along[rng.IntN(12)].ID, time.Duration(1+rng.IntN(6))*time.Hour)
			} else {
				w.putTrouble(along[rng.IntN(12)].ID, time.Duration(1+rng.IntN(6))*time.Hour, time.Duration(10+rng.IntN(60))*time.Minute)
			}
		case 9: // parts for the next departure, or at once
			v, failed := w.Care(t.Context(), w.ours, truck)
			must(t, failed)
			shop := v.Shops[rng.IntN(len(v.Shops))]
			o := RepairOrder{Shop: shop.ID, IsNow: rng.IntN(2) == 0}
			for _, i := range rng.Perm(len(v.Parts))[:1+rng.IntN(3)] {
				part := v.Parts[i].Part
				if rng.IntN(2) == 0 {
					o.Items, o.Price = append(o.Items, ItemView{part, original}), o.Price+shop.Jobs[part].Original.Price
				} else {
					o.Items, o.Price = append(o.Items, ItemView{part, cheap}), o.Price+shop.Jobs[part].Cheap.Price
				}
			}
			what, err = "parts", w.Repair(t.Context(), w.ours, truck, o, k)
		case 10:
			if rng.IntN(3) == 0 {
				way := []sim.Care{sim.CareAll, sim.CareRules, sim.CareSelf}[rng.IntN(3)]
				price := sim.Money(0)
				if v, failed := w.Care(t.Context(), w.ours, truck); failed != nil {
					t.Fatal(failed)
				} else if way == sim.CareAll {
					price = v.ToAll
				}
				what, err = "care", w.SetCare(t.Context(), w.ours, truck, way, price, k)
			}
		case 8:
			if list := w.messages(w.ours); len(list) > 0 && list[0].IsOpen && len(list[0].Options) > 0 {
				what, err = "answer", w.Answer(t.Context(), w.ours, list[0].ID, list[0].Options[rng.IntN(len(list[0].Options))].ID)
			}
		}
		if !fine(err) {
			t.Fatalf("step %d, %s: %v", i, what, err)
		}
		if err == nil && what != "" {
			did[what]++
		}
		w.steps(time.Duration(rng.IntN(100)) * time.Minute)
		w.wantOnePlace()
	}
	w.wantDiaries()
	w.wantBooksInOrder()
	return did
}

// wantOnePlace makes sure that every vehicle is somewhere, and nowhere else.
func (w *world) wantOnePlace() {
	w.t.Helper()
	var bad string
	w.scan(&bad, `SELECT coalesce(string_agg(concat_ws(' ', k.id, k.city_id, k.at_stop->>'id', (SELECT string_agg(t.state, ',') FROM trip t WHERE t.truck_id = k.id AND t.state IN ('active', 'paused'))), '; '), '')
		FROM truck k WHERE k.gone_at IS NULL AND 1 <> (k.city_id IS NOT NULL)::int + (k.at_stop IS NOT NULL)::int + (EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.state = 'active'))::int`)
	if bad != "" {
		w.t.Fatalf("vehicles are nowhere or twice: %s", bad)
	}
	// What the parts have gone through is what the finished trips have done, and the trips with
	// the usual care pay for each kilometre.
	if n := w.count(`SELECT count(*) FROM trip WHERE (worn_meters > 0) <> (plan->'care' IS NOT NULL) AND state = 'active' AND plan IS NOT NULL AND stopped IS NULL`); n != 0 {
		w.t.Fatalf("%d trips count wear without a reason, or none", n)
	}
	if n := w.count(`SELECT count(*) FROM trip t WHERE t.state = 'done' AND t.upkeep = 0 AND t.worn_meters = 0 AND t.stopped IS NULL`); n != 0 {
		w.t.Fatalf("%d trips pay nothing for the maintenance and wear nothing", n)
	}
	// A hidden defect goes with the first work on its part, and never comes back by itself.
	if n := w.count(`SELECT count(*) FROM (SELECT k.id, k.defect IS NOT NULL AS has, (SELECT count(*) FROM part_work p WHERE p.truck_id = k.id AND p.part = 'brakes' AND p.done_by <> 'change') AS works, (SELECT count(*) FROM part_work p WHERE p.truck_id = k.id AND p.defect IS NOT NULL) AS gone FROM truck k) x
		WHERE has AND (works > 0 OR gone > 0) OR gone > 1`); n != 0 {
		w.t.Fatalf("%d hidden defects are wrong", n)
	}
	if n := w.count(`SELECT count(*) FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.state = 'paused' AND k.at_stop IS NULL`); n != 0 {
		w.t.Fatalf("%d trips are paused, and the vehicle is not at a stop", n)
	}
	if n := w.count(`SELECT count(*) FROM freight f WHERE f.company_id IS NOT NULL AND NOT EXISTS (SELECT FROM trip t WHERE f.id IN (t.freight_id, t.gave_up)) AND NOT EXISTS (SELECT FROM booking b WHERE b.freight_id = f.id AND b.state = 'waiting')`); n != 0 {
		w.t.Fatalf("%d loads belong to nobody's trip", n)
	}
}
