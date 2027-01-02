package sim_test

import (
	"cmp"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The yards of the test companies. All luck there is apart from the other, so whoever has
// none plays exactly the same as before.

// served says when a truck was in the workshop.
type served struct {
	isServed bool
	since    int64 // metres
}

func (s served) isProtected() bool { return s.isServed && s.since < sim.ServiceEvery }

func (s served) after(isServed bool, meters int64) served {
	if isServed {
		s = served{isServed: true}
	}
	s.since += meters
	return s
}

// ownYard is what a company has built at home. Nil for nothing.
type ownYard struct {
	home   int
	levels map[sim.BuildingKind]int
	*market
	own *rand.Rand

	tank, coming sim.Tank
	comes        time.Duration
	loads        []offer
	looked, bill time.Duration
	calls        sim.Money // of strangers, for each bill

	yardLog
}

// yardLog is what the buildings have really done.
type yardLog struct {
	departures int // from home
	services   int
	serviceFor time.Duration
	protected  int64 // metres
	avoided    int
	filled     int64     // ml from the own station
	saved      sim.Money // against the price in the city
	taken      int       // own loads
	more       sim.Money // that they paid above the usual pay
	earned     sim.Money // from others
	costs      sim.Money
}

// build gives a company some buildings at home from the start.
func build(levels map[sim.BuildingKind]int) func(*firm) {
	return func(f *firm) {
		f.yard = &ownYard{levels: levels, market: f.market, own: rand.New(rand.NewPCG(uint64(len(f.cities)), 31))}
	}
}

func (y *ownYard) level(k sim.BuildingKind) sim.BuildingLevel {
	if y == nil {
		return sim.BuildingLevel{}
	}
	return k.Level(y.levels[k])
}

func (y *ownYard) serves(from spot) time.Duration {
	if l := y.level(sim.Workshop); l.Service > 0 && from.city == y.home && (!from.isServed || from.since >= sim.ServiceEvery) {
		return l.Service
	}
	return 0
}

// spares takes away the breakdown that a service avoids.
func (y *ownYard) spares(f fate, from spot, j journey) fate {
	l := y.level(sim.Workshop)
	if l.Service == 0 || !(from.isProtected() || j.ends.since < from.since || !from.isServed && j.ends.isServed) {
		return f
	}
	y.protected += j.Meters
	if f.breaks > 0 && l.IsAvoided(y.own) {
		f.breaks, f.breakdown = 0, sim.Breakdown{}
		y.avoided++
	}
	return f
}

// price is that of the own station today, if a truck leaves from there and there is
// enough in the tank.
func (y *ownYard) price(city int) sim.Money {
	if y.level(sim.FuelStation).Tank == 0 || y.home != city || y.tank.Ml < sim.Truck.Tank {
		return 0
	}
	return y.tank.Price()
}

// sets is what a truck takes along that leaves now.
func (y *ownYard) sets(from spot, j journey) {
	if y == nil || from.city != y.home {
		return
	}
	y.departures++
	if !from.isServed && j.ends.isServed || j.ends.isServed && j.ends.since < from.since {
		y.services++
		y.serviceFor += y.level(sim.Workshop).Service
	}
	if j.fuel.fill != nil && j.fuel.station.Stop == 0 && y.price(y.home) == j.fuel.fill.Price {
		p := j.fuel.fill.Price
		y.tank, _ = y.tank.Burn(j.fuel.fill.Ml)
		y.filled += j.fuel.fill.Ml
		y.saved += (y.fuel.inCity(y.cities[y.home].City, int(y.now/(24*time.Hour))) - p) * sim.Money(j.fuel.fill.Ml) / 1000
	}
}

// until lets everything happen in the yard.
func (y *ownYard) until(f *firm, t time.Duration) {
	if y == nil {
		return
	}
	for y.bill+sim.YardBillDays*24*time.Hour <= t {
		y.bill += sim.YardBillDays * 24 * time.Hour
		for kind := range y.levels {
			l := y.level(kind)
			f.cash += l.Earns - l.Costs
			y.earned, y.costs = y.earned+l.Earns, y.costs+l.Costs
		}
		if y.level(sim.Workshop).ServiceTrucks > 0 {
			f.cash += y.calls
		}
	}
	if y.coming.Ml > 0 && y.comes <= t {
		y.tank = sim.Tank{Ml: y.tank.Ml + y.coming.Ml, Value: y.tank.Value + y.coming.Value}
		y.coming = sim.Tank{}
	}
	if size := y.level(sim.FuelStation).Tank; size > 0 && y.coming.Ml == 0 && y.tank.Ml < size/2 {
		today := y.fuel.inCity(y.cities[y.home].City, int(t/(24*time.Hour)))
		y.coming, y.comes = sim.Tank{}.Fill(size-y.tank.Ml, today*sim.Money(100-y.level(sim.FuelStation).PercentOff)/100), t+sim.FuelComes
	}
}

func (y *ownYard) sees() []int {
	if y == nil || y.levels[sim.Office]+y.levels[sim.Depot] == 0 {
		return nil
	}
	list := []int{y.home}
	if n := y.level(sim.Office).Cities; n > 0 {
		list = append(list, y.near()[:n]...)
	}
	return list
}

// near are the other cities, the nearest one first.
func (y *ownYard) near() []int {
	var list []int
	for i := range y.cities {
		if i != y.home {
			list = append(list, i)
		}
	}
	slices.SortStableFunc(list, func(a, b int) int {
		return cmp.Compare(between[[2]string{y.starts[y.home], y.starts[a]}].meters, between[[2]string{y.starts[y.home], y.starts[b]}].meters)
	})
	return list
}

// offers are the own loads in a city.
func (y *ownYard) offers(city int, now time.Duration) []offer {
	if y == nil || city != y.home {
		return nil
	}
	n := y.level(sim.Depot).Loads
	if n > 0 && (y.looked == 0 || now >= y.looked+sim.NewOwnLoads) {
		y.looked = max(now, 1)
		y.loads = slices.DeleteFunc(y.loads, func(o offer) bool { return o.expires <= now })
		for len(y.loads) < n {
			c, i, ok := sim.PickOwnLoad(y.own, y.roads[city])
			if !ok {
				break
			}
			at, end := y.roads[city][i].From.ID, y.roads[city][i].To.ID
			r := between[[2]string{at, end}]
			o := here(sim.NewOffer(y.own, sim.EURules, c, sim.OwnLoadPay, r.meters, r.work), r.meters)
			to := slices.IndexFunc(y.cities, func(c cityOf) bool { return c.ID == y.roads[city][i].City })
			y.loads = append(y.loads, offer{Offer: o, trailer: sim.Curtain, to: to, at: at, end: end, road: r, perKm: float64(o.Reward) / float64(r.meters) * 1000, expires: now + o.OpenFor, deadline: now + o.DueIn})
		}
	}
	return slices.DeleteFunc(slices.Clone(y.loads), func(o offer) bool { return o.expires <= now })
}

type cityOf = city // a parameter has the same name

func (y *ownYard) take(city, i int) (o offer, ok bool) {
	if y == nil || city != y.home || i < 0 {
		return o, false
	}
	o = y.offers(city, y.now)[i]
	y.loads = slices.DeleteFunc(y.loads, func(x offer) bool {
		return x.at == o.at && x.end == o.end && x.Reward == o.Reward && x.deadline == o.deadline
	})
	y.taken++
	y.more += sim.Money(math.Round(float64(o.Reward) * (1 - 1/sim.OwnLoadPay)))
	return o, true
}

func (l *yardLog) add(o yardLog) {
	l.departures, l.services, l.avoided, l.taken = l.departures+o.departures, l.services+o.services, l.avoided+o.avoided, l.taken+o.taken
	l.serviceFor, l.protected, l.filled = l.serviceFor+o.serviceFor, l.protected+o.protected, l.filled+o.filled
	l.saved, l.more, l.earned, l.costs = l.saved+o.saved, l.more+o.more, l.earned+o.earned, l.costs+o.costs
}

// build is for somebody who builds later.
func (f *firm) build(home int, k sim.BuildingKind, level int) {
	if f.yard == nil {
		build(map[sim.BuildingKind]int{})(f)
		f.yard.home, f.yard.bill = home, f.now
		perDay, _ := earnsWithCalls(1, average.visits, f.points != nil)
		f.yard.calls = sim.Money(perDay * float64(sim.Euro) * sim.YardBillDays / sim.DefaultSpeed)
	}
	f.yard.levels[k] = level
}

// building returns level 0 for a wish that is none.
func (w wish) building() (k sim.BuildingKind, level int) {
	name, number, _ := strings.Cut(w.model, " ")
	level, _ = strconv.Atoi(number)
	return sim.BuildingKind(name), level
}

func TestYardNumbersMakeSense(t *testing.T) {
	for i, size := range sim.YardSizes {
		y := size.Terms()
		if (y.Grow == nil) != (i == len(sim.YardSizes)-1) || i > 0 && (y.Plots <= sim.YardSizes[i-1].Terms().Plots || size == sim.YardSizes[i-1] || sim.YardSizes[i-1].Next() != size) {
			t.Errorf("%s = %+v", size, y)
		}
		most := 0
		for _, k := range sim.BuildingKinds {
			most += y.Allows[k].Count
			if y.Allows[k].Level < 1 || y.Allows[k].Level > 3 {
				t.Errorf("%s in a %s yard: %+v", k, size, y.Allows[k])
			}
		}
		if most < y.Plots {
			t.Errorf("nobody can fill a %s yard", size)
		}
	}
	for _, k := range sim.BuildingKinds {
		before := sim.BuildingLevel{}
		for i, l := range k.Levels() {
			if l.Price < before.Price || l.Takes <= before.Takes || l.Costs <= before.Costs || l.Earns < before.Earns || l.Earns-l.Costs < before.Earns-before.Costs && k != sim.Office && k != sim.Museum ||
				l.Tank < before.Tank || l.PercentOff < before.PercentOff || l.Loads < before.Loads || l.FewerBreakdowns < before.FewerBreakdowns || k.Level(i+1) != l {
				t.Errorf("level %d of the %s = %+v", i+1, k, l)
			}
			before = l
		}
	}
	if (sim.Office.Level(0) != sim.BuildingLevel{}) || (sim.Office.Level(4) != sim.BuildingLevel{}) {
		t.Error("a level that does not exist does something")
	}
}

// The loads of a warehouse go everywhere alike, so they tell nothing about any city.
func TestOwnLoadsGoEverywhere(t *testing.T) {
	rng := rand.New(rand.NewPCG(4, 4))
	for _, city := range []string{"prague", "hamburg", "berlin", "kiel"} {
		roads := roadsFrom[city]
		cities, cargoes := map[string]int{}, map[string]int{}
		const n = 4_000
		for range n {
			c, i, ok := sim.PickOwnLoad(rng, roads)
			if !ok || !c.Carries(roads[i].From, roads[i].To) || c.Trailer != sim.Curtain {
				t.Fatalf("%s: %+v, %v", city, c, ok)
			}
			cities[roads[i].City]++
			cargoes[c.ID]++
		}
		usual := float64(n) / float64(len(cities))
		if len(cities) != len(roadsFrom)-1 || len(cargoes) != len(sim.Cargoes) {
			t.Errorf("%s: only %d cities and %d cargoes", city, len(cities), len(cargoes))
		}
		for to, count := range cities {
			if math.Abs(float64(count)-usual) > 6*math.Sqrt(usual) {
				t.Errorf("%d of %d loads from %s go to %s, want about %.0f", count, n, city, to, usual)
			}
		}
	}
	if _, _, ok := sim.PickOwnLoad(rng, nil); ok {
		t.Error("a load without a road")
	}
}

// What a building brings in a real week, in EUR, for companies that differ only in it. The
// simulation knows the bills, the breakdowns, the own loads and what an office sees. What a
// dispatcher costs less follows from what these companies did, and the calls of strangers
// have a simulation of their own.
type weekly struct {
	none  outcome
	gains map[sim.BuildingKind][]float64 // by level, all together
	full  map[string]float64             // percent of the income
	alone map[string]float64             // the same if nobody ever answers a call
	calls [3]float64                     // of strangers, by the number of service trucks
}

// It plays only for some kinds of buildings, and for the full yards if it has to.
func (p player) builds(trucks, worlds int, hasFull bool, kinds ...sim.BuildingKind) (w weekly) {
	const days = 28
	run := func(prepare func(*firm)) outcome { return p.run(trucks, worlds, days, prepare) }
	w = weekly{none: run(func(*firm) {}), gains: map[sim.BuildingKind][]float64{}, full: map[string]float64{}, alone: map[string]float64{}}
	for n := range w.calls {
		if n > 0 {
			perDay, _ := earnsWithCalls(n, p.visits, p.points != nil)
			w.calls[n] = 7 * perDay
		}
	}
	usual := w.none.perTruck * 7 * float64(trucks)
	gain := func(levels map[sim.BuildingKind]int) float64 {
		return run(build(levels)).perTruck*7*float64(trucks) - usual
	}
	const bills = 4
	for _, k := range kinds {
		for i, l := range k.Levels() {
			byBill := bills * float64(l.Earns-l.Costs) / float64(sim.Euro)
			if k == sim.Wash || k == sim.FuelStation || k == sim.Office && p.reach == 0 {
				w.gains[k] = append(w.gains[k], byBill) // hardly anything more
				continue
			}
			w.gains[k] = append(w.gains[k], gain(map[sim.BuildingKind]int{k: i + 1})+w.calls[l.ServiceTrucks])
		}
	}
	for name, levels := range map[string]map[sim.BuildingKind]int{
		"workshop, warehouse and office":       {sim.Workshop: 2, sim.Depot: 2, sim.Office: 2},
		"workshop, warehouse and fuel station": {sim.Workshop: 2, sim.Depot: 2, sim.FuelStation: 1},
	} {
		if !hasFull {
			break
		}
		g := gain(levels)
		w.full[name], w.alone[name] = 100*(g+w.calls[1])/usual, 100*g/usual
	}
	return w
}

// Every building pays for itself after some real weeks for a company with three trucks,
// none of them in a few days, and a full small yard is a help and no gold mine.
//
// With two worlds, chance decided about level 2 of the workshop. With so many as now, all of it
// takes an hour on GitHub, so each part of it has a job of its own there, see ci.yml.
func TestBuildingsPayForThemselves(t *testing.T) {
	const trucks, worlds = 3, 24
	both := func(hasFull bool, kinds ...sim.BuildingKind) (weekly, weekly) {
		return average.builds(trucks, worlds, hasFull, kinds...), average.with(wise).builds(trucks, worlds, hasFull, kinds...)
	}
	for _, part := range []struct {
		name  string
		kinds []sim.BuildingKind
	}{
		{"workshop", []sim.BuildingKind{sim.Workshop, sim.Wash, sim.FuelStation}}, // the other two follow from their bills
		{"warehouse", []sim.BuildingKind{sim.Depot}},
		{"office", []sim.BuildingKind{sim.Office}},
	} {
		t.Run(part.name, func(t *testing.T) {
			simple, wise := both(false, part.kinds...)
			for _, k := range part.kinds {
				simple.wantPaid(t, wise, k)
			}
		})
	}
	t.Run("full yard", func(t *testing.T) {
		simple, wise := both(true)
		for name := range simple.full {
			t.Logf("a full small yard with %s brings %.1f%% more for a simple player, and %.1f%% for a wise one. Without any calls, it is %.1f%% and %.1f%%", name, simple.full[name], wise.full[name], simple.alone[name], wise.alone[name])
			if simple.full[name] < 7 || simple.full[name] > 20 || wise.full[name] < 5 || wise.full[name] > 15 {
				t.Errorf("a full small yard with %s brings %.1f%% and %.1f%%", name, simple.full[name], wise.full[name])
			}
		}
	})
}

// wantPaid checks all levels of a building for this simple player, for a wise one, and for the
// simple one with a dispatcher who books all loads.
func (simple weekly) wantPaid(t *testing.T, wise weekly, k sim.BuildingKind) {
	t.Helper()
	saves := func(l sim.BuildingLevel) float64 {
		if l.PerLoad == 0 {
			return 0
		}
		loads := float64(simple.none.trips) / float64(simple.none.companies) / 4
		return loads * float64(sim.DispatcherPerLoad-l.PerLoad) / float64(sim.Euro)
	}
	before := [3]float64{}
	for i, l := range k.Levels() {
		gains := [3]float64{simple.gains[k][i], wise.gains[k][i], simple.gains[k][i] + saves(l)}
		best := math.Inf(1)
		var weeks [3]float64
		for j, g := range gains {
			weeks[j] = math.Inf(1)
			if g > before[j] {
				weeks[j] = float64(l.Price) / float64(sim.Euro) / (g - before[j])
			}
			best = min(best, weeks[j])
		}
		t.Logf("%-9s level %d costs %6d EUR. It brings %5.0f EUR in a real week for a simple player, %5.0f for a wise one and %5.0f with a dispatcher, and has paid for itself after %.1f, %.1f and %.1f weeks",
			k, i+1, l.Price/sim.Euro, gains[0], gains[1], gains[2], weeks[0], weeks[1], weeks[2])
		if best < 3.5 || best > 11 { // 4 to 10, and what chance does in so few worlds
			t.Errorf("level %d of the %s pays for itself after %.1f real weeks for whoever it is best for", i+1, k, best)
		}
		before = gains
	}
}

// Whoever builds first has ten trucks hardly any sooner than somebody who never does.
func TestYardsAreNoShortCutToTenTrucks(t *testing.T) {
	const trucks = 10
	yard := []wish{{"fuel 1", false}, {"warehouse 1", false}, {"workshop 1", false}, {"warehouse 2", false}, {"workshop 2", false}}
	for _, p := range []player{average, average.with(wise), seldom.with(wise)} {
		p.apart = 5
		way := func(first int, extra ...wish) (sum float64) {
			firms := inFirms(p, untilThen, slices.Insert(slices.Repeat([]wish{{"regional", true}}, trucks-1), first, extra...)...)
			for _, f := range firms {
				if len(f.bought) < trucks-1 {
					t.Fatal("a company never gets ten trucks")
				}
				sum += f.bought[trucks-2].Hours() / 24 / sim.DefaultSpeed / float64(len(firms))
			}
			return sum
		}
		usual := way(0)
		for _, first := range []int{0, 2, 4} {
			days := way(first, yard...)
			t.Logf("%-8s wise %-5v: ten trucks after %.1f real days with a yard after truck %d, and %.1f without one", p.name, p.points != nil, days, first+1, usual)
			if days < usual-0.5 {
				t.Errorf("a yard after truck %d is a short cut", first+1)
			}
		}
	}
}
