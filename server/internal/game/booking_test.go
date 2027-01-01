package game

import (
	"errors"
	"fmt"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const day = 24 * time.Hour

// next is an order for a load after the current trip of our truck.
func next(freightID int64) Order { return Order{TruckID: 1, FreightID: freightID, Next: true} }

func (w *world) book(freightID int64, key string) {
	w.t.Helper()
	if err := w.Book(w.t.Context(), w.ours, 1, freightID, key); err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) quote(o Order) Quote {
	w.t.Helper()
	q, err := w.Quote(w.t.Context(), w.ours, o)
	if err != nil {
		w.t.Fatal(err)
	}
	return q
}

// giveBack cancels the first next load of a truck, for the fee that its company
// can see.
func (w *world) giveBack(company, truck int64) error {
	var load NextView
	if list, err := w.Trucks(w.t.Context(), company, truck); err != nil {
		return err
	} else if len(list) == 1 && list[0].Next != nil {
		load = *list[0].Next
	}
	return w.Cancel(w.t.Context(), company, truck, load.FreightID, load.CancelFee)
}

// arrive moves the clock to the end of our truck's current trip.
func (w *world) arrive() {
	w.t.Helper()
	w.clock.advance(time.UnixMilli(w.truck().Trip.ArrivesAt).Sub(w.clock.now()))
	if _, err := w.ProcessDue(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
}

// onMarket reports whether an offer is open, also if we cannot see it.
func (w *world) onMarket(freightID int64) (open bool) {
	w.t.Helper()
	if err := w.db.QueryRow(w.t.Context(), `SELECT EXISTS (SELECT FROM freight WHERE id = $1 AND company_id IS NULL AND expires_at > $2)`,
		freightID, w.clock.now()).Scan(&open); err != nil {
		w.t.Fatal(err)
	}
	return open
}

func (w *world) wantTrip(to string) {
	w.t.Helper()
	if k := w.truck(); k.Trip == nil || k.Trip.To != to {
		w.t.Fatalf("truck = %+v, want it on the way to %s", k, to)
	}
}

func TestNextLoadGoesAsQuoted(t *testing.T) {
	const odd = 17*time.Second + 123*time.Millisecond // does not divide evenly
	for _, tc := range []struct {
		name          string
		first, second time.Duration // driving time
		dueIn         time.Duration
		late          bool
		stages        string // a rested driver would do without the first break or rest
	}{
		{"short trips on one day", 2*time.Hour + odd, 3*time.Hour + odd, 5 * day, false, "load drive break drive unload"},
		{"the first break comes early", 4*time.Hour + odd, 4*time.Hour + odd, 5 * day, false, "load drive break drive unload"},
		{"the driver has to rest first", drive, drive, 5 * day, false, "load rest drive break drive break drive unload"},
		{"late", drive + odd, drive + odd, 30 * time.Hour, true, "load rest drive break drive break drive unload"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t)
			w.exec(`DELETE FROM route_cache`)
			w.router = fakeRouter{drive: tc.first}
			w.dispatch(keyA)
			first := w.truck().Trip
			w.clock.advance(20 * time.Minute)
			w.router = fakeRouter{drive: tc.second}

			id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 10*time.Hour, tc.dueIn)
			// The straight roads of fakeRouter can pass a real rest area by chance.
			// Here, the driver may stop everywhere.
			w.quote(next(id))
			w.exec(`UPDATE route_cache SET stops = NULL`)
			q := w.quote(next(id))
			if q.From != "hamburg" || q.To != "kiel" || q.DepartsAt != first.ArrivesAt || (q.Penalty > 0) != tc.late {
				t.Errorf("quote = %+v, want it to start on arrival %d", q, first.ArrivesAt)
			}
			var stages []string
			for _, s := range q.Segments {
				stages = append(stages, s.Kind)
			}
			if got := strings.Join(stages, " "); got != tc.stages {
				t.Errorf("stages = %s, want %s after the hours of the first trip", got, tc.stages)
			}
			if !w.onMarket(id) || w.truck().Next != nil {
				t.Fatal("a quote must not change the world")
			}
			w.book(id, keyB)
			w.clock.advance(5 * time.Minute) // the preview must not depend on when somebody looks
			if k := w.truck(); k.Next == nil || k.AfterNext != nil || k.Trip.ID != first.ID {
				t.Fatalf("truck = %+v, want the first trip and a next load", k)
			} else if want := (NextView{Step: keyB, Kind: StepLoad, OpensMarket: true, Time: k.Next.Time, FreightID: id, From: "hamburg", To: "kiel", Legs: q.Legs, Cargo: "steel", Tonnes: 24, Meters: q.Meters,
				Reward: 1_000 * sim.Euro, Income: q.Income, Costs: q.Costs, Profit: q.Profit, DueAt: k.Next.DueAt,
				DepartsAt: q.DepartsAt, ArrivesAt: q.ArrivesAt, Segments: q.Segments, Detours: q.Detours, CancelFee: sim.CancelFee, Fees: k.Next.Fees, Behind: q.Behind, Fuel: &q.Fuel.FuelView}); !reflect.DeepEqual(*k.Next, want) {
				t.Errorf("next = %+v, want %+v", *k.Next, want)
			} else if x := k.Next.Time; x.SpareMs != k.Next.DueAt-q.ArrivesAt || (x.Reason != nil) != tc.late {
				t.Errorf("the time to spare is %+v, late is %v", x, tc.late)
			}

			w.arrive()
			k := w.truck()
			if k.Trip == nil || k.Next != nil {
				t.Fatalf("truck = %+v, want it on the next trip", k)
			}
			if k.Trip.DepartedAt != q.DepartsAt || k.Trip.ArrivesAt != q.ArrivesAt || *k.Trip.Income != q.Income || !reflect.DeepEqual(k.Trip.Segments, q.Segments) {
				t.Errorf("trip = %+v, quoted %+v", k.Trip, q)
			}
			before := w.cash() // after the first trip
			w.arrive()
			w.wantIn("kiel")
			if got := w.cash() - before; got != q.Profit {
				t.Errorf("the next trip earned %d, quoted %d", got, q.Profit)
			}
		})
	}
}

func TestBothTripsCatchUpAfterDowntime(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	firstArrival := w.clock.now().Add(tripTime)
	id := w.offer("hamburg", "kiel", 2_000*sim.Euro, 10*time.Hour, 5*day)
	q := w.quote(next(id))
	w.book(id, keyB)

	// The server is down until the driver of the second trip has loaded.
	loaded := time.UnixMilli(q.Segments[0].EndsAt)
	w.clock.advance(loaded.Add(time.Minute).Sub(w.clock.now()))
	w.start(w.db)
	w.process(6)
	if k := w.truck(); k.Trip == nil || k.Trip.To != "kiel" || k.Trip.DepartedAt != firstArrival.UnixMilli() {
		t.Fatalf("truck = %+v, want it on the second trip since %v", k, firstArrival)
	}
	if n := w.count(`SELECT current_seq FROM trip WHERE state = 'active'`); n != 1 {
		t.Errorf("current stage = %d, want 1", n)
	}

	w.clock.advance(10 * day) // and once more until long after the second trip
	w.start(w.db)
	w.process(len(q.Segments) - 1)
	w.wantIn("kiel")
	w.wantBooks(firstArrival, time.UnixMilli(q.ArrivesAt))
}

func TestDowntimeAcrossBothTrips(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	firstArrival := w.clock.now().Add(tripTime)
	id := w.offer("hamburg", "kiel", 2_000*sim.Euro, 10*time.Hour, 5*day)
	q := w.quote(next(id))
	w.book(id, keyB)
	w.clock.advance(10 * day)
	w.start(w.db)
	w.process(5 + len(q.Segments))
	w.wantIn("kiel")
	w.wantBooks(firstArrival, time.UnixMilli(q.ArrivesAt))
	if n := w.count(`SELECT count(*) FROM (SELECT lag(run_at) OVER (ORDER BY id) > run_at AS wrong
		FROM game_event WHERE kind = 'segment_end') e WHERE wrong`); n != 0 {
		t.Errorf("%d stages ended in the wrong order", n)
	}
}

// wantBooks checks the times of an empty first trip and a paid second one.
func (w *world) wantBooks(first, second time.Time) {
	w.t.Helper()
	f, err := w.Finance(w.t.Context(), w.ours)
	if err != nil {
		w.t.Fatal(err)
	}
	var got []string
	for _, b := range slices.Backward(f.Transactions[:3]) {
		got = append(got, fmt.Sprint(b.Kind, " ", *b.To, " ", b.At))
	}
	want := []string{fmt.Sprint("trip_costs hamburg ", first.UnixMilli()), fmt.Sprint("freight kiel ", second.UnixMilli()),
		fmt.Sprint("trip_costs kiel ", second.UnixMilli())}
	if !slices.Equal(got, want) {
		w.t.Errorf("bank statement = %v, want %v", got, want)
	}
	var hoursAt time.Time
	if err := w.db.QueryRow(w.t.Context(), `SELECT d.hours_at FROM truck k JOIN driver d ON d.id = k.driver_id WHERE k.id = 1`).Scan(&hoursAt); err != nil {
		w.t.Fatal(err)
	}
	if !hoursAt.Equal(second) {
		w.t.Errorf("driver has rested since %v, want the planned arrival %v", hoursAt, second)
	}
}

func TestBookedOfferLeavesTheMarket(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*time.Hour, 5*day) // expires long before the arrival
	w.book(id, keyB)
	if w.onMarket(id) {
		t.Error("a booked offer must leave the market")
	}
	if cash := w.cash(); cash != sim.StartCapital {
		t.Errorf("balance %d, a booking must cost nothing", cash)
	}
	w.park(2, "hamburg")
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: id}, keyB); !errors.Is(err, ErrFreightGone) {
		t.Errorf("another company takes a booked offer: %v, want ErrFreightGone", err)
	}
	w.clock.advance(time.Hour)
	w.process(0) // the market has cleared expired offers
	w.arrive()
	w.wantTrip("kiel")
}

func TestOfferMustBeOpenToBook(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, time.Hour, 5*day)
	w.quote(next(id))
	w.clock.advance(time.Hour / 4)
	if err := w.Book(t.Context(), w.ours, 1, id, keyB); !errors.Is(err, ErrFreightGone) {
		t.Errorf("booking an expired offer: %v, want ErrFreightGone", err)
	}
	if w.truck().Next != nil {
		t.Error("the truck must not get an expired offer")
	}
}

func TestLoadsThatCannotBeNext(t *testing.T) {
	w := newWorld(t)
	good := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	quote := func(o Order, want error) {
		t.Helper()
		if _, err := w.Quote(t.Context(), w.ours, o); !errors.Is(err, want) {
			t.Errorf("quote for %+v: %v, want %v", o, err, want)
		}
	}
	book := func(id int64, want error) {
		t.Helper()
		if err := w.Book(t.Context(), w.ours, 1, id, "00000000-0000-4000-8000-0000000000ff"); !errors.Is(err, want) {
			t.Errorf("booking of %d: %v, want %v", id, err, want)
		}
	}
	quote(next(w.offer("prague", "kiel", 1_000*sim.Euro, 2*day, 5*day)), ErrNotOnTrip)

	w.dispatch(keyA)
	quote(Order{TruckID: 1, To: "kiel", Next: true}, nil) // an empty drive is only for a draft, but it has a quote
	book(0, Invalid("only a load or an empty drive to a city can be booked ahead"))
	fromPrague := w.offer("prague", "kiel", 1_000*sim.Euro, 2*day, 5*day) // where the trip started
	quote(next(fromPrague), ErrFreightGone)
	book(fromPrague, ErrFreightGone)
	quote(next(999_999), ErrFreightGone)
	book(999_999, ErrFreightGone)
	quote(Order{TruckID: 1, FreightID: good}, ErrBusy) // without next
	if err := w.Dispatch(t.Context(), w.ours, next(good), keyB); !errors.As(err, new(Invalid)) {
		t.Errorf("sending a next load: %v, want it refused", err)
	}

	w.book(good, keyB)
	w.book(w.offer("kiel", "berlin", 1_000*sim.Euro, 2*day, 5*day), "00000000-0000-4000-8000-00000000000c")
	third := w.offer("berlin", "dresden", 1_000*sim.Euro, 2*day, 5*day)
	w.book(third, keyD)
	fourth := w.offer("berlin", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	quote(next(fourth), ErrNextBooked)
	book(fourth, ErrNextBooked)
	if !w.onMarket(fourth) || !w.onMarket(fromPrague) {
		t.Error("a refused booking must leave the offer on the market")
	}
}

func TestSameKeyBooksOnce(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	var wg sync.WaitGroup
	errs := make([]error, 8)
	for i := range errs {
		wg.Go(func() { errs[i] = w.Book(t.Context(), w.ours, 1, id, keyB) })
	}
	wg.Wait()
	if err := errors.Join(errs...); err != nil {
		t.Errorf("repeating a request must succeed: %v", err)
	}
	if n := w.count(`SELECT count(*) FROM booking`); n != 1 {
		t.Errorf("%d bookings, want 1", n)
	}

	other := w.offer("hamburg", "berlin", 1_000*sim.Euro, 2*day, 5*day)
	if err := w.Book(t.Context(), w.ours, 1, other, keyB); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("key reused for another load: %v, want ErrKeyUsed", err)
	}
	if err := w.Book(t.Context(), w.rival, 2, id, keyB); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("key reused by another company: %v, want ErrKeyUsed", err)
	}

	w.arrive()
	w.book(id, keyB) // the booking has become a trip
	w.wantTrip("kiel")
	w.arrive()
	w.book(id, keyB) // and the trip is over
	w.wantIn("kiel")
	if n := w.count(`SELECT count(*) FROM trip`); n != 2 {
		t.Errorf("%d trips, want 2", n)
	}
}

func TestSameKeyDoesNotUndoACancellation(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	w.book(id, keyB)
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.book(id, keyB) // a late repetition
	if w.truck().Next != nil || !w.onMarket(id) {
		t.Error("the load must stay cancelled")
	}
}

func TestTwoCompaniesBookOneOffer(t *testing.T) {
	w := newWorld(t)
	for i, company := range []int64{w.ours, w.rival} {
		if err := w.Dispatch(t.Context(), company, Order{TruckID: int64(i + 1), To: "berlin"}, fmt.Sprintf("00000000-0000-4000-8000-%012d", i)); err != nil {
			t.Fatal(err)
		}
	}
	id := w.offer("berlin", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Go(func() { errs[0] = w.Book(t.Context(), w.ours, 1, id, keyA) })
	wg.Go(func() { errs[1] = w.Book(t.Context(), w.rival, 2, id, keyB) })
	wg.Wait()
	if (errs[0] == nil) == (errs[1] == nil) || !errors.Is(errors.Join(errs...), ErrFreightGone) {
		t.Errorf("errors = %v, want one success and one ErrFreightGone", errs)
	}
	if n := w.count(`SELECT count(*) FROM booking b JOIN truck k ON k.id = b.truck_id JOIN freight f ON f.id = b.freight_id
		WHERE f.company_id = k.company_id`); n != 1 || w.count(`SELECT count(*) FROM booking`) != 1 {
		t.Errorf("%d valid bookings, want exactly the winner's", n)
	}
}

func TestTwoBookingsForOneTruck(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	var ids [6]int64
	for i := range ids {
		ids[i] = w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	}
	var wg sync.WaitGroup
	var errs [len(ids)]error
	for i, id := range ids {
		wg.Go(func() { errs[i] = w.Book(t.Context(), w.ours, 1, id, fmt.Sprintf("00000000-0000-4000-8000-%012d", i)) })
	}
	wg.Wait()
	booked := 0
	for i, err := range errs {
		if err == nil {
			booked++
		} else if !errors.Is(err, ErrNextBooked) && !errors.Is(err, ErrNewPlan) {
			t.Errorf("unexpected error: %v", err)
		}
		if (err == nil) == w.onMarket(ids[i]) {
			t.Errorf("offer %d: booking = %v, on the market = %v", i, err, w.onMarket(ids[i]))
		}
	}
	// Who has seen the plan before the first booking may be told to look again.
	if booked < 1 || booked > sim.NextLoads || w.count(`SELECT count(DISTINCT seq) FROM booking WHERE state = 'waiting'`) != booked {
		t.Errorf("%d bookings succeeded, want at most %d, one after the other", booked, sim.NextLoads)
	}
}

func TestBookingAfterTheArrivalStartsAtOnce(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	elsewhere := w.offer("berlin", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	w.quote(next(id))
	w.arrive()
	w.clock.advance(time.Minute)
	var changed []int64
	w.OnTruckChange = func(truck int64) { changed = append(changed, truck) }

	if err := w.Book(t.Context(), w.ours, 1, elsewhere, keyB); !errors.Is(err, ErrFreightGone) {
		t.Errorf("load in another city: %v, want ErrFreightGone", err)
	}
	w.book(id, keyB)
	w.book(id, keyB)
	if trip := w.truck().Trip; trip == nil || trip.To != "kiel" || trip.DepartedAt != w.clock.now().UnixMilli() || w.truck().Next != nil {
		t.Errorf("trip = %+v, want it to start now", trip)
	}
	if n := w.count(`SELECT count(*) FROM trip`); n != 2 || !slices.Equal(changed, []int64{1}) {
		t.Errorf("%d trips and changes of %v, want 2 trips and one change", n, changed)
	}
	if err := w.giveBack(w.ours, 1); !errors.Is(err, ErrNoNext) {
		t.Errorf("cancelling a started trip: %v, want ErrNoNext", err)
	}
	w.arrive()
	w.wantIn("kiel")
}

// The server is behind: the truck has arrived, but that is not recorded yet.
// Nobody may gain or lose by it.
func TestOverdueArrival(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	w.clock.advance(tripTime + 2*time.Hour)
	booked := w.clock.now()
	q := w.quote(next(id))
	w.book(id, keyB)
	if err := w.giveBack(w.ours, 1); !errors.Is(err, ErrNoNext) {
		t.Errorf("cancelling a load that should be on the road: %v, want ErrNoNext", err)
	}
	w.clock.advance(time.Minute)
	w.process(5)
	if trip := w.truck().Trip; trip == nil || trip.DepartedAt != booked.UnixMilli() || trip.ArrivesAt != q.ArrivesAt {
		t.Errorf("trip = %+v, want it to start when it was booked, as quoted: %+v", trip, q)
	}
}

func TestCancel(t *testing.T) {
	w := newWorld(t)
	cancel := func(want error) {
		t.Helper()
		if err := w.giveBack(w.ours, 1); !errors.Is(err, want) {
			t.Errorf("cancel: %v, want %v", err, want)
		}
	}
	cancel(ErrNoNext) // the truck stands still
	w.dispatch(keyA)
	cancel(ErrNoNext) // no next load yet

	open := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	w.book(open, keyB)
	cancel(nil)
	if !w.onMarket(open) || w.truck().Next != nil {
		t.Error("an open offer must go back to the market")
	}
	cancel(ErrNoNext) // twice

	short := w.offer("hamburg", "berlin", 1_000*sim.Euro, time.Hour, 5*day)
	w.book(short, "00000000-0000-4000-8000-00000000000c")
	w.clock.advance(time.Hour / 4)
	cancel(nil)
	if n := w.count(fmt.Sprint(`SELECT count(*) FROM freight WHERE id = `, short)); n != 0 || w.truck().Next != nil {
		t.Error("an expired offer must disappear")
	}

	w.arrive()
	w.wantIn("hamburg") // nothing starts
	if got := w.count(`SELECT count(*) FROM money_transaction WHERE company_id = 1`); got != 4 {
		t.Errorf("%d money transactions, want the capital, the trip and the fees for both loads", got)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: open}, keyB); err != nil {
		t.Errorf("a cancelled offer can be taken again: %v", err)
	}
}

func TestCancelledOfferExpiresLikeOthers(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 5*time.Hour, 5*day)
	w.book(id, keyB)
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	w.clock.advance(6 * time.Hour / 4)
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT count(*) FROM booking`) + w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) +
		w.count(fmt.Sprint(`SELECT count(*) FROM freight WHERE id = `, id)); n != 0 {
		t.Error("the market must be able to clear an offer that was booked once")
	}
	if err := w.Book(t.Context(), w.ours, 1, id, keyB); !errors.Is(err, ErrFreightGone) {
		t.Errorf("a very late repetition: %v, want ErrFreightGone", err)
	}
}

// during runs second while the transaction of first is still open, and commits
// once second waits for it.
func (w *world) during(first func(tx pgx.Tx) error, second func() error) error {
	w.t.Helper()
	tx, err := w.db.Begin(w.t.Context())
	if err != nil {
		w.t.Fatal(err)
	}
	defer tx.Rollback(w.t.Context())
	if err := first(tx); err != nil {
		w.t.Fatal(err)
	}
	done := make(chan error, 1)
	go func() { done <- second() }()
	for range 1000 {
		if w.count(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) > 0 {
			if err := tx.Commit(w.t.Context()); err != nil {
				w.t.Fatal(err)
			}
			return <-done
		}
		time.Sleep(10 * time.Millisecond)
	}
	w.t.Fatal("the second command did not wait for the first")
	return nil
}

// almostThere sends our truck to Hamburg, where a load waits, and stops the
// clock a moment before the arrival.
func (w *world) almostThere() (freightID int64) {
	w.dispatch(keyA)
	freightID = w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	w.clock.advance(tripTime - time.Millisecond)
	w.process(4)
	return freightID
}

func (w *world) lastStage(tx pgx.Tx) error {
	w.clock.advance(time.Millisecond)
	_, err := w.endSegment(w.t.Context(), tx, segmentEndPayload{1, 4})
	return err
}

func (w *world) processDue() error {
	_, err := w.ProcessDue(w.t.Context())
	return err
}

func TestCancelJustBeforeTheArrival(t *testing.T) {
	w := newWorld(t)
	id := w.almostThere()
	w.book(id, keyB)
	if err := w.during(func(tx pgx.Tx) error {
		defer w.clock.advance(time.Millisecond)
		return w.cancel(t.Context(), tx, w.ours, 1, sim.CancelFee, func(booked) bool { return true })
	}, w.processDue); err != nil {
		t.Fatal(err)
	}
	w.wantIn("hamburg")
	if !w.onMarket(id) || w.count(`SELECT count(*) FROM trip`) != 1 {
		t.Error("the cancelled load must be on the market and not on the road")
	}
}

func TestCancelDuringTheArrival(t *testing.T) {
	w := newWorld(t)
	w.book(w.almostThere(), keyB)
	if err := w.during(w.lastStage, func() error { return w.giveBack(w.ours, 1) }); !errors.Is(err, ErrNoNext) {
		t.Errorf("cancel: %v, want ErrNoNext", err)
	}
	w.wantTrip("kiel")
}

func TestBookingJustBeforeTheArrival(t *testing.T) {
	w := newWorld(t)
	id := w.almostThere()
	if err := w.during(func(tx pgx.Tx) error {
		defer w.clock.advance(time.Millisecond)
		p, err := w.prepare(t.Context(), w.ours, next(id))
		if err == nil {
			_, err = w.reserve(t.Context(), tx, w.ours, next(id), p, keyB)
		}
		return err
	}, w.processDue); err != nil {
		t.Fatal(err)
	}
	w.wantTrip("kiel")
}

func TestBookingDuringTheArrival(t *testing.T) {
	w := newWorld(t)
	id := w.almostThere()
	if err := w.during(w.lastStage, func() error { return w.Book(t.Context(), w.ours, 1, id, keyB) }); err != nil {
		t.Errorf("booking: %v, want the trip to start at once", err)
	}
	w.wantTrip("kiel")
}

// The truck can also arrive when everything is checked and only the last
// transaction is missing.
func TestLastStepOfABookingDuringTheArrival(t *testing.T) {
	w := newWorld(t)
	id := w.almostThere()
	p, err := w.prepare(t.Context(), w.ours, next(id))
	if err != nil {
		t.Fatal(err)
	}
	if err := w.during(w.lastStage, func() error {
		return pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
			_, err := w.reserve(t.Context(), tx, w.ours, next(id), p, keyB)
			return err
		})
	}); err != nil {
		t.Errorf("booking: %v, want the trip to start at once", err)
	}
	w.wantTrip("kiel")
}

// The same without help, many times: whoever wins, the result makes sense.
func TestCancelAndArrivalRace(t *testing.T) {
	w := newWorld(t)
	from, to := "prague", "hamburg"
	for i := range 20 {
		key := func(n int) string { return fmt.Sprintf("00000000-0000-4000-8000-%012d", 10*i+n) }
		if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer(from, to, 1_000*sim.Euro, day, 5*day)}, key(0)); err != nil {
			t.Fatal(err)
		}
		id := w.offer(to, from, 1_000*sim.Euro, 20*day, 25*day)
		w.book(id, key(1))
		w.clock.advance(time.UnixMilli(w.truck().Trip.ArrivesAt).Sub(w.clock.now()) - time.Millisecond)
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		var wg sync.WaitGroup
		var cancelled error
		wg.Go(func() { cancelled = w.giveBack(w.ours, 1) })
		wg.Go(func() {
			time.Sleep(time.Duration(i/4) * time.Millisecond) // so that each wins sometimes
			w.clock.advance(time.Millisecond)
			if err := w.processDue(); err != nil {
				t.Error(err)
			}
		})
		wg.Wait()
		switch {
		case cancelled == nil:
			w.wantIn(to)
			if !w.onMarket(id) {
				t.Fatal("the cancelled load is lost")
			}
			from, to = to, from
		case errors.Is(cancelled, ErrNoNext):
			w.wantTrip(from)
			w.arrive()
			w.wantIn(from)
		default:
			t.Fatal(cancelled)
		}
	}
}

func TestNextLoadIsPrivate(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	id := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	var told [][2]int64
	w.OnNextChange = func(company, truck int64) { told = append(told, [2]int64{company, truck}) }
	w.OnTruckChange = func(int64) { t.Error("everybody hears about a booking") }

	if _, err := w.Quote(t.Context(), w.rival, next(id)); !errors.Is(err, ErrNotFound) {
		t.Errorf("quote for a foreign truck: %v, want ErrNotFound", err)
	}
	if err := w.Book(t.Context(), w.rival, 1, id, keyA); !errors.Is(err, ErrNotFound) {
		t.Errorf("booking for a foreign truck: %v, want ErrNotFound", err)
	}
	w.book(id, keyB)
	if err := w.giveBack(w.rival, 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("cancelling for a foreign truck: %v, want ErrNotFound", err)
	}
	if seen, err := w.Trucks(t.Context(), w.rival); err != nil || len(seen) != 2 || seen[0].Next != nil {
		t.Errorf("a rival sees %+v, %v", seen, err)
	}
	if w.truck().Next == nil {
		t.Error("the owner must see the next load")
	}
	if err := w.giveBack(w.ours, 1); err != nil {
		t.Fatal(err)
	}
	if want := [][2]int64{{w.ours, 1}, {w.ours, 1}}; !slices.Equal(told, want) {
		t.Errorf("told %v, want %v for booking and cancelling", told, want)
	}
}

func TestEventsOfBothTripsCanRepeat(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.book(w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day), keyB)
	w.arrive()
	again := `UPDATE game_event SET done_at = NULL WHERE kind = 'segment_end'`
	if _, err := w.db.Exec(t.Context(), again); err != nil {
		t.Fatal(err)
	}
	w.process(5) // the first trip only, the second has just begun
	w.wantTrip("kiel")
	w.arrive()
	cash, trips := w.cash(), w.count(`SELECT count(*) FROM trip`)
	if _, err := w.db.Exec(t.Context(), again); err != nil {
		t.Fatal(err)
	}
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantIn("kiel")
	if w.cash() != cash || w.count(`SELECT count(*) FROM trip`) != trips || trips != 2 {
		t.Errorf("repeated events changed something: balance %d, was %d, %d trips", w.cash(), cash, trips)
	}
}

// Once a truck has a next load, its arrival must not depend on anything that
// can be out of order, such as the routing engine.
func TestNextLoadStartsWithoutRouting(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.book(w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day), keyB)
	w.router = nil
	if _, err := w.db.Exec(t.Context(), `UPDATE route_cache SET vehicle_class = 'older map'; DELETE FROM game_event WHERE kind = 'market_tick'`); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	w.wantTrip("kiel")
}
