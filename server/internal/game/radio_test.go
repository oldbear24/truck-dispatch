package game

import (
	"encoding/json"
	"fmt"
	"regexp"
	"slices"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// keys are for orders. Every world has a database of its own, so they may go on.
var keys atomic.Int64

// join founds one more company with a truck at the main place of a city.
func (w *world) join(name, city string) (company, truck int64) {
	w.t.Helper()
	company = w.found(name, city)
	w.scan(&truck, `SELECT min(id) FROM truck WHERE type = 'truck' AND company_id = (SELECT max(id) FROM company)`)
	w.exec(`DELETE FROM truck WHERE type = 'van'`)
	w.exec(`DELETE FROM freight WHERE vehicle = 'van' OR training_for IS NOT NULL`)
	w.park(truck, city)
	return company, truck
}

// send lets a truck of some company leave Prague for Hamburg with a load.
func (w *world) send(company, truck int64, tonnes float64) {
	w.t.Helper()
	must(w.t, w.Dispatch(w.t.Context(), company, Order{TruckID: truck, FreightID: w.need(sim.Curtain, "prague", "hamburg", tonnes)}, fmt.Sprintf("00000000-0000-4000-9000-%012d", keys.Add(1))))
}

func (w *world) as(company, truck int64) TruckView {
	w.t.Helper()
	list, err := w.Trucks(w.t.Context(), company, truck)
	must(w.t, err)
	return list[0]
}

func (w *world) heard(company int64) []Heard {
	w.t.Helper()
	list, err := w.Radio(w.t.Context(), company)
	must(w.t, err)
	return list
}

// steps lets game time pass, and everything happens at its moment.
func (w *world) steps(d time.Duration) {
	w.t.Helper()
	for d > 0 {
		step := min(d, 2*time.Minute)
		w.clock.advance(step / 4)
		w.events()
		d -= step
	}
}

func TestWhoHearsTheRadio(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	behind, truckBehind := w.join("Behind", "prague")
	ahead, truckAhead := w.join("Ahead", "prague")
	home, _ := w.join("At home", "prague")
	other, truckOther := w.join("Elsewhere", "prague")

	w.send(ahead, truckAhead, 20)
	w.steps(3 * time.Hour)
	w.send(w.ours, 1, 20)
	w.steps(30 * time.Minute)
	w.send(behind, truckBehind, 20)
	w.exec(`UPDATE route_cache SET stops = '[]', stop_ids = '{}' WHERE from_city = 'prague' AND to_city = 'kiel'`) // another road
	must(t, w.Dispatch(t.Context(), other, Order{TruckID: truckOther, To: "kiel"}, keyB))
	id := w.putCheck(along[3].ID, 12*time.Hour) // the first one is behind it already
	var everybody, some []int64
	w.OnTruckChange = func(id int64) { everybody = append(everybody, id) }
	w.OnNextChange = func(company, truck int64) { some = append(some, company, truck) }
	w.steps(time.Hour + 98*time.Minute - 30*time.Minute)
	for _, c := range []int64{w.ours, behind, ahead, home, other, w.rival} {
		if list := w.heard(c); len(list) != 0 || list == nil {
			t.Errorf("company %d has heard %+v before anything has happened", c, list)
		}
	}
	everybody, some = nil, nil
	at := w.clock.now().Add(30 * time.Second)
	w.steps(2 * time.Minute) // ours comes there

	mine, theirs := w.heard(w.ours), w.heard(behind)
	until := at.Add(sim.WarnedFor / 4).UnixMilli()
	if len(mine) != 1 || mine[0].Kind != WeightCheck || mine[0].Near != along[3].Near || mine[0].HeardAt != at.UnixMilli() || mine[0].Until != until || !mine[0].ByOwn || mine[0].Lon != along[3].Lon || mine[0].Lat != along[3].Lat {
		t.Errorf("ours has heard %+v at %d", mine, at.UnixMilli())
	}
	if len(theirs) != 1 || theirs[0].HeardAt != at.UnixMilli() || theirs[0].Until != until || theirs[0].ByOwn || theirs[0].Near != along[3].Near || theirs[0].ID == mine[0].ID {
		t.Errorf("the one behind has heard %+v", theirs)
	}
	for _, c := range []int64{ahead, home, other, w.rival} {
		if list := w.heard(c); len(list) != 0 {
			t.Errorf("company %d has heard %+v", c, list)
		}
	}
	// Two companies get a message, and nobody else.
	if len(everybody) != 0 {
		t.Errorf("everybody was told about %v", everybody)
	}
	for i := 0; i < len(some); i += 2 {
		if some[i] != w.ours && some[i] != behind || some[i] == behind && some[i+1] != 0 {
			t.Errorf("told %v", some)
		}
	}
	if !slices.Contains(some, behind) || !slices.Contains(some, w.ours) {
		t.Errorf("told %v, want both that have heard it", some)
	}
	data, err := json.Marshal(theirs[0])
	must(t, err)
	var fields map[string]any
	must(t, json.Unmarshal(data, &fields))
	if len(fields) != 8 {
		t.Errorf("a warning is %s", data)
	}

	// The police goes, and the warning stays. It says nothing about that.
	must(t, w.EndTrouble(t.Context(), id, quietly))
	if list := w.heard(behind); !equalJSON(list, theirs) {
		t.Errorf("the check has ended, and the warning is %+v", list)
	}
	w.clock.advance(time.UnixMilli(until).Sub(w.clock.now()) - time.Millisecond)
	if len(w.heard(behind)) != 1 {
		t.Error("the warning ends too early")
	}
	w.clock.advance(time.Millisecond)
	if len(w.heard(behind)) != 0 || len(w.heard(w.ours)) != 0 {
		t.Error("the warning is too old")
	}
	w.steps(9 * time.Hour)
	w.steps(9 * time.Hour)
	if n := w.count(`SELECT count(*) FROM incident WHERE kind = 'check'`); n != 1 {
		t.Errorf("weighed %d times", n)
	}
	w.wantBooksInOrder()
}

// The second truck that is weighed renews the warning, also for the own company.
func TestAnotherWarning(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	other, truck := w.join("Behind", "prague")
	w.send(w.ours, 1, 20)
	w.steps(40 * time.Minute)
	w.send(other, truck, 20)
	w.putCheck(along[3].ID, 12*time.Hour)
	w.steps(2 * time.Hour)
	first := w.heard(w.ours)
	w.steps(80 * time.Minute)
	mine, theirs := w.heard(w.ours), w.heard(other)
	if len(first) != 1 || len(mine) != 1 || len(theirs) != 1 {
		t.Fatalf("heard %+v, %+v and %+v", first, mine, theirs)
	}
	// Ours has passed it long ago, so it only knows the old one.
	if !equalJSON(mine, first) || theirs[0].HeardAt != first[0].HeardAt+(10*time.Minute).Milliseconds() || !theirs[0].ByOwn {
		t.Errorf("heard %+v and then %+v, and the other one %+v", first, mine, theirs)
	}
}

// anyRoad is the public id of one, which is another one in every world.
var anyRoad = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f-]{27}`)

// anyPlate is the text on a number plate, which every world invents. Nothing else.
var anyPlate = regexp.MustCompile(`("(?:plate|trailerPlate)":\{"country":"CZ","text":)"[^"]*"`)

// A truck that is only weighed. Whoever has not heard it must not notice anything, not
// even that something has happened: in no list, and in no message at that moment.
func TestNobodyNoticesACheck(t *testing.T) {
	type seen struct {
		at    time.Duration
		truck string
		told  int
	}
	watch := func(t *testing.T, hasCheck bool, what string) (list []seen, rest time.Duration) {
		w, along := newPumps(t, 25*time.Minute)
		told := 0
		w.OnTruckChange = func(int64) { told++ }
		w.OnNextChange = func(company, _ int64) {
			if company == w.rival {
				told++
			}
		}
		switch what {
		case "empty":
			w.dispatch(keyA)
		case "with a load":
			w.send(w.ours, 1, 20)
		case "fills up on the way":
			w.tank(300)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 20), Fuel: &FuelChoice{along[6].ID, fillUp}}, keyA))
		}
		if hasCheck {
			w.putCheck(along[4].ID, 24*time.Hour)
		}
		for _, s := range w.asRival().Trip.Segments {
			if s.Kind == "break" {
				rest = 4 * time.Duration(s.StartsAt-w.clock.now().UnixMilli()) * time.Millisecond
				break
			}
		}
		for at := time.Duration(0); at+2*time.Minute < rest; at += 2 * time.Minute {
			told = 0
			w.steps(2 * time.Minute)
			data, err := json.Marshal(w.asRival())
			must(t, err)
			list = append(list, seen{at, anyPlate.ReplaceAllString(anyRoad.ReplaceAllString(string(data), "road"), "$1"), told})
			if n := len(w.heard(w.rival)); n != 0 {
				t.Fatalf("the rival has heard %d warnings", n)
			}
		}
		if n := w.count(`SELECT count(*) FROM incident WHERE kind = 'check'`); (n == 1) != hasCheck {
			t.Fatalf("weighed %d times", n)
		}
		// After that, it is the truth that counts, without the reason.
		w.steps(20 * time.Minute)
		trip := w.asRival().Trip
		if trip.ArrivesAt != w.truck().Trip.ArrivesAt || slices.Contains(kindsOf(trip.Segments), "check") {
			t.Errorf("the rival sees %+v", trip)
		}
		wantNoGaps(t, trip.Segments)
		for _, s := range trip.Segments {
			if s.Kind == "drive" && s.EndsAt-s.StartsAt != (s.DriveTo-s.DriveFrom)/4 {
				t.Errorf("the rival sees that it drives slower: %+v", s)
			}
		}
		return list, rest
	}
	for _, what := range []string{"with a load", "empty", "fills up on the way"} {
		t.Run(what, func(t *testing.T) {
			var without, with []seen
			t.Run("group", func(t *testing.T) {
				t.Run("without", func(t *testing.T) { without, _ = watch(t, false, what) })
				t.Run("with", func(t *testing.T) { with, _ = watch(t, true, what) })
			})
			if len(without) == 0 || len(with) != len(without) {
				t.Fatalf("%d and %d steps", len(without), len(with))
			}
			for i := range with {
				if with[i] != without[i] {
					t.Fatalf("after %v, the rival sees with a check\n%+v\nand without one\n%+v", with[i].at, with[i], without[i])
				}
			}
		})
	}
}

// aroundCheck brings two trucks of our company on the road, one behind the other. The
// first one is weighed, and the second one is too heavy.
func aroundCheck(t *testing.T) (w *world, along []stops.Stop, router *detourRouter, second int64) {
	t.Helper()
	w, along = newRoad(t, 25*time.Minute)
	router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	w.router = router
	second = w.has(w.ours, "bozena", "prague")
	w.send(w.ours, 1, 20)
	w.steps(30 * time.Minute)
	w.send(w.ours, second, 28)
	return w, along, router, second
}

func TestHeavyTruckAsksWhetherToGoAround(t *testing.T) {
	for _, answer := range []string{goAround, waitHere, ""} {
		t.Run("answer "+answer, func(t *testing.T) {
			w, along, router, second := aroundCheck(t)
			w.putCheck(along[7].ID, 12*time.Hour) // after 3 h 20 min
			planned := w.as(w.ours, second).Trip
			w.steps(time.Hour + 200*time.Minute - 30*time.Minute) // the first one is there now
			if m := w.messages(w.ours)[0]; m.Kind != "radio" || m.Cause != WeightCheck || m.TruckID != second || m.Near != along[7].Near || m.IsOpen || m.HasWay || m.Fine != nil || !strings.Contains(m.Text, along[7].Near) {
				t.Fatalf("message = %+v, want no question before somebody has found another road", m)
			}
			for range 2 {
				must(t, w.findWays(t.Context()))
			}
			m := w.question()
			around, stay := option(m, goAround), option(m, waitHere)
			leaves := time.UnixMilli(planned.DepartedAt).Add((time.Hour + 200*time.Minute - besideTrouble) / 4)
			if !m.IsOpen || !m.HasWay || len(m.Options) != 2 || router.asked != 1 || stay.ArrivesAt != planned.ArrivesAt || around.ArrivesAt != planned.ArrivesAt+(12*time.Minute/4).Milliseconds() || m.Until != leaves.UnixMilli() || around.Price != 0 || stay.Profit <= around.Profit {
				t.Errorf("message = %+v, want 40 minutes instead of 28, until %d, and nothing about a fine", m, leaves.UnixMilli())
			}
			if len(w.messages(w.ours)) != 1 {
				t.Errorf("messages = %+v, want only the truck that is too heavy to ask", w.messages(w.ours))
			}
			before := w.as(w.rival, second)
			if answer != "" {
				var everybody, some []int64
				w.OnTruckChange = func(id int64) { everybody = append(everybody, id) }
				w.OnNextChange = func(company, truck int64) { some = append(some, company, truck) }
				must(t, w.Answer(t.Context(), w.ours, m.ID, answer))
				if len(everybody) != 0 || !slices.Equal(some, []int64{w.ours, second}) {
					t.Errorf("told everybody %v and some %v", everybody, some)
				}
			}
			if is := w.as(w.rival, second); !equalJSON(is, before) {
				t.Errorf("the rival sees that something has happened: %+v", is.Trip)
			}
			mine := w.as(w.ours, second).Trip
			w.steps(time.Hour)
			if n := w.count(`SELECT count(*) FROM incident WHERE kind = 'too_heavy'`); (n == 0) != (answer == goAround) {
				t.Errorf("%d fines after the answer %q", n, answer)
			}
			if answer != goAround {
				return
			}
			if len(mine.Detours) != 1 || mine.Detours[0].Meters <= 0 || mine.ArrivesAt != around.ArrivesAt || mine.Meters != planned.Meters+mine.Detours[0].Meters {
				t.Errorf("trip = %+v, want it on the other road", mine)
			}
			// Others see it on the main road, and nothing of the other one.
			theirs := w.as(w.rival, second).Trip
			for w.as(w.ours, second).Trip != nil {
				if theirs = w.as(w.rival, second).Trip; len(theirs.Detours) != 0 || theirs.Meters != planned.Meters {
					t.Fatalf("the rival sees %+v", theirs)
				}
				wantNoGaps(t, theirs.Segments)
				for _, s := range theirs.Segments {
					if s.Detour != nil || s.Kind == "check" || s.Kind == "drive" && s.EndsAt-s.StartsAt != (s.DriveTo-s.DriveFrom)/4 {
						t.Fatalf("the rival sees %+v", s)
					}
				}
				data, err := json.Marshal(theirs)
				must(t, err)
				if strings.Contains(string(data), mine.Detours[0].RouteID) {
					t.Fatalf("the rival sees the other road in %s", data)
				}
				w.steps(20 * time.Minute)
			}
			if theirs.ArrivesAt != mine.ArrivesAt {
				t.Errorf("in the end, the rival sees the arrival at %d, want %d", theirs.ArrivesAt, mine.ArrivesAt)
			}
			w.wantBooksInOrder()
		})
	}
}

func TestNoOtherRoadAroundACheck(t *testing.T) {
	w, along, _, second := aroundCheck(t)
	w.router = fakeRouter{drive: drive} // it knows none
	id := w.putCheck(along[7].ID, 12*time.Hour)
	w.steps(time.Hour + 200*time.Minute - 30*time.Minute)
	must(t, w.findWays(t.Context()))
	if m := w.messages(w.ours)[0]; m.Kind != "radio" || m.IsOpen || m.HasWay || len(m.Options) != 0 {
		t.Errorf("message = %+v", m)
	}
	must(t, w.EndTrouble(t.Context(), id, quietly)) // and then it is gone
	w.steps(time.Hour)
	if n := w.count(`SELECT count(*) FROM incident WHERE kind IN ('check', 'too_heavy')`); n != 1 {
		t.Errorf("weighed %d times, want only the first truck", n)
	}
	if k := w.as(w.ours, second); k.Trip == nil || k.Trip.TooHeavy != 3 || k.Trip.Check == nil || k.Trip.Check.Heard != nil {
		t.Errorf("trip = %+v, want it to have passed that place", k.Trip)
	}
}

func TestQuoteKnowsTheRadio(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	other, truck := w.join("Other", "prague")
	w.send(w.ours, 1, 20)
	w.putCheck(along[3].ID, 12*time.Hour)
	w.steps(2 * time.Hour)
	heavy := w.need(sim.Curtain, "prague", "hamburg", 28)
	quote := func() Quote {
		q, err := w.Quote(t.Context(), other, Order{TruckID: truck, FreightID: heavy})
		must(t, err)
		return q
	}
	before := quote()
	if before.Check == nil || before.Check.Heard != nil {
		t.Fatalf("check = %+v", before.Check)
	}
	w.steps(40*time.Minute + time.Hour/60*2)
	if len(w.heard(w.ours)) != 1 || len(w.heard(other)) != 0 {
		t.Fatalf("heard %+v and %+v", w.heard(w.ours), w.heard(other))
	}
	if q := quote(); !equalJSON(q.Check, before.Check) || !equalJSON(kindsOf(q.Segments), kindsOf(before.Segments)) {
		t.Errorf("check = %+v for a company that has heard nothing", q.Check)
	}
	// Our next load comes back on the same road, and the one after it goes there again.
	back := Order{TruckID: 1, FreightID: w.need(sim.Curtain, "hamburg", "prague", 28), Next: true}
	q := w.quote(back)
	want := &HeardNear{along[3].Near, w.heard(w.ours)[0].HeardAt}
	if !equalJSON(q.Check.Heard, want) || q.Check.Chance != before.Check.Chance || q.Check.Fine != before.Check.Fine {
		t.Errorf("check = %+v, want it with the warning %+v", q.Check, want)
	}
	must(t, w.BookAsSeen(t.Context(), w.ours, back, keyB))
	if k := w.truck(); !equalJSON(k.Next.Check.Heard, want) || k.Trip.Check != nil {
		t.Errorf("next load = %+v", k.Next.Check)
	}
	if light := w.quote(Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 20), Next: true}); light.Check != nil {
		t.Errorf("check = %+v for a load that is not too heavy", light.Check)
	}
	w.steps(2 * time.Hour)
	if k := w.truck(); k.Next.Check == nil || k.Next.Check.Heard != nil {
		t.Errorf("next load = %+v, want no old warnings", k.Next.Check)
	}
}

// The server was away while a truck was weighed and another one passed the same place.
func TestRadioAfterDowntime(t *testing.T) {
	w, along, router, second := aroundCheck(t)
	w.putCheck(along[7].ID, 24*time.Hour)
	w.clock.advance(12 * time.Hour)
	w.start(w.db)
	w.router = router
	w.events()
	must(t, w.findWays(t.Context()))
	for _, m := range w.messages(w.ours) {
		if m.IsOpen || m.Kind == warned {
			t.Errorf("message = %+v, want no question that nobody can answer", m)
		}
	}
	if k := w.as(w.ours, second); k.Trip != nil || len(w.heard(w.ours)) != 0 {
		t.Errorf("truck = %+v, heard %+v", k, w.heard(w.ours))
	}
	if n := w.count(`SELECT count(*) FROM incident WHERE kind = 'too_heavy'`); n != 1 {
		t.Errorf("%d fines", n)
	}
}

// What others see of a way around a check, whatever happens on it.
func TestOthersSeeTheMainRoad(t *testing.T) {
	const m = int64(time.Minute / time.Millisecond)
	d := 0
	stage := func(kind string, starts, ends, from, to int64, isAround bool) SegmentView {
		s := SegmentView{Kind: kind, StartsAt: starts * m / 4, EndsAt: ends * m / 4, DriveFrom: from * m, DriveTo: to * m}
		if isAround {
			s.Detour = &d
		}
		return s
	}
	detours := []storedDetour{{DetourView{RouteID: "secret", Meters: 5_000}, &skipped{100 * m, 130 * m}}}
	for name, tc := range map[string]struct{ have, want []SegmentView }{
		"longer": {
			[]SegmentView{stage("load", 0, 60, 0, 0, false), stage("drive", 60, 160, 0, 100, false), stage("drive", 160, 210, 0, 50, true), stage("drive", 210, 310, 130, 230, false), stage("unload", 310, 370, 230, 230, false)},
			[]SegmentView{stage("load", 0, 60, 0, 0, false), stage("drive", 60, 290, 0, 230, false), stage("unload", 290, 370, 230, 230, false)},
		},
		"with a break on the other road": {
			[]SegmentView{stage("drive", 0, 100, 0, 100, false), stage("drive", 100, 120, 0, 20, true), stage("break", 120, 165, 20, 20, true), stage("drive", 165, 195, 20, 50, true), stage("drive", 195, 200, 130, 135, false), stage("unload", 200, 260, 135, 135, false)},
			[]SegmentView{stage("drive", 0, 120, 0, 120, false), stage("break", 120, 165, 120, 120, false), stage("drive", 165, 180, 120, 135, false), stage("unload", 180, 260, 135, 135, false)},
		},
		"with a break at its end": {
			[]SegmentView{stage("drive", 0, 100, 0, 100, false), stage("drive", 100, 140, 0, 40, true), stage("break", 140, 185, 40, 40, true), stage("drive", 185, 195, 40, 50, true), stage("drive", 195, 200, 130, 135, false), stage("unload", 200, 260, 135, 135, false)},
			[]SegmentView{stage("drive", 0, 130, 0, 130, false), stage("break", 130, 185, 130, 130, false), stage("drive", 185, 190, 130, 135, false), stage("unload", 190, 260, 135, 135, false)},
		},
	} {
		got := track{stages: tc.have, detours: detours}.withoutSecrets(false)
		if !equalJSON(got.Segments, tc.want) || len(got.Detours) != 0 || got.extra() != 0 {
			t.Errorf("%s: %+v, want %+v", name, got, tc.want)
		}
	}
	// Another detour, to a stop, keeps its place in the list.
	one := 1
	s := stage("drive", 0, 10, 0, 10, false)
	s.Detour = &one
	got := track{stages: []SegmentView{s}, detours: append(detours, storedDetour{DetourView{RouteID: "public", Meters: 1_000}, nil})}.withoutSecrets(false)
	if len(got.Detours) != 1 || got.Detours[0].RouteID != "public" || *got.Segments[0].Detour != 0 || got.extra() != 1_000 {
		t.Errorf("others see %+v", got)
	}
}
