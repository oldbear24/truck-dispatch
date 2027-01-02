package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

const eastern = "eastern-poland"

// sinceEastern are the cities of that part and of all parts after it.
func sinceEastern() (cities []string) {
	from := slices.IndexFunc(growths, func(gr growth) bool { return gr.id == eastern })
	for _, gr := range growths[from:] {
		cities = append(cities, gr.cities...)
	}
	return cities
}

// lateMap is a route planner that gets the new part of the map only later.
type lateMap struct {
	fakeRouter
	mu     *sync.Mutex
	hasAll *bool
	atlas  atlas
}

func (r lateMap) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	r.mu.Lock()
	hasAll := *r.hasAll
	r.mu.Unlock()
	for _, city := range sinceEastern() {
		if r.atlas[city] == nil {
			continue
		}
		for _, p := range r.atlas[city].places {
			if !hasAll && (p.position() == from || p.position() == to) {
				return routing.Route{}, routing.ErrNoRoute
			}
		}
	}
	return r.fakeRouter.Route(ctx, from, to, class)
}

// atBorder is an old world with our truck 1 in Prague and the one of the rival in Katowice, just
// after its server has got the new version. The border to the rest of Poland is still closed. All
// old roads are known. The function lets the route planner get the new map.
func atBorder(t *testing.T) (w *world, newMap func()) {
	t.Helper()
	w = begin(t, []string{"prague", "ostrava", "katowice", "wroclaw", "opole", "poprad", "kosice", "erfurt", "jena", "munich", "salzburg", "hamburg", "warsaw", "lublin", "krakow", "gdansk", "bydgoszcz"})
	later := sinceEastern()
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' = ANY ($1)`, later)
	w.exec(`DELETE FROM weather WHERE region IN ('greaterpoland', 'mazovia', 'masuria', 'southeast', 'southfinland', 'lakeland', 'ostrobothnia', 'lapland')`)
	w.exec(`INSERT INTO border (region) VALUES ($1), ('finland')`, eastern) // all parts that came later, see 035 and 060
	w.start(w.db)
	var old []string
	for city := range w.atlas {
		if !slices.Contains(later, city) {
			old = append(old, city)
		}
	}
	slices.Sort(old)
	w.allRoads(old)
	hasAll := false
	r := lateMap{fakeRouter{drive: drive}, new(sync.Mutex), &hasAll, w.atlas}
	w.router = r
	w.ours, w.rival = w.found("Ours", "prague"), w.found("Rival", "katowice")
	w.LearnRoads(t.Context())
	return w, func() {
		r.mu.Lock()
		defer r.mu.Unlock()
		hasAll = true
	}
}

func (w *world) border(company int64) BorderView {
	w.t.Helper()
	list, err := w.Borders(w.t.Context(), company)
	must(w.t, err)
	i := slices.IndexFunc(list, func(b BorderView) bool { return b.Region == eastern })
	if i < 0 {
		w.t.Fatalf("borders = %+v", list)
	}
	for _, later := range list[i+1:] { // in a world of an older version
		if later.State != borderWaits {
			w.t.Errorf("the border after it is not closed: %+v", later)
		}
	}
	return list[i]
}

func (w *world) newsNow() (texts []string) {
	w.t.Helper()
	list, err := w.News(w.t.Context(), w.ours)
	must(w.t, err)
	for _, n := range list {
		texts = append(texts, n.Text)
	}
	return texts
}

func (w *world) wantNews(want ...string) {
	w.t.Helper()
	for i := range want {
		want[i] = w.Game.atBorder(want[i], eastern)
	}
	if got := w.newsNow(); !slices.Equal(got, want) {
		w.t.Errorf("news = %q, want %q", got, want)
	}
}

func (w *world) openCities() (ids []string) {
	w.t.Helper()
	v, err := w.World(w.t.Context())
	must(w.t, err)
	for _, c := range v.Cities {
		if c.IsOpen {
			ids = append(ids, c.ID)
		} else if len(c.Places) != 0 {
			w.t.Errorf("%s is closed and has places", c.ID)
		}
	}
	return ids
}

func forBorder(list []Freight) []Freight {
	return slices.DeleteFunc(slices.Clone(list), func(f Freight) bool { return f.Event == nil || *f.Event != opening })
}

// material puts a load for the border into our city, and dispatches our truck with it.
func (w *world) material(company, truck int64, tonnes float64, k int) {
	w.t.Helper()
	v, err := w.Trucks(w.t.Context(), company, truck)
	must(w.t, err)
	from := *v[0].CityID
	to := "katowice"
	if from == to {
		to = "opole"
	}
	id := w.offerAt(w.atlas.suitable(from, "steel")[0].ID, w.atlas.suitable(to, "steel")[0].ID, 900*sim.Euro, day, 3*day)
	w.exec(`UPDATE freight SET tonnes = $2, event_id = (SELECT event_id FROM border WHERE region = 'eastern-poland') WHERE id = $1`, id, tonnes)
	must(w.t, w.Dispatch(w.t.Context(), company, Order{TruckID: truck, FreightID: id}, key(k)))
}

func (w *world) until1(at int64) {
	w.t.Helper()
	w.clock.advance(time.UnixMilli(at).Sub(w.clock.now()))
	w.due()
}

func TestABorderWaitsForItsMap(t *testing.T) {
	w, newMap := atBorder(t)
	for range 3 {
		w.clock.advance(day)
		w.due()
		must(t, w.followMap(t.Context()))
	}
	b := w.border(w.ours)
	if b.State != borderWaits || b.GoalTonnes != 0 || b.StartsAt != nil || b.OpensAt != nil || b.Sign != nil || len(b.Cities) != 11 || len(b.Line) < 50 || len(w.newsNow()) != 0 {
		t.Errorf("without the new map: %+v", b)
	}
	for name, err := range map[string]error{
		"start": w.StartBorder(t.Context(), eastern, nil), "open": w.OpenBorder(t.Context(), eastern, nil), "goal": w.SetBorderGoal(t.Context(), eastern, 100, nil),
	} {
		if !errors.Is(err, ErrBorderNoMap) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if s := w.MapState(); !*s.IsOld || len(s.NotOpen) != len(sinceEastern()) {
		t.Errorf("map = %+v, and the server has to say that it is old", s)
	}
	newMap()
	must(t, w.followMap(t.Context()))
	if b = w.border(w.ours); b.State != borderSoon || b.GoalTonnes != 150 || b.OpenedAt != nil {
		t.Errorf("with the new map: %+v", b)
	}
	w.wantNews(story.Border.Soon, story.PartsOfTheMap[eastern].Before)
	must(t, w.followMap(t.Context()))
	if n := w.count(`SELECT count(*) FROM world_event WHERE kind = 'border'`); n != 1 || w.count(`SELECT count(*) FROM route_cache WHERE from_city = 'warsaw'`) != 0 {
		t.Errorf("%d events", n)
	}
}

// As long as the border is closed, nothing in the game knows the cities behind it.
func TestNobodyGetsBehindAClosedBorder(t *testing.T) {
	w, newMap := atBorder(t)
	newMap()
	must(t, w.followMap(t.Context()))
	ctx := t.Context()
	later := sinceEastern()
	for _, id := range w.openCities() {
		if slices.Contains(later, id) {
			t.Errorf("%s is open", id)
		}
	}
	_, estimate := w.FreeSites(ctx, "warsaw")
	_, yard := w.BuyYard(ctx, w.ours, "warsaw", "", key(1))
	_, load := w.roadFor(ctx, NewFreight{From: "prague", To: "warsaw", Cargo: "steel"})
	for what, err := range map[string]error{
		"company": w.FoundCompany(ctx, "Early", "warsaw", nil), "empty trip": w.Dispatch(ctx, w.ours, Order{TruckID: 1, To: "warsaw"}, key(2)), "yard": yard, "sites": estimate, "load": load,
		"move": w.MoveTruck(ctx, 1, "warsaw", "", nil), "stop": w.StartClosure(ctx, "burst_pipe", "warsaw", 5, nil),
	} {
		if !errors.Is(err, ErrBorder) {
			t.Errorf("%s: %v", what, err)
		}
	}
	if ports := w.riverPorts(); !slices.Contains(ports, "wroclaw") || slices.Contains(ports, "warsaw") || slices.Contains(ports, "bydgoszcz") {
		t.Errorf("ports = %v", ports)
	}
	for city := range w.atlas {
		if others := w.othersOf(city); slices.ContainsFunc(others, w.isBehind) {
			t.Errorf("others of %s = %v", city, others)
		}
	}
	for _, r := range w.regionsNow() {
		if slices.ContainsFunc(r.Cities, w.isBehind) || r.ID == "mazovia" {
			t.Errorf("region %+v", r)
		}
	}
	if o := w.outside(); len(o.Regions) != len(w.regionsNow()) || o.Regions[0].Today.Sky == "" {
		t.Errorf("weather = %+v", o.Regions)
	}
	for _, x := range w.trailerOffers() {
		for _, c := range x.Cargo {
			if slices.ContainsFunc(c.Cities, w.isBehind) {
				t.Errorf("%s in %v", c.ID, c.Cities)
			}
		}
	}
	fuel := w.FuelToday()
	if _, ok := fuel.Cities["warsaw"]; ok || w.price("fuelPoland").Value != sim.FuelInPolandBefore || w.betweenBreakdowns() != sim.BetweenBreakdownsBefore || w.lookAfterNow() != time.Hour {
		t.Errorf("an old world has the new numbers already: %+v", w.price("fuelPoland"))
	}
	if n := len(w.stopsForTrucks()); n != len(forTrucks())-1604-826 { // in Poland and in Finland
		t.Errorf("chance can close %d stops", n)
	}
	for id := range fuel.Stations {
		if stops.Later()[id] != "" {
			t.Fatalf("fuel at %s", id)
		}
	}
	for range 200 {
		if home := w.homeOf("katowice", nil); w.isBehind(home) {
			t.Fatalf("somebody lives in %s", home)
		}
		must(t, pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { _, err := w.putAd(ctx, tx, sim.SellerRules[0]); return err }))
	}
	if n := w.count(`SELECT count(*) FROM used_ad WHERE city_id = ANY (ARRAY['` + strings.Join(later, "', '") + `'])`); n != 0 {
		t.Errorf("%d used trucks behind the border", n)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'market_tick' AND done_at IS NULL`); n != len(w.atlas)-5 {
		t.Errorf("%d markets, want those of %d cities", n, len(w.atlas)-5)
	}
}

func TestCompaniesOpenABorderTogether(t *testing.T) {
	w, newMap := atBorder(t)
	newMap()
	must(t, w.followMap(t.Context()))
	w.until1(*w.border(w.ours).StartsAt)
	b := w.border(w.ours)
	if b.State != borderBuilds || *b.OpensAt != w.clock.now().Add(sim.BorderDays*day/4).UnixMilli() {
		t.Fatalf("border = %+v", b)
	}
	w.wantNews(story.Border.Begins, story.PartsOfTheMap[eastern].Before)
	// Every old city has loads for it at once, on top of all others.
	offers, err := w.Market(t.Context(), w.ours)
	must(t, err)
	list := forBorder(offers)
	if len(list) < 1 || len(list) > sim.BorderLoads || w.count(`SELECT count(DISTINCT from_city) FROM freight WHERE event_id IS NOT NULL`) != len(w.atlas)-5 {
		t.Errorf("loads = %+v", list)
	}
	for _, f := range list {
		if !slices.Contains(b.Towns, f.To) || f.Trailer == nil || *f.Trailer != sim.Curtain || f.TooHeavy > 0 || f.RouteID == nil {
			t.Errorf("load = %+v", f)
		}
	}
	w.quiet()
	w.exec(`UPDATE world_event SET goal = 60 WHERE kind = 'border'`)

	w.material(w.ours, 1, 24, 10)
	w.arrive()
	if b = w.border(w.ours); b.Tonnes != 24 || b.OwnTonnes != 24 || b.State != borderBuilds || w.border(w.rival).OwnTonnes != 0 || !slices.Equal(b.Helpers, []Helper{{"Ours", 24}}) {
		t.Errorf("after the first load: %+v", b)
	}
	w.start(w.db) // in the middle
	w.router = lateMap{fakeRouter{drive: drive}, new(sync.Mutex), new(true), w.atlas}
	must(t, w.followMap(t.Context()))
	if again := w.border(w.ours); again.Tonnes != 24 || *again.OpensAt != *b.OpensAt || w.count(`SELECT count(*) FROM world_event WHERE kind = 'border'`) != 1 {
		t.Errorf("after a restart: %+v", again)
	}

	// The last two loads come at the same moment, and two servers look at them. A third one is
	// still on the road when the border opens.
	second, third := w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague")
	w.park(1, "prague")
	w.exec(`UPDATE driver SET hours = '{"extensionsLeft": 2}', hours_at = $1, ready_at = $1`, w.clock.now())
	w.material(w.ours, 1, 20, 11)
	w.material(w.ours, second, 21, 12)
	w.exec(`UPDATE route_cache SET drive_ms = drive_ms + 3600000 WHERE from_city = 'prague' AND to_city = 'katowice'`)
	w.material(w.ours, third, 22, 13)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	w.clock.advance(time.UnixMilli(w.vehicle(second).Trip.ArrivesAt).Sub(w.clock.now()))
	var wait sync.WaitGroup
	for _, g := range []*Game{w.Game, other} {
		wait.Go(func() {
			if _, err := g.ProcessDue(t.Context()); err != nil {
				t.Error(err)
			}
		})
	}
	wait.Wait()
	w.due()
	b = w.border(w.ours)
	if b.State != borderIsOpen || b.OpenedAt == nil || b.OpensAt != nil || b.Tonnes != 65 || b.Sign == nil || !slices.Equal(b.Sign.Companies, []string{"Ours"}) || b.Sign.Text != story.Border.Sign ||
		b.Sign.Title != "Welcome to middle and eastern Poland" {
		t.Fatalf("after enough: %+v %+v", b, b.Sign)
	}
	w.wantNews(story.Border.Opened, story.PartsOfTheMap[eastern].OnTheDay)
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) + w.count(`SELECT count(*) FROM news`) - 2; n != 0 {
		t.Errorf("%d events failed, or the news tell it twice", n)
	}
	// The load that comes later is paid as promised, and its company counts, too.
	cash := w.cash()
	w.clock.advance(time.UnixMilli(w.vehicle(third).Trip.ArrivesAt).Sub(w.clock.now()))
	w.due()
	if b = w.border(w.ours); b.Tonnes != 87 || w.cash() <= cash || w.count(`SELECT count(*) FROM border WHERE region = 'eastern-poland' AND opened_at IS NULL`) != 0 {
		t.Errorf("after the last load: %+v", b)
	}
	w.wantBooksInOrder()
	w.wantOpened()
}

// wantOpened checks that the new cities live.
func (w *world) wantOpened() {
	w.t.Helper()
	ctx := w.t.Context()
	must(w.t, w.followMap(ctx)) // also if another server has opened it
	w.clock.advance(marketInterval)
	w.due()
	if n := len(w.openCities()); n != len(w.atlas) || slices.ContainsFunc(w.citiesBehind(), func(id string) bool { return landOf(id) == "" }) || !slices.Contains(w.riverPorts(), "warsaw") {
		w.t.Errorf("%d cities are open", n)
	}
	for _, city := range []string{"warsaw", "lublin", "krakow", "gdansk", "bydgoszcz"} {
		if n := w.open(city); n < 1 {
			w.t.Errorf("%s has %d loads", city, n)
		}
	}
	if n := w.count(`SELECT count(*) FROM weather WHERE region = 'mazovia'`); n < 3 || w.price("fuelPoland").Value != sim.FuelCountries["PL"] || w.betweenBreakdowns() != sim.BetweenBreakdowns() || w.lookAfterNow() != lookAfter {
		w.t.Errorf("%d days of weather, and fuel %+v", n, w.price("fuelPoland"))
	}
	w.park(1, "prague")
	must(w.t, w.Dispatch(ctx, w.ours, Order{TruckID: 1, To: "warsaw"}, key(99)))
	w.arrive()
	if k := w.truck(); k.CityID == nil || *k.CityID != "warsaw" {
		w.t.Errorf("truck = %+v", k)
	}
	w.found("Later", "krakow")
}

func TestABorderOpensByItself(t *testing.T) {
	w, newMap := atBorder(t)
	newMap()
	must(t, w.followMap(t.Context()))
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`)
	b := w.border(w.ours)
	if real := time.UnixMilli(*b.OpensAt).Sub(time.UnixMilli(*b.StartsAt)); real != 7*24*time.Hour {
		t.Errorf("it opens after %v", real)
	}
	w.until1(*b.OpensAt - 1)
	if b = w.border(w.ours); b.State != borderBuilds {
		t.Fatalf("a moment before: %+v", b)
	}
	w.until1(*b.OpensAt)
	if b = w.border(w.ours); b.State != borderIsOpen || b.Tonnes != 0 || b.Sign.Text != story.Border.SignAlone || b.Sign.Companies == nil || len(b.Sign.Companies) != 0 {
		t.Fatalf("after seven days: %+v %+v", b, b.Sign)
	}
	w.wantNews(story.Border.OpenedAlone, story.PartsOfTheMap[eastern].OnTheDay)
	w.wantOpened()
}

func TestAdminAtABorder(t *testing.T) {
	w, newMap := atBorder(t)
	newMap()
	must(t, w.followMap(t.Context()))
	ctx := t.Context()
	var log []BorderForAdmin
	note := func(_ pgx.Tx, before, after BorderForAdmin) error { log = append(log, before, after); return nil }
	if err := w.StartBorder(ctx, "atlantis", note); !errors.Is(err, ErrNoBorder) {
		t.Errorf("another border: %v", err)
	}
	must(t, w.StartBorder(ctx, eastern, note))
	w.due()
	if b := w.border(w.ours); b.State != borderBuilds || w.count(`SELECT count(*) FROM freight WHERE event_id IS NOT NULL`) == 0 {
		t.Errorf("started: %+v", b)
	}
	w.wantNews(story.Border.Begins, story.PartsOfTheMap[eastern].Before)
	if err := w.StartBorder(ctx, eastern, note); !errors.Is(err, ErrBorderRuns) {
		t.Errorf("twice: %v", err)
	}
	w.quiet()
	must(t, w.SetBorderGoal(ctx, eastern, 500, note))
	w.material(w.ours, 1, 24, 10)
	w.arrive()
	if b := w.border(w.ours); b.GoalTonnes != 500 || b.Tonnes != 24 || b.State != borderBuilds {
		t.Errorf("with a larger goal: %+v", b)
	}
	var invalid Invalid
	if err := w.SetBorderGoal(ctx, eastern, 0, note); !errors.As(err, &invalid) {
		t.Errorf("no goal: %v", err)
	}
	must(t, w.SetBorderGoal(ctx, eastern, 20, note)) // that is there already
	w.due()
	if b := w.border(w.ours); b.State != borderIsOpen || len(b.Sign.Companies) != 1 {
		t.Errorf("with a smaller goal: %+v", b)
	}
	if err := w.OpenBorder(ctx, eastern, note); !errors.Is(err, ErrBorderOpen) {
		t.Errorf("open twice: %v", err)
	}
	if len(log) != 6 || *log[2].GoalTonnes != 150 || *log[3].GoalTonnes != 500 || *log[5].GoalTonnes != 20 || *log[5].OpensAt != w.clock.now().UnixMilli() {
		t.Errorf("log = %+v", log)
	}
	w.wantOpened()
}

func TestAdminOpensABorderAtOnce(t *testing.T) {
	w, newMap := atBorder(t)
	newMap()
	if err := w.OpenBorder(t.Context(), eastern, nil); !errors.Is(err, ErrBorderNoMap) {
		t.Errorf("before the server has looked at the map: %v", err)
	}
	must(t, w.followMap(t.Context()))
	must(t, w.OpenBorder(t.Context(), eastern, func(pgx.Tx, BorderForAdmin, BorderForAdmin) error { return nil }))
	w.due()
	if b := w.border(w.ours); b.State != borderIsOpen {
		t.Errorf("border = %+v", b)
	}
	w.wantNews(story.Border.OpenedAlone, story.PartsOfTheMap[eastern].OnTheDay)
	w.wantOpened()
}

// Level 2 of the workshop brings more since the rest of Poland came. An old world goes on with the
// bills and the estimate of version 0.20.1 until its border opens. A bill that is written already
// stays.
func TestTheWorkshopBringsMoreAfterTheOpening(t *testing.T) {
	w, newMap := atBorder(t)
	w.stands(1, sim.Workshop, 2)
	says := func(when string, earns sim.Money, paysBack int) {
		t.Helper()
		c, err := w.YardCatalogue(t.Context(), w.ours, 0)
		must(t, err)
		if l := c.Buildings[sim.Workshop][1]; l.Does["earns"] != int64(earns) || l.PaysBackDays == nil || *l.PaysBackDays != paysBack {
			t.Errorf("%s, the page says %s", when, asJSON(l))
		}
		if b := w.home().Books; b.Earns != earns {
			t.Errorf("%s, the next bill has %+v", when, b)
		}
	}
	bills := func(when string, want ...int) {
		t.Helper()
		var have []int
		for _, l := range w.lines("yard") {
			have = append(have, l.Parts["yard_income"])
		}
		if !slices.Equal(have, want) {
			t.Errorf("%s, the workshop has earned %v, want %v", when, have, want)
		}
	}
	says("with a closed border", 240*sim.Euro, 350) // it costs 7,500 EUR, and brings 4 times 150 EUR more than level 1 in 28 days
	w.passGame(7 * day)
	bills("with a closed border", 24_000)
	newMap()
	must(t, w.followMap(t.Context()))
	w.passGame(3 * day)
	says("with a border that will open", 240*sim.Euro, 350)
	must(t, w.OpenBorder(t.Context(), eastern, func(pgx.Tx, BorderForAdmin, BorderForAdmin) error { return nil }))
	w.due()
	says("after the opening", 260*sim.Euro, 309)
	w.passGame(4 * day)
	bills("after the opening", 26_000, 24_000)
	w.wantBooksInOrder()
}

func TestANewWorldHasNoBorders(t *testing.T) {
	w := newSmallEarth(t)
	if list, err := w.Borders(t.Context(), 0); err != nil || list == nil || len(list) != 0 || len(w.citiesBehind()) != 0 || w.price("fuelPoland").Value != sim.FuelCountries["PL"] || !slices.Contains(w.openCities(), "warsaw") {
		t.Errorf("borders = %+v, %v", list, err)
	}
	if l := w.yardPrices().of(sim.Workshop, 2); l.Earns != 260*sim.Euro {
		t.Errorf("its workshop earns %d", l.Earns)
	}
	for region, b := range bordersOf {
		i := slices.IndexFunc(growths, func(gr growth) bool { return gr.id == region })
		if i < 0 || b.name == "" || len(b.towns) < townsInTheNews {
			t.Errorf("%s: %+v", region, b)
		}
		for _, id := range b.towns {
			if !slices.ContainsFunc(StartCities, func(c StartCity) bool { return c.ID == id }) || slices.Contains(growths[i].cities, id) {
				t.Errorf("%s is no old city", id)
			}
		}
	}
}

// The same world of version 0.20.1 goes through the opening: once with one company that helps, and
// once with nobody.
func TestAnOldWorldOpensItsBorder(t *testing.T) {
	for _, helps := range []bool{true, false} {
		t.Run(map[bool]string{true: "one company helps", false: "nobody helps"}[helps], func(t *testing.T) {
			t.Parallel()
			w := fromVersion0201(t)
			must(t, w.followMap(t.Context()))
			ctx, b := t.Context(), w.border(w.ours)
			if b.State != borderSoon || b.GoalTonnes != 1_500 { // ten trucks have driven
				t.Fatalf("border = %+v", b)
			}
			w.until1(*b.StartsAt)
			if helps {
				must(t, w.SetBorderGoal(ctx, eastern, 120, func(pgx.Tx, BorderForAdmin, BorderForAdmin) error { return nil }))
			} else {
				w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`) // seven days of 51 markets take long
			}
			keys := 7_000
			for step := 0; w.border(w.ours).State != borderIsOpen; step++ {
				if step > 200 {
					t.Fatalf("it is still closed: %+v", w.border(w.ours))
				}
				if !helps {
					w.clock.advance(4 * time.Hour)
					w.due()
					continue
				}
				w.clock.advance(15 * time.Minute)
				w.due()
				market, err := w.Market(ctx, w.ours)
				must(t, err)
				trucks, err := w.Trucks(ctx, w.ours)
				must(t, err)
				for _, k := range trucks {
					if k.CompanyID != w.ours || k.CityID == nil {
						continue
					}
					i := slices.IndexFunc(forBorder(market), func(f Freight) bool { return f.From == *k.CityID && f.Vehicle == k.Type })
					if i < 0 {
						continue
					}
					keys++
					err := w.Dispatch(ctx, w.ours, Order{TruckID: k.ID, FreightID: forBorder(market)[i].ID}, key(keys))
					if none := new(NoTrailer); err != nil && !errors.Is(err, ErrFreightGone) && !errors.As(err, none) {
						t.Errorf("truck %d: %v", k.ID, err)
					}
				}
			}
			b = w.border(w.ours)
			if helps && (b.Tonnes < 120 || !slices.Equal(b.Sign.Companies, []string{"Ours"})) || !helps && (len(b.Sign.Companies) != 0 || *b.OpenedAt-*b.StartsAt < 7*24*3_600_000) {
				t.Errorf("border = %+v %+v", b, b.Sign)
			}
			w.wantBooksInOrder()
			w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' <> 'warsaw'`)
			if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'market_tick' AND done_at IS NULL`); n != 1 {
				t.Errorf("%d markets in Warsaw", n)
			}
			// Now a road to the new part, as the server learns it.
			if _, err := w.road(ctx, way{w.main("katowice"), w.main("warsaw"), routing.Artic40}); err != nil {
				t.Error(err)
			}
			if n := w.count(`SELECT count(*) FROM weather WHERE region = 'mazovia'`); n == 0 {
				t.Error("no weather in Warsaw")
			}
		})
	}
}

// fromVersion0201 opens the stored world with this version. Its border is closed, and all old roads
// are known.
func fromVersion0201(t *testing.T) *world {
	t.Helper()
	o := world0201(t)
	w := &world{t: t, clock: &fakeClock{t: o.Now.UTC()}, ours: o.Company, rival: o.Lost}
	w.start(o.upgraded(t))
	w.router = &detourRouter{fakeRouter: fakeRouter{drive: drive}}
	var old []string
	w.scan(&old, `SELECT array_agg(id ORDER BY id) FROM city WHERE id <> ALL ($1)`, sinceEastern())
	w.allRoads(old)
	return w
}

func world0201(t *testing.T) oldWorld {
	t.Helper()
	o := readOldWorld(t, "0.20.1")
	o.migrations, o.cities, o.isPlain = 32, 51, true
	return o
}

// The players of the promise below do not stay until the first bill of the yard and the next wage of
// the dispatcher, and never open the list of buildings. So this is for these three, in the same world.
// Version 0.20.1 itself says what is here.
func TestTheYardOfAnOldWorld(t *testing.T) {
	t.Parallel()
	w := fromVersion0201(t)
	c, err := w.YardCatalogue(t.Context(), w.ours, 0)
	must(t, err)
	if is, was := asJSON(c.Buildings[sim.Workshop]), `[{"price":750000,"hours":16,"costs":4000,"does":{"earns":6000,"fewerBreakdowns":50,"minutes":60,"serviceTrucks":1},"paysBackDays":null},`+
		`{"price":750000,"hours":48,"costs":7000,"does":{"earns":24000,"fewerBreakdowns":60,"minutes":45,"serviceTrucks":1},"paysBackDays":350},`+
		`{"price":1200000,"hours":96,"costs":13000,"does":{"earns":38000,"fewerBreakdowns":70,"minutes":30,"serviceTrucks":2},"paysBackDays":1050}]`; is != was {
		t.Errorf("the workshop is %s\ninstead of %s", is, was)
	}
	for range 3 { // the bill comes after 34 and a half hours
		w.clock.advance(12 * time.Hour)
		w.events()
	}
	if list := w.lines("yard"); len(list) != 1 || list[0].At != 1799215200000 || list[0].Parts["yard_income"] != 58_000 || list[0].Parts["yard"] != -16_000 {
		t.Errorf("the bill is %s, and was 58000 and 16000", asJSON(list))
	}
	if list := w.lines("dispatcher"); len(list) != 2 || list[0].At != 1799215200000 || list[0].Amount != -40_000 || list[0].Balance != 30_748_166 {
		t.Errorf("the wage of the dispatcher is %s, and was 40000, with 30748166 in the bank after it", asJSON(list))
	}
}

// happened counts what a world has to have for a promise about everything.
func (w *world) happened(log []string) map[string]int {
	w.t.Helper()
	list := map[string]int{
		"breakdowns":            w.count(`SELECT count(*) FROM incident WHERE kind = 'breakdown'`),
		"jams":                  w.count(`SELECT count(*) FROM trouble WHERE kind <> '` + WeightCheck + `'`),
		"trucks in a jam":       w.count(`SELECT count(*) FROM incident WHERE kind = 'trouble'`),
		"weight checks":         w.count(`SELECT count(*) FROM trouble WHERE kind = '` + WeightCheck + `'`),
		"closed stops":          w.count(`SELECT count(*) FROM closure`),
		"adverts":               w.count(`SELECT count(*) FROM used_ad`),
		"finds":                 w.count(`SELECT count(*) FROM barn_find`),
		"new drivers":           w.count(`SELECT count(*) FROM driver`),
		"loads against drought": w.count(`SELECT count(*) FROM freight f JOIN world_event e ON e.id = f.event_id WHERE e.kind = 'drought'`),
		"later looks":           0,
	}
	for _, line := range log {
		if strings.HasPrefix(line, onlyLooked) {
			list["later looks"]++
		}
	}
	return list
}

// With the limit of today, a truck of an old world that has two next loads can get a third one.
// It is booked, or refused for a reason that is true, and in no case anything about the first two
// changes, except that giving them back costs the fee of the third one, too. Those two have been
// booked before the fee became higher for further loads, so they keep their price.
func TestAThirdLoadInAnOldWorld(t *testing.T) {
	t.Parallel()
	w := fromVersion0201(t)
	var cities []string
	w.scan(&cities, `SELECT array_agg(id ORDER BY id) FROM city WHERE id IN (SELECT from_city FROM freight)`)
	w.allRoads(cities)
	ctx, booked, refused := t.Context(), 0, 0
	// The books of the old version say when a company has paid for giving something back the last
	// time. The rule says what the next load costs then.
	thirdCosts := func(company, load int64) Fees {
		var paid *time.Time
		must(t, w.db.QueryRow(ctx, `SELECT max(at) FROM money_transaction WHERE company_id = $1 AND kind = 'cancel_fee'`, company).Scan(&paid))
		if paid == nil || !paid.Add(24*time.Hour).After(w.clock.now()) {
			return Fees{Loads: []LoadFee{{load, sim.CancelFee, FeeFirst}}}
		}
		return Fees{Loads: []LoadFee{{load, sim.LaterCancelFee, FeeLater}}, FallsAt: new(paid.Add(24 * time.Hour).UnixMilli()), FallsTo: new(sim.CancelFee)}
	}
	for _, company := range []int64{w.ours, w.rival} {
		steps := func(truck int64) []*NextView {
			list, err := w.Trucks(ctx, company, truck)
			must(t, err)
			return list[0].Steps
		}
		all, err := w.Trucks(ctx, company)
		must(t, err)
		for _, k := range all {
			if k.CompanyID != company || len(k.Steps) != 2 {
				continue
			}
			before := asJSON(k.Steps)
			market, err := w.Market(ctx, company)
			must(t, err)
			tried := map[sim.TrailerKind]bool{}
			for _, f := range market {
				kind := sim.TrailerKind("")
				if f.Trailer != nil {
					kind = *f.Trailer
				}
				if f.From != k.AfterNext.To || f.Vehicle != k.Type || tried[kind] || len(steps(k.ID)) > 2 {
					continue
				}
				tried[kind] = true
				err := w.Book(ctx, company, k.ID, f.ID, key(910_000+int(f.ID)))
				now := steps(k.ID)
				var none NoTrailer
				switch {
				case err == nil && len(now) == 3 && now[2].FreightID == f.ID && !now[2].OpensMarket:
					booked++
					for i := range now[:2] {
						third, last := now[i].Fees.Loads[len(now[i].Fees.Loads)-1], len(now[i].Fees.Loads)-1
						if want := thirdCosts(company, f.ID); !equalJSON(Fees{Loads: now[i].Fees.Loads[last:], FallsAt: now[i].FallsAt, FallsTo: now[i].FallsTo}, want) {
							t.Errorf("the third load of truck %d costs %s, want %s", k.ID, asJSON(now[i].Fees), asJSON(want))
						}
						now[i].CancelFee -= third.Fee
						now[i].Fees.Loads, now[i].FallsAt, now[i].FallsTo = now[i].Fees.Loads[:last], nil, nil
					}
				case errors.As(err, &none) && len(now) == 2:
					refused++
					var free int
					must(t, w.db.QueryRow(ctx, `SELECT count(*) FROM trailer r WHERE r.company_id = $1 AND r.kind = $2 AND r.city_id = $3 AND `+freeTrailer, company, kind, f.From).Scan(&free))
					if behind := k.AfterNext.Trailer; free > 0 || none.Kind != kind || behind != nil && behind.Kind == kind {
						t.Errorf("truck %d cannot take load %d because of a trailer (%v), but %d are free, and it has %+v", k.ID, f.ID, err, free, behind)
					}
				default:
					t.Errorf("truck %d takes load %d: %v, and has %d steps", k.ID, f.ID, err, len(now))
				}
				if after := asJSON(now[:2]); after != before {
					t.Errorf("truck %d has other next loads after load %d (%v):\n%s\ninstead of\n%s", k.ID, f.ID, err, after, before)
				}
			}
			if len(steps(k.ID)) == 3 {
				for _, f := range market {
					if f.From == k.AfterNext.To && f.Vehicle == k.Type {
						if err := w.Book(ctx, company, k.ID, f.ID, key(920_000+int(k.ID))); err == nil || err.Error() != "the vehicle already has three next loads, cancel one first" {
							t.Errorf("a fourth load for truck %d: %v", k.ID, err)
						}
						break
					}
				}
			}
		}
	}
	t.Logf("%d third loads were booked, and %d refused because of the trailer", booked, refused)
	if booked < 3 || refused < 1 {
		t.Error("this world has too few of them")
	}
}

// The most important promise: an old world does not notice the new cities as long as their border
// is closed. Two companies play the same in version 0.20.1 and in this one, with markets, weather
// and all luck, while the cities send for material. Afterwards, all tables are the same. How the
// world was made is in testdata/make-world-0.20.1.txt. The order of texts and the time zone of the
// database are the same on every computer, because the ids of the roads and all luck follow from
// them: in Czech, chemnitz comes after cottbus.
//
// In that time, there are 2 breakdowns, 48 jams, 26 weight checks, 87 closed stops, 4 adverts, 2 finds,
// 36 loads against a drought and 18 new drivers, and 3 times somebody stops too soon. See
// .github/mistakes.sh for the mistakes that this test has to notice.
func TestAClosedBorderChangesNothing(t *testing.T) { oldWorldStaysTheSame(t, LinesOff, LinesOff) }

// The same is true for a world that had own trains and planes for a moment, and for one that has them:
// its markets, vans, weather and everything else go on as if there were no airports.
func TestTrainsAndPlanesDisturbNobody(t *testing.T) {
	t.Run("once on and off again", func(t *testing.T) { oldWorldStaysTheSame(t, LinesOn, LinesOff) })
	t.Run("on", func(t *testing.T) { oldWorldStaysTheSame(t, LinesOn, LinesOn) })
}

// hasLines switches trains, planes and boats on, lets the first orders come, and then starts the server again
// with another switch.
func (w *world) hasLines(first, then LinesMode) {
	w.t.Helper()
	if first == LinesOff {
		return
	}
	ctx := w.t.Context()
	world, err := w.World(ctx)
	must(w.t, err)
	must(w.t, w.openLines(ctx, first))
	w.vanRoads()
	for _, l := range w.openNow() {
		for _, stop := range l.stops {
			must(w.t, pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { _, err := w.bringLineOffers(ctx, tx, lineOffersPayload{l.id, stop}); return err }))
		}
	}
	want, airports := 0, 0
	for _, l := range w.openNow() {
		want += 2 * l.kind.Orders.Open
	}
	for _, l := range w.Game.lines { // also those behind a closed border, whose cities are on the map, too
		airports += len(l.own)
	}
	if n := w.count(`SELECT count(*) FROM line_order`); n != want || w.count(`SELECT count(*) FROM place WHERE kind = 'airport'`) != airports {
		w.t.Errorf("there are %d orders, want %d, or the airports are not %d", n, want, airports)
	}
	router := w.router
	g, err := New(ctx, w.db, router, Config{Now: w.clock.now, Lines: then})
	must(w.t, err)
	w.Game = g
	if w.HasLines() != (then != LinesOff) || w.atlas.cityOf("prague-airport") != "prague" {
		w.t.Error("the switch does not work")
	}
	again, err := w.World(ctx)
	must(w.t, err)
	if asJSON(again) != asJSON(world) {
		w.t.Error("everybody sees the airports as places of the world")
	}
}

func oldWorldStaysTheSame(t *testing.T, first, then LinesMode) {
	t.Parallel()
	o, w := world0201(t), fromVersion0201(t)
	// New rows must not take the numbers of others.
	w.exec(`CREATE FUNCTION no_number() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
		PERFORM setval(pg_get_serial_sequence(TG_TABLE_NAME, 'id'), NEW.id, false); NEW.id := 1000000 + nextval('new_rows'); RETURN NEW; END $$`) // see idsForBorder
	w.exec(`CREATE SEQUENCE new_rows`)
	w.exec(`ALTER TABLE freight ALTER COLUMN id SET GENERATED BY DEFAULT`)
	w.exec(`ALTER TABLE game_event ALTER COLUMN id SET GENERATED BY DEFAULT`)
	w.exec(`ALTER TABLE world_event ALTER COLUMN id SET GENERATED BY DEFAULT`)
	w.exec(`CREATE TRIGGER a BEFORE INSERT ON world_event FOR EACH ROW WHEN (NEW.kind = 'border') EXECUTE FUNCTION no_number()`)
	w.exec(`CREATE TRIGGER a BEFORE INSERT ON freight FOR EACH ROW WHEN (NEW.event_id > 1000000) EXECUTE FUNCTION no_number()`)
	w.exec(`CREATE TRIGGER a BEFORE INSERT ON game_event FOR EACH ROW WHEN (NEW.kind = 'border_step' OR NEW.kind LIKE 'line%') EXECUTE FUNCTION no_number()`)
	w.exec(`ALTER TABLE route_cache ALTER COLUMN id SET GENERATED BY DEFAULT`)
	w.exec(`CREATE TRIGGER a BEFORE INSERT ON route_cache FOR EACH ROW WHEN (NEW.from_place LIKE '%-airport' OR NEW.to_place LIKE '%-airport') EXECUTE FUNCTION no_number()`)
	w.hasLines(first, then)
	later := sinceEastern()
	must(t, w.followMap(t.Context()))
	must(t, w.StartBorder(t.Context(), eastern, func(pgx.Tx, BorderForAdmin, BorderForAdmin) error { return nil }))
	w.sameLuck()
	w.LearnRoads(t.Context())
	w.nextLoads, w.laterFee = 2, sim.CancelFee // as in that version, see TestAThirdLoadInAnOldWorld and TestOldLoadsKeepTheirFee
	before := w.happened(nil)
	log := w.plays(90, 2)
	happened := w.happened(log)
	for name, n := range happened {
		if happened[name] -= before[name]; n == before[name] {
			t.Errorf("this world is too short, without any %s", name)
		}
	}
	t.Log("in this world:", happened)
	if n := w.count(`SELECT count(*) FROM freight WHERE event_id > 1000000`); w.border(w.ours).State != borderBuilds || n < 40 {
		t.Errorf("the cities have to send for material, and there are %d loads for the border", n)
	}
	if asJSON(log) != o.Log {
		var old []string
		must(t, json.Unmarshal([]byte(o.Log), &old))
		different := []string{}
		at := func(list []string, i int) string {
			if i < len(list) {
				return strconv.Quote(list[i])
			}
			return "nothing"
		}
		for i := range max(len(log), len(old)) {
			if a, b := at(log, i), at(old, i); a != b {
				different = append(different, fmt.Sprintf("%d: %s instead of %s", i, a, b))
			}
		}
		t.Errorf("the players have done something else, %d of %d answers are different:\n%s", len(different), len(old), strings.Join(different, "\n"))
	}
	// One question more changes all later answers, but perhaps none that the players of these days notice: only 3 are
	// about worn parts. Version 0.20.1 itself says how many there are, with the same test.
	if asked, want := w.asked(), [5]int{31_098, 42, 3, 117, 43}; asked != want {
		t.Errorf("this version has asked its luck %v times, and not %v", asked, want)
	}
	in := "('" + strings.Join(later, "', '") + "')"
	got := w.inTables(o.After2, map[string]string{
		"city": "id NOT IN " + in, "place": "city_id NOT IN " + in + " AND kind <> 'airport'", "route_cache": "id < 1000000", "city_character": "city_id NOT IN " + in,
		"freight": "id < 1000000", "game_event": "kind <> 'border_step' AND kind NOT LIKE 'line%'", "world_event": "kind <> 'border'", "news": "false",
	})
	different := 0
	for _, name := range slices.Sorted(maps.Keys(o.After2)) {
		if want, x := o.After2[name], got[name]; x.Hash != want.Hash {
			different++
			t.Errorf("%s has %d rows, and had %d, or they are different", name, x.Rows, want.Rows)
		}
	}
	if t.Logf("%d answers and %d tables were compared", len(log), len(o.After2)); different > 0 {
		t.Errorf("%d of %d tables are different", different, len(o.After2))
	}
	w.savesLines(got)
	_ = testdb.SmallMap
}
