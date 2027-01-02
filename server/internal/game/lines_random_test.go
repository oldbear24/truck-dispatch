package game

import (
	"context"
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
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// Two companies do everything with their trains, planes and boats at random and at the same time, on two
// servers: buying, taking and giving back orders, own trucks and vans that bring a load, stop on the way
// or give it up, hired ones, plans that are taken back, emergencies, and planes in all kinds of weather.
// After each round, every load has to be somewhere, and every cent has to fit.
//
// Here it is short. For a long run: SEEDS worlds from FIRST on, and ROUNDS.
func TestLinesAtRandom(t *testing.T) {
	number := func(name string, usual int) int {
		if n, err := strconv.Atoi(os.Getenv(name)); err == nil {
			return n
		}
		return usual
	}
	first := number("FIRST", 0)
	for seed := range number("SEEDS", 2) {
		t.Run(fmt.Sprint(seed+first), func(t *testing.T) { linesAtRandom(t, uint64(seed+first), number("ROUNDS", 60), false) })
	}
}

// The same with ships beside the first line of each other kind, so that everybody has enough to do with them.
func TestShipsAtRandom(t *testing.T) { linesAtRandom(t, 3, 90, true) }

func linesAtRandom(t *testing.T, seed uint64, rounds int, withShips bool) {
	cities := testdb.SmallMap
	if seed%2 == 1 { // with all lines
		cities = citiesOfAllLines
	}
	var only []string
	if withShips {
		cities, only = append(slices.Clone(testdb.SmallMap), "luebeck", "helsinki", "lahti"), append(slices.Clone(firstLines), "sea-1")
	}
	w := withCompanies(begin(t, cities))
	w.addStops(25 * time.Minute)
	ctx := t.Context()
	open := func(n uint64) *Game {
		g, err := New(ctx, w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Chances: true, Cities: w.cities, Lines: LinesOn, OnlyLines: only, Luck: rand.New(&locked{src: rand.NewPCG(seed, n)})})
		must(t, err)
		return g
	}
	games := []*Game{open(1), open(2)}
	w.Game = games[0]
	w.vanRoads()
	for _, company := range []int64{w.ours, w.rival} {
		w.gift(company, 2_000_000*sim.Euro)
	}
	for i, model := range []string{"bozena", "regional", "longhaul"} {
		w.has(w.ours, model, []string{"prague", "hamburg", "prague"}[i])
	}
	w.has(w.rival, "regional", "prague")
	w.has(w.ours, "van", "prague")
	w.has(w.rival, "van", "vienna")
	w.events()

	var mu sync.Mutex
	keys, did, bad := 1000, map[string]int{}, map[string]int{}
	nextKey := func() string { mu.Lock(); defer mu.Unlock(); keys++; return key(keys) }
	fine := append(slices.Clone(fineToo), ErrOrderGone, ErrOrderOver, ErrLoadsMove, ErrLoadNotHere, ErrCarrierBusy, ErrDeparted, ErrNoQuestion, ErrCarrierLeased, ErrCarrierNotLeased, ErrLineFull, ErrAdGone, ErrTalkOver, ErrFindGone, ErrNotHere, ErrCovered, ErrStepDone, ErrMechanics, ErrNoDebt)
	fine = append(fine, crewAnswers...)
	fine = append(fine, landAnswers...)
	note := func(what string, err error) bool {
		mu.Lock()
		defer mu.Unlock()
		var stop CannotStop
		var inv Invalid
		var none NoTrailer
		switch {
		case err == nil:
			did[what]++
			return true
		case errors.As(err, &stop) || errors.As(err, &inv) || errors.As(err, &none) || slices.ContainsFunc(fine, func(x error) bool { return errors.Is(err, x) }):
			did["("+what+")"]++
		default:
			bad[what+": "+err.Error()]++
		}
		return false
	}
	some := func(r *rand.Rand, list []int64, most int) []int64 {
		list = slices.Clone(list)
		r.Shuffle(len(list), func(i, k int) { list[i], list[k] = list[k], list[i] })
		return list[:min(len(list), 1+r.IntN(most))]
	}
	act := func(g *Game, r *rand.Rand) {
		company := []int64{w.ours, w.ours, w.rival}[r.IntN(3)]
		views, err := g.Lines(ctx, company)
		if !note("lines", err) {
			return
		}
		v, k, twice := views[r.IntN(len(views))], nextKey(), 1+r.IntN(3)/2 // now and then a double click
		if r.IntN(3) == 0 {                                                // and something with the crews on top
			w.actWithCrew(g, r, company, views, nextKey(), twice, note)
		}
		if r.IntN(3) == 0 {
			w.actWithLand(g, r, company, v, nextKey(), twice, note)
		}
		var orders []LineOrderView
		for _, o := range v.Orders {
			if o.State == "taken" {
				orders = append(orders, o)
			}
		}
		switch n := r.IntN(117); {
		case n >= 112: // wagons
			trains := slices.DeleteFunc(slices.Clone(views), func(v LineView) bool { return v.Kind != "train" })
			l := trains[r.IntN(len(trains))]
			x := l.Wagons[r.IntN(len(l.Wagons))]
			stop := l.Stops[r.IntN(2)].ID
			if free := x.Here[stop]; free > 0 && r.IntN(4) == 0 {
				count := 1 + r.IntN(free)
				price, err := g.QuoteWagonSale(ctx, company, l.ID, x.Kind, stop, count)
				if !note("wagons quote", err) {
					return
				}
				for range twice {
					note("wagons sell", g.SellWagons(ctx, company, l.ID, x.Kind, stop, count, price, k))
				}
				return
			}
			count := 1 + r.IntN(8)
			for range twice {
				note("wagons buy", g.BuyWagons(ctx, company, l.ID, x.Kind, stop, count, x.Price*sim.Money(count), k))
			}
		case n >= 106: // something in a shed
			list, err := g.CarrierFinds(ctx, company)
			if !note("finds", err) || len(list) == 0 {
				return
			}
			f := list[r.IntN(len(list))]
			var step OpenStep
			if len(f.Steps) > 0 {
				step = f.Steps[r.IntN(len(f.Steps))]
			}
			for range twice {
				var err error
				switch {
				case f.State == "heard":
					_, err = g.BuyCarrierFind(ctx, company, f.ID, f.Price, k)
				case f.Barn.IsCovered:
					_, err = g.UncoverCarrierFind(ctx, company, f.ID)
				case len(f.Steps) > 0:
					_, err = g.RestoreCarrierFind(ctx, company, f.ID, step.Step, step.Price, k)
				}
				note("find "+f.State, err)
			}
		case n >= 100: // the newspaper
			ads, err := g.CarrierAds(ctx, company)
			if !note("used", err) || len(ads) == 0 {
				return
			}
			a := ads[r.IntN(len(ads))]
			switch r.IntN(4) {
			case 0:
				for range twice {
					_, err := g.CheckCarrierAd(ctx, company, a.ID, a.Check.Price, k)
					note("used check", err)
				}
			case 1:
				offer := (a.Price * sim.Money(70+r.IntN(31)) / 100) / sim.Euro * sim.Euro
				for range twice {
					_, err := g.OfferForCarrier(ctx, company, a.ID, &offer, k)
					note("used offer", err)
				}
			default:
				if a.Talk != nil {
					a.Price = a.Talk.Price
				}
				for range twice {
					_, err := g.BuyUsedCarrier(ctx, company, a.ID, a.Price, "", k)
					note("used buy", err)
				}
			}
		case n < 6:
			d, err := g.CarrierDealer()
			if !note("dealer", err) {
				return
			}
			o := d.Models[r.IntN(len(d.Models))]
			in, price := CarrierPurchase{Model: o.ID, How: "buy", Stop: o.Stops[r.IntN(2)]}, o.Price
			if o.Lease != nil && r.IntN(2) == 0 {
				in.How, price = "lease", o.Lease.Deposit+o.Lease.Payment
			} else if r.IntN(2) == 0 {
				in.How, price = "half", o.Half.Now
			}
			for range twice {
				_, err := g.AcquireCarrier(ctx, company, in, price, k)
				note("get "+o.Line, err)
			}
		case n < 8 && len(v.Carriers) > 0:
			c := v.Carriers[r.IntN(len(v.Carriers))]
			if c.Debt != nil && r.IntN(2) == 0 {
				onlyMissed, sum := c.Debt.Missed > 0 && r.IntN(2) == 0, c.Debt.Sum
				if onlyMissed {
					sum = c.Debt.Open
				}
				for range twice {
					note("pay off", g.PayCarrierOff(ctx, company, c.ID, onlyMissed, sum, k))
				}
				return
			}
			for range twice {
				if c.Lease != nil {
					note("return", g.ReturnCarrier(ctx, company, c.ID, k))
				} else {
					note("sell", g.SellCarrier(ctx, company, c.ID, k))
				}
			}
		case n < 20 && len(orders) < 5 && len(v.Offers) > 0:
			o := v.Offers[r.IntN(len(v.Offers))]
			if r.IntN(2) == 0 { // several at once
				list, hires := []int64{o.ID}, r.IntN(3) > 0
				if x := v.Offers[r.IntN(len(v.Offers))]; x.ID != o.ID {
					list = append(list, x.ID)
				}
				q, err := g.QuoteTake(ctx, company, list, hires)
				if !note("take quote", err) {
					return
				}
				for range twice {
					note("take", g.TakeLineOrders(ctx, company, list, hires, q.Price, k))
				}
				return
			}
			for range twice {
				note("take", g.TakeLineOrder(ctx, company, o.ID, k))
			}
		case n < 45 && len(orders) > 0:
			o := orders[r.IntN(len(orders))]
			isFar, price := r.IntN(2) == 0, o.Hire.First.Price
			if i := slices.IndexFunc(orders, func(o LineOrderView) bool { return len(ids(o, "inFarStore")) > 0 }); i >= 0 && r.IntN(4) > 0 {
				o, isFar = orders[i], true // most of them go on by themselves, so there are not many of these
			}
			loads := ids(o, "atCustomer")
			if isFar {
				loads, price = ids(o, "inFarStore"), o.Hire.Last.Price
			}
			if v.Kind == "plane" && r.IntN(3) == 0 { // from the airport beside the line
				loads, price = nil, o.Hire.Beside.Price
				for _, l := range o.Items {
					if l.State == "inStore" && l.Stop != nil {
						loads = append(loads, l.ID)
					}
				}
				isFar = true
			}
			most := 6
			if v.Kind == "boat" {
				most = 60
			}
			if loads = some(r, loads, most); len(loads) > 0 {
				for range twice {
					note(fmt.Sprintf("hire, far %v", isFar), g.HireTrucks(ctx, company, loads, price*sim.Money(len(loads)), k))
				}
			}
		case n < 48 && len(orders) > 0:
			o := orders[r.IntN(len(orders))]
			for range twice {
				note("give back", g.GiveLineOrderBack(ctx, company, o.ID, o.GiveBackFee, k))
			}
		case n < 52 && len(v.Carriers) > 0: // its parts
			c := v.Carriers[r.IntN(len(v.Carriers))]
			care, err := g.CareOfCarrier(ctx, company, c.ID)
			if !note("care", err) {
				return
			}
			if r.IntN(3) == 0 {
				way, below, upTo := []string{"rules", "self"}[r.IntN(2)], 20+r.IntN(60), sim.Money(r.IntN(12_000))*sim.Euro
				for range twice {
					note("set care", g.SetCarrierCare(ctx, company, c.ID, way, below, upTo, k))
				}
				return
			}
			p := care.Parts[r.IntN(len(care.Parts))]
			items, price, check := []PartWish{{p.Part, "original"}}, p.Original, r.IntN(3) == 0
			if r.IntN(3) == 0 {
				items, price = []PartWish{{p.Part, "cheap"}}, p.Cheap
			}
			if check {
				price += care.Check.Price
			}
			for range twice {
				note("work", g.WorkOnCarrier(ctx, company, c.ID, items, check, false, price, k))
			}
		case n < 70 && len(v.Carriers) > 0:
			c := v.Carriers[r.IntN(len(v.Carriers))]
			if c.Trip != nil && c.Trip.State == "planned" && r.IntN(4) == 0 {
				for range twice {
					note("cancel", g.CancelCarrierTrip(ctx, company, c.ID, k))
				}
				return
			}
			if c.Trip != nil && c.Trip.Emergency != nil {
				x := c.Trip.Emergency.Choices[r.IntN(len(c.Trip.Emergency.Choices))]
				for range twice {
					note("choose "+x.ID, g.ChooseForCarrier(ctx, company, c.ID, x.ID, x.Price, k))
				}
				return
			}
			var loads []int64
			for _, o := range orders {
				for _, l := range o.Items {
					at := o.From
					if l.Stop != nil {
						at = *l.Stop
					}
					if c.Stop != nil && at == *c.Stop && (l.State == "inStore" || l.State == "toStop") {
						loads = append(loads, l.ID)
					}
				}
			}
			wish := CarrierOrder{Loads: some(r, loads, 20), AtAnchor: v.Kind == "boat" && r.IntN(2) == 0}
			if v.Kind == "ship" {
				wish.Storm = append(sim.Storms, "")[r.IntN(4)]
			}
			if v.Kind == "train" {
				wish.DepartsAt = &v.Departures[r.IntN(3)]
			} else if v.Kind == "boat" || v.Kind == "ship" {
				if wish.Loads = some(r, loads, 60); r.IntN(2) == 0 {
					wish.DepartsAt = new(w.clock.now().Add(time.Duration(r.IntN(13*60)) * time.Minute).UnixMilli())
				}
				if r.IntN(3) == 0 && v.Kind == "ship" {
					wish.Fuel = new(r.IntN(31_000))
				} else if v.Kind == "boat" && r.IntN(3) == 0 {
					wish.Fuel = new(r.IntN(5_200))
				}
			} else {
				wish.Loads = some(r, wish.Loads, 4)
				if r.IntN(3) == 0 {
					wish.DepartsAt = new(w.clock.now().Add(time.Duration(r.IntN(13*60)) * time.Minute).UnixMilli())
				}
				if r.IntN(2) == 0 {
					wish.FuelKg = new(590 + 10*r.IntN(100))
				}
				if c.Stop != nil && *c.Stop == v.Alternate.ID {
					wish.To = v.Stops[r.IntN(2)].ID
				}
			}
			if r.IntN(12) > 0 { // otherwise as the last time
				wish.GoOn = new(r.IntN(5) == 0)
			}
			if l, err := g.line(v.ID); err == nil && r.IntN(2) == 0 {
				wish.Mode = l.kind.Way.Modes[r.IntN(3)].ID
			}
			p, err := g.QuoteCarrier(ctx, company, c.ID, wish)
			if note("quote", err) {
				if p.Why != nil {
					note("quote with a reason", nil)
				}
				if r.IntN(2) == 0 { // as the page does
					wish.ArrivesAt = &p.ArrivesAt
				}
				for range twice {
					_, err := g.PlanCarrierTrip(ctx, company, c.ID, wish, p.Cost, k)
					note("plan "+v.ID, err)
				}
			}
		default: // own trucks
			trucks, err := g.Trucks(ctx, company)
			if !note("trucks", err) {
				return
			}
			trucks = slices.DeleteFunc(trucks, func(k TruckView) bool { return k.CompanyID != company })
			x := trucks[r.IntN(len(trucks))]
			if r.IntN(5) == 0 {
				if q, err := g.StopQuote(ctx, company, x.ID); note("stop quote", err) && q.CanStop && len(q.Choices) > 0 {
					c := q.Choices[r.IntN(len(q.Choices))]
					o := StopOrder{Choice: c.ID, Price: c.Price}
					if q.Stop != nil {
						o.Stop = q.Stop.ID
					} else {
						o.City = *q.City
					}
					note("stop: "+c.ID, g.StopTrip(ctx, company, x.ID, o, k))
				}
				return
			}
			if x.At != nil {
				o := Order{TruckID: x.ID, GoOn: r.IntN(2) == 0}
				o.GiveUp = !o.GoOn
				if q, err := g.Quote(ctx, company, o); note("quote after a wait", err) {
					o.Price = q.Price
					note(fmt.Sprintf("after a wait, gives up %v", o.GiveUp), g.Dispatch(ctx, company, o, k))
					return
				}
			}
			if x.Next != nil && r.IntN(3) == 0 {
				note("give a next load back", g.Cancel(ctx, company, x.ID, x.Next.FreightID, x.Next.CancelFee))
				return
			}
			market, err := g.Market(ctx, company)
			market = slices.DeleteFunc(market, func(f Freight) bool { return f.LineLoad == nil })
			if !note("market", err) || len(market) == 0 {
				return
			}
			if suits := slices.DeleteFunc(slices.Clone(market), func(f Freight) bool { return f.Vehicle != x.Type }); len(suits) > 0 {
				market = suits // and otherwise one that it cannot take
			}
			f := market[r.IntN(len(market))]
			o := Order{TruckID: x.ID, FreightID: f.ID, Next: x.CityID == nil && x.At == nil}
			for range twice {
				if o.Next {
					note("next load", g.BookAsSeen(ctx, company, o, k))
				} else {
					note("load for a "+x.Type, g.Dispatch(ctx, company, o, k))
				}
			}
		}
	}
	work := func(g *Game) {
		for {
			more, err := g.processOne(ctx)
			if err != nil && ctx.Err() == nil {
				note("events", err)
			}
			if err != nil || !more {
				return
			}
		}
	}
	luck := rand.New(rand.NewPCG(seed, 9))
	var taken sim.Money // what our company does not have for one round
	holes := rand.New(rand.NewPCG(seed, 9))
	for round := range rounds {
		if holes.IntN(5) == 0 { // somewhere, a runway is closed, now or soon
			var airports []string
			for _, l := range w.Game.lines {
				if l.alternate != nil {
					airports = append(append(airports, l.stops[:]...), l.alternate.ID)
				}
			}
			stop := airports[holes.IntN(len(airports))]
			list, known := runwaysAt(stop), w.clock.now().Add(time.Duration(holes.IntN(20))*time.Minute)
			w.exec(`INSERT INTO runway_closure (stop, runway, kind, known_at, starts_at, ends_at) SELECT $1, $2, 'broken', $3, $4, $5
				WHERE NOT EXISTS (SELECT FROM runway_closure WHERE stop = $1 AND starts_at < $5 AND ends_at > $4)`, stop, list[holes.IntN(len(list))].ID, known, known.Add(w.Game.clock.Real(30*time.Minute)), known.Add(w.Game.clock.Real(3*time.Hour)))
		}
		if holes.IntN(4) == 0 { // a road is stored without its points, as some in old worlds
			w.exec(`UPDATE route_cache SET points = '[]' WHERE id = (SELECT id FROM route_cache ORDER BY id OFFSET $1 % (SELECT count(*) FROM route_cache) LIMIT 1)`, holes.Int64N(1000))
		}
		if taken > 0 {
			w.gift(w.ours, taken)
			taken = 0
		} else if luck.IntN(6) == 0 {
			if taken = w.cash() - 30*sim.Euro; taken > 0 {
				w.gift(w.ours, -taken)
			}
		}
		if round%40 == 3 { // somebody writes about an old one
			l := w.Game.lines[luck.IntN(len(w.Game.lines))]
			w.exec(`INSERT INTO carrier_find (company_id, line, stop, price, heard_at, until) VALUES ($1, $2, $3, 400000, $4, $4::timestamptz + interval '1 day')`, w.ours, l.id, l.stops[luck.IntN(2)], w.clock.now())
		}
		if luck.IntN(4) == 0 { // somebody sells a used one
			w.give(func(tx pgx.Tx) error {
				_, err := w.putCarrierAd(ctx, tx, luck, sim.CarrierSellers[luck.IntN(len(sim.CarrierSellers))])
				return err
			})
		}
		var all sync.WaitGroup
		for i := range 3 {
			r, g := rand.New(rand.NewPCG(seed, uint64(round*100+i))), games[i%2]
			all.Go(func() {
				for range 6 {
					act(g, r)
				}
			})
		}
		for _, g := range games {
			all.Go(func() { work(g) })
		}
		all.Wait()
		if luck.IntN(8) == 0 { // one of the servers starts again
			games[luck.IntN(2)] = open(uint64(100 + round))
			w.Game = games[0]
		}
		w.clock.advance(time.Duration(luck.IntN(60)) * time.Minute)
		if luck.IntN(4) == 0 { // some have seen much already
			w.exec(`UPDATE carrier SET meters = meters + 9000000, worn_meters = worn_meters + 9000000, worn_meter_tonnes = worn_meter_tonnes + 9000000::bigint * CASE WHEN line LIKE 'air%' THEN 2 ELSE 500 END WHERE random() < 0.3`)
		}
		if luck.IntN(3) == 0 { // and much bad weather
			w.exec(`UPDATE weather SET kind = $1 WHERE region IN ('bohemia', 'danube', 'plain', 'bavaria') AND random() < 0.5`, []string{"fog", "storm", "fog", "clear", "snow"}[luck.IntN(5)])
			w.exec(`UPDATE weather SET rain = CASE WHEN random() < 0.6 THEN 0 ELSE random() END WHERE region IN ('bohemia', 'saxony', 'upperdanube') AND random() < 0.5`)
		}
		for _, g := range games {
			work(g)
		}
		did["(waits for money)"] += w.count(`SELECT count(*) FROM line_load WHERE waits_for IS NOT NULL`)
		did["(goes on)"] += w.count(`SELECT count(*) FROM carrier_trip WHERE goes_on AND state = 'underway'`)
		w.wantLinesFit(ctx)
		w.wantCrewFits(ctx)
		w.wantSlotsFit()
		for _, l := range w.Game.lines {
			v, err := games[round%2].Traffic(ctx, w.rival, l.id, w.clock.now(), w.clock.now().Add(w.Game.clock.Real(2*time.Hour)))
			w.ok(err)
			for _, m := range v.Movements {
				if m.IsPlayer {
					did["(seen by others)"]++
				}
			}
		}
		if t.Failed() {
			t.Logf("in round %d", round)
			break
		}
	}
	t.Logf("done: %v", did)
	for x, n := range bad {
		t.Errorf("%d times: %s", n, x)
	}
	if withShips && (did["get sea-1"] == 0 || did["plan sea-1"] == 0) {
		t.Error("nobody has had a ship")
	}
	for _, what := range []string{"get rail", "get air", "get river", "take", "hire, far false", "hire, far true", "plan rail", "plan air", "plan river", "work", "set care", "cancel", "used buy", "wagons buy", "wagons sell", "load for a truck", "load for a van",
		"crew advert", "crew hire", "crew seat", "crew dismiss", "land buy", "land build"} {
		// The only driver of a van can have learned another job, and then all tries fail.
		if n := did[what] + did[what+"-2"] + did[what+"-3"]; n == 0 && rounds >= 40 && (what != "load for a van" || did["("+what+")"] == 0) {
			t.Errorf("nobody has done this: %s", what)
		}
	}
}

// locked is luck for several goroutines.
type locked struct {
	mu  sync.Mutex
	src rand.Source
}

func (l *locked) Uint64() uint64 { l.mu.Lock(); defer l.mu.Unlock(); return l.src.Uint64() }

// wantLinesFit checks that every load is somewhere and every cent has a reason.
func (w *world) wantLinesFit(ctx context.Context) {
	w.t.Helper()
	var rows []string // what each model can do
	for _, k := range []sim.LineKind{sim.Train, sim.Plane, sim.Boat, sim.Ship} {
		for _, m := range append(slices.Clone(k.Models), k.Old()) {
			if m.ID == "" { // there is no old ship
				continue
			}
			x, land := k.With(m.ID), sim.Money(0)
			if x.Air != nil {
				land = x.Air.LandElsewhere
			}
			tank := 0 // the largest one of all lines
			for _, l := range allLines {
				if l.kind.ID == k.ID {
					tank = max(tank, l.kind.With(m.ID).Machine.Energy.Tank)
				}
			}
			rows = append(rows, fmt.Sprintf("('%s', %d, %g, %d, %d)", m.ID, m.MaxLoads, x.Carries(), tank, land))
		}
	}
	models := `(VALUES ` + strings.Join(rows, ", ") + `) m (id, loads, tonnes, tank, land)`
	for _, x := range append(landChecks(w.Game), []struct{ what, sql string }{
		{"orders without all of their loads", `SELECT o.id::text FROM line_order o WHERE o.company_id IS NOT NULL AND o.loads <> (SELECT count(*) FROM line_load l WHERE l.order_id = o.id)`},
		{"loads at a customer or in the far store that nobody can fetch", `SELECT l.id::text FROM line_load l JOIN line_order o ON o.id = l.order_id LEFT JOIN freight f ON f.id = l.freight_id
			WHERE o.state = 'taken' AND l.state IN ('customer', 'far') AND (f.id IS NULL OR f.line_load <> l.id OR f.company_id IS NOT NULL
				AND NOT EXISTS (SELECT FROM trip t WHERE t.freight_id = f.id AND t.state IN ('active', 'paused')) AND NOT EXISTS (SELECT FROM booking b WHERE b.freight_id = f.id AND b.state = 'waiting'))`},
		{"loads that a truck could fetch although they are somewhere else", `SELECT f.id::text FROM freight f JOIN line_load l ON l.id = f.line_load JOIN line_order o ON o.id = l.order_id
			WHERE f.company_id IS NULL AND (f.id <> l.freight_id OR l.state NOT IN ('customer', 'far') OR o.state <> 'taken')`},
		{"hired trucks that never arrive", `SELECT l.id::text FROM line_load l WHERE l.arrives_at IS NOT NULL AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'line_truck' AND e.done_at IS NULL AND (e.payload->>'loadId')::bigint = l.id)`},
		{"loads on a train that does not go", `SELECT l.id::text FROM line_load l JOIN carrier_trip t ON t.id = l.trip_id WHERE l.state = 'aboard' AND t.state NOT IN ('planned', 'underway')`},
		{"trips without a next step", `SELECT t.id::text FROM carrier_trip t WHERE t.state IN ('planned', 'underway') AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'line_step' AND e.done_at IS NULL AND (e.payload->>'tripId')::bigint = t.id)`},
		{"trains that are nowhere, or at two places", `SELECT c.id::text FROM carrier c WHERE (c.stop IS NULL AND c.gone_at IS NULL) <> EXISTS (SELECT FROM carrier_trip t WHERE t.carrier_id = c.id AND t.state = 'underway') OR c.gone_at IS NOT NULL AND (c.stop IS NOT NULL OR EXISTS (SELECT FROM carrier_trip t WHERE t.carrier_id = c.id AND t.state IN ('planned', 'underway')) OR EXISTS (SELECT FROM carrier_lease l WHERE l.carrier_id = c.id) OR EXISTS (SELECT FROM crew_member p WHERE p.carrier_id = c.id))`},
		{"trains that are too heavy or too long", `SELECT t.id::text FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id JOIN ` + models + ` ON m.id = c.model
			WHERE t.tonnes > m.tonnes - coalesce(t.fuel_kg, 0) / 1000.0 + 0.0001 OR (SELECT count(*) FROM line_load l WHERE l.trip_id = t.id) > m.loads`},
		{"loads beside their line that are somewhere else, too", `SELECT l.id::text FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.stop IS NOT NULL AND ((o.line, l.stop) NOT IN (('air', 'brno-airport'), ('air-2', 'leipzig-airport'), ('air-3', 'prague-airport'), ('air-4', 'oulu-airport')) OR l.state NOT IN ('stored', 'aboard'))`},
		{"planes that fly although there was a storm", `SELECT t.id::text FROM carrier_trip t WHERE t.why = 'stormAtStart' AND t.state <> 'cancelled'`},
		{"planes that wait for the weather too long", `SELECT t.id::text FROM carrier_trip t WHERE t.hold_kind IN ('fog', 'storm', 'snow', 'broken') AND t.is_clear AND t.clears_at > t.near_at + t.wait_ms * interval '1 millisecond'`},
		{"boats at the shallow place for another time than 6 hours", `SELECT t.id::text FROM carrier_trip t WHERE t.hold_kind = 'shallow' AND (t.clears_at <> t.near_at + interval '90 minutes' OR t.state = 'done' AND (NOT t.is_clear OR t.arrives_at < t.clears_at))`},
		{"boats that have ended somewhere else, or never saw the shallow place", `SELECT t.id::text FROM carrier_trip t WHERE t.carrier_id IN (SELECT id FROM carrier WHERE line LIKE 'river%') AND t.state = 'done' AND (t.ends_at IS NOT NULL OR t.near_at IS NULL)`},
		{"loads that have a place on a trip that is over", `SELECT l.id::text FROM line_load l JOIN carrier_trip t ON t.id = l.trip_id WHERE t.state = 'cancelled' OR t.state = 'done' AND t.ends_at IS NOT NULL AND t.ends_at <> t.to_stop`},
		{"orders with all loads delivered and no end", `SELECT o.id::text FROM line_order o WHERE o.state = 'taken' AND NOT EXISTS (SELECT FROM line_load l WHERE l.order_id = o.id AND l.state <> 'delivered')`},
		{"orders that were not paid once", `SELECT o.id::text FROM line_order o WHERE coalesce(o.paid, 0) <> (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.line_order = o.id AND m.kind = 'line_order')
			OR o.paid > o.pay + 1 + o.pay::numeric / 4 * (SELECT count(*) FROM line_load l JOIN carrier_trip t ON t.id = l.trip_id JOIN carrier c ON c.id = t.carrier_id WHERE l.order_id = o.id AND c.model LIKE '%old') / o.loads`},
		{"trains that cost something else", `SELECT c.id::text FROM carrier c WHERE -CASE WHEN EXISTS (SELECT FROM carrier_find f WHERE f.carrier_id = c.id) THEN 0 WHEN EXISTS (SELECT FROM carrier_debt d WHERE d.carrier_id = c.id) THEN c.price / 2 ELSE c.price END
			- (SELECT coalesce(sum(t.cost), 0) FROM carrier_trip t WHERE t.carrier_id = c.id AND t.state <> 'cancelled')
			- (SELECT coalesce(sum(w.price), 0) FROM carrier_work w WHERE w.carrier_id = c.id)
			- (SELECT coalesce(sum(CASE WHEN t.is_worn THEN 1.5 ELSE 1 END * CASE WHEN c.line LIKE 'sea%' THEN CASE t.choice WHEN 'repair' THEN 90000 WHEN 'tug' THEN 450000 WHEN 'secure' THEN 30000 WHEN 'helicopter' THEN 90000 WHEN 'port' THEN 30000 ELSE 0 END ELSE CASE t.choice WHEN 'wait' THEN 40000 WHEN 'hire' THEN 180000 WHEN 'repair' THEN 60000 WHEN 'tug' THEN 200000 WHEN 'back' THEN 90000 WHEN 'brno' THEN 90000 WHEN 'elsewhere' THEN 90000 WHEN 'goOn' THEN
				(SELECT -sum(e.amount) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.carrier_id = c.id AND m.kind = 'line_emergency' AND m.what = 'goOn' AND m.at = t.goes_on_at AND e.amount IN (-250000, -90000, -375000, -135000)) / CASE WHEN t.is_worn THEN 1.5 ELSE 1 END ELSE 0 END END
				+ CASE WHEN t.why IN ('fog', 'storm', 'snow', 'broken') THEN (SELECT m.land FROM ` + models + ` WHERE m.id = c.model) ELSE 0 END
				+ CASE WHEN t.hold_kind = 'shallow' THEN (SELECT -e.amount FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.carrier_id = c.id AND m.what = 'shallow' AND m.at = t.near_at) ELSE 0 END), 0) FROM carrier_trip t WHERE t.carrier_id = c.id)
			<> (SELECT sum(e.amount) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.carrier_id = c.id AND m.kind NOT IN ('lease', 'deposit', 'sale', 'line_payment'))`},
		{"tanks that cannot be", `SELECT c.id::text FROM carrier c JOIN ` + models + ` ON m.id = c.model WHERE (c.tank IS NULL) <> (c.line LIKE 'rail%') OR c.tank > m.tank`},
		{"planned trips with more fuel bought than there is", `SELECT t.id::text FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE t.state = 'planned' AND t.bought > c.tank`},
		{"parts that got worse by some work", `SELECT x.id::text FROM carrier_work x WHERE x.becomes < x.was OR x.price = 0 AND x.done_by NOT IN ('emergency', 'before')`},
		{"trips that are over without their way", `SELECT t.id::text FROM carrier_trip t WHERE t.state = 'done' AND (t.meters IS NULL OR t.moved_ms IS NULL OR t.needs IS NULL)`},
		{"loads that wait for money although somebody fetches them", `SELECT l.id::text FROM line_load l WHERE l.waits_for IS NOT NULL AND (l.state NOT IN ('far', 'stored') OR l.arrives_at IS NOT NULL)`},
		{"loads that wait for money, and nobody looks again", `SELECT l.id::text FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.waits_for IS NOT NULL AND o.state = 'taken' AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'line_go_on' AND e.done_at IS NULL AND (e.payload->>'companyId')::bigint = o.company_id)`},
		{"used ones with a wrong service book", `SELECT c.id::text FROM carrier c WHERE c.before_meters > 0 AND NOT EXISTS (SELECT FROM carrier_work x WHERE x.carrier_id = c.id AND x.done_by = 'before')`},
		{"debts that are paid wrongly", `SELECT d.carrier_id::text FROM carrier_debt d WHERE d.paid <> (SELECT coalesce(-sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.carrier_id = d.carrier_id AND m.kind = 'line_payment')
			OR d.ended_at IS NULL AND d.paid <> d.payment * (32 - d.left_over) OR d.ended_at IS NOT NULL AND d.paid NOT BETWEEN d.later AND d.later + d.fee`},
		{"debts that nobody will ask for", `SELECT d.carrier_id::text FROM carrier_debt d WHERE d.ended_at IS NULL AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'line_debt' AND e.done_at IS NULL AND (e.payload->>'carrierId')::bigint = d.carrier_id)`},
		{"debts for carriers that are gone", `SELECT d.carrier_id::text FROM carrier_debt d JOIN carrier c ON c.id = d.carrier_id WHERE d.ended_at IS NULL AND c.gone_at IS NOT NULL`},
		{"wagons on a trip that is over", `SELECT x.id::text FROM line_wagon x JOIN carrier_trip t ON t.id = x.trip_id WHERE t.state NOT IN ('planned', 'underway')`},
		{"wagons of somebody else, or at a wrong stop", `SELECT x.id::text FROM line_wagon x JOIN carrier_trip t ON t.id = x.trip_id JOIN carrier c ON c.id = t.carrier_id WHERE c.company_id <> x.company_id OR c.line <> x.line OR t.from_stop <> x.stop`},
		{"trips with more wagons than places", `SELECT x.trip_id::text FROM line_wagon x JOIN carrier_trip t ON t.id = x.trip_id JOIN carrier c ON c.id = t.carrier_id JOIN ` + models + ` ON m.id = c.model GROUP BY x.trip_id, m.loads HAVING count(*) > m.loads`},
		{"companies whose wagons cost something else", `SELECT x.company_id::text FROM line_wagon x GROUP BY x.company_id HAVING -sum(x.paid) <> (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.company_id = x.company_id AND m.kind = 'wagons')`},
		{"finds with a wrong sum", `SELECT f.id::text FROM carrier_find f WHERE f.carrier_id IS NOT NULL AND f.paid <> (SELECT price FROM carrier WHERE id = f.carrier_id) OR f.carrier_id IS NOT NULL AND cardinality(f.done) <> 5`},
		{"companies whose finds cost something else", `SELECT f.company_id::text FROM carrier_find f GROUP BY f.company_id HAVING -sum(f.paid) <> (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.company_id = f.company_id AND m.kind = 'barn')`},
		{"steps that nobody will finish", `SELECT f.id::text FROM carrier_find f WHERE f.step IS NOT NULL AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'line_find_ready' AND e.done_at IS NULL AND (e.payload->>'findId')::bigint = f.id)`},
		{"defects that are repaired and still there", `SELECT c.id::text FROM carrier c WHERE c.defect IS NOT NULL AND EXISTS (SELECT FROM carrier_work x WHERE x.carrier_id = c.id AND x.what = c.defect->>'part' AND x.done_by IN ('you', 'rule'))`},
		{"trips that stand longer than they take", `SELECT t.id::text FROM carrier_trip t WHERE (SELECT coalesce(sum((s->>'ms')::bigint), 0) FROM jsonb_array_elements(t.stays) s) >= t.drive_ms OR EXISTS (SELECT FROM jsonb_array_elements(t.stays) s WHERE (s->>'part')::float8 NOT BETWEEN 0 AND 1)`},
		{"energy that costs more than its trip", `SELECT t.id::text FROM carrier_trip t WHERE t.energy_cost >= t.cost`},
		{"own trips that were paid for such a load", `SELECT t.id::text FROM trip t JOIN freight f ON f.id = t.freight_id AND f.line_load IS NOT NULL JOIN money_transaction m ON m.trip_id = t.id AND m.kind = 'freight'`},
		{"transactions that do not add up", `SELECT transaction_id::text FROM ledger_entry GROUP BY transaction_id HAVING sum(amount) <> 0`},
		{"events that have failed", `SELECT kind || ' ' || payload::text || ': ' || last_error FROM game_event WHERE attempts > 0 AND done_at IS NULL`},
	}...) {
		rows, err := w.db.Query(ctx, x.sql)
		must(w.t, err)
		list, err := pgx.CollectRows(rows, pgx.RowTo[string])
		must(w.t, err)
		if len(list) > 0 {
			w.t.Errorf("%d %s: %.400v", len(list), x.what, list)
		}
	}
}
