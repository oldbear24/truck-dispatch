package sim_test

import (
	"math"
	"math/rand/v2"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// vanRoad guesses the road between two places of a city for a van. The numbers
// come from the real roads there, with a guess for the speeds.
func vanRoad(a, b places.Place) road {
	east := (b.Lon - a.Lon) * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	km := 1.35 * 111.2 * math.Hypot(east, b.Lat-a.Lat)
	minutes := 5 + km*0.98 // slow in the streets, quick on the roads between the towns
	return road{int64(km * 1000), sim.Leg{Load: sim.Van.Handling, Drive: time.Duration(minutes * float64(time.Minute)), Unload: sim.Van.Handling}, nil}
}

// errands is what waits for vans in one city, without a database. It follows
// the same rules as the game.
type errands struct {
	rng   *rand.Rand
	fates *rand.Rand // for breakdowns
	roads []sim.Road
	real  []road
	now   time.Duration
	open  []errand
	city  game.City
	fuel  *fuelMarket

	comfort sim.HomeHelp // of the own home, which is always near
}

type errand struct {
	sim.Offer
	road              int
	expires, deadline time.Duration
}

func openErrands(city string, seed uint64) *errands {
	e := &errands{rng: rand.New(rand.NewPCG(seed, 5)), fates: rand.New(rand.NewPCG(seed, 13)), fuel: openPumps(seed)}
	e.city = game.StartCities[slices.IndexFunc(game.StartCities, func(c game.StartCity) bool { return c.ID == city })].City
	for _, a := range places.All() {
		for _, b := range places.All() {
			if a.City == city && b.City == city && a.ID != b.ID && sim.Van.Suits(rules(a).Kind) && sim.Van.Suits(rules(b).Kind) {
				e.roads, e.real = append(e.roads, sim.Road{From: rules(a), To: rules(b), City: city}), append(e.real, vanRoad(a, b))
			}
		}
	}
	return e
}

// tick clears what has expired and fills up again.
func (e *errands) tick() {
	e.open = slices.DeleteFunc(e.open, func(o errand) bool { return o.expires <= e.now })
	for len(e.open) < sim.Errands {
		e.add("")
	}
}

// add invents a load that starts at a place, or anywhere.
func (e *errands) add(at string) {
	var roads []sim.Road
	var index []int
	for i, r := range e.roads {
		if (at == "" || r.From.ID == at) && sim.ErrandDetour(e.real[i].work.Drive) == 0 && !slices.ContainsFunc(e.open, func(o errand) bool { return o.road == i }) {
			roads, index = append(roads, r), append(index, i)
		}
	}
	c, i, ok := sim.PickErrand(e.rng, roads)
	if !ok {
		panic("no small load can start at " + at)
	}
	r := e.real[index[i]]
	o := sim.Van.NewOffer(e.rng, sim.EURules, c, 1, r.meters, r.work)
	e.open = append(e.open, errand{o, index[i], e.now + o.OpenFor, e.now + o.DueIn})
}

// drive lets somebody use the van for a while. This player looks at the list
// after every trip and takes what earns most per hour, with the way to it. The
// van starts where a new one does, with a rested driver. After a breakdown, the
// player answers within a real minute.
func (e *errands) drive(home string, awake time.Duration) (c career, longest time.Duration) {
	const thinking = 4 * time.Minute // one real minute
	at, hours, free := home, sim.DriverHours{}, time.Duration(0)
	flea, tank := sim.Crew{Model: sim.ModelByID("flea"), Driver: sim.Driver{Wage: 100, Breakfast: e.comfort.Breakfast()}}, sim.Van.FullTank(sim.StandardRates.FuelPerLitre)
	for free < awake {
		departs := free + thinking
		for e.now+time.Hour <= departs {
			e.now += time.Hour
			e.tick()
		}
		if !slices.ContainsFunc(e.open, func(o errand) bool { return e.roads[o.road].From.ID == at }) {
			e.add(at)
		}
		type plan struct {
			career
			load  int
			drive time.Duration
			end   time.Duration
			hours sim.DriverHours
			rate  float64 // per hour
			tank  sim.Tank
		}
		work := func(load int, holds ...sim.Hold) plan {
			o := e.open[load]
			main := e.real[o.road].work
			main.Holds = holds
			legs, meters := []sim.Leg{main}, e.real[o.road].meters
			p := plan{career: career{trips: 1}, load: load, drive: main.Drive}
			if from := e.roads[o.road].From.ID; from != at {
				way := e.real[slices.IndexFunc(e.roads, func(r sim.Road) bool { return r.From.ID == at && r.To.ID == from })]
				legs, meters = []sim.Leg{{Drive: way.work.Drive}, main}, meters+way.meters
				p.short, p.shortMeters = 1, way.meters
			}
			p.meters, p.weight = meters, float64(e.real[o.road].meters)*o.Tonnes
			fuel := sim.Fuel{Tank: tank, Size: sim.Van.Tank, Burns: flea.Burns(sim.StandardRates, meters), Usual: sim.StandardRates.FuelPerLitre}
			if !fuel.HasReserve(sim.Van.Reserve) { // there are hardly any stations at the short roads
				legs = sim.Station{}.Pump(sim.Van, legs)
				fuel.Fill = &sim.Fill{Ml: fuel.Room(0), Price: e.fuel.inCity(e.city, int(departs/(24*time.Hour)))}
			}
			used := fuel.Result()
			p.tank = used.After
			segments, after := sim.PlanTrip(sim.EURules, hours.AfterIdle(e.comfort.Rested(sim.EURules), time.Unix(0, 0).Add(free), time.Unix(0, 0).Add(departs)), legs...)
			took := segments[len(segments)-1].End
			late := departs + took - o.deadline
			if late > 0 {
				p.late = 1
			}
			costs := sim.CostOf(sim.Van.Rates(sim.StandardRates), meters, segments)
			costs.Upkeep -= costs.Upkeep * sim.Money(e.comfort.Breakfast()) / 1000
			p.profit = sim.Payment(o.Reward, late) - costs.Total() + costs.Fuel - used.Costs
			p.end, p.hours, p.rate = departs+took, after, float64(p.profit)/(took+thinking).Hours()
			return p
		}
		best := work(0)
		for i := range e.open {
			if p := work(i); p.rate > best.rate {
				best = p
			}
		}
		if b, on, ok := sim.PickBreakdown(e.fates, best.drive); ok {
			best.rate = math.Inf(-1)
			for _, s := range []sim.ServiceTruck{sim.CheapService, sim.QuickService} {
				p := work(best.load, sim.Hold{Kind: sim.Repair, At: on, For: thinking + s.Comes + b.Takes})
				p.profit -= s.Price
				// In the evening, time is worth what the van earns.
				if p.rate = float64(p.profit) - 20*float64(sim.Euro)*(p.end-departs).Hours(); p.rate > best.rate {
					best = p
				}
			}
		}
		longest = max(longest, best.end-departs)
		at, hours, free, tank = e.roads[e.open[best.load].road].To.ID, best.hours, best.end, best.tank
		e.open = slices.Delete(e.open, best.load, best.load+1)
		c.add(best.career)
		c.lowest = min(c.lowest, c.profit)
	}
	return c, longest
}

// An evening with the van is worth it, and the truck stays the main income,
// even for somebody who never sleeps.
func TestVanIsWorthItAndTheTruckEarnsMore(t *testing.T) {
	const speed = sim.DefaultSpeed
	var truck sim.Money // of an ordinary player in a real day
	results := wholeYears()
	for _, r := range results {
		truck += r.greedy / sim.Money(len(results)) / sim.Money(playTime.Hours()/24/speed)
	}
	// Three hours in the evening, and a van that somebody watches all day long.
	play := func(real time.Duration, days uint64) (sum career, worst sim.Money) {
		worst = math.MaxInt64
		var mu sync.Mutex
		var wg sync.WaitGroup
		for _, c := range game.StartCities {
			wg.Go(inTurn(func() {
				for day := range days {
					e := openErrands(c.ID, day)
					e.tick()
					one, _ := e.drive(startOf(city{City: c.City, Character: sim.Character{Flavour: c.Flavour}}), time.Duration(float64(real)*speed))
					mu.Lock()
					sum.add(one)
					worst = min(worst, one.profit)
					mu.Unlock()
				}
			}))
		}
		wg.Wait()
		n := sim.Money(len(game.StartCities)) * sim.Money(days)
		sum.profit /= n
		return sum, worst
	}
	const evenings = 40
	evening, worst := play(3*time.Hour, evenings)
	always, _ := play(24*time.Hour, 5)
	n := float64(len(game.StartCities) * evenings)
	t.Logf("a van has %.2f t on board on average, also without a load", evening.weight/float64(evening.meters))
	t.Logf("the truck earns %d EUR in a real day, and %d EUR in 3 hours", truck/sim.Euro, truck/8/sim.Euro)
	t.Logf("the van earns %d EUR in an evening of 3 real hours with %.1f trips, which is %.0f%% of the truck's day. The worst evening brings %d EUR, %.0f%% of the trips begin with a short drive, and %.1f%% are late",
		evening.profit/sim.Euro, float64(evening.trips)/n, 100*float64(evening.profit)/float64(truck), worst/sim.Euro,
		100*float64(evening.short)/float64(evening.trips), 100*float64(evening.late)/float64(evening.trips))
	t.Logf("the van earns %d EUR in a real day if somebody watches it all the time, which is %.0f%% of the truck's day", always.profit/sim.Euro, 100*float64(always.profit)/float64(truck))
	if evening.profit < truck/8 || evening.profit > truck/3 || worst < truck/16 {
		t.Error("an evening with the van must earn as much as the truck in the same time, but not a third of its day")
	}
	if always.profit > truck*8/10 {
		t.Error("the truck must stay the main income")
	}
}

// Trips take from 15 to 30 real minutes, wherever the van stands.
func TestErrandsAreShort(t *testing.T) {
	shortest, longest, sum, n := time.Hour, time.Duration(0), time.Duration(0), 0
	for _, c := range game.StartCities {
		e := openErrands(c.ID, 1)
		starts := map[string]int{}
		for i, r := range e.roads {
			if work := e.real[i].work; sim.ErrandDetour(work.Drive) == 0 {
				starts[r.From.ID]++
				took := (sim.Clock{Speed: sim.DefaultSpeed}).Real(work.Load + work.Drive + work.Unload)
				shortest, longest, sum, n = min(shortest, took), max(longest, took), sum+took, n+1
			}
		}
		for _, p := range places.All() {
			if p.City == c.ID && sim.Van.Suits(sim.PlaceKind(p.Kind)) && starts[p.ID] < 2 {
				t.Errorf("only %d small loads can start at %s", starts[p.ID], p.ID)
			}
		}
	}
	t.Logf("%d roads, from %v to %v, on average %v", n, shortest, longest, (sum / time.Duration(n)).Round(time.Second))
	if shortest < 15*time.Minute || longest > 30*time.Minute {
		t.Error("want 15 to 30 minutes")
	}
}

func TestSmallLoadsAreFairAndProfitable(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	var income, costs sim.Money
	const n = 20_000
	for range n {
		drive := time.Duration(20+rng.IntN(61)) * time.Minute
		meters := int64(drive.Minutes() * 900)
		work := sim.Leg{Load: sim.Van.Handling, Drive: drive, Unload: sim.Van.Handling}
		c := sim.SmallCargoes[rng.IntN(len(sim.SmallCargoes))]
		o := sim.Van.NewOffer(rng, sim.EURules, c, 1, meters, work)
		fromAfar, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, sim.Leg{Drive: 90 * time.Minute}, work)
		if o.OpenFor+fromAfar[len(fromAfar)-1].End > o.DueIn {
			t.Fatalf("%+v cannot be delivered in time when taken last", o)
		}
		if o.Tonnes < 0.05 || o.Tonnes > 1 || math.Round(o.Tonnes*100)/100 != o.Tonnes || o.Reward%sim.Euro != 0 || o.Cargo != c.ID {
			t.Fatalf("strange offer %+v", o)
		}
		segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, work)
		cost := sim.CostOf(sim.Van.Rates(sim.StandardRates), meters, segments).Total()
		if o.Reward < cost {
			t.Fatalf("%+v costs %d", o, cost)
		}
		income, costs = income+o.Reward, costs+cost
	}
	t.Logf("average margin %.0f%%, average pay %.0f EUR", 100*(1-float64(costs)/float64(income)), float64(income)/n/100)
}

func TestVanCosts(t *testing.T) {
	segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, sim.Leg{Load: 20 * time.Minute, Drive: 50 * time.Minute, Unload: 20 * time.Minute})
	got := sim.CostOf(sim.Van.Rates(sim.StandardRates), 40_000, segments)
	if want := (sim.TripCosts{Fuel: 600, Tolls: 0, Wages: 2100, Upkeep: 120}); got != want { // 10 l per 100 km, no toll, 3 cents per km
		t.Errorf("costs = %+v, want %+v", got, want)
	}
	if sim.Truck.Rates(sim.StandardRates) != sim.StandardRates {
		t.Error("the standard rates are those of a truck")
	}
}

// Every load is for one type of vehicle, so no cargo may be for both.
func TestTypesShareNothing(t *testing.T) {
	seen := map[string]bool{}
	for _, v := range sim.VehicleTypes {
		if sim.VehicleTypeByID(v.ID).ID != v.ID {
			t.Errorf("%s is not found", v.ID)
		}
		for _, c := range v.Cargoes {
			if seen[c.ID] || sim.CargoByID(c.ID).ID != c.ID {
				t.Errorf("%s is there twice, or not found", c.ID)
			}
			seen[c.ID] = true
		}
	}
	for _, k := range sim.PlaceKinds {
		if sim.Van.Suits(k) != (k != sim.Customer && k != sim.Sight) || sim.Truck.Suits(k) != (k != sim.Customer && k != sim.Town && k != sim.Sight) {
			t.Errorf("place of the kind %s: van %v, truck %v", k, sim.Van.Suits(k), sim.Truck.Suits(k))
		}
	}
}
