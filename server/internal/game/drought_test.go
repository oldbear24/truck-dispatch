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
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

const summer = 28 // the game day on which the first one begins

// planned replaces the server's decision about the first summer. The days count
// from 1 in the summer. The world must have reached it.
func (w *world) planned(first, days int) {
	w.t.Helper()
	at := func(day int) time.Time { return w.Game.clock.DayStart(summer + day - 1) }
	w.exec(`DELETE FROM world_event`)
	w.exec(`INSERT INTO world_event (kind, season, cities, warns_at, starts_at, ends_at, over_at) VALUES ('drought', 1, $1, $2, $3, $4, $5)`,
		RiverPorts, at(first-1), at(first), at(first+days), at(first+days+4))
}

// aid returns the open loads of a city that help.
func (w *world) aid(city string) (ids []int64) {
	w.t.Helper()
	rows, err := w.db.Query(w.t.Context(), `SELECT id FROM freight WHERE event_id IS NOT NULL AND from_city = $1 AND company_id IS NULL AND expires_at > $2 ORDER BY id`, city, w.clock.now())
	if err == nil {
		ids, err = pgx.CollectRows(rows, pgx.RowTo[int64])
	}
	if err != nil {
		w.t.Fatal(err)
	}
	return ids
}

func (w *world) event() WorldEvent {
	w.t.Helper()
	events := w.outside().Events
	if len(events) != 1 {
		w.t.Fatalf("events = %+v, want one", events)
	}
	return events[0]
}

func (w *world) wantNoEvent() {
	w.t.Helper()
	if events := w.outside().Events; len(events) != 0 {
		w.t.Fatalf("events = %+v, want none", events)
	}
	for _, city := range RiverPorts {
		if n := len(w.aid(city)); n > 0 {
			w.t.Errorf("%d aid loads in %s without a drought", n, city)
		}
	}
	if list, err := w.Events(w.t.Context()); err != nil || len(list) != 0 {
		w.t.Errorf("the admin sees %+v, %v", list, err)
	}
}

func (w *world) startDrought(days *int, hasWarning bool) (e EventForAdmin, err error) {
	w.t.Helper()
	err = w.StartDrought(w.t.Context(), days, hasWarning, func(_ pgx.Tx, started EventForAdmin) error { e = started; return nil })
	return e, err
}

// deliver brings one aid load from a city with our truck.
func (w *world) deliver(city, key string) (tonnes int) {
	w.t.Helper()
	id := w.aid(city)[0]
	w.park(1, city)
	w.exec(`UPDATE freight SET expires_at = $2 WHERE id = $1`, id, w.clock.now().Add(realDay))
	if err := w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, key); err != nil {
		w.t.Fatal(err)
	}
	w.arrive()
	return w.count(fmt.Sprint(`SELECT tonnes::int FROM freight WHERE id = `, id))
}

func TestADroughtFromTheWarningToTheSign(t *testing.T) {
	w := newWholeWorld(t)
	w.goTo(summer)
	w.planned(5, 10)
	start := w.Game.clock.DayStart(summer + 4)
	for day := range 3 { // it is a secret
		w.goTo(summer + day)
		w.wantNoEvent()
	}
	w.goTo(summer + 3)
	e := w.event()
	if e.ID != 1 || e.Kind != "drought" || e.State != eventWarning || !slices.Equal(e.Cities, RiverPorts) || e.StartsAt != start.UnixMilli() || e.StartsAt-w.clock.now().UnixMilli() != realDay.Milliseconds() ||
		e.EndsAt != nil || e.GoalTonnes != 60 || e.Tonnes != 0 || e.OwnTonnes != 0 || e.Helpers == nil || len(e.Helpers) != 0 {
		t.Errorf("event = %+v", e)
	}
	if err := w.startDays(t.Context()); err != nil { // beginning the day twice changes nothing
		t.Fatal(err)
	}
	if again := w.event(); !reflect.DeepEqual(again, e) || w.count(`SELECT count(*) FROM world_event`) != 1 {
		t.Errorf("event = %+v, want %+v", again, e)
	}
	for _, city := range RiverPorts {
		if n := len(w.aid(city)); n > 0 {
			t.Errorf("%d aid loads in %s before the drought begins", n, city)
		}
	}
	w.goTo(summer + 4)
	w.clock.advance(marketInterval / 4) // when the markets notice it
	w.due()
	if e := w.event(); e.State != eventActive || e.EndsAt != nil {
		t.Errorf("event = %+v", e)
	}
	for _, c := range StartCities {
		want := 0
		if slices.Contains(RiverPorts, c.ID) {
			want = w.character(c.ID).Loads
		}
		if n := len(w.aid(c.ID)); n != want {
			t.Errorf("%d aid loads in %s, want %d: as many as the city usually has", n, c.Name, want)
		}
	}
	if n := w.count(`SELECT count(*) FROM freight f JOIN place p ON p.id = f.from_place WHERE f.event_id IS NOT NULL AND
		(p.kind <> 'port' OR f.vehicle <> 'truck' OR f.cargo NOT IN ('grain', 'containers', 'timber', 'paper'))`); n != 0 {
		t.Errorf("%d aid loads do not come from a ship", n)
	}
	w.wantSuitablePlaces()

	// They follow the same rules as all other freight.
	id := w.aid("dresden")[0]
	w.wantSees(w.ours, "prague")
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}); !errors.Is(err, ErrFreightGone) {
		t.Errorf("from Prague, the load in Dresden gives %v", err)
	}
	pages := w.count(`SELECT count(*) FROM city_visit`)
	w.park(1, "dresden")
	market, err := w.Market(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	marked, others := 0, 0
	for _, f := range market {
		switch {
		case f.Event != nil && *f.Event == "drought":
			marked++
			if *f.Trailer != sim.Curtain || f.TooHeavy > 0 {
				t.Errorf("not every truck can help with %+v", f)
			}
		case *f.Trailer == sim.Curtain && f.TooHeavy == 0:
			others++
		}
	}
	if marked != len(w.aid("dresden")) || others != w.open("dresden") {
		t.Errorf("%d of %d loads in Dresden are marked, want %d", marked, len(market), len(w.aid("dresden")))
	}

	// The notebook says what the city is usually like.
	w.park(1, "prague")
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "dresden"}, keyA); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	if seen, usual := w.count(`SELECT cardinality(cargo) FROM city_visit WHERE trip_id = 1`), w.open("dresden"); seen != usual || w.count(`SELECT count(*) FROM city_visit`) != pages+1 {
		t.Errorf("the notebook has %d loads, want the usual %d", seen, usual)
	}

	first := w.deliver("berlin", keyB)
	if e := w.event(); e.Tonnes != first || e.OwnTonnes != first || !slices.Equal(e.Helpers, []Helper{{"Ours", first}}) || e.State != eventActive {
		t.Errorf("event = %+v after a load of %d t", e, first)
	}
	if theirs, err := w.Outside(t.Context(), w.rival); err != nil || theirs.Events[0].OwnTonnes != 0 || theirs.Events[0].Tonnes != first {
		t.Errorf("the rival sees %+v, %v", theirs.Events, err)
	}

	// The last days come, and nobody has reached the goal.
	w.goTo(summer + 14)
	e = w.event()
	if e.State != eventRecovery || *e.EndsAt != w.Game.clock.DayStart(summer+18).UnixMilli() || e.Tonnes != first {
		t.Errorf("event = %+v", e)
	}
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	w.clock.advance(marketInterval)
	w.due()
	for _, city := range RiverPorts {
		if n := len(w.aid(city)); n > 0 {
			t.Errorf("%d new aid loads in %s after the drought", n, city)
		}
	}
	w.goTo(summer + 18)
	if e = w.event(); e.State != eventOver || len(e.Helpers) != 1 {
		t.Errorf("event = %+v", e)
	}
	w.goTo(summer + 4*28 - 1) // the sign stays until the next one begins
	if e = w.event(); e.State != eventOver || e.ID != 1 {
		t.Errorf("event = %+v", e)
	}
	next, err := w.startDrought(nil, true)
	if err != nil || next.ID != 2 {
		t.Fatalf("next = %+v, %v", next, err)
	}
	if events := w.outside().Events; len(events) != 2 || events[0].ID != 1 || events[1].State != eventWarning {
		t.Errorf("events = %+v, want the sign and the new warning", events)
	}
	w.clock.advance(realDay)
	if e = w.event(); e.ID != 2 || e.State != eventActive {
		t.Errorf("event = %+v", e)
	}
}

// A drought that an older version has planned, or that runs when the new one starts,
// stays as it is: no other city takes part, also if it is a river port by now.
func TestADroughtKeepsItsCities(t *testing.T) {
	was := []string{"berlin", "bratislava", "dresden", "magdeburg", "wroclaw"}
	for _, runs := range []bool{false, true} {
		t.Run(fmt.Sprint("it runs already: ", runs), func(t *testing.T) {
			w := newWorld(t)
			w.goTo(summer)
			w.planned(3, 12)
			w.exec(`UPDATE world_event SET cities = $1`, was)
			if runs {
				w.goTo(summer + 1)
				w.goTo(summer + 2)
				w.clock.advance(marketInterval / 4)
				w.due()
			}
			w.start(w.db) // the update
			w.router = fakeRouter{drive: drive}
			if !runs {
				w.goTo(summer + 1)
				w.goTo(summer + 2)
			}
			w.clock.advance(marketInterval / 2)
			w.due()
			if e := w.event(); e.State != eventActive || !slices.Equal(e.Cities, was) {
				t.Errorf("event = %+v", e)
			}
			for _, city := range RiverPorts {
				if n := len(w.aid(city)); (n > 0) != slices.Contains(was, city) {
					t.Errorf("%d aid loads in %s", n, city)
				}
			}
		})
	}
}

func TestReachingTheGoalEndsADrought(t *testing.T) {
	w := newWorld(t)
	w.goTo(summer)
	w.planned(3, 12)
	w.goTo(summer + 1)
	w.goTo(summer + 2)
	w.clock.advance(marketInterval / 4)
	w.due()
	w.exec(`UPDATE world_event SET goal = 30`)
	sum := w.deliver("berlin", keyA)
	if e := w.event(); e.State != eventActive || e.Tonnes != sum || sum >= 30 {
		t.Fatalf("event = %+v after %d t", e, sum)
	}
	w.clock.advance(marketInterval / 4)
	w.due()
	w.exec(`UPDATE freight SET tonnes = 25 WHERE event_id IS NOT NULL AND company_id IS NULL`)

	// A load on the road when the drought ends still counts.
	late := w.aid("dresden")[0]
	w.exec(`UPDATE freight SET expires_at = $2 WHERE id = $1`, late, w.clock.now().Add(10*realDay))
	w.park(2, "dresden")
	sum += w.deliver("berlin", keyB)
	arrived := w.clock.now()
	e := w.event()
	if e.State != eventRecovery || e.Tonnes != sum || *e.EndsAt != arrived.Add(2*realDay).UnixMilli() {
		t.Fatalf("event = %+v after %d t, want a faster recovery", e, sum)
	}
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, FreightID: late}, keyC); err != nil {
		t.Fatal(err)
	}
	w.clock.advance(2 * realDay)
	w.due()
	if again := w.event(); again.State != eventOver || again.Tonnes != sum+25 || *again.EndsAt != *e.EndsAt ||
		!slices.Equal(again.Helpers, []Helper{{"Ours", sum}, {"Rival", 25}}) {
		t.Errorf("event = %+v, want the late load in it and nothing else changed", again)
	}

	// Counting the same arrival again changes nothing.
	if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.countHelp(t.Context(), tx, 2) }); err != nil {
		t.Fatal(err)
	}
	if again := w.event(); again.Tonnes != sum+25 || *again.EndsAt != *e.EndsAt {
		t.Errorf("event = %+v", again)
	}
	// And there is no second drought in this summer.
	for day := 10; day <= 28; day++ {
		w.goTo(summer + day)
		if e := w.event(); e.ID != 1 {
			t.Fatalf("event = %+v", e)
		}
	}
	if n := w.count(`SELECT count(*) FROM world_event`); n != 1 {
		t.Errorf("%d events", n)
	}
}

// Both of the last two loads arrive at the same moment. Whoever comes second
// must see the first one, or the goal would never be reached.
func TestTwoLastLoadsAtOnce(t *testing.T) {
	w := newWorld(t)
	if _, err := w.startDrought(nil, false); err != nil {
		t.Fatal(err)
	}
	w.exec(`UPDATE world_event SET goal = 40`)
	w.exec(`UPDATE freight SET tonnes = 20 WHERE event_id IS NOT NULL`)
	for i, company := range []int64{w.ours, w.rival} {
		w.park(int64(i+1), "berlin")
		if err := w.Dispatch(t.Context(), company, Order{TruckID: int64(i + 1), FreightID: w.aid("berlin")[0]}, []string{keyA, keyB}[i]); err != nil {
			t.Fatal(err)
		}
	}
	w.clock.advance(3 * realDay)
	arrive := func(trip int64) func(tx pgx.Tx) error {
		return func(tx pgx.Tx) error {
			if _, err := tx.Exec(t.Context(), `UPDATE trip SET state = 'done' WHERE id = $1`, trip); err != nil {
				return err
			}
			return w.countHelp(t.Context(), tx, trip)
		}
	}
	if err := w.during(arrive(1), func() error { return pgx.BeginFunc(t.Context(), w.db, arrive(2)) }); err != nil {
		t.Fatal(err)
	}
	if n := w.count(`SELECT count(*) FROM world_event WHERE ends_at < now() + interval '100 years' AND over_at - ends_at = interval '12 hours'`); n != 1 {
		t.Errorf("event = %+v, want it to end with the second load", w.event())
	}
}

// Without anything that players could notice, the server decides once for each
// summer, and most of them have a drought.
func TestTheServerDecidesInSecret(t *testing.T) {
	w := newWorld(t)
	w.goTo(summer - 1)
	if n := w.count(`SELECT count(*) FROM world_event`); n != 0 {
		t.Errorf("%d decisions in spring", n)
	}
	droughts := 0
	const summers = 40
	for year := range summers {
		first := summer + year*112
		w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`) // they take most of the time
		w.goTo(first)
		w.start(w.db)
		w.due()
		if n := w.count(fmt.Sprintf(`SELECT count(*) FROM world_event WHERE season = %d`, year*4+1)); n != 1 {
			t.Fatalf("%d decisions in summer %d", n, year+1)
		}
		droughts += w.count(fmt.Sprintf(`SELECT count(*) FROM world_event WHERE season = %d AND warns_at > '%s' AND number IS NULL`, year*4+1, w.clock.now().Format(time.RFC3339Nano)))
	}
	if n := w.count(`SELECT count(*) FROM world_event`); n != summers {
		t.Errorf("%d decisions in %d summers", n, summers)
	}
	if droughts < summers/2 || droughts > summers-2 {
		t.Errorf("%d of %d summers have a drought", droughts, summers)
	}
}

func TestDroughtsAndDowntime(t *testing.T) {
	for _, tc := range []struct {
		name      string
		first     int // planned dry day of the summer
		days      int
		until     time.Duration // the server is off from the first day of summer on until this game day
		state     eventState    // when it is back, "" is none
		starts    int           // day of the summer
		remaining int           // days
	}{
		{"back before the warning", 10, 9, 5 * day, "", 0, 0},
		{"a few minutes too late", 10, 9, 8*day + 30*time.Minute, eventWarning, 10, 9},
		{"after the warning", 10, 9, 8*day + 5*time.Hour, eventWarning, 11, 9},
		{"in the middle of it", 5, 12, 9 * day, eventWarning, 12, 12},
		{"when less is left", 5, 12, 15 * day, eventWarning, 18, 11},
		{"when too little is left", 5, 12, 20 * day, "", 0, 0},
		{"in autumn", 5, 12, 40 * day, "", 0, 0},
		{"two summers later", 5, 12, 224 * day, "", 0, 0},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w := newWorld(t)
			w.goTo(summer)
			w.planned(tc.first, tc.days)
			w.clock.advance(tc.until / 4)
			w.start(w.db)
			w.due()
			events := w.outside().Events
			if tc.state == "" {
				if len(events) != 0 {
					t.Fatalf("events = %+v, want none", events)
				}
				if tc.name != "back before the warning" && w.count(`SELECT count(*) FROM world_event WHERE season = 1 AND warns_at IS NULL`) != 1 {
					t.Error("the plan is still there")
				}
				return
			}
			if len(events) != 1 || events[0].State != tc.state || events[0].StartsAt != w.Game.clock.DayStart(summer+tc.starts-1).UnixMilli() {
				t.Fatalf("events = %+v, want %s and a start on day %d", events, tc.state, tc.starts)
			}
			if left := time.UnixMilli(events[0].StartsAt).Sub(w.clock.now()); left < realDay-15*time.Minute {
				t.Errorf("only %v between the warning and the drought", left)
			}
			w.goTo(summer + tc.starts - 1 + tc.remaining - 1)
			if e := w.event(); e.State != eventActive {
				t.Errorf("event = %+v on the last dry day", e)
			}
			w.goTo(summer + tc.starts - 1 + tc.remaining)
			if e := w.event(); e.State != eventRecovery {
				t.Errorf("event = %+v after %d days", e, tc.remaining)
			}
		})
	}
}

// The server was off while the drought ended. Trips that arrived in the
// meantime count, as if it had been there.
func TestHelpThatArrivesDuringDowntime(t *testing.T) {
	w := newWorld(t)
	if _, err := w.startDrought(nil, false); err != nil {
		t.Fatal(err)
	}
	w.exec(`UPDATE world_event SET goal = 20`)
	w.exec(`UPDATE freight SET tonnes = 22 WHERE event_id IS NOT NULL`)
	w.park(1, "magdeburg")
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.aid("magdeburg")[0]}, keyA); err != nil {
		t.Fatal(err)
	}
	arrives := time.UnixMilli(w.truck().Trip.ArrivesAt)
	w.clock.advance(60 * realDay)
	w.start(w.db)
	w.due()
	if e := w.event(); e.State != eventOver || e.Tonnes != 22 || *e.EndsAt != arrives.Add(2*realDay).UnixMilli() {
		t.Errorf("event = %+v, want it over two days after %v", e, arrives)
	}
	for _, city := range RiverPorts {
		if n := len(w.aid(city)); n > 0 {
			t.Errorf("%d aid loads in %s", n, city)
		}
	}
}

func TestAdminsStartAndStopDroughts(t *testing.T) {
	w := newWorld(t)
	w.due()
	for _, days := range []int{0, -3, 29} {
		var invalid Invalid
		if _, err := w.startDrought(&days, false); !errors.As(err, &invalid) {
			t.Errorf("%d days: %v", days, err)
		}
	}
	e, err := w.startDrought(new(5), false) // in spring
	now := w.clock.now()
	if err != nil || e.State != eventActive || e.StartsAt != now.UnixMilli() || *e.EndsAt != now.Add(5*realDay).UnixMilli() || *e.OverAt != now.Add(9*realDay).UnixMilli() {
		t.Fatalf("event = %+v, %v", e, err)
	}
	for _, city := range RiverPorts { // at once
		if n := len(w.aid(city)); n != w.character(city).Loads {
			t.Errorf("%d aid loads in %s", n, city)
		}
	}
	if own := w.event(); own.State != eventActive || own.EndsAt != nil {
		t.Errorf("players see %+v, and may not know when it ends", own)
	}
	if _, err := w.startDrought(nil, true); !errors.Is(err, ErrEventRuns) {
		t.Errorf("a second one: %v", err)
	}

	end := func(at time.Time) (after EventForAdmin, err error) {
		err = w.EndEvent(t.Context(), 1, at, func(_ pgx.Tx, _, e EventForAdmin) error { after = e; return nil })
		return after, err
	}
	for _, at := range []time.Time{now, now.Add(-time.Hour), now.Add(29 * realDay), {}} {
		var invalid Invalid
		if _, err := end(at); !errors.As(err, &invalid) {
			t.Errorf("an end at %v: %v", at, err)
		}
	}
	if e, err = end(now.Add(2 * realDay)); err != nil || *e.EndsAt != now.Add(2*realDay).UnixMilli() || *e.OverAt != now.Add(6*realDay).UnixMilli() || e.State != eventActive {
		t.Errorf("event = %+v, %v", e, err)
	}
	w.clock.advance(2 * realDay)
	w.due()
	if own := w.event(); own.State != eventRecovery || *own.EndsAt != now.Add(6*realDay).UnixMilli() {
		t.Errorf("event = %+v", own)
	}
	if _, err := end(w.clock.now().Add(realDay)); !errors.Is(err, ErrEventEnded) {
		t.Errorf("another end after the end: %v", err)
	}
	stop := func(id int64) (before, after EventForAdmin, err error) {
		err = w.StopEvent(t.Context(), id, func(_ pgx.Tx, b, a EventForAdmin) error { before, after = b, a; return nil })
		return before, after, err
	}
	if _, after, err := stop(1); err != nil || after.State != eventOver {
		t.Errorf("event = %+v, %v", after, err)
	}
	if _, _, err := stop(1); !errors.Is(err, ErrEventEnded) {
		t.Errorf("stopping it again: %v", err)
	}
	if _, _, err := stop(99); !errors.Is(err, ErrNotFound) {
		t.Errorf("stopping nothing: %v", err)
	}

	// One that is called off after the warning never came. The sign of the last
	// one stays.
	if e, err = w.startDrought(nil, true); err != nil || e.ID != 2 || e.State != eventWarning || e.EndsAt != nil || e.OverAt != nil || e.StartsAt != w.clock.now().Add(realDay).UnixMilli() {
		t.Fatalf("event = %+v, %v, and the admin may not know the end either", e, err)
	}
	if n := len(w.aid("berlin")); n != w.count(`SELECT count(*) FROM freight WHERE from_city = 'berlin' AND event_id = 1 AND company_id IS NULL`) {
		t.Errorf("%d aid loads before the second drought begins", n)
	}
	before, after, err := stop(2)
	if err != nil || before.State != eventWarning || before.EndsAt != nil || after.State != eventOver {
		t.Errorf("from %+v to %+v, %v", before, after, err)
	}
	if own := w.event(); own.ID != 1 {
		t.Errorf("event = %+v, want the older one", own)
	}
	if e, err = w.startDrought(nil, false); err != nil || e.ID != 3 {
		t.Errorf("event = %+v, %v", e, err)
	}
	list, err := w.Events(t.Context())
	if err != nil || len(list) != 2 || list[0].ID != 3 || list[1].ID != 1 {
		t.Errorf("the admin sees %+v, %v", list, err)
	}
}

// An admin who starts a drought in summer replaces the one that the server has
// planned. Nothing may show that there was one.
func TestAdminsDoNotLearnWhatIsPlanned(t *testing.T) {
	for _, isPlanned := range []bool{true, false} {
		t.Run(fmt.Sprint(isPlanned), func(t *testing.T) {
			w := newWorld(t)
			w.goTo(summer)
			w.planned(10, 8)
			if !isPlanned {
				w.exec(`UPDATE world_event SET warns_at = NULL, starts_at = NULL, ends_at = NULL, over_at = NULL`)
			}
			w.goTo(summer + 4)
			if err := w.StopEvent(t.Context(), 1, nil); !errors.Is(err, ErrNotFound) {
				t.Errorf("stopping what nobody knows: %v", err)
			}
			if err := w.EndEvent(t.Context(), 1, w.clock.now().Add(realDay), nil); !errors.Is(err, ErrNotFound) {
				t.Errorf("ending what nobody knows: %v", err)
			}
			e, err := w.startDrought(new(3), true)
			if err != nil || e.ID != 1 || e.GoalTonnes != 60 || e.State != eventWarning {
				t.Fatalf("event = %+v, %v", e, err)
			}
			w.goTo(summer + 8)
			w.goTo(summer + 9)
			w.goTo(summer + 27)
			if own := w.event(); own.ID != 1 || own.State != eventOver {
				t.Errorf("event = %+v, want no other one in this summer", own)
			}
		})
	}
}

// A drought that an admin started in spring goes on in summer.
func TestTheServerPlansNothingDuringAnotherDrought(t *testing.T) {
	for range 6 { // each would have one with a chance of 3 in 4
		t.Run("", func(t *testing.T) {
			w := newEarth(t)
			w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
			w.goTo(summer - 2)
			if _, err := w.startDrought(new(6), false); err != nil {
				t.Fatal(err)
			}
			w.goTo(summer)
			if n := w.count(`SELECT count(*) FROM world_event WHERE season = 1 AND warns_at IS NULL`); n != 1 {
				t.Error("the server has planned a second one")
			}
		})
	}
}

// The weather may follow the drought, but only after the warning.
func TestWeatherTellsNothingAboutAPlan(t *testing.T) {
	deal := func(isPlanned bool) []string {
		w := &world{t: t, clock: &fakeClock{t: time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)}}
		w.start(testdb.New(t))
		w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
		w.goTo(summer)
		w.planned(12, 10)
		if !isPlanned {
			w.exec(`UPDATE world_event SET warns_at = NULL, starts_at = NULL, ends_at = NULL, over_at = NULL`)
		}
		w.exec(`DELETE FROM weather`)
		w.rng = rand.New(rand.NewPCG(1, 2)) // both worlds have the same luck
		for day := range 10 {
			w.goTo(summer + day)
			if day == 0 {
				if err := w.startDays(t.Context()); err != nil {
					t.Fatal(err)
				}
			}
		}
		return w.allWeather()
	}
	t.Parallel()
	with, without := deal(true), deal(false)
	if len(with) != 13*len(Regions) || !slices.Equal(with, without) {
		t.Errorf("the weather until the day before the warning is\n%v\nwith a drought and\n%v\nwithout one", with, without)
	}
}

func TestItIsDryDuringADrought(t *testing.T) {
	w := newWholeWorld(t)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
	if _, err := w.startDrought(new(20), false); err != nil {
		t.Fatal(err)
	}
	for day := 4; day < 20; day++ { // the days before were dealt earlier
		w.goTo(day)
		for _, r := range w.outside().Regions[1:3] { // where the river ports are
			if r.Today.Rain > 0 || slices.ContainsFunc(r.Forecast, func(f Forecast) bool { return f.Kind == sim.Rain || f.Kind == sim.Storm }) {
				t.Errorf("day %d in %s: %+v", day, r.Name, r)
			}
		}
	}
}
