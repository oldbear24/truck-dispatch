package game

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The lines inside Finland open together with it, with their airports, while the server runs.
func TestLinesInsideFinlandOpenWithIt(t *testing.T) {
	w := withCompanies(begin(t, append(slices.Clone(citiesOfFinland), "luebeck", "kiel")))
	w.quiet()
	ctx := t.Context()
	w.exec(`INSERT INTO border (region) VALUES ('finland')`)
	w.exec(`DELETE FROM weather WHERE region IN ('southfinland', 'lakeland', 'ostrobothnia', 'lapland')`)
	w.again(LinesOn)
	w.events()
	ids := func(list []ClosedLine) (ids []string) {
		for _, l := range list {
			if l.OpensWith != "finland" || len(l.Stops) != 2 || l.Stops[0].Name == "" || l.Stops[1].Name == "" || l.Stops[1].At[1] < 60 {
				t.Errorf("closed line %+v", l)
			}
			ids = append(ids, l.ID)
		}
		return ids
	}
	if got := ids(w.ClosedLines()); !slices.Equal(got, []string{"sea-1", "rail-4", "air-4"}) {
		t.Fatalf("closed lines: %v", got)
	}
	open := func() (list []string) {
		lines, err := w.Lines(ctx, w.ours)
		w.ok(err)
		for _, l := range lines {
			list = append(list, l.ID)
		}
		return list
	}
	if got := open(); slices.Contains(got, "rail-4") || slices.Contains(got, "air-4") {
		t.Errorf("open lines: %v", got)
	}
	w.exec(`UPDATE border SET opened_at = $1 WHERE region = 'finland'`, w.clock.now())
	w.ok(w.afterOpening(ctx))
	w.vanRoads()
	w.realRoads()
	w.events()
	if got := open(); len(w.ClosedLines()) != 0 || !slices.Contains(got, "rail-4") || !slices.Contains(got, "air-4") {
		t.Fatalf("open lines: %v, and closed ones: %+v", got, w.ClosedLines())
	}
	for _, id := range []string{"rail-4", "air-4"} {
		if v := w.lineOf(id, w.ours); len(v.Offers) != 2*w.kindOf(id).Orders.Open {
			t.Errorf("%s has %d orders", id, len(v.Offers))
		}
	}
	if v := w.lineOf("rail-4", w.ours); v.GaugeMm == nil || *v.GaugeMm != 1_524 || w.rail(w.ours).GaugeMm != nil {
		t.Errorf("the rails are %v mm wide", v.GaugeMm)
	}
	// The port belongs to a ship and a train, and only the train can have land there.
	if c, err := w.LandCatalogue(ctx, w.ours, "", vuosaari); err != nil || len(c.Sizes) == 0 {
		t.Errorf("land for the train: %+v, %v", c, err)
	}
}

// Rovaniemi and Oulu have only one runway, which is never closed for work. Helsinki has two, and one of them is closed now
// and then.
func TestALonelyRunwayIsNeverClosed(t *testing.T) {
	w := withCompanies(begin(t, citiesOfFinland))
	w.quiet()
	w.ok(w.openLines(t.Context(), LinesOn, "air-4"))
	for range 90 * 2 {
		w.clock.advance(3 * time.Hour) // twelve hours of the game
		w.events()
	}
	if n := w.count(`SELECT count(*) FROM runway_closure WHERE stop <> 'helsinki-airport'`); n != 0 {
		t.Errorf("%d closures are at the other airports", n)
	}
	closed, err := w.readRunways(t.Context(), w.db)
	w.ok(err)
	for _, stop := range []string{"rovaniemi-airport", "oulu-airport"} {
		if r := runwaysAt(stop); len(r) != 1 || closed.at(stop, w.clock.now()) != nil {
			t.Errorf("%s has the runways %+v", stop, r)
		}
	}
	if r := runwaysAt("helsinki-airport"); len(r) != 2 || r[0].ID != "hel-a" {
		t.Errorf("Helsinki has the runways %+v", r)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_runway'`); n == 0 {
		t.Error("no runway was ever closed in Helsinki")
	}
}

// Every model of a plane gets to Rovaniemi and back, also against the strongest wind, with one load at least.
func TestEveryPlaneGetsToRovaniemi(t *testing.T) {
	l := allLines[slices.IndexFunc(allLines, func(l line) bool { return l.id == "air-4" })]
	for _, m := range append(slices.Clone(l.kind.Models), l.kind.Old()) {
		a := *l.kind.With(m.ID).Air
		a.Kmh -= 70 // hardly ever more, on a way from the south to the north
		way, reserve := a.Fuel(float64(l.way.Meters), straight(l.position(l.stops[1]), l.position(l.alternate.ID)), 1.1)
		if room := a.Most(0.6, 0); way+reserve > min(a.TankKg, room) {
			t.Errorf("%s needs %d kg, its tank takes %d, and with a load of 600 kg there is room for %d", m.ID, way+reserve, a.TankKg, room)
		} else {
			t.Logf("%s needs %d kg of %d, and could take %d with a load of 600 kg", m.ID, way+reserve, a.TankKg, room)
		}
	}
}

// The dealer warns about one plane on one line: the usual one on the long way to Rovaniemi, where the fuel takes much of its
// room. If a number of a plane or a line changes, somebody should look at this again.
func TestTheDealerWarnsAboutADearPlane(t *testing.T) {
	warns := map[string]DearView{}
	for _, l := range allLines {
		for id, x := range l.dearOn() {
			warns[l.id+" "+id] = *x
		}
		if l.kind.Air == nil {
			continue
		}
		for _, m := range l.kind.Models {
			loads, each := l.kind.With(m.ID).FullFlight(l.way.Meters, straight(l.position(l.stops[1]), l.position(l.alternate.ID)))
			t.Logf("%s %s: %.2f loads, EUR %.0f for each", l.id, m.ID, loads, float64(each)/float64(sim.Euro))
		}
	}
	if x := warns["air-4 air_1"]; len(warns) != 1 || x.Loads != 5 || x.More < 29 || x.More > 32 {
		t.Errorf("the dealer warns about %+v", warns)
	}
}

// Oulu has only three customers for trucks. They take turns, so that nobody has the same one again and again.
func TestCustomersInOuluTakeTurns(t *testing.T) {
	w := withCompanies(begin(t, citiesOfFinland))
	w.quiet()
	w.ok(w.openLines(t.Context(), LinesOn, "rail-4"))
	w.realRoads()
	w.events()
	seen := map[int64][2]string{}
	var order []int64
	for range 150 {
		for _, o := range w.lineOf("rail-4", w.ours).Offers {
			if _, ok := seen[o.ID]; !ok {
				seen[o.ID] = [2]string{o.From, o.FromPlace}
				order = append(order, o.ID)
			}
		}
		now := map[string]int{}
		for _, o := range w.lineOf("rail-4", w.ours).Offers {
			if o.From == "oulu-oritkari" {
				if now[o.FromPlace]++; now[o.FromPlace] > 3 {
					t.Fatalf("%s has %d of the orders at the same time", o.FromPlace, now[o.FromPlace])
				}
			}
		}
		w.clock.advance(time.Hour)
		w.events()
	}
	slices.Sort(order)
	before, row, longest, n := "", 0, 0, 0
	for _, id := range order {
		if seen[id][0] != "oulu-oritkari" {
			continue
		}
		if n++; seen[id][1] == before {
			row++
		} else {
			before, row = seen[id][1], 1
		}
		longest = max(longest, row)
	}
	t.Logf("%d orders from Oulu, and the same customer came %d times in a row at most", n, longest)
	if n < 60 || longest > 2 {
		t.Error("they do not take turns")
	}
}

// Snow is cleared from the only runway in Rovaniemi, or a broken plane stands on it. The plan says both before, and
// whoever cannot wait so long lands in Oulu.
func TestAWaitOverALonelyRunway(t *testing.T) {
	for _, tc := range []struct {
		name string
		sky  sim.Sky
		kind string
		more int // kg of fuel, more than the least
	}{{"snow, and enough fuel to wait", sim.Snow, sim.SnowClear, 400}, {"snow, and no fuel to wait", sim.Snow, sim.SnowClear, 0}, {"a broken plane", sim.Clear, sim.BrokenPlane, 500}} {
		t.Run(tc.name, func(t *testing.T) {
			w := withCompanies(begin(t, citiesOfFinland))
			w.quiet()
			ctx := t.Context()
			w.ok(w.openLines(ctx, LinesOn, "air-4"))
			w.calm()
			w.gift(w.ours, 1_000_000*sim.Euro)
			w.exec(`UPDATE weather SET kind = $1, early_kind = $1, late_kind = $1`, string(tc.sky))
			w.events()
			id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "air_1", How: "buy", Stop: "helsinki-airport"}, w.offerOf("air_1").Price, key(1))
			w.ok(err)
			w.byHand()
			w.exec(`UPDATE carrier SET care = 'self'`)
			p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
			w.ok(err)
			order := CarrierOrder{FuelKg: new(p.Fuel.LeastKg + tc.more)}
			if p, err = w.QuoteCarrier(ctx, w.ours, id, order); err != nil || p.Why != nil {
				t.Fatal(err, p.Why)
			}
			i := slices.IndexFunc(p.Risks, func(r Risk) bool { return r.Kind == tc.kind })
			if i < 0 || p.Risks[i].Chance < 1 || p.Risks[i].Lands == nil || (*p.Risks[i].Lands == 100) != (tc.more > 0) {
				t.Fatalf("the plan says %+v", p.Risks)
			}
			_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(2))
			w.ok(err)
			w.luck = luckIs(false, 0.5)
			w.waitUntil(p.DepartsAt)
			w.luck = rand.New(always(1)) // whatever can happen happens, but the engine was asked before
			held, last := "", CarrierView{}
			for range 200 {
				if last = w.lineOf("air-4", w.ours).Carriers[0]; last.Trip == nil {
					break
				}
				if h := last.Trip.Hold; h != nil {
					held = h.Kind
				}
				w.waitUntil(w.clock.now().Add(time.Minute).UnixMilli())
			}
			want, holds := "rovaniemi-airport", tc.kind
			if tc.more == 0 { // it cannot wait for a minute, so it turns to Oulu at once
				want, holds = "oulu-airport", ""
			}
			if last.Stop == nil || held != holds {
				t.Fatalf("it was held by %q, want %q: %s", held, holds, asJSON(last))
			}
			if *last.Stop != want {
				t.Errorf("it stands at %s, want %s", *last.Stop, want)
			}
			if why := last.Last.Why; tc.more == 0 && (why == nil || *why != tc.kind) {
				t.Errorf("nobody says why it is in Oulu: %s", asJSON(last.Last))
			}
		})
	}
}
