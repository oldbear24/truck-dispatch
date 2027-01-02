package game

import (
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// wantSlotsFit checks what is reserved on all lines: every place belongs to a trip that is not over yet, none of them
// belongs to one of the others, and every trip has what its time table needs. That two trips have the same one is
// impossible, because of the key of the table.
func (w *world) wantSlotsFit() {
	w.t.Helper()
	ctx := w.t.Context()
	if n := w.count(`SELECT count(*) FROM line_slot s JOIN carrier_trip t ON t.id = s.trip_id WHERE t.state NOT IN ('planned', 'underway') AND s.moved_from IS NULL`); n != 0 {
		w.t.Errorf("%d places belong to trips that are over", n)
	}
	// This server may not have read yet that a runway is closed, and then it knows nothing of those that come for that.
	_, err := w.readRunways(ctx, w.db)
	must(w.t, err)
	rows, err := w.db.Query(ctx, `SELECT line, place, cell, trip_id, moved_from FROM line_slot`)
	must(w.t, err)
	type taken struct {
		Line string
		sim.Slot
		Trip int64
		From *int64
	}
	slots, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (x taken, err error) {
		return x, row.Scan(&x.Line, &x.Place, &x.Cell, &x.Trip, &x.From)
	})
	must(w.t, err)
	has, moved := map[int64][]sim.Slot{}, map[sim.Slot]bool{}
	for _, x := range slots {
		if x.From != nil {
			moved[sim.Slot{Place: x.Place, Cell: *x.From}] = true
		}
	}
	for _, x := range slots {
		l, err := w.line(x.Line)
		must(w.t, err)
		if who := w.otherAt(l, x.Slot); who != nil && !moved[x.Slot] && !who.IsDiverted { // one of those goes somewhere else then
			w.t.Errorf("trip %d has %+v, and that is taken by %+v", x.Trip, x.Slot, *who)
		}
		if x.From != nil { // one of the others that has made room
			if old := (sim.Slot{Place: x.Place, Cell: *x.From}); w.otherAt(l, old) == nil || x.Cell <= old.Cell {
				w.t.Errorf("nobody has moved from %+v to %+v", old, x.Slot)
			}
			continue
		}
		has[x.Trip] = append(has[x.Trip], x.Slot)
	}
	rows, err = w.db.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE t.state IN ('planned', 'underway') AND t.legs IS NOT NULL`)
	must(w.t, err)
	trips, err := pgx.CollectRows(rows, scanCarrierTrip)
	must(w.t, err)
	for _, t := range trips {
		l, err := w.lineFor(t.line, t.model)
		must(w.t, err)
		if t.asks() || t.holds() {
			continue // it looks for a place when it goes on
		}
		w.wantPlaces(l, t, has[t.id])
	}
}

// wantPlaces compares the time table of a trip with the places that it has. What is over may be gone.
func (w *world) wantPlaces(l line, t carrierTrip, has []sim.Slot) {
	w.t.Helper()
	if !l.kind.Way.HasOthers {
		return
	}
	// Somebody can be there a second of the game before his cell begins. Nobody waits for so short.
	rounding := w.Game.clock.Real(time.Second).Milliseconds()
	now, needs := w.clock.now().UnixMilli(), []sim.Slot{}
	needed := func(space sim.Space, stop string, n int, from, to int64) {
		if from <= now || n == 0 && space.Count > 1 {
			return
		}
		from, to = from+rounding, max(to-rounding, from+rounding+1)
		lasts := w.Game.clock.Moment(time.UnixMilli(to)).Sub(w.Game.clock.Moment(time.UnixMilli(from)))
		needs = append(needs, space.Slots(stop, max(n, 1), w.Game.clock.Moment(time.UnixMilli(from)), lasts)...)
	}
	last := t.legs[len(t.legs)-1]
	comes := w.timeTable(l, t).arrives.Add(-t.unloadsAt(last.Ends)).UnixMilli()
	switch {
	case l.kind.Air != nil:
		for _, p := range w.timeTable(l, t).parts {
			if p.Phase == phaseTakeOff {
				needed(sim.Runway, t.from, 1, p.StartsAt, p.StartsAt+1)
			}
		}
		needed(sim.Runway, last.Ends, 1, comes, comes+1)
	case l.kind.Water != nil, l.kind.Sea != nil:
		needed(sim.Berth, t.to, last.Comes, comes, comes+t.unload.Milliseconds())
	default:
		needed(sim.Track, t.to, last.Comes, comes, comes+t.unload.Milliseconds())
	}
	for _, s := range needs {
		if !slices.Contains(has, s) {
			_, stop, _ := s.Space()
			goal := slices.DeleteFunc(slices.Clone(has), func(x sim.Slot) bool { _, at, _ := x.Space(); return at != stop })
			w.t.Errorf("trip %d (at anchor: %v) needs %+v, and there it has only %+v. Its legs: %s", t.id, t.atAnchor, s, goal, asJSON(t.legs))
			return
		}
	}
}

// Two companies plan their planes at the same moment on two servers, so they want the same slots. Each
// one gets others, and never the same. RACES plays more of them.
func TestTwoPlanesWantTheSameSlot(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	ctx := t.Context()
	races, _ := strconv.Atoi(os.Getenv("RACES"))
	races = max(races, 25)
	other, err := New(ctx, w.db, w.router, Config{Now: w.clock.now, Cities: w.cities, Lines: LinesOn})
	must(t, err)
	servers := []*Game{w.Game, other}
	var planes []int64
	companies := []int64{w.ours, w.rival, w.ours, w.rival}
	for i, company := range companies {
		w.gift(company, 900_000*sim.Euro)
		id, err := w.BuyCarrier(ctx, company, "air", "air_1", []string{"prague-airport", "prague-airport", "vienna-airport", "vienna-airport"}[i], sim.Plane.Usual().Price, key(i+1))
		must(t, err)
		planes = append(planes, id)
	}
	rng, planned, refused, keys := rand.New(rand.NewPCG(1, 2)), 0, 0, 100
	for round := range races {
		departs := w.clock.now().Add(w.Game.clock.Real(time.Duration(40+rng.IntN(40*60)) * time.Minute)).Truncate(time.Millisecond).UnixMilli()
		var all sync.WaitGroup
		errs, began := make([]error, len(planes)), make(chan struct{})
		for i, id := range planes {
			g := servers[i%2]
			keys += 2
			k := key(keys)
			all.Go(func() {
				p, err := g.QuoteCarrier(ctx, companies[i], id, CarrierOrder{DepartsAt: &departs})
				if err != nil {
					errs[i] = err
					return
				}
				<-began
				_, errs[i] = g.PlanCarrierTrip(ctx, companies[i], id, CarrierOrder{DepartsAt: &departs, ArrivesAt: &p.ArrivesAt}, p.Cost, k)
			})
		}
		time.Sleep(time.Duration(rng.IntN(20)) * time.Millisecond)
		close(began)
		all.Wait()
		for i, err := range errs {
			switch {
			case err == nil:
				planned++
			case errors.Is(err, ErrLineFull), errors.Is(err, ErrNewPlan), errors.Is(err, ErrOtherPrice), errors.As(err, new(Invalid)):
				refused++ // the other one was quicker, or there is a storm
			default:
				t.Fatalf("round %d, plane %d: %v", round, i, err)
			}
		}
		if w.wantSlotsFit(); t.Failed() {
			t.Fatalf("in round %d", round)
		}
		if n, trips := w.count(`SELECT count(DISTINCT trip_id) FROM line_slot`), w.count(`SELECT count(*) FROM carrier_trip WHERE state = 'planned'`); n != trips {
			t.Fatalf("round %d: %d trips are planned, and %d have a place", round, trips, n)
		}
		for i, id := range planes {
			if errs[i] == nil {
				keys++
				must(t, servers[i%2].CancelCarrierTrip(ctx, companies[i], id, key(keys)))
			}
		}
		if n := w.count(`SELECT count(*) FROM line_slot`); n != 0 {
			t.Fatalf("round %d: %d places do not come back", round, n)
		}
	}
	t.Logf("%d rounds: %d trips were planned, and %d were refused because somebody was quicker", races, planned, refused)
	if planned < races {
		t.Error("nearly nobody could plan a trip")
	}
}

// Everything for which a trip waits is among the movements that everybody sees, at that place and at that time.
func TestOneSeesWhatOneWaitsFor(t *testing.T) {
	for name, mode := range map[string]LinesMode{"usual": LinesOn, "a test game": LinesTest} { // there, all boats are quicker
		t.Run(name, func(t *testing.T) { seesWhatOneWaitsFor(t, mode) })
	}
}

func seesWhatOneWaitsFor(t *testing.T, mode LinesMode) {
	w := newLines(t)
	w.again(mode)
	w.real()
	ctx := t.Context()
	kinds := map[string]int{}
	w.gift(w.ours, 900_000*sim.Euro)
	for i, x := range []struct{ line, model, stop string }{{"rail", "rail_1", "prague-uhrineves"}, {"rail", "rail_1", "hamburg-billwerder"}, {"river", "river_1", "dresden-alberthafen"}, {"river", "river_1", "magdeburg-hansehafen"}, {"air", "air_1", "prague-airport"}, {"air", "air_1", "vienna-airport"}} {
		l, err := w.line(x.line)
		if err != nil {
			continue // this world is too small for it
		}
		m, _ := l.kind.Model(x.model)
		id, err := w.BuyCarrier(ctx, w.ours, x.line, x.model, x.stop, m.Price, key(i+1))
		must(t, err)
		for h := range 16 {
			order := CarrierOrder{DepartsAt: new(w.clock.now().Add(w.Game.clock.Real(2*time.Hour + time.Duration(h)*157*time.Minute)).Truncate(time.Millisecond).UnixMilli())}
			if l.kind.Every > 0 {
				list := w.departures(l.kind, lineDepartures)
				order.DepartsAt = new(list[h%len(list)].UnixMilli())
				order.Mode = []string{"usual", "goods"}[h/len(list)]
			}
			p, err := w.QuoteCarrier(ctx, w.ours, id, order)
			must(t, err)
			if p.NextAt != nil || p.Why != nil {
				continue
			}
			for _, s := range p.Way.Stays {
				kinds[s.Kind]++
				if s.By == nil {
					if s.Kind != sim.StayWorks && s.Kind != sim.StaySnow && s.Kind != sim.StayIce && s.Kind != sim.StayBridge && s.Lasts > w.Game.clock.Real(sim.Start.Cell).Milliseconds() {
						t.Errorf("%s: for whom is %+v?", x.line, s)
					}
					continue
				}
				from, to := time.UnixMilli(s.StartsAt-1), time.UnixMilli(s.StartsAt+s.Lasts)
				found := false
				for a := from; a.Before(to) && !found; a = a.Add(w.Game.clock.Real(trafficFor)) {
					b := a.Add(w.Game.clock.Real(trafficFor))
					v, err := w.Traffic(ctx, w.ours, x.line, a, b)
					must(t, err)
					found = slices.ContainsFunc(v.Movements, func(m Movement) bool {
						return m.ID == s.By.ID && m.Model == s.By.Kind && slices.ContainsFunc(m.Parts, func(y LinePart) bool {
							return l.kind.Air != nil || min(y.FromMeters, y.ToMeters) <= s.Meters+5_000 && max(y.FromMeters, y.ToMeters) >= s.Meters-5_000
						})
					})
				}
				if !found {
					t.Errorf("%s waits at %s for somebody whom nobody sees: %+v, %+v", x.line, s.Where, s, *s.By)
				}
			}
		}
	}
	t.Logf("stops: %v", kinds)
	if kinds[sim.StayOncoming] == 0 || kinds[sim.StayPassing] == 0 || kinds[sim.StayQueue] == 0 {
		t.Error("that was too quiet")
	}
}

// The movements have no gaps, no two planes are on a runway at once, and nobody learns the plan of somebody else.
func TestMovementsOfOthers(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	ctx := t.Context()
	w.gift(w.rival, 900_000*sim.Euro)
	id, err := w.BuyCarrier(ctx, w.rival, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(1))
	must(t, err)
	now := w.clock.now()
	see := func(company int64) TrafficView {
		t.Helper()
		v, err := w.Traffic(ctx, company, "air", w.clock.now(), w.clock.now().Add(w.Game.clock.Real(2*time.Hour)))
		must(t, err)
		return v
	}
	onRunway := map[string]string{}
	for range 12 {
		v := see(w.ours)
		if len(v.Movements) == 0 || len(v.Busy) != 2*busyHours {
			t.Fatalf("%d movements and %d hours", len(v.Movements), len(v.Busy))
		}
		for _, m := range v.Movements {
			for i, p := range m.Parts {
				if p.Phase == "" || p.EndsAt < p.StartsAt || i > 0 && p.StartsAt != m.Parts[i-1].EndsAt {
					t.Fatalf("a gap in %+v", m)
				}
				if p.Phase == phaseTakeOff || p.Phase == phaseLanding {
					at := p.EndsAt
					if p.Phase == phaseTakeOff {
						at = p.StartsAt
					}
					s := fmt.Sprint(strings.Split(m.ID, "-")[1], w.Game.clock.Moment(time.UnixMilli(at))/sim.Moment(sim.Runway.Cell))
					if x := onRunway[s]; x != "" && x != m.ID {
						t.Errorf("%s and %s are on a runway at the same time", x, m.ID)
					}
					onRunway[s] = m.ID
				}
			}
		}
		w.clock.advance(w.Game.clock.Real(2 * time.Hour))
	}
	for _, b := range see(w.ours).Busy {
		if b.Share < 0 || b.Share > 1 || b.Where != "prague-airport" && b.Where != "vienna-airport" {
			t.Errorf("busy = %+v", b)
		}
	}

	players := func(company int64) (list []Movement) {
		for _, m := range see(company).Movements {
			if m.IsPlayer {
				list = append(list, m)
			}
		}
		return list
	}
	w.exec(`UPDATE weather SET kind = 'clear', temperature = 15`)
	p, err := w.QuoteCarrier(ctx, w.rival, id, CarrierOrder{})
	must(t, err)
	if p.Why != nil {
		t.Fatal(*p.Why)
	}
	trip, err := w.PlanCarrierTrip(ctx, w.rival, id, CarrierOrder{DepartsAt: &p.DepartsAt}, p.Cost, key(2))
	must(t, err)
	if list := players(w.ours); len(list) != 0 {
		t.Errorf("we see a plan of the rival: %+v", list)
	}
	w.waitUntil(p.DepartsAt)
	list := players(w.ours)
	if len(list) != 1 || list[0].ID != playerID(trip) || list[0].Model != "air_1" || list[0].IsBack || len(players(w.rival)) != 0 {
		t.Errorf("the plane of the rival = %+v", list)
	}
	for _, x := range [][2]time.Time{{now, now}, {now, now.Add(w.Game.clock.Real(3 * time.Hour))}, {now.Add(20 * day), now.Add(20*day + time.Minute)}} {
		if _, err := w.Traffic(ctx, w.ours, "air", x[0], x[1]); !errors.As(err, new(Invalid)) {
			t.Errorf("from %v to %v: %v", x[0], x[1], err)
		}
	}
}

// A trip from before there was traffic has no legs. It keeps all its times to the millisecond, whatever the server
// knows by now.
func TestTripsFromBeforeKeepTheirTimes(t *testing.T) {
	w := newAir(t, LinesOn) // calm, so nobody waits for others
	ctx := t.Context()
	w.gift(w.ours, 900_000*sim.Euro)
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(1))
	must(t, err)
	w.exec(`UPDATE weather SET kind = 'clear', late_kind = 'clear', temperature = 15, late_temperature = 15`)
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	must(t, err)
	w.luck = luckIs(false, 0.5)
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{DepartsAt: &p.DepartsAt}, p.Cost, key(2))
	must(t, err)
	w.exec(`UPDATE carrier_trip SET legs = NULL`)
	w.exec(`DELETE FROM line_slot`)
	w.again(LinesOn)
	if n := w.count(`SELECT count(DISTINCT place) FROM line_slot`); n < 1 || n > 3 { // both runways and its stand, as far as they are free
		t.Errorf("a trip from before has %d places", n)
	}
	w.real()
	w.luck = luckIs(false, 0.5)
	for w.air().Carriers[0].Trip != nil {
		x := w.air().Carriers[0].Trip
		if x.ArrivesAt != p.ArrivesAt || x.DepartsAt != p.DepartsAt || x.Parts[0].StartsAt != p.DepartsAt || x.Parts[0].Phase != "" {
			t.Fatalf("the trip has changed: %+v, want it to arrive at %d", x, p.ArrivesAt)
		}
		w.wantParts(x)
		w.waitUntil(w.clock.now().Add(time.Minute).UnixMilli())
	}
	if last := w.air().Carriers[0].Last; last.At != p.ArrivesAt || last.EndsAt != "vienna-airport" {
		t.Errorf("last = %+v", last)
	}
	if n := w.count(`SELECT count(*) FROM line_slot`); n != 0 {
		t.Errorf("%d places do not come back", n)
	}
}

// whereIs is the place of something at a moment: the way on the ground with its metres, or a point in the air.
func whereIs(parts []LinePart, at int64) (way string, x, y float64) {
	for _, p := range parts {
		if at < p.StartsAt || at >= p.EndsAt {
			continue
		}
		share := float64(at-p.StartsAt) / float64(p.EndsAt-p.StartsAt)
		if p.Ground != nil {
			return p.Ground.Way, float64(p.Ground.From) + share*float64(p.Ground.To-p.Ground.From), 0
		}
		if p.Off != nil {
			return "air", p.Off.From[0] + share*(p.Off.To[0]-p.Off.From[0]), p.Off.From[1] + share*(p.Off.To[1]-p.Off.From[1])
		}
		return "line", float64(p.FromMeters) + share*float64(p.ToMeters-p.FromMeters), 0
	}
	return "", 0, 0
}

func inPhase(parts []LinePart, phase string) LinePart {
	return (&CarrierTripView{Parts: parts}).part(phase)
}

// onRunway is when something has the runway: it takes off from then on, or has landed.
func onRunway(parts []LinePart) int64 {
	for _, p := range parts {
		switch p.Phase {
		case phaseTakeOff:
			return p.StartsAt
		case phaseLanding:
			return p.EndsAt
		}
	}
	return 0
}

// A plane with a fire on board lands first. One of the others gives it its slot, and one sees that on the map: nobody
// jumps, a plane in the air flies a circle, and one on the ground waits in the queue. No two have the same slot.
func TestAPlaneOnFireLandsFirst(t *testing.T) {
	for _, wantsGoing := range []bool{false, true} {
		t.Run(fmt.Sprintf("the other one takes off %v", wantsGoing), func(t *testing.T) {
			w := newAir(t, LinesOn)
			w.real()
			ctx := t.Context()
			id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(901))
			w.ok(err)
			clock := w.Game.clock
			departs := clock.DayStart(clock.Day(w.clock.now()) + 1).Add(clock.Real(7 * time.Hour)).UnixMilli() // the busy hours
			w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear', temperature = 15, late_temperature = 15`)
			p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &departs})
			w.ok(err)
			if p.NextAt != nil { // there is no place for it at 7
				departs = *p.NextAt
				p, err = w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &departs})
				w.ok(err)
			}
			if p.Why != nil {
				t.Fatal(*p.Why)
			}
			w.luck = luckIs(true, 0.5)
			_, err = w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{DepartsAt: &departs}, p.Cost, key(902))
			w.ok(err)
			w.waitUntil(departs)
			for w.flight().Emergency == nil {
				w.waitUntil(w.clock.now().Add(2 * time.Second).UnixMilli())
			}

			// It answers in the moment in which one of the others has the slot.
			l, err := w.lineFor("air", "air_1")
			w.ok(err)
			trip, err := openTripOf(ctx, w.db, id)
			w.ok(err)
			choice, slot := "", sim.Slot{}
			for choice == "" && w.clock.now().Before(trip.until.Add(-time.Second)) {
				slots, err := w.slotsOn(ctx, w.db, l, trip.id)
				w.ok(err)
				for _, c := range l.choices(trip) {
					_, has := w.legAfterChoice(l, trip, trip.legs[0], c, w.clock.now().Add(clock.Real(c.Takes)).Truncate(time.Millisecond), slots.who)
					if who := slots.who(has[0]); who != nil && who.IsGoing == wantsGoing {
						choice, slot = c.ID, has[0]
					}
				}
				if choice == "" {
					w.waitUntil(w.clock.now().Add(5 * time.Second).UnixMilli())
				}
			}
			if choice == "" {
				t.Skip("nobody else came at that time")
			}
			see := func(hasSlot bool) map[string]Movement { // as long as it asks, it has none
				v, err := w.Traffic(ctx, w.rival, "air", w.clock.now(), w.clock.now().Add(clock.Real(2*time.Hour)))
				w.ok(err)
				list, cells := map[string]Movement{}, map[string]string{}
				for _, m := range v.Movements {
					list[m.ID] = m
					if at := onRunway(m.Parts); at != 0 {
						airport := strings.TrimPrefix(slot.Place, "runway ")
						if m.IsPlayer {
							if !hasSlot || w.flight().EndsAt != airport {
								continue
							}
						} else if !strings.Contains(m.ID, airport) {
							continue
						}
						cell := fmt.Sprint(clock.Moment(time.UnixMilli(at)).Add(time.Second) / sim.Moment(sim.Runway.Cell))
						if x := cells[cell]; x != "" {
							t.Errorf("%s and %s have the same slot %s", x, m.ID, cell)
						}
						cells[cell] = m.ID
					}
				}
				return list
			}
			before := see(false)
			slots, err := w.slotsOn(ctx, w.db, l, 0)
			w.ok(err)
			other := slots.who(slot)
			i := slices.IndexFunc(w.flight().Emergency.Choices, func(c ChoiceView) bool { return c.ID == choice })
			w.ok(w.ChooseForCarrier(ctx, w.ours, id, choice, w.flight().Emergency.Choices[i].Price, key(903)))
			after, now := see(true), w.clock.now().UnixMilli()
			w.wantSlotsFit()

			// A plane that waits for the one that had the slot now waits for the one with the fire, and its plan stays the same.
			first := StayBy{ID: playerID(trip.id), Kind: "plane", IsPlayer: true, LandsFirst: true}
			planned := &PartStay{Kind: sim.StayQueue, By: stayBy(other)}
			waits := []LinePart{{EndsAt: now + 60_000, Stay: planned}, {EndsAt: now - 1, Stay: planned}}
			w.ok(w.seenNow(ctx, w.db, l, carrierTrip{}, waits))
			if *waits[0].Stay.By != first || *waits[1].Stay.By != *stayBy(other) || *planned.By != *stayBy(other) {
				t.Errorf("it waits for %+v, and before for %+v", *waits[0].Stay.By, *waits[1].Stay.By)
			}
			if p := inPhase(after[other.ID].Parts, sim.StayHolding); !wantsGoing && (p.Stay == nil || p.Stay.By == nil || *p.Stay.By != first) {
				t.Errorf("%s does not fly a circle for it: %+v", other.ID, after[other.ID].Parts)
			}

			moved := 0
			for id, m := range before {
				x := after[id]
				if m.IsPlayer || asJSON(m.Parts) == asJSON(x.Parts) {
					continue
				}
				switch a, b := onRunway(m.Parts), onRunway(x.Parts); {
				case b >= a+clock.Real(sim.Runway.Cell).Milliseconds()-1:
					moved++
				case b != a || m.Parts[0].Phase != phaseTaxiOut: // behind the last one that moves, only the queue is another one
					t.Errorf("%s is on the runway at %d, before at %d", id, b, a)
				}
				way, a1, b1 := whereIs(m.Parts, now)
				too, a2, b2 := whereIs(x.Parts, now)
				if way != too || math.Abs(a1-a2)+math.Abs(b1-b2) > 1e-6 {
					t.Errorf("%s jumps from %s %.6f %.6f to %s %.6f %.6f", id, way, a1, b1, too, a2, b2)
				}
				for i, p := range x.Parts[1:] {
					if p.StartsAt != x.Parts[i].EndsAt {
						t.Errorf("a gap in %+v", x)
					}
				}
			}
			if rows := w.count(`SELECT count(*) FROM line_slot WHERE moved_from IS NOT NULL`); moved == 0 || moved != rows {
				t.Errorf("%d others are later than before, and %d have made room", moved, rows)
			}
			x := w.flight()
			if x.part(phaseLandsFirst).StartsAt == 0 || x.part(phaseLanding).StartsAt == 0 {
				t.Errorf("it does not land first: %+v", x.Parts)
			}
			if p := x.part(sim.StayHolding); p.EndsAt-p.StartsAt > clock.Real(sim.Runway.Cell).Milliseconds() {
				t.Errorf("it waits although it lands first: %+v", p)
			}
			c := w.untilLanding()
			if fire := p.Risks[3]; fire.Kind != "engineFire" || c.Last.At-p.ArrivesAt > fire.LateAtMost {
				t.Errorf("it is %d ms late, and the quote says %+v", c.Last.At-p.ArrivesAt, fire)
			}
			if n := w.count(`SELECT count(*) FROM line_slot WHERE moved_from IS NULL`); n != 0 {
				t.Errorf("it still has %d places", n)
			}
			w.wantSlotsFit()
			t.Logf("%s at %+v: %d others have made room", choice, slot, moved)
		})
	}
}

// Many planes land first in the same two hours. All others stay in their order, each one has one slot, and no player
// loses his.
func TestEverybodyMakesRoomInOrder(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	ctx := t.Context()
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(901))
	w.ok(err)
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	w.ok(err)
	trip, err := w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{DepartsAt: &p.DepartsAt}, p.Cost, key(902))
	w.ok(err)
	l, err := w.line("air")
	w.ok(err)
	rng := rand.New(rand.NewPCG(3, 4))
	for day := range 12 {
		w.exec(`DELETE FROM line_slot`)
		first := int64(w.Game.clock.Day(w.clock.now())+2+day)*24*30 + 6*30 // at 6 o'clock
		const cells, all = 60, 240
		at := func(c int) sim.Slot { return sim.Slot{Place: "runway vienna-airport", Cell: first + int64(c)} }
		others := func() (list []string) {
			x, err := w.slotsOn(ctx, w.db, l, 0)
			w.ok(err)
			for c := range all {
				if who := x.who(at(c)); who != nil && !who.IsPlayer {
					list = append(list, who.ID)
				}
			}
			return list
		}
		order, players := others(), map[int]bool{}
		for range 20 {
			c := rng.IntN(cells)
			if players[c] {
				continue
			}
			w.ok(pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
				x, err := w.slotsOn(ctx, tx, l, 0)
				if err != nil {
					return err
				}
				if err := x.makeRoom(ctx, tx, trip, []sim.Slot{at(c)}); err != nil {
					return err
				}
				return keepSlots(ctx, tx, l, trip, "prague-airport", []sim.Slot{at(c)})
			}))
			players[c] = true
			now := others()
			if !slices.Equal(now[:min(len(now), len(order)-20)], order[:min(len(now), len(order)-20)]) {
				t.Fatalf("day %d: the others are %v, and were %v", day, now, order)
			}
			x, err := w.slotsOn(ctx, w.db, l, 0)
			w.ok(err)
			for c := range players {
				if who := x.who(at(c)); who == nil || !who.IsPlayer {
					t.Fatalf("day %d: a player has lost %+v to %+v", day, at(c), who)
				}
			}
		}
		if n := w.count(`SELECT count(*) FROM (SELECT FROM line_slot WHERE moved_from IS NOT NULL GROUP BY place, moved_from HAVING count(*) > 1) x`); n != 0 {
			t.Errorf("%d others have two slots", n)
		}
	}
}

// A boat that waits for another one when the night comes drops its anchor there, and waits for the rest in the morning.
// So every stop lasts as long as the quote has said, and at night it is always at anchor.
func TestANightInTheMiddleOfAWait(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.real()
	l, err := w.lineFor("river", "river_1")
	w.ok(err)
	rng, split := rand.New(rand.NewPCG(11, 12)), 0
	for range 4000 {
		at := w.clock.now().Add(time.Duration(rng.Int64N(int64(12 * time.Hour)))).Truncate(time.Millisecond)
		x := tripLeg{At: at.UnixMilli(), To: l.way.Meters, Ends: l.stops[1], Stays: []tripStay{}}
		moves, want := (6*time.Hour + time.Duration(rng.Int64N(int64(3*time.Hour)))).Milliseconds(), int64(0)
		for n := range 3 {
			s := tripStay{Kind: sim.StayOncoming, Where: l.kind.Way.Spots[n].Name, Meters: l.kind.Way.Spots[n].Meters, Ms: 60_000 + rng.Int64N(900_000)}
			s.Part = float64(s.Meters) / float64(l.way.Meters)
			x.Stays, want = append(x.Stays, s), want+s.Ms
		}
		x.Ms = moves + want
		parts := w.legParts(l, carrierTrip{from: l.stops[0], to: l.stops[1], atAnchor: true}, x)
		stood, pieces := map[int64]int64{}, map[int64]int{}
		for i, p := range parts {
			if i > 0 && (p.StartsAt != parts[i-1].EndsAt || p.FromMeters != parts[i-1].ToMeters) {
				t.Fatalf("a gap between %+v and %+v", parts[i-1], p)
			}
			middle := w.Game.clock.Game(time.UnixMilli((p.StartsAt + p.EndsAt) / 2))
			if _, isNight := sim.AtAnchor(middle, sim.AnchorFor); isNight != (p.Phase == phaseAnchor) && p.EndsAt-p.StartsAt > 2 {
				t.Fatalf("at %v, it does this: %+v", middle, p)
			}
			if p.Stay != nil {
				stood[p.FromMeters] += p.EndsAt - p.StartsAt
				if pieces[p.FromMeters]++; pieces[p.FromMeters] == 2 {
					split++
				}
			}
		}
		if len(stood) != len(x.Stays) {
			t.Fatalf("it stands at %v, want %+v", stood, x.Stays)
		}
		for _, s := range x.Stays {
			found := false
			for at, lasted := range stood {
				found = found || max(at-s.Meters, s.Meters-at) < 50 && max(lasted-s.Ms, s.Ms-lasted) <= 2
			}
			if !found {
				t.Fatalf("no stop like %+v in %v", s, stood)
			}
		}
	}
	if split == 0 {
		t.Error("no night came in the middle of a wait")
	}
	t.Logf("%d times, the night came in the middle of a wait", split)
}
