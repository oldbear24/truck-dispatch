package game

import (
	"errors"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

func (w *world) finds() []FindView {
	w.t.Helper()
	list, err := w.Finds(w.t.Context(), w.ours)
	must(w.t, err)
	return list
}

// hears lets somebody tell our company of something.
func (w *world) hears() FindView {
	w.t.Helper()
	w.give(func(tx pgx.Tx) error {
		owner, err := w.hearOfFind(w.t.Context(), tx, w.ours)
		if owner != w.ours {
			w.t.Errorf("owner = %d", owner)
		}
		return err
	})
	return w.finds()[0]
}

// From the story to a truck that drives again.
func TestAFindInABarn(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.used = rand.New(rand.NewPCG(1, 1))
	w.visit("hamburg")
	w.visit("prague")
	f := w.hears()
	if f.State != "heard" || f.Words != story.BarnWords(story.BarnLetter) || f.From != nil || f.Known != nil || f.Price != 150_000 || f.City != "hamburg" && f.City != "prague" || f.Until == nil ||
		*f.Until != w.clock.now().Add(72*time.Hour).UnixMilli() || f.WayHours < 2 || !f.Barn.IsCovered || f.Barn.Done == nil || f.Steps == nil || f.Work != nil || f.Why != nil || f.TruckID != nil {
		t.Fatalf("find = %+v", f)
	}
	// Nobody may know what it is before the blanket is gone, only its shape.
	var model string
	w.scan(&model, `SELECT model FROM barn_find WHERE id = $1`, f.ID)
	secret := func(f FindView) {
		t.Helper()
		if text := strings.ToLower(asText(t, f)); strings.Contains(text, "murmel") || strings.Contains(text, "pelikan") {
			t.Errorf("it tells what it is: %s", text)
		}
	}
	secret(f)
	if (f.Shape == "round") != (model == "pelikan") {
		t.Errorf("a %s looks %s", model, f.Shape)
	}

	if _, err := w.TakeHome(t.Context(), w.rival, f.ID, f.Price, key(1)); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v", err)
	}
	if _, err := w.TakeHome(t.Context(), w.ours, f.ID, 1, key(1)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("err = %v", err)
	}
	if _, err := w.Uncover(t.Context(), w.ours, f.ID); !errors.Is(err, ErrFindGone) {
		t.Errorf("err = %v", err)
	}
	w.earn(20_000 * sim.Euro)
	before := w.cash()
	for range 2 {
		got, err := w.TakeHome(t.Context(), w.ours, f.ID, f.Price, key(1))
		must(t, err)
		secret(got)
		if got.State != "coming" || got.Until != nil || got.ArrivesAt == nil || *got.ArrivesAt != w.clock.now().Add(time.Duration(f.WayHours)*time.Hour/4).UnixMilli() {
			t.Fatalf("find = %+v", got)
		}
	}
	if paid := before - w.cash(); paid != f.Price {
		t.Errorf("it costs %d", paid)
	}
	if _, err := w.TakeHome(t.Context(), w.ours, f.ID, f.Price, key(2)); !errors.Is(err, ErrFindGone) {
		t.Errorf("err = %v", err)
	}
	if _, err := w.Uncover(t.Context(), w.ours, f.ID); !errors.Is(err, ErrNotHere) {
		t.Errorf("err = %v", err)
	}
	w.clock.advance(time.Duration(f.WayHours) * time.Hour / 4)
	secret(w.finds()[0])
	if _, err := w.Restore(t.Context(), w.ours, f.ID, "body", 240_000, key(3)); !errors.Is(err, ErrCovered) {
		t.Errorf("err = %v", err)
	}
	var plate Plate
	for range 2 {
		got, err := w.Uncover(t.Context(), w.ours, f.ID)
		must(t, err)
		if got.State != "here" || got.Barn.IsCovered || got.Known == nil || got.Known.Model != model || got.Known.Name != story.BarnNames[model] || got.Known.Plate == nil || len(got.Steps) != 5 || got.Why == nil || *got.Why != whyNoWork {
			t.Fatalf("find = %+v", got)
		}
		plate = *got.Known.Plate
	}
	if _, err := w.Restore(t.Context(), w.ours, f.ID, "body", 240_000, key(3)); !errors.Is(err, ErrNoWorkshop) {
		t.Errorf("err = %v", err)
	}
	w.stands(1, sim.Workshop, 1)
	if _, err := w.Restore(t.Context(), w.ours, f.ID, "horns", 1, key(3)); err == nil {
		t.Error("it can have horns")
	}

	// Any order, one after the other.
	trucks := w.count(`SELECT count(*) FROM truck`)
	sum := f.Price
	for i, n := range []int{2, 4, 0, 3, 1} {
		s := sim.BarnSteps[n]
		if _, err := w.Restore(t.Context(), w.ours, f.ID, s.Step, s.Price-1, key(10+i)); !errors.Is(err, ErrOtherPrice) {
			t.Errorf("err = %v", err)
		}
		for range 2 {
			got, err := w.Restore(t.Context(), w.ours, f.ID, s.Step, s.Price, key(10+i))
			must(t, err)
			if got.Work == nil || got.Work.Step != s.Step || got.Work.EndsAt != w.clock.now().Add(s.Takes/4).UnixMilli() || len(got.Barn.Done) != i || got.Why != nil {
				t.Fatalf("find = %+v", got)
			}
		}
		if _, err := w.Restore(t.Context(), w.ours, f.ID, s.Step, s.Price, key(20+i)); !errors.Is(err, ErrStepDone) {
			t.Errorf("err = %v", err)
		}
		if other := sim.BarnSteps[(n+3)%5]; !slices.Contains(w.finds()[0].Barn.Done, other.Step) {
			if _, err := w.Restore(t.Context(), w.ours, f.ID, other.Step, other.Price, key(30+i)); !errors.Is(err, ErrMechanics) {
				t.Errorf("err = %v", err)
			}
		}
		sum += s.Price
		w.clock.advance(s.Takes / 4)
		w.events()
	}
	f = w.finds()[0]
	if len(f.Barn.Done) != 5 || f.Work != nil || len(f.Steps) != 0 || f.TruckID == nil || f.Why != nil || w.count(`SELECT count(*) FROM truck`) != trucks+1 {
		t.Fatalf("find = %+v", f)
	}
	k := w.vehicle(*f.TruckID)
	if k.Model != model || k.Name != story.BarnNames[model] || k.CityID == nil || *k.CityID != "prague" || k.Driver != nil || k.Trailer == nil || *k.Plate != plate || *f.Known.Plate != plate || k.Own.Care.Way != sim.CareAll {
		t.Errorf("vehicle = %+v, %+v", k, k.Own)
	}
	// It is worth a little more than all the work.
	if v := *k.Own.Value; v <= sum || v > sum*112/100 || before-w.cash() != sum {
		t.Errorf("it has cost %d, and the dealer pays %d", sum, v)
	}
	if l := w.lines("barn"); len(l) != 6 {
		t.Errorf("lines = %+v", l)
	}
	if b, err := w.ServiceBook(t.Context(), w.ours, k.ID); err != nil || !b.IsOld {
		t.Errorf("book = %+v, %v", b, err)
	}
	must(t, w.SetDriver(t.Context(), w.ours, k.ID, new(w.driver(w.ours, "prague", 100))))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: k.ID, To: "berlin"}, key(50)))
	for _, m := range w.dealerModels() {
		if m == model {
			t.Errorf("the dealer sells a %s", m)
		}
	}
	w.clock.advance(findStays + time.Hour)
	if list := w.finds(); len(list) != 0 {
		t.Errorf("finds = %+v", list)
	}
	w.wantDiaries()
	w.wantBooksInOrder()
}

func (w *world) dealerModels() (list []string) {
	for _, m := range w.Dealer().Models {
		list = append(list, m.ID)
	}
	return list
}

// Nobody hears of anything too often, too early, or without being there.
func TestFindsAreRare(t *testing.T) {
	w := newWorld(t)
	w.used, w.chances = rand.New(rand.NewPCG(2, 3)), true
	heard := func(days int, isActive bool) (times []time.Time) {
		t.Helper()
		for range days {
			if isActive {
				w.exec(`UPDATE trip SET departed_at = $1 WHERE id = (SELECT max(id) FROM trip)`, w.clock.now())
			}
			before := w.count(`SELECT count(*) FROM barn_find`)
			w.give(func(tx pgx.Tx) error { return w.lookForFinds(t.Context(), tx) })
			w.exec(`DELETE FROM game_event WHERE kind NOT IN ('hear_of_find')`)
			w.events()
			if w.count(`SELECT count(*) FROM barn_find`) > before {
				times = append(times, w.clock.now())
			}
			w.clock.advance(6 * time.Hour)
		}
		return times
	}
	if list := heard(200, false); len(list) != 0 {
		t.Errorf("a new company hears of %d", len(list))
	}
	w.quiet()
	w.exec(`UPDATE driver SET is_owner = false WHERE company_id = $1`, w.ours)
	w.chances = false
	for i := range sim.BarnTrips / 2 {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, key(100+2*i)))
		w.arrive()
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "prague"}, key(101+2*i)))
		w.arrive()
	}
	w.chances = true
	list := heard(4*7*40, true) // forty real weeks
	if len(list) < 10 || len(list) > 20 {
		t.Errorf("it hears of %d in 40 weeks", len(list))
	}
	for i := range list[1:] {
		if pause := list[i+1].Sub(list[i]); pause < 14*24*time.Hour {
			t.Errorf("only %s from one to the next", pause)
		}
	}
	w.clock.advance(30 * 24 * time.Hour)
	if list := heard(200, false); len(list) != 0 {
		t.Errorf("somebody who does not play hears of %d", len(list))
	}
	if n := w.count(`SELECT count(DISTINCT told_by) FROM barn_find`); n != 3 {
		t.Errorf("only %d ways to hear of it", n)
	}
	if n := w.count(`SELECT count(*) FROM barn_find WHERE (told_by = 'letter') <> (driver_id IS NULL)`); n != 0 {
		t.Errorf("%d were told by the wrong people", n)
	}
	// The next one is the model that the company has not had yet.
	w.exec(`UPDATE barn_find SET heard_at = heard_at - interval '100 days', until = until - interval '100 days'`)
	for _, last := range sim.BarnModels {
		w.exec(`DELETE FROM barn_find`)
		w.exec(`INSERT INTO barn_find (company_id, model, told_by, city_id, price, way_ms, heard_at, until, yard_id, bought_at, arrives_at, finished_at) SELECT 1, $1, 'letter', 'prague', 1, 1, $2, $2, y.id, $2, $2, $2 FROM yard y WHERE y.company_id = 1 LIMIT 1`, last, w.clock.now().Add(-time.Hour*1000))
		w.hears()
		if n := w.count(`SELECT count(DISTINCT model) FROM barn_find`); n != 2 {
			t.Errorf("after a %s, it is one again", last)
		}
	}
}

// A find goes to the yard with the best workshop and stays there, whatever is built later. If
// that yard is given up, it is at home.
func TestAFindStaysInItsYard(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(500_000 * sim.Euro)
	w.visit("hamburg")
	far, err := w.BuyYard(t.Context(), w.ours, "hamburg", "", key(1))
	must(t, err)
	w.standsIn(far, 1, sim.Workshop, 1)
	home := w.home().ID
	in := func(want *int64) FindView {
		t.Helper()
		f := w.finds()[0]
		if (f.Yard == nil) != (want == nil) || want != nil && *f.Yard != *want {
			t.Errorf("it stands in yard %v, want %v", f.Yard, want)
		}
		return f
	}
	f := w.hears()
	in(nil)
	_, err = w.TakeHome(t.Context(), w.ours, f.ID, f.Price, key(2))
	must(t, err)
	in(&far)
	w.stands(1, sim.Workshop, 2) // a better one at home
	in(&far)
	w.clock.advance(time.Duration(f.WayHours) * time.Hour)
	_, err = w.Uncover(t.Context(), w.ours, f.ID)
	must(t, err)
	last := sim.BarnSteps[0]
	w.exec(`UPDATE barn_find SET done = '{paint,engine,cab,wheels}'`)
	_, err = w.Restore(t.Context(), w.ours, f.ID, last.Step, last.Price, key(3))
	must(t, err)
	if _, err := w.LeaveYard(t.Context(), w.ours, far, key(4)); err != nil {
		t.Fatal(err)
	}
	in(&home)
	w.clock.advance(last.Takes)
	w.events()
	if f := in(&home); f.TruckID == nil || *w.vehicle(*f.TruckID).CityID != "prague" {
		t.Errorf("find = %+v", f)
	}
}

// Nobody tells a story to himself: without a driver who was hired, there is always a letter.
func TestOnlyOthersTellAStory(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.visit("hamburg")
	for range 30 {
		if f := w.hears(); f.From != nil || f.Words != story.BarnWords(story.BarnLetter) {
			t.Fatalf("find = %+v", f)
		}
	}
	w.exec(`DELETE FROM barn_find`)
	must(t, w.SetDriver(t.Context(), w.ours, 1, new(w.driver(w.ours, "hamburg", 100))))
	w.visit("prague")
	told := 0
	for range 40 {
		if f := w.hears(); f.From != nil {
			if told++; f.From.Name == "You" || f.City != "prague" || f.Words == story.BarnWords(story.BarnLetter) {
				t.Fatalf("find = %+v", f)
			}
		}
	}
	if told < 3 {
		t.Errorf("the driver has told only %d of 40", told)
	}
}
