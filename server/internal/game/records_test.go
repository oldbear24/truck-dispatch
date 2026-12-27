package game

import (
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) records(company int64) map[string]Record {
	w.t.Helper()
	list, err := w.Records(w.t.Context(), company)
	if err != nil || len(list) != len(recordBook) {
		w.t.Fatalf("records = %+v, %v", list, err)
	}
	byID := map[string]Record{}
	for _, r := range list {
		byID[r.ID] = r
	}
	return byID
}

func TestRecordBook(t *testing.T) {
	w := newWorld(t)
	for id, r := range w.records(w.ours) {
		if r.Own != nil || r.World != nil {
			t.Errorf("%s = %+v before the first trip", id, r)
		}
	}
	carry := func(company, truck, freight int64, key string) {
		t.Helper()
		if err := w.Dispatch(t.Context(), company, Order{TruckID: truck, FreightID: freight}, key); err != nil {
			t.Fatal(err)
		}
	}
	finish := func() {
		t.Helper()
		w.clock.advance(day / 2)
		if _, err := w.ProcessDue(t.Context()); err != nil {
			t.Fatal(err)
		}
	}

	// An empty trip costs money and carries nothing, so it is no record at all.
	w.visit("berlin")
	for id, r := range w.records(w.ours) {
		if r.Own != nil {
			t.Errorf("%s = %+v after an empty trip", id, r.Own)
		}
	}

	// The load waits at another place, and the short way to it does not count.
	carry(w.ours, 1, w.offerAt(w.atlas["berlin"].places[1].ID, w.main("kiel"), 1_500*sim.Euro, day, 10*day), keyA)
	finish()
	report := w.finished()[0]
	arrival := w.Game.clock.Day(time.UnixMilli(report.ArrivedAt))
	w.clock.advance(recordsLast)
	ours := w.records(w.ours)
	if b := ours["longest_trip"].Own; b == nil || b.Value != 650_000 || *b.From != "berlin" || *b.To != "kiel" || b.Day != arrival || b.Company != "Ours" || !b.IsOwn {
		t.Errorf("longest trip = %+v, want 650 km on day %d", b, arrival)
	}
	if b := ours["best_day"].Own; b == nil || b.Value != int64(report.Profit) || b.Day != arrival || b.From != nil {
		t.Errorf("best day = %+v, want %d cents on day %d", b, report.Profit, arrival)
	}
	if b := ours["most_tonnes"].Own; b == nil || b.Value != 24_000 || b.Day != 0 {
		t.Errorf("most tonnes = %+v, want 24 t in the first week", b)
	}
	if r := w.records(w.rival)["best_day"]; r.Own != nil || r.World == nil || r.World.IsOwn || r.World.Company != "Ours" || r.World.Value != int64(report.Profit) {
		t.Errorf("a rival sees %+v", r)
	}

	// The rival drives as far, which is not further, and earns more. The rival's
	// own part is always new, and the world follows a few minutes later.
	carry(w.rival, 2, w.offer("hamburg", "kiel", 3_000*sim.Euro, day, 10*day), keyB)
	finish()
	if r := w.records(w.rival); !r["best_day"].World.IsOwn || r["best_day"].World.Value != r["best_day"].Own.Value || r["longest_trip"].World.IsOwn {
		t.Errorf("the rival sees %+v and %+v", r["best_day"].World, r["longest_trip"].World)
	}
	w.clock.advance(recordsLast)
	if r := w.records(w.ours); r["best_day"].World.Company != "Rival" || r["best_day"].World.IsOwn || r["best_day"].Own.Value != int64(report.Profit) || !r["longest_trip"].World.IsOwn {
		t.Errorf("we see %+v and %+v", r["best_day"].World, r["longest_trip"].World)
	}
}

// The database counts the days in its own way, which must be the same as that
// of the rules, also right at midnight and in worlds with another speed.
func TestRecordsCountDaysLikeTheClock(t *testing.T) {
	w := newWorld(t)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, day, 10*day)}, keyA); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	for _, speed := range []float64{1, 4, 7.3, 1440} {
		clock := sim.Clock{Epoch: time.Date(2027, 1, 4, 12, 34, 56, 789_000_000, time.UTC), Speed: speed}
		w.exec(`UPDATE world SET epoch = $1, speed = $2`, clock.Epoch, speed)
		for _, n := range []int{1, 27, 28, 400} {
			for _, at := range []time.Time{clock.DayStart(n), clock.DayStart(n).Add(-time.Millisecond)} {
				w.exec(`UPDATE trip SET arrives_at = $1`, at)
				if got, want := w.records(w.ours)["longest_trip"].Own.Day, clock.Day(at); got != want {
					t.Errorf("at speed %v, %v is on day %d, want %d", speed, at, got, want)
				}
				if got, want := w.records(w.ours)["most_tonnes"].Own.Day, clock.Day(at)/28*28; got != want {
					t.Errorf("at speed %v, %v is in the week from day %d, want %d", speed, at, got, want)
				}
			}
		}
	}
}
