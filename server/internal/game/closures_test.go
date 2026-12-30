package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// closeStop closes a stop from now on, and lets everybody hear of it.
func (w *world) closeStop(stop, reason string, lasts time.Duration) (id int64) {
	w.t.Helper()
	why := sim.Closings[slices.IndexFunc(sim.Closings, func(c sim.Closing) bool { return c.ID == reason })]
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) (err error) {
		id, err = w.beginClosure(w.t.Context(), tx, why, stop, lasts, false)
		return err
	}))
	_, err := w.loadClosures(w.t.Context())
	must(w.t, err)
	w.events()
	return id
}

func opens(pgx.Tx, ClosureView) error { return nil }

func stopOfStage(segments []SegmentView, kind string) string {
	if s := stageOf(segments, kind); s != nil && s.Stop != nil {
		return s.Stop.ID
	}
	return ""
}

func TestPlanLeavesClosedStopsOut(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}
	before := w.quote(order)
	at := func(stop string) int { return slices.IndexFunc(along, func(s stops.Stop) bool { return s.ID == stop }) }
	rests := at(stopOfStage(before.Segments, "break"))
	if rests != 9 { // after 250 minutes of driving
		t.Fatalf("the break is at stop %d", rests)
	}
	if n := w.ClosureNews(); n != 0 {
		t.Errorf("news = %d in a new world", n)
	}

	fuel := w.closeStop(along[rests].ID, "no_diesel", 16*time.Hour)
	if q := w.quote(order); !equalJSON(q.Segments, before.Segments) || q.Fuel.option(along[rests].ID) != nil {
		t.Errorf("stages = %+v, options = %+v, want only the fuel to be missing", q.Segments, q.Fuel.Options)
	}
	list, err := w.Closures(t.Context())
	must(t, err)
	if len(list) != 1 || list[0].Stop == nil || !list[0].OnlyFuel || list[0].Reason != "no_diesel" || list[0].EndsAt-list[0].StartsAt != (4*time.Hour).Milliseconds() {
		t.Errorf("closures = %+v, want four real hours", list)
	}
	must(t, w.EndClosure(t.Context(), fuel, opens))

	// It counts whether the stop is closed when the truck gets there: after an hour of
	// loading and 250 minutes of driving.
	arrives := 310 * time.Minute
	for lasts, want := range map[time.Duration]int{arrives: rests, arrives + time.Minute: rests - 1} {
		id := w.closeStop(along[rests].ID, "power_cut", lasts)
		q := w.quote(order)
		if got := at(stopOfStage(q.Segments, "break")); got != want {
			t.Errorf("closed for %v: the break is at stop %d, want %d", lasts, got, want)
		}
		if q.Costs != before.Costs {
			t.Errorf("costs = %+v, want %+v", q.Costs, before.Costs)
		}
		must(t, w.EndClosure(t.Context(), id, opens))
	}
	if q := w.quote(order); !equalJSON(q, before) {
		t.Errorf("the quote is %+v, want it as before", q)
	}
	if n := w.ClosureNews(); n != 6 { // three have closed and opened again
		t.Errorf("news = %d, want 6", n)
	}
}

func TestClosedFuelStation(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.tank(150)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day), Fuel: &FuelChoice{along[4].ID, "full"}}
	if q := w.quote(order); !q.Fuel.Chosen {
		t.Fatalf("fuel = %+v", q.Fuel)
	}
	w.closeStop(along[4].ID, "pump_repair", 30*time.Hour)
	for _, err := range []error{
		w.Dispatch(t.Context(), w.ours, order, keyA),
		func() error { _, err := w.Quote(t.Context(), w.ours, order); return err }(),
	} {
		if !errors.Is(err, ErrNewPlan) || !errors.Is(err, ErrClosed) {
			t.Errorf("%v, want that the station is closed", err)
		}
	}
	order.Fuel = nil
	if q := w.quote(order); q.Fuel.Stop == nil || q.Fuel.Stop.At == along[4].ID || q.Fuel.option(along[4].ID) != nil {
		t.Errorf("fuel = %+v, want another station", q.Fuel)
	}

	// A next load has a wish that is not possible any more when it begins. The plan
	// decides then, and nobody gets stuck.
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	next := Order{TruckID: 1, FreightID: w.offer("hamburg", "prague", 1_500*sim.Euro, 5*day, 9*day), Next: true, Fuel: &FuelChoice{along[6].ID, "full"}}
	must(t, w.BookAsSeen(t.Context(), w.ours, next, keyB))
	if f := w.truck().Next.Fuel; f.Stop == nil || f.Stop.At != along[6].ID {
		t.Fatalf("next load = %+v", f)
	}
	w.closeStop(along[6].ID, "building_work", 240*time.Hour)
	if f := w.truck().Next.Fuel; f.Stop != nil && f.Stop.At == along[6].ID || f.Chosen {
		t.Errorf("next load = %+v, want the plan to decide", f)
	}
	if err := w.SetFuel(t.Context(), w.ours, 1, next.FreightID, &FuelChoice{along[6].ID, "needed"}, "00000000-0000-4000-8000-0000000000f1"); !errors.Is(err, ErrClosed) {
		t.Errorf("%v, want that the station is closed", err)
	}
	w.arrive()
	if f := w.truck().Trip.Fuel; f == nil || f.Stop != nil && f.Stop.At == along[6].ID {
		t.Errorf("fuel = %+v", f)
	}
	w.arrive()
	w.wantIn("prague")
}

func TestStopClosesOnTheWay(t *testing.T) {
	const loads = time.Hour
	type hears struct {
		at     time.Duration // game time from the departure
		closes int
		reason string
	}
	for name, tc := range map[string]struct {
		hears
		wantBreak int
		writes    bool
	}{
		"while it loads":          {hears{loads / 2, 9, "power_cut"}, 8, false}, // 25 minutes earlier
		"on the way":              {hears{loads + 120*time.Minute, 9, "burst_pipe"}, 8, false},
		"at the stop before it":   {hears{loads + 225*time.Minute, 9, "burst_pipe"}, 8, false},
		"after the stop before":   {hears{loads + 226*time.Minute, 9, "burst_pipe"}, -1, false}, // it stands at the road later
		"right when it is there":  {hears{loads + 250*time.Minute, 9, "building_work"}, 9, false},
		"during the break":        {hears{loads + 251*time.Minute, 9, "power_cut"}, 9, false},
		"after the break":         {hears{loads + 296*time.Minute, 9, "power_cut"}, 9, false},
		"another stop":            {hears{loads + 120*time.Minute, 8, "power_cut"}, 9, false},
		"no fuel, but a car park": {hears{loads + 120*time.Minute, 9, "no_diesel"}, 9, false},
	} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}, keyA))
			planned := w.truck()
			var told []int64
			w.OnTruckChange = func(id int64) { told = append(told, id) }
			w.clock.advance(tc.at / 4)
			w.events()
			told = nil
			w.closeStop(along[tc.closes].ID, tc.reason, 3*day)
			w.clock.advance(lookLater)
			w.events()
			k := w.truck()
			where := stopOfStage(k.Trip.Segments, "break")
			if tc.wantBreak >= 0 && where != along[tc.wantBreak].ID || tc.wantBreak < 0 && where != "" {
				t.Errorf("stages = %+v, want the break at %d", k.Trip.Segments, tc.wantBreak)
			}
			if isNew := tc.wantBreak != 9; isNew != slices.Contains(told, 1) || isNew == equalJSON(k.Trip.Segments, planned.Trip.Segments) {
				t.Errorf("told %v, and the stages are %+v", told, k.Trip.Segments)
			}
			if m := w.messages(w.ours); len(m) != 0 {
				t.Errorf("messages = %+v, want none for less than half an hour", m)
			}
			if !equalJSON(w.asRival().Trip.Segments, k.Trip.Segments) {
				t.Error("others see something else")
			}
			w.arrive()
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

// If two stops in a row close, the break is much earlier, and the driver tells that.
func TestDriverWritesAboutClosedStops(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}, keyA))
	w.clock.advance(time.Hour / 2) // two of the game
	w.events()
	for _, i := range []int{7, 8} { // it does not want to go there, so nobody tells the driver
		w.closeStop(along[i].ID, "burst_pipe", 24*time.Hour)
	}
	if n := w.count(`SELECT count(*) FROM trip WHERE jsonb_array_length(plan->'shut') > 0`); n != 0 || len(w.messages(w.ours)) != 0 {
		t.Errorf("%d trips and %+v", n, w.messages(w.ours))
	}
	at := w.clock.now()
	w.closeStop(along[9].ID, "power_cut", 10*time.Hour)
	k := w.truck().Trip
	if where := stopOfStage(k.Segments, "break"); where != along[6].ID {
		t.Errorf("the break is at %s, want the last open stop %s", where, along[6].ID)
	}
	m := w.messages(w.ours)
	if len(m) != 1 || m[0].Kind != "closed" || m[0].Cause != "power_cut" || m[0].IsOpen || m[0].HasWay || len(m[0].Options) != 0 || m[0].Options == nil || m[0].Answer != nil || m[0].Fine != nil ||
		m[0].Near != along[9].Near || m[0].At != at.UnixMilli() || m[0].Until != at.UnixMilli() || !strings.Contains(m[0].Text, along[9].Near) || strings.HasPrefix(m[0].Text, "Something is wrong") {
		t.Errorf("messages = %+v", m)
	}
	if c, err := w.CountMessages(t.Context(), w.ours); err != nil || c != (MessageCount{Open: 0, Unread: 1}) {
		t.Errorf("count = %+v, %v", c, err)
	}
	if err := w.Answer(t.Context(), w.ours, m[0].ID, "wait"); !errors.Is(err, ErrTooLate) {
		t.Errorf("%v, want no answer to be possible", err)
	}
	if len(w.messages(w.rival)) != 0 {
		t.Error("the rival reads it, too")
	}
	w.arrive()
	w.wantIn("hamburg")
	if n := w.count(`SELECT count(*) FROM incident WHERE kind = 'closed'`); n != 1 {
		t.Errorf("%d incidents", n)
	}
}

func TestPumpClosesOnTheWay(t *testing.T) {
	for _, amount := range []string{fillUp, onlyNeeded} {
		t.Run(amount, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			w.tank(130)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day), Fuel: &FuelChoice{along[6].ID, amount}}, keyA))
			before := w.truck().Trip
			w.clock.advance(time.Hour / 2) // an hour on the road
			w.events()
			w.closeStop(along[6].ID, "no_diesel", 16*time.Hour)
			k := w.truck().Trip
			price := w.pricesOn(w.Game.clock.Day(w.clock.now())).at(along[7])
			adds(t, k.Fuel)
			if f := k.Fuel; f.Stop == nil || f.Stop.At != along[7].ID || f.Stop.Amount != amount || !f.Chosen || f.Stop.Price != price || f.Extra != nil || stopOfStage(k.Segments, "refuel") != along[7].ID {
				t.Fatalf("fuel = %+v at %+v, want the next station and its price of %d", f, f.Stop, price)
			}
			if amount == onlyNeeded && k.Fuel.Stop.Litres != before.Fuel.Stop.Litres {
				t.Errorf("%d litres, want %d as before", k.Fuel.Stop.Litres, before.Fuel.Stop.Litres)
			}
			if m := w.messages(w.ours); len(m) != 1 || m[0].Kind != "closed" || m[0].Cause != "no_diesel" || m[0].IsOpen {
				t.Errorf("messages = %+v", m)
			}
			if seen := w.asRival().Trip; seen.Fuel != nil || !equalJSON(seen.Segments, k.Segments) {
				t.Errorf("others see %+v", seen)
			}

			// That one closes, too. The price of the first one stays forgotten.
			w.closeStop(along[7].ID, "pump_repair", 24*time.Hour)
			w.change(changes{"fuelPerLitre": new(int64(400))})
			w.start(w.db)
			w.closeStop(along[8].ID, "burst_pipe", 24*time.Hour)
			k = w.truck().Trip
			adds(t, k.Fuel)
			if f := k.Fuel; f.Stop == nil || f.Stop.At != along[9].ID || f.Stop.Price < 300 || stopOfStage(k.Segments, "refuel") != along[9].ID {
				t.Errorf("fuel = %+v at %+v, want the station after it, which is expensive now", f, f.Stop)
			}
			if m := w.messages(w.ours); len(m) != 3 {
				t.Errorf("%d messages, want one for each", len(m))
			}
			last := k.Fuel
			w.arrive()
			w.wantIn("hamburg")
			if r := w.report(w.finished()[0].ID); !equalJSON(r.Fuel, last) || stopOfStage(r.Segments, "refuel") != along[9].ID {
				t.Errorf("report = %+v", r.Fuel)
			}
			if w.truck().Fuel.Litres != last.End {
				t.Errorf("tank = %+v, want %d litres", w.truck().Fuel, last.End)
			}
			w.wantBooksInOrder()
		})
	}
}

// Without any station that is open and in reach, the driver buys what is missing on the
// way, and nobody gets stuck.
func TestNoOpenPumpInReach(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.tank(130) // that is enough for 370 minutes
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day), Fuel: &FuelChoice{along[12].ID, fillUp}}, keyA))
	w.clock.advance((time.Hour + 45*time.Minute + 290*time.Minute) / 4) // with the break after 250 minutes
	w.events()
	// Only the last ones are still in front of it. It passes stop 13 with an empty tank.
	w.closeStop(along[13].ID, "building_work", 240*time.Hour)
	w.closeStop(along[12].ID, "building_work", 240*time.Hour)
	f := w.truck().Trip.Fuel
	adds(t, f)
	if f.Stop != nil && f.Stop.At != along[11].ID || f.Stop == nil && f.Extra == nil {
		t.Errorf("fuel = %+v at %+v", f, f.Stop)
	}
	if f.Stop != nil { // the one before it, as long as that is in front of the truck
		w.closeStop(along[11].ID, "power_cut", 10*time.Hour)
		if f = w.truck().Trip.Fuel; f.Stop != nil || f.Extra == nil || f.Extra.Litres != 65 || f.Extra.Price != 203 || f.End != 0 {
			t.Errorf("fuel = %+v, want 65 litres on the way", f)
		}
		adds(t, f)
	}
	w.arrive()
	w.wantIn("hamburg")
	w.wantBooksInOrder()
}

// whatHappens can come in any order while a truck is on its way.
var whatHappens = map[string]func(w *world, along []stops.Stop, rng *rand.Rand){
	"trouble": func(w *world, along []stops.Stop, rng *rand.Rand) {
		i, lasts, delay := rng.IntN(len(along)), time.Duration(1+rng.IntN(12))*time.Hour, time.Duration(10+rng.IntN(60))*time.Minute
		if place := i * int(lasts/time.Hour) % 3; place == 0 || i+1 == len(along) {
			w.putTrouble(along[i].ID, lasts, delay)
		} else {
			w.putBetween(along, i, 0.35*float64(place), lasts, delay)
		}
	},
	"breakdown": func(w *world, _ []stops.Stop, rng *rand.Rand) {
		w.breakDownNow(time.Duration(rng.IntN(500))*time.Minute, "belt")
	},
	"check": func(w *world, along []stops.Stop, rng *rand.Rand) {
		w.putCheck(along[rng.IntN(len(along))].ID, time.Duration(2+rng.IntN(10))*time.Hour)
	},
	"closed for the break": func(w *world, _ []stops.Stop, rng *rand.Rand) {
		w.closeNext(rng, "break", "power_cut", "burst_pipe", "building_work")
	},
	"closed for fuel": func(w *world, _ []stops.Stop, rng *rand.Rand) {
		w.closeNext(rng, "refuel", "no_diesel", "pump_repair", "power_cut", "building_work")
	},
	"other closed stops": func(w *world, along []stops.Stop, rng *rand.Rand) {
		for range 3 {
			w.closeStop(along[rng.IntN(len(along))].ID, "burst_pipe", time.Duration(1+rng.IntN(24))*time.Hour)
		}
	},
}

// inOrder mixes them, so that the four that matter most come in every order after 24
// trips.
func inOrder(rng *rand.Rand, names []string, n int) []string {
	four := []string{"trouble", "breakdown", "check", "closed for fuel"}
	for i := len(four); i > 1; i-- {
		k := n % i
		n /= i
		four[i-1], four[k] = four[k], four[i-1]
	}
	list := slices.Clone(names)
	rng.Shuffle(len(list), func(i, k int) { list[i], list[k] = list[k], list[i] })
	next := 0
	for i, name := range list {
		if slices.Contains(four, name) {
			list[i] = four[next]
			next++
		}
	}
	return list
}

func TestInOrder(t *testing.T) {
	seen := map[string]bool{}
	for n := range 24 {
		list := inOrder(rand.New(rand.NewPCG(uint64(n), 1)), []string{"trouble", "breakdown", "check", "closed for fuel", "x", "y"}, n)
		seen[strings.Join(slices.DeleteFunc(slices.Clone(list), func(s string) bool { return s == "x" || s == "y" }), " ")] = true
		if slices.Sort(list); !slices.Equal(list, []string{"breakdown", "check", "closed for fuel", "trouble", "x", "y"}) {
			t.Fatalf("list = %v", list)
		}
	}
	if len(seen) != 24 {
		t.Errorf("only %d orders", len(seen))
	}
}

// breakDownNow lets our truck break down at some point of its road, if it still gets
// there.
func (w *world) breakDownNow(at time.Duration, cause string) {
	w.t.Helper()
	w.breakDownOn(-1, at, cause)
}

// breakDownOn does so on one of its legs, or on the last one for -1.
func (w *world) breakDownOn(leg int, at time.Duration, cause string) {
	w.t.Helper()
	var trip int64
	w.scan(&trip, `SELECT coalesce(max(id), 0) FROM trip WHERE truck_id = 1 AND state = 'active'`)
	if trip == 0 {
		return
	}
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		r, err := w.lockTrip(w.t.Context(), tx, trip)
		if err != nil {
			return err
		}
		if leg < 0 {
			leg = len(r.plan.legs) - 1
		}
		if when, point, ok := w.when(r.plan, leg, at); ok && when.After(w.clock.now()) {
			return schedule(w.t.Context(), tx, when, breakDown, breakDownPayload{trip, leg, point.Milliseconds(), cause})
		}
		return nil
	}))
	w.events()
}

// closeNext closes the stop where our truck wants to go next for something.
func (w *world) closeNext(rng *rand.Rand, kind string, reasons ...string) {
	w.t.Helper()
	k := w.truck()
	if k.Trip == nil {
		return
	}
	for _, s := range k.Trip.Segments {
		if s.Kind == kind && s.Stop != nil && s.EndsAt > w.clock.now().UnixMilli() {
			w.closeStop(s.Stop.ID, reasons[rng.IntN(len(reasons))], time.Duration(3+rng.IntN(60))*time.Hour)
			return
		}
	}
}

// Whatever happens on a trip, and in which order: what is over stays as it was, to the
// millisecond, and the truck never fills up twice or stands at a stop that was closed
// when it came.
func TestThePastNeverChanges(t *testing.T) {
	names := []string{}
	for name := range whatHappens {
		names = append(names, name)
	}
	slices.Sort(names)
	for seed := range uint64(6) {
		t.Run(string(rune('A'+seed)), func(t *testing.T) {
			rng := rand.New(rand.NewPCG(seed, 77))
			w, along := newPumps(t, 25*time.Minute)
			moved, told, met := 0, 0, map[string]int{}
			for i := range 20 {
				w.exec(`UPDATE trouble SET ends_at = $1 WHERE ends_at > $1`, w.clock.now()) // a new road
				w.exec(`UPDATE closure SET ends_at = $1 WHERE ends_at > $1`, w.clock.now())
				must(t, w.loadTrouble(t.Context()))
				_, err := w.loadClosures(t.Context())
				must(t, err)
				w.park(1, "prague")
				w.tank(100 + rng.IntN(120))
				w.exec(`UPDATE driver SET hours = '{}', hours_at = $1`, w.clock.now().Add(-day))
				id := w.need(sim.Curtain, "prague", "hamburg", float64(20+rng.IntN(9)))
				o := Order{TruckID: 1, FreightID: id, Fuel: &FuelChoice{along[2+rng.IntN(9)].ID, []string{fillUp, onlyNeeded}[rng.IntN(2)]}}
				key := "00000000-0000-4000-8000-" + strings.Repeat("0", 10) + string(rune('a'+i/10)) + string(rune('0'+i%10))
				must(t, w.Dispatch(t.Context(), w.ours, o, key))
				order := inOrder(rng, names, int(seed)*20+i)
				seen, at := w.truck().Trip, w.clock.now()
				station := seen.Fuel.Stop.At
				for n := 0; ; {
					k := w.truck()
					if k.Trip == nil {
						break
					}
					now := w.clock.now().UnixMilli()
					for i, s := range seen.Segments {
						if s.StartsAt >= at.UnixMilli() {
							break
						}
						is := k.Trip.Segments[i]
						if s.EndsAt <= at.UnixMilli() && !equalJSON(is, s) || is.StartsAt != s.StartsAt || is.Kind != s.Kind || is.EndsAt < min(s.EndsAt, at.UnixMilli()) {
							t.Fatalf("trip %d, stage %d was %+v and is %+v, after %v", i, i, s, is, at)
						}
					}
					adds(t, k.Trip.Fuel)
					if f := k.Trip.Fuel.Stop; f != nil && f.At != station {
						station, moved = f.At, moved+1
					}
					seen, at = k.Trip, w.clock.now()
					if n < len(names) && rng.IntN(4) == 0 {
						whatHappens[order[n]](w, along, rng)
						n++
						continue // and look again at the same moment
					}
					if rng.IntN(3) == 0 { // the player answers something
						for _, m := range w.messages(w.ours) {
							if m.IsOpen && len(m.Options) > 0 {
								c := m.Options[rng.IntN(len(m.Options))]
								must(t, ignore(w.Answer(t.Context(), w.ours, m.ID, c.ID), ErrTooLate))
								if now := w.truck().Trip; now != nil && m.Kind != "too_heavy" && now.ArrivesAt != c.ArrivesAt {
									t.Errorf("%s of %s: it arrives at %d, promised %d", c.ID, m.Kind, now.ArrivesAt, c.ArrivesAt)
								}
								break
							}
						}
						continue
					}
					w.clock.advance(time.Duration(1+rng.IntN(8*60)) * time.Second)
					w.events()
					_ = now
				}
				w.wantIn("hamburg")
				r := w.report(w.finished()[0].ID)
				if kinds := kindsOf(r.Segments); len(kinds)-len(slices.DeleteFunc(slices.Clone(kinds), func(s string) bool { return s == "refuel" })) > 1 {
					t.Errorf("stages = %v, want one stop for fuel at most", kinds)
				}
				wantNoGaps(t, r.Segments)
				for _, s := range r.Segments {
					met[s.Kind]++
				}
				told += w.count(`SELECT count(*) FROM incident WHERE kind = 'closed' AND trip_id = (SELECT max(id) FROM trip)`)
				w.neverStoodAtAClosedStop()
			}
			if moved < 3 || told < 3 || met["check"] < 3 || met["wait"] < 3 || met["repair"] < 3 || met["refuel"] < 12 {
				t.Errorf("fuel somewhere else %d times, %d messages, met %v", moved, told, met)
			}
			w.wantBooksInOrder()
		})
	}
}

// neverStoodAtAClosedStop looks at the last trip.
func (w *world) neverStoodAtAClosedStop() {
	w.t.Helper()
	// Whoever has left the road for a stop already still gets in, but here all are at the
	// road.
	if n := w.count(`SELECT count(*) FROM trip_segment s JOIN closure c ON c.stop_id = s.stop_id AND s.starts_at > c.starts_at AND s.starts_at < c.ends_at
		WHERE s.trip_id = (SELECT max(id) FROM trip) AND (s.kind = 'refuel' OR s.kind IN ('break', 'rest') AND NOT c.only_fuel)`); n != 0 {
		w.t.Errorf("the truck stood %d times at a closed stop", n)
	}
}

// A closed stop is a real event, so it changes a trip from before the update, too. Such a
// trip knows nothing about closed stops, and an older one nothing about fuel.
func TestOldTripsHearOfClosedStops(t *testing.T) {
	for name, forget := range map[string]string{"from v0.12.0": `plan - 'shut' - 'fuel'`, "from before": `plan - 'shut'`} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			w.dispatch(keyA)
			w.exec(`UPDATE trip SET plan = ` + forget)
			if strings.Contains(forget, "fuel") {
				w.exec(`UPDATE trip SET tank = NULL`)
			}
			before := w.truck().Trip
			w.clock.advance(20 * time.Minute)
			w.events()
			if !equalJSON(w.truck().Trip, before) {
				t.Fatal("the trip has changed without a reason")
			}
			var costs, is [6]int64
			read := func(into *[6]int64) {
				w.scan(&into[0], `SELECT fuel FROM trip`)
				w.scan(&into[1], `SELECT tolls FROM trip`)
				w.scan(&into[2], `SELECT upkeep FROM trip`)
				w.scan(&into[3], `SELECT wages FROM trip`)
			}
			read(&costs)
			i := slices.IndexFunc(along, func(s stops.Stop) bool { return s.ID == stopOfStage(before.Segments, "break") })
			w.closeStop(along[i].ID, "power_cut", 10*time.Hour)
			k := w.truck().Trip
			if where := stopOfStage(k.Segments, "break"); where != along[i-1].ID {
				t.Errorf("the break is at %s, want %s", where, along[i-1].ID)
			}
			if read(&is); is != costs {
				t.Errorf("costs = %v, want %v", is, costs)
			}
			w.arrive()
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

func TestAdminClosesAStop(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	start := func(reason, city string, hours int) (c ClosureView, err error) {
		err = w.StartClosure(t.Context(), reason, city, hours, func(_ pgx.Tx, v ClosureView) error { c = v; return nil })
		return c, err
	}
	for _, bad := range [][]any{{"ufo", "prague", 5}, {"power_cut", "atlantis", 5}, {"power_cut", "prague", 0}, {"power_cut", "prague", 241}} {
		if _, err := start(bad[0].(string), bad[1].(string), bad[2].(int)); !errors.As(err, new(Invalid)) && !errors.Is(err, ErrNotFound) {
			t.Errorf("%v: %v, want it refused", bad, err)
		}
	}
	// None of the test stops is near Prague, so one gets there.
	var near stops.Stop
	for _, s := range stops.All() {
		if s.Trucks && s.Fuel && s.Lon > 14.2 && s.Lon < 14.7 && s.Lat > 49.9 && s.Lat < 50.2 {
			near = s
		}
	}
	var list []roadStop
	ids := []string{near.ID}
	list = append(list, roadStop{ID: near.ID, At: (20 * time.Minute).Milliseconds()})
	for i, s := range along[1:] {
		list, ids = append(list, roadStop{ID: s.ID, At: (time.Duration(i+2) * 25 * time.Minute).Milliseconds()}), append(ids, s.ID)
	}
	w.setStops(list, ids)
	w.tank(130)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{near.ID, fillUp}}, keyA))
	var told []int64
	w.OnTruckChange = func(id int64) { told = append(told, id) }
	c, err := start("pump_repair", "prague", 240)
	must(t, err)
	if c.Stop == nil || c.Stop.ID != near.ID || !slices.Contains(told, 0) {
		t.Errorf("closed %+v, told %v", c, told)
	}
	w.events()
	k := w.truck().Trip
	if f := k.Fuel.Stop; f == nil || f.At != along[1].ID {
		t.Errorf("fuel = %+v, want the station after it", f)
	}
	all, err := w.Closures(t.Context())
	must(t, err)
	if len(all) != 1 || !all[0].ByAdmin || all[0].ID != c.ID || all[0].EndsAt-all[0].StartsAt != (60*time.Hour).Milliseconds() {
		t.Errorf("closures = %+v", all)
	}
	if _, err := start("no_diesel", "prague", 5); !errors.As(err, new(Invalid)) {
		t.Errorf("closing it twice: %v", err)
	}

	// Open again. The trip keeps its new plan.
	news := w.ClosureNews()
	must(t, w.EndClosure(t.Context(), c.ID, opens))
	w.clock.advance(lookLater)
	w.events()
	if all, _ = w.Closures(t.Context()); len(all) != 0 || w.ClosureNews() <= news {
		t.Errorf("closures = %+v, news %d after %d", all, w.ClosureNews(), news)
	}
	w.breakDownNow(5*time.Minute, "belt") // and also when it is planned again
	w.clock.advance(5 * time.Minute)
	w.events()
	if is := w.truck().Trip; !equalJSON(is.Fuel, k.Fuel) || stageOf(is.Segments, "repair") == nil {
		t.Errorf("fuel = %+v, want %+v", is.Fuel, k.Fuel)
	}
	if err := w.EndClosure(t.Context(), c.ID, opens); !errors.Is(err, ErrEventEnded) {
		t.Errorf("opening it twice: %v", err)
	}
	w.arrive()
	w.wantIn("hamburg")
}

// Two servers work on one database. One of them closes a stop, and the other one sends a
// truck there before it has heard of it.
func TestTripSetsOutWhileAStopCloses(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}
	why := sim.Closings[0]
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		_, err := w.beginClosure(t.Context(), tx, why, along[9].ID, 10*time.Hour, false)
		return err
	}))
	must(t, other.Dispatch(t.Context(), w.ours, order, keyA)) // it knows nothing
	w.events()
	if where := stopOfStage(w.truck().Trip.Segments, "break"); where != along[8].ID {
		t.Errorf("the break is at %s, want %s", where, along[8].ID)
	}

	// Both at the same moment: the trip is there only after the other one has looked.
	w.arrive()
	w.park(1, "prague")
	w.exec(`UPDATE closure SET ends_at = $1`, w.clock.now())
	w.exec(`UPDATE driver SET hours = '{}'`)
	order.FreightID = w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		if _, err := w.beginClosure(t.Context(), tx, why, along[9].ID, 10*time.Hour, false); err != nil {
			return err
		}
		return other.Dispatch(t.Context(), w.ours, order, keyB) // in a transaction of its own
	}))
	w.events()
	if where := stopOfStage(w.truck().Trip.Segments, "break"); where != along[9].ID {
		t.Fatalf("the break is at %s, so the test does not test it", where)
	}
	w.clock.advance(lookLater)
	w.events()
	if where := stopOfStage(w.truck().Trip.Segments, "break"); where != along[8].ID {
		t.Errorf("the break is at %s, want %s a moment later", where, along[8].ID)
	}
	told := 0
	other.OnTruckChange = func(id int64) { told++ }
	news := other.ClosureNews()
	other.refreshClosures(t.Context())
	other.refreshClosures(t.Context())
	if told != 1 || other.ClosureNews() <= news {
		t.Errorf("the other server tells it %d times, news %d after %d", told, other.ClosureNews(), news)
	}
}

func TestLeavesGap(t *testing.T) {
	road := func(at ...int) (list []roadStop) {
		for i, n := range at {
			list = append(list, roadStop{ID: string(rune('a' + i)), At: (time.Duration(n) * time.Minute).Milliseconds()})
		}
		return list
	}
	for _, tc := range []struct {
		drive  int
		at     []int
		closed map[string]bool
		want   bool
	}{
		{200, []int{40, 80, 120, 160}, nil, true}, // 40 to 120 minutes
		{200, []int{40, 70, 100, 160}, nil, false},
		{200, []int{40, 70, 101, 160}, nil, true},
		{200, []int{40, 70, 100, 160}, map[string]bool{"c": false}, true}, // the next one is closed, too
		{200, []int{40, 70, 100, 160}, map[string]bool{"c": true}, false}, // but only its pumps
		{200, []int{100, 30}[:1], nil, false},                             // does not pass it at all
		{60, []int{20, 30}, nil, false},                                   // a road ends at a place
		{90, []int{20, 30}, nil, true},
	} {
		if got := leavesGap(time.Duration(tc.drive)*time.Minute, road(tc.at...), "b", tc.closed); got != tc.want {
			t.Errorf("%+v leaves a gap: %v", tc, got)
		}
	}
}

// Chance never closes a stop without which a road has no other place for more than an
// hour. How many are closed is in the tests of the rules.
func TestChanceClosesStops(t *testing.T) {
	w := newWholeWorld(t)
	w.quiet()
	w.exec(`DELETE FROM game_event`)
	all := forTrucks()
	rng := rand.New(rand.NewPCG(5, 6))
	// Three roads through real stops, in no real order, some of them far apart. One needs
	// a detour.
	var roads [][]roadStop
	for n := range 3 {
		var list []roadStop
		at := time.Duration(0)
		for {
			if at += time.Duration(5+rng.IntN(40)) * time.Minute; at >= drive {
				break
			}
			s := roadStop{ID: all[(n*1000+len(list)*7)%len(all)].ID, At: at.Milliseconds()}
			if len(list)%5 == 4 {
				s.Back, s.In, s.Out = s.At, 1, 1
			}
			list = append(list, s)
		}
		roads = append(roads, list)
	}
	for n, list := range roads {
		var ids []string
		for _, s := range list {
			if s.In == 0 {
				ids = append(ids, s.ID)
			}
		}
		w.exec(`UPDATE route_cache SET stops = $1, stop_ids = $2 WHERE id = (SELECT min(id) + $3 FROM route_cache WHERE from_place IS NOT NULL)`, list, ids, n)
	}
	w.chances = true
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.scheduleClosure(t.Context(), tx) }))
	reasons, begins := map[string]int{}, w.clock.now()
	for range 700 { // half of them only look once more for trips
		var next time.Time
		w.scan(&next, `SELECT min(run_at) FROM game_event WHERE done_at IS NULL`)
		w.clock.advance(max(next.Sub(w.clock.now()), 0) + time.Millisecond)
		w.events()
		closed, err := closedNow(t.Context(), w.db, w.clock.now())
		must(t, err)
		for _, list := range roads {
			last := time.Duration(0)
			isGap := false
			for _, s := range append(slices.Clone(list), roadStop{ID: "the end", At: drive.Milliseconds()}) {
				if onlyFuel, isClosed := closed[s.ID]; isClosed && !onlyFuel {
					isGap = true
					continue
				}
				if isGap && ms(s.At)-last > sim.WithoutPlace {
					t.Fatalf("no place from %v to %v", last, ms(s.At))
				}
				last, isGap = ms(s.At), false
			}
		}
	}
	list, err := w.db.Query(t.Context(), `SELECT reason, count(*) FROM closure GROUP BY reason`)
	must(t, err)
	var reason string
	var n int
	_, err = pgx.ForEachRow(list, []any{&reason, &n}, func() error { reasons[reason] = n; return nil })
	must(t, err)
	many := 0
	for _, n := range reasons {
		many += n
	}
	// So many stops close while so much time passes, if chance keeps to the rules.
	withFuel := 0
	for _, s := range all {
		if s.Fuel {
			withFuel++
		}
	}
	expected := float64(4*w.clock.now().Sub(begins)) / float64(sim.PauseBetweenClosures(len(all), withFuel))
	if many < 300 || float64(many) < 0.8*expected || float64(many) > 1.2*expected || len(reasons) != len(sim.Closings) {
		t.Errorf("%d have closed, want about %.0f. By reason: %v", many, expected, reasons)
	}
	if n := w.count(`SELECT count(*) FROM closure c WHERE by_admin OR only_fuel <> (reason IN ('no_diesel', 'pump_repair'))`); n != 0 {
		t.Errorf("%d closures are wrong", n)
	}
	for _, s := range all {
		if !s.Fuel {
			if n := w.count(`SELECT count(*) FROM closure WHERE only_fuel AND stop_id = '` + s.ID + `'`); n != 0 {
				t.Fatalf("%s has no fuel at all", s.ID)
			}
			break
		}
	}
}

func TestClosureForThePage(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.closeStop(along[2].ID, "power_cut", 8*time.Hour)
	w.exec(`INSERT INTO closure (stop_id, reason, only_fuel, starts_at, ends_at) VALUES ('gone', 'power_cut', false, $1, $2)`, w.clock.now(), w.clock.now().Add(day))
	list, err := w.Closures(t.Context())
	must(t, err)
	data, err := json.Marshal(list)
	must(t, err)
	var got []map[string]any
	must(t, json.Unmarshal(data, &got))
	if len(got) != 1 {
		t.Fatalf("closures = %s, want no stop that the map does not have", data)
	}
	keys := func(m map[string]any) (list []string) {
		for k := range m {
			list = append(list, k)
		}
		slices.Sort(list)
		return list
	}
	if k := keys(got[0]); !slices.Equal(k, []string{"endsAt", "id", "onlyFuel", "reason", "startsAt", "stop"}) {
		t.Errorf("keys = %v", k)
	}
	if k := keys(got[0]["stop"].(map[string]any)); !slices.Equal(k, []string{"fuel", "id", "kind", "lat", "lon", "name", "near"}) {
		t.Errorf("keys of the stop = %v", k)
	}
	w.clock.advance(2 * time.Hour)
	if list, _ = w.Closures(t.Context()); len(list) != 0 || len(w.shutOn([]leg{{LegView: LegView{}, Stops: []roadStop{{ID: along[2].ID}}}})) != 0 {
		t.Errorf("closures = %+v, want none after two real hours", list)
	}
	for _, c := range sim.Closings {
		if text := story.FromTheRoad(w.rng, story.Closed+c.ID, "Nossen", 40); strings.HasPrefix(text, "Something is wrong") {
			t.Errorf("%s has no words", c.ID)
		}
	}
}

// An admin can close every stop on a road. Whoever is on it already, and whoever sets out
// then, still gets there.
func TestEveryStopIsClosed(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	w.tank(130) // not enough for the whole way
	send := func(key string) {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}, key))
	}
	order := Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day), Fuel: &FuelChoice{along[7].ID, fillUp}}
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	w.clock.advance(time.Hour / 2)
	w.events()
	for _, s := range along {
		w.closeStop(s.ID, "building_work", 240*time.Hour)
	}
	k := w.truck().Trip
	if stop := stageOf(k.Segments, "break"); stop == nil || stop.Stop != nil || k.Fuel.Stop != nil || k.Fuel.Extra == nil {
		t.Errorf("stages = %+v, fuel = %+v, want a break at the side of the road, and fuel from somewhere", k.Segments, k.Fuel)
	}
	w.arrive()
	w.wantIn("hamburg")
	if n := w.count(`SELECT count(*) FROM incident WHERE kind = 'closed'`); n == 0 || n > len(along) {
		t.Errorf("%d messages for one trip", n)
	}

	w.park(1, "prague")
	w.tank(130)
	w.exec(`UPDATE driver SET hours = '{}'`)
	send(keyB)
	if f := w.truck().Trip.Fuel; f.Stop == nil || f.Stop.City == nil || f.Extra != nil {
		t.Errorf("fuel = %+v, want the station of the city, which never closes", f)
	}
	w.arrive()
	w.wantIn("hamburg")
	w.wantBooksInOrder()
}

// A way around a trouble skips the station where the driver wants to fill up. If the tank
// is not enough without it, he takes the next one, and the answer has shown that already.
func TestWayAroundThePump(t *testing.T) {
	for litres, want := range map[int]int{160: 7, 300: 0} {
		t.Run(fmt.Sprintf("%d litres", litres), func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
			w.tank(litres)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day), Fuel: &FuelChoice{along[6].ID, fillUp}}, keyA))
			w.putTrouble(along[6].ID, 12*time.Hour, 60*time.Minute)
			w.ways()
			m := w.question()
			around := option(m, goAround)
			must(t, w.Answer(t.Context(), w.ours, m.ID, goAround))
			k := w.truck().Trip
			adds(t, k.Fuel)
			if f := k.Fuel; f.Extra != nil || (f.Stop == nil) != (want == 0) || want > 0 && f.Stop.At != along[want].ID || stageOf(k.Segments, "wait") != nil {
				t.Errorf("fuel = %+v at %+v, want %d", f, f.Stop, want)
			}
			if k.ArrivesAt != around.ArrivesAt {
				t.Errorf("it arrives at %d, promised %d", k.ArrivesAt, around.ArrivesAt)
			}
			w.arrive()
			w.wantIn("hamburg")
			if r := w.report(w.finished()[0].ID); r.Profit != around.Profit || !equalJSON(r.Fuel, k.Fuel) {
				t.Errorf("profit = %d with %+v, promised %d", r.Profit, r.Fuel, around.Profit)
			}
			w.wantBooksInOrder()
		})
	}
}
