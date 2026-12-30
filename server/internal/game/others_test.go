package game

import (
	"context"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// rivalsPage is what a rival has on the map for one truck, and what comes to it.
type rivalsPage struct {
	*world
	truck int64
	told  int // messages to everybody about this truck
	seen  *TripView
	at    int64
}

func (w *world) onThePageOfARival(truck int64) *rivalsPage {
	w.t.Helper()
	p := &rivalsPage{world: w, truck: truck}
	w.OnTruckChange = func(id int64) {
		if id == truck {
			p.told++
		}
	}
	p.look()
	return p
}

func (p *rivalsPage) look() { p.seen, p.at = p.as(p.rival, p.truck).Trip, p.clock.now().UnixMilli() }

// pass lets some real time pass and looks again. What was over must be the same. If
// nothing else happens in public, there is a message at every change and no other one.
func (p *rivalsPage) pass(d time.Duration, isQuiet bool) {
	p.t.Helper()
	before, from := p.seen, p.at
	p.told = 0
	p.clock.advance(d)
	p.events()
	told := p.told
	if p.look(); before == nil || p.seen == nil {
		return
	}
	wantNoGaps(p.t, p.seen.Segments)
	for i, s := range before.Segments {
		if s.StartsAt >= from {
			break // what is not there yet can change
		}
		if i >= len(p.seen.Segments) {
			p.t.Fatalf("after %v, the rival does not see the past any more: %+v, and before %+v", p.at, p.seen.Segments, before.Segments)
		}
		is := p.seen.Segments[i]
		if s.EndsAt <= from && !equalJSON(is, s) || is.StartsAt != s.StartsAt || is.Kind != s.Kind || is.DriveFrom != s.DriveFrom || is.EndsAt < min(s.EndsAt, from) {
			p.t.Fatalf("stage %d was %+v and is %+v in the past of the rival", i, s, is)
		}
	}
	for i, s := range p.seen.Segments {
		if s.Kind == "check" || s.Kind == "unload_rest" || s.Kind == "drive" && s.Detour == nil && max(s.EndsAt-s.StartsAt-(s.DriveTo-s.DriveFrom)/4, (s.DriveTo-s.DriveFrom)/4-s.EndsAt+s.StartsAt) > 3 {
			p.t.Fatalf("stage %d is %+v", i, s)
		}
		if s.Kind == "refuel" && s.EndsAt-s.StartsAt != (sim.Truck.Refuel/4).Milliseconds() {
			p.t.Fatalf("stage %d takes %d ms: %+v", i, s.EndsAt-s.StartsAt, s)
		}
	}
	if n := len(kindsOf(p.seen.Segments)) - len(slices.DeleteFunc(kindsOf(p.seen.Segments), func(k string) bool { return k == "refuel" })); n > 1 {
		p.t.Fatalf("the rival sees that it fills up %d times: %v", n, kindsOf(p.seen.Segments))
	}
	changes := 0
	for _, s := range p.seen.Segments {
		if s.StartsAt > from && s.StartsAt <= p.at {
			changes++
		}
	}
	if isQuiet && (changes > 0) != (told > 0) {
		p.t.Errorf("%d changes from %d to %d on the page of the rival, and %d messages: %+v", changes, from, p.at, told, p.seen.Segments)
	}
}

// A truck is weighed, or goes around a check, and a rival looks at it all the time. It
// never sees another past, and it gets its messages when something changes on its page.
// At those times, and at no others, the truck could give the police away.
func TestARivalWatches(t *testing.T) {
	for name, tc := range map[string]struct {
		tonnes float64
		pump   int // where it wants to fill up, 0 for nowhere
		litres int
		check  int
		slow   time.Duration // the other road
		around bool
		ahead  time.Duration // how long the truck that warns it has been on the way
	}{
		"weighed":                               {tonnes: 20, check: 4},
		"weighed before the pump":               {tonnes: 20, check: 2, pump: 4, litres: 300},
		"weighed at the pump":                   {tonnes: 20, check: 4, pump: 4, litres: 300},
		"weighed where it takes a break":        {tonnes: 20, check: 9},
		"goes around":                           {tonnes: 28, check: 7, slow: 40 * time.Minute, around: true},
		"goes around the pump":                  {tonnes: 28, check: 4, pump: 4, litres: 300, slow: 40 * time.Minute, around: true},
		"goes around the pump, and needs it":    {tonnes: 28, check: 4, pump: 4, litres: 160, slow: 40 * time.Minute, around: true},
		"goes around the last pump":             {tonnes: 28, check: 12, pump: 12, litres: 160, slow: 40 * time.Minute, around: true},
		"goes around the break":                 {tonnes: 28, check: 9, slow: 40 * time.Minute, around: true, ahead: 80 * time.Minute},
		"a long way around":                     {tonnes: 28, check: 4, slow: 75 * time.Minute, around: true},
		"empty, weighed shortly before the end": {check: 21},
	} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			w.router = slowRouter{fakeRouter{drive: drive}, tc.slow}
			truck := w.has(w.ours, "bozena", "prague")
			if tc.around { // somebody has to be there before it
				w.send(w.ours, 1, 20)
				w.steps(max(tc.ahead, 30*time.Minute))
			}
			o := Order{TruckID: truck, To: "hamburg"}
			if tc.tonnes > 0 {
				o = Order{TruckID: truck, FreightID: w.need(sim.Curtain, "prague", "hamburg", tc.tonnes)}
			}
			if tc.pump > 0 {
				w.exec(`UPDATE truck SET tank_ml = $2::int * 1000, tank_value = $2::int * 150 WHERE id = $1`, truck, tc.litres)
				o.Fuel = &FuelChoice{along[tc.pump].ID, fillUp}
			}
			must(t, w.Dispatch(t.Context(), w.ours, o, keyA))
			w.putCheck(along[tc.check].ID, 24*time.Hour)
			page := w.onThePageOfARival(truck)
			asked := false
			for w.as(w.ours, truck).Trip != nil {
				page.pass(20*time.Second, true)
				if !tc.around || asked {
					continue
				}
				must(t, w.findWays(t.Context()))
				for _, m := range w.messages(w.ours) {
					if m.Kind == warned && m.IsOpen {
						must(t, w.Answer(t.Context(), w.ours, m.ID, goAround))
						asked = true
					}
				}
			}
			if asked != tc.around || w.count(`SELECT count(*) FROM incident i JOIN trip t ON t.id = i.trip_id WHERE i.kind = 'check' AND t.truck_id <> 1`) != map[bool]int{true: 0, false: 1}[tc.around] {
				t.Errorf("asked: %v, and not weighed as it should be", asked)
			}
			var trip int64
			w.scan(&trip, `SELECT max(id) FROM trip WHERE truck_id = $1`, truck)
			f := w.report(trip).Fuel
			adds(t, f)
			if tc.around && tc.pump > 0 && (tc.litres < 195) != (f.Stop != nil) || f.Extra != nil {
				t.Errorf("fuel = %+v, want another station only if it needs one", f)
			}
			w.wantBooksInOrder()
		})
	}
}

// slowRouter knows a way around everything that takes so long.
type slowRouter struct {
	fakeRouter
	take time.Duration
}

func (r slowRouter) RouteAvoiding(ctx context.Context, from, to, avoid routing.LonLat, class string) (routing.Route, error) {
	road, err := (&detourRouter{fakeRouter: r.fakeRouter}).RouteAvoiding(ctx, from, to, avoid, class)
	road.Drive = r.take
	road.Points[len(road.Points)-1].Drive = r.take
	return road, err
}

// Whatever else happens to a truck that hides something: the past of the rival stays.
func TestThePastOfARivalNeverChanges(t *testing.T) {
	names := []string{}
	for name := range whatHappens {
		names = append(names, name)
	}
	slices.Sort(names)
	for seed := range uint64(4) {
		t.Run(string(rune('A'+seed)), func(t *testing.T) {
			rng := rand.New(rand.NewPCG(seed, 78))
			w, along := newPumps(t, 25*time.Minute)
			w.router = slowRouter{fakeRouter{drive: drive}, time.Duration(30+rng.IntN(50)) * time.Minute}
			truck, around, weighed := w.has(w.ours, "bozena", "prague"), 0, 0
			// Whether a truck finds a way around depends on luck, so it can take some days more.
			for i := 0; i < 8 || i < 60 && (weighed == 0 || around == 0); i++ {
				w.newDay()
				w.exec(`UPDATE truck SET tank_ml = $1::int * 1000, tank_value = $1::int * 150`, 120+rng.IntN(100))
				w.park(truck, "prague")
				w.park(1, "prague")
				w.exec(`UPDATE driver SET hours = '{}', hours_at = $1`, w.clock.now().Add(-day))
				w.send(w.ours, truck, 20) // it warns the other one
				w.steps(20 * time.Minute)
				o := Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", float64(20+8*(i%2))), Fuel: &FuelChoice{along[2+rng.IntN(9)].ID, fillUp}}
				must(t, w.Dispatch(t.Context(), w.ours, o, key(800+i)))
				w.putCheck(along[2+rng.IntN(8)].ID, 24*time.Hour)
				page := w.onThePageOfARival(1)
				for w.truck().Trip != nil {
					if rng.IntN(25) == 0 {
						whatHappens[names[rng.IntN(len(names))]](w, along, rng)
						page.pass(0, false)
					}
					must(t, w.findWays(t.Context()))
					for _, m := range w.messages(w.ours) {
						if m.IsOpen && len(m.Options) > 0 && m.TruckID == 1 && rng.IntN(3) > 0 {
							must(t, ignore(w.Answer(t.Context(), w.ours, m.ID, m.Options[len(m.Options)-1].ID), ErrTooLate))
							break // it can take the next question away
						}
					}
					page.pass(time.Duration(1+rng.IntN(240))*time.Second, false)
				}
				around += w.count(`SELECT count(*) FROM incident WHERE kind = 'radio' AND choice = 'around' AND trip_id = (SELECT max(id) FROM trip WHERE truck_id = 1)`)
				weighed += w.count(`SELECT count(*) FROM incident WHERE kind = 'check' AND trip_id = (SELECT max(id) FROM trip WHERE truck_id = 1)`)
				for w.as(w.ours, truck).Trip != nil {
					w.steps(time.Hour)
				}
			}
			if weighed == 0 || around == 0 {
				t.Errorf("weighed %d times, and %d ways around, so this shows nothing", weighed, around)
			}
			w.wantBooksInOrder()
		})
	}
}

// newDay takes everything off the road.
func (w *world) newDay() {
	w.t.Helper()
	w.exec(`UPDATE trouble SET ends_at = $1 WHERE ends_at > $1`, w.clock.now())
	w.exec(`UPDATE closure SET ends_at = $1 WHERE ends_at > $1`, w.clock.now())
	must(w.t, w.loadTrouble(w.t.Context()))
	_, err := w.loadClosures(w.t.Context())
	must(w.t, err)
}

// The rival sees a truck fill up, but it was weighed before and is not there yet. In that
// moment, something happens that everybody may see. Filling up still takes as long as
// always, and it does not come a second time.
func TestSomethingHappensWhileARivalSeesItFillUp(t *testing.T) {
	for name, happens := range map[string]func(w *world, along []stops.Stop){
		"a breakdown":        func(w *world, _ []stops.Stop) { w.breakDownNow(124*time.Minute, "belt") }, // at once
		"a stop that closes": func(w *world, along []stops.Stop) { w.closeStop(along[9].ID, "power_cut", 10*time.Hour) },
		"trouble":            func(w *world, along []stops.Stop) { w.putTrouble(along[6].ID, 12*time.Hour, 40*time.Minute) },
	} {
		t.Run(name, func(t *testing.T) {
			w, along := newPumps(t, 25*time.Minute)
			w.tank(300)
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 20), Fuel: &FuelChoice{along[4].ID, fillUp}}, keyA))
			w.putCheck(along[2].ID, 24*time.Hour)
			page := w.onThePageOfARival(1)
			for w.clock.now().UnixMilli()-page.seen.DepartedAt < ((time.Hour + 129*time.Minute) / 4).Milliseconds() {
				page.pass(15*time.Second, true)
			}
			if s := stageOf(page.seen.Segments, "refuel"); s == nil || s.StartsAt >= page.at || s.EndsAt <= page.at || stageOf(w.truck().Trip.Segments, "refuel").StartsAt <= page.at {
				t.Fatalf("the rival sees %+v, want it to fill up now", page.seen.Segments)
			}
			happens(w, along)
			for w.truck().Trip != nil {
				page.pass(10*time.Second, false)
				if page.seen == nil {
					break
				}
				if s := stageOf(page.seen.Segments, "refuel"); s == nil || s.EndsAt-s.StartsAt != (sim.Truck.Refuel/4).Milliseconds() {
					t.Fatalf("the rival sees %+v", page.seen.Segments)
				}
			}
			if n := w.count(`SELECT count(*) FROM incident`); n < 1 {
				t.Error("nothing has happened")
			}
			w.wantIn("hamburg")
		})
	}
}

// Two things of the same kind right after each other at the same place stay two for others,
// also when something secret begins later. What only goes on at that moment stays one.
func TestWhatOthersHaveSeenStaysInPieces(t *testing.T) {
	stage := func(kind string, starts, ends, from, to int64) SegmentView {
		return SegmentView{Kind: kind, StartsAt: starts, EndsAt: ends, DriveFrom: from, DriveTo: to}
	}
	stages := []SegmentView{stage("drive", 0, 100, 0, 400), stage("repair", 100, 200, 400, 400), stage("repair", 200, 300, 400, 400), stage("drive", 300, 500, 400, 1200), stage("unload", 500, 560, 1200, 1200)}
	saw := track{stages: slices.Clone(stages)}.seenAt(0)
	for _, until := range []int64{50, 150, 200, 250, 300, 400, 520} {
		c := cover{Until: until, Segments: slices.Clone(saw.Segments), Detours: saw.Detours}
		if now := (track{stages: slices.Clone(stages), cover: &c}).seenAt(until); !equalJSON(now.Segments, saw.Segments) {
			t.Errorf("until %d, they see %+v, and before %+v", until, now.Segments, saw.Segments)
		}
	}
}
