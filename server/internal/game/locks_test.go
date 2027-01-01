package game

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// whileItWaits begins something in another transaction that has to wait for this one, and
// goes on with this one then. It returns how both have ended.
func (w *world) whileItWaits(first func(tx pgx.Tx) error, other func() error, then func(tx pgx.Tx) error) (this, that error) {
	w.t.Helper()
	ctx, cancel := context.WithTimeout(w.t.Context(), 30*time.Second)
	defer cancel()
	ended := make(chan error, 1)
	this = pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
		if err := first(tx); err != nil {
			return err
		}
		go func() { ended <- other() }()
		for waits := 0; waits == 0; time.Sleep(20 * time.Millisecond) {
			if err := w.db.QueryRow(ctx, `SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`).Scan(&waits); err != nil {
				return err
			}
			select {
			case err := <-ended:
				ended <- err
				return then(tx) // it did not have to wait
			default:
			}
		}
		return then(tx)
	})
	return this, <-ended
}

// A draft locks the tank at home and the markets in the same order as a single load, or two
// trucks could wait for each other for ever.
func TestADraftLocksInTheUsualOrder(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(1, sim.FuelStation, 1)
	w.has(w.ours, "bozena", "hamburg")
	v := w.drafts(aLoad(w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 9*day)), aLoad(w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 9*day)))
	steps, _, err := readDraft(t.Context(), w.db, w.ours, 1)
	must(t, err)
	s, err := w.sketch(t.Context(), w.ours, 1, steps)
	must(t, err)
	single, draft := w.whileItWaits(func(tx pgx.Tx) error { // as in lockTank for another truck that leaves with a load
		_, err := tx.Exec(t.Context(), `SELECT FROM yard WHERE company_id = $1 FOR NO KEY UPDATE`, w.ours)
		return err
	}, func() error {
		return pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
			return w.bookSteps(t.Context(), tx, w.ours, 1, v.Version, s, incomes(v), []string{"prague", "hamburg"})
		})
	}, func(tx pgx.Tx) error { return lockMarket(t.Context(), tx, "prague") })
	if single != nil || draft != nil {
		t.Errorf("the other truck: %v, the draft: %v", single, draft)
	}
	w.wantTrip("hamburg")
}

// Two orders of a company at the same moment: an empty drive of a van, and a load from the same
// city that brings a loss. Up to version 0.20.1, one of them could fail, because each had what the
// other one needed. A third transaction holds the company until both wait.
func TestAVanAndALoadAtTheSameMoment(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	van := w.has(w.ours, "flea", "prague")
	w.has(w.ours, "bozena", "berlin") // so the loads of Berlin are to be seen
	bad := w.offer("berlin", "kiel", 1*sim.Euro, 9*day, 9*day)
	vans, loads := make(chan error, 1), make(chan error, 1)
	must(t, pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
		must(t, holdCompany(ctx, tx, w.ours))
		go func() { vans <- w.Dispatch(ctx, w.ours, Order{TruckID: van, To: "berlin"}, keyA) }()
		w.untilSomebodyWaits(1)
		go func() { loads <- w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: bad}, keyB) }()
		w.untilSomebodyWaits(2)
		return nil
	}))
	if a, b := <-vans, <-loads; a != nil || b != nil {
		t.Errorf("the van: %v, the load: %v", a, b)
	}
	if n := w.count(`SELECT count(*) FROM trip WHERE state = 'active'`); n != 2 {
		t.Errorf("%d trips, want both", n)
	}
}

// The training trip leaves the market when another vehicle arrives. Meanwhile, the player can take it
// with a truck from far away. That one has the load and then wants to know whether the company can
// pay for it, and the arrival has the company already.
func TestTheTrainingTripInTheMomentOfAnArrival(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	van := w.has(w.ours, "flea", "prague")
	training := w.offer("berlin", "kiel", 1*sim.Euro, 9*day, 9*day)
	w.exec(`UPDATE freight SET training_for = $2 WHERE id = $1`, training, w.ours)
	must(t, w.Dispatch(ctx, w.ours, Order{TruckID: van, To: "berlin"}, keyA))
	w.clock.advance(time.UnixMilli(w.vehicle(van).Trip.ArrivesAt).Sub(w.clock.now()))
	takes, arrives := w.whileItWaits(func(tx pgx.Tx) error { // as in take
		if err := lockMarket(ctx, tx, "berlin"); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE freight SET company_id = $2 WHERE id = $1`, training, w.ours)
		return err
	}, func() error { _, err := w.ProcessDue(ctx); return err }, func(tx pgx.Tx) error { return holdCompany(ctx, tx, w.ours) })
	if takes != nil || arrives != nil || w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) != 0 {
		t.Errorf("the load: %v, the arrival: %v", takes, arrives)
	}
	if k := w.vehicle(van); k.Trip != nil {
		t.Errorf("the van = %+v", k)
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE training_for = 1 AND company_id = 1`); n != 1 {
		t.Errorf("the truck has %d training trips, want the one that it took", n)
	}
}

// Two trips of a company begin with the first rest of all at the same moment: one after an arrival,
// which has the letter about it and then wants the company, and one that brings a loss, which has the
// company and then wants to write the same letter.
func TestTheSameLetterFromTwoTrips(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	must(t, w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 9*day)}, keyA))
	must(t, w.Book(ctx, w.ours, 1, w.offer("hamburg", "kiel", 2_000*sim.Euro, 9*day, 20*day), keyB))
	w.exec(`UPDATE trip SET hours_after = $1`, sim.DriverHours{SinceBreak: time.Hour, DrivenToday: 9 * time.Hour, OnShift: 12*time.Hour + 30*time.Minute})
	w.clock.advance(time.UnixMilli(w.truck().Trip.ArrivesAt).Sub(w.clock.now()) - time.Second)
	w.events()
	w.exec(`DELETE FROM letter WHERE id = $1`, story.FirstRest)
	w.clock.advance(time.Second)
	leaves, arrives := w.whileItWaits(func(tx pgx.Tx) error { return holdCompany(ctx, tx, w.ours) }, // as in canAfford
		func() error { _, err := w.ProcessDue(ctx); return err },
		func(tx pgx.Tx) error { return send(ctx, tx, w.ours, story.FirstRest, w.clock.now()) }) // as in depart
	if leaves != nil || arrives != nil || w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) != 0 {
		t.Errorf("the truck that leaves: %v, the one that arrives: %v", leaves, arrives)
	}
	if k := w.truck(); k.Trip == nil || k.Trip.To != "kiel" || k.Trip.Segments[0].Kind != "rest" {
		t.Errorf("the truck that has arrived has the trip %+v, want a rest first", k.Trip)
	}
	if n := w.count(`SELECT count(*) FROM letter WHERE id = '` + story.FirstRest + `'`); n != 1 {
		t.Errorf("%d letters about the first rest", n)
	}
}

// Somebody takes two orders in the moment in which both end, and the clean-up finds the last one first.
func TestTakeOrdersInTheMomentInWhichTheyEnd(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	var ids []int64
	for _, o := range w.air().Offers {
		if o.From == "prague-airport" && len(ids) < 2 {
			ids = append(ids, o.ID)
		}
	}
	slices.Sort(ids)
	now := w.clock.now()
	w.exec(`UPDATE line_order SET expires_at = $2 WHERE id = ANY ($1)`, ids, now.Add(time.Second))
	// PostgreSQL writes a new order where an old one was, so after a while they are in no order on the disk.
	w.exec(`WITH x AS (DELETE FROM line_order WHERE id = $1 RETURNING *) INSERT INTO line_order OVERRIDING SYSTEM VALUE SELECT * FROM x`, ids[0])
	take := func(n int) func(tx pgx.Tx) error {
		return func(tx pgx.Tx) error { return w.takeLineOrder(ctx, tx, w.ours, ids[n], false, now) }
	}
	player, cleanUp := w.whileItWaits(take(0), func() error {
		w.clock.advance(2 * time.Second)
		return pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
			_, err := w.bringLineOffers(ctx, tx, lineOffersPayload{"air", "prague-airport"})
			return err
		})
	}, take(1))
	if !errors.Is(player, ErrOrderGone) || cleanUp != nil {
		t.Errorf("the player: %v, want %v. The clean-up: %v", player, ErrOrderGone, cleanUp)
	}
	if n := w.count(`SELECT count(*) FROM line_order WHERE state = 'taken'`); n != 0 {
		t.Errorf("%d orders are taken, want all or none", n)
	}
}

func (w *world) untilSomebodyWaits(n int) {
	w.t.Helper()
	for i := 0; w.count(`SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock'`) < n; i++ {
		if time.Sleep(20 * time.Millisecond); i == 500 {
			w.t.Errorf("fewer than %d wait", n)
			return
		}
	}
}

// Many drafts and single loads at the same moment, all from the same markets and with the tank at
// home.
func TestDraftsAndLoadsAtTheSameMoment(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(1, sim.FuelStation, 1)
	ctx := t.Context()
	must(t, w.Correct(ctx, w.ours, 900_000*sim.Euro, "for the test", func(pgx.Tx, Company, sim.Money, sim.Money) error { return nil }))
	other := w.has(w.ours, "bozena", "prague")
	w.has(w.ours, "bozena", "hamburg")
	for i := range 25 {
		v := w.drafts(aLoad(w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 9*day)), aLoad(w.offer("hamburg", "prague", 1_000*sim.Euro, 2*day, 9*day)))
		single := w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 9*day)
		var both sync.WaitGroup
		var a, b error
		both.Go(func() { a = w.BookDraft(ctx, w.ours, 1, v.Version, incomes(v), key(2_000+i)) })
		both.Go(func() { b = w.Dispatch(ctx, w.ours, Order{TruckID: other, FreightID: single}, key(3_000+i)) })
		if both.Wait(); a != nil || b != nil {
			t.Fatalf("round %d: the draft: %v, the load: %v", i, a, b)
		}
		w.exec(`UPDATE trip SET state = 'cancelled' WHERE state = 'active'`)
		w.exec(`UPDATE booking SET state = 'cancelled' WHERE state = 'waiting'`)
		w.exec(`UPDATE truck SET city_id = 'prague', place_id = $1 WHERE id IN (1, $2)`, w.main("prague"), other)
	}
}

// An admin moves a truck at the same moment as its company puts it into the museum. Whoever is
// first, nobody may find it in the museum of a city where it does not stand.
func TestAnAdminMovesATruckIntoTheMuseum(t *testing.T) {
	for _, adminIsFirst := range []bool{true, false} {
		t.Run(map[bool]string{true: "admin first", false: "museum first"}[adminIsFirst], func(t *testing.T) {
			w := newWorld(t)
			w.quiet()
			w.stands(1, sim.Museum, 1)
			truck := w.has(w.ours, "bozena", "prague")
			m, err := w.Museum(t.Context(), w.ours, w.home().ID)
			must(t, err)
			list := make([]*int64, len(m.Stands))
			list[0] = &truck
			show := func() error { _, err := w.SetStands(t.Context(), w.ours, w.home().ID, list, keyA); return err }
			move := func() error {
				return w.MoveTruck(t.Context(), truck, "berlin", "", func(pgx.Tx, TruckMove, string) error { return nil })
			}
			var admin, museum error
			if adminIsFirst {
				admin, museum = w.whileItWaits(func(tx pgx.Tx) error {
					_, err := w.pullOut(t.Context(), tx, truck)
					return err
				}, show, func(tx pgx.Tx) error { return park(t.Context(), tx, truck, "berlin", w.main("berlin")) })
				if !errors.Is(museum, inOtherCity) {
					t.Errorf("the museum says %v", museum)
				}
			} else {
				shown, moved := make(chan error, 1), make(chan error, 1)
				must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
					must(t, lockYards(t.Context(), tx, w.ours)) // the museum has the truck by then
					go func() { shown <- show() }()
					w.untilSomebodyWaits(1)
					go func() { moved <- move() }()
					w.untilSomebodyWaits(2)
					return nil
				}))
				museum, admin = <-shown, <-moved
				must(t, museum)
			}
			must(t, admin)
			var city string
			w.scan(&city, `SELECT city_id FROM truck WHERE id = $1`, truck)
			if n := w.count(`SELECT count(*) FROM museum_stand`); n != 0 || city != "berlin" {
				t.Errorf("the museum shows %d trucks, and this one stands in %s", n, city)
			}
			if n := w.count(`SELECT count(*) FROM trailer r JOIN truck k ON k.id = r.truck_id WHERE r.city_id IS NOT NULL`); n != 0 {
				t.Errorf("%d trailers are in two places", n)
			}
		})
	}
}

// The same for a truck that stands in the museum already, while its company changes something else
// there.
func TestAnAdminTakesATruckOutOfTheMuseum(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(1, sim.Museum, 2)
	ctx, home := t.Context(), w.home().ID
	first, second := w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague")
	m, err := w.Museum(ctx, w.ours, home)
	must(t, err)
	list := make([]*int64, len(m.Stands))
	list[0] = &first
	_, err = w.SetStands(ctx, w.ours, home, list, keyA)
	must(t, err)
	both := slices.Clone(list)
	both[1] = &second
	admin, museum := w.whileItWaits(func(tx pgx.Tx) error {
		if _, err := w.pullOut(ctx, tx, first); err != nil {
			return err
		}
		return w.leaveMuseum(ctx, tx, w.ours, first)
	}, func() error { _, err := w.SetStands(ctx, w.ours, home, both, keyB); return err },
		func(tx pgx.Tx) error { return park(ctx, tx, first, "berlin", w.main("berlin")) })
	must(t, admin)
	if n := w.count(`SELECT count(*) FROM museum_stand`); n != 0 || !errors.Is(museum, inOtherCity) {
		t.Errorf("the museum shows %d trucks, and says %v", n, museum)
	}
}

// Until version 0.20.1, it could stay in the museum then, although it stands in another city. The
// company can still change everything else there, and take it out.
func TestAGuestThatStandsInAnotherCity(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.stands(1, sim.Museum, 2)
	ctx, home := t.Context(), w.home().ID
	first, second := w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague")
	m, err := w.Museum(ctx, w.ours, home)
	must(t, err)
	list := make([]*int64, len(m.Stands))
	list[0] = &first
	_, err = w.SetStands(ctx, w.ours, home, list, keyA)
	must(t, err)
	w.exec(`UPDATE truck SET city_id = 'berlin', place_id = $2 WHERE id = $1`, first, w.main("berlin"))

	stands := func() TruckView {
		list, err := w.Trucks(ctx, w.ours, first)
		must(t, err)
		return list[0]
	}

	list[1] = &second
	m, err = w.SetStands(ctx, w.ours, home, list, keyB)
	if err != nil || m.Stands[0] == nil || *m.Stands[0] != first || m.Stands[1] == nil {
		t.Fatalf("the museum shows %+v, %v", m.Stands, err)
	}
	if k := stands(); !k.IsShown || k.CityID == nil || *k.CityID != "berlin" {
		t.Errorf("the page has %+v", k)
	}
	list[0] = nil
	_, err = w.SetStands(ctx, w.ours, home, list, keyC)
	must(t, err)
	if k := stands(); k.IsShown || k.CityID == nil || *k.CityID != "berlin" {
		t.Errorf("after it has left, the page has %+v", k)
	}
}

// With two servers, one can handle a breakdown in the moment in which the other one lets the same
// vehicle arrive at a stop, where the player wants it to wait. Whoever handles an event has locked it
// from the beginning and then waits for the trip, so an arrival may not wait for that event.
func TestABreakdownInTheMomentOfAWait(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	ctx := t.Context()
	load := w.offer("prague", "hamburg", 2_000*sim.Euro, day, 2*day)
	must(t, w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	w.steps(2 * time.Hour)
	w.breakDownNow(4*time.Hour, "belt")
	q := w.stop(later, 1)
	w.clock.advance(time.UnixMilli(*q.StopsAt).Sub(w.clock.now()))
	var id int64
	var e breakDownPayload
	breaks, arrives := w.whileItWaits(func(tx pgx.Tx) error {
		return tx.QueryRow(ctx, `SELECT id, payload FROM game_event WHERE kind = 'break_down' AND done_at IS NULL FOR UPDATE SKIP LOCKED`).Scan(&id, &e)
	}, func() error { _, err := w.ProcessDue(ctx); return err }, func(tx pgx.Tx) error {
		if _, err := w.breakVehicle(ctx, tx, e); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE game_event SET done_at = $2 WHERE id = $1`, id, w.clock.now())
		return err
	})
	if breaks != nil || arrives != nil {
		t.Fatalf("the breakdown: %v, the arrival: %v", breaks, arrives)
	}
	w.events()
	if k := w.truck(); k.At == nil || w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) != 0 {
		t.Errorf("the truck = %+v", k)
	}
	// It is not forgotten, and waits for the vehicle on the rest of its road.
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'break_down' AND done_at IS NULL AND run_at > now() + interval '50 years'`); n != 1 {
		t.Errorf("%d breakdowns are still to come", n)
	}
}
