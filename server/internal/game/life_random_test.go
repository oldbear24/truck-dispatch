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

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Two companies do everything that a truck with a life can do, at random and at the same time:
// stopping, waiting, giving up, fetching trailers, care and repairs, used vehicles, barn finds,
// the museum, plates, together with sales, leases, drivers and dispatchers. After each round,
// everything has to fit together: vehicles, trailers, loads and every cent.
//
// Here it is short. For a long run: SEEDS worlds from FIRST on, ROUNDS, PLAYERS at the same time,
// SERVERS=2, and ADMIN=1 for an admin who moves vehicles.
//
//	SEEDS=4 ROUNDS=60 PLAYERS=4 SERVERS=2 go test -run '^TestLifeAtRandom$' -v ./internal/game
//
// It logs what somebody did and, in brackets, what was refused.
func TestLifeAtRandom(t *testing.T) {
	number := func(name string, usual int) int {
		if n, err := strconv.Atoi(os.Getenv(name)); err == nil {
			return n
		}
		return usual
	}
	first := number("FIRST", 0)
	for seed := range number("SEEDS", 2) {
		t.Run(fmt.Sprint(seed+first), func(t *testing.T) {
			lifeAtRandom(t, uint64(seed+first), number("ROUNDS", 15), number("PLAYERS", 3), number("SERVERS", 2), os.Getenv("ADMIN") != "")
		})
	}
}

var fineToo = []error{ErrNotFound, ErrBusy, ErrSameCity, ErrFreightGone, ErrNoMoney, ErrNotOnTrip, ErrNextBooked, ErrNoNext, ErrFee, ErrAnswered, ErrTooLate, ErrNewPlan,
	ErrHasDispatcher, ErrNoDispatcher, ErrTooExpensive, ErrLeaves, ErrNoDriver, ErrDriverBusy, ErrFreightElsewhere, ErrWrongType, routing.ErrNoRoute, ErrTrailerLeaves, ErrWrongTrailer, ErrInherited, ErrLeased, ErrNotLeased, ErrTrailerBusy, ErrTrailerAway, ErrTrailerOfTruck,
	ErrPlotTaken, ErrSiteThere, ErrWorkersBusy, ErrHighest, ErrSmallYard, ErrOnlySome, ErrNoSite, ErrNoBuilding, ErrStopFirst, ErrHasYard, ErrNeverThere, ErrYardAtHome, ErrOtherPrice, ErrNoDesk, ErrNoLand,
	ErrOtherStop, ErrPaused, ErrNotPaused, ErrTrailerHere, ErrPartGone, ErrAllCare, ErrAdGone, ErrTalkOver, ErrFindGone, ErrNotHere, ErrCovered, ErrStepDone, ErrMechanics, ErrNoWorkshop, ErrInMuseum, ErrNoMuseum, ErrPlateTaken, ErrBadPlate, ErrWaits, ErrStopsSoon,
	ErrHasPlan, ErrManySteps, ErrOtherDraft, ErrEmptyDraft, ErrCBTooSoon, ErrCBNotTrue,
	ErrHasCar, ErrNoCar, ErrCarDrives, ErrCarStands, ErrCarTurned, ErrCarQuotes, ErrCarQuoteOld, ErrCarGone, ErrCarJobGone, ErrHasCarJob}

func lifeAtRandom(t *testing.T, seed uint64, rounds, players, servers int, hasAdmin bool) {
	w, along := newRoad(t, 25*time.Minute)
	ctx := t.Context()
	open := func() *Game {
		g, err := New(ctx, w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Chances: true, Cities: w.cities})
		must(t, err)
		return g
	}
	games := []*Game{open()}
	if servers > 1 {
		games = append(games, open())
	}
	w.Game = games[0]
	cities := []string{"prague", "hamburg", "berlin", "kiel"}
	money := func(company int64, m sim.Money) error {
		return w.Correct(ctx, company, m, "for the test", func(pgx.Tx, Company, sim.Money, sim.Money) error { return nil })
	}
	must(t, money(w.ours, 700_000*sim.Euro))
	must(t, money(w.rival, 700_000*sim.Euro))
	for i, model := range []string{"bozena", "regional", "heavy", "longhaul"} {
		w.has(w.ours, model, cities[i])
	}
	w.has(w.rival, "regional", "berlin")
	for i, city := range []string{"prague", "hamburg", "berlin", "kiel", "prague"} {
		w.trailer([]sim.TrailerKind{sim.Reefer, sim.Tipper, sim.Container}[i%3], city)
	}
	for i, model := range []string{"regional", "van", "longhaul"} {
		_, err := w.Acquire(ctx, w.ours, Purchase{model, "lease", "Leased"}, key(500+i))
		must(t, err)
	}
	w.exec(`UPDATE yard SET size = 'large'`)
	for _, company := range []int64{w.ours, w.rival} {
		w.visited(company, "berlin")
		id, err := w.BuyYard(ctx, company, "berlin", "", key(600+int(company)))
		must(t, err)
		w.exec(`UPDATE yard SET size = 'large' WHERE id = $1`, id)
	}
	w.standsIn(1, 1, sim.Workshop, 2)
	w.standsIn(1, 2, sim.Museum, 2)
	w.standsIn(1, 3, sim.Office, 2)
	w.standsIn(1, 4, sim.FuelStation, 1)
	w.standsIn(3, 1, sim.Museum, 1)
	w.standsIn(3, 2, sim.Workshop, 1)
	must(t, w.HireDispatcher(ctx, w.ours, 1, key(700)))
	must(t, w.HireDispatcher(ctx, w.ours, 2, key(701)))
	must(t, w.SetAllCare(ctx, w.rival, sim.CareRules, 0, key(702)))

	var mu sync.Mutex
	keys, did, bad := 1000, map[string]int{}, map[string]int{}
	nextKey := func() string { mu.Lock(); defer mu.Unlock(); keys++; return key(keys) }
	note := func(what string, err error) bool {
		mu.Lock()
		defer mu.Unlock()
		if err == nil {
			did[what]++
			return true
		}
		var no CannotStop
		var none NoTrailer
		var inv Invalid
		var show CannotShow
		var draft DraftFails
		if errors.As(err, &no) || errors.As(err, &none) || errors.As(err, &inv) || errors.As(err, &show) || errors.As(err, &draft) || slices.ContainsFunc(fineToo, func(x error) bool { return errors.Is(err, x) }) {
			did["("+what+")"]++
			if what == "load" || what == "next load" || what == "stop quote" || what == "fetch" {
				did["("+what+" "+strings.SplitN(err.Error(), ",", 2)[0]+")"]++
			}
			return false
		}
		bad[what+": "+err.Error()]++
		return false
	}
	pick := func(r *rand.Rand, g *Game, company int64) (k TruckView, ok bool) {
		list, err := g.Trucks(ctx, company)
		if !note("trucks", err) {
			return k, false
		}
		list = slices.DeleteFunc(list, func(k TruckView) bool { return k.CompanyID != company })
		return list[r.IntN(len(list))], true
	}
	act := func(g *Game, r *rand.Rand) {
		company := []int64{w.ours, w.ours, w.ours, w.rival}[r.IntN(4)]
		if r.IntN(8) == 0 {
			w.carAtRandom(g, r, company, nextKey, note)
			return
		}
		v, ok := pick(r, g, company)
		if !ok {
			return
		}
		k := nextKey()
		if v.CityID != nil && v.Driver == nil && !v.IsShown && r.IntN(3) > 0 { // somebody new drives it
			var id int64
			if err := w.db.QueryRow(ctx, `INSERT INTO driver (company_id, name, age, face, home_city, city_id, is_owner, can_leave, wage, traits, hours, hours_at, ready_at)
				VALUES ($1, 'New', 40, 7, $2, $2, false, true, 100, '{}', '{"extensionsLeft": 2}', $3, $3) RETURNING id`, company, *v.CityID, w.clock.now()).Scan(&id); err == nil {
				note("new driver", g.SetDriver(ctx, company, v.ID, &id))
			}
		}
		twice := 1 + r.IntN(4)/3 // now and then a double click
		switch n := r.IntN(126); {
		case n >= 120: // the CB radio
			if _, err := g.CB(ctx, company, v.ID); !note("listen", err) {
				return
			}
			say := cbSentences[r.IntN(len(cbSentences))].id
			for range twice {
				_, err := g.SayOnCB(ctx, company, v.ID, say, k)
				note("talk", err)
			}
		case n < 16: // stop
			q, err := g.StopQuote(ctx, company, v.ID)
			if note("stop quote", err) && q.CanStop {
				c := q.Choices[r.IntN(len(q.Choices))]
				o := StopOrder{Choice: c.ID, Price: c.Price}
				if q.Stop != nil {
					o.Stop = q.Stop.ID
				} else {
					o.City = *q.City
				}
				for range twice {
					note(c.ID, g.StopTrip(ctx, company, v.ID, o, k))
				}
			}
		case n < 24:
			o := Order{TruckID: v.ID, GoOn: r.IntN(2) == 0}
			o.GiveUp = !o.GoOn
			q, err := g.Quote(ctx, company, o)
			if note("quote after a wait", err) {
				o.Price = q.Price
				for range twice {
					note("after a wait", g.Dispatch(ctx, company, o, k))
				}
			}
		case n < 27:
			note("empty", g.Dispatch(ctx, company, Order{TruckID: v.ID, To: cities[r.IntN(4)]}, k))
		case n < 44: // a load, also as the next one, and with a trailer from another city
			from := cities[r.IntN(4)]
			if v.CityID != nil && slices.Contains(cities, *v.CityID) && r.IntN(3) > 0 {
				from = *v.CityID
			} else if v.Trip != nil && slices.Contains(cities, v.Trip.To) && r.IntN(3) > 0 {
				from = v.Trip.To
			}
			kind := []sim.TrailerKind{sim.Curtain, sim.Curtain, sim.Reefer, sim.Tipper, sim.Container}[r.IntN(5)]
			to := cities[(slices.Index(cities, from)+1+r.IntN(3))%4]
			var id int64
			now := w.clock.now()
			if err := w.db.QueryRow(ctx, `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, trailer)
				VALUES ($1, $2, $3, $4, $5, $6, $7, 650000, $8, $9, $10) RETURNING id`, from, to, w.main(from), w.main(to), "steel", 10+r.IntN(18), (300+r.IntN(1500))*100, now.Add(2*day/4), now.Add(4*day/4), kind).Scan(&id); err != nil {
				note("new load", err)
				return
			}
			o := Order{TruckID: v.ID, FreightID: id, Next: v.CityID == nil && v.At == nil}
			_, err := g.Quote(ctx, company, o)
			var none NoTrailer
			if errors.As(err, &none) && none.ID != nil {
				o.Fetch = *none.ID
			}
			for range twice {
				if o.Next {
					note("next load", g.BookAsSeen(ctx, company, o, k))
				} else {
					note("load", g.Dispatch(ctx, company, o, k))
				}
			}
		case n < 48:
			list, err := g.Trailers(ctx, company)
			if note("trailers", err) && len(list) > 0 {
				x := list[r.IntN(len(list))]
				if v.CityID != nil && x.City != nil && *x.City == *v.CityID {
					note("change the trailer", g.ChangeTrailer(ctx, company, v.ID, x.ID, k))
				} else {
					note("fetch", g.Dispatch(ctx, company, Order{TruckID: v.ID, Fetch: x.ID}, k))
				}
			}
		case n < 52:
			if v.Next != nil {
				note("cancel", g.Cancel(ctx, company, v.ID, v.Next.FreightID, v.Next.CancelFee))
			}
		case n < 60:
			c, err := g.Care(ctx, company, v.ID)
			if !note("care", err) {
				return
			}
			shop := c.Shops[r.IntN(len(c.Shops))]
			o := RepairOrder{Shop: shop.ID, IsNow: r.IntN(2) == 0}
			for _, i := range r.Perm(len(c.Parts))[:1+r.IntN(3)] {
				part := c.Parts[i].Part
				o.Items, o.Price = append(o.Items, ItemView{part, original}), o.Price+shop.Jobs[part].Original.Price
			}
			for range twice {
				note("repair", g.Repair(ctx, company, v.ID, o, k))
			}
		case n < 65:
			c, err := g.Care(ctx, company, v.ID)
			if note("care", err) {
				way, price := []sim.Care{sim.CareAll, sim.CareRules, sim.CareSelf}[r.IntN(3)], sim.Money(0)
				if way == sim.CareAll {
					price = c.ToAll
				}
				note("care "+string(way), g.SetCare(ctx, company, v.ID, way, price, k))
			}
		case n < 66:
			f, err := g.FleetCare(ctx, company)
			if note("fleet care", err) {
				note("all care", g.SetAllCare(ctx, company, sim.CareAll, f.ToAll, k))
			}
		case n < 76: // the museum
			yard := []int64{1, 3}[r.IntN(2)]
			m, err := g.Museum(ctx, w.ours, yard)
			if !note("museum", err) {
				return
			}
			stands := slices.Clone(m.Stands)
			if i := r.IntN(len(stands)); stands[i] != nil {
				stands[i] = nil
			} else {
				for _, x := range m.Exhibits {
					if x.Why == nil && !slices.ContainsFunc(stands, func(id *int64) bool { return id != nil && *id == x.ID }) {
						stands[i] = &x.ID
						break
					}
				}
			}
			for range twice {
				_, err := g.SetStands(ctx, w.ours, yard, stands, k)
				note("stands", err)
			}
		case n < 82: // used ones
			ads, err := g.Ads(ctx, company)
			if !note("ads", err) || len(ads) == 0 {
				return
			}
			a := ads[r.IntN(len(ads))]
			if r.IntN(2) == 0 {
				_, err := g.CheckAd(ctx, company, a.ID, sim.CheckPrice, nextKey())
				note("check an ad", err)
			}
			price := a.Price
			for range r.IntN(3) {
				offer := a.Price * sim.Money(70+r.IntN(30)) / 100 / sim.Euro * sim.Euro
				if a, err := g.Offer(ctx, company, a.ID, &offer, nextKey()); note("offer", err) {
					price = a.Talk.Price
				}
			}
			for range twice {
				_, err := g.BuyUsed(ctx, company, a.ID, price, "Used", k)
				note("buy used", err)
			}
		case n < 87: // barn finds
			list, err := g.Finds(ctx, company)
			if !note("finds", err) {
				return
			}
			if len(list) == 0 {
				note("hear of a find", pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { _, err := g.hearOfFind(ctx, tx, company); return err }))
				return
			}
			for _, f := range list {
				switch {
				case f.State == "heard":
					_, err := g.TakeHome(ctx, company, f.ID, f.Price, nextKey())
					note("take home", err)
				case f.Barn.IsCovered:
					_, err := g.Uncover(ctx, company, f.ID)
					note("uncover", err)
				case len(f.Steps) > 0:
					s, k := f.Steps[r.IntN(len(f.Steps))], nextKey()
					for range twice {
						_, err := g.Restore(ctx, company, f.ID, s.Step, s.Price, k)
						note("restore", err)
					}
				}
			}
		case n < 90:
			if r.IntN(3) > 0 {
				note("sell", g.Sell(ctx, company, v.ID, k))
			} else {
				note("give back", g.Return(ctx, company, v.ID, k))
			}
		case n < 92:
			note("plate", g.SetPlate(ctx, company, PlateOfTruck, v.ID, fmt.Sprintf("LKW%d", r.IntN(9)), PlatePrice, k))
		case n < 94:
			p, err := g.People(ctx, company)
			if note("people", err) && len(p.Drivers) > 0 {
				note("driver", g.SetDriver(ctx, company, v.ID, &p.Drivers[r.IntN(len(p.Drivers))].ID))
			}
		case n < 95:
			if !hasAdmin {
				return // afterwards, nobody can say how it has come there
			}
			note("admin moves", g.MoveTruck(ctx, v.ID, cities[r.IntN(4)], "", func(pgx.Tx, TruckMove, string) error { return nil }))
		case n < 97:
			note("planned", g.SetPlanned(ctx, w.ours, v.ID, r.IntN(2) == 0, 1+r.IntN(2)))
		case n < 98: // the museum goes, and comes back later
			if r.IntN(3) == 0 {
				_, err := g.TearDown(ctx, w.ours, 1, 2, k)
				note("tear down", err)
				note("build", g.Build(ctx, w.ours, 1, 2, sim.Museum, g.yardPrices().price(sim.Museum.Level(1).Price), nextKey()))
			}
		case n < 110: // a plan for the day
			var steps []DraftStep
			now := w.clock.now()
			for range 1 + r.IntN(5) {
				switch from, to := cities[r.IntN(4)], cities[r.IntN(4)]; r.IntN(4) {
				case 0:
					steps = append(steps, drivesTo(to))
				case 1:
					steps = append(steps, restsUntil(now.Add(time.Duration(r.IntN(600))*time.Minute)))
				default:
					var id int64
					if from == to {
						continue
					}
					if err := w.db.QueryRow(ctx, `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, trailer)
						VALUES ($1, $2, $3, $4, 'steel', 20, 90000, 650000, $5, $6, $7) RETURNING id`, from, to, w.main(from), w.main(to), now.Add(2*day/4), now.Add(6*day/4), []sim.TrailerKind{sim.Curtain, sim.Curtain, sim.Reefer}[r.IntN(3)]).Scan(&id); err != nil {
						note("new load", err)
						return
					}
					steps = append(steps, aLoad(id))
				}
			}
			old, err := g.Draft(ctx, company, v.ID)
			if !note("draft", err) {
				return
			}
			d, err := g.SaveDraft(ctx, company, v.ID, old.Version, steps)
			if note("save a draft", err) {
				for range twice {
					note("book a draft", g.BookDraft(ctx, company, v.ID, d.Version, incomes(d), k))
				}
			}
		case n < 118:
			if len(v.Steps) == 0 {
				return
			}
			s := v.Steps[r.IntN(len(v.Steps))]
			if r.IntN(2) == 0 {
				note("cancel a step", g.CancelStep(ctx, company, v.ID, s.Step, s.CancelFee))
				return
			}
			var until *int64
			if r.IntN(2) == 0 {
				until = new(w.clock.now().Add(time.Duration(r.IntN(300)) * time.Minute).UnixMilli())
			}
			for range twice {
				note("change a rest", g.SetRest(ctx, company, v.ID, s.Step, until, k))
			}
		default:
			m, err := g.Messages(ctx, company)
			if note("messages", err) && len(m) > 0 && m[0].IsOpen && len(m[0].Options) > 0 {
				note("answer", g.Answer(ctx, company, m[0].ID, m[0].Options[r.IntN(len(m[0].Options))].ID))
			}
		}
	}
	failed := map[string]int{}
	work := func(g *Game) {
		for n := 0; ; n++ {
			more, err := g.processOne(ctx)
			if err != nil && ctx.Err() == nil {
				note("events", err)
			}
			if err != nil || !more {
				return
			}
			if n > 400 { // with a clock that stands still
				var text string
				w.db.QueryRow(ctx, `SELECT string_agg(x.kind || ' ' || x.payload::text, ', ') FROM (SELECT kind, payload FROM game_event ORDER BY id DESC LIMIT 8) x`).Scan(&text)
				note("events", fmt.Errorf("more than %d at the same moment, the last ones: %s", n, text))
				return
			}
		}
	}
	luck := rand.New(rand.NewPCG(seed, 7))
	holes := rand.New(rand.NewPCG(seed, 9))
	for round := range rounds {
		if holes.IntN(4) == 0 { // a road is stored without its points, as some in old worlds
			w.exec(`UPDATE route_cache SET points = '[]' WHERE id = (SELECT id FROM route_cache ORDER BY id OFFSET $1 % (SELECT count(*) FROM route_cache) LIMIT 1)`, holes.Int64N(1000))
		}
		var all sync.WaitGroup
		for i := range players {
			r := rand.New(rand.NewPCG(seed, uint64(round*100+i)))
			g := games[i%len(games)]
			all.Go(func() {
				for range 4 {
					act(g, r)
				}
			})
		}
		for _, g := range games {
			all.Go(func() {
				for range 3 {
					work(g)
				}
			})
		}
		all.Wait()
		if luck.IntN(4) == 0 {
			stop := along[luck.IntN(12)].ID
			if luck.IntN(2) == 0 {
				w.putCheck(stop, time.Duration(1+luck.IntN(6))*time.Hour)
			} else {
				w.putTrouble(stop, time.Duration(1+luck.IntN(6))*time.Hour, time.Duration(10+luck.IntN(60))*time.Minute)
			}
		}
		if luck.IntN(12) == 0 { // the money is gone for a while, so leases are not paid
			m := sim.Money([]int64{-1, 1}[luck.IntN(2)]) * 400_000 * sim.Euro
			note("money", money(w.ours, m))
		}
		var step time.Duration
		if step = time.Duration(luck.IntN(100)) * time.Minute; luck.IntN(10) == 0 {
			step = time.Duration(luck.IntN(30)) * time.Hour
		}
		w.clock.advance(step)
		for _, g := range games {
			work(g)
		}
		rows, err := w.db.Query(ctx, `SELECT kind || ': ' || last_error FROM game_event WHERE attempts > 0 AND done_at IS NULL`)
		must(t, err)
		list, err := pgx.CollectRows(rows, pgx.RowTo[string])
		must(t, err)
		for _, x := range list {
			failed[x]++
		}
		w.wantFit(round, hasAdmin)
		w.wantSamePast(games[0], round)
		if t.Failed() {
			break
		}
	}
	t.Logf("done: %v", did)
	// A truck has stood in a city, waited for the end of a planned rest, and gone on by itself.
	t.Logf("planned rests: %d, and %d that the player has ended early", w.count(`SELECT count(*) FROM booking b JOIN trip t ON t.truck_id = b.truck_id AND t.departed_at = b.not_before
		WHERE b.state = 'started' AND EXISTS (SELECT FROM game_event e WHERE e.kind = 'next_step' AND e.done_at IS NOT NULL AND e.run_at = b.not_before AND (e.payload->>'truckId')::bigint = b.truck_id)`),
		w.count(`SELECT count(*) FROM booking b JOIN trip t ON t.truck_id = b.truck_id AND t.departed_at = b.not_before
		WHERE b.state = 'started' AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'next_step' AND e.done_at IS NOT NULL AND e.run_at = b.not_before AND (e.payload->>'truckId')::bigint = b.truck_id)`))
	for x, n := range bad {
		t.Errorf("%d times: %s", n, x)
	}
	for x, n := range failed {
		t.Errorf("an event has failed, %d rounds: %s", n, x)
	}
	w.wantDiaries()
	w.wantBooksInOrder()
}

// wantSamePast looks whether every trip can still change. If working it out again gives
// another past, nobody can stop it any more, and nothing happens on its road.
func (w *world) wantSamePast(g *Game, round int) {
	w.t.Helper()
	ctx := w.t.Context()
	rows, err := w.db.Query(ctx, `SELECT id FROM trip WHERE state = 'active' AND plan IS NOT NULL ORDER BY id`)
	must(w.t, err)
	ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	must(w.t, err)
	for _, id := range ids {
		err := pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
			r, err := g.lockTrip(ctx, tx, id)
			if err != nil {
				return err
			}
			if _, err := g.replan(ctx, tx, r, g.now()); err != nil {
				return err
			}
			return errOnlyToLook
		})
		if errors.Is(err, errOnlyToLook) {
			continue
		}
		var story string
		must(w.t, w.db.QueryRow(ctx, `SELECT concat_ws(E'\n', t.departed_at, t.plan::text,
			(SELECT string_agg(row_to_json(i)::text, E'\n' ORDER BY i.id) FROM incident i WHERE i.trip_id = t.id),
			(SELECT string_agg(row_to_json(c)::text, E'\n' ORDER BY c.id) FROM closure c WHERE c.ends_at > t.departed_at),
			(SELECT string_agg(e.run_at || ' ' || e.kind || ' ' || e.payload::text, E'\n' ORDER BY e.id) FROM game_event e WHERE e.payload->>'tripId' = t.id::text)) FROM trip t WHERE t.id = $1`, id).Scan(&story))
		w.t.Errorf("round %d: %v\n%s", round, err, story)
	}
}

var errOnlyToLook = errors.New("nothing changes")

// wantFit looks whether everything still fits together.
func (w *world) wantFit(round int, hasAdmin bool) {
	w.t.Helper()
	for what, query := range map[string]string{
		"vehicles are nowhere or twice": `SELECT count(*) FROM truck k WHERE k.gone_at IS NULL AND 1 <> (k.city_id IS NOT NULL)::int + (k.at_stop IS NOT NULL)::int + (EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.state = 'active'))::int`,
		"vehicles are gone but still do something": `SELECT count(*) FROM truck k WHERE k.gone_at IS NOT NULL AND (k.driver_id IS NOT NULL OR EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.state IN ('active', 'paused'))
			OR EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting') OR EXISTS (SELECT FROM trailer r WHERE r.truck_id = k.id) OR EXISTS (SELECT FROM museum_stand s WHERE s.truck_id = k.id) OR EXISTS (SELECT FROM lease l WHERE l.truck_id = k.id))`,
		"guests of a museum do something": `SELECT count(*) FROM museum_stand s JOIN truck k ON k.id = s.truck_id JOIN yard y ON y.id = s.yard_id WHERE k.city_id IS DISTINCT FROM y.city_id OR k.company_id <> y.company_id OR k.driver_id IS NOT NULL OR y.left_at IS NOT NULL
			OR EXISTS (SELECT FROM trailer r WHERE r.truck_id = k.id) OR EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting')`,
		"vehicles wait for a step and nobody wakes them": `SELECT count(*) FROM truck k WHERE k.city_id IS NOT NULL AND EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting')
			AND NOT EXISTS (SELECT FROM game_event e WHERE e.kind = 'next_step' AND e.done_at IS NULL AND (e.payload->>'truckId')::bigint = k.id AND e.run_at = (SELECT b.not_before FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting' AND b.seq = 1))`,
		"plans have gaps or are too long":                   `SELECT count(*) FROM (SELECT FROM booking WHERE state = 'waiting' GROUP BY truck_id HAVING count(*) <> max(seq) OR count(*) > 6 OR count(freight_id) > 3) x`,
		"vehicles have a plan at a stop":                    `SELECT count(*) FROM truck k WHERE k.at_stop IS NOT NULL AND EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting') AND NOT EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.state = 'paused')`,
		"loads belong to nobody's trip":                     `SELECT count(*) FROM freight f WHERE f.company_id IS NOT NULL AND NOT EXISTS (SELECT FROM trip t WHERE f.id IN (t.freight_id, t.gave_up)) AND NOT EXISTS (SELECT FROM booking b WHERE b.freight_id = f.id AND b.state = 'waiting')`,
		"vehicles wait without a trip or trip without them": `SELECT count(*) FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.state = 'paused' AND k.at_stop IS NULL`,
		"trailers are reserved and not there":               `SELECT count(*) FROM trailer r WHERE r.city_id IS NULL AND EXISTS (SELECT FROM booking b WHERE b.trailer_id = r.id AND b.state = 'waiting' AND b.truck_id IS DISTINCT FROM r.truck_id) AND r.truck_id IS NOT NULL`,
		"trailers are for two":                              `SELECT count(*) FROM trailer r WHERE 1 < (SELECT count(*) FROM booking b WHERE b.trailer_id = r.id AND b.state = 'waiting') + (SELECT count(*) FROM trip t WHERE t.fetches = r.id AND t.state = 'active' AND r.city_id IS NOT NULL)`,
		"trucks have no trailer of their own":               `SELECT count(*) FROM truck k WHERE k.type = 'truck' AND k.gone_at IS NULL AND NOT EXISTS (SELECT FROM trailer r WHERE r.comes_with = k.id AND r.gone_at IS NULL)`,
		"repairs at once are not in the books": `SELECT count(*) FROM truck k WHERE coalesce((SELECT sum(p.price) FROM part_work p WHERE p.truck_id = k.id AND p.trip_id IS NULL), 0)
			<> coalesce((SELECT sum(e.amount) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'upkeep' WHERE m.truck_id = k.id AND m.kind = 'repair'), 0)`,
		"repairs of trips are not in the books": `SELECT count(*) FROM trip t WHERE t.state = 'done' AND EXISTS (SELECT FROM part_work p WHERE p.trip_id = t.id)
			AND (SELECT sum(p.price) FROM part_work p WHERE p.trip_id = t.id) < (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'upkeep' WHERE m.trip_id = t.id)`,
		"repairs of trips are paid by nobody": `SELECT count(*) FROM trip t WHERE t.state = 'done' AND EXISTS (SELECT FROM part_work p WHERE p.trip_id = t.id AND p.price > 0)
			AND 0 = (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'upkeep' WHERE m.trip_id = t.id)`,
		"used vehicles are paid wrong":      `SELECT count(*) FROM used_ad a WHERE a.truck_id IS NOT NULL AND 1 <> (SELECT count(*) FROM money_transaction m JOIN truck k ON k.id = a.truck_id JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.truck_id = a.truck_id AND m.kind = 'vehicle' AND e.amount = -k.paid)`,
		"checks are paid wrong":             `SELECT abs((SELECT count(*) FROM used_talk WHERE checked_at IS NOT NULL) - (SELECT count(*) FROM car_job WHERE kind = 'truck' AND state = 'done') - (SELECT count(*) FROM money_transaction WHERE kind = 'inspection'))`,
		"cars stand and drive":              `SELECT count(*) FROM owner_car c WHERE c.gone_at IS NULL AND (c.at IS NULL) <> EXISTS (SELECT FROM car_trip t WHERE t.car_id = c.id AND t.state = 'active')`,
		"cars have driven another way":      `SELECT count(*) FROM owner_car c WHERE c.meters <> (SELECT coalesce(sum(t.meters), 0) FROM car_trip t WHERE t.car_id = c.id AND t.state = 'done')`,
		"small jobs are paid wrong":         `SELECT abs((SELECT coalesce(sum(pays), 0) FROM car_job WHERE state = 'done') - (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.kind = 'small_work'))::int`,
		"small jobs without a car":          `SELECT count(*) FROM car_job j JOIN owner_car c ON c.id = j.car_id WHERE j.ended_at IS NULL AND c.gone_at IS NOT NULL`,
		"barn finds are paid wrong":         `SELECT abs((SELECT coalesce(sum(paid), 0) FROM barn_find) + (SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.kind = 'barn'))::int`,
		"trips are paid twice or not":       `SELECT count(*) FROM trip t WHERE t.state = 'done' AND 1 <> (SELECT count(*) FROM money_transaction m WHERE m.trip_id = t.id AND m.kind = 'trip_costs') AND t.fuel + t.tolls + t.wages + t.upkeep > 0`,
		"penalties are wrong":               `SELECT count(*) FROM trip t WHERE t.state = 'done' AND t.penalty <> coalesce((SELECT sum(-e.amount) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.trip_id = t.id AND m.kind = 'penalty'), 0)`,
		"loads that were given up are paid": `SELECT count(*) FROM trip t WHERE t.gave_up IS NOT NULL AND EXISTS (SELECT FROM money_transaction m WHERE m.trip_id = t.id AND m.kind = 'freight')`,
		"trips begin where the vehicle has not been": `SELECT count(*) FROM (SELECT t.*, lag(t.id) OVER w AS before, lag(t.stopped) OVER w AS stop, lag(t.to_place) OVER w AS place, (SELECT coalesce(r.from_place, '') FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id AND l.seq = 0) AS start
			FROM trip t WINDOW w AS (PARTITION BY t.truck_id ORDER BY t.id)) x WHERE x.before IS NOT NULL AND CASE WHEN jsonb_typeof(x.stop->'stop') = 'object' AND x.stop->>'choice' = 'stop' THEN x.from_stop->>'id' IS DISTINCT FROM x.stop->'stop'->>'id' ELSE x.start <> x.place END`,
		"plates are missing":         `SELECT count(*) FROM truck k WHERE k.gone_at IS NULL AND NOT EXISTS (SELECT FROM plate p WHERE p.truck_id = k.id) AND k.name <> 'Second'`,
		"transactions do not add up": `SELECT count(*) FROM (SELECT transaction_id FROM ledger_entry GROUP BY transaction_id HAVING sum(amount) <> 0) x`,
	} {
		if hasAdmin && what == "trips begin where the vehicle has not been" {
			continue
		}
		if n := w.count(query); n != 0 {
			w.t.Errorf("round %d: %d %s", round, n, what)
		}
	}
}
