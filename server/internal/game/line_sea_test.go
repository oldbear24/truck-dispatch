package game

import (
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const (
	skandinavienkai = "luebeck-skandinavienkai"
	vuosaari        = "helsinki-vuosaari"
)

var citiesAtSea = []string{"prague", "hamburg", "luebeck", "kiel", "rostock", "helsinki", "lahti"}

// newSea is a small world with both ends of the line over the sea. Every day has clouds, and everybody knows it.
func newSea(t *testing.T, mode LinesMode) *world {
	t.Helper()
	w := withCompanies(begin(t, citiesAtSea))
	w.quiet()
	w.ok(w.openLines(t.Context(), mode, "sea-1"))
	w.realRoads()
	w.gift(w.ours, 2_000_000*sim.Euro)
	w.seaSky("", 0, sim.Clouds)
	w.strongWinds()
	w.events()
	w.luck = luckIs(false, 0.5)
	return w
}

// strongWinds looks for a world in which each storm of the next days is one for a ship.
func (w *world) strongWinds() {
	w.t.Helper()
	today := w.Game.clock.Day(w.clock.now())
	for n := range 100_000 {
		w.fuelSecret = []byte(strconv.Itoa(n))
		isStrong := true
		for day := today; day < today+6; day++ {
			isStrong = isStrong && w.airLuck(day)[1] > 0.6
		}
		if isStrong {
			return
		}
	}
	w.t.Fatal("no such world")
}

// seaSky sets the real weather of a region on a day and its forecasts, counted from today. Without a region, that is for
// all of them and for all days that there are.
func (w *world) seaSky(region string, ahead int, real sim.Sky, forecast ...sim.Sky) {
	w.t.Helper()
	told := real
	if len(forecast) > 0 {
		told = forecast[0]
	}
	w.exec(`UPDATE weather SET kind = $3, early_kind = $4, late_kind = $4 WHERE $1 = '' OR region = $1 AND day = $2`, region, w.Game.clock.Day(w.clock.now())+ahead, string(real), string(told))
}

func (w *world) ship() LineView { w.t.Helper(); return w.lineOf("sea-1", w.ours) }

func (w *world) buysShip(stop string, k int) int64 {
	w.t.Helper()
	id, err := w.AcquireCarrier(w.t.Context(), w.ours, CarrierPurchase{Model: "sea_1", How: "buy", Stop: stop}, sim.Ship.Usual().Price, key(k))
	w.ok(err)
	w.byHand()
	return id
}

// shipLoads takes an easy order from a stop and lets its loads come there.
func (w *world) shipLoads(from string, k int) LineOrderView {
	w.t.Helper()
	ctx, v := w.t.Context(), w.ship()
	o := v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == from && o.Loads == sim.Ship.Orders.EasyLoads })]
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(k)))
	mine := func() LineOrderView {
		list := w.ship().Orders
		return list[slices.IndexFunc(list, func(x LineOrderView) bool { return x.ID == o.ID })]
	}
	w.ok(w.HireTrucks(ctx, w.ours, ids(mine(), "atCustomer"), sim.Money(o.Loads)*o.Hire.First.Price, key(k+1)))
	last := int64(0)
	for _, l := range mine().Items {
		last = max(last, *l.ArrivesAt)
	}
	w.waitUntil(last)
	return mine()
}

// crosses lets everything happen until the ship is at the other stop, and keeps its weather as it is set.
func (w *world) crosses(each func(x *CarrierTripView)) (last CarrierTripView) {
	w.t.Helper()
	for i := 0; ; i++ {
		x := w.ship().Carriers[0].Trip
		if x == nil {
			return last
		}
		if i > 2000 {
			w.t.Fatalf("it never arrives: %+v", x)
		}
		w.wantParts(x)
		if each != nil {
			each(x)
		}
		last = *x
		w.waitUntil(min(w.clock.now().Add(15*time.Minute).UnixMilli(), max(x.ArrivesAt, w.clock.now().UnixMilli()+1)))
	}
}

func TestTheWholeLoopOfAShip(t *testing.T) {
	w := newSea(t, LinesOn)
	v := w.ship()
	if v.Kind != "ship" || v.Water != nil || v.Sea == nil || len(v.Models) != 3 || v.Models[1].Sea == nil || v.Models[1].Sea.MostWaves != 2.8 || v.Models[1].Sea.IceCm != 20 || len(v.Offers) != 2*sim.Ship.Orders.Open || len(v.Sea.Next) != 2 || len(v.Sea.Today.Waters) != 3 || v.Lands != nil || v.Sea.Sheltered.Waters[2].To != v.Sea.Sheltered.Meters || v.Sea.Waters[2].To != v.Meters || v.Sea.Sheltered.Meters <= v.Meters {
		t.Fatalf("line = %+v, sea %+v", v, v.Sea)
	}
	id := w.buysShip(skandinavienkai, 1)
	o := w.shipLoads(skandinavienkai, 2)
	p := w.takesOff(id, CarrierOrder{Loads: ids(o, "inStore")}, 10)
	hours := time.Duration(p.ComesAt-p.DepartsAt) * time.Millisecond * 4 / time.Hour
	if p.Sea == nil || p.Sea.IsStorm || p.Sea.Storm != "behind" || p.Sea.Way != "usual" || len(p.Sea.Options) != 0 || len(p.Sea.Days) != 3 || hours < 47 || hours > 62 || p.Water != nil || len(p.Risks) != 4 || p.Risks[2].Kind != "looseLoad" || p.Risks[3].Kind != "illPerson" || p.Sea.Ice != nil || p.Risks[0].Kind != "unexpectedStorm" || p.Risks[1].Kind != "shipEngine" || p.Risks[0].LateAtMost == 0 {
		t.Errorf("%d hours, plan %+v, sea %+v", hours, p, p.Sea)
	}
	phases := map[string]bool{}
	x := w.crosses(func(x *CarrierTripView) {
		for _, p := range x.Parts {
			phases[p.Phase] = true
		}
		if *x.Way != "usual" || *x.Storm != "behind" {
			t.Fatalf("trip %+v", x)
		}
	})
	if x.ArrivesAt != p.ArrivesAt || !phases["pilot"] || !phases["drive"] || !phases["loading"] || !phases["unloading"] || phases["seaStorm"] {
		t.Errorf("it arrived at %d, want %d, phases %v", x.ArrivesAt, p.ArrivesAt, phases)
	}
	c := w.ship().Carriers[0]
	if *c.Stop != vuosaari || len(ids(w.ship().Orders[0], "inFarStore")) != 12 || c.Tank.Amount != p.Energy.Left {
		t.Errorf("carrier %+v, tank %+v, want %d", c, c.Tank, p.Energy.Left)
	}
}

// A storm that everybody knows of, and the three answers to it.
func TestAStormThatIsForetold(t *testing.T) {
	w := newSea(t, LinesOn)
	id := w.buysShip(skandinavienkai, 1)
	ctx := t.Context()
	w.seaSky("coast", 0, sim.Storm)
	got := map[string]CarrierPlan{}
	for _, s := range append(slices.Clone(sim.Storms), "") {
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Storm: s})
		w.ok(err)
		if got[s] = p; p.Why != nil || !p.Sea.IsStorm || len(p.Sea.Options) != 3 {
			t.Fatalf("%q: %v, sea %+v", s, p.Why, p.Sea)
		}
		for _, o := range p.Sea.Options {
			if x, ok := got[o.ID]; ok && (o.ArrivesAt != x.ArrivesAt || o.Cost != x.Cost || o.DepartsAt != x.DepartsAt || o.Chance != x.Risks[0].Chance || o.LateAtMost != x.Risks[0].LateAtMost) {
				t.Errorf("%q says %+v, and alone it is %d for %d", s, o, x.ArrivesAt, x.Cost)
			}
		}
	}
	wait, behind, slow := got["wait"], got["behind"], got["slow"]
	if got[""].ArrivesAt != behind.ArrivesAt || behind.Sea.Way != "sheltered" || behind.Sea.Pilot != 600*sim.Euro || slow.Sea.Way != "usual" || wait.Sea.Way != "usual" {
		t.Errorf("behind %+v, slow %+v, wait %+v", behind.Sea, slow.Sea, wait.Sea)
	}
	if midnight := w.Game.clock.DayStart(w.Game.clock.Day(w.clock.now()) + 1).UnixMilli(); wait.DepartsAt != midnight || behind.DepartsAt >= midnight || behind.DepartsAt != slow.DepartsAt {
		t.Errorf("they leave at %d, %d and %d, midnight is %d", wait.DepartsAt, behind.DepartsAt, slow.DepartsAt, midnight)
	}
	if wait.Energy.Needs >= slow.Energy.Needs || wait.Cost != slow.Cost || behind.Cost != wait.Cost+600*sim.Euro { // the fuel is in the tank already
		t.Errorf("waiting costs %d and %d litres, going slowly %d and %d, behind the islands %d", wait.Cost, wait.Energy.Needs, slow.Cost, slow.Energy.Needs, behind.Cost)
	}
	p := w.takesOff(id, CarrierOrder{Storm: "behind"}, 10)
	x := w.crosses(func(x *CarrierTripView) {
		if *x.Way != "sheltered" || x.Parts[len(x.Parts)-1].ToMeters != w.ship().Sea.Sheltered.Meters {
			t.Fatalf("it is on %s and ends at %+v", *x.Way, x.Parts[len(x.Parts)-1])
		}
	})
	if x.ArrivesAt != p.ArrivesAt {
		t.Errorf("it arrives at %d, want %d", x.ArrivesAt, p.ArrivesAt)
	}
}

// A storm that nobody has foretold. The ship stands once with its bow into the wind, it costs nothing more, and it is
// never later than the plan has said.
func TestAStormThatNobodyHasForetold(t *testing.T) {
	for _, rule := range []string{"behind", "slow"} {
		t.Run(rule, func(t *testing.T) {
			w := newSea(t, LinesOn)
			id := w.buysShip(vuosaari, 1)
			for day := 1; day <= 3; day++ {
				w.seaSky("southfinland", day, sim.Storm, sim.Clouds)
				w.seaSky("coast", day, sim.Storm, sim.Clouds)
			}
			plan := w.takesOff(id, CarrierOrder{Storm: rule}, 10)
			if plan.Sea.IsStorm {
				t.Fatalf("somebody knows it: %+v", plan.Sea)
			}
			cash, stood, slowly := w.cash(), false, false
			x := w.crosses(func(x *CarrierTripView) {
				for _, p := range x.Parts {
					if p.Phase == "seaStorm" {
						stood = true
						if p.Stay == nil || (p.Stay.Where != "Hiiumaa" && p.Stay.Where != "Hanko" && p.Stay.Where != "Gotland") || p.FromMeters != p.ToMeters {
							t.Fatalf("it stands %+v", p)
						}
					}
					slowly = slowly || p.Phase == "slowInStorm"
				}
			})
			if stood != (rule != "slow") || !slowly {
				t.Errorf("it stood: %t, went slowly: %t", stood, slowly)
			}
			if late := x.ArrivesAt - plan.ArrivesAt; late <= 0 || late > plan.Risks[0].LateAtMost {
				t.Errorf("it is %d ms late, and the plan says %d at most", late, plan.Risks[0].LateAtMost)
			}
			if w.cash() != cash {
				t.Errorf("the weather costs %d", cash-w.cash())
			}
			if got := w.ship().Carriers[0].Tank.Amount; got != plan.Energy.Left {
				t.Errorf("%d litres are left, want %d", got, plan.Energy.Left)
			}
		})
	}
}

// What the weather of the next days really is never shows before.
func TestTheSeaKeepsTheSecretOfTheWeather(t *testing.T) {
	w := newSea(t, LinesOn)
	id := w.buysShip(skandinavienkai, 1)
	before, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{})
	w.ok(err)
	sea := *w.ship().Sea
	for day := 1; day <= 3; day++ {
		w.seaSky("southfinland", day, sim.Storm, sim.Clouds)
		w.seaSky("coast", day, sim.Fog, sim.Clouds)
	}
	after, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{})
	w.ok(err)
	if asJSON(before) != asJSON(after) || asJSON(sea) != asJSON(*w.ship().Sea) {
		t.Errorf("before %s\nafter %s", asJSON(before), asJSON(after))
	}
}

// An engine fails on the sea, and nobody answers.
func TestAShipWithoutAnEngine(t *testing.T) {
	w := newSea(t, LinesTest)
	id := w.buysShip(skandinavienkai, 1)
	plan := w.takesOff(id, CarrierOrder{}, 10)
	cash := w.cash()
	var seen *EmergencyView
	x := w.crosses(func(x *CarrierTripView) {
		if x.Emergency != nil {
			seen = x.Emergency
		}
	})
	if seen == nil || seen.Kind != "shipEngine" || seen.Safe != "repair" || len(seen.Choices) != 2 || w.cash() != cash-900*sim.Euro {
		t.Fatalf("emergency %+v, it cost %d", seen, cash-w.cash())
	}
	if late := x.ArrivesAt - plan.ArrivesAt; late <= 0 || late > plan.Risks[1].LateAtMost {
		t.Errorf("it is %d ms late, want at most %d", late, plan.Risks[1].LateAtMost)
	}
}

// As long as Finland is closed, everybody sees that the line will come, and nothing else. It opens together with Finland,
// while the server runs.
func TestTheLineOverTheSeaOpensWithFinland(t *testing.T) {
	w := withCompanies(begin(t, citiesAtSea))
	w.quiet()
	ctx := t.Context()
	w.exec(`INSERT INTO border (region) VALUES ('finland')`)
	w.exec(`DELETE FROM weather WHERE region = 'southfinland'`)
	w.again(LinesOn)
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.events()
	server := func() *Game {
		g, err := New(ctx, w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities, Lines: LinesOn})
		w.ok(err)
		return g
	}
	other, late := server(), server() // two more on the same world
	isThere := func(g *Game) bool {
		list, err := g.Lines(ctx, w.ours)
		w.ok(err)
		return slices.ContainsFunc(list, func(v LineView) bool { return v.ID == "sea-1" })
	}
	closed := w.ClosedLines()
	if isThere(w.Game) || isThere(other) || len(closed) != 1 || closed[0].ID != "sea-1" || closed[0].Kind != "ship" || closed[0].OpensWith != "finland" || closed[0].Stops[1].City != "helsinki" {
		t.Fatalf("closed lines: %+v, it is there: %t and %t, behind %v, open since %d", closed, isThere(w.Game), isThere(other), w.ClosedParts(), w.count(`SELECT count(*) FROM border WHERE opened_at IS NOT NULL`))
	}
	d, err := w.CarrierDealer()
	w.ok(err)
	if slices.ContainsFunc(d.Models, func(o CarrierOffer) bool { return o.Type == "ship" }) || w.count(`SELECT count(*) FROM line_order WHERE line = 'sea-1'`) != 0 {
		t.Error("somebody sells ships or has orders for them")
	}
	buy := CarrierPurchase{Model: "sea_1", How: "buy", Stop: skandinavienkai}
	if _, err := w.AcquireCarrier(ctx, w.ours, buy, sim.Ship.Usual().Price, key(1)); err == nil {
		t.Error("one can buy a ship")
	}
	crew, err := w.Crew(ctx, w.ours)
	w.ok(err)
	if slices.ContainsFunc(crew.Adverts, func(a CrewAdvertView) bool { return a.Role == "sailor" }) {
		t.Error("one can look for sailors")
	}
	w.exec(`UPDATE border SET opened_at = $1 WHERE region = 'finland'`, w.clock.now())
	w.ok(w.afterOpening(ctx))
	w.realRoads()
	// The other server gets the first orders to do, and nobody has told it that Finland is open.
	if isThere(other) {
		t.Error("the other server knows it already")
	}
	_, err = other.ProcessDue(ctx)
	w.ok(err)
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'line_offers' AND payload->>'line' = 'sea-1' AND done_at IS NULL`); n != 2 {
		t.Errorf("new orders come to %d ports later, want 2", n)
	}
	w.events()
	if !isThere(w.Game) || !isThere(other) || len(w.ClosedLines()) != 0 || len(w.ship().Offers) == 0 {
		t.Fatalf("the line is there: %t and %t, closed %+v, with %d orders", isThere(w.Game), isThere(other), w.ClosedLines(), len(w.ship().Offers))
	}
	id, err := w.AcquireCarrier(ctx, w.ours, buy, sim.Ship.Usual().Price, key(1))
	w.ok(err)
	// The same for a ship that leaves while only the third server is there.
	w.byHand()
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	if err != nil || p.Why != nil {
		t.Fatal(err, p.Why)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{}, p.Cost, key(10))
	w.ok(err)
	w.clock.advance(time.UnixMilli(p.DepartsAt).Sub(w.clock.now()))
	if isThere(late) {
		t.Error("the third server knows it already")
	}
	_, err = late.ProcessDue(ctx)
	w.ok(err)
	if trip := w.ship().Carriers[0].Trip; trip == nil || trip.State != "underway" {
		t.Errorf("the ship has not left: %+v", trip)
	}
	if _, err := w.LandCatalogue(ctx, w.ours, "sea-1", vuosaari); err == nil {
		t.Error("somebody sells land there")
	}
	if _, err := w.BuyLand(ctx, w.ours, "sea-1", vuosaari, sim.LandPrice, key(2)); err == nil {
		t.Error("one can buy land there")
	}
}

// Whatever the weather does on the way: no ship comes later than its plan has said, nobody pays more, and it never jumps
// back. Nobody answers, and nothing breaks.
func TestNoShipIsLaterThanItsPlanSays(t *testing.T) {
	t.Run("in spring", func(t *testing.T) { noShipIsLater(t, 0) })
	t.Run("in winter", func(t *testing.T) { noShipIsLater(t, 92) })
}

func noShipIsLater(t *testing.T, day int) {
	w := newSea(t, LinesOn)
	w.toDay(day)
	id := w.buysShip(skandinavienkai, 1)
	w.gift(w.ours, 2_000_000*sim.Euro)
	w.exec(`UPDATE carrier SET care = 'self'`) // parts and checks have nothing to do with the weather
	rng := rand.New(rand.NewPCG(7, 8))
	skies, degrees := []sim.Sky{sim.Clear, sim.Clouds, sim.Rain, sim.Storm, sim.Storm, sim.Fog, sim.Heat}, [2]int{5, 20}
	if day > 0 {
		skies, degrees = []sim.Sky{sim.Clear, sim.Clouds, sim.Frost, sim.Storm, sim.Storm, sim.Fog, sim.Snow}, [2]int{-16, 5}
	}
	temperature := func() int { return degrees[0] + rng.IntN(degrees[1]-degrees[0]) }
	n, changed, stormy, icy, phases := 14, 0, 0, 0, map[string]bool{}
	if x, err := strconv.Atoi(os.Getenv("SHIPS")); err == nil {
		n = x
	}
	for trip := range n {
		w.clock.advance(time.Duration(rng.IntN(6*60)) * time.Minute)
		w.events()
		deal := func() { // new weather for all days to come, as wrong as it can be
			for day := 0; day <= 4; day++ {
				for _, region := range []string{"coast", "southfinland"} {
					if day > 0 {
						w.exec(`UPDATE weather SET kind = $3, late_kind = $4, early_kind = $5, temperature = $6, late_temperature = $7, early_temperature = $8 WHERE region = $1 AND day = $2`, region, w.Game.clock.Day(w.clock.now())+day, string(skies[rng.IntN(len(skies))]), string(skies[rng.IntN(len(skies))]), string(skies[rng.IntN(len(skies))]), temperature(), temperature(), temperature())
					}
				}
			}
		}
		deal()
		order := CarrierOrder{Storm: sim.Storms[rng.IntN(3)], Mode: []string{"slow", "usual", "fast"}[rng.IntN(3)]}
		if rng.IntN(2) == 0 {
			order.DepartsAt = new(w.clock.now().Add(time.Duration(100+rng.IntN(600)) * time.Minute).UnixMilli())
		}
		p, err := w.QuoteCarrier(t.Context(), w.ours, id, order)
		w.ok(err)
		if p.Why != nil {
			t.Fatalf("trip %d: %s", trip, *p.Why)
		}
		_, err = w.PlanCarrierTrip(t.Context(), w.ours, id, order, p.Cost, key(100+trip))
		w.ok(err)
		cash := w.cash()
		if p.Sea.IsStorm {
			stormy++
		}
		if p.Sea.Ice != nil {
			icy++
		}
		gone, last := -1.0, int64(0)
		for {
			x := w.ship().Carriers[0].Trip
			if x == nil {
				break
			}
			w.wantParts(x)
			for _, part := range x.Parts {
				phases[part.Phase] = true
				if now := w.clock.now().UnixMilli(); part.StartsAt <= now && now < part.EndsAt {
					at := float64(part.FromMeters) + float64(part.ToMeters-part.FromMeters)*float64(now-part.StartsAt)/float64(part.EndsAt-part.StartsAt)
					if x.From == vuosaari {
						at = 2_000_000 - at
					}
					if at < gone-5 {
						t.Fatalf("trip %d jumps back from %.0f to %.0f", trip, gone, at)
					}
					gone = at
				}
			}
			last = x.ArrivesAt
			w.waitUntil(min(w.clock.now().Add(17*time.Minute).UnixMilli(), max(x.ArrivesAt, w.clock.now().UnixMilli()+1)))
		}
		if late := last - p.ArrivesAt; late > p.Risks[0].LateAtMost {
			t.Errorf("trip %d (%s, %s) is %d minutes late, and its plan says %d at most", trip, order.Storm, p.Sea.Way, late/60_000, p.Risks[0].LateAtMost/60_000)
		} else if late != 0 {
			changed++
		}
		if c := w.ship().Carriers[0]; w.cash() < cash || c.Tank.Amount < p.Energy.Left {
			t.Errorf("trip %d has cost %d more, and %d litres are left instead of %d", trip, cash-w.cash(), c.Tank.Amount, p.Energy.Left)
		}
		w.wantSlotsFit()
	}
	t.Logf("%d trips, %d of them with a storm that everybody knew of, %d through ice, and %d had other weather than in the plan", n, stormy, icy, changed)
	if (day > 0) != phases[sim.PhaseInConvoy] || phases[sim.StayIcebreaker] && !phases[sim.PhaseInConvoy] {
		t.Errorf("phases %v", phases)
	}
	if (day > 0) != (icy > n/3) {
		t.Errorf("%d of %d trips went through ice", icy, n)
	}
	if changed < n/3 {
		t.Error("the weather changes nothing")
	}
}

// toDay lets the days go by until one of the game year.
func (w *world) toDay(day int) {
	w.t.Helper()
	for w.Game.clock.Day(w.clock.now()) < day {
		w.clock.advance(3 * time.Hour)
		w.events()
	}
}

// A container comes loose in a storm, or somebody falls ill. Whoever does not answer pays the safe choice, and whoever
// goes on slowly pays nothing and comes later.
func TestOtherTroubleAtSea(t *testing.T) {
	for _, tc := range []struct {
		name, kind, choice string
		costs              sim.Money
	}{{"a loose container, and nobody answers", sim.LooseLoad, "", 300 * sim.Euro}, {"a loose container, and slowly on", sim.LooseLoad, "slowly", 0}, {"somebody is ill", sim.IllPerson, "", 900 * sim.Euro}, {"somebody is ill, and goes to a port", sim.IllPerson, "port", 300 * sim.Euro}} {
		t.Run(tc.name, func(t *testing.T) {
			w := newSea(t, LinesOn)
			id := w.buysShip(skandinavienkai, 1)
			w.exec(`UPDATE carrier SET care = 'self'`)
			o := w.shipLoads(skandinavienkai, 2)
			for day := 0; day <= 3 && tc.kind == sim.LooseLoad; day++ {
				w.seaSky("coast", day, sim.Storm)
			}
			plan, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{Loads: ids(o, "inStore"), Storm: "slow"})
			w.ok(err)
			risk := plan.Risks[slices.IndexFunc(plan.Risks, func(r Risk) bool { return r.Kind == tc.kind })]
			if want := map[string]int{sim.LooseLoad: 25, sim.IllPerson: 1}[tc.kind]; risk.Chance != want || risk.CostsAtMost != map[string]sim.Money{sim.LooseLoad: 300 * sim.Euro, sim.IllPerson: 900 * sim.Euro}[tc.kind] {
				t.Errorf("the plan says %+v", risk)
			}
			_, err = w.PlanCarrierTrip(t.Context(), w.ours, id, CarrierOrder{Loads: ids(o, "inStore"), Storm: "slow"}, plan.Cost, key(10))
			w.ok(err)
			w.luck = rand.New(always(1)) // everything that has a chance happens
			w.exec(`UPDATE carrier SET checked_meters = meters`)
			was := w.Game.lines[0].kind.Machine.Chance
			w.Game.lines[0].kind.Machine.Chance = 0 // but not the engine
			defer func() { w.Game.lines[0].kind.Machine.Chance = was }()
			w.waitUntil(plan.DepartsAt)
			cash, seen := w.cash(), false
			x := w.crosses(func(x *CarrierTripView) {
				if e := x.Emergency; e != nil && !seen {
					seen = true
					if e.Kind != tc.kind || e.Part != "" || len(e.Choices) != 2 {
						t.Fatalf("emergency %+v", e)
					}
					if tc.choice != "" {
						c := e.Choices[slices.IndexFunc(e.Choices, func(c ChoiceView) bool { return c.ID == tc.choice })]
						w.ok(w.ChooseForCarrier(t.Context(), w.ours, id, c.ID, c.Price, key(11)))
					}
				}
			})
			if !seen || w.cash() != cash-tc.costs {
				t.Errorf("seen %t, and it cost %d", seen, cash-w.cash())
			}
			if late := x.ArrivesAt - plan.ArrivesAt; late <= 0 || late > risk.LateAtMost+plan.Risks[0].LateAtMost {
				t.Errorf("it is %d minutes late, want at most %d", late/60_000, (risk.LateAtMost+plan.Risks[0].LateAtMost)/60_000)
			}
			if n := len(ids(w.ship().Orders[0], "inFarStore")); n != 12 {
				t.Errorf("%d loads have arrived", n)
			}
			w.wantBooksInOrder()
		})
	}
}

// A small ship has fewer people, and all three sizes sail.
func TestThreeSizesOfShips(t *testing.T) {
	w := newSea(t, LinesOn)
	for i, m := range sim.Ship.Models {
		id, err := w.AcquireCarrier(t.Context(), w.ours, CarrierPurchase{Model: m.ID, How: "buy", Stop: skandinavienkai}, m.Price, key(50+i))
		w.ok(err)
		p, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{})
		w.ok(err)
		c := w.ship().Carriers[i]
		if seats := []int{3, 5, 5}[i]; p.Why != nil || len(c.Crew) != seats || len(p.Crew.Seats) != seats || c.Tank.Amount < p.Energy.Needs || p.Sea.Most != []float64{2, 2.8, 3.8}[i] {
			t.Errorf("%s: %v, %d seats, tank %+v, needs %d, sea %+v", m.ID, p.Why, len(c.Crew), c.Tank, p.Energy.Needs, p.Sea)
		}
		// With own people for the least wage, a trip still costs something, as for the others in TestTheCheapestTripOfEachModel.
		cheapest := func() (least sim.Money, crew *CrewPlan) {
			for _, mode := range sim.Ship.Way.Modes {
				p, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{Mode: mode.ID})
				w.ok(err)
				if cost := p.Cost - p.Energy.Price + p.Way.option(mode.ID).Burns; crew == nil || cost < least {
					least, crew = cost, p.Crew
				}
			}
			return least, crew
		}
		hired, _ := cheapest()
		for _, s := range sim.Ship.With(m.ID).Crew().Seats {
			w.joins(id, s.ID, s.Role)
		}
		w.exec(`UPDATE crew_member SET wage = 80 WHERE carrier_id = $1`, id)
		own, crew := cheapest()
		var wages sim.Money
		for _, s := range crew.Seats {
			if wages += s.Price; s.Member == nil {
				t.Errorf("%s: nobody sits in the seat of the %s", m.ID, s.Seat)
			}
		}
		t.Logf("%s costs EUR %d with hired people and %d with own ones, %d of it for their wages", m.ID, hired/sim.Euro, own/sim.Euro, wages/sim.Euro)
		if own <= wages || own < hired/4 || own >= hired {
			t.Errorf("%s: a trip costs %d with own people, %d with hired ones, and the wages are %d", m.ID, own, hired, wages)
		}
		p, err = w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{})
		w.ok(err)
		_, err = w.PlanCarrierTrip(t.Context(), w.ours, id, CarrierOrder{}, p.Cost, key(60+i))
		w.ok(err)
	}
}

// Somebody takes a plan back: everything comes back, also the pilot for the way behind the islands, and a plan that waits
// for the end of a storm can go until it leaves.
func TestAPlanOfAShipIsTakenBack(t *testing.T) {
	for _, storm := range sim.Storms {
		t.Run(storm, func(t *testing.T) {
			w := newSea(t, LinesOn)
			id := w.buysShip(skandinavienkai, 1)
			o := w.shipLoads(skandinavienkai, 2)
			w.seaSky("coast", 0, sim.Storm)
			cash, tank := w.cash(), w.ship().Carriers[0].Tank.Amount
			order := CarrierOrder{Loads: ids(o, "inStore"), Storm: storm, Fuel: new(20_000)}
			p, err := w.QuoteCarrier(t.Context(), w.ours, id, order)
			w.ok(err)
			_, err = w.PlanCarrierTrip(t.Context(), w.ours, id, order, p.Cost, key(10))
			w.ok(err)
			if w.cash() != cash-p.Cost || w.count(`SELECT count(*) FROM line_slot`) == 0 {
				t.Fatalf("the plan costs %d, and %d are gone", p.Cost, cash-w.cash())
			}
			w.clock.advance(time.UnixMilli(p.DepartsAt).Sub(w.clock.now()) - time.Second)
			w.events()
			w.ok(w.CancelCarrierTrip(t.Context(), w.ours, id, key(11)))
			c := w.ship().Carriers[0]
			if w.cash() != cash || c.Trip != nil || c.Tank.Amount != tank || w.count(`SELECT count(*) FROM line_slot`) != 0 || len(ids(w.ship().Orders[0], "inStore")) != 12 {
				t.Errorf("%d are missing, tank %+v, trip %+v", cash-w.cash(), c.Tank, c.Trip)
			}
			w.clock.advance(3 * time.Hour)
			w.events()
			w.wantBooksInOrder()
			w.wantLinesFit(t.Context())
		})
	}
}

// Each midnight counts once, also if its event comes again, or if no server was there for two days.
func TestAMidnightAtSeaCountsOnce(t *testing.T) {
	cases := [3]string{"as usual", "every event twice", "no server for two days"}
	var arrives [3]int64
	t.Run("all", func(t *testing.T) { // returns when all of them are through, since they run side by side
		for i, how := range cases {
			t.Run(how, func(t *testing.T) {
				w := newSea(t, LinesOn)
				w.exec(`UPDATE carrier SET care = 'self'`)
				id := w.buysShip(vuosaari, 1)
				for day, sky := range []sim.Sky{sim.Rain, sim.Storm, sim.Fog} {
					w.seaSky("southfinland", day+1, sky, sim.Clouds)
					w.seaSky("coast", day+1, sky, sim.Clouds)
				}
				w.takesOff(id, CarrierOrder{}, 10)
				cash := w.cash()
				if how == "no server for two days" {
					w.clock.advance(9 * time.Hour) // of real time, in the middle of the sea
					w.events()
				}
				looks := 0
				for range 200 {
					c := w.ship().Carriers[0]
					if c.Trip == nil {
						break
					}
					arrives[i] = c.Trip.ArrivesAt
					w.clock.advance(7 * time.Minute)
					w.events()
					if how == "every event twice" {
						looks += w.count(`WITH x AS (UPDATE game_event SET done_at = NULL WHERE kind = 'line_step' AND payload->>'what' = 'nears' AND done_at IS NOT NULL RETURNING 1) SELECT count(*) FROM x`)
						w.events()
					}
				}
				if c := w.ship().Carriers[0]; c.Trip != nil || w.cash() != cash {
					t.Errorf("trip %+v, and it has cost %d", c.Trip, cash-w.cash())
				}
				if how == "every event twice" && looks < 3 {
					t.Errorf("only %d events came twice", looks)
				}
				var legs string
				w.scan(&legs, `SELECT string_agg((x->>'at') || ' ' || coalesce(x->>'why', ''), ', ') FROM carrier_trip t CROSS JOIN LATERAL jsonb_array_elements(t.legs::jsonb) x`)
				t.Logf("%s: arrives %d, legs %s", how, arrives[i], legs)
			})
		}
	})
	if arrives[0] == 0 || arrives[0] != arrives[1] || arrives[0] != arrives[2] {
		t.Errorf("the ship arrives at different times: %v", arrives)
	}
}
