package game

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// closes closes a runway. People know it from some moment on, and it lasts for some time of the game.
func (w *world) closes(stop, runway, kind string, known, from time.Time, lasts time.Duration) {
	w.t.Helper()
	w.exec(`INSERT INTO runway_closure (stop, runway, kind, known_at, starts_at, ends_at) VALUES ($1, $2, $3, $4, $5, $6)`, stop, runway, kind, known, from, from.Add(w.Game.clock.Real(lasts)))
}

// fairSky lets no weather disturb a test.
func (w *world) fairSky() {
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear', temperature = 15, late_temperature = 15, early_temperature = 15`)
}

// at is the same hour of the day after this one.
func (w *world) tomorrowAt(hour int) time.Time {
	c := w.Game.clock
	return c.DayStart(c.Day(w.clock.now()) + 1).Add(c.Real(time.Duration(hour) * time.Hour))
}

// ourPlane buys a plane and returns the first quote for a flight from some moment on.
func (w *world) ourPlane(stop string, from time.Time) (id int64, p CarrierPlan, order CarrierOrder) {
	w.t.Helper()
	ctx := w.t.Context()
	id, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", stop, sim.Plane.Usual().Price, key(901))
	w.ok(err)
	at := from.UnixMilli()
	for range 3 {
		order = CarrierOrder{DepartsAt: new(at)}
		p, err = w.QuoteCarrier(ctx, w.ours, id, order)
		w.ok(err)
		if p.NextAt == nil {
			break
		}
		at = *p.NextAt
	}
	if p.Why != nil {
		w.t.Fatal(*p.Why)
	}
	return id, p, order
}

// wantGlide checks that somebody never jumps: each part begins where the one before it has ended, on the ground and in the
// air.
func (w *world) wantGlide(who string, parts []LinePart) {
	w.t.Helper()
	for i, p := range parts {
		if i == 0 {
			continue
		}
		b := parts[i-1]
		if p.StartsAt != b.EndsAt || p.FromMeters != b.ToMeters {
			w.t.Errorf("%s: a gap between %+v and %+v", who, b, p)
		}
		if b.Off != nil && p.Off != nil {
			if d := straight(b.Off.To, p.Off.From); d > 5 {
				w.t.Errorf("%s jumps %.0f m between %+v and %+v", who, d, *b.Off, *p.Off)
			}
		}
		if b.Ground != nil && p.Ground != nil && (b.Ground.Way != p.Ground.Way || b.Ground.To != p.Ground.From) {
			w.t.Errorf("%s jumps on the ground from %+v to %+v", who, *b.Ground, *p.Ground)
		}
	}
}

// While its usual runway is closed, a plane uses the other one: on the ground, and until it meets the line. It takes as
// long as always.
func TestAFlightOverTheOtherRunway(t *testing.T) {
	for _, from := range []string{"prague-airport", "vienna-airport"} {
		for _, at := range []string{"prague-airport", "vienna-airport"} {
			t.Run("from "+from+", closed in "+at, func(t *testing.T) {
				w := newAir(t, LinesOn)
				w.real()
				w.fairSky()
				ctx := t.Context()
				w.closes(at, at[:6]+"-a", sim.Maintenance, w.clock.now(), w.tomorrowAt(6), 10*time.Hour)
				id, p, order := w.ourPlane(from, w.tomorrowAt(9))
				if len(p.ClosedRunways) != 1 || p.ClosedRunways[0].Stop != at || !p.ClosedRunways[0].IsUsual || p.ClosedRunways[0].Kind != "maintenance" || p.ClosedRunways[0].Name == "" || *p.Elsewhere != "brno-airport" {
					t.Errorf("the quote knows of %+v, and elsewhere is %v", p.ClosedRunways, *p.Elsewhere)
				}
				if v := w.air().ClosedRunways; len(v) != 1 || v[0].Runway != at[:6]+"-a" {
					t.Errorf("the line says %+v", v)
				}
				w.luck = luckIs(false, 0.5)
				_, err := w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(902))
				w.ok(err)
				w.wantSlotsFit()
				w.waitUntil(p.DepartsAt)
				x := w.flight()
				w.wantParts(x)
				w.wantGlide("our plane", x.Parts)
				second, isStart := at[:6]+"-b", at == from
				var flown, all int64
				for _, y := range x.Parts {
					if y.Ground != nil {
						kind := map[bool]string{true: "-out", false: "-in"}[y.Phase == phaseBoarding || y.Phase == phaseTaxiOut || y.Phase == sim.StayQueue]
						if is := strings.HasPrefix(y.Ground.Way, second); is != (strings.HasSuffix(y.Ground.Way, "-out") == isStart) || !strings.HasSuffix(y.Ground.Way, kind) {
							t.Errorf("%s on %s", y.Phase, y.Ground.Way)
						}
						continue
					}
					if y.FromMeters == y.ToMeters {
						continue
					}
					d := max(y.ToMeters-y.FromMeters, y.FromMeters-y.ToMeters)
					if all += d; y.Off != nil && y.Off.Runway == second {
						flown += d
					} else if y.Off != nil {
						t.Errorf("it is beside the line: %+v", y)
					}
				}
				if want := runwaysAt(at)[1].Joins; flown != want || all < w.air().Meters-4_000 {
					t.Errorf("%d m over the other runway, want %d, and %d m in all", flown, want, all)
				}
				if c := w.untilLanding(); c.Last.At != p.ArrivesAt || *c.Stop == from {
					t.Errorf("after the landing = %+v, want %d", c.Last, p.ArrivesAt)
				}
			})
		}
	}
}

// standAt is the way on which a plane is. At its very beginning, it still stands at its stand, and the ways to both runways
// begin there. So a plane that is being loaded does not move when it gets another way, see places.test.ts.
func standAt(way string, meters float64) string {
	if meters == 0 && strings.HasSuffix(way, "-out") {
		return strings.Replace(way, "-b-", "-", 1)
	}
	return way
}

// A closure becomes known at any moment of a flight. Our plane keeps its slots and its times, nobody on the map jumps,
// no two have the same slot, and before that moment nobody can read anything about it.
func TestAClosureInTheMiddleOfAFlight(t *testing.T) {
	for _, at := range []string{"prague-airport", "vienna-airport"} {
		for _, when := range []float64{-0.55, -0.3, -0.12, -0.03, 0.03, 0.4, 0.75, 0.93, 0.99} { // of the flight. Before 0, it is on the ground.
			t.Run(fmt.Sprintf("%s, %.2f", at, when), func(t *testing.T) {
				w := newAir(t, LinesOn)
				w.real()
				w.fairSky()
				ctx := t.Context()
				id, p, order := w.ourPlane("prague-airport", w.tomorrowAt(7))
				known := time.UnixMilli(p.DepartsAt + int64(when*float64(p.ComesAt-p.DepartsAt)))
				w.closes(at, at[:6]+"-a", sim.BrokenPlane, known, known.Add(w.Game.clock.Real(30*time.Minute)), 3*time.Hour)
				w.luck = luckIs(false, 0.5)
				_, err := w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(902))
				w.ok(err)
				see := func(at time.Time) map[string][]LinePart {
					v, err := w.Traffic(ctx, w.rival, "air", at, at.Add(w.Game.clock.Real(90*time.Minute)))
					w.ok(err)
					list := map[string][]LinePart{}
					for _, m := range v.Movements {
						list[m.ID] = m.Parts
					}
					list["ours"] = w.flight().Parts
					return list
				}
				w.waitUntil(known.UnixMilli() - 1)
				if text := asJSON(w.air()) + asJSON(p); strings.Contains(text, "broken") || strings.Contains(text, "-b-") {
					t.Error("somebody can read the closure before it is known")
				}
				before := see(w.clock.now())
				w.waitUntil(known.UnixMilli())
				after, now := see(w.clock.now()), w.clock.now().UnixMilli()
				if v := w.air().ClosedRunways; len(v) != 1 || v[0].Kind != "broken" {
					t.Errorf("the line says %+v", v)
				}
				onSecond, diverted := 0, 0
				for id, parts := range after {
					w.wantGlide(id, parts)
					if strings.Contains(asJSON(parts), at[:6]+"-b") {
						onSecond++
					}
					if before[id] == nil {
						diverted++
					}
					old, was := before[id]
					if !was {
						if parts[0].StartsAt < now {
							t.Errorf("%s comes out of nowhere: %+v", id, parts[0])
						}
						continue
					}
					way, a1, b1 := whereIs(old, now)
					too, a2, b2 := whereIs(parts, now)
					if standAt(way, a1) != standAt(too, a2) || math.Abs(a1-a2)+math.Abs(b1-b2) > 1e-4 && way != "line" || way == "line" && math.Abs(a1-a2) > 5 {
						t.Errorf("%s jumps from %s %.5f %.5f to %s %.5f %.5f", id, way, a1, b1, too, a2, b2)
					}
				}
				for id := range before {
					if after[id] == nil && onRunway(before[id]) > now {
						t.Errorf("%s has disappeared", id)
					}
				}
				if onSecond < 2 {
					t.Errorf("only %d planes use the other runway", onSecond)
				}
				t.Logf("%d planes use the other runway, %d are new on the map, ours is one of the first: %v", onSecond, diverted, strings.Contains(asJSON(after["ours"]), at[:6]+"-b"))
				w.wantSlotsFit()
				if c := w.untilLanding(); c.Last.At != p.ArrivesAt {
					t.Errorf("it arrives at %d, and was planned for %d", c.Last.At, p.ArrivesAt)
				}
			})
		}
	}
}

// Brno has one runway. If it is closed, a new flight goes back to its start when it cannot land at its goal. The quote
// says that before, with the fuel for it.
func TestBrnoIsClosed(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	w.fairSky()
	ctx := t.Context()
	_, usual, _ := w.ourPlane("prague-airport", w.tomorrowAt(9))
	w.closes("brno-airport", "brno-a", sim.Maintenance, w.clock.now(), w.tomorrowAt(6), 10*time.Hour)
	day := w.Game.clock.Day(w.clock.now()) + 1
	w.exec(`UPDATE weather SET kind = 'fog' WHERE region = $1 AND day = $2`, regionOf("vienna"), day)
	id := w.air().Carriers[0].ID
	order := CarrierOrder{DepartsAt: new(usual.DepartsAt)}
	p, err := w.QuoteCarrier(ctx, w.ours, id, order)
	w.ok(err)
	if p.Why != nil || *usual.Elsewhere != "brno-airport" || *p.Elsewhere != "prague-airport" || p.Fuel.ReserveKg <= usual.Fuel.ReserveKg || p.Fuel.WayKg != usual.Fuel.WayKg || len(p.ClosedRunways) != 1 || p.ClosedRunways[0].Stop != "brno-airport" {
		t.Fatalf("elsewhere %s and then %s, reserve %d and then %d, %+v, %v", *usual.Elsewhere, *p.Elsewhere, usual.Fuel.ReserveKg, p.Fuel.ReserveKg, p.ClosedRunways, p.Why)
	}
	fog := p.Risks[slices.IndexFunc(p.Risks, func(r Risk) bool { return r.Kind == string(sim.Fog) })]
	w.luck = luckIs(false, 0.999) // the fog stays for as long as it can
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(902))
	w.ok(err)
	w.waitUntil(p.DepartsAt)
	if x := w.flight(); *x.Elsewhere != "prague-airport" {
		t.Errorf("under way, it lands elsewhere in %s", *x.Elsewhere)
	}
	cash := w.cash()
	l, err := w.lineFor("air", "air_1")
	w.ok(err)
	trip, err := openTripOf(ctx, w.db, id)
	w.ok(err)
	if list := l.choices(trip); len(list) != 2 || slices.ContainsFunc(list, func(c sim.LineChoice) bool { return c.Ends == sim.AtAlternate }) {
		t.Errorf("in an emergency, it can choose %+v", list)
	}
	c := w.untilLanding()
	if *c.Stop != "prague-airport" || c.Last.EndsAt != "prague-airport" || c.Last.Why == nil || *c.Last.Why != "fog" || cash-w.cash() > fog.CostsAtMost {
		t.Errorf("it is in %s after %+v, and paid %d of at most %d", *c.Stop, c.Last, cash-w.cash(), fog.CostsAtMost)
	}
	w.wantLinesFit(ctx)
}

// Whoever has planned his flight before people knew of it can still land in Brno.
func TestBrnoClosesAfterThePlan(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	w.fairSky()
	ctx := t.Context()
	id, p, order := w.ourPlane("prague-airport", w.tomorrowAt(9))
	known := w.tomorrowAt(0)
	w.closes("brno-airport", "brno-a", sim.Maintenance, known, w.tomorrowAt(6), 10*time.Hour)
	w.exec(`UPDATE weather SET kind = 'fog' WHERE region = $1 AND day = $2`, regionOf("vienna"), w.Game.clock.Day(w.clock.now())+1)
	w.luck = luckIs(false, 0.999)
	_, err := w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(902))
	w.ok(err)
	w.waitUntil(p.DepartsAt)
	if c := w.untilLanding(); *c.Stop != "brno-airport" {
		t.Errorf("it is in %s", *c.Stop)
	}
	// From there, nobody takes off as long as it is closed, and the quote says when the next one can. It may roll to the
	// runway a bit before, at most 20 minutes of the game.
	opens := w.tomorrowAt(0).Add(-w.Game.clock.Real(8 * time.Hour)).UnixMilli()
	if now := w.clock.now().UnixMilli(); now >= opens {
		t.Fatalf("it is %d, and Brno has opened at %d", now, opens)
	}
	p, err = w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{To: "vienna-airport", DepartsAt: new(w.clock.now().Add(15 * time.Minute).UnixMilli())})
	w.ok(err)
	if p.Why == nil || !strings.Contains(*p.Why, "runway") || p.NextAt == nil || *p.NextAt < opens-300_000 || *p.Elsewhere != "prague-airport" {
		t.Errorf("out of the closed Brno: %s, the next one at %s and not before %d, elsewhere %s", asJSON(p.Why), asJSON(p.NextAt), opens, *p.Elsewhere)
	}
}

// Every day, the server looks for what is closed tomorrow and today. Never both runways of an airport at once, and two
// servers find the same.
func TestPlanRunways(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	today := w.Game.clock.Day(w.clock.now()) + 1
	plan := func() {
		for day := today; day < today+200; day++ {
			w.ok(pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { return w.planRunways(ctx, tx, day) }))
		}
	}
	w.exec(`INSERT INTO weather (region, day, kind, temperature, snow, snowfall, rain, fog, early_kind, early_temperature, late_kind, late_temperature)
		SELECT r, d, CASE WHEN d % 5 = 0 THEN 'snow' ELSE 'clear' END, 0, 0, 0, 0, 0, 'clear', 0, 'clear', 0 FROM unnest($1::text[]) r, generate_series($2::int, $3::int) d ON CONFLICT (region, day) DO UPDATE SET kind = excluded.kind`, []string{regionOf("prague"), regionOf("vienna")}, today, today+200)
	plan()
	n := w.count(`SELECT count(*) FROM runway_closure`)
	plan()
	if again := w.count(`SELECT count(*) FROM runway_closure`); again != n || n < 60 || n > 200 {
		t.Errorf("%d closures in 200 days, and %d after the second server", n, again)
	}
	if n := w.count(`SELECT count(*) FROM runway_closure a JOIN runway_closure b ON a.stop = b.stop AND a.starts_at < b.starts_at AND a.ends_at > b.starts_at`); n != 0 {
		t.Errorf("%d times, two closures at an airport are at the same time", n)
	}
	for _, kind := range []string{"maintenance", "broken", "snow"} {
		if n := w.count(`SELECT count(*) FROM runway_closure WHERE kind = '` + kind + `' AND stop <> 'brno-airport'`); n < 5 {
			t.Errorf("only %d because of %s", n, kind)
		}
	}
	if n := w.count(`SELECT count(*) FROM runway_closure WHERE stop = 'brno-airport' AND kind <> 'maintenance'`); n != 0 {
		t.Errorf("%d sudden ones in Brno", n)
	}
	if n, events := w.count(`SELECT count(*) FROM runway_closure`), w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_runway'`); events != 3*n {
		t.Errorf("%d events for %d closures", events, n)
	}
}

// A plane that only comes because a runway is closed makes room for one that lands first. Another server, which has not
// read of the closure yet, learns of it with its next answer, and then both see the same planes in the same slots.
func TestTwoServersAndAClosedRunway(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	w.fairSky()
	ctx := t.Context()
	const vienna = "vienna-airport"
	id, p, order := w.ourPlane("prague-airport", w.tomorrowAt(6))
	trip, err := w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(950))
	w.ok(err)
	other, err := New(ctx, w.db, w.router, Config{Now: w.clock.now, Cities: w.cities, Lines: LinesOn})
	w.ok(err)
	l, err := w.line("air")
	w.ok(err)
	w.exec(`DELETE FROM runway_closure`)
	_, err = w.readRunways(ctx, w.db) // and then somebody closes one
	w.ok(err)
	from := w.tomorrowAt(36)
	w.closes(vienna, runwaysAt(vienna)[0].ID, "maintenance", w.clock.now(), from, 6*time.Hour)

	n := 0
	w.ok(pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
		first := int64(w.Game.clock.Moment(from) / sim.Moment(time.Hour))
		for hour := first; hour < first+6; hour++ {
			for _, o := range other.planesIn(l, vienna, hour) {
				x, err := other.slotsOn(ctx, tx, l, 0)
				if err != nil {
					return err
				}
				s := o.Slots[0]
				if who := x.who(s); !o.IsDiverted || who == nil || who.ID != o.ID {
					continue
				}
				if err := x.makeRoom(ctx, tx, trip, []sim.Slot{s}); err != nil {
					return err
				}
				if err := keepSlots(ctx, tx, l, trip, "prague-airport", []sim.Slot{s}); err != nil {
					return err
				}
				n++
			}
		}
		return nil
	}))
	if n == 0 {
		t.Fatal("nobody comes because of the closed runway")
	}
	w.wantSlotsFit()
	sees := func(g *Game) []Movement {
		t.Helper()
		v, err := g.Traffic(ctx, w.rival, "air", from, from.Add(w.Game.clock.Real(2*time.Hour)))
		w.ok(err)
		return v.Movements
	}
	w.Game.runways.Store(nil) // as after a restart
	if a, b := asText(t, sees(w.Game)), asText(t, sees(other)); a != b {
		t.Errorf("one server shows %s, and the other %s", a, b)
	}
}

// A server that starts again in the middle of a flight, and that nobody asks for anything, still notes the kilometres
// of the runway on which the plane has landed, in the diary and on its machine.
func TestKilometresOverTheOtherRunway(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	w.fairSky()
	w.luck = luckIs(false, 0.5)
	ctx := t.Context()
	w.closes("vienna-airport", "vienna-a", sim.Maintenance, w.clock.now(), w.tomorrowAt(6), 10*time.Hour)
	id, p, order := w.ourPlane("prague-airport", w.tomorrowAt(9))
	_, err := w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(902))
	w.ok(err)
	w.waitUntil(p.DepartsAt)
	trip, err := openTripOf(ctx, w.db, id)
	w.ok(err)
	l, err := w.lineOn(trip)
	w.ok(err)
	w.runways.Store(nil)
	usual, _ := w.timeTable(l, trip).moved()
	_, err = w.readRunways(ctx, w.db)
	w.ok(err)
	want, _ := w.timeTable(l, trip).moved()
	if want == usual {
		t.Fatalf("both ways have %d m, so this test sees nothing", want)
	}
	before := w.count(`SELECT meters FROM carrier`)
	w.runways.Store(nil)
	w.waitUntil(p.ArrivesAt)
	noted, flown := w.count(`SELECT meters FROM carrier_trip WHERE state = 'done'`), w.count(`SELECT meters FROM carrier`)-before
	if int64(noted) != want || int64(flown) != want {
		t.Errorf("the trip has %d m and the plane %d, want %d. Over the usual runway, it would be %d", noted, flown, want, usual)
	}
}
