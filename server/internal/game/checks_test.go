package game

import (
	"errors"
	"math"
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

const checkLasts = sim.CheckTakes / 4 // real time

// putCheck lets the police stand next to a stop from now on.
func (w *world) putCheck(stop string, lasts time.Duration) (id int64) {
	w.t.Helper()
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) (err error) {
		id, err = w.beginTrouble(w.t.Context(), tx, WeightCheck, stop, lasts, sim.CheckTakes, false)
		return err
	}))
	w.events()
	return id
}

func (w *world) asRival() TruckView {
	w.t.Helper()
	list, err := w.Trucks(w.t.Context(), w.rival, 1)
	must(w.t, err)
	return list[0]
}

func kindsOf(segments []SegmentView) (list []string) {
	for _, s := range segments {
		list = append(list, s.Kind)
	}
	return list
}

func wantNoGaps(t *testing.T, segments []SegmentView) {
	t.Helper()
	for i, s := range segments {
		if s.EndsAt < s.StartsAt || i > 0 && s.StartsAt != segments[i-1].EndsAt {
			t.Errorf("stage %d of %+v does not follow the one before it", i, segments)
		}
	}
}

func TestACheckIsASecret(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	heavy := w.need(sim.Curtain, "prague", "hamburg", 28)
	before := w.quote(Order{TruckID: 1, FreightID: heavy})
	w.putCheck(along[3].ID, 12*time.Hour)
	if q := w.quote(Order{TruckID: 1, FreightID: heavy}); !equalJSON(q, before) {
		t.Errorf("the quote with a check on the road is %+v, want %+v", q, before)
	}
	var told []int64
	w.OnTruckChange = func(id int64) { told = append(told, id) }
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: heavy}, keyA))
	told = nil
	mine, others := w.truck(), w.asRival()
	if *mine.Trip.Tonnes != 28 || *others.Trip.Tonnes > 25 || others.Trip.TooHeavy != 0 {
		t.Errorf("we have %g t and others see %g t, want 28 and a legal weight", *mine.Trip.Tonnes, *others.Trip.Tonnes)
	}
	w.putCheck(along[5].ID, 12*time.Hour) // and one more, for a trip on the road
	w.clock.advance(time.Millisecond)
	w.events()
	if !equalJSON(w.truck(), mine) || !equalJSON(w.asRival(), others) || len(told) != 0 {
		t.Errorf("truck = %+v and %d messages to everybody, want nothing new", w.truck(), len(told))
	}
	if !equalJSON(mine.Trip.Segments, before.Segments) {
		t.Errorf("stages = %+v, want those of the quote", mine.Trip.Segments)
	}
	must(t, w.loadTrouble(t.Context()))
	if len(w.Trouble()) != 0 || len(w.messages(w.ours)) != 0 {
		t.Errorf("players see %+v and %+v", w.Trouble(), w.messages(w.ours))
	}
	if list, err := w.Checks(t.Context()); err != nil || len(list) != 2 || list[0].Near != along[3].Near || list[0].Kind != WeightCheck || list[0].DelayMinutes != 10 {
		t.Errorf("an admin sees %+v, %v", list, err)
	}
}

func TestLegalTruckAtACheck(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 25)}, keyA))
	planned, others := w.truck().Trip, w.asRival().Trip
	if *others.Tonnes != 25 {
		t.Errorf("others see %g t, want the real weight if it is legal", *others.Tonnes)
	}
	w.putCheck(along[3].ID, 12*time.Hour)
	at := time.UnixMilli(planned.DepartedAt).Add((time.Hour + 100*time.Minute) / 4)
	w.clock.advance(at.Sub(w.clock.now()) - time.Millisecond)
	w.events()
	if !equalJSON(w.truck().Trip.Segments, planned.Segments) {
		t.Error("a moment before it, nobody may know")
	}
	w.clock.advance(time.Millisecond)
	w.events()
	k := w.truck().Trip
	stage := stageOf(k.Segments, "check")
	if stage == nil || stage.StartsAt != at.UnixMilli() || stage.EndsAt != at.Add(checkLasts).UnixMilli() || *stage.Cause != WeightCheck || stage.Stop == nil || stage.Stop.ID != along[3].ID {
		t.Fatalf("stages = %+v, want ten game minutes at %s", k.Segments, along[3].ID)
	}
	if k.ArrivesAt != at.Add(checkLasts).UnixMilli()+planned.ArrivesAt-at.UnixMilli() || stageOf(k.Segments, "unload_rest") != nil || k.TooHeavy != 0 || k.Check != nil {
		t.Errorf("trip = %+v", k)
	}
	if len(w.messages(w.ours)) != 0 {
		t.Error("the driver does not write about that")
	}
	seen := w.asRival().Trip
	if !slices.Equal(kindsOf(seen.Segments), kindsOf(others.Segments)) || !equalJSON(seen.Segments[:2], others.Segments[:2]) {
		t.Errorf("others see %+v, want no trace of it in %+v", seen.Segments, others.Segments)
	}
	wantNoGaps(t, seen.Segments)
	w.arrive()
	w.wantIn("hamburg")
	if r := w.report(1); stageOf(r.Segments, "check") == nil || r.Costs.Fines != 0 || r.Costs.Service != 0 {
		t.Errorf("report = %+v", r)
	}
	w.wantBooksInOrder()
}

func TestTooHeavyAtACheck(t *testing.T) {
	for _, answer := range []string{"quick", "cheap", ""} {
		t.Run("answer "+answer, func(t *testing.T) {
			w, along := newRoad(t, 25*time.Minute)
			load := w.need(sim.Curtain, "prague", "hamburg", 28)
			q := w.quote(Order{TruckID: 1, FreightID: load})
			if q.TooHeavy != 3 || q.Check == nil || q.Check.Fine != 240*sim.Euro || q.Costs.Fines != 0 {
				t.Fatalf("quote = %+v", q)
			}
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
			w.book(w.need(sim.Curtain, "hamburg", "kiel", 20), keyB)
			w.putCheck(along[3].ID, 12*time.Hour)
			w.putCheck(along[5].ID, 12*time.Hour)
			planned := w.truck()
			if planned.Trip.TooHeavy != 3 || planned.Trip.Check == nil {
				t.Errorf("trip = %+v, want it to say what can happen", planned.Trip)
			}
			at := time.UnixMilli(planned.Trip.DepartedAt).Add((time.Hour + 100*time.Minute) / 4)
			w.clock.advance(at.Sub(w.clock.now()))
			w.events()

			k, m := w.truck(), w.question()
			weighed := at.Add(checkLasts)
			rest := stageOf(k.Trip.Segments, "unload_rest")
			if rest == nil || rest.StartsAt != weighed.UnixMilli() || *rest.Cause != "too_heavy" || rest.Stop == nil || rest.Stop.ID != along[3].ID ||
				rest.EndsAt != weighed.Add(sim.DecideWithin+sim.CheapHelp.Comes/4).UnixMilli() {
				t.Fatalf("stages = %+v", k.Trip.Segments)
			}
			if k.Trip.TooHeavy != 3 || k.Trip.Check != nil || k.Next.DepartsAt != k.Trip.ArrivesAt {
				t.Errorf("trip = %+v and then %+v", k.Trip, k.Next)
			}
			if m.Kind != "too_heavy" || m.Cause != "too_heavy" || m.Near != along[3].Near || m.Fine == nil || *m.Fine != 240*sim.Euro || m.Until != weighed.Add(sim.DecideWithin).UnixMilli() || len(m.Options) != 2 {
				t.Errorf("message = %+v", m)
			}
			// Others see a break, and nothing that says why.
			seen := w.asRival().Trip
			if stageOf(seen.Segments, "check") != nil || stageOf(seen.Segments, "unload_rest") != nil || seen.TooHeavy != 0 || seen.Check != nil {
				t.Errorf("others see %+v", seen)
			}
			if b := stageOf(seen.Segments, "break"); b == nil || b.StartsAt != at.UnixMilli() || b.EndsAt != rest.EndsAt || b.Cause != nil {
				t.Errorf("others see %+v, want a break from the check until the other truck has come", seen.Segments)
			}
			wantNoGaps(t, seen.Segments)

			w.clock.advance(5 * time.Minute)
			m = w.question()
			quick, cheap := option(m, "quick"), option(m, "cheap")
			if quick.ArrivesAt >= cheap.ArrivesAt || cheap.ArrivesAt >= k.Trip.ArrivesAt || quick.Price != sim.QuickHelp.Price || cheap.Price != sim.CheapHelp.Price {
				t.Errorf("quick = %+v, cheap = %+v, without an answer %d", quick, cheap, k.Trip.ArrivesAt)
			}
			price := sim.CheapHelp.Price
			if answer != "" {
				for range 2 {
					must(t, w.Answer(t.Context(), w.ours, m.ID, answer))
				}
				if err := w.Answer(t.Context(), w.ours, m.ID, "wait"); !errors.Is(err, ErrAnswered) {
					t.Errorf("another answer: %v", err)
				}
				price = option(m, answer).Price
				if got := w.truck().Trip.ArrivesAt; got != option(m, answer).ArrivesAt {
					t.Errorf("arrives at %d, want %d as promised", got, option(m, answer).ArrivesAt)
				}
			} else {
				w.clock.advance(sim.DecideWithin)
				if err := w.Answer(t.Context(), w.ours, m.ID, "quick"); !errors.Is(err, ErrTooLate) {
					t.Errorf("a late answer: %v", err)
				}
			}
			end := time.UnixMilli(stageOf(w.truck().Trip.Segments, "unload_rest").EndsAt)
			w.clock.advance(end.Sub(w.clock.now()))
			w.events()
			if k := w.truck().Trip; k.TooHeavy != 0 || k.Check != nil || *k.Tonnes != 28 {
				t.Errorf("trip = %+v, want a legal weight from now on", k)
			}
			cash := w.cash()
			w.arrive()
			w.arrive() // the second check has made it later
			w.wantTrip("kiel")
			r := w.report(1)
			if r.Costs.Fines != 240*sim.Euro || r.Costs.Service != price || r.Income != q.Income-r.Penalty || r.TooHeavy != 3 {
				t.Errorf("report = %+v, want the fine, %d for the other truck, and the whole pay", r, price)
			}
			if got := w.cash() - cash; got != r.Profit {
				t.Errorf("the trip brought %d, want %d", got, r.Profit)
			}
			checks := 0
			for _, s := range r.Segments {
				if s.Kind == "check" {
					checks++
				}
			}
			if checks != 2 || len(w.messages(w.ours)) != 1 {
				t.Errorf("%d checks and %d messages, want the second check to find nothing", checks, len(w.messages(w.ours)))
			}
			if line := w.lines("trip_costs"); line[0].Parts["fines"] != -24_000 {
				t.Errorf("statement = %+v", line[0])
			}
			w.wantBooksInOrder()
		})
	}
}

// The player can decide while the police is still looking at the papers.
func TestAnswerDuringTheCheck(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 30)}, keyA))
	w.putCheck(along[3].ID, 12*time.Hour)
	w.clock.advance(160 * time.Minute / 4)
	w.events()
	m := w.question()
	must(t, w.Answer(t.Context(), w.ours, m.ID, "quick"))
	k := w.truck().Trip
	check, rest := stageOf(k.Segments, "check"), stageOf(k.Segments, "unload_rest")
	if check == nil || rest == nil || check.EndsAt-check.StartsAt != checkLasts.Milliseconds() || rest.EndsAt-rest.StartsAt != (sim.QuickHelp.Comes/4).Milliseconds() || k.ArrivesAt != option(m, "quick").ArrivesAt {
		t.Errorf("stages = %+v, want the check to end as planned and then the other truck", k.Segments)
	}
	w.arrive()
	w.wantIn("hamburg")
}

func TestWhoMeetsACheck(t *testing.T) {
	checked := func(w *world) int { return w.count(`SELECT count(*) FROM incident WHERE kind = 'check'`) }
	t.Run("one behind the truck, and one that has gone", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		w.dispatch(keyA)
		w.clock.advance(time.Hour)
		w.events()
		w.putCheck(along[3].ID, 12*time.Hour)
		w.putCheck(along[14].ID, time.Hour)
		w.arrive()
		if n := checked(w); n != 0 {
			t.Errorf("weighed %d times", n)
		}
	})
	t.Run("one that an admin has ended", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		w.dispatch(keyA)
		id := w.putCheck(along[3].ID, 12*time.Hour)
		must(t, w.EndTrouble(t.Context(), id, quietly))
		w.arrive()
		if n := checked(w); n != 0 {
			t.Errorf("weighed %d times", n)
		}
	})
	t.Run("one where the driver takes a break", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		w.dispatch(keyA)
		stop := stageOf(w.truck().Trip.Segments, "break")
		if stop.Stop.ID != along[9].ID {
			t.Fatalf("the break is at %+v", stop.Stop)
		}
		w.putCheck(along[9].ID, 12*time.Hour)
		w.clock.advance(time.UnixMilli(stop.EndsAt).Sub(w.clock.now()))
		w.events()
		k := w.truck().Trip
		i := slices.IndexFunc(k.Segments, func(s SegmentView) bool { return s.Kind == "break" })
		if k.Segments[i].EndsAt != stop.EndsAt || k.Segments[i+1].Kind != "check" || k.Segments[i+1].StartsAt != stop.EndsAt {
			t.Errorf("stages = %+v, want the check right after the break", k.Segments)
		}
		seen := w.asRival().Trip.Segments
		wantNoGaps(t, seen)
		if stageOf(seen, "check") != nil {
			t.Errorf("others see %+v", seen)
		}
		w.arrive()
		w.wantIn("hamburg")
	})
	t.Run("after a breakdown it comes later", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		w.dispatch(keyA)
		w.putCheck(along[5].ID, 12*time.Hour)
		w.breakDownAfter(time.Hour, "belt")
		w.clock.advance(2 * time.Hour / 4)
		w.events()
		repair := stageOf(w.truck().Trip.Segments, "repair")
		if repair == nil {
			t.Fatal("want a breakdown")
		}
		w.clock.advance(time.UnixMilli(repair.EndsAt).Add(90 * time.Minute / 4).Sub(w.clock.now()))
		w.events()
		if s := stageOf(w.truck().Trip.Segments, "check"); s == nil || s.DriveFrom != (150*time.Minute).Milliseconds() || s.StartsAt != w.clock.now().UnixMilli() {
			t.Errorf("stages = %+v", w.truck().Trip.Segments)
		}
		w.arrive()
		w.wantIn("hamburg")
	})
	t.Run("and earlier again after a good answer", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		w.dispatch(keyA)
		w.putCheck(along[5].ID, 12*time.Hour)
		w.breakDownAfter(2*time.Hour, "belt") // half an hour before the check
		w.clock.advance(2 * time.Hour / 4)
		w.events()
		w.clock.advance(10 * time.Minute) // without the breakdown, it would have been there by now
		w.events()
		must(t, w.Answer(t.Context(), w.ours, w.question().ID, "quick"))
		at := time.UnixMilli(stageOf(w.truck().Trip.Segments, "repair").EndsAt).Add(30 * time.Minute / 4)
		w.clock.advance(at.Sub(w.clock.now()))
		w.events()
		if s := stageOf(w.truck().Trip.Segments, "check"); s == nil || s.StartsAt != at.UnixMilli() {
			t.Errorf("stages = %+v, want the check now", w.truck().Trip.Segments)
		}
		w.arrive()
		w.wantIn("hamburg")
	})
	t.Run("a trip while the server was down", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 28)}, keyA))
		w.putCheck(along[3].ID, 2*time.Hour) // half an hour, and it is long gone when the server is back
		w.clock.advance(12 * time.Hour)
		w.start(w.db)
		w.events()
		w.wantIn("hamburg")
		if n := checked(w); n != 0 {
			t.Errorf("weighed %d times by somebody who had gone before the truck came", n)
		}
	})
	t.Run("and one that was still there", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 28)}, keyA))
		w.putCheck(along[3].ID, 4*time.Hour)
		w.clock.advance(12 * time.Hour)
		w.start(w.db)
		w.events()
		w.wantIn("hamburg")
		if r := w.report(1); r.Costs.Fines != 240*sim.Euro || r.Costs.Service != sim.CheapHelp.Price || stageOf(r.Segments, "check") == nil {
			t.Errorf("report = %+v", r)
		}
		if m := w.messages(w.ours); len(m) != 1 || m[0].IsOpen {
			t.Errorf("messages = %+v", m)
		}
	})
	t.Run("not on the first trip of a company", func(t *testing.T) {
		w, along := newRoad(t, 25*time.Minute)
		id := w.need(sim.Curtain, "prague", "hamburg", 20)
		w.exec(`UPDATE freight SET training_for = $2 WHERE id = $1`, id, w.ours)
		w.putCheck(along[3].ID, 12*time.Hour)
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, keyA))
		w.putCheck(along[5].ID, 12*time.Hour)
		w.arrive()
		if n := checked(w); n != 0 {
			t.Errorf("weighed %d times", n)
		}
	})
	t.Run("empty, it is never too heavy", func(t *testing.T) {
		r := running{facts: facts{Tonnes: 28, Legs: []leg{{}, {Loaded: true}}}}
		if r.isTooHeavy(0) || !r.isTooHeavy(1) {
			t.Error("only the leg with the load counts")
		}
		if r.plan.happenings = []happening{{kind: tooHeavy}}; r.isTooHeavy(1) {
			t.Error("the rest is gone already")
		}
	})
}

// Beverages and paper have at most 24 t, so with 25 t everybody would know. And the
// highest legal weight must not be there more often than any other.
func TestOthersSeeAnOrdinaryWeight(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	const each = 400
	heavy := 0
	for _, c := range sim.Truck.Cargoes {
		if !sim.CanBeTooHeavy(c.ID) {
			continue
		}
		heavy++
		w.exec(`DELETE FROM freight`)
		w.exec(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, trailer)
			SELECT 'prague', 'kiel', $1, $2, $3, 26 + n % 5, 100000, 1000, $4, $4, $5 FROM generate_series(1, $6::int) AS n`,
			w.main("prague"), w.main("kiel"), c.ID, w.clock.now().Add(day), c.Trailer, each)
		rows, err := w.db.Query(t.Context(), `SELECT (`+seenTonnes+`)::float8 FROM freight f ORDER BY id`)
		must(t, err)
		list, err := pgx.CollectRows(rows, pgx.RowTo[float64])
		must(t, err)
		seen := map[float64]int{}
		for _, tonnes := range list {
			seen[tonnes]++
			if tonnes < c.MinTonnes || tonnes > c.MaxTonnes || tonnes != math.Trunc(tonnes) {
				t.Fatalf("others see %g t of %s, which has %g to %g t", tonnes, c.ID, c.MinTonnes, c.MaxTonnes)
			}
		}
		kinds := int(c.MaxTonnes-c.MinTonnes) + 1
		if len(seen) != kinds || seen[c.MaxTonnes] > 2*each/kinds {
			t.Errorf("others see %v of %s, want all %d legal weights about as often", seen, c.ID, kinds)
		}
		w.exec(`UPDATE freight SET tonnes = $1`, c.MinTonnes)
		if n := w.count(`SELECT count(*) FROM freight f WHERE ` + seenTonnes + ` <> f.tonnes`); n != 0 {
			t.Errorf("%d legal loads of %s have another weight for others", n, c.ID)
		}
	}
	if heavy != 9 {
		t.Errorf("%d kinds of cargo can be too heavy, want all 9 to be tested", heavy)
	}

	// The same number is on the map and in the record book.
	load := w.need(sim.Curtain, "prague", "hamburg", 27)
	w.exec(`UPDATE freight SET cargo = 'beverages' WHERE id = $1`, load)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: load}, keyA))
	seen := *w.asRival().Trip.Tonnes
	if seen > 24 || *w.truck().Trip.Tonnes != 27 {
		t.Errorf("others see %g t of beverages, and we have %g t", seen, *w.truck().Trip.Tonnes)
	}
	w.arrive()
	for _, company := range []int64{w.rival, w.ours} {
		if best := w.records(company)["most_tonnes"].World; best.Value != int64(seen*1000) {
			t.Errorf("company %d reads %d kg in the record book, want the %g t from the map", company, best.Value, seen)
		}
	}
}

// Whatever the stages are, the map of others gets a list without gaps, with the same
// beginning and end.
func TestAsOthersSee(t *testing.T) {
	list := func(kinds ...string) (l []SegmentView) {
		for i, k := range kinds {
			at, drive := int64(i)*100, int64(i/2)*50
			s := SegmentView{Kind: k, StartsAt: at, EndsAt: at + 100, DriveFrom: drive, DriveTo: drive}
			if k == "drive" {
				s.DriveTo += 50
			}
			l = append(l, s)
		}
		return l
	}
	for _, tc := range []struct{ have, want []string }{
		{[]string{"load", "drive", "check", "drive", "unload"}, []string{"load", "drive", "unload"}},
		{[]string{"load", "drive", "check", "unload_rest", "drive", "unload"}, []string{"load", "drive", "break", "drive", "unload"}},
		{[]string{"load", "drive", "check", "drive"}, []string{"load", "drive", "break"}},
		{[]string{"drive", "check", "drive", "check", "drive"}, []string{"drive", "break"}},
		{[]string{"load", "drive", "break", "check", "drive", "unload"}, []string{"load", "drive", "break", "drive", "unload"}},
		{[]string{"load", "drive", "check", "rest", "drive", "unload"}, []string{"load", "drive", "rest", "drive", "unload"}},
		{[]string{"load", "drive", "check", "drive", "check", "drive", "unload"}, []string{"load", "drive", "unload"}},
		{[]string{"load", "drive", "check", "drive", "check", "unload_rest", "drive", "unload"}, []string{"load", "drive", "break", "drive", "unload"}},
		{[]string{"drive", "check"}, []string{"drive"}},
		{[]string{"check", "drive"}, []string{"break", "drive"}},
		{[]string{"swap", "drive", "load", "drive", "unload"}, []string{"swap", "drive", "load", "drive", "unload"}},
	} {
		have := list(tc.have...)
		first, last := have[0].StartsAt, have[len(have)-1].EndsAt
		got := asOthersSee(have)
		if !slices.Equal(kindsOf(got), tc.want) || got[0].StartsAt != first || got[len(got)-1].EndsAt != last {
			t.Errorf("%v: %+v, want %v from %d to %d", tc.have, got, tc.want, first, last)
		}
		wantNoGaps(t, got)
	}
}

func TestAdminPutsUpACheck(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	told := false
	w.OnTruckChange = func(int64) { told = true }
	var made TroubleView
	must(t, w.StartTrouble(t.Context(), WeightCheck, "prague", 5, 999, func(_ pgx.Tx, v TroubleView) error { made = v; return nil }))
	list, err := w.Checks(t.Context())
	if err != nil || len(list) != 1 || !list[0].ByAdmin || list[0].DelayMinutes != 10 || list[0].ID != made.ID || told || len(w.Trouble()) != 0 {
		t.Fatalf("checks = %+v, %v", list, err)
	}
	if !slices.ContainsFunc(along, func(s stops.Stop) bool { return s.ID == list[0].stop }) {
		t.Errorf("it stands at %s, want a place at the road", list[0].stop)
	}
	must(t, w.EndTrouble(t.Context(), made.ID, quietly))
	if list, err := w.Checks(t.Context()); err != nil || len(list) != 0 {
		t.Errorf("checks = %+v, %v after it has ended", list, err)
	}
	if slices.Contains(TroubleKinds(), WeightCheck) {
		t.Error("players know the kinds of trouble, and this is none of them")
	}
}

// The plan says that a truck meets one every 2,000 km on average. So many have to be
// on the roads of this world, wherever they are.
func TestAsManyChecksAsPromised(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	n, err := w.checksAtOnce(t.Context(), w.db)
	must(t, err)
	var meters float64
	w.scan(&meters, `SELECT avg(meters)::float8 FROM route_cache WHERE from_city <> to_city AND from_place IS NOT NULL AND vehicle_class = 'artic40'`)
	// All roads between cities of this world pass the same places.
	if want := sim.ChecksAtOnce(meters, 1); math.Abs(n-want) > 0.3*want {
		t.Errorf("%g at once, want about %g", n, want)
	}
	w.chances = true
	must(t, w.startTrouble(t.Context()))
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'next_check'`); n != 1 {
		t.Errorf("%d events for the next one, want one", n)
	}
	// From one to the next, so that there are many, and nothing else happens. With 400, luck
	// decides about 5%.
	w.exec(`DELETE FROM game_event WHERE kind <> 'next_check'`)
	start := w.clock.now()
	w.checks.until = start.AddDate(10, 0, 0) // the roads stay, so nobody has to look at all of them after every hour
	for range 400 {
		var next time.Time
		w.scan(&next, `SELECT run_at FROM game_event WHERE kind = 'next_check' AND done_at IS NULL`)
		w.clock.advance(next.Sub(w.clock.now()) + time.Millisecond) // like the worker, because the game counts in milliseconds
		w.events()
	}
	var stood float64 // seconds, all together
	w.scan(&stood, `SELECT coalesce(sum(extract(epoch FROM ends_at - starts_at)), 0)::float8 FROM trouble WHERE kind = '`+WeightCheck+`'`)
	if got := stood / w.clock.now().Sub(start).Seconds(); got < 0.7*n || got > 1.3*n {
		t.Errorf("%g checks at once on average, want about %g", got, n)
	} else {
		t.Logf("%.3f checks at once on average, want about %.3f", got, n)
	}
}

// The same where no two roads are alike: some places have much traffic, and some
// roads have only one or none where the police can stand.
func TestAsManyChecksAsPromisedOnOtherRoads(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	along := restAreas(40)
	var roads []int64
	w.scan(&roads, `SELECT array_agg(id ORDER BY id) FROM route_cache WHERE vehicle_class = 'artic40' AND from_place IS NOT NULL AND NOT is_replaced`)
	passes := map[int64][]string{}
	for i, id := range roads {
		ids := []string{"nowhere"} // that no map knows
		for k := range i % 9 {
			ids = append(ids, along[(k*k+i%4*k)%len(along)].ID)
		}
		slices.Sort(ids)
		passes[id] = slices.Compact(ids)
		w.exec(`UPDATE route_cache SET stop_ids = $2, meters = $3 WHERE id = $1`, id, passes[id], 100_000+int64(i%9)*60_000)
	}
	n, err := w.checksAtOnce(t.Context(), w.db)
	must(t, err)
	var trips []int64
	var meters float64
	w.scan(&trips, `SELECT array_agg(id ORDER BY id) FROM route_cache WHERE vehicle_class = 'artic40' AND from_place IS NOT NULL AND NOT is_replaced AND from_city <> to_city`)
	w.scan(&meters, `SELECT avg(meters)::float8 FROM route_cache WHERE id = ANY ($1)`, trips)
	met, draws := 0.0, 4_000
	must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		for range draws {
			stop, err := w.busyPlace(t.Context(), tx)
			if err != nil {
				return err
			}
			for _, id := range trips {
				if stop != "" && slices.Contains(passes[id], stop) {
					met += 1 / float64(len(trips))
				}
			}
		}
		return nil
	}))
	// What a trip meets on average, if so many stand somewhere all the time.
	if got, want := n*met/float64(draws), meters/2_000_000; math.Abs(got-want) > 0.1*want {
		t.Errorf("%g checks at once are %.3f for each trip of %.0f km, want %.3f", n, got, meters/1000, want)
	} else {
		t.Logf("%.1f checks at once, %.3f for each trip of %.0f km", n, got, meters/1000)
	}
}

func TestTheDriverNamesTheRightWeight(t *testing.T) {
	w := &world{Game: &Game{rng: rand.New(globalSource{})}}
	named := false
	for range 50 {
		text := story.FromTheRoad(w.rng, tooHeavy, "Nossen", sim.TruckTonnes+28)
		named = named || strings.Contains(text, "43 tonnes")
		if strings.Contains(text, "28") {
			t.Errorf("%q names the load and not what the scale shows", text)
		}
	}
	if !named {
		t.Error("no text names the weight")
	}
}

// Two servers are behind and handle two things of a trip at the same moment, the later
// one first. What has happened stays as it was, so the earlier one does not happen.
func TestNothingHappensBeforeWhatHasHappened(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 28)}, keyA))
	w.putCheck(along[3].ID, 12*time.Hour)
	w.clock.advance(time.Hour)
	w.events()
	before := w.truck().Trip
	check := stageOf(before.Segments, "check")
	if check == nil {
		t.Fatalf("stages = %+v, want a check", before.Segments)
	}
	w.exec(`UPDATE trip SET current_seq = 1`) // the end of the drive before it is another event, and still waits
	w.breakDownAfter(90*time.Minute, "belt")
	if k := w.truck().Trip; !equalJSON(k.Segments, before.Segments) {
		t.Errorf("stages = %+v, want them to stay %+v", k.Segments, before.Segments)
	}
	if n := w.count(`SELECT count(*) FROM incident i WHERE kind = 'check' AND NOT EXISTS (SELECT FROM trip_segment s WHERE s.trip_id = i.trip_id AND s.kind = 'check' AND s.starts_at = i.happened_at)`); n != 0 {
		t.Errorf("%d checks are not where they happened", n)
	}
}
