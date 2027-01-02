package game

import (
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The stops of the railway in tests.
const uhrineves, billwerder = "prague-uhrineves", "hamburg-billwerder"

func (w *world) lands() []LandView { w.t.Helper(); return w.rail(w.ours).Lands }

// buildsOn begins a building at the price of now.
func (w *world) buildsOn(land int64, place string, kind sim.LandKind, k int) error {
	w.t.Helper()
	level := 1
	for _, v := range w.lands() {
		for _, p := range v.Places {
			if v.ID == land && p.Place == place {
				level += p.Level
			}
		}
	}
	return w.BuildOnLand(w.t.Context(), w.ours, land, place, kind, kind.Level(level).Price, key(k))
}

func placeOn(v LandView, place string) LandPlace {
	return v.Places[slices.IndexFunc(v.Places, func(p LandPlace) bool { return p.Place == place })]
}

// Buy land, build on it, let it grow, and give it up. Each click counts once and for the price that the player
// has seen.
func TestLandAtAStop(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	if v := w.lands(); v == nil || len(v) != 0 {
		t.Fatalf("land from the beginning: %+v", v)
	}
	for _, tc := range []struct {
		name, line, stop string
		price            sim.Money
		want             string
	}{
		{"another line", "moon", uhrineves, sim.LandPrice, "not found"}, {"another stop", "rail", "brno", sim.LandPrice, "two stops"}, {"another price", "rail", uhrineves, sim.LandPrice - 1, ErrOtherPrice.Error()},
	} {
		if _, err := w.BuyLand(ctx, w.ours, tc.line, tc.stop, tc.price, key(1)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	cash := w.cash()
	id, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(2))
	w.ok(err)
	if again, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(2)); err != nil || again != id || w.cash() != cash-sim.LandPrice {
		t.Errorf("bought %d and %d, %v, for %d", id, again, err, cash-w.cash())
	}
	if _, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(3)); !errors.Is(err, ErrHasLand) {
		t.Errorf("twice at one stop: %v", err)
	}
	v := w.lands()[0]
	if v.ID != id || v.Stop != uhrineves || v.Size != sim.SmallYard || len(v.Places) != 5 || v.Places[0].Place != "crane" || v.Places[1].Place != "works" || v.Places[2].Place != "1" || v.IsAsleep ||
		v.Back[0].Amount != sim.LandPrice*sim.PercentBack/100 || v.Books != (BooksView{}) {
		t.Errorf("land = %+v", v)
	}
	if x := w.lines("land")[0]; x.Land == nil || *x.Land != w.placeOf(uhrineves).Name || x.Yard != nil || *x.What != "Small land" || x.Line == nil || *x.Line != "rail" {
		t.Errorf("the bank says %+v", x)
	}

	for _, tc := range []struct {
		name, place string
		kind        sim.LandKind
		want        error
	}{
		{"a crane on a plot", "1", sim.Crane, errNoSuchPlace}, {"a shed in the front", "crane", sim.GoodsShed, errNoSuchPlace}, {"the works beside their place", "crane", sim.Works, errNoSuchPlace},
		{"a plot that is not there", "4", sim.GoodsShed, errNoSuchPlace}, {"no plot", "", sim.GoodsShed, errNoSuchPlace}, {"a pool", "1", "pool", errWhatOnTheLand},
	} {
		if err := w.BuildOnLand(ctx, w.ours, id, tc.place, tc.kind, tc.kind.Level(1).Price, key(4)); !errors.Is(err, tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	if err := w.BuildOnLand(ctx, w.rival, id, "crane", sim.Crane, sim.Crane.Level(1).Price, key(4)); !errors.Is(err, ErrNotFound) {
		t.Errorf("on the land of somebody else: %v", err)
	}
	if err := w.BuildOnLand(ctx, w.ours, id, "crane", sim.Crane, 1, key(4)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for another price: %v", err)
	}
	cash = w.cash()
	for range 2 {
		w.ok(w.BuildOnLand(ctx, w.ours, id, "crane", sim.Crane, sim.Crane.Level(1).Price, key(5)))
	}
	p := placeOn(w.lands()[0], "crane")
	if w.cash() != cash-sim.Crane.Level(1).Price || p.Site == nil || p.Site.Level != 1 || p.Level != 0 || p.Does != nil || p.Back != nil || len(p.Site.Back) != 2 || p.Site.Back[0].Amount != sim.Crane.Level(1).Price {
		t.Fatalf("after %d, the crane = %+v", cash-w.cash(), p)
	}
	if err := w.buildsOn(id, "1", sim.GoodsShed, 6); !errors.Is(err, ErrWorkersBusy) {
		t.Errorf("two sites at once: %v", err)
	}
	w.passGame(17 * time.Hour)
	p = placeOn(w.lands()[0], "crane")
	if p.Site != nil || p.Level != 1 || p.Does["percentLess"] != int64(sim.Crane.Level(1).Quicker) || p.Does["earns"] != int64(sim.Crane.Level(1).Earns) || p.Back[0].Amount != sim.Crane.Level(1).Price*sim.PercentBack/100 {
		t.Fatalf("the finished crane = %+v", p)
	}
	if err := w.buildsOn(id, "crane", sim.Crane, 7); !errors.Is(err, ErrSmallLand) {
		t.Errorf("level 2 on small land: %v", err)
	}

	// It grows, and the crane can, too.
	grow := sim.SmallYard.Terms().Grow
	if err := w.GrowLand(ctx, w.ours, id, grow.Price+1, key(8)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("it grows for another price: %v", err)
	}
	w.ok(w.GrowLand(ctx, w.ours, id, grow.Price, key(9)))
	if err := w.GrowLand(ctx, w.ours, id, grow.Price, key(10)); !errors.Is(err, ErrLandGrows) {
		t.Errorf("it grows twice: %v", err)
	}
	w.passGame(grow.Takes + time.Hour)
	if v = w.lands()[0]; v.Size != sim.MediumYard || v.GrowsUntil != nil || len(v.Places) != 8 || placeOn(v, "crane").Level != 1 {
		t.Fatalf("after it has grown: %+v", v)
	}
	w.ok(w.buildsOn(id, "crane", sim.Crane, 11))

	// Stop the work: for nothing at first, and for half of it later.
	cash = w.cash()
	if sum, err := w.StopOnLand(ctx, w.ours, id, "crane", key(12)); err != nil || sum != sim.Crane.Level(2).Price || w.cash() != cash+sum || placeOn(w.lands()[0], "crane").Level != 1 {
		t.Errorf("stopped at once for %d, %v", sum, err)
	}
	w.ok(w.buildsOn(id, "6", sim.GoodsShed, 13))
	w.clock.advance(sim.StopFree + time.Second)
	if sum, err := w.StopOnLand(ctx, w.ours, id, "6", key(14)); err != nil || sum != sim.GoodsShed.Level(1).Price/2 || placeOn(w.lands()[0], "6").Kind != nil {
		t.Errorf("stopped later for %d, %v", sum, err)
	}
	if _, err := w.StopOnLand(ctx, w.ours, id, "6", key(15)); !errors.Is(err, ErrNoSite) {
		t.Errorf("nothing to stop: %v", err)
	}
	if _, err := w.TearDownOnLand(ctx, w.ours, id, "6", key(16)); !errors.Is(err, ErrNoBuilding) {
		t.Errorf("nothing to tear down: %v", err)
	}
	cash = w.cash()
	for range 2 {
		if sum, err := w.TearDownOnLand(ctx, w.ours, id, "crane", key(17)); err != nil || sum != sim.Crane.Level(1).Price*sim.PercentBack/100 || w.cash() != cash+sum {
			t.Errorf("torn down for %d, %v", sum, err)
		}
	}

	// And it can be given up, with a site on it. Then there can be a new one.
	w.ok(w.buildsOn(id, "1", sim.LineOffice, 18))
	want := (sim.LandPrice+grow.Price)*sim.PercentBack/100 + sim.LineOffice.Level(1).Price
	if back := w.lands()[0].Back[0].Amount; back != want {
		t.Errorf("the page says that %d come back, want %d", back, want)
	}
	if sum, err := w.LeaveLand(ctx, w.ours, id, key(19)); err != nil || sum != want || len(w.lands()) != 0 {
		t.Errorf("given up for %d, %v, want %d", sum, err, want)
	}
	w.passGame(17 * time.Hour) // the end of the work comes, and there is nothing to do
	if _, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(20)); err != nil {
		t.Errorf("again: %v", err)
	}
	w.wantBooksInOrder()
}

// Yards and land have one bill. What a building has earned and cost counts from the moment in which it is
// finished, and also after the land was given up.
func TestBillOfLandAndYards(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	id, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(1))
	w.ok(err)
	w.ok(w.buildsOn(id, "crane", sim.Crane, 2))
	w.ok(w.Build(ctx, w.ours, w.home().ID, 1, sim.Wash, key(3)))
	w.passGame(17 * time.Hour)
	v, yard := w.lands()[0], w.home()
	if v.Books.NextAt == 0 || v.Books.NextAt != yard.Books.NextAt || v.Books.Earns <= 0 || v.Books.Earns > sim.Crane.Level(1).Earns || v.Books.Costs <= 0 {
		t.Fatalf("books of the land %+v and of the yard %+v", v.Books, yard.Books)
	}
	cash := w.cash()
	w.waitUntil(v.Books.NextAt)
	if got, want := w.cash()-cash, v.Books.Earns-v.Books.Costs+yard.Books.Earns-yard.Books.Costs; got != want || len(w.lines("yard")) != 1 {
		t.Errorf("one bill for both says %d, want %d. There are %d", got, want, len(w.lines("yard")))
	}
	// A whole one, and the land is given up in the middle of the next time.
	v = w.lands()[0]
	if v.Books.Earns != sim.Crane.Level(1).Earns || v.Books.Costs != sim.Crane.Level(1).Costs {
		t.Errorf("a whole bill = %+v", v.Books)
	}
	now := w.clock.now().UnixMilli()
	w.waitUntil(now + (v.Books.NextAt-now)/2)
	_, err = w.LeaveLand(ctx, w.ours, id, key(4))
	w.ok(err)
	cash = w.cash()
	w.waitUntil(v.Books.NextAt)
	wash := sim.Wash.Level(1).Earns - sim.Wash.Level(1).Costs
	half := (v.Books.Earns - v.Books.Costs) / 2
	if got := w.cash() - cash - wash; got < half-sim.Euro || got > half+sim.Euro {
		t.Errorf("after half of the time, the land brings %d, want %d", got, half)
	}
	if n := w.count(`SELECT count(*) FROM line_land WHERE earns > 0 OR costs > 0`); n != 0 {
		t.Error("something is still open")
	}
	w.wantBooksInOrder()
}

// Without enough money, everything sleeps together and wakes up together. Land alone keeps its books, too.
func TestLandSleepsWithoutMoney(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	id, err := w.BuyLand(ctx, w.ours, "rail", billwerder, sim.LandPrice, key(1))
	w.ok(err)
	w.ok(w.buildsOn(id, "1", sim.LineOffice, 2))
	w.passGame(17 * time.Hour)
	// Others pay in the office as well. So that it costs something, nobody does now.
	w.exec(`UPDATE line_land SET costs = $1`, int64(500*sim.Euro)*w.between())
	w.gift(w.ours, -sim.Overdraft-w.cash())
	w.waitUntil(w.lands()[0].Books.NextAt)
	if v := w.lands()[0]; !v.IsAsleep || v.Books.Costs <= v.Books.Earns || w.cash() != -sim.Overdraft {
		t.Fatalf("land = %+v with %d in the bank, want it asleep", v, w.cash())
	}
	w.gift(w.ours, 1_000*sim.Euro)
	w.passGame(2 * time.Hour)
	if v := w.lands()[0]; v.IsAsleep || w.cash() >= 1_000*sim.Euro-sim.Overdraft {
		t.Errorf("with money again: %+v and %d", v, w.cash())
	}
	w.wantBooksInOrder()
}

// While the lines are switched off, land neither costs nor earns anything, and nothing of it is lost.
func TestLandWithoutTheLines(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	id, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(1))
	w.ok(err)
	w.ok(w.buildsOn(id, "crane", sim.Crane, 2))
	w.passGame(17 * time.Hour)
	w.again(LinesOff)
	cash := w.cash()
	w.passGame(2 * sim.YardBillDays * 24 * time.Hour)
	if w.cash() != cash {
		t.Errorf("without the lines, it brings %d", w.cash()-cash)
	}
	if _, err := w.LandMap(ctx); !errors.Is(err, ErrNotFound) {
		t.Errorf("the map without the lines: %v", err)
	}
	w.again(LinesTest)
	v := w.lands()[0]
	if placeOn(v, "crane").Level != 1 || v.Books.NextAt <= w.clock.now().UnixMilli() {
		t.Fatalf("with the lines again: %+v", v)
	}
	w.waitUntil(v.Books.NextAt)
	if w.cash() <= cash {
		t.Error("it brings nothing any more")
	}
	w.wantBooksInOrder()
}

// Everybody sees what stands there, and no number that belongs to the owner.
func TestLandOnTheMap(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	news, err := w.YardNews(ctx)
	w.ok(err)
	id, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(1))
	w.ok(err)
	w.ok(w.buildsOn(id, "works", sim.Works, 2))
	w.passGame(8 * time.Hour)
	list, err := w.LandMap(ctx)
	w.ok(err)
	if len(list) != 1 || list[0].ID != id || list[0].Stop != uhrineves || list[0].CompanyID != w.ours || list[0].Name != "Ours" || len(list[0].Places) != 5 || *list[0].Places[1].Kind != sim.Works || *list[0].Places[1].Site != (PublicSite{1, 2}) {
		t.Errorf("map = %+v", list)
	}
	text, err := json.Marshal(list)
	w.ok(err)
	for _, secret := range []string{"amount", "price", "At", "ntil", "earns", "costs", "back"} {
		if strings.Contains(string(text), secret) {
			t.Errorf("the map says %q: %s", secret, text)
		}
	}
	after, err := w.YardNews(ctx)
	w.ok(err)
	if after <= news {
		t.Error("nobody asks for the map again")
	}
	w.passGame(9 * time.Hour)
	if n, err := w.YardNews(ctx); err != nil || n <= after {
		t.Errorf("the works are ready, and nobody asks for the map: %v", err)
	}
	if c, err := w.LandCatalogue(ctx, w.ours, "", uhrineves); err != nil || len(c.Buildings) != 5 || len(c.Buildings[sim.Crane]) != 3 || c.Sizes[sim.SmallYard].Allows[sim.Crane] != (AllowedView{1, 1}) || c.Sizes[sim.LargeYard].Grow != nil || c.Land.Price != sim.LandPrice || c.Buildings[sim.LineOffice][2].Does["trucksPercentOff"] != 3 {
		t.Errorf("catalogue = %+v, %v", c, err)
	}
	if _, err := w.LandCatalogue(ctx, w.ours, "", "brno"); !errors.Is(err, ErrNotFound) {
		t.Errorf("a stop that is none: %v", err)
	}
}

// Land has the decoration of a yard, for the same prices, but no gate and no street.
func TestDressLand(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	id, err := w.BuyLand(ctx, w.ours, "rail", uhrineves, sim.LandPrice, key(1))
	w.ok(err)
	tree := catalogue.YardLook{"tree-1": "tree-fir", "wall": "wall-brick", "lamps": "lamps-plain"}
	one, _ := catalogue.YardLook{"tree-1": "tree-fir"}.Buy(nil)
	price := sim.Money(one) * sim.Euro
	for name, look := range map[string]catalogue.YardLook{"a gate": {"gate": "gate-plain"}, "the street": {"front-1": "tree-fir"}, "a kennel": {"kennel": "kennel-plain"}, "a place of larger land": {"tree-3": "tree-fir"}, "a thing that does not fit": {"sign": "tree-fir"}} {
		if err := w.DressLand(ctx, w.ours, id, look, 0, key(2)); err == nil || errors.Is(err, ErrOtherPrice) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := w.DressLand(ctx, w.ours, id, tree, price-1, key(3)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for another price: %v", err)
	}
	cash := w.cash()
	for range 2 {
		w.ok(w.DressLand(ctx, w.ours, id, tree, price, key(4)))
	}
	v := w.lands()[0]
	if price <= 0 || w.cash() != cash-price || len(v.Look) != 1 || v.Look["tree-1"] != "tree-fir" || v.Owned["tree-fir"] != 1 {
		t.Errorf("for %d, it has %v and owns %v", cash-w.cash(), v.Look, v.Owned)
	}
	if x := w.lines("decoration")[0]; x.Land == nil || x.Yard != nil {
		t.Errorf("the bank says %+v", x)
	}
	w.ok(w.DressLand(ctx, w.ours, id, nil, 0, key(5)))
	w.ok(w.DressLand(ctx, w.ours, id, tree, 0, key(6))) // it is there already
	if list, err := w.LandMap(ctx); err != nil || list[0].Look["tree-1"] != "tree-fir" {
		t.Errorf("the map has %+v, %v", list, err)
	}
	w.wantBooksInOrder()
}

// hasBuilt gives our company a finished building at a stop.
func (w *world) hasBuilt(lineID, stop string, kind sim.LandKind, level int) {
	w.t.Helper()
	place := "1"
	if kind.IsInFront() {
		place = string(kind)
	}
	w.exec(`INSERT INTO line_land (company_id, line, stop, size, since, paid) VALUES ($1, $2, $3, 'large', $4, 0) ON CONFLICT DO NOTHING`, w.ours, lineID, stop, w.clock.now())
	w.exec(`INSERT INTO line_building (land_id, place, kind, level) SELECT id, $4, $5, $6 FROM line_land WHERE company_id = $1 AND line = $2 AND stop = $3 ON CONFLICT (land_id, place) DO UPDATE SET level = excluded.level`, w.ours, lineID, stop, place, kind, level)
}

// An own crane loads and unloads quicker, at both ends. A trip keeps what it was planned with, and the crane stays
// while it works.
func TestAnOwnCrane(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	carrier, _, loads := w.loadedTrain()
	w.luck, w.isLineTest = luckIs(false, 0.5), false // nothing happens on the way
	departs := w.rail(w.ours).Departures[0]
	order := leaves(loads, departs)
	usual, err := w.QuoteCarrier(ctx, w.ours, carrier, order)
	w.ok(err)
	w.hasBuilt("rail", uhrineves, sim.Crane, 2)
	w.hasBuilt("rail", billwerder, sim.Crane, 3)
	p, err := w.QuoteCarrier(ctx, w.ours, carrier, order)
	w.ok(err)
	unload := w.Game.clock.Real(sim.Train.Unload).Milliseconds()
	if usual.OwnCrane != nil || p.OwnCrane == nil || *p.OwnCrane != (OwnCrane{true, true}) || p.ComesAt != usual.ComesAt || usual.ArrivesAt-p.ArrivesAt != unload/2 || p.Cost != usual.Cost {
		t.Fatalf("without a crane it arrives at %d, and with two at %d, for %d and %d: %+v", usual.ArrivesAt, p.ArrivesAt, usual.Cost, p.Cost, p.OwnCrane)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, carrier, order, p.Cost, key(10))
	w.ok(err)
	trip := w.rail(w.ours).Carriers[0].Trip
	first, last := trip.Parts[0], trip.Parts[len(trip.Parts)-1]
	closes := w.Game.clock.Real(sim.Train.Closes).Milliseconds()
	if trip.OwnCrane == nil || first.Phase != phaseLoading || first.EndsAt-first.StartsAt != closes*60/100 || last.Phase != phaseUnloading || last.EndsAt-last.StartsAt != unload/2 {
		t.Errorf("it loads from %d to %d and unloads from %d to %d", first.StartsAt, first.EndsAt, last.StartsAt, last.EndsAt)
	}

	var here, there int64
	for _, v := range w.lands() {
		if v.Stop == uhrineves {
			here = v.ID
		} else {
			there = v.ID
		}
	}
	w.waitUntil(first.StartsAt + 1)
	if _, err := w.TearDownOnLand(ctx, w.ours, here, "crane", key(11)); !errors.Is(err, ErrCraneBusy) {
		t.Errorf("torn down while it loads: %v", err)
	}
	if _, err := w.LeaveLand(ctx, w.ours, here, key(12)); !errors.Is(err, ErrCraneBusy) {
		t.Errorf("given up while it loads: %v", err)
	}
	w.waitUntil(departs)
	_, err = w.TearDownOnLand(ctx, w.ours, here, "crane", key(13))
	w.ok(err)
	_, err = w.TearDownOnLand(ctx, w.ours, there, "crane", key(14)) // it is still on its way there
	w.ok(err)
	if x := w.rail(w.ours).Carriers[0].Trip; x == nil || x.ArrivesAt != p.ArrivesAt {
		t.Errorf("without the cranes, the trip = %+v, want %d as planned", x, p.ArrivesAt)
	}
	w.waitUntil(p.ArrivesAt)
	if w.rail(w.ours).Carriers[0].Trip != nil {
		t.Errorf("it has not arrived as planned at %d, now it is %d", p.ArrivesAt, w.clock.now().UnixMilli())
	}

	// While the buildings sleep, the crane does nothing.
	w.hasBuilt("rail", billwerder, sim.Crane, 1)
	levels, err := w.cranesOf(ctx, w.db, w.ours, "rail", billwerder, uhrineves)
	w.ok(err)
	w.exec(`INSERT INTO yard_books (company_id, counted_at, next_at, active_at, is_asleep) VALUES ($1, $2, $2, $2, true) ON CONFLICT (company_id) DO UPDATE SET is_asleep = true`, w.ours, w.clock.now())
	asleep, err := w.cranesOf(ctx, w.db, w.ours, "rail", billwerder, uhrineves)
	if err != nil || levels != [2]int{1, 0} || asleep != [2]int{} {
		t.Errorf("cranes %v, and %v while they sleep, %v", levels, asleep, err)
	}
}

// Whoever has a crane never waits for a track, a stand or a berth of the others, and takes none from them.
func TestAnOwnCraneIsAnOwnPlace(t *testing.T) {
	for _, tc := range []struct {
		kind  sim.LineKind
		space sim.Space
		from  string
		to    string
		stay  string
	}{
		{sim.Train, sim.Track, uhrineves, billwerder, sim.StaySignal}, {sim.Plane, sim.Stand, "prague-airport", "vienna-airport", ""}, {sim.Boat, sim.Berth, dresden, magdeburg, sim.StayBerth},
	} {
		// Everybody else is at all places for loading, all the time.
		taken := func(s sim.Slot) *sim.Who {
			space, _, _ := s.Space()
			if space.Name == tc.space.Name {
				return &sim.Who{ID: "other", Kind: "freight"}
			}
			return nil
		}
		run := sim.Run{Starts: 0, Moves: 10 * time.Hour, Meters: 300_000, From: tc.from, To: tc.to, Loads: tc.kind.Closes, Unload: tc.kind.Unload}
		find := func(r sim.Run) sim.Found {
			mode, _ := tc.kind.Way.Mode("")
			switch {
			case tc.kind.Air != nil:
				return tc.kind.Way.PlanAir(r, nil, taken)
			case tc.kind.Water != nil:
				return tc.kind.Way.PlanRiver(r, sim.RiverStops{}, taken)
			}
			return tc.kind.Way.PlanRail(r, nil, mode, nil, taken)
		}
		if f := find(run); f.IsOk {
			t.Errorf("%s: it finds a place where there is none: %+v", tc.kind.ID, f)
		}
		run.OwnFrom, run.OwnTo = true, true
		f := find(run)
		if !f.IsOk || slices.ContainsFunc(f.Stays, func(s sim.Stay) bool { return s.Kind == tc.stay }) || slices.ContainsFunc(f.Slots, func(s sim.Slot) bool { x, _, _ := s.Space(); return x.Name == tc.space.Name }) {
			t.Errorf("%s: with own cranes %+v", tc.kind.ID, f)
		}
	}
}

// The own works are cheaper and quicker, for as many as there is room for, and stay as long as somebody is inside.
func TestOwnWorks(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	var ids []int64
	for i, stop := range []string{uhrineves, uhrineves, billwerder} {
		id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", stop, sim.Train.Usual().Price, key(i))
		w.ok(err)
		ids = append(ids, id)
	}
	first, second, away := ids[0], ids[1], ids[2]
	brakes := []PartWish{{"brakes", original}}
	quote := func(id int64) CarrierWorkQuote {
		t.Helper()
		q, err := w.QuoteCarrierWork(ctx, w.ours, id, brakes, true, false)
		w.ok(err)
		return q
	}
	usual := quote(first)
	w.hasBuilt("rail", uhrineves, sim.Works, 1)
	q, now := quote(first), w.clock.now().UnixMilli()
	level := sim.Works.Level(1)
	if want := usual.Price * (100 - level.PartsOff) / 100; q.Price > want || q.Price < want-2*sim.Euro || q.EndsAt-now != (usual.EndsAt-now)*int64(100-level.WorkQuicker)/100 || q.Lines[0].Price+q.Lines[1].Price != q.Price {
		t.Errorf("own works: %+v, and somebody else: %+v", q, usual)
	}
	if other := quote(away); other.Price != usual.Price {
		t.Errorf("at the other stop, it costs %d and not %d", other.Price, usual.Price)
	}
	v, err := w.CareOfCarrier(ctx, w.ours, first)
	if err != nil || v.Works == nil || *v.Works != (WorksHere{uhrineves, int(level.PartsOff), level.WorkQuicker}) || v.Check.Price != q.Lines[1].Price {
		t.Errorf("care = %+v, %v", v.Works, err)
	}
	if err := w.WorkOnCarrier(ctx, w.ours, first, brakes, true, false, usual.Price, key(10)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for the usual price: %v", err)
	}
	cash := w.cash()
	w.ok(w.WorkOnCarrier(ctx, w.ours, first, brakes, true, false, q.Price, key(11)))
	if w.cash() != cash-q.Price || w.count(`SELECT sum(price)::int FROM carrier_work`) != int(q.Price) {
		t.Errorf("it cost %d, want %d", cash-w.cash(), q.Price)
	}
	inside := func() (list []int64) {
		for _, c := range w.rail(w.ours).Carriers {
			if c.InWorks {
				list = append(list, c.ID)
			}
		}
		return list
	}
	if got := inside(); !slices.Equal(got, []int64{first}) {
		t.Errorf("in the works: %v", got)
	}
	// There is only room for one. The one inside can have more work, and the other one goes to somebody else.
	if a, b := quote(first), quote(second); a.Price != q.Price || b.Price != usual.Price {
		t.Errorf("more work costs %d, and the next one pays %d", a.Price, b.Price)
	}
	land := w.lands()[0].ID
	if _, err := w.TearDownOnLand(ctx, w.ours, land, "works", key(12)); !errors.Is(err, ErrWorksBusy) {
		t.Errorf("torn down with somebody inside: %v", err)
	}
	if _, err := w.LeaveLand(ctx, w.ours, land, key(13)); !errors.Is(err, ErrWorksBusy) {
		t.Errorf("given up with somebody inside: %v", err)
	}
	w.hasBuilt("rail", uhrineves, sim.Works, 3)
	if b := quote(second); b.Price >= usual.Price {
		t.Error("the largest ones have no room for two")
	}
	w.hasBuilt("rail", uhrineves, sim.Works, 1)
	w.waitUntil(q.EndsAt)
	if got := inside(); len(got) != 0 {
		t.Errorf("still in the works: %v", got)
	}

	// A rule uses them, too.
	w.exec(`UPDATE carrier SET meters = 30000000, worn_meters = 30000000, worn_meter_tonnes = 30000000::bigint * 450, checked_meters = 30000000 WHERE id = $1`, second)
	cash = w.cash()
	w.ok(w.SetCarrierCare(ctx, w.ours, second, string(sim.CareRules), 40, 9_000*sim.Euro, key(14)))
	m := sim.Train.Machine
	part, _ := m.Part("brakes")
	paid := w.count(`SELECT coalesce(max(price), 0)::int FROM carrier_work WHERE carrier_id = ` + strconv.FormatInt(second, 10) + ` AND what = 'brakes'`)
	if want := m.Price(part, false) * (100 - level.PartsOff) / 100 / sim.Euro * sim.Euro; sim.Money(paid) != want || w.cash() >= cash {
		t.Errorf("the rule pays %d for the brakes, want %d", paid, want)
	}
	w.wantBooksInOrder()
}

// An energy store buys on a cheap day, costs nothing until a trip takes from it, and gets that back with a plan that
// is cancelled.
func TestEnergyStore(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.luck = luckIs(false, 0.5)
	id := w.buysBoat(dresden)
	w.hasBuilt("river", dresden, sim.EnergyStore, 1)
	land := func() LandView { t.Helper(); return w.river().Lands[0] }
	quote := func() CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
		w.ok(err)
		return p
	}
	v, usual := land(), quote()
	size := int64(sim.Boat.Machine.Energy.Tank)
	if v.Tank == nil || v.Tank.Amount != 0 || v.Tank.Size != size || v.Tank.Room != size || v.Tank.Ordered != nil || v.Tank.Offer.Price != (usual.Energy.Per100*96+50)/100 || placeOn(v, "1").Does["size"] != size {
		t.Fatalf("the store = %+v, and a trip pays %d for 100", v.Tank, usual.Energy.Per100)
	}
	offer := v.Tank.Offer.Price
	for _, tc := range []struct {
		name   string
		amount int64
		price  sim.Money
		want   string
	}{{"too little", 99, offer, "100 or more"}, {"too much", size + 1, offer, "there is room for"}, {"another price", 1_000, offer + 1, ErrOtherPrice.Error()}} {
		if err := w.OrderEnergy(ctx, w.ours, v.ID, tc.amount, tc.price, key(20)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	cash := w.cash()
	for range 2 {
		w.ok(w.OrderEnergy(ctx, w.ours, v.ID, 400, offer, key(21)))
	}
	if x := land().Tank; w.cash() != cash || x.Ordered == nil || x.Ordered.Amount != 400 || x.Ordered.Price != offer || x.Room != size-400 {
		t.Fatalf("after an order for %d: %+v", cash-w.cash(), x)
	}
	if err := w.OrderEnergy(ctx, w.ours, v.ID, 400, offer, key(22)); !errors.Is(err, ErrEnergyComes) {
		t.Errorf("two orders at once: %v", err)
	}
	w.waitUntil(land().Tank.Ordered.ArrivesAt)
	if x := land().Tank; x.Ordered != nil || x.Amount != 400 || x.Price != offer {
		t.Fatalf("after it has come: %+v", x)
	}

	// The trip takes all of it, and buys the rest.
	w.exec(`UPDATE carrier SET tank = 0 WHERE id = $1`, id)
	p := quote()
	e := sim.Boat.Machine.Energy
	if p.Energy.Own != 400 || p.Energy.OwnPer100 != offer || p.Energy.Buys <= 400 || p.Energy.Price != e.Costs(400, offer)+e.Costs(p.Energy.Buys-400, p.Energy.Per100) {
		t.Fatalf("energy = %+v", p.Energy)
	}
	cash = w.cash()
	departs := w.clock.now().Add(6 * time.Hour).UnixMilli()
	order := CarrierOrder{DepartsAt: &departs}
	p, err := w.QuoteCarrier(ctx, w.ours, id, order)
	w.ok(err)
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(23))
	w.ok(err)
	if x := land().Tank; w.cash() != cash-p.Cost || x.Amount != 0 || x.Price != 0 || w.count(`SELECT tank_value::int FROM line_land`) != 0 {
		t.Errorf("after the plan for %d of %d: %+v", cash-w.cash(), p.Cost, x)
	}
	w.ok(w.CancelCarrierTrip(ctx, w.ours, id, key(24)))
	if x := land().Tank; w.cash() != cash || x.Amount != 400 || x.Price != offer || w.count(`SELECT tank FROM carrier`) != 0 {
		t.Errorf("after the end of the plan: %+v, and %d in the bank, want %d", x, w.cash(), cash)
	}

	// What is dearer than today's price stays where it is, and a store that sleeps gives nothing.
	w.exec(`UPDATE line_land SET tank_value = 400 * 100000`)
	if p := quote(); p.Energy.Own != 0 {
		t.Errorf("it takes what is too dear: %+v", p.Energy)
	}
	w.exec(`UPDATE line_land SET tank_value = 400 * 100`)
	w.exec(`INSERT INTO yard_books (company_id, counted_at, next_at, active_at, is_asleep) VALUES ($1, $2, $2, $2, true)`, w.ours, w.clock.now())
	if p := quote(); p.Energy.Own != 0 {
		t.Errorf("a store that sleeps gives something: %+v", p.Energy)
	}
	if err := w.OrderEnergy(ctx, w.ours, v.ID, 400, land().Tank.Offer.Price, key(25)); !errors.Is(err, ErrNoStore) {
		t.Errorf("a store that sleeps orders something: %v", err)
	}
	w.exec(`DELETE FROM yard_books`)
	_, err = w.TearDownOnLand(ctx, w.ours, v.ID, "1", key(26))
	w.ok(err)
	if x := land(); x.Tank != nil || w.count(`SELECT (tank + tank_value)::int FROM line_land`) != 0 {
		t.Errorf("without the store: %+v", x.Tank)
	}
	w.wantBooksInOrder()
}

// Current has a price for each hour, but the store always gets the average of the day. So nobody earns more because he
// gets up in the night.
func TestCurrentForTheStore(t *testing.T) {
	w := newLines(t)
	l, err := w.line("rail")
	w.ok(err)
	usual, until := w.energyOffer(l, uhrineves, sim.EnergyStore.Level(1))
	cheapest, dearest := sim.Money(1<<40), sim.Money(0)
	for range 24 {
		now := w.energyPrice(l, uhrineves, w.clock.now())
		cheapest, dearest = min(cheapest, now), max(dearest, now)
		if price, _ := w.energyOffer(l, uhrineves, sim.EnergyStore.Level(1)); price != usual {
			t.Errorf("at %v, an order costs %d and not %d", w.Game.clock.Game(w.clock.now()), price, usual)
		}
		w.clock.advance(w.Game.clock.Real(time.Hour))
	}
	if usual <= cheapest || usual >= dearest || !until.Equal(w.Game.clock.DayStart(w.Game.clock.Day(until))) {
		t.Errorf("an order costs %d until %v, and the hours from %d to %d", usual, until, cheapest, dearest)
	}
}

// The customers of an own shed bring small orders that nobody else sees or takes. They come beside the market, and go
// with the shed.
func TestOwnGoodsShed(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	_, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", uhrineves, sim.Train.Usual().Price, key(1))
	w.ok(err)
	w.hasBuilt("rail", uhrineves, sim.GoodsShed, 1)
	land := w.lands()[0].ID
	market := len(w.rail(w.ours).Offers)
	w.exec(`INSERT INTO yard_books (company_id, counted_at, next_at, active_at) VALUES ($1, $2, $3, $2)`, w.ours, w.clock.now(), w.clock.now().Add(1000*time.Hour))
	comes := func() {
		t.Helper()
		w.ok(pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { return nextShedOrders(ctx, tx, land, w.clock.now()) }))
		w.events()
	}
	own := func(company int64) (list []LineOrderView) {
		for _, o := range w.rail(company).Offers {
			if o.IsOwn {
				list = append(list, o)
			}
		}
		return list
	}
	comes()
	list := own(w.ours)
	if len(list) != 1 || len(w.rail(w.ours).Offers) != market+1 || len(w.rail(w.rival).Offers) != market || list[0].From != uhrineves || list[0].Loads != sim.Train.Orders.OfShed().Loads[0] || list[0].Pay%(10*sim.Euro) != 0 {
		t.Fatalf("own orders = %+v, with %d and %d of %d in the list", list, len(w.rail(w.ours).Offers), len(w.rail(w.rival).Offers), market)
	}
	o := list[0]
	if err := w.TakeLineOrder(ctx, w.rival, o.ID, key(2)); !errors.Is(err, ErrOrderGone) {
		t.Errorf("somebody else takes it: %v", err)
	}
	if _, err := w.QuoteTake(ctx, w.rival, []int64{o.ID}, true); !errors.Is(err, ErrOrderGone) {
		t.Errorf("somebody else asks for it: %v", err)
	}
	comes()
	if again := own(w.ours); len(again) != 1 || again[0].ID != o.ID {
		t.Errorf("with one that waits, more come: %+v", again)
	}
	w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, key(3)))
	if x := w.rail(w.ours).Orders[0]; !x.IsOwn || x.State != "taken" {
		t.Errorf("after it was taken: %+v", x)
	}
	// A larger one has more, and cooled goods among them. So many are enough to see some.
	for range 40 {
		comes()
		for _, o := range own(w.ours) {
			if sim.CargoByID(o.Cargo).Trailer == sim.Reefer {
				t.Fatalf("a small shed has %s", o.Cargo)
			}
		}
		w.exec(`DELETE FROM line_order WHERE own_for IS NOT NULL AND state = 'open'`)
	}
	w.hasBuilt("rail", uhrineves, sim.GoodsShed, 3)
	cooled := 0
	for range 40 {
		comes()
		for _, o := range own(w.ours) {
			if sim.CargoByID(o.Cargo).Trailer == sim.Reefer {
				cooled++
			}
		}
		if n := len(own(w.ours)); n != 3 {
			t.Fatalf("a large shed has %d orders", n)
		}
		w.exec(`DELETE FROM line_order WHERE own_for IS NOT NULL AND state = 'open'`)
	}
	if cooled == 0 || placeOn(w.lands()[0], "1").Does["isCooled"] != 1 {
		t.Error("a large shed has no cooled goods")
	}
	// Nobody brings anything while it sleeps.
	w.exec(`UPDATE yard_books SET is_asleep = true`)
	if comes(); len(own(w.ours)) != 0 {
		t.Error("a shed that sleeps has new orders")
	}
	w.exec(`UPDATE yard_books SET is_asleep = false`)
	comes()
	_, err = w.TearDownOnLand(ctx, w.ours, land, "1", key(4))
	w.ok(err)
	if len(own(w.ours)) != 0 || len(w.rail(w.ours).Offers) != market || w.rail(w.ours).Orders[0].State != "taken" {
		t.Errorf("without the shed: %+v", own(w.ours))
	}
	w.passGame(13 * time.Hour)
	if len(own(w.ours)) != 0 {
		t.Error("the customers come to a shed that has gone")
	}
}

// An office makes the hired trucks at its stop cheaper, by the same amount wherever somebody sees or pays the price.
func TestOwnOffice(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	carrier, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", uhrineves, sim.Train.Usual().Price, key(1))
	w.ok(err)
	w.byHand()
	w.luck, w.isLineTest = luckIs(false, 0.5), false
	offer := func() LineOrderView {
		t.Helper()
		list := w.rail(w.ours).Offers
		return list[slices.IndexFunc(list, func(o LineOrderView) bool { return o.From == uhrineves })]
	}
	usual := offer()
	w.hasBuilt("rail", uhrineves, sim.LineOffice, 3)
	w.hasBuilt("rail", billwerder, sim.LineOffice, 2)
	o := offer()
	less := func(p sim.Money, percent sim.Money) sim.Money { return p * (100 - percent) / 100 }
	if o.ID != usual.ID || o.Hire.First.Price != less(usual.Hire.First.Price, 3) || o.Hire.Last.Price != less(usual.Hire.Last.Price, 2) {
		t.Fatalf("with two offices %+v, without any %+v", o.Hire, usual.Hire)
	}
	loads := sim.Money(o.Loads)
	first, last := o.Hire.First.Price*loads, o.Hire.Last.Price*loads
	if q, err := w.QuoteTake(ctx, w.ours, []int64{o.ID}, true); err != nil || q.Price != first {
		t.Errorf("taking it costs %d, %v, want %d", q.Price, err, first)
	}
	if q, err := w.QuoteTake(ctx, w.rival, []int64{o.ID}, true); err != nil || q.Price != usual.Hire.First.Price*loads {
		t.Errorf("for somebody without an office, it costs %d, %v", q.Price, err)
	}
	cash := w.cash()
	w.ok(w.TakeLineOrders(ctx, w.ours, []int64{o.ID}, true, first, key(2)))
	if w.cash() != cash-first {
		t.Errorf("paid %d, want %d", cash-w.cash(), first)
	}
	w.waitUntil(*w.rail(w.ours).Orders[0].Items[0].ArrivesAt)

	// On by themselves at the goal.
	isOn := true
	order := leaves(ids(w.rail(w.ours).Orders[0], "inStore"), w.rail(w.ours).Departures[0])
	order.GoOn = &isOn
	p, err := w.QuoteCarrier(ctx, w.ours, carrier, order)
	w.ok(err)
	if p.GoOn.Price != last {
		t.Errorf("the plan says %d for the trucks at the goal, want %d", p.GoOn.Price, last)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, carrier, order, p.Cost, key(3))
	w.ok(err)
	w.waitUntil(p.ArrivesAt - 1)
	paid := func() sim.Money {
		return sim.Money(-w.count(`SELECT coalesce(sum(e.amount), 0)::int FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.kind = 'hired_truck'`))
	}
	before := paid()
	w.waitUntil(p.ArrivesAt)
	if got := paid() - before; got != last {
		t.Errorf("the trucks at the goal cost %d, want %d", got, last)
	}
	for _, v := range w.lands() {
		want := usual.Hire.First.Price*loads - first
		if v.Stop == billwerder {
			want = usual.Hire.Last.Price*loads - last
		}
		if s := placeOn(v, "1").Saved; s == nil || s.Amount != want || s.Days < 1 || s.Days > 3 {
			t.Errorf("the office in %s has saved %+v, want %d", v.Stop, s, want)
		}
	}
	// What the page says about it follows from the same trucks.
	c, err := w.LandCatalogue(ctx, w.ours, "", uhrineves)
	w.ok(err)
	other, err := w.LandCatalogue(ctx, w.rival, "", uhrineves)
	w.ok(err)
	if got, want := c.Buildings[sim.LineOffice][2].Does["saves"], int64(wholeEuros((first+last)/2*3/100)); got != want {
		t.Errorf("a large office saves %d, want %d", got, want)
	}
	if x := other.Buildings[sim.LineOffice][2]; x.Does["saves"] != 0 || x.PaysBackDays == nil || *x.PaysBackDays <= *c.Buildings[sim.LineOffice][2].PaysBackDays {
		t.Errorf("for somebody without a train: %+v", x)
	}
	if v := placeOn(w.lands()[0], "1").Does["saves"]; v != c.Buildings[sim.LineOffice][2].Does["saves"] {
		t.Errorf("the office that stands there saves %d", v)
	}
	w.exec(`INSERT INTO yard_books (company_id, counted_at, next_at, active_at, is_asleep) VALUES ($1, $2, $2, $2, true)`, w.ours, w.clock.now())
	if x := offer(); x.Hire.First.Price != w.rail(w.rival).Offers[slices.IndexFunc(w.rail(w.rival).Offers, func(y LineOrderView) bool { return y.ID == x.ID })].Hire.First.Price {
		t.Error("an office that sleeps makes the trucks cheaper")
	}
	w.wantBooksInOrder()
}

// With an own crane, a train can still leave when all others have closed already. Without one, nothing is different.
func TestACraneReachesALateTrain(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", uhrineves, sim.Train.Usual().Price, key(1))
	w.ok(err)
	w.byHand()
	next := w.rail(w.ours).Departures[0]
	w.waitUntil(next - w.Game.clock.Real(40*time.Minute).Milliseconds())
	usual := w.rail(w.ours)
	if usual.Departures[0] <= next || usual.Carriers[0].ClosesMs != nil {
		t.Fatalf("without a crane, the first one is %d of %d", usual.Departures[0], next)
	}
	w.hasBuilt("rail", billwerder, sim.Crane, 3)
	if v := w.rail(w.ours); v.Departures[0] != next || v.Carriers[0].ClosesMs != nil || v.ClosesMs != usual.ClosesMs {
		t.Errorf("with a crane at the other stop: %v, closes %v", v.Departures, v.Carriers[0].ClosesMs)
	}
	if p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(nil, next)); err != nil || p.Why == nil {
		t.Errorf("it leaves without a crane at its stop: %v", err)
	}
	w.hasBuilt("rail", uhrineves, sim.Crane, 3)
	v := w.rail(w.ours)
	if c := v.Carriers[0].ClosesMs; v.Departures[0] != next || c == nil || *c != usual.ClosesMs/2 || w.rail(w.rival).Departures[0] == next {
		t.Errorf("with its own crane: %v, closes %v", v.Departures, c)
	}
	p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(nil, next))
	if err != nil || p.Why != nil {
		t.Errorf("it cannot leave with its crane: %v, %v", p.Why, err)
	}
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, leaves(nil, next), p.Cost, key(2))
	w.ok(err)
}

// The page turns these words in the bank into the names for each kind of line.
func TestWordsOfLandInTheBank(t *testing.T) {
	want := map[sim.LandKind]string{sim.Crane: "Crane", sim.GoodsShed: "Goods shed", sim.Works: "Works", sim.LineOffice: "Office", sim.EnergyStore: "Energy store"}
	for _, k := range sim.LandKinds {
		if got := landLevelName(k, 2); got != want[k]+", level 2" {
			t.Errorf("%s is called %q", k, got)
		}
	}
}

// An own crane changes nothing for all others: they are at the same places at the same time, whoever looks.
func TestACraneMovesNobodyElse(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.real()
	id := w.buysBoat(dresden)
	l, err := w.line("river")
	w.ok(err)
	at := func(l line) (list []string) {
		t.Helper()
		taken, err := w.takenOn(ctx, w.db, l, 0)
		w.ok(err)
		now := w.Game.clock.Moment(w.clock.now())
		for _, stop := range l.stops {
			for n := range sim.Berth.Count {
				for _, s := range sim.Berth.Slots(stop, n+1, now, 72*time.Hour) {
					if who := taken(s); who != nil {
						list = append(list, fmt.Sprint(s, who.ID))
					}
				}
			}
		}
		return list
	}
	usual := at(l)
	w.hasBuilt("river", dresden, sim.Crane, 3)
	p, err := w.planOne(ctx, w.db, w.ours, id, CarrierOrder{})
	w.ok(err)
	if len(usual) == 0 || !slices.Equal(at(p.line), usual) {
		t.Errorf("with a crane, others are at %v, and without at %v", at(p.line), usual)
	}
}

// A crane gives a boat its own berth, and nothing is quicker with it.
func TestACraneForABoat(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.luck = luckIs(false, 0.5)
	id := w.buysBoat(dresden)
	usual, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	w.ok(err)
	w.hasBuilt("river", dresden, sim.Crane, 3)
	w.hasBuilt("river", magdeburg, sim.Crane, 3)
	p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{})
	w.ok(err)
	if p.OwnCrane == nil || !p.OwnCrane.From || !p.OwnCrane.To || p.DepartsAt != usual.DepartsAt || p.ArrivesAt != usual.ArrivesAt {
		t.Errorf("with two cranes, it goes from %d to %d, and without from %d to %d: %+v", p.DepartsAt, p.ArrivesAt, usual.DepartsAt, usual.ArrivesAt, p.OwnCrane)
	}
	v := w.river()
	does := placeOn(v.Lands[0], "crane").Does
	if _, has := does["percentLess"]; has || does["earns"] != int64(sim.Crane.Level(3).Earns) {
		t.Errorf("the crane of a boat does %v", does)
	}
	if c, err := w.LandCatalogue(ctx, w.ours, "", dresden); err != nil || c.Buildings[sim.Crane][0].Does["percentLess"] != 0 {
		t.Errorf("the catalogue for a boat says %+v, %v", c.Buildings[sim.Crane], err)
	}
}
