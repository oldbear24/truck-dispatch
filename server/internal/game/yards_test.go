package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What some levels cost, and earn with a bill. The numbers in sim are for tuning.
func price(k sim.BuildingKind, level int) sim.Money { return k.Level(level).Price }
func earns(k sim.BuildingKind, level int) sim.Money { return k.Level(level).Earns }
func costs(k sim.BuildingKind, level int) sim.Money { return k.Level(level).Costs }

// home returns the first yard of our company.
// These four do something in a yard with the price of now, like a page that was loaded a
// moment ago. For another price, there are the same ones of the game.

func (w *world) Build(ctx context.Context, companyID, yardID int64, plot int, kind sim.BuildingKind, key string) error {
	w.t.Helper()
	level := 1
	if b := w.yardOf(companyID, yardID).on(plot); b != nil {
		level = b.Level + 1
	}
	var price sim.Money
	if slices.Contains(sim.BuildingKinds, kind) && level <= len(kind.Levels()) {
		price = w.yardPrices().price(kind.Level(level).Price)
	}
	return w.Game.Build(ctx, companyID, yardID, plot, kind, price, key)
}

func (w *world) GrowYard(ctx context.Context, companyID, yardID int64, key string) error {
	w.t.Helper()
	var price sim.Money
	if grow := w.yardOf(companyID, yardID).terms().Grow; grow != nil {
		price = w.yardPrices().price(grow.Price)
	}
	return w.Game.GrowYard(ctx, companyID, yardID, price, key)
}

func (w *world) BuyYard(ctx context.Context, companyID int64, city, site, key string) (int64, error) {
	return w.Game.BuyYard(ctx, companyID, city, site, w.yardPrices().price(sim.YardLand), key)
}

func (w *world) MoveYard(ctx context.Context, companyID, yardID int64, site, key string) error {
	w.t.Helper()
	return w.Game.MoveYard(ctx, companyID, yardID, site, w.movePrice(w.yardOf(companyID, yardID)), key)
}

// yardOf returns a yard of a company, or an empty one if it has no such yard.
func (w *world) yardOf(companyID, yardID int64) *yard {
	w.t.Helper()
	list, err := yardsOf(w.t.Context(), w.db, companyID)
	must(w.t, err)
	for _, y := range list {
		if y.id == yardID {
			return y
		}
	}
	return &yard{size: sim.SmallYard}
}

func (w *world) home() YardView {
	w.t.Helper()
	list, err := w.Yards(w.t.Context(), w.ours)
	must(w.t, err)
	return list[0]
}

func (w *world) yardIn(city string) YardView {
	w.t.Helper()
	list, err := w.Yards(w.t.Context(), w.ours)
	must(w.t, err)
	i := slices.IndexFunc(list, func(y YardView) bool { return y.City == city })
	if i < 0 {
		w.t.Fatalf("no yard in %s: %+v", city, list)
	}
	return list[i]
}

// passGame lets some game time pass, and handles what happens meanwhile.
func (w *world) passGame(d time.Duration) {
	w.t.Helper()
	w.clock.advance(d / 4)
	w.events()
}

// stands puts a finished building into the yard at home, and pays nothing for it.
func (w *world) stands(plot int, kind sim.BuildingKind, level int) {
	w.t.Helper()
	w.standsIn(w.home().ID, plot, kind, level)
}

func (w *world) standsIn(yardID int64, plot int, kind sim.BuildingKind, level int) {
	w.t.Helper()
	paid := sim.Money(0)
	for _, l := range kind.Levels()[:level-1] {
		paid += l.Price
	}
	now := w.clock.now()
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		must(w.t, lockYards(w.t.Context(), tx, w.ours))
		yards, err := yardsOf(w.t.Context(), tx, w.ours)
		must(w.t, err)
		return w.countYards(w.t.Context(), tx, w.ours, yards, now)
	}))
	w.exec(`INSERT INTO building (yard_id, plot, kind, level, paid, site_since, site_until, site_paid) VALUES ($1, $2, $3, $4, $5, $6, $6, $7)
		ON CONFLICT (yard_id, plot) DO UPDATE SET level = excluded.level, paid = excluded.paid, site_since = excluded.site_since, site_until = excluded.site_until, site_paid = excluded.site_paid`,
		yardID, plot, kind, level-1, int64(paid), now, int64(kind.Level(level).Price))
	must(w.t, pgx.BeginFunc(w.t.Context(), w.db, func(tx pgx.Tx) error {
		_, err := w.finishInYard(w.t.Context(), tx, yardReadyPayload{yardID, plot, now.UnixMilli()})
		return err
	}))
	w.events()
}

func TestEverybodyHasAYard(t *testing.T) {
	w := newWorld(t)
	data, err := json.Marshal(w.home())
	must(t, err)
	site, err := json.Marshal(w.home().Site)
	must(t, err)
	if want := `{"id":1,"city":"prague","size":"small","isHome":true,"site":` + string(site) + `,"movePrice":0,"growsSince":null,"growsUntil":null,"isAsleep":false,"look":{},"owned":{},` +
		`"plots":[{"plot":1,"kind":null,"level":0,"site":null,"back":null,"guests":null},{"plot":2,"kind":null,"level":0,"site":null,"back":null,"guests":null},{"plot":3,"kind":null,"level":0,"site":null,"back":null,"guests":null}],` +
		`"fuel":null,"books":{"earns":0,"costs":0,"nextAt":0},"back":null}`; string(data) != want {
		t.Errorf("yard = %s\nwant   %s", data, want)
	}
	if list, err := w.Yards(t.Context(), 999); err != nil || list == nil || len(list) != 0 {
		t.Errorf("a company that does not exist has %+v, %v", list, err)
	}
	w.passGame(100 * day)
	if n := w.count(`SELECT count(*) FROM game_event WHERE kind LIKE 'yard%'`) + w.count(`SELECT count(*) FROM yard_books`) + len(w.lines("yard")); n != 0 {
		t.Errorf("%d things happen in a yard in which nothing is built", n)
	}
}

func TestBuildSomething(t *testing.T) {
	w := newWorld(t)
	w.earn(90_000 * sim.Euro) // 100,000 now
	y := w.home().ID
	build := func(plot int, kind sim.BuildingKind, k int) error {
		return w.Build(t.Context(), w.ours, y, plot, kind, key(k))
	}
	for range 2 { // a double click
		must(t, build(2, sim.Depot, 1))
	}
	p := w.home().Plots[1]
	if p.Kind == nil || *p.Kind != sim.Depot || p.Level != 0 || p.Site == nil || p.Site.Level != 1 || p.Site.EndsAt-p.Site.StartedAt != (4*time.Hour).Milliseconds() || p.Site.StartedAt != w.clock.now().UnixMilli() {
		t.Fatalf("plot = %+v, %+v", p, p.Site)
	}
	if line := w.lines("building"); len(line) != 1 || line[0].Amount != -price(sim.Depot, 1) || *line[0].Yard != "prague" || *line[0].What != "Warehouse, level 1" || line[0].Parts["property"] != -int(price(sim.Depot, 1)) {
		t.Errorf("statement = %+v", line)
	}
	for name, tc := range map[string]struct {
		err  error
		want error
	}{
		"while the workers are there":  {build(2, sim.Depot, 2), ErrSiteThere},
		"somewhere else at that time":  {build(1, sim.Wash, 3), ErrWorkersBusy},
		"on the same plot":             {build(2, sim.Wash, 4), ErrPlotTaken},
		"a second one":                 {build(1, sim.Depot, 5), ErrOnlySome},
		"where no plot is":             {build(4, sim.Wash, 6), errNoSuchPlot},
		"below the first plot":         {build(0, sim.Wash, 7), errNoSuchPlot},
		"a castle":                     {build(1, "castle", 8), errWhatBuilding},
		"in the yard of somebody else": {w.Build(t.Context(), w.rival, y, 1, sim.Wash, key(9)), ErrNotFound},
		"with the key of another":      {w.Build(t.Context(), w.rival, 2, 1, sim.Wash, key(1)), ErrKeyUsed},
		"with a key for another plot":  {build(1, sim.Depot, 1), ErrKeyUsed},
	} {
		if !errors.Is(tc.err, tc.want) {
			t.Errorf("building %s: %v, want %v", name, tc.err, tc.want)
		}
	}
	w.passGame(16*time.Hour - 4*time.Second)
	if p := w.home().Plots[1]; p.Level != 0 {
		t.Error("it is ready too early")
	}
	w.passGame(4 * time.Second)
	if p := w.home().Plots[1]; p.Level != 1 || p.Site != nil {
		t.Errorf("plot = %+v, want a building", p)
	}

	// A higher level, while the old one works on.
	must(t, build(2, sim.Depot, 10))
	if p := w.home().Plots[1]; p.Level != 1 || p.Site == nil || p.Site.Level != 2 || p.Site.EndsAt-p.Site.StartedAt != (12*time.Hour).Milliseconds() {
		t.Errorf("plot = %+v, want level 1 and work on level 2", p)
	}
	w.passGame(48 * time.Hour)
	if p := w.home().Plots[1]; p.Level != 2 || p.Site != nil {
		t.Errorf("plot = %+v, want level 2", p)
	}
	if err := build(2, sim.Depot, 11); !errors.Is(err, ErrSmallYard) {
		t.Errorf("level 3 in a small yard: %v", err)
	}
	if got, want := w.cash(), 100_000*sim.Euro-price(sim.Depot, 1)-price(sim.Depot, 2); got != want {
		t.Errorf("balance = %d, want %d", got, want)
	}
	must(t, build(1, sim.Workshop, 12))
	w.passGame(16 * time.Hour)
	w.earn(price(sim.FuelStation, 1) - w.cash())
	if err := build(3, sim.FuelStation, 13); err != nil {
		t.Errorf("with exactly enough money: %v", err)
	}
	w.change(changes{"yardPrices": new(int64(400))})
	if err := w.Build(t.Context(), w.rival, 2, 1, sim.Workshop, key(14)); !errors.Is(err, ErrTooExpensive) {
		t.Errorf("with 10,000 EUR for 20,000: %v", err)
	}
	if n := w.count(`SELECT count(*) FROM building WHERE yard_id = 2`); n != 0 {
		t.Error("it stands there without money")
	}
	w.wantBooksInOrder()
}

// How much comes back, to the cent, when the player changes his mind.
func TestStopAndTearDown(t *testing.T) {
	w := newWorld(t)
	w.earn(190_000 * sim.Euro)
	y, k := w.home().ID, 0
	next := func() string { k++; return key(k) }
	stop := func(plot int, key string) sim.Money {
		t.Helper()
		back, err := w.StopBuilding(t.Context(), w.ours, y, plot, key)
		must(t, err)
		return back
	}
	cash := w.cash()
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Office, next()))
	w.clock.advance(10 * time.Minute)
	if back := stop(1, next()); back != price(sim.Office, 1) || w.cash() != cash || w.home().Plots[0].Kind != nil {
		t.Errorf("after ten minutes, %d came back and the balance is %d of %d", back, w.cash(), cash)
	}
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Office, next()))
	w.clock.advance(10*time.Minute + time.Millisecond)
	again := next()
	for range 2 {
		if back := stop(1, again); back != price(sim.Office, 1)/2 || w.cash() != cash-price(sim.Office, 1)/2 {
			t.Errorf("later, %d came back and the balance is %d of %d", back, w.cash(), cash)
		}
	}
	if _, err := w.StopBuilding(t.Context(), w.ours, y, 1, next()); !errors.Is(err, ErrNoSite) {
		t.Errorf("stopping nothing: %v", err)
	}
	w.passGame(3 * day) // its event finds nothing
	if w.home().Plots[0].Kind != nil {
		t.Error("a building that was stopped is ready")
	}

	// The old level stays.
	w.stands(1, sim.Office, 1)
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Office, next()))
	if _, err := w.TearDown(t.Context(), w.ours, y, 1, next()); !errors.Is(err, ErrStopFirst) {
		t.Errorf("tearing it down with the workers in it: %v", err)
	}
	stop(1, next())
	if p := w.home().Plots[0]; p.Level != 1 || p.Site != nil {
		t.Errorf("plot = %+v, want level 1", p)
	}
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Office, next()))
	w.clock.advance(12 * time.Hour) // ready, but the server has not seen it yet
	if _, err := w.StopBuilding(t.Context(), w.ours, y, 1, next()); !errors.Is(err, ErrNoSite) {
		t.Errorf("stopping what is ready: %v", err)
	}
	w.events()
	cash = w.cash()
	back, err := w.TearDown(t.Context(), w.ours, y, 1, next())
	if want := (price(sim.Office, 1) + price(sim.Office, 2)) * 40 / 100; err != nil || back != want || w.cash() != cash+want || w.home().Plots[0].Kind != nil {
		t.Errorf("tearing down both levels brings %d, %v", back, err)
	}
	if _, err := w.TearDown(t.Context(), w.ours, y, 1, next()); !errors.Is(err, ErrNoBuilding) {
		t.Errorf("tearing down nothing: %v", err)
	}
	line := w.lines("building")[0]
	if line.Amount != back || *line.What != "Office, level 2" {
		t.Errorf("statement = %+v", line)
	}

	// An admin changes the prices. What comes back is a part of what was paid.
	w.change(changes{"yardPrices": new(int64(50))})
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Wash, next()))
	w.passGame(16 * time.Hour)
	w.change(changes{"yardPrices": new(int64(400))})
	if back, err := w.TearDown(t.Context(), w.ours, y, 1, next()); err != nil || back != price(sim.Wash, 1)/2*40/100 {
		t.Errorf("%d, %v came back for half the price", back, err)
	}
	w.wantBooksInOrder()
}

func TestYardsGrow(t *testing.T) {
	w := newWorld(t)
	w.earn(390_000 * sim.Euro)
	y := w.home().ID
	w.stands(3, sim.Wash, 1)
	for range 2 {
		must(t, w.GrowYard(t.Context(), w.ours, y, key(1)))
	}
	if v := w.home(); v.Size != sim.SmallYard || *v.GrowsUntil-*v.GrowsSince != (12*time.Hour).Milliseconds() || w.cash() != 400_000*sim.Euro-sim.SmallYard.Terms().Grow.Price {
		t.Errorf("yard = %+v with %d in the bank", v, w.cash())
	}
	if err := w.GrowYard(t.Context(), w.ours, y, key(2)); !errors.Is(err, ErrYardGrows) {
		t.Errorf("growing twice: %v", err)
	}
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Workshop, key(3))) // meanwhile
	w.passGame(48 * time.Hour)
	v := w.home()
	if v.Size != sim.MediumYard || v.GrowsUntil != nil || len(v.Plots) != 6 || *v.Plots[2].Kind != sim.Wash || *v.Plots[0].Kind != sim.Workshop || v.Plots[0].Level != 1 {
		t.Errorf("yard = %+v", v)
	}
	must(t, w.GrowYard(t.Context(), w.ours, y, key(4)))
	w.passGame(96 * time.Hour)
	if v := w.home(); v.Size != sim.LargeYard || len(v.Plots) != 10 {
		t.Errorf("yard = %+v", v)
	}
	if err := w.GrowYard(t.Context(), w.ours, y, key(5)); !errors.Is(err, ErrLargestYard) {
		t.Errorf("growing the largest one: %v", err)
	}
	must(t, w.Build(t.Context(), w.ours, y, 7, sim.Depot, key(6)))
	must(t, w.Build(t.Context(), w.ours, y, 10, sim.Depot, key(7))) // two at the same time
	if err := w.Build(t.Context(), w.ours, y, 8, sim.Depot, key(8)); !errors.Is(err, ErrWorkersBusy) {
		t.Errorf("a third one: %v", err)
	}
	if list := w.lines("land"); len(list) != 2 || *list[0].What != "Large yard" || list[1].Amount != -sim.SmallYard.Terms().Grow.Price {
		t.Errorf("statement = %+v", list)
	}
	w.wantBooksInOrder()
}

func TestYardInAnotherCity(t *testing.T) {
	w := newWorld(t)
	w.earn(90_000 * sim.Euro)
	buy := func(city string, k int) error { _, err := w.BuyYard(t.Context(), w.ours, city, "", key(k)); return err }
	for city, want := range map[string]error{"hamburg": ErrNeverThere, "prague": ErrHasYard, "atlantis": Invalid("choose a city from the list")} {
		if err := buy(city, 1); !errors.Is(err, want) {
			t.Errorf("in %s: %v, want %v", city, err, want)
		}
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, keyA))
	w.arrive()
	cash := w.cash()
	id, err := w.BuyYard(t.Context(), w.ours, "hamburg", "", key(2))
	must(t, err)
	if again, err := w.BuyYard(t.Context(), w.ours, "hamburg", "", key(2)); err != nil || again != id {
		t.Errorf("the same key gives %d, %v and not %d", again, err, id)
	}
	if err := buy("hamburg", 3); !errors.Is(err, ErrHasYard) {
		t.Errorf("a second one there: %v", err)
	}
	if v := w.yardIn("hamburg"); v.ID != id || v.IsHome || v.Size != sim.SmallYard || w.cash() != cash-sim.YardLand {
		t.Errorf("yard = %+v", v)
	}
	must(t, w.Build(t.Context(), w.ours, id, 1, sim.Wash, key(4)))
	w.passGame(16 * time.Hour)
	must(t, w.Build(t.Context(), w.ours, id, 2, sim.Office, key(5)))
	w.clock.advance(time.Hour)
	cash = w.cash()
	if _, err := w.LeaveYard(t.Context(), w.ours, w.home().ID, key(6)); !errors.Is(err, ErrYardAtHome) {
		t.Errorf("giving up the first one: %v", err)
	}
	want := (sim.YardLand+price(sim.Wash, 1))*40/100 + price(sim.Office, 1)/2 // the office was only a site
	for range 2 {
		if back, err := w.LeaveYard(t.Context(), w.ours, id, key(7)); err != nil || back != want || w.cash() != cash+want {
			t.Errorf("%d, %v came back, and the balance is %d; want %d more", back, err, w.cash(), want)
		}
	}
	if list, err := w.Yards(t.Context(), w.ours); err != nil || len(list) != 1 {
		t.Errorf("yards = %+v, %v", list, err)
	}
	for name, err := range map[string]error{
		"build": w.Build(t.Context(), w.ours, id, 3, sim.Wash, key(8)),
		"grow":  w.GrowYard(t.Context(), w.ours, id, key(9)),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("%s in a yard that was given up: %v", name, err)
		}
	}
	w.passGame(8 * day) // the last bill comes, and then none
	if list := w.lines("yard"); len(list) != 1 || w.count(`SELECT count(*) FROM yard_books`) != 0 {
		t.Errorf("bills = %+v", list)
	}
	must(t, buy("hamburg", 10)) // it can come back
	w.wantBooksInOrder()
}

// To the cent: every building counts from the moment when it is ready until it is gone.
func TestBillOfYards(t *testing.T) {
	w := newWorld(t)
	w.earn(900_000 * sim.Euro)
	y := w.home().ID
	type share struct {
		sim.Money
		hours int64
	}
	part := func(list ...share) (sum sim.Money) { // of a whole bill, for some of its 168 hours
		all := int64(0)
		for _, x := range list {
			all += int64(x.Money) * x.hours
		}
		return sim.Money((2*all + 168) / (2 * 168))
	}
	w.stands(1, sim.Depot, 1)
	if b := w.home().Books; b != (BooksView{earns(sim.Depot, 1), costs(sim.Depot, 1), w.clock.now().Add(paymentEvery).UnixMilli()}) {
		t.Errorf("books = %+v", b)
	}
	w.passGame(3 * day)
	w.stands(2, sim.Workshop, 2)
	if b := w.home().Books; b.Earns != part(share{earns(sim.Depot, 1), 168}, share{earns(sim.Workshop, 2), 96}) || b.Costs != part(share{costs(sim.Depot, 1), 168}, share{costs(sim.Workshop, 2), 96}) {
		t.Errorf("books = %+v", b)
	}
	w.passGame(2 * day)
	if _, err := w.TearDown(t.Context(), w.ours, y, 1, key(1)); err != nil {
		t.Fatal(err)
	}
	if n := len(w.lines("yard")); n != 0 {
		t.Errorf("%d bills already", n)
	}
	before := w.cash()
	w.passGame(2 * day)
	in, out := part(share{earns(sim.Depot, 1), 120}, share{earns(sim.Workshop, 2), 96}), part(share{costs(sim.Depot, 1), 120}, share{costs(sim.Workshop, 2), 96})
	list := w.lines("yard")
	if len(list) != 1 || list[0].Amount != in-out || w.cash() != before+in-out || list[0].Parts["yard_income"] != int(in) || list[0].Parts["yard"] != -int(out) {
		t.Fatalf("bill = %+v, want %d and %d", list, in, out)
	}

	// The server is away for three bills, and for the end of some work.
	must(t, w.Build(t.Context(), w.ours, y, 3, sim.Wash, key(2))) // from two thirds of a day on
	before = w.cash()
	w.passGame(21 * day)
	whole := earns(sim.Workshop, 2) + earns(sim.Wash, 1) - costs(sim.Workshop, 2) - costs(sim.Wash, 1)
	want := []sim.Money{part(share{earns(sim.Workshop, 2), 168}, share{earns(sim.Wash, 1), 152}) - part(share{costs(sim.Workshop, 2), 168}, share{costs(sim.Wash, 1), 152}), whole, whole}
	list = w.lines("yard")
	if len(list) != 4 || list[2].Amount != want[0] || list[1].Amount != want[1] || list[0].Amount != want[2] {
		t.Fatalf("bills = %+v, want %v", list, want)
	}
	if w.cash() != before+want[0]+want[1]+want[2] {
		t.Errorf("balance = %d", w.cash())
	}
	for i, l := range list[:3] {
		if l.At != list[3].At+int64(3-i)*paymentEvery.Milliseconds() {
			t.Errorf("bill %d comes at %d", i, l.At)
		}
	}
	w.change(changes{"yardCosts": new(int64(50)), "yardEarnings": new(int64(200))})
	w.passGame(7 * day)
	if l := w.lines("yard")[0]; l.Amount != 2*(earns(sim.Workshop, 2)+earns(sim.Wash, 1))-(costs(sim.Workshop, 2)+costs(sim.Wash, 1))/2 {
		t.Errorf("bill = %+v after an admin has changed the prices", l)
	}
	w.wantBooksInOrder()
}

func TestBuildingsSleepWithoutMoney(t *testing.T) {
	w := newWorld(t)
	w.change(changes{"yardEarnings": new(int64(0))}) // so that everything costs something
	w.stands(1, sim.Workshop, 2)
	bill := costs(sim.Workshop, 2)
	w.earn(-w.cash() - sim.Overdraft + bill - 1)
	w.passGame(7 * day)
	v := w.home()
	if !v.IsAsleep || w.cash() != -sim.Overdraft+bill-1 || v.Books.Costs != bill || v.Books.Earns != 0 {
		t.Fatalf("yard = %+v with %d in the bank, want it asleep, with the bill still open", v, w.cash())
	}
	told := `SELECT count(*) FROM news WHERE company_id = 1 AND text LIKE '%They sleep now%'`
	if n := w.count(told); n != 1 {
		t.Errorf("told %d times", n)
	}
	w.passGame(30 * day) // it gets no worse
	if v := w.home(); !v.IsAsleep || v.Books.Costs != bill || w.count(told) != 1 || w.cash() != -sim.Overdraft+bill-1 {
		t.Errorf("yard = %+v with %d in the bank after a month", v, w.cash())
	}
	w.stands(2, sim.Wash, 1) // no way to wake them up
	if v := w.home(); !v.IsAsleep || v.Books.Costs != bill || v.Books.Earns != 0 {
		t.Errorf("yard = %+v", v)
	}
	w.exec(`UPDATE yard_books SET active_at = $1`, w.clock.now()) // the player is back
	w.earn(1)
	w.passGame(time.Hour)
	v = w.home()
	if v.IsAsleep || w.cash() != -sim.Overdraft || v.Books.Costs != bill+costs(sim.Wash, 1) {
		t.Errorf("yard = %+v with %d in the bank, want it awake and the bill paid", v, w.cash())
	}
	if next := time.UnixMilli(v.Books.NextAt); next.Sub(w.clock.now()) > paymentEvery || next.Sub(w.clock.now()) < paymentEvery-time.Hour/4 {
		t.Errorf("the next bill comes at %v", next)
	}
	w.wantBooksInOrder()
}

// Somebody who does not come back for a year neither gets rich nor loses anything.
func TestAwayForAYear(t *testing.T) {
	w := newWorld(t)
	w.earn(100_000 * sim.Euro)
	w.exec(`INSERT INTO account (username, password_hash, company_id, created_at) VALUES ('ours', 'x', $1, now())`, w.ours)
	seen := func() {
		w.exec(`INSERT INTO presence (account_id, seen_at) SELECT id, $1 FROM account ON CONFLICT (account_id) DO UPDATE SET seen_at = $1`, w.clock.now())
	}
	w.stands(1, sim.Depot, 2)
	w.stands(2, sim.Workshop, 2)
	seen()
	cash := w.cash()
	perBill := earns(sim.Depot, 2) + earns(sim.Workshop, 2) - costs(sim.Depot, 2) - costs(sim.Workshop, 2)
	w.passGame(4 * 7 * day) // one real week, which is still fine
	if got := w.cash() - cash; got != 4*perBill {
		t.Errorf("a week without the player brings %d, want %d", got, 4*perBill)
	}
	cash = w.cash()
	w.exec(`DELETE FROM game_event WHERE kind NOT LIKE 'yard%' AND done_at IS NULL`) // quicker
	w.passGame(4 * 358 * day)
	if got := w.cash() - cash; got != 0 {
		t.Errorf("the rest of the year brings %d, want nothing", got)
	}
	seen()
	w.passGame(14 * day)
	if got := w.cash() - cash; got < perBill || got > 2*perBill || w.home().IsAsleep {
		t.Errorf("two weeks of the game after the return: %d", got)
	}
	w.wantBooksInOrder()
}

// Two servers and many clicks at the same moment.
func TestYardRaces(t *testing.T) {
	w := newWorld(t)
	w.earn(20_000 * sim.Euro) // 30,000 now
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	y := w.home().ID
	together := func(tries ...func(g *Game) error) (worked int) {
		t.Helper()
		var wg sync.WaitGroup
		var mu sync.Mutex
		for i, try := range tries {
			wg.Go(func() {
				err := try([]*Game{w.Game, other}[i%2])
				mu.Lock()
				defer mu.Unlock()
				if err == nil {
					worked++
				} else if !errors.Is(err, ErrWorkersBusy) && !errors.Is(err, ErrSiteThere) && !errors.Is(err, ErrPlotTaken) && !errors.Is(err, ErrTooExpensive) && !errors.Is(err, ErrYardGrows) && !errors.Is(err, ErrOnlySome) && !errors.Is(err, ErrNoSite) {
					t.Errorf("try %d: %v", i, err)
				}
			})
		}
		wg.Wait()
		return worked
	}
	build := func(plot int, kind sim.BuildingKind, k int) func(*Game) error {
		return func(g *Game) error {
			return g.Build(t.Context(), w.ours, y, plot, kind, w.yardPrices().price(kind.Level(1).Price), key(k))
		}
	}
	if n := together(build(1, sim.Depot, 1), build(1, sim.Depot, 2), build(2, sim.Office, 3), build(1, sim.Wash, 4), build(3, sim.Depot, 5)); n != 1 {
		t.Errorf("%d of them work at once, want 1", n)
	}
	stop := func(k int) func(*Game) error {
		return func(g *Game) error {
			for plot := range 3 {
				if _, err := g.StopBuilding(t.Context(), w.ours, y, plot+1, key(10*k+plot)); err == nil {
					return nil
				}
			}
			return ErrNoSite
		}
	}
	if n := together(stop(2), stop(3), stop(4)); n != 1 || w.cash() != 30_000*sim.Euro {
		t.Errorf("%d times the money came back, and there are %d", n, w.cash())
	}
	grow := func(k int) func(*Game) error {
		return func(g *Game) error {
			return g.GrowYard(t.Context(), w.ours, y, w.yardPrices().price(sim.SmallYard.Terms().Grow.Price), key(k))
		}
	}
	if n := together(grow(60), grow(61), build(1, sim.Depot, 62), grow(60)); w.cash() < 0 || n < 1 {
		t.Errorf("%d worked, and there are %d", n, w.cash())
	}
	// Both servers handle the end of the work and the bill.
	w.clock.advance(paymentEvery + 20*time.Hour)
	together(func(g *Game) error { _, err := g.ProcessDue(t.Context()); return err }, func(g *Game) error { _, err := g.ProcessDue(t.Context()); return err })
	w.events()
	if n := w.count(`SELECT count(*) FROM building WHERE site_until IS NOT NULL`) + w.count(`SELECT count(*) FROM yard WHERE grows_until IS NOT NULL`); n != 0 {
		t.Errorf("%d are not ready", n)
	}
	if bills := len(w.lines("yard")); bills > 1 {
		t.Errorf("%d bills", bills)
	}
	w.wantBooksInOrder()
}

// What somebody sees who visits a yard. A new number would have to be added here, so
// whoever does that thinks about it.
func TestVisitorsSeeNoNumbers(t *testing.T) {
	w := newWorld(t)
	w.earn(500_000 * sim.Euro)
	y := w.home().ID
	w.stands(1, sim.FuelStation, 1)
	must(t, w.Build(t.Context(), w.ours, y, 2, sim.Depot, key(1)))
	must(t, w.GrowYard(t.Context(), w.ours, y, key(2)))
	must(t, w.DressYard(t.Context(), w.ours, y, catalogue.YardLook{"tree-1": "tree-fir"}, 300*sim.Euro, key(3)))
	w.clock.advance(2 * time.Hour)
	v, err := w.VisitYards(t.Context(), w.ours)
	must(t, err)
	data, err := json.Marshal(v)
	must(t, err)
	site, err := json.Marshal(w.home().Site)
	must(t, err)
	if want := `{"name":"Ours","yards":[{"id":1,"city":"prague","size":"small","isHome":true,"site":` + string(site) + `,"look":{"tree-1":"tree-fir"},"plots":[{"plot":1,"kind":"fuel","level":1,"site":null,"guests":null},` +
		`{"plot":2,"kind":"warehouse","level":0,"site":{"level":1,"step":2},"guests":null},{"plot":3,"kind":null,"level":0,"site":null,"guests":null}],"growth":1}]}`; string(data) != want {
		t.Errorf("a visitor sees %s\nwant           %s", data, want)
	}
	if _, err := w.VisitYards(t.Context(), 999); !errors.Is(err, ErrNotFound) {
		t.Errorf("a company that does not exist: %v", err)
	}
	from := time.UnixMilli(0)
	for part, want := range map[time.Duration]int{0: 1, 33: 1, 34: 2, 66: 2, 67: 3, 100: 3, 500: 3, -5: 1} {
		if got := stepOf(from, from.Add(100), from.Add(part)); got != want {
			t.Errorf("after %d%% it looks like step %d, want %d", part, got, want)
		}
	}
}

func TestDressAYard(t *testing.T) {
	w := newWorld(t)
	y := w.home().ID
	dress := func(price sim.Money, k int, pairs ...string) error {
		look := catalogue.YardLook{}
		for i := 0; i < len(pairs); i += 2 {
			look[pairs[i]] = pairs[i+1]
		}
		return w.DressYard(t.Context(), w.ours, y, look, price*sim.Euro, key(k))
	}
	cash := w.cash()
	if err := dress(499, 1, "tree-1", "tree-lime", "tree-2", "tree-lime"); !errors.Is(err, ErrOtherPrice) || w.cash() != cash {
		t.Errorf("with a wrong price: %v", err)
	}
	for range 2 {
		must(t, dress(500, 2, "tree-1", "tree-lime", "tree-2", "tree-lime", "wall", "wall-brick"))
	}
	v := w.home()
	if len(v.Look) != 2 || v.Look["tree-2"] != "tree-lime" || v.Owned["tree-lime"] != 2 || w.cash() != cash-500*sim.Euro {
		t.Errorf("yard = %+v, balance %d", v, w.cash())
	}
	if l := w.lines("decoration"); len(l) != 1 || *l[0].Yard != "prague" || l[0].What != nil {
		t.Errorf("statement = %+v", l)
	}
	must(t, dress(300, 3, "tree-1", "tree-fir")) // both lime trees are put away
	must(t, dress(0, 4, "tree-1", "tree-lime", "tree-2", "tree-fir"))
	must(t, dress(0, 5))
	if v := w.home(); len(v.Look) != 0 || v.Owned["tree-lime"] != 2 || v.Owned["tree-fir"] != 1 || len(w.lines("decoration")) != 2 {
		t.Errorf("yard = %+v", v)
	}
	if err := dress(3_500, 6, "large-2", "fountain"); err == nil || !strings.Contains(err.Error(), "only a larger yard has this place: Back left") {
		t.Errorf("in a small yard: %v", err)
	}
	if err := dress(0, 7, "gate", "tree-fir"); err == nil || !strings.Contains(err.Error(), "does not fit there") {
		t.Errorf("a tree as a gate: %v", err)
	}
	w.earn(-w.cash() + 1_000*sim.Euro)
	if err := dress(4_000, 8, "large-1", "statue"); !errors.Is(err, ErrTooExpensive) {
		t.Errorf("without the money: %v", err)
	}
	w.wantBooksInOrder()
}

func TestAdminFinishesAYard(t *testing.T) {
	w := newWorld(t)
	w.earn(400_000 * sim.Euro)
	y := w.home().ID
	if err := w.FinishYard(t.Context(), y, func(pgx.Tx, FinishedYard) error { return nil }); !errors.Is(err, ErrNoSite) {
		t.Errorf("nothing to finish: %v", err)
	}
	must(t, w.Build(t.Context(), w.ours, y, 1, sim.Workshop, key(1)))
	must(t, w.GrowYard(t.Context(), w.ours, y, key(2)))
	w.clock.advance(time.Minute)
	var f FinishedYard
	must(t, w.FinishYard(t.Context(), y, func(_ pgx.Tx, x FinishedYard) error { f = x; return nil }))
	if v := w.home(); v.Size != sim.MediumYard || v.Plots[0].Level != 1 || v.Plots[0].Site != nil || v.GrowsUntil != nil {
		t.Errorf("yard = %+v", v)
	}
	if !slices.Equal(f.What, []string{"Medium yard", "Workshop, level 1"}) || f.Company != "Ours" || f.City != "prague" {
		t.Errorf("log = %+v", f)
	}
	w.passGame(6 * day) // the events for their real ends find nothing to do
	if v := w.home(); v.Size != sim.MediumYard || v.Plots[0].Level != 1 {
		t.Errorf("yard = %+v", v)
	}
	if err := w.FinishYard(t.Context(), 999, func(pgx.Tx, FinishedYard) error { return nil }); !errors.Is(err, ErrNotFound) {
		t.Errorf("a yard that does not exist: %v", err)
	}
}

func TestYardCatalogue(t *testing.T) {
	w := newWorld(t)
	c, err := w.YardCatalogue(t.Context(), w.ours, 0)
	must(t, err)
	if len(c.Sizes) != 3 || len(c.Buildings) != 6 || c.BillDays != 7 || c.Stop != (StopTerms{10, 50}) || c.Land != (LandTerms{sim.YardLand, 40, sim.YardMove}) || c.Sizes["large"].Grow != nil || *c.Sizes["small"].Grow != (GrowTerms{sim.SmallYard.Terms().Grow.Price, 48}) {
		t.Errorf("catalogue = %+v", c)
	}
	for kind, levels := range c.Buildings {
		if len(levels) != 3 {
			t.Errorf("%s has %d levels", kind, len(levels))
		}
	}
	data, err := json.Marshal(c.Buildings["fuel"][1])
	must(t, err)
	if want := fmt.Sprintf(`{"price":%d,"hours":48,"costs":%d,"does":{"earns":%d,"litres":15000,"percentOff":6},"paysBackDays":`, price(sim.FuelStation, 2), costs(sim.FuelStation, 2), earns(sim.FuelStation, 2)); !strings.HasPrefix(string(data), want) {
		t.Errorf("fuel = %s, want %s", data, want)
	}
	data, err = json.Marshal(c.Sizes["small"].Allows["warehouse"])
	if want := `{"level":2,"count":1}`; err != nil || string(data) != want {
		t.Errorf("allows = %s", data)
	}
	w.change(changes{"yardPrices": new(int64(50)), "yardEarnings": new(int64(200)), "yardCosts": new(int64(0))})
	if c, err := w.YardCatalogue(t.Context(), w.ours, 0); err != nil || c.Buildings["wash"][0].Price != price(sim.Wash, 1)/2 || c.Buildings["wash"][0].Does["earns"] != int64(2*earns(sim.Wash, 1)) || c.Buildings["wash"][0].Costs != 0 || c.Land.Price != sim.YardLand/2 {
		t.Errorf("catalogue = %+v, %v", c.Buildings["wash"], err)
	}
}

// The estimate follows from the bills and from what the company has really done.
func TestWhenABuildingHasPaidForItself(t *testing.T) {
	w := newWorld(t)
	days := func(kind sim.BuildingKind, level int) *int {
		c, err := w.YardCatalogue(t.Context(), w.ours, 0)
		must(t, err)
		return c.Buildings[kind][level-1].PaysBackDays
	}
	wash := int((price(sim.Wash, 1)*7 + earns(sim.Wash, 1) - costs(sim.Wash, 1) - 1) / (earns(sim.Wash, 1) - costs(sim.Wash, 1)))
	if d := days(sim.Wash, 1); d == nil || *d != wash {
		t.Errorf("the wash needs %v days, want %d", d, wash)
	}
	for level := range 3 {
		if d := days(sim.Office, level+1); d != nil {
			t.Errorf("level %d of the office needs %d days, but nobody can say that", level+1, *d)
		}
	}
	fuel, workshop := *days(sim.FuelStation, 1), *days(sim.Workshop, 1)

	// It fills up in Prague, breaks down on the way, and a dispatcher has booked the load.
	w.exec(`UPDATE truck SET tank_ml = 100000, tank_value = 15000 WHERE id = 1`)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg", Fuel: &FuelChoice{inTheCity, fillUp}}, keyA))
	w.breakDownNow(2*time.Hour, "belt")
	w.arrive()
	w.exec(`UPDATE trip SET by_dispatcher = true`)
	if d := days(sim.FuelStation, 1); *d >= fuel {
		t.Errorf("the station needs %d days, and %d without fuel from Prague", *d, fuel)
	}
	if d := days(sim.Workshop, 1); *d >= workshop {
		t.Errorf("the workshop needs %d days, and %d without a breakdown", *d, workshop)
	}
	h, err := w.habitsOf(t.Context(), w.ours, "prague")
	must(t, err)
	if want := 500 * float64(w.FuelToday().Cities["prague"].Price); math.Abs(h.fuel-want) > 1 || h.booked != 1 || h.breakdowns < float64(sim.CheapService.Price) {
		t.Errorf("habits = %+v, want fuel for %.0f", h, want)
	}
	if h, err := w.habitsOf(t.Context(), w.ours, "kiel"); err != nil || h.fuel != 0 {
		t.Errorf("habits = %+v, %v in another city", h, err)
	}
	w.exec(`UPDATE trip SET departed_at = departed_at - interval '8 days'`)
	if h, err := w.habitsOf(t.Context(), w.ours, "prague"); err != nil || h.fuel != 0 || h.booked != 0 {
		t.Errorf("habits = %+v, %v after a real week", h, err)
	}
	if _, err := w.YardCatalogue(t.Context(), w.ours, 2); !errors.Is(err, ErrNotFound) {
		t.Errorf("for the yard of somebody else: %v", err)
	}
}

// Everything that has changed in a yard stays, with its time, also when it is gone.
func TestHistoryOfAYard(t *testing.T) {
	w := newWorld(t)
	w.earn(300_000 * sim.Euro)
	w.visited(w.ours, "hamburg")
	begin := w.clock.now()
	id, err := w.BuyYard(t.Context(), w.ours, "hamburg", "", key(1))
	must(t, err)
	site := w.yardIn("hamburg").Site.ID
	must(t, w.Build(t.Context(), w.ours, id, 2, sim.Wash, key(2)))
	w.passGame(20 * time.Hour) // ready after 16
	must(t, w.GrowYard(t.Context(), w.ours, id, key(3)))
	must(t, w.DressYard(t.Context(), w.ours, id, catalogue.YardLook{"tree-1": "tree-fir"}, 300*sim.Euro, key(4)))
	for i := range 5 { // nothing is bought
		must(t, w.DressYard(t.Context(), w.ours, id, []catalogue.YardLook{{}, {"tree-2": "tree-fir"}}[i%2], 0, key(10+i)))
	}
	w.passGame(48 * time.Hour)
	must(t, w.Build(t.Context(), w.ours, id, 2, sim.Wash, key(20)))
	_, err = w.StopBuilding(t.Context(), w.ours, id, 2, key(21))
	must(t, err)
	for range 2 { // a double click
		must(t, w.MoveYard(t.Context(), w.ours, id, w.freeAfter("hamburg", key(22)), key(22)))
	}
	_, err = w.TearDown(t.Context(), w.ours, id, 2, key(23))
	must(t, err)
	_, err = w.LeaveYard(t.Context(), w.ours, id, key(24))
	must(t, err)
	var got []string
	w.scan(&got, `SELECT array_agg(concat_ws(' ', extract(epoch FROM c.at - $2)::int / 900, c.what, c.plot, c.kind, c.level, c.size, c.look, c.site_id) ORDER BY c.id) FROM yard_change c WHERE c.yard_id = $1`, id, begin)
	want := []string{"0 site 2 wash 1", "16 built 2 wash 1", "20 grows medium", `20 look {"tree-1": "tree-fir"}`, "68 grown medium", "68 site 2 wash 2", "68 stopped 2 wash 2", "68 moved " + site, "68 torn_down 2 wash 1", "68 left"}
	if !slices.Equal(got, want) {
		t.Errorf("history = %q\nwant      %q", got, want)
	}
}

// freeAfter is a free place, or the one that a command has got already.
func (w *world) freeAfter(city, key string) (id string) {
	w.t.Helper()
	w.scan(&id, `SELECT coalesce((SELECT request->>'site' FROM fleet_command WHERE key = $1), $2)`, key, w.free(city)[0])
	return id
}

// The catalogue also says what another truck would bring, from what those of the company
// have earned.
func TestWhatTheNextTruckBrings(t *testing.T) {
	w := newWorld(t)
	next := func() *NextTruck {
		c, err := w.YardCatalogue(t.Context(), w.ours, 0)
		must(t, err)
		return c.NextTruck
	}
	if x := next(); x != nil {
		t.Errorf("before the first trip, it brings %+v", x)
	}
	cash := w.cash()
	cities := []string{"prague", "hamburg"}
	for i := range 4 {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, cities[i%2], cities[(i+1)%2], 20)}, key(i+1)))
		w.arrive()
	}
	began := w.clock.now().Sub(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)).Seconds()
	perBill := float64(w.cash()-cash) * paymentEvery.Seconds() / began
	lease := sim.ModelByID("regional").Terms
	x := next()
	if x == nil || x.Price != lease.Deposit+lease.Payment || math.Abs(float64(x.Brings+lease.Payment)-perBill) > perBill/100 {
		t.Errorf("another truck brings %+v, want %.0f less the lease of %d", x, perBill, lease.Payment)
	}
	w.has(w.ours, "bozena", "prague") // which has not earned anything
	if y := next(); y == nil || math.Abs(float64(y.Brings+lease.Payment)-perBill/2) > perBill/100 {
		t.Errorf("with two trucks, another one brings %+v", y)
	}
	w.clock.advance(8 * 24 * time.Hour)
	if x := next(); x != nil {
		t.Errorf("after a real week without a trip, it brings %+v", x)
	}
}

// An admin changes what everything costs while a player looks at the old prices. Then nothing
// happens, and the page gets the new ones.
func TestNobodyPaysAPriceThatHeHasNotSeen(t *testing.T) {
	w := newWorld(t)
	w.earn(200_000 * sim.Euro)
	w.visited(w.ours, "berlin")
	must(t, w.MoveYard(t.Context(), w.ours, 1, w.free("prague")[0], key(1))) // the first time is free
	usual := func(m sim.Money) sim.Money { return m }
	told := 0
	w.OnNextChange = func(company, truck int64) {
		if company == w.ours && truck == 0 {
			told++
		}
	}
	place := w.free("prague")[0]
	try := func(k int, price func(sim.Money) sim.Money) map[string]error {
		_, buys := w.Game.BuyYard(t.Context(), w.ours, "berlin", "", price(sim.YardLand), key(k))
		return map[string]error{
			"build": w.Game.Build(t.Context(), w.ours, 1, 1, sim.Wash, price(sim.Wash.Level(1).Price), key(k+1)),
			"grow":  w.Game.GrowYard(t.Context(), w.ours, 1, price(sim.SmallYard.Terms().Grow.Price), key(k+2)),
			"move":  w.Game.MoveYard(t.Context(), w.ours, 1, place, price(sim.YardMove), key(k+3)),
			"buy":   buys,
		}
	}
	w.change(changes{"yardPrices": new(int64(150))})
	cash := w.cash()
	for what, err := range try(10, usual) {
		if !errors.Is(err, ErrOtherPrice) {
			t.Errorf("%s for the old price: %v", what, err)
		}
	}
	if told != 4 || w.cash() != cash {
		t.Errorf("the page was told %d times, and %d are paid", told, cash-w.cash())
	}
	for what, err := range try(20, func(m sim.Money) sim.Money { return m * 3 / 2 }) {
		if err != nil {
			t.Errorf("%s for the new price: %v", what, err)
		}
	}
	if paid := cash - w.cash(); paid != (sim.YardLand+sim.Wash.Level(1).Price+sim.SmallYard.Terms().Grow.Price+sim.YardMove)*3/2 {
		t.Errorf("all together costs %d", paid)
	}
}

// Whatever an admin has done with the prices in the meantime: the page says exactly what
// comes back, and until when.
func TestThePageKnowsWhatComesBack(t *testing.T) {
	w := newWorld(t)
	w.earn(900_000 * sim.Euro)
	w.visited(w.ours, "berlin")
	set := func(percent int64) { w.change(changes{"yardPrices": &percent}) }
	now := func(list []Back) sim.Money { // like the page
		for _, b := range list {
			if b.Until == nil || *b.Until >= w.clock.now().UnixMilli() {
				return b.Amount
			}
		}
		t.Fatalf("nothing in %+v", list)
		return 0
	}
	set(50)
	id, err := w.BuyYard(t.Context(), w.ours, "berlin", "", key(1))
	must(t, err)
	w.exec(`UPDATE yard SET size = 'large' WHERE id = $1`, id)
	must(t, w.Build(t.Context(), w.ours, id, 1, sim.FuelStation, key(2)))
	w.passGame(17 * time.Hour)
	if y := w.yardIn("berlin"); y.Plots[0].Level != 1 || y.Plots[0].Site != nil || y.Plots[1].Back != nil || w.home().Back != nil {
		t.Fatalf("yard = %+v", y)
	}
	set(133)
	must(t, w.Build(t.Context(), w.ours, id, 1, sim.FuelStation, key(3)))
	w.clock.advance(4 * time.Minute)
	must(t, w.Build(t.Context(), w.ours, id, 2, sim.Wash, key(4)))
	set(100)
	look := func(when string, stops int) YardView {
		t.Helper()
		y := w.yardIn("berlin")
		if len(y.Back) != stops || y.Back[stops-1].Until != nil {
			t.Errorf("%s, a yard brings back %+v, want %d steps", when, y.Back, stops)
		}
		return y
	}
	tear := look("in the first minutes", 3).Plots[0].Back

	// Everything is tried in a copy of now and then taken back.
	try := func(what string, says []Back, do func(key string) (sim.Money, error)) {
		t.Helper()
		k := key(1000 + w.count(`SELECT count(*) FROM fleet_command`))
		if gives, err := do(k); err != nil || gives != now(says) {
			t.Errorf("%s: the page says %d of %+v, and the server gives %d, %v", what, now(says), says, gives, err)
		}
	}
	w.clock.advance(7 * time.Minute) // only the second one is still free
	y := look("after 11 minutes", 2)
	try("stopping the first one", y.Plots[0].Site.Back, func(k string) (sim.Money, error) { return w.StopBuilding(t.Context(), w.ours, id, 1, k) })
	try("tearing it down", tear, func(k string) (sim.Money, error) { return w.TearDown(t.Context(), w.ours, id, 1, k) })
	until := *y.Plots[1].Site.Back[0].Until
	w.clock.advance(time.UnixMilli(until).Sub(w.clock.now()))
	y = look("in the last free millisecond", 2)
	if now(y.Plots[1].Site.Back) != sim.Wash.Level(1).Price*133/100 {
		t.Errorf("stopping gives back %+v", y.Plots[1].Site.Back)
	}
	w.clock.advance(time.Millisecond)
	if after := look("one later", 1); now(after.Back) != now(y.Back) || now(after.Plots[1].Site.Back) != sim.Wash.Level(1).Price*133/100/2 {
		t.Errorf("before %+v, after %+v", y.Back, after.Back)
	}
	try("giving it all up", y.Back, func(k string) (sim.Money, error) { return w.LeaveYard(t.Context(), w.ours, id, k) })
	w.wantBooksInOrder()
}

// New costs and earnings count from the moment in which an admin changes them.
func TestNewCostsDoNotCountBackwards(t *testing.T) {
	w := newWorld(t)
	w.exec(`DELETE FROM game_event WHERE kind NOT LIKE 'yard%'`)
	w.stands(1, sim.Office, 2)
	w.stands(2, sim.Wash, 1)
	w.passGame(3 * day)
	w.change(changes{"yardCosts": new(int64(400)), "yardEarnings": new(int64(50))})
	w.passGame(3 * day)
	w.change(changes{"yardCosts": new(int64(0))})
	w.passGame(day)
	c, e := float64(costs(sim.Office, 2)+costs(sim.Wash, 1)), float64(earns(sim.Wash, 1))
	want := (e*3+e/2*4)/7 - (c*3+c*4*3)/7
	if l := w.lines("yard"); len(l) != 1 || math.Abs(float64(l[0].Amount)-want) > 2 {
		t.Errorf("bill = %+v, want %.1f", l, want)
	}
}
