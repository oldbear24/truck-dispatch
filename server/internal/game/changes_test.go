package game

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// These are about the moments in which something changes a trip that is near an
// edge: not departed yet, just past a point, or changed twice.

func quietly(pgx.Tx, TroubleView) error { return nil }

// inTheTrain lets the driver of our truck arrive later, so that its next trip
// begins later, too.
func (w *world) inTheTrain(d time.Duration) {
	w.t.Helper()
	w.exec(`UPDATE driver SET ready_at = $1 WHERE id = (SELECT driver_id FROM truck WHERE id = 1)`, w.clock.now().Add(d))
}

// newWays is newRoad with a route planner that knows ways around trouble.
func newWays(t *testing.T) (*world, func(int) string) {
	t.Helper()
	w, along := newRoad(t, 25*time.Minute)
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	return w, func(i int) string { return along[i].ID }
}

func (w *world) ways() {
	w.t.Helper()
	if err := w.findWays(w.t.Context()); err != nil {
		w.t.Fatal(err)
	}
}

// passes returns when our truck comes by a point of its road.
func (w *world) passes(at time.Duration) (when time.Time) {
	w.t.Helper()
	var trip int64
	w.scan(&trip, `SELECT id FROM trip WHERE truck_id = 1 AND state = 'active'`)
	if err := pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		r, err := w.lockTrip(w.t.Context(), tx, trip)
		when, _, _ = w.when(r.plan, 0, at)
		return err
	}); err != nil {
		w.t.Fatal(err)
	}
	return when
}

func TestTripCanChangeBeforeItDeparts(t *testing.T) {
	w, stop := newWays(t)
	w.inTheTrain(time.Hour)
	w.dispatch(keyA)
	w.putTrouble(stop(7), 12*time.Hour, 60*time.Minute)
	if stageOf(w.truck().Trip.Segments, "wait") == nil || len(w.messages(w.ours)) != 1 {
		t.Fatal("the driver must hear of the trouble before the departure")
	}
	w.ways()
	if err := w.Answer(t.Context(), w.ours, w.question().ID, "around"); err != nil {
		t.Fatal(err)
	}
	if k := w.truck().Trip; stageOf(k.Segments, "wait") != nil || len(k.Detours) != 1 {
		t.Errorf("trip = %+v, want it on the other road", k)
	}
}

func TestTroubleCanEndBeforeTheDeparture(t *testing.T) {
	w, stop := newWays(t)
	w.inTheTrain(time.Hour)
	id := w.putTrouble(stop(7), 12*time.Hour, 60*time.Minute)
	w.dispatch(keyA)
	if err := w.EndTrouble(t.Context(), id, quietly); err != nil {
		t.Fatal(err)
	}
	w.events()
	if stageOf(w.truck().Trip.Segments, "wait") != nil {
		t.Error("the truck waits for a trouble that has ended before the departure")
	}
	w.arrive()
	w.wantIn("hamburg")
}

// Another version of the server can have planned a trip with other stages. Then
// nothing happens to it, and above all the server goes on.
func TestStoredStagesCount(t *testing.T) {
	w, _ := newWays(t)
	w.dispatch(keyA)
	// As if the rules knew no stops when it began.
	w.exec(`UPDATE trip SET plan = jsonb_set(plan, '{legs,0,stops}', '[]')`)
	before := w.truck()
	w.clock.advance(time.UnixMilli(before.Trip.ArrivesAt).Add(-30 * time.Second).Sub(w.clock.now()))
	w.events()
	var trip int64
	w.scan(&trip, `SELECT id FROM trip WHERE truck_id = 1 AND state = 'active'`)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'break_down', $2)`, w.clock.now(), breakDownPayload{trip, 0, (drive - 2*time.Minute).Milliseconds(), "belt"})
	w.events()
	if k := w.truck(); k.Trip == nil || k.Trip.ArrivesAt != before.Trip.ArrivesAt || len(w.messages(w.ours)) != 0 {
		t.Errorf("trip = %+v, want it to go on as it was", k.Trip)
	}
	w.arrive()
	w.wantIn("hamburg")
}

// A mistake in the rules sets one event aside. The server and all others go on.
func TestCrashOfAnEvent(t *testing.T) {
	w, _ := newWays(t)
	w.dispatch(keyA)
	arrives := time.UnixMilli(w.truck().Trip.ArrivesAt)
	w.rng = nil // whatever needs luck will crash
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'next_trouble', '{}')`, w.clock.now())
	w.clock.advance(arrives.Sub(w.clock.now()))
	if _, err := w.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	var text string
	w.scan(&text, `SELECT coalesce(max(last_error), '') FROM game_event WHERE kind = 'next_trouble'`)
	if !strings.HasPrefix(text, "crashed: ") {
		t.Errorf("the event says %q", text)
	}
	w.wantIn("hamburg")
}

// A quick repair brings the truck to the turn-off earlier than the question said.
func TestQuestionEndsWhereTheVehicleLeaves(t *testing.T) {
	turnOff := 200*time.Minute - besideTrouble
	w, stop := newWays(t)
	w.dispatch(keyA)
	w.clock.advance(5 * time.Minute)
	w.breakDownAfter(20*time.Minute, "lights")
	w.putTrouble(stop(7), 12*time.Hour, 60*time.Minute) // after 3 h 20 min
	w.ways()
	list := w.messages(w.ours)
	if err := w.Answer(t.Context(), w.ours, list[1].ID, "quick"); err != nil {
		t.Fatal(err)
	}
	leaves := w.passes(turnOff)
	if m := w.messages(w.ours)[0]; m.Until != leaves.UnixMilli() || !m.IsOpen {
		t.Errorf("the question ends at %d, and the truck leaves the road at %d", m.Until, leaves.UnixMilli())
	}
	w.clock.advance(leaves.Sub(w.clock.now()) + time.Second)
	w.events()
	if err := w.Answer(t.Context(), w.ours, list[0].ID, "around"); !errors.Is(err, ErrTooLate) || w.messages(w.ours)[0].IsOpen {
		t.Errorf("an answer after the turn-off: %v, want ErrTooLate", err)
	}
}

// A breakdown before the turn-off brings it there later.
func TestQuestionStaysWhileTheVehicleStands(t *testing.T) {
	w, stop := newWays(t)
	w.dispatch(keyA)
	w.putTrouble(stop(7), 12*time.Hour, 60*time.Minute)
	w.ways()
	w.breakDownAfter(2*time.Hour+50*time.Minute, "belt") // 16 minutes before the turn-off
	w.clock.advance(170 * time.Minute / 4)
	w.events()
	w.clock.advance(10 * time.Minute) // still broken down
	m := w.messages(w.ours)[1]
	if !m.IsOpen || m.Kind != trouble {
		t.Fatalf("message = %+v, want it open as long as the truck stands before the turn-off", m)
	}
	if err := w.Answer(t.Context(), w.ours, m.ID, "around"); err != nil {
		t.Error(err)
	}
	w.arrive()
	w.wantIn("hamburg")
}

// The way around is quicker than the wait that the secret plan has counted with.
func TestBreakdownStaysAtItsPlace(t *testing.T) {
	w, stop := newWays(t)
	w.putTrouble(stop(1), 6*time.Hour, 60*time.Minute) // after 50 min
	w.dispatch(keyA)
	w.ways()
	var trip int64
	w.scan(&trip, `SELECT id FROM trip WHERE truck_id = 1`)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'break_down', $2)`, w.passes(3*time.Hour), breakDownPayload{trip, 0, (3 * time.Hour).Milliseconds(), "belt"})
	if err := w.Answer(t.Context(), w.ours, w.question().ID, "around"); err != nil {
		t.Fatal(err)
	}
	happens := w.passes(3 * time.Hour)
	w.clock.advance(happens.Sub(w.clock.now()) - time.Millisecond)
	w.events()
	if stageOf(w.truck().Trip.Segments, "repair") != nil {
		t.Fatal("it has broken down before its place")
	}
	w.clock.advance(time.Millisecond)
	w.events()
	if m := w.question(); m.Kind != breakdown || m.At != happens.UnixMilli() {
		t.Errorf("message = %+v, want the breakdown now, at %d", m, happens.UnixMilli())
	}
}

func TestOnlyOneWayAroundForALeg(t *testing.T) {
	w, stop := newWays(t)
	w.dispatch(keyA)
	w.putTrouble(stop(5), 12*time.Hour, 60*time.Minute)
	w.putTrouble(stop(8), 12*time.Hour, 60*time.Minute)
	w.ways()
	list := w.messages(w.ours)
	if !list[0].IsOpen || !list[1].IsOpen {
		t.Fatalf("messages = %+v, want two questions", list)
	}
	if err := w.Answer(t.Context(), w.ours, list[0].ID, "around"); err != nil { // the far one
		t.Fatal(err)
	}
	arrives := w.truck().Trip.ArrivesAt
	if w.messages(w.ours)[1].IsOpen {
		t.Error("the near one has no other answer any more")
	}
	if err := w.Answer(t.Context(), w.ours, list[1].ID, "around"); err == nil || w.truck().Trip.ArrivesAt != arrives {
		t.Errorf("a second way on the same road: %v", err)
	}
	if k := w.truck().Trip; len(k.Detours) != 1 || stageOf(k.Segments, "wait") == nil {
		t.Errorf("trip = %+v, want one way around and one wait", k)
	}
}

func TestQuestionEndsWithTheTrouble(t *testing.T) {
	w, stop := newWays(t)
	w.dispatch(keyA)
	id := w.putTrouble(stop(7), 12*time.Hour, 60*time.Minute)
	w.ways()
	if err := w.EndTrouble(t.Context(), id, quietly); err != nil {
		t.Fatal(err)
	}
	w.events()
	if c, err := w.CountMessages(t.Context(), w.ours); err != nil || c.Open != 0 || w.messages(w.ours)[0].IsOpen {
		t.Errorf("%+v, %v; want no question about nothing", c, err)
	}
}

// As things stand, the trouble will be over in time. Then a quick service truck
// brings the vehicle there earlier.
func TestTroubleThatIsStillThereAfterAll(t *testing.T) {
	w, stop := newWays(t)
	w.dispatch(keyA)
	w.breakDownAfter(100*time.Minute, "lights")
	w.clock.advance(25 * time.Minute)
	w.events()
	broken := w.question()
	k := w.truck().Trip
	at := time.UnixMilli(stageOf(k.Segments, "repair").EndsAt).Add(25 * time.Minute / 4) // at the next stop
	w.putTrouble(stop(4), w.gameTime(at.Sub(w.clock.now()))-5*time.Minute, 60*time.Minute)
	if stageOf(w.truck().Trip.Segments, "wait") != nil || len(w.messages(w.ours)) != 1 {
		t.Fatal("it will be over in time")
	}
	if err := w.Answer(t.Context(), w.ours, broken.ID, "quick"); err != nil {
		t.Fatal(err)
	}
	if stageOf(w.truck().Trip.Segments, "wait") == nil {
		t.Error("the truck drives through a closed road")
	}
}

func TestServiceCountsForTheLimit(t *testing.T) {
	w, _ := newWays(t)
	w.dispatch(keyA)
	var costs int64
	w.breakDownAfter(time.Minute, "belt")
	w.clock.advance(time.Minute)
	w.events()
	w.scan(&costs, `SELECT fuel + tolls + wages + upkeep + service FROM trip WHERE truck_id = 1 AND state = 'active'`)
	most := w.cash() + sim.Overdraft - sim.Money(costs)
	for loss, want := range map[sim.Money]error{most: nil, most + 1: ErrNoMoney} {
		if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.canAfford(t.Context(), tx, w.ours, loss) }); !errors.Is(err, want) {
			t.Errorf("a loss of %d: %v, want %v", loss, err, want)
		}
	}
}

func TestTrainingAsANextLoad(t *testing.T) {
	w, _ := newWays(t)
	id := w.offer("hamburg", "kiel", 1_500*sim.Euro, 9*day, 20*day)
	w.exec(`UPDATE freight SET training_for = $2 WHERE id = $1`, id, w.ours)
	w.dispatch(keyA)
	w.book(id, keyB)
	if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		loads, err := waiting(t.Context(), tx, 1)
		if err != nil {
			return err
		}
		at, err := locate(t.Context(), tx, w.ours, 1)
		if err == nil && !w.follow(at, loads)[0].freight.isTraining {
			t.Error("nothing bad may happen on the first trip of a company, also if it is a next load")
		}
		return err
	}); err != nil {
		t.Fatal(err)
	}
}

// holding runs do while somebody else holds the row that a query locks, and fails
// if it has to wait for it.
func (w *world) holding(query string, do func(ctx context.Context) error) {
	w.t.Helper()
	ctx, cancel := context.WithTimeout(w.t.Context(), 5*time.Second)
	defer cancel()
	err := pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		if tag, err := tx.Exec(w.t.Context(), query); err != nil || tag.RowsAffected() == 0 {
			return fmt.Errorf("%d rows, %v", tag.RowsAffected(), err)
		}
		return do(ctx)
	})
	if err != nil {
		w.t.Fatal(err)
	}
}

// Whoever handles a breakdown holds its event and waits for the trip. An answer
// that holds the trip must not wait for the event.
func TestAnswerDoesNotWaitForABreakdown(t *testing.T) {
	w, stop := newWays(t)
	w.dispatch(keyA)
	w.putTrouble(stop(7), 12*time.Hour, 60*time.Minute)
	w.ways()
	var trip int64
	w.scan(&trip, `SELECT id FROM trip WHERE truck_id = 1`)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'break_down', $2)`, w.passes(time.Hour), breakDownPayload{trip, 0, time.Hour.Milliseconds(), "belt"})
	w.holding(`SELECT FROM game_event WHERE kind = 'break_down' FOR UPDATE`, func(ctx context.Context) error {
		return w.Answer(ctx, w.ours, w.question().ID, "around")
	})
	w.clock.advance(w.passes(time.Hour).Sub(w.clock.now()))
	w.events()
	if stageOf(w.truck().Trip.Segments, "repair") == nil || len(w.truck().Trip.Detours) != 1 {
		t.Errorf("trip = %+v, want the way around and the breakdown", w.truck().Trip)
	}
}

// A way that was found late does not open what an answer has closed.
func TestLateWayAround(t *testing.T) {
	w, stop := newWays(t)
	w.dispatch(keyA)
	w.putTrouble(stop(5), 12*time.Hour, 60*time.Minute)
	w.ways()
	w.putTrouble(stop(8), 12*time.Hour, 60*time.Minute)
	near := w.messages(w.ours)[1]
	w.router.(*detourRouter).during = func() {
		if err := w.Answer(t.Context(), w.ours, near.ID, "around"); err != nil {
			t.Error(err)
		}
	}
	w.ways()
	if far := w.messages(w.ours)[0]; far.IsOpen || far.HasWay {
		t.Errorf("message = %+v, want no question", far)
	}
}
