package game

import (
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

func (w *world) free(city string) (ids []string) {
	w.t.Helper()
	list, err := w.FreeSites(w.t.Context(), city)
	must(w.t, err)
	for _, s := range list {
		ids = append(ids, s.ID)
	}
	return ids
}

func (w *world) visited(company int64, city string) {
	w.t.Helper()
	w.exec(`UPDATE city_visit SET city_id = $2 WHERE company_id = $1 AND trip_id IS NULL`, company, city)
}

// fill puts yards of other companies on all sites of a city but a few. The real list is
// long, and founding so many companies takes time.
func (w *world) fill(city string, keep int) {
	w.t.Helper()
	free := w.free(city)
	for i, id := range free[min(keep, len(free)):] {
		var company int64
		w.scan(&company, `INSERT INTO company (name, home_city, created_at) VALUES ($1, $2, $3) RETURNING id`, fmt.Sprintf("Neighbour %s %d", city, i), city, w.clock.now())
		w.exec(`INSERT INTO yard (company_id, city_id, is_home, since, site_id) VALUES ($1, $2, true, $3, $4)`, company, city, w.clock.now(), id)
	}
}

func TestEveryYardHasAPlace(t *testing.T) {
	w := newWorld(t)
	home := w.home().Site
	if home == nil || home.Name == "" || home.Lon == 0 || !slices.ContainsFunc(sites.In("prague"), func(s sites.Site) bool { return s.ID == home.ID }) || w.home().MovePrice != 0 {
		t.Fatalf("yard = %+v", w.home())
	}
	// Each new company gets one of its own, until there is none left.
	w.fill("prague", 2)
	free := w.free("prague")
	used := map[string]int{}
	for i := range 5 {
		id := w.found(string(rune('A'+i))+" Trans", "prague")
		list, err := w.Yards(t.Context(), id)
		must(t, err)
		used[list[0].Site.ID]++
	}
	if len(free) != 2 || used[free[0]] == 0 || used[free[1]] == 0 || len(w.free("prague")) != 0 {
		t.Errorf("the companies have %v, although %v were free", used, free)
	}
	if n, most := w.count(`SELECT count(*) FROM yard WHERE city_id = 'prague' AND shares_site`), w.count(`SELECT max(n) FROM (SELECT count(*) AS n FROM yard WHERE city_id = 'prague' GROUP BY site_id)`); n != 3 || most != 2 {
		t.Errorf("%d companies share a place, at most %d the same one", n, most)
	}
	if err := w.MoveYard(t.Context(), w.ours, w.home().ID, free[0], key(1)); !errors.Is(err, ErrSiteTaken) {
		t.Errorf("moving to the place of somebody else: %v", err)
	}
	// Nobody can buy land there.
	company := w.found("Far away", "kiel")
	w.visited(company, "prague")
	if _, err := w.BuyYard(t.Context(), company, "prague", "", key(2)); !errors.Is(err, ErrNoLand) {
		t.Errorf("buying land in a full city: %v", err)
	}
	if _, err := w.FreeSites(t.Context(), "atlantis"); !errors.Is(err, ErrNotFound) {
		t.Errorf("a city that does not exist: %v", err)
	}
}

func TestChooseAPlace(t *testing.T) {
	w := newWorld(t)
	w.earn(90_000 * sim.Euro)
	w.visited(w.ours, "hamburg")
	free := w.free("hamburg")
	if len(free) != len(sites.In("hamburg"))-1 { // the rival lives there
		t.Fatalf("free = %v", free)
	}
	list, err := w.Yards(t.Context(), w.rival)
	must(t, err)
	for site, want := range map[string]error{list[0].Site.ID: ErrSiteTaken, w.free("prague")[0]: errNoSite, "nowhere": errNoSite} {
		if _, err := w.BuyYard(t.Context(), w.ours, "hamburg", site, key(1)); !errors.Is(err, want) {
			t.Errorf("at %s: %v, want %v", site, err, want)
		}
	}
	news, err := w.YardNews(t.Context())
	must(t, err)
	id, err := w.BuyYard(t.Context(), w.ours, "hamburg", free[1], key(2))
	must(t, err)
	if y := w.yardIn("hamburg"); y.Site.ID != free[1] || y.MovePrice != sim.YardMove || slices.Contains(w.free("hamburg"), free[1]) {
		t.Errorf("yard = %+v, and %v are free", y, w.free("hamburg"))
	}
	if now, err := w.YardNews(t.Context()); err != nil || now == news {
		t.Errorf("nobody hears of the new yard: %d, %v", now, err)
	}
	// Moving there costs something each time, and at home it is free once.
	cash := w.cash()
	for range 2 {
		must(t, w.MoveYard(t.Context(), w.ours, id, free[0], key(3)))
	}
	if y := w.yardIn("hamburg"); y.Site.ID != free[0] || w.cash() != cash-sim.YardMove || !slices.Contains(w.free("hamburg"), free[1]) {
		t.Errorf("yard = %+v with %d in the bank", y, w.cash())
	}
	home := w.home()
	other := w.free("prague")
	must(t, w.MoveYard(t.Context(), w.ours, home.ID, other[0], key(4)))
	if y := w.home(); y.Site.ID != other[0] || w.cash() != cash-sim.YardMove || y.MovePrice != sim.YardMove {
		t.Errorf("yard = %+v with %d in the bank, want the first move for nothing", y, w.cash())
	}
	must(t, w.MoveYard(t.Context(), w.ours, home.ID, home.Site.ID, key(5)))
	if w.cash() != cash-2*sim.YardMove {
		t.Errorf("moving back costs %d", cash-sim.YardMove-w.cash())
	}
	if err := w.MoveYard(t.Context(), w.ours, home.ID, home.Site.ID, key(6)); !errors.Is(err, ErrSameSite) {
		t.Errorf("moving to where it is: %v", err)
	}
	if err := w.MoveYard(t.Context(), w.rival, home.ID, other[1], key(7)); !errors.Is(err, ErrNotFound) {
		t.Errorf("moving the yard of somebody else: %v", err)
	}
	if line := w.lines("land")[0]; *line.What != "Move" || *line.Yard != "prague" {
		t.Errorf("statement = %+v", line)
	}
	_, err = w.LeaveYard(t.Context(), w.ours, id, key(8))
	must(t, err)
	if !slices.Contains(w.free("hamburg"), free[0]) {
		t.Error("the place of a yard that was given up is not free")
	}
	w.wantBooksInOrder()
}

// Many companies want the same place at the same moment, some of them on another server.
func TestOnePlaceForOneCompany(t *testing.T) {
	w := newWorld(t)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	site := w.free("berlin")[0]
	var companies []int64
	for _, name := range []string{"One Trans", "Two Trans", "Three Trans", "Four Trans", "Five Trans", "Six Trans"} {
		id := w.found(name, "kiel")
		companies = append(companies, id)
		w.visited(id, "berlin")
	}
	w.change(changes{"yardPrices": new(int64(25))}) // so that all of them have the money
	must(t, other.refreshPrices(t.Context()))
	var wg sync.WaitGroup
	var mu sync.Mutex
	got := 0
	for i, id := range companies {
		wg.Go(func() {
			_, err := []*Game{w.Game, other}[i%2].BuyYard(t.Context(), id, "berlin", site, w.yardPrices().price(sim.YardLand), key(10+i))
			mu.Lock()
			defer mu.Unlock()
			if err == nil {
				got++
			} else if !errors.Is(err, ErrSiteTaken) {
				t.Errorf("company %d: %v", id, err)
			}
		})
	}
	wg.Wait()
	if got != 1 {
		t.Errorf("%d companies have got the same place", got)
	}
	// New companies at the same moment, more than there is room for.
	w.fill("plzen", 3)
	for i := range 7 {
		wg.Go(func() {
			if err := []*Game{w.Game, other}[i%2].FoundCompany(t.Context(), "New "+string(rune('A'+i)), "plzen", func(pgx.Tx, int64) error { return nil }); err != nil {
				t.Errorf("company %d: %v", i, err)
			}
		})
	}
	wg.Wait()
	if most := w.count(`SELECT max(n) FROM (SELECT count(*) AS n FROM yard WHERE city_id = 'plzen' GROUP BY site_id)`); most != 2 || len(w.free("plzen")) != 0 {
		t.Errorf("%d companies share one place, and %v are free", most, w.free("plzen"))
	}
}

// A yard from before there were places gets one when the server starts, and so does one
// whose place is not in the list any more. All others stay where they are.
func TestYardsGetAPlaceAtTheStart(t *testing.T) {
	w := newWorld(t)
	third := w.found("Third", "prague")
	before := w.home().Site.ID
	w.exec(`UPDATE yard SET site_id = 'gone-forever' WHERE company_id = $1`, w.rival)
	w.exec(`UPDATE yard SET site_id = NULL WHERE company_id = $1`, third)
	if list, err := w.Yards(t.Context(), w.rival); err != nil || list[0].Site != nil {
		t.Errorf("yard = %+v, %v", list, err)
	}
	if list, err := w.YardMap(t.Context()); err != nil || len(list) != 1 {
		t.Errorf("map = %+v, %v", list, err)
	}
	var wg sync.WaitGroup
	for range 2 { // two servers at once
		wg.Go(func() {
			if _, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities}); err != nil {
				t.Error(err)
			}
		})
	}
	wg.Wait()
	seen := map[string]bool{}
	for _, id := range []int64{w.ours, w.rival, third} {
		list, err := w.Yards(t.Context(), id)
		must(t, err)
		if s := list[0].Site; s == nil || seen[s.ID] || id == w.ours && s.ID != before {
			t.Errorf("company %d has %+v", id, s)
		} else {
			seen[s.ID] = true
		}
	}
}

func TestYardMap(t *testing.T) {
	w := newWorld(t)
	w.earn(90_000 * sim.Euro)
	must(t, w.Build(t.Context(), w.ours, w.home().ID, 1, sim.Wash, key(1)))
	list, err := w.YardMap(t.Context())
	must(t, err)
	if len(list) != 2 || list[0].Name != "Ours" || !list[0].IsBuilding || list[1].IsBuilding || list[1].City != "hamburg" || list[0].Site != *w.home().Site || len(list[0].Colours[0]) != 7 || len(list[0].Colours[1]) != 7 || list[0].Size != sim.SmallYard {
		t.Errorf("map = %+v", list)
	}
	w.exec(`UPDATE truck SET look = '{"paint": {"main": "#123456"}}' WHERE id = 1`)
	w.clock.advance(4 * time.Hour)
	w.events()
	if list, err = w.YardMap(t.Context()); err != nil || list[0].IsBuilding || list[0].Colours[0] != "#123456" {
		t.Errorf("map = %+v, %v", list, err)
	}
	w.exec(`UPDATE truck SET company_id = $1, number = 99 WHERE id = 1`, w.rival) // without a vehicle
	if list, err = w.YardMap(t.Context()); err != nil || len(list[0].Colours[0]) != 7 || list[0].Colours[0] == "#123456" {
		t.Errorf("map = %+v, %v without a vehicle", list, err)
	}
}
