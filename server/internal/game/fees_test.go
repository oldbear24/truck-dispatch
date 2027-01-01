package game

import (
	"errors"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (f Fees) String() string {
	var list []string
	for _, l := range f.Loads {
		list = append(list, fmt.Sprintf("%s %d", l.Why, l.Fee/sim.Euro))
	}
	if f.FallsAt != nil {
		list = append(list, "until "+time.UnixMilli(*f.FallsAt).UTC().Format("2 15:04"))
		if *f.FallsTo != sim.CancelFee {
			list = append(list, fmt.Sprint("then ", *f.FallsTo))
		}
	}
	return strings.Join(list, ", ")
}

func (w *world) nextOf(truck int64) *NextView {
	w.t.Helper()
	list, err := w.Trucks(w.t.Context(), w.ours, truck)
	must(w.t, err)
	return list[0].Next
}

// The first time that a company gives loads back in a real day costs less than all further times,
// whatever truck has them. Loads that go back together count as one time. Each time begins the day
// again.
func TestGivingBackMoreCostsMore(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	other := w.has(w.ours, "bozena", "prague")
	load := func(from, to string) int64 { return w.offer(from, to, 1_000*sim.Euro, 40*day, 40*day) }
	keys := 0
	book := func(truck int64, from string, to ...string) {
		t.Helper()
		for _, city := range to {
			keys++
			must(t, w.Book(ctx, w.ours, truck, load(from, city), key(4_000+keys)))
			from = city
		}
	}
	for _, truck := range []int64{1, other} { // for a long time
		must(t, w.Dispatch(ctx, w.ours, Order{TruckID: truck, To: "hamburg"}, key(5_000+int(truck))))
	}
	w.exec(`UPDATE trip SET arrives_at = arrives_at + interval '20 days'`)
	w.exec(`UPDATE trip_segment SET ends_at = ends_at + interval '20 days' WHERE (trip_id, seq) IN (SELECT trip_id, max(seq) FROM trip_segment GROUP BY trip_id)`)
	book(1, "hamburg", "kiel", "berlin", "prague")
	book(other, "hamburg", "kiel")
	prices := func(want, wantOther string) {
		t.Helper()
		one, two := "", ""
		if n := w.nextOf(1); n != nil {
			one = n.Fees.String()
			if n.CancelFee != n.Fees.sum {
				t.Errorf("the price is %d and not %d", n.CancelFee, n.Fees.sum)
			}
		}
		if n := w.nextOf(other); n != nil {
			two = n.Fees.String()
		}
		if one != want || two != wantOther {
			t.Errorf("the prices are %q and %q, want %q and %q", one, two, want, wantOther)
		}
	}
	gives := func(truck, freight int64, fee sim.Money) {
		t.Helper()
		cash := w.cash()
		if err := w.Cancel(ctx, w.ours, truck, freight, fee+1); !errors.Is(err, ErrFee) || w.cash() != cash {
			t.Errorf("another price: %v", err)
		}
		must(t, w.Cancel(ctx, w.ours, truck, freight, fee))
		if w.cash() != cash-fee {
			t.Errorf("it has cost %d, want %d", cash-w.cash(), fee)
		}
	}
	prices("first 50, first 50, first 50", "first 50")
	gives(1, w.truck().Steps[2].FreightID, 50*sim.Euro) // on the 4th at noon
	prices("later 75, later 75, until 5 12:00", "later 75, until 5 12:00")

	w.clock.advance(23 * time.Hour)
	gives(1, w.truck().Steps[1].FreightID, 75*sim.Euro) // the day begins again
	prices("later 75, until 6 11:00", "later 75, until 6 11:00")
	var told []int64
	w.OnNextChange = func(company, truck int64) {
		if company == w.ours {
			told = append(told, truck)
		}
	}
	w.clock.advance(24*time.Hour - time.Millisecond)
	w.events()
	prices("later 75, until 6 11:00", "later 75, until 6 11:00")
	told = nil
	w.clock.advance(time.Millisecond)
	w.events()
	prices("first 50", "first 50")
	if slices.Sort(told); !slices.Equal(slices.Compact(told), []int64{1, other}) {
		t.Errorf("the page hears of the new price for the trucks %v", told)
	}
	gives(1, w.nextOf(1).FreightID, 50*sim.Euro)
	prices("", "later 75, until 7 11:00")

	// Loads from an older version keep their price, and count for the others.
	w.clock.advance(25 * time.Hour)
	book(1, "hamburg", "kiel", "berlin", "prague")
	w.exec(`UPDATE freight SET old_fee = true WHERE id IN (SELECT freight_id FROM booking WHERE state = 'waiting' AND truck_id = 1 AND seq < 3)`)
	prices("old 50, old 50, first 50", "first 50")
	w.exec(`UPDATE booking SET fee = 0 WHERE state = 'waiting' AND truck_id = 1 AND seq = 1`) // from before there was a fee
	prices("old 0, old 50, first 50", "first 50")
	gives(1, w.nextOf(1).FreightID, 100*sim.Euro)
	prices("", "later 75, until 8 12:00")

	// Three with one click, the first time and soon after another one.
	w.clock.advance(24 * time.Hour)
	w.events()
	book(1, "hamburg", "kiel", "berlin", "prague")
	gives(1, w.nextOf(1).FreightID, 150*sim.Euro)
	book(1, "hamburg", "kiel", "berlin", "prague")
	prices("later 75, later 75, later 75, until 9 12:00", "later 75, until 9 12:00")
	w.exec(`UPDATE freight SET old_fee = true WHERE id IN (SELECT freight_id FROM booking WHERE state = 'waiting' AND truck_id = 1 AND seq = 2)`)
	prices("later 75, old 50, later 75, until 9 12:00", "later 75, until 9 12:00")
	w.exec(`UPDATE freight SET old_fee = false`)
	gives(1, w.nextOf(1).FreightID, 225*sim.Euro)
	if n := w.count(`SELECT count(*) FROM freight WHERE old_fee AND company_id IS NOT NULL`); n != 0 {
		t.Errorf("%d loads are old and nobody has them", n)
	}
	w.wantBooksInOrder()
}

// A trip that ends before its load costs the same as giving a load back, together with its next
// loads.
func TestStoppingFollowsTheFee(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	w.has(w.ours, "bozena", "hamburg")
	w.has(w.ours, "bozena", "kiel")
	first, second := w.offer("hamburg", "kiel", 2_000*sim.Euro, 9*day, 20*day), w.offer("kiel", "berlin", 2_000*sim.Euro, 9*day, 20*day)
	must(t, w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: first}, keyA))
	w.book(second, keyB)
	price := func(want string, load, next sim.Money) {
		t.Helper()
		q := w.stopQuote()
		if c := q.Choices[0]; c.Fees.String() != want || c.Parts != (StopParts{load, next, 0}) || c.Price != load+next {
			t.Errorf("stopping costs %+v, want %s", c, want)
		}
	}
	price("first 50, first 50", 50*sim.Euro, 50*sim.Euro)
	w.exec(`UPDATE company SET gave_back_at = $2 WHERE id = $1`, w.ours, w.clock.now().Add(-time.Hour))
	price("later 75, later 75, until 5 11:00", 75*sim.Euro, 75*sim.Euro)
	w.exec(`UPDATE freight SET old_fee = true WHERE id = $1`, first)
	price("old 50, later 75, until 5 11:00", 50*sim.Euro, 75*sim.Euro)
	cash := w.cash()
	w.stop(stopHere, 1)
	if w.cash() != cash-125*sim.Euro || !w.onMarket(first) || !w.onMarket(second) {
		t.Errorf("it has cost %d", cash-w.cash())
	}
}

// Two trucks at the same moment cannot both have the first load.
func TestTwoTrucksGiveBackAtTheSameMoment(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	other := w.has(w.ours, "bozena", "prague")
	var loads []int64
	for i, truck := range []int64{1, other} {
		must(t, w.Dispatch(ctx, w.ours, Order{TruckID: truck, To: "hamburg"}, key(5_000+i)))
		loads = append(loads, w.offer("hamburg", "kiel", 1_000*sim.Euro, 9*day, 9*day))
		must(t, w.Book(ctx, w.ours, truck, loads[i], key(5_100+i)))
	}
	cash := w.cash()
	ends := make(chan error, 2)
	must(t, pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
		must(t, holdCompany(ctx, tx, w.ours))
		for i, truck := range []int64{1, other} {
			go func() { ends <- w.Cancel(ctx, w.ours, truck, loads[i], sim.CancelFee) }()
			w.untilSomebodyWaits(i + 1)
		}
		return nil
	}))
	if a, b := <-ends, <-ends; (a == nil) == (b == nil) || !errors.Is(errors.Join(a, b), ErrFee) || w.cash() != cash-sim.CancelFee {
		t.Errorf("%v and %v, and it has cost %d", a, b, cash-w.cash())
	}
}

// Everything that a company of version 0.20.1 had taken before the update keeps its 50 EUR,
// however much goes back and when.
func TestOldLoadsKeepTheirFee(t *testing.T) {
	t.Parallel()
	w := fromVersion0201(t)
	ctx, loads := t.Context(), 0
	for _, company := range []int64{w.ours, w.rival} {
		list, err := w.Trucks(ctx, company)
		must(t, err)
		for _, k := range list {
			if k.CompanyID != company {
				continue
			}
			for i, s := range k.Steps {
				want := strings.TrimSuffix(strings.Repeat("old 50, ", len(k.Steps)-i), ", ")
				if s.Fees.String() != want || s.CancelFee != sim.CancelFee*sim.Money(len(k.Steps)-i) {
					t.Errorf("truck %d, step %d: %s, want %s", k.ID, i, s.Fees, want)
				}
			}
			if len(k.Steps) == 0 {
				continue
			}
			before, err := balance(ctx, w.db, company)
			must(t, err)
			must(t, w.Cancel(ctx, company, k.ID, k.Steps[0].FreightID, k.Steps[0].CancelFee))
			after, err := balance(ctx, w.db, company)
			must(t, err)
			if loads += len(k.Steps); before-after != sim.CancelFee*sim.Money(len(k.Steps)) {
				t.Errorf("truck %d has paid %d for %d loads", k.ID, before-after, len(k.Steps))
			}
		}
	}
	if t.Logf("%d loads went back", loads); loads < 10 {
		t.Error("this world has too few of them")
	}
}
