package sim_test

import (
	"cmp"
	"math"
	"math/rand/v2"
	"slices"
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
			o := sim.NewOffer(y.own, sim.EURules, c, sim.OwnLoadPay, r.meters, r.work)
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

func TestZZYard(t *testing.T) {
	type b = map[sim.BuildingKind]int
	for _, n := range []int{1, 3, 10} {
		for _, p := range []player{average, average.with(wise)} {
			worlds := map[int]int{1: 6, 3: 3, 10: 1}[n]
			none := p.run(n, worlds, 28, func(*firm) {})
			t.Logf("%d trucks, %s wise %v: %.0f EUR per truck in a real day", n, p.name, p.points != nil, none.perTruck)
			for _, levels := range []b{{sim.Workshop: 1}, {sim.Workshop: 2}, {sim.Workshop: 3}, {sim.Depot: 1}, {sim.Depot: 2}, {sim.Depot: 3}, {sim.Office: 1}, {sim.Office: 3}, {sim.Workshop: 2, sim.Depot: 2, sim.Office: 2}, {sim.Workshop: 2, sim.Depot: 2, sim.FuelStation: 1}} {
				o := p.run(n, worlds, 28, build(levels))
				y, weeks := o.yard, float64(o.companies*4)
				per := func(m sim.Money) float64 { return float64(m) / 100 / weeks }
				t.Logf("   %v: %+.0f EUR for the company in a real week. %.1f departures from home, %.2f services, %.0f%% of the km protected, %.2f avoided. %.0f l filled, saves %.0f EUR. %.2f own loads, %.0f EUR more. Earned %.0f, costs %.0f",
					levels, (o.perTruck-none.perTruck)*7*float64(n), float64(y.departures)/weeks, float64(y.services)/weeks, 100*float64(y.protected)/float64(o.meters), float64(y.avoided)/weeks,
					float64(y.filled)/1000/weeks, per(y.saved), float64(y.taken)/weeks, per(y.more), per(y.earned), per(y.costs))
			}
		}
	}
}
