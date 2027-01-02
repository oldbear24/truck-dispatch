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

// A second look at the ship, by somebody who has not written it. Ships go through weather as wrong as it can be, and on
// each trip something happens, too. The player answers at any moment or never, and with any choice. No ship is later than
// its plan and its trouble together, nobody pays more than the plan and the choice, no tank gets empty, and nobody can
// read in any answer what comes later: neither the weather nor the trouble.
func TestNobodyBreaksAShip(t *testing.T) {
	for i, model := range []string{"sea_1", "sea_0", "sea_2"} {
		t.Run(model, func(t *testing.T) { breakAShip(t, model, uint64(i), []int{0, 95, 40}[i]) })
	}
}

func breakAShip(t *testing.T, model string, seed uint64, day int) {
	w := newSea(t, LinesOn)
	w.toDay(day)
	ctx, rng := t.Context(), rand.New(rand.NewPCG(seed, 11))
	w.gift(w.ours, 5_000_000*sim.Euro)
	buy := func(stop string, k int) int64 {
		id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: model, How: "buy", Stop: stop}, w.offerOf(model).Price, key(k))
		w.ok(err)
		return id
	}
	id, other := buy(skandinavienkai, 1), buy(vuosaari, 2) // the second one only asks what a trip would cost
	w.byHand()
	w.exec(`UPDATE carrier SET care = 'self'`)
	skies := []sim.Sky{sim.Clear, sim.Clouds, sim.Rain, sim.Storm, sim.Storm, sim.Storm, sim.Fog, sim.Snow, sim.Frost}
	any := func() string { return string(skies[rng.IntN(len(skies))]) }
	cold := func() int { return -18 + rng.IntN(30) }
	deal := func(columns ...string) {
		for day := 1; day <= 6; day++ {
			for _, region := range []string{"coast", "southfinland"} {
				w.exec(`UPDATE weather SET kind = $3, temperature = $4 WHERE region = $1 AND day = $2`, region, w.Game.clock.Day(w.clock.now())+day, any(), cold())
				if len(columns) == 0 {
					w.exec(`UPDATE weather SET late_kind = $3, early_kind = $4, late_temperature = $5, early_temperature = $6 WHERE region = $1 AND day = $2`, region, w.Game.clock.Day(w.clock.now())+day, any(), any(), cold(), cold())
				}
			}
		}
	}
	mine := func() *CarrierView {
		list := w.ship().Carriers
		return &list[slices.IndexFunc(list, func(c CarrierView) bool { return c.ID == id })]
	}
	// Everything that the owner and a rival can read about the sea.
	seen := func() string {
		now := w.clock.now()
		traffic, err := w.Traffic(ctx, w.rival, "sea-1", now, now.Add(30*time.Minute))
		w.ok(err)
		own, err := w.Traffic(ctx, w.ours, "sea-1", now, now.Add(30*time.Minute))
		w.ok(err)
		text := asJSON(w.ship()) + asJSON(w.lineOf("sea-1", w.rival)) + asJSON(traffic) + asJSON(own)
		for _, storm := range sim.Storms {
			p, err := w.QuoteCarrier(ctx, w.ours, other, CarrierOrder{Storm: storm})
			w.ok(err)
			text += asJSON(p)
		}
		return text
	}
	secrets := func(trip int) {
		t.Helper()
		before := seen()
		w.exec(`DROP TABLE IF EXISTS weather_was`)
		w.exec(`CREATE TABLE weather_was AS SELECT * FROM weather`)
		// The real weather of each later day, and of the day after tomorrow also the forecast that comes only tomorrow.
		deal("real")
		w.exec(`UPDATE weather SET late_kind = kind, late_temperature = temperature WHERE day > $1 + 1`, w.Game.clock.Day(w.clock.now()))
		if after := seen(); after != before {
			t.Errorf("trip %d: somebody can read the weather of a later day: %s", trip, difference(before, after))
		}
		w.exec(`UPDATE weather w SET kind = x.kind, temperature = x.temperature, late_kind = x.late_kind, late_temperature = x.late_temperature FROM weather_was x WHERE x.region = w.region AND x.day = w.day`)
		w.exec(`DROP TABLE weather_was`)

		w.exec(`CREATE TABLE trip_was AS SELECT id, strikes_at, trouble FROM carrier_trip WHERE state = 'underway' AND asked_at IS NULL`)
		w.exec(`UPDATE carrier_trip SET strikes_at = NULL, trouble = NULL WHERE id IN (SELECT id FROM trip_was)`)
		if after := seen(); after != before {
			t.Errorf("trip %d: somebody can read that something will happen: %s", trip, difference(before, after))
		}
		w.exec(`UPDATE carrier_trip t SET strikes_at = x.strikes_at, trouble = x.trouble FROM trip_was x WHERE x.id = t.id`)
		w.exec(`DROP TABLE trip_was`)
	}

	n := 10
	if x, err := strconv.Atoi(os.Getenv("SHIPS")); err == nil {
		n = x
	}
	was := w.Game.lines[0].kind.Machine.Chance
	kinds, latest := map[string]int{}, time.Duration(0)
	for trip := range n {
		w.exec(`UPDATE carrier SET checked_meters = meters, worn_meters = 0, worn_meter_tonnes = 0, tank = $1`, rng.IntN(mine().Tank.Size))
		w.clock.advance(time.Duration(rng.IntN(6*60)) * time.Minute)
		w.events()
		deal()
		loads := []int64{}
		from := *mine().Stop
		hasEasy := slices.ContainsFunc(w.ship().Offers, func(o LineOrderView) bool { return o.From == from && o.Loads == sim.Ship.Orders.EasyLoads })
		if hasEasy && rng.IntN(3) > 0 {
			loads = ids(w.shipLoads(from, 1_000+10*trip), "inStore")
			deal()
		}
		order := CarrierOrder{Loads: loads, Storm: sim.Storms[rng.IntN(3)], Mode: []string{"slow", "usual", "fast"}[rng.IntN(3)]}
		p, err := w.QuoteCarrier(ctx, w.ours, id, order)
		w.ok(err)
		// With any fuel: either the plan says no, or it is enough for the trip.
		wish := rng.IntN(2 * max(p.Energy.Needs, 1))
		less := order
		less.Fuel = &wish
		q, err := w.QuoteCarrier(ctx, w.ours, id, less)
		if err == nil && q.Why == nil && q.Energy.Amount < q.Energy.Needs {
			t.Errorf("trip %d leaves with %d of %d litres", trip, q.Energy.Amount, q.Energy.Needs)
		}
		if err == nil && q.Why == nil {
			order, p = less, q
		}
		if p.Why != nil {
			t.Fatalf("trip %d: %s", trip, *p.Why)
		}
		if p.Cost-p.Energy.Price < 1_500*sim.Euro {
			t.Errorf("trip %d costs only %d without its fuel", trip, p.Cost-p.Energy.Price)
		}
		how := []string{"engine", "other", "nothing"}[rng.IntN(3)]
		switch how {
		case "engine":
			w.luck = luckIs(true, 0.02+0.96*rng.Float64())
		case "other": // a container in a storm, or somebody who is ill
			w.luck, w.Game.lines[0].kind.Machine.Chance = rand.New(always(1)), 0
		default:
			w.luck = luckIs(false, 0.5)
		}
		cash := w.cash()
		_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(5_000+trip))
		w.ok(err)
		if paid := cash - w.cash(); paid != p.Cost {
			t.Errorf("trip %d has cost %d, and its plan said %d", trip, paid, p.Cost)
		}
		// What customers pay for the loads of the trip before comes at any time, so only trouble counts here.
		trouble := func() (sum sim.Money) {
			w.ok(w.db.QueryRow(ctx, `SELECT coalesce(-sum(e.amount), 0)::bigint FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.company_id = $1 AND m.kind IN ('line_emergency', 'line_trip', 'line_trip_back', 'repair')`, w.ours).Scan(&sum))
			return sum
		}
		start, answer := trouble(), time.Duration(rng.Float64()*1.3*float64(30*time.Minute)) // 2 hours of the game are half an hour
		var chosen *ChoiceView
		var asked *EmergencyView
		last := int64(0)
		for step := 0; ; step++ {
			c := mine()
			if c.Trip == nil {
				break
			}
			if step > 1_500 {
				t.Fatalf("trip %d never ends: %s", trip, asJSON(c.Trip))
			}
			w.wantParts(c.Trip)
			last = c.Trip.ArrivesAt
			if e := c.Trip.Emergency; e != nil && asked == nil {
				asked = e
				kinds[e.Kind]++
			}
			now := w.clock.now().UnixMilli()
			if asked != nil && chosen == nil && now >= asked.At+answer.Milliseconds() && now < asked.DecideUntil {
				x := asked.Choices[rng.IntN(len(asked.Choices))]
				w.ok(w.ChooseForCarrier(ctx, w.ours, id, x.ID, x.Price, key(8_000+trip)))
				chosen = &x
			}
			if step%40 == 7 {
				secrets(trip)
			}
			// Now and then right at a midnight, a moment before it, and a moment after it.
			next := w.clock.now().Add(time.Duration(5+rng.IntN(20)) * time.Minute)
			if midnight := w.Game.clock.DayStart(w.Game.clock.Day(w.clock.now()) + 1); next.After(midnight) && w.clock.now().Before(midnight.Add(-time.Millisecond)) {
				next = midnight.Add(time.Duration(rng.IntN(3)-1) * time.Millisecond)
			}
			w.waitUntil(next.UnixMilli())
		}
		w.Game.lines[0].kind.Machine.Chance = was
		costs, allowed := sim.Money(0), p.Risks[0].LateAtMost
		if asked != nil {
			if chosen == nil {
				i := slices.IndexFunc(asked.Choices, func(c ChoiceView) bool { return c.ID == asked.Safe })
				chosen = &asked.Choices[i]
			}
			risk := p.Risks[slices.IndexFunc(p.Risks, func(r Risk) bool { return r.Kind == asked.Kind })]
			costs, allowed = chosen.Price, allowed+risk.LateAtMost
			if costs > risk.CostsAtMost {
				t.Errorf("trip %d: %s costs %d, and the plan says %d at most", trip, asked.Kind, costs, risk.CostsAtMost)
			}
		}
		if paid := trouble() - start; paid != costs {
			t.Errorf("trip %d: %d were paid on the way, want %d", trip, paid, costs)
		}
		late := time.Duration(last-p.ArrivesAt) * time.Millisecond
		if latest = max(latest, late); late.Milliseconds() > allowed {
			t.Errorf("trip %d (%s, %s, %+v, %s) is %v late, and its plan says %v at most", trip, order.Storm, order.Mode, asked, p.Sea.Way, late, time.Duration(allowed)*time.Millisecond)
		}
		if c := mine(); c.Tank.Amount != p.Energy.Left || c.Tank.Amount < 0 {
			t.Errorf("trip %d leaves %d litres, and its plan said %d", trip, c.Tank.Amount, p.Energy.Left)
		}
		w.wantSlotsFit()
		for _, o := range w.ship().Orders {
			if far := ids(o, "inFarStore"); len(far) > 0 {
				w.ok(w.HireTrucks(ctx, w.ours, far, sim.Money(len(far))*o.Hire.Last.Price, key(20_000+trip*50+int(o.ID%50))))
			}
		}
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
	t.Logf("%s: %d trips, trouble %v, the latest one %v behind its plan", model, n, kinds, latest)
}

// difference shows where two texts stop being the same.
func difference(a, b string) string {
	n := 0
	for n < min(len(a), len(b)) && a[n] == b[n] {
		n++
	}
	part := func(s string) string { return s[max(0, n-150):min(len(s), n+120)] }
	return part(a) + " AND " + part(b)
}

// Whoever asks about a day far ahead changes no answer about today: not when a ship would be there, not for whom it
// waits, and not who is on the map. A server that has just begun says the same, too.
func TestAPlanFarAheadChangesNothingToday(t *testing.T) {
	w := newSea(t, LinesOn)
	ctx, rng := t.Context(), rand.New(rand.NewPCG(3, 4))
	server := func() *Game {
		g, err := New(ctx, w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities, Lines: LinesOn, OnlyLines: []string{"sea-1"}})
		w.ok(err)
		return g
	}
	w.Game = server() // newSea has given the other one a secret that is not in the database
	w.luck = luckIs(false, 0.5)
	list := []int64{w.buysShip(skandinavienkai, 1)}
	w.gift(w.ours, 5_000_000*sim.Euro)
	list = append(list, w.buysShip(vuosaari, 2))
	waits := 0
	for look := range 60 {
		w.clock.advance(time.Duration(60+rng.IntN(240)) * time.Minute)
		w.events()
		today := func(g *Game) (text string) {
			for _, id := range list {
				for _, hours := range []int{0, 5, 11} { // of the game
					at := w.clock.now().Add(g.clock.Real(time.Duration(hours) * time.Hour)).UnixMilli()
					p, err := g.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &at})
					w.ok(err)
					text += asJSON(p)
					waits += len(p.Way.Stays)
				}
			}
			now := w.clock.now()
			traffic, err := g.Traffic(ctx, w.rival, "sea-1", now, now.Add(30*time.Minute))
			w.ok(err)
			return text + asJSON(traffic)
		}
		before := today(w.Game)
		for _, id := range list {
			far := w.clock.now().Add(w.Game.clock.Real(47 * time.Hour)).UnixMilli()
			_, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &far, Mode: "slow"})
			w.ok(err)
		}
		if after := today(w.Game); after != before {
			t.Fatalf("look %d, on day %d: %s", look, w.Game.clock.Day(w.clock.now()), difference(before, after))
		}
		if look%10 == 0 {
			if fresh := today(server()); fresh != before {
				t.Fatalf("look %d, on a new server: %s", look, difference(before, fresh))
			}
		}
	}
	t.Logf("%d stays in all plans together", waits)
	if waits == 0 {
		t.Error("nobody ever waits, so this says nothing")
	}
}

// The other ships are the same on each server, whatever somebody asks about first: here a ship that goes behind the
// islands, which is a longer way, and there only the map.
func TestTheOthersDoNotDependOnWhoAsksFirst(t *testing.T) {
	w := newSea(t, LinesOn)
	ctx := t.Context()
	server := func() *Game {
		g, err := New(ctx, w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities, Lines: LinesOn, OnlyLines: []string{"sea-1"}})
		w.ok(err)
		return g
	}
	id := w.buysShip(skandinavienkai, 1)
	w.seaSky("coast", 0, sim.Storm)
	storm, calm := server(), server()
	now := w.clock.now()
	others := func(g *Game) TrafficView {
		x, err := g.Traffic(ctx, w.rival, "sea-1", now, now.Add(30*time.Minute))
		w.ok(err)
		return x
	}
	p, err := storm.QuoteCarrier(ctx, w.ours, id, CarrierOrder{Storm: "behind"})
	w.ok(err)
	if p.Sea.Way != shelteredWay {
		t.Fatalf("it goes the way %s", p.Sea.Way)
	}
	a, b := others(storm), others(calm)
	if x, y := asJSON(a), asJSON(b); x != y {
		t.Errorf("the others are different: %s", difference(x, y))
	}
	n, far := 0, w.theLine("sea-1").way.Meters
	for _, m := range a.Movements {
		for _, part := range m.Parts {
			if n++; part.ToMeters > far || part.FromMeters > far {
				t.Errorf("%s is at %d and %d of %d metres", m.ID, part.FromMeters, part.ToMeters, far)
			}
		}
	}
	if n == 0 {
		t.Error("there is no other ship")
	}
}
