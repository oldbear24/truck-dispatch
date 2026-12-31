package game

import (
	"errors"
	"reflect"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const keyD = "00000000-0000-4000-8000-00000000000d"

func (w *world) wantNext(cities ...string) {
	w.t.Helper()
	k := w.truck()
	var got []string
	for _, n := range []*NextView{k.Next, k.AfterNext} {
		if n != nil {
			got = append(got, n.To)
		}
	}
	if !reflect.DeepEqual(got, cities) {
		w.t.Fatalf("the next loads go to %v, want %v", got, cities)
	}
}

// Every next load goes exactly as it was quoted, one after the other, with the
// hours that the driver has by then.
func TestTwoNextLoadsGoAsQuoted(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE truck SET tank_ml = 2000000, tank_value = 300000`) // enough for all of them, because fuel has another price on another day
	w.dispatch(keyA)                                                  // to Hamburg
	w.clock.advance(7 * time.Minute)
	first := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 3*day)
	second := w.offer("kiel", "berlin", 1_100*sim.Euro, 2*day, 3*day/2) // will be late
	if _, err := w.Quote(t.Context(), w.ours, next(second)); !errors.Is(err, ErrFreightGone) {
		t.Errorf("a load in Kiel before any truck goes there: %v, want ErrFreightGone", err)
	}
	a := w.quote(next(first))
	w.book(first, keyB)
	b := w.quote(next(second))
	w.book(second, keyC)
	w.wantNext("kiel", "berlin")
	if b.DepartsAt != a.ArrivesAt || b.Penalty == 0 {
		t.Errorf("the second one = %+v, want it to leave at %d and to be late", b, a.ArrivesAt)
	}
	for i, n := range []*NextView{w.truck().Next, w.truck().AfterNext} {
		q := []Quote{a, b}[i]
		if n.DepartsAt != q.DepartsAt || n.ArrivesAt != q.ArrivesAt || n.Profit != q.Profit || n.CancelFee != []sim.Money{sim.CancelFee + sim.LaterCancelFee, sim.CancelFee}[i] || !reflect.DeepEqual(n.Segments, q.Segments) {
			t.Errorf("next load %d = %+v, quoted %+v", i, n, q)
		}
	}

	w.arrive()
	w.wantTrip("kiel")
	w.wantNext("berlin")
	third := w.offer("berlin", "dresden", 1_000*sim.Euro, 2*day, 6*day)
	c := w.quote(next(third)) // there is room again
	w.book(third, keyD)
	w.wantNext("berlin", "dresden")
	before := w.cash()
	for i, q := range []Quote{a, b, c} {
		trip := w.truck().Trip
		if trip == nil || trip.DepartedAt != q.DepartsAt || trip.ArrivesAt != q.ArrivesAt || *trip.Income != q.Income || !reflect.DeepEqual(trip.Segments, q.Segments) {
			t.Fatalf("trip %d = %+v, quoted %+v", i, trip, q)
		}
		w.arrive()
		if before += q.Profit; w.cash() != before {
			t.Errorf("%d EUR after trip %d, want %d", w.cash(), i, before)
		}
	}
	w.wantIn("dresden")
}

// While the server is down, a truck does everything that it has planned.
func TestTwoNextLoadsAfterDowntime(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA)
	first, second := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 3*day), w.offer("kiel", "berlin", 1_100*sim.Euro, 2*day, 9*day)
	w.book(first, keyB)
	w.book(second, keyC)
	end := time.UnixMilli(w.truck().AfterNext.ArrivesAt)
	w.clock.advance(end.Sub(w.clock.now()) + 5*time.Hour)
	w.start(w.db)
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	w.wantIn("berlin")
	var arrived time.Time
	w.scan(&arrived, `SELECT max(arrives_at) FROM trip WHERE state = 'done'`)
	if !arrived.Equal(end) {
		t.Errorf("the last trip ended at %v, want %v", arrived, end)
	}
}

func TestCancelNextLoads(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA)
	first, second := w.offer("hamburg", "kiel", 1_000*sim.Euro, 20*day, 30*day), w.offer("kiel", "berlin", 1_100*sim.Euro, 20*day, 30*day)
	w.book(first, keyB)
	w.book(second, keyC)
	cash := w.cash()
	try := func(id int64, fee, paid sim.Money, want error) {
		t.Helper()
		if err := w.Cancel(t.Context(), w.ours, 1, id, fee); !errors.Is(err, want) {
			t.Errorf("cancel for %d: %v, want %v", fee, err, want)
		}
		if cash -= paid; w.cash() != cash {
			t.Errorf("%d in the bank, want %d", w.cash(), cash)
		}
	}
	try(first, sim.CancelFee, 0, ErrFee) // the second one goes, too
	try(second, 0, 0, ErrFee)
	if err := w.CancelAll(t.Context(), w.ours, 1); !errors.Is(err, ErrFee) {
		t.Errorf("an old page: %v, want ErrFee", err)
	}
	w.wantNext("kiel", "berlin")

	try(second, sim.CancelFee, sim.CancelFee, nil)
	try(second, sim.CancelFee, 0, ErrNoNext)
	w.wantNext("kiel")
	if !w.onMarket(second) || w.onMarket(first) {
		t.Error("only the second load must be on the market again")
	}
	w.book(second, keyD)
	try(first, sim.CancelFee+sim.LaterCancelFee, 0, ErrFee) // because one has gone back already
	try(first, 2*sim.LaterCancelFee, 2*sim.LaterCancelFee, nil)
	w.wantNext()
	if !w.onMarket(second) || !w.onMarket(first) {
		t.Error("both loads must be on the market again")
	}
	if lines := w.lines("cancel_fee"); len(lines) != 2 || lines[0].Amount != -2*sim.LaterCancelFee || lines[0].Vehicle == nil {
		t.Errorf("the bank shows %+v", lines)
	}
	w.wantBooksInOrder()
	w.wantSees(w.ours, "hamburg") // and no longer what was only next
}

func TestLoadInAnotherCity(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE truck SET tank_ml = 2000000, tank_value = 300000`) // as above
	id := w.offer("berlin", "prague", 1_500*sim.Euro, 5*day, 9*day)   // back to where the truck is
	order := Order{TruckID: 1, FreightID: id}
	if _, err := w.Quote(t.Context(), w.ours, order); !errors.Is(err, ErrFreightGone) {
		t.Errorf("a load in a city that nobody sees: %v, want ErrFreightGone", err)
	}
	w.anotherTruck("berlin")
	q := w.quote(order)
	if q.From != "berlin" || q.To != "prague" || len(q.Legs) != 2 || q.Legs[0].Loaded || *q.Legs[0].FromPlace != w.main("prague") || *q.Legs[0].ToPlace != w.main("berlin") || q.Meters != 1_300_000 {
		t.Fatalf("quote = %+v, want an empty drive to Berlin first", q)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if trip := w.truck().Trip; trip.From != "berlin" || trip.ArrivesAt != q.ArrivesAt {
		t.Errorf("trip = %+v, quoted %+v", trip, q)
	}
	// As a next load, it works in the same way.
	back := w.offer("berlin", "kiel", 1_500*sim.Euro, 5*day, 20*day)
	b := w.quote(next(back))
	w.book(back, keyB)
	if n := w.truck().Next; n.From != "berlin" || len(n.Legs) != 2 || n.ArrivesAt != b.ArrivesAt || n.Profit != b.Profit {
		t.Errorf("next = %+v, quoted %+v", n, b)
	}
	cash := w.cash()
	w.arrive()
	if w.cash() != cash+q.Profit {
		t.Errorf("%d EUR, want %d", w.cash(), cash+q.Profit)
	}
	w.arrive()
	w.wantIn("kiel")
	if w.cash() != cash+q.Profit+b.Profit {
		t.Errorf("%d EUR, want %d", w.cash(), cash+q.Profit+b.Profit)
	}
	// It has left Prague and come back, so that was a visit.
	if n := w.count(`SELECT count(*) FROM city_visit WHERE company_id = 1 AND city_id = 'prague' AND trip_id IS NOT NULL`); n != 1 {
		t.Errorf("%d visits in Prague, want 1", n)
	}
}

// A long empty drive to a small load can cost more than it brings, so it needs
// money like an empty trip. A load where the truck is needs none.
func TestLossOfAnEmptyDriveNeedsMoney(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.anotherTruck("berlin")
	w.earn(-sim.StartCapital - 1_900*sim.Euro)
	bad, good, here := w.offer("berlin", "kiel", 200*sim.Euro, 9*day, 9*day), w.offer("berlin", "kiel", 3_000*sim.Euro, 9*day, 9*day), w.offer("prague", "kiel", 200*sim.Euro, 9*day, 9*day)
	send := func(id int64, key string) error {
		return w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, key)
	}
	if err := send(bad, keyA); !errors.Is(err, ErrNoMoney) || !w.onMarket(bad) {
		t.Errorf("a loss far away without money: %v, want ErrNoMoney", err)
	}
	if err := send(here, keyB); err != nil {
		t.Errorf("a loss at home must always be possible: %v", err)
	}
	if err := w.Book(t.Context(), w.ours, 1, bad, keyC); !errors.Is(err, ErrNoMoney) || !w.onMarket(bad) {
		t.Errorf("the same as a next load: %v, want ErrNoMoney", err)
	}
	if err := w.Book(t.Context(), w.ours, 1, good, keyC); err != nil {
		t.Errorf("a good load far away: %v", err)
	}
}

// Many small losses are a big one, wherever the trucks are with them.
func TestLossesCountTogether(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	trucks := []int64{1, w.anotherTruck("prague"), w.anotherTruck("prague"), w.anotherTruck("prague")}
	w.anotherTruck("berlin")
	w.earn(-sim.StartCapital)
	taken := 0
	for i, truck := range trucks {
		id := w.offer("berlin", "kiel", 600*sim.Euro, 9*day, 20*day)
		q, err := w.Quote(t.Context(), w.ours, Order{TruckID: truck, FreightID: id})
		if err != nil || q.Profit > -500*sim.Euro || q.Profit < -900*sim.Euro {
			t.Fatalf("quote = %+v, %v, want a loss of which only two or three are possible", q, err)
		}
		switch err := w.Dispatch(t.Context(), w.ours, Order{TruckID: truck, FreightID: id}, key(i)); {
		case err == nil:
			taken++
		case !errors.Is(err, ErrNoMoney):
			t.Fatal(err)
		}
		if limit := sim.Money(taken) * -q.Profit; limit > sim.Overdraft || err == nil && taken <= i && limit-q.Profit <= sim.Overdraft {
			t.Errorf("%d trucks have left, and will lose %d", taken, limit)
		}
	}
	// A next load counts, too, also of a truck that has left already.
	far := w.offer("berlin", "kiel", 600*sim.Euro, 9*day, 20*day)
	if err := w.Book(t.Context(), w.ours, 1, far, key(9)); !errors.Is(err, ErrNoMoney) {
		t.Errorf("one more loss as a next load: %v, want ErrNoMoney", err)
	}
	w.earn(1_000 * sim.Euro)
	if err := w.Book(t.Context(), w.ours, 1, far, key(9)); err != nil {
		t.Errorf("the same with money: %v", err)
	}
	again := w.offer("berlin", "kiel", 600*sim.Euro, 9*day, 20*day)
	if err := w.Book(t.Context(), w.ours, 1, again, key(10)); !errors.Is(err, ErrNoMoney) {
		t.Errorf("after a booked loss: %v, want ErrNoMoney", err)
	}
}

func TestVansStayInTheirCity(t *testing.T) {
	w := newVanWorld(t)
	w.quiet()
	w.has(w.ours, "van", "berlin")
	id := w.errand(w.main("berlin"), w.atlas["berlin"].places[1].ID, 90*sim.Euro, day, 2*day)
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 2, FreightID: id}); !errors.Is(err, ErrFreightElsewhere) {
		t.Errorf("a van for a load in another city: %v, want ErrFreightElsewhere", err)
	}
}

func TestAdminMovesATruckWithTwoNextLoads(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA)
	first, second := w.offer("hamburg", "kiel", 1_000*sim.Euro, 20*day, 30*day), w.offer("kiel", "berlin", 1_100*sim.Euro, 20*day, 30*day)
	w.book(first, keyB)
	w.book(second, keyC)
	cash := w.cash()
	was := w.move("dresden")
	if was.Next == nil || was.Next.FreightID != first || was.AfterNext == nil || was.AfterNext.FreightID != second {
		t.Errorf("the log says %+v", was)
	}
	w.wantIn("dresden")
	if !w.onMarket(first) || !w.onMarket(second) || w.cash() != cash || w.count(`SELECT count(*) FROM booking WHERE state = 'waiting'`) != 0 {
		t.Error("both loads must be back on the market, and the player pays nothing")
	}
}
