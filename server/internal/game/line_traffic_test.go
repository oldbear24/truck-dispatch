package game

import (
	"errors"
	"fmt"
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
	if n := w.count(`SELECT count(*) FROM line_slot s JOIN carrier_trip t ON t.id = s.trip_id WHERE t.state NOT IN ('planned', 'underway')`); n != 0 {
		w.t.Errorf("%d places belong to trips that are over", n)
	}
	rows, err := w.db.Query(ctx, `SELECT line, place, cell, trip_id FROM line_slot`)
	must(w.t, err)
	type taken struct {
		Line string
		sim.Slot
		Trip int64
	}
	slots, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (x taken, err error) {
		return x, row.Scan(&x.Line, &x.Place, &x.Cell, &x.Trip)
	})
	must(w.t, err)
	has := map[int64][]sim.Slot{}
	for _, x := range slots {
		l, err := w.line(x.Line)
		must(w.t, err)
		if who := w.otherAt(l, x.Slot); who != nil {
			w.t.Errorf("trip %d has %+v, and that is taken by %+v", x.Trip, x.Slot, *who)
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
	comes := w.timeTable(l, t).arrives.Add(-t.unload).UnixMilli()
	switch {
	case l.kind.Air != nil:
		for _, p := range w.timeTable(l, t).parts {
			if p.Phase == phaseTakeOff {
				needed(sim.Runway, t.from, 1, p.StartsAt, p.StartsAt+1)
			}
		}
		needed(sim.Runway, last.Ends, 1, comes, comes+1)
	case l.kind.Water != nil:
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
