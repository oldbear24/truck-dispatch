package game

import (
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// flightTo is a plane in Prague in a world with winds, but without any other planes and without spots on the way.
func flightTo(t *testing.T) (w *world, id int64) {
	t.Helper()
	w = newLinesThatShare(t) // with Brno on the way
	w.calm()
	for i := range w.Game.lines {
		w.Game.lines[i].kind.Way.IsCalm = false
	}
	id, err := w.BuyCarrier(t.Context(), w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(1))
	w.ok(err)
	return w, id
}

// skyOver sets the weather of a region for all days, the real one and the forecasts.
func (w *world) skyOver(region string, kind sim.Sky, degrees int) {
	w.t.Helper()
	w.exec(`UPDATE weather SET kind = $2, late_kind = $2, early_kind = $2, temperature = $3, late_temperature = $3, early_temperature = $3 WHERE region = $1`, region, kind, degrees)
}

// A plan knows the weather of each region on the way: clouds that are cold enough cost money and time at their height,
// and a plane flies round a storm in between. What the plan says is what happens, whatever the weather does then.
func TestWeatherOnTheWayOfAPlane(t *testing.T) {
	w, id := flightTo(t)
	ctx := t.Context()
	quote := func(mode string) CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Mode: mode})
		w.ok(err)
		if p.Why != nil {
			t.Fatalf("no take-off: %s", *p.Why)
		}
		return p
	}
	for _, r := range []string{"bohemia", "moravia", "danube"} {
		w.skyOver(r, sim.Heat, 28)
	}
	warm := quote("")
	if air := warm.Way.Air; len(air) != 3 || air[0].Region != "bohemia" || air[1].Region != "moravia" || air[2].Region != "danube" || air[0].FromMeters != 0 || air[1].FromMeters != air[0].ToMeters || air[2].At <= air[1].At ||
		air[0].Sure != "now" || air[0].FreezesAt != 4308 || air[0].Kind != sim.Heat || warm.Way.Ice != nil || warm.Way.Best == nil {
		t.Fatalf("on a hot day = %s", asJSON(warm.Way))
	}

	// Frost over Moravia, with its low clouds.
	w.skyOver("moravia", sim.Snow, -2)
	iced := false
	for _, mode := range []string{"low", "usual", "high"} {
		p := quote(mode)
		piece := p.Way.Air[1]
		want := 0.0
		for _, l := range piece.Layers {
			if high := *p.Way.option(mode).High; (l.Kind == sim.Stratus || l.Kind == sim.Stratocumulus) && l.Base <= high && high <= l.Top && -2-high*65/10_000 >= -20 {
				want = min(want+l.Cover, 1)
			}
		}
		if (p.Way.Ice != nil) != (want > 0) {
			t.Fatalf("%s: ice on %.2f of Moravia, %s", mode, want, asJSON(p.Way))
		}
		if want == 0 {
			continue
		}
		iced = true
		if meters := want * float64(piece.ToMeters-piece.FromMeters); float64(p.Way.Ice.Meters)-meters > 1 || meters-float64(p.Way.Ice.Meters) > 1 || p.Way.Ice.Price <= 0 || p.Way.Ice.Price > 25*sim.Euro ||
			p.Cost != sim.Plane.PerTrip+p.Energy.Price+p.Way.Ice.Price || p.Way.option(mode).IceMeters != p.Way.Ice.Meters {
			t.Errorf("%s: ice on %.0f m, and the plan says %s for %d", mode, meters, asJSON(p.Way.Ice), p.Cost)
		}
	}
	if !iced {
		t.Error("no height has ice in the snow")
	}

	w.skyOver("moravia", sim.Storm, 20)
	storm := quote("")
	if round := w.Game.clock.Real(6 * time.Minute).Milliseconds(); storm.Way.StormMs != round || !storm.Way.Air[1].Storm || storm.Way.Air[0].Storm {
		t.Errorf("round a storm in %d ms, want %d, %s", storm.Way.StormMs, round, asJSON(storm.Way.Air))
	}

	// What is cheaper, in the list and for each height on its own.
	least := storm.Way.Options[0]
	for _, o := range storm.Way.Options {
		p := quote(o.ID)
		if o.Cost != p.Cost || o.ArrivesAt != p.ArrivesAt || o.More != p.total()-storm.total() || p.Way.option(o.ID).More != 0 || asJSON(p.Way.Best) != asJSON(storm.Way.Best) {
			t.Errorf("%s = %+v, and alone it costs %d and comes at %d", o.ID, o, p.Cost, p.ArrivesAt)
		}
		if o.More < least.More {
			least = o
		}
	}
	if best := storm.Way.Best; best.Why != "same" && best.Mode != least.ID || best.Why == "same" && storm.Way.option(best.Mode).More-least.More > 5*sim.Euro {
		t.Errorf("the best one is %+v of %s", best, asJSON(storm.Way.Options))
	}

	p := w.takesOff(id, CarrierOrder{Mode: "high"}, 2)
	cash := w.cash()
	for _, r := range []string{"bohemia", "moravia", "danube"} {
		w.skyOver(r, sim.Clear, 15)
	}
	if x := w.flight(); x.ArrivesAt != p.ArrivesAt || x.Cost != p.Cost || *x.High != 7_000 || w.cash() != cash {
		t.Errorf("it comes at %d for %d, and the plan said %d for %d", x.ArrivesAt, x.Cost, p.ArrivesAt, p.Cost)
	}
}

// Nobody can learn the real weather of a later day from a plan: it only knows the forecasts that everybody sees.
func TestPlanOfAFlightKeepsTheWeatherSecret(t *testing.T) {
	w, id := flightTo(t)
	for _, r := range []string{"bohemia", "moravia", "danube"} {
		w.skyOver(r, sim.Clouds, 8)
	}
	today := w.Game.clock.Day(w.clock.now())
	quote := func(days int) string {
		t.Helper()
		at := w.Game.clock.DayStart(today + days).Add(w.Game.clock.Real(12 * time.Hour)).UnixMilli()
		p, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{DepartsAt: &at})
		w.ok(err)
		if sure := p.Way.Air[1].Sure; sure != []string{"now", "tomorrow", "later"}[days] {
			t.Errorf("in %d days, it is sure as %q", days, sure)
		}
		return asJSON(p)
	}
	tomorrow, later := quote(1), quote(2)
	w.exec(`UPDATE weather SET kind = 'snow', temperature = -3 WHERE day > $1`, today)
	w.exec(`UPDATE weather SET late_kind = 'snow', late_temperature = -3 WHERE day > $1 + 1`, today)
	w.exec(`UPDATE weather SET early_kind = 'snow', early_temperature = -3 WHERE day = $1 + 1 OR day > $1 + 2`, today)
	if quote(1) != tomorrow || quote(2) != later {
		t.Error("a plan knows more than the forecasts")
	}
	w.exec(`UPDATE weather SET early_kind = 'snow', early_temperature = -3 WHERE day = $1 + 2 AND region = 'moravia'`, today)
	if quote(1) == tomorrow { // the high clouds before the snow
		t.Error("the clouds of a day do not know the forecast of the next one")
	}
	if quote(2) == later {
		t.Error("a plan does not know the forecast")
	}
}
