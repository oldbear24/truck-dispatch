package game

import (
	"context"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// told notes who is told about which vehicle.
type told struct {
	mu   sync.Mutex
	list [][2]int64
}

func (n *told) listen(g *Game) {
	g.OnTruckChange = func(id int64) { n.add(0, id) }
	g.OnNextChange = n.add
}

func (n *told) add(company, truck int64) {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.list = append(n.list, [2]int64{company, truck})
}

func (n *told) take() [][2]int64 {
	n.mu.Lock()
	defer n.mu.Unlock()
	list := n.list
	n.list = nil
	return list
}

// withNextLoads has two trucks of ours and one of a rival with a next load that fills up
// in the city. Two more trucks have none, or one from before there were tanks.
func withNextLoads(t *testing.T) (w *world, other *Game, want [][2]int64) {
	t.Helper()
	w = newWorld(t)
	w.quiet()
	w.exec(`UPDATE world SET fuel_secret = '00000000-0000-4000-8000-000000000001'`) // or it could cost the same on two days
	w.start(w.db)
	w.clock.advance(2 * time.Hour) // four hours of the game before midnight
	second, old, idle := w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague"), w.has(w.ours, "bozena", "prague")
	w.park(2, "prague")
	send := func(company, truck int64, n int, hasNext bool) {
		must(t, w.Dispatch(t.Context(), company, Order{TruckID: truck, To: "hamburg"}, key(10*n)))
		if hasNext {
			next := Order{TruckID: truck, FreightID: w.offer("hamburg", "prague", 1_500*sim.Euro, 5*day, 9*day), Fuel: &FuelChoice{inTheCity, fillUp}}
			must(t, w.BookAsSeen(t.Context(), company, next, key(10*n+1)))
		}
	}
	send(w.ours, 1, 1, true)
	send(w.ours, second, 2, true)
	send(w.ours, old, 3, true)
	send(w.ours, idle, 4, false)
	send(w.rival, 2, 5, true)
	w.exec(`UPDATE booking SET fuel = NULL WHERE truck_id = $1`, old)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	return w, other, [][2]int64{{w.ours, 1}, {w.ours, second}, {w.rival, 2}}
}

// At midnight of the game, fuel has another price, and so has every next load. Each server
// tells that to its own players, once, and not a moment too early.
func TestNextLoadsAtMidnight(t *testing.T) {
	w, other, want := withNextLoads(t)
	price := func(g *Game) sim.Money {
		k, err := g.Trucks(t.Context(), w.ours, 1)
		must(t, err)
		return k[0].Next.Fuel.Stop.Price
	}
	servers := []*Game{w.Game, other}
	var heard [2]told
	var levels [2]fuelLevel
	w.clock.advance(w.Game.clock.DayStart(w.Game.clock.Day(w.clock.now())+1).Sub(w.clock.now()) - time.Millisecond)
	today := w.FuelToday()
	for i, g := range servers {
		heard[i].listen(g)
		levels[i] = g.fuelLevel()
		if after, err := g.tellFuelPrices(t.Context(), levels[i]); err != nil || after != levels[i] || len(heard[i].take()) != 0 {
			t.Errorf("server %d tells something before midnight, %v", i, err)
		}
		if p := price(g); p != today.Cities["hamburg"].Price {
			t.Errorf("server %d: the next load costs %d a litre before midnight, want %d", i, p, today.Cities["hamburg"].Price)
		}
	}
	w.clock.advance(time.Millisecond)
	tomorrow := w.FuelToday()
	if tomorrow.Day != today.Day+1 || tomorrow.Cities["hamburg"].Before != today.Cities["hamburg"].Price || tomorrow.Cities["hamburg"].Price == today.Cities["hamburg"].Price {
		t.Fatalf("prices = %+v and %+v, so this shows nothing", today.Cities["hamburg"], tomorrow.Cities["hamburg"])
	}
	for i, g := range servers {
		after, err := g.tellFuelPrices(t.Context(), levels[i])
		if list := heard[i].take(); err != nil || !slices.Equal(list, want) {
			t.Errorf("server %d has told %v, %v, want %v", i, list, err, want)
		}
		if p := price(g); p != tomorrow.Cities["hamburg"].Price {
			t.Errorf("server %d: the next load costs %d, want %+v", i, p, tomorrow.Cities["hamburg"])
		}
		if _, err := g.tellFuelPrices(t.Context(), after); err != nil || len(heard[i].take()) != 0 {
			t.Errorf("server %d tells it twice, %v", i, err)
		}
	}
}

// The same when an admin changes what fuel costs, and not for other prices. A server on
// which nobody has done that finds out by itself.
func TestNextLoadsWithNewPrices(t *testing.T) {
	w, other, want := withNextLoads(t)
	ctx, cancel := context.WithCancel(t.Context())
	var here, there told
	here.listen(w.Game)
	there.listen(other)
	var worker sync.WaitGroup
	worker.Go(func() { w.watchNextLoads(ctx) })
	defer worker.Wait()
	defer cancel()
	time.Sleep(100 * time.Millisecond) // it knows the prices now
	level := other.fuelLevel()
	hears := func() (list [][2]int64) {
		for end := time.Now().Add(30 * time.Second); time.Now().Before(end) && len(list) < len(want); time.Sleep(20 * time.Millisecond) {
			list = append(list, here.take()...)
		}
		return list
	}
	for _, name := range []string{"fuelPerLitre", "fuelGermany", "fuelCzechia", "fuelPoland", "fuelSlovakia", "fuelAustria"} {
		w.change(changes{name: new(int64(131))})
		if list := hears(); !slices.Equal(list, want) {
			t.Errorf("%s: told %v, want %v", name, list, want)
		}
		must(t, other.refreshPrices(t.Context()))
		next, err := other.tellFuelPrices(t.Context(), level)
		must(t, err)
		if list := there.take(); !slices.Equal(list, want) || next == level {
			t.Errorf("%s: the other server has told %v, want %v", name, list, want)
		}
		level = next
		mine, err := w.Trucks(t.Context(), w.ours, 1)
		must(t, err)
		theirs, err := other.Trucks(t.Context(), w.ours, 1)
		must(t, err)
		if !equalJSON(mine[0].Next, theirs[0].Next) || mine[0].Next.Fuel.Stop.Price != w.FuelToday().Cities["hamburg"].Price {
			t.Errorf("%s: the servers say %+v and %+v", name, mine[0].Next.Fuel, theirs[0].Next.Fuel)
		}
	}
	w.change(changes{"tollPerKm": new(int64(33)), "freightPay": new(int64(120))})
	time.Sleep(300 * time.Millisecond)
	must(t, other.refreshPrices(t.Context()))
	if next, err := other.tellFuelPrices(t.Context(), level); err != nil || next != level || len(here.take()) != 0 {
		t.Errorf("other prices are told, too, %v", err)
	}
}

// A stop closes or opens, and a next load leads past it. Its owner hears that from every
// server, and nobody else.
func TestNextLoadsPastAClosedStop(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 1_500*sim.Euro, 5*day, 9*day)}, keyA))
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("hamburg", "prague", 1_500*sim.Euro, 5*day, 9*day), Next: true, Fuel: &FuelChoice{along[6].ID, fillUp}}, keyB))
	w.exec(`UPDATE route_cache SET stops = '[]', stop_ids = '{}' WHERE from_city = 'prague'`) // the way back has other stops
	must(t, w.Dispatch(t.Context(), w.rival, Order{TruckID: 2, To: "prague"}, key(1)))        // and nobody has a next load here
	var here, there told
	here.listen(w.Game)
	there.listen(other)
	stationOf := func(g *Game) string {
		k, err := g.Trucks(t.Context(), w.ours, 1)
		must(t, err)
		if f := k[0].Next.Fuel; f.Stop != nil {
			return f.Stop.At
		}
		return ""
	}
	hears := func(what string, want [][2]int64) {
		t.Helper()
		must(t, w.tellClosedStops(t.Context()))
		other.refreshClosures(t.Context())
		must(t, other.tellClosedStops(t.Context()))
		for name, n := range map[string]*told{"one server": &here, "the other one": &there} {
			list := slices.DeleteFunc(n.take(), func(x [2]int64) bool { return x[0] == 0 }) // what everybody may know
			if !slices.Equal(list, want) {
				t.Errorf("%s: %s has told %v, want %v", what, name, list, want)
			}
		}
		must(t, w.tellClosedStops(t.Context()))
		if list := here.take(); len(list) != 0 {
			t.Errorf("%s: told %v again", what, list)
		}
	}
	if at := stationOf(w.Game); at != along[6].ID {
		t.Fatalf("it fills up at %q", at)
	}
	id := w.closeStop(along[6].ID, "building_work", 240*time.Hour)
	hears("closed", [][2]int64{{w.ours, 1}})
	if a, b := stationOf(w.Game), stationOf(other); a == along[6].ID || a != b {
		t.Errorf("it fills up at %q and %q", a, b)
	}
	must(t, w.EndClosure(t.Context(), id, opens))
	hears("open again", [][2]int64{{w.ours, 1}})
	if a, b := stationOf(w.Game), stationOf(other); a != along[6].ID || a != b {
		t.Errorf("it fills up at %q and %q", a, b)
	}
	w.closeStop(restAreas(60)[59].ID, "power_cut", 3*time.Hour)
	hears("somewhere else", nil)
	w.clock.advance(time.Hour)
	must(t, w.loadTrouble(t.Context()))
	_, err = w.loadClosures(t.Context())
	must(t, err)
	hears("open again as planned", nil)
}

// Two servers start together, or a world has two chains from before. Then there would be
// twice as many troubles, checks and closed stops for ever.
func TestOneChainOfEachKind(t *testing.T) {
	w := newWorld(t)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	w.chances, other.chances = true, true
	const chains = `SELECT count(*) FROM game_event WHERE done_at IS NULL AND kind IN ('next_closure', 'next_trouble', 'next_check')`
	for range 10 {
		w.exec(`DELETE FROM game_event WHERE kind IN ('next_closure', 'next_trouble', 'next_check')`)
		var starts sync.WaitGroup
		for _, g := range []*Game{w.Game, other} {
			starts.Go(func() {
				if err := g.startTrouble(t.Context()); err != nil {
					t.Error(err)
				}
			})
		}
		starts.Wait()
		if n := w.count(chains); n != 3 {
			t.Fatalf("%d events wait, want one of each kind", n)
		}
	}
	first := w.count(`SELECT min(id) FROM game_event WHERE kind = 'next_check'`)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT run_at + interval '1 minute', kind, payload FROM game_event WHERE kind IN ('next_closure', 'next_check')`)
	must(t, other.startTrouble(t.Context()))
	if n := w.count(chains); n != 3 || w.count(`SELECT min(id) FROM game_event WHERE kind = 'next_check'`) != first {
		t.Errorf("%d events wait, want only the first ones to stay", n)
	}
}

// Two admins, or an admin and chance, take the same stop at the same moment.
func TestNoStopClosesTwice(t *testing.T) {
	w, along := newPumps(t, 25*time.Minute)
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	for _, s := range along {
		var both sync.WaitGroup
		for _, g := range []*Game{w.Game, other} {
			both.Go(func() {
				if err := pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
					_, err := g.beginClosure(t.Context(), tx, sim.Closings[0], s.ID, 5*time.Hour, true)
					return err
				}); err != nil {
					t.Error(err)
				}
			})
		}
		both.Wait()
	}
	if n := w.count(`SELECT count(*) FROM closure`); n != len(along) {
		t.Errorf("%d closures of %d stops", n, len(along))
	}
}
