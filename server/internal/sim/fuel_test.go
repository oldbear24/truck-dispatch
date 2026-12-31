package sim_test

import (
	"cmp"
	"fmt"
	"hash/fnv"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// The tanks of the test companies, and where they fill up.

// pump is a fuel station at a road.
type pump struct {
	stop          int // counted from 1 in the stops of the road
	kind, country string
	id            string
}

// pumpsAlong decides which stops of a road sell fuel, always the same ones. They are
// like those of 341 real roads: 2 every 100 km, and most of them are services.
func pumpsAlong(a, b places.Place, drive time.Duration, list []sim.Stop) (pumps []pump) {
	h := fnv.New64a()
	h.Write([]byte("fuel " + a.ID + " " + b.ID))
	rng := rand.New(rand.NewPCG(h.Sum64(), 23))
	for i, s := range list {
		if s.In > 0 || rng.Float64() > 0.235 {
			continue
		}
		p := pump{stop: i + 1, kind: "services", id: a.ID + b.ID + strconv.Itoa(i)}
		switch x := rng.Float64(); {
		case x < 0.12:
			p.kind = "fuel"
		case x < 0.21:
			p.kind = "parking"
		case x < 0.24:
			p.kind = "rest_area"
		}
		way := float64(s.At) / float64(drive)
		p.country = countryAt(a.Lon+way*(b.Lon-a.Lon), a.Lat+way*(b.Lat-a.Lat))
		pumps = append(pumps, p)
	}
	return pumps
}

// countryAt is that of the stops around a point.
func countryAt(lon, lat float64) string {
	const step = 10 // cells in a degree
	countries := countryCells()
	x, y := int(math.Floor(lon*step)), int(math.Floor(lat*step))
	for around := 0; around < 20; around++ {
		for dx := -around; dx <= around; dx++ {
			for dy := -around; dy <= around; dy++ {
				if c := countries[[2]int{x + dx, y + dy}]; c != "" && max(dx, -dx, dy, -dy) == around {
					return c
				}
			}
		}
	}
	return ""
}

var countryCells = sync.OnceValue(func() map[[2]int]string {
	const step = 10
	count := map[[2]int]map[string]int{}
	for _, s := range stops.All() {
		c := [2]int{int(math.Floor(s.Lon * step)), int(math.Floor(s.Lat * step))}
		if count[c] == nil {
			count[c] = map[string]int{}
		}
		count[c][s.Country]++
	}
	most := map[[2]int]string{}
	for c, n := range count {
		for country := range n {
			if best := most[c]; best == "" || n[country] > n[best] || n[country] == n[best] && country < best {
				most[c] = country
			}
		}
	}
	return most
})

// fuelMarket has the prices of a world. It remembers what always is the same.
type fuelMarket struct {
	sim.FuelPrices
	luck map[string]int64
	wave map[string][]int64 // by day
}

func openPumps(seed uint64) *fuelMarket {
	return &fuelMarket{sim.FuelPrices{Secret: []byte(strconv.FormatUint(seed, 10)), Usual: sim.StandardRates.FuelPerLitre, Countries: sim.FuelCountries}, map[string]int64{}, map[string][]int64{}}
}

func (m *fuelMarket) price(id, kind, country string, day int) sim.Money {
	luck, ok := m.luck[kind+id]
	if !ok {
		luck = m.Luck(kind, id)
		m.luck[kind+id] = luck
	}
	return m.At(kind, country, luck, m.waveOf(country, day))
}

func (m *fuelMarket) waveOf(country string, day int) int64 {
	for len(m.wave[country]) <= day {
		m.wave[country] = append(m.wave[country], m.Wave(country, len(m.wave[country])))
	}
	return m.wave[country][day]
}

func (m *fuelMarket) inCity(c game.City, day int) sim.Money {
	return m.price(c.ID, sim.CityStation, c.Country, day)
}

// tour is a trip that needs fuel.
type tour struct {
	sim.Crew
	tank   sim.Tank
	hours  sim.DriverHours // at the departure
	from   game.City
	day    int
	legs   []sim.Leg // the last one is that of the load
	meters []int64
	road   road // of the last one

	wish    wishFuel
	decided *filling // when the trip has begun
	pays    func(took time.Duration) (income sim.Money, isLate bool)

	atHome sim.Money // price of the own station where it begins, 0 for none
}

// wishFuel is what a player says about the fuel of a trip.
type wishFuel struct {
	isSet  bool // or the plan decides
	at     int  // -1 for nowhere, 0 for the city, and otherwise a pump of the road, counted from 1
	needed bool // buys only what the trip needs
}

// filling is what a truck does about its fuel on a trip.
type filling struct {
	station sim.Station
	fill    *sim.Fill
	needed  bool // buys only what the trip needs
}

// drive works out a trip with its fuel.
func (m *market) drive(t tour) (segments []sim.Segment, after sim.DriverHours, costs sim.TripCosts, end sim.Tank, f filling) {
	var meters int64
	for _, x := range t.meters {
		meters += x
	}
	plan := func(s *sim.Station) ([]sim.Segment, sim.DriverHours) {
		legs := t.legs
		if s != nil && m.isQuiet && s.Stop > 0 { // there, a driver can stand everywhere, so the road has no stops
			legs = slices.Clone(legs)
			l := &legs[s.Leg]
			l.Holds = append(slices.Clone(l.Holds), sim.Hold{Kind: sim.Refuel, At: s.At, For: sim.Truck.Refuel})
			slices.SortStableFunc(l.Holds, func(a, b sim.Hold) int { return cmp.Compare(a.At, b.At) })
		} else if s != nil {
			legs = s.Pump(t.Model.Type, legs)
		}
		return sim.PlanTrip(sim.EURules, t.hours, legs...)
	}
	if m.noTanks {
		segments, after = plan(nil)
		return segments, after, t.CostOf(sim.StandardRates, meters, segments), t.tank, f
	}
	fuel := sim.Fuel{Tank: t.tank, Size: t.Model.Type.Tank, Usual: sim.StandardRates.FuelPerLitre, Burns: t.Burns(sim.StandardRates, meters)}
	reserve := t.Model.Type.Reserve
	if t.decided != nil {
		f = *t.decided
	} else if list := m.stations(t); t.wish.isSet && t.wish.at < 0 && fuel.IsEnough() {
	} else if t.wish.isSet && t.wish.at >= 0 && fuel.Reaches(list[t.wish.at].Before) {
		f = fillAt(fuel, list[t.wish.at], t.wish.needed, reserve)
	} else if i := fuel.Choose(reserve, list, func(i int) (sim.Money, bool) {
		segments, _ := plan(&list[i])
		costs := t.CostOf(sim.StandardRates, meters, segments)
		income, isLate := t.pays(segments[len(segments)-1].End)
		return costs.Total() - costs.Fuel - income, isLate
	}); i >= 0 {
		f = fillAt(fuel, list[i], false, reserve)
	}
	if f.fill == nil {
		segments, after = plan(nil)
	} else {
		segments, after = plan(&f.station)
		segments, after, f = m.movePumps(t, f, fuel, segments, after)
	}
	fuel.Fill = f.fill
	costs = t.CostOf(sim.StandardRates, meters, segments)
	used := fuel.Result()
	costs.Fuel = used.Costs
	return segments, after, costs, used.After, f
}

func fillAt(f sim.Fuel, s sim.Station, needed bool, reserve int64) filling {
	ml := f.Room(s.Before)
	if needed {
		ml = f.Needed(s.Before, reserve)
	}
	if ml == 0 {
		return filling{}
	}
	return filling{s, &sim.Fill{Before: s.Before, Ml: ml, Price: s.Price}, needed}
}

// stations lists where a truck can fill up on a trip, the city first.
func (m *market) stations(t tour) []sim.Station {
	last := len(t.legs) - 1
	before, road := int64(0), t.meters[last]
	for _, x := range t.meters[:last] {
		before += x
	}
	list := []sim.Station{{Price: m.fuel.inCity(t.from, t.day)}}
	if t.atHome > 0 {
		list[0].Price = min(list[0].Price, t.atHome)
	}
	if t.road.pumps == nil {
		return list
	}
	var dry []sim.Segment // only if it matters when the truck gets there
	if len(t.legs[last].Shut) > 0 {
		dry, _ = sim.PlanTrip(sim.EURules, t.hours, t.legs...)
	}
	for _, p := range t.road.pumps() {
		at := t.road.work.Stops[p.stop-1].At
		way := before + int64(float64(road)*float64(at)/float64(t.legs[last].Drive))
		list = append(list, sim.Station{Leg: last, Stop: p.stop, At: at, Before: t.Burns(sim.StandardRates, way), Price: m.fuel.price(p.id, p.kind, p.country, t.day)})
		if there, ok := comesTo(dry, last, at); ok && isShut(t.legs[last], p.stop, there, 0) {
			list[len(list)-1].Before = math.MaxInt64 / 2 // it keeps its place in the list, but nobody can use it
		}
	}
	return list
}

// planFuel lets a player think about the fuel of the last trip that a truck has got. He
// knows the prices of today, and expects to pay at the next chance what he found on
// average before. If it is cheaper now, he fills up early, and if everything is
// expensive, he buys only what the trip needs.
func (f *firm) planFuel(a *asset) {
	last := len(a.trips) - 1
	t := a.trips[last].tour
	if f.noTanks {
		return
	}
	var meters int64
	for _, m := range t.meters {
		meters += m
	}
	fuel := sim.Fuel{Tank: t.tank, Size: t.Model.Type.Tank, Usual: sim.StandardRates.FuelPerLitre, Burns: t.Burns(sim.StandardRates, meters)}
	list := f.stations(t)
	cheapest := math.Inf(1)
	for _, s := range list {
		if fuel.Reaches(s.Before) {
			cheapest = min(cheapest, float64(s.Price))
		}
	}
	if f.expects == 0 {
		f.expects = cheapest
	}
	f.expects += (cheapest - f.expects) / 10
	// The next trip begins where this one ends, and there he knows the prices, too.
	there := f.cities[a.trips[last].to].Country
	next := 0.2*f.expects + 0.8*0.92*float64(f.fuel.At("services", there, 0, f.fuel.waveOf(there, t.day)))
	const stop = 8 * sim.Euro // what the time is worth
	from := a.stands
	if last > 0 {
		from = a.trips[last-1].ends
	}
	plan := func(w wishFuel) journey {
		o := a.trips[last].order
		o.wish, o.fate = w, fate{}
		return f.workOut(a.model, from, o, noAnswer)
	}
	best, most := wishFuel{isSet: true, at: -1}, 0.0
	if !fuel.IsEnough() {
		most = math.Inf(-1)
	}
	for i, s := range list {
		if !fuel.Reaches(s.Before) {
			continue
		}
		for _, needed := range []bool{false, true} {
			x := fillAt(fuel, s, needed, t.Model.Type.Reserve)
			if x.fill == nil {
				continue
			}
			worth := float64(x.fill.Ml)/1000*(next-float64(s.Price)) - float64(stop)
			if missing := fuel.Burns - fuel.Tank.Ml - x.fill.Ml; missing > 0 {
				worth -= float64(missing) / 1000 * (1.35*float64(fuel.Usual) - next)
			}
			if worth <= most {
				continue
			}
			w := wishFuel{true, i, needed}
			if usual, j := a.trips[last], plan(w); j.ends.free > j.deadline && usual.ends.free <= usual.deadline {
				continue // it would be late
			}
			best, most = w, worth
		}
	}
	x := a.trips[last].fate
	a.trips[last] = plan(best)
	a.trips[last].fate = x
}

// without returns the same player in a world in which fuel costs the same everywhere and
// nobody has to fill up, as before there were tanks.
func (p player) without() player {
	p.noTanks = true
	return p
}

// planning returns the same player, who also thinks about fuel.
func (p player) planning() player {
	p.plansFuel = true
	return p
}

// perLitre is what the trips paid for fuel, in cents.
func (o outcome) perLitre() float64 {
	litres := float64(o.meters) / 100_000 * sim.StandardRates.LitresPer100Km
	return float64(o.fuel) / litres
}

// Who never looks at fuel earns as much as before there were tanks: the plan fills up at
// good places, and that pays for the time. Who fills up early where it is cheap, and buys
// only a little where it is not, earns a little more.
func TestNobodyNeedsToThinkOfFuel(t *testing.T) {
	const days = 28
	for _, tc := range []struct {
		player
		trucks, worlds int // luck decides about 0.5% in 40 of them. For whoever thinks, 80 to 160 all say 1.6%.
	}{{average, 1, 40}, {average.with(wise), 3, 100}} {
		p, worlds := tc.player, tc.worlds
		p.apart = 4
		before, careless, plans := p.without().run(tc.trucks, worlds, days, nothing), p.run(tc.trucks, worlds, days, nothing), p.planning().run(tc.trucks, worlds, days, nothing)
		same, more := 100*(careless.perTruck/before.perTruck-1), 100*(plans.perTruck/careless.perTruck-1)
		show := func(o outcome) string {
			return fmt.Sprintf("%.0f EUR in a real day for %.1f cents a litre, with a stop on %.0f%% of the trips, and %.1f%% are late", o.perTruck, o.perLitre(), o.share(o.fills), o.share(o.late))
		}
		t.Logf("wise %-5v, %d trucks: %s before there were tanks.\nWho never thinks of fuel: %+.1f%%, %s.\nWho plans it: %+.1f%% on top of that, %s", p.points != nil, tc.trucks, show(before), same, show(careless), more, show(plans))
		if math.Abs(same) > 1.5 {
			t.Error("who does not care has to earn as much as before")
		}
		// The lower limit was 2% with 51 cities, and planning brought 3.2% and 2.3%. With 62, the
		// cheap country is near for everybody, so the plan finds more cheap stations by itself.
		if more < 1.5 || more > 6 {
			t.Error("fuel must be worth a look, and not more than that")
		}
		if careless.emergencies+plans.emergencies > 0 {
			t.Error("a tank was empty although the plan knew the way")
		}
	}
}

// Cheap fuel is no short cut either: whoever plans it has ten trucks hardly sooner than
// before there were tanks, and whoever never thinks of it not later. Fuel is a larger
// share of what is left for somebody who only takes the best pay, and who needs far
// longer than the others anyway, so planning may help that company a little more.
func TestGrowthWithCheapFuel(t *testing.T) {
	const trucks = 10
	way := func(p player) (sum float64) {
		p.apart = 5
		firms := inFirms(p, untilThen, slices.Repeat([]wish{{"regional", true}}, trucks-1)...)
		for _, f := range firms {
			if len(f.bought) < trucks-1 {
				t.Fatal("a company never gets ten trucks")
			}
			sum += f.bought[trucks-2].Hours() / 24 / sim.DefaultSpeed / float64(len(firms))
		}
		return sum
	}
	for _, p := range []player{average.with(wise), seldom.with(wise), average} {
		sooner := 0.5 // real days
		before, careless, plans := way(p.without()), way(p), way(p.planning())
		t.Logf("%-8s wise %-5v: ten trucks after %.1f real days before there were tanks, %.1f for somebody who never thinks of fuel and %.1f for somebody who plans it", p.name, p.points != nil, before, careless, plans)
		if p.points == nil {
			sooner = before * 5 / 100
		}
		if plans < before-sooner || careless < before-0.5 || careless > before+0.5 {
			t.Error("fuel changes how fast a company grows")
		}
	}
}

// Customers do not know that a driver has to fill up. A rested one who leaves at the last
// moment from the other end of the city still arrives in time.
func TestNobodyIsLateOnlyBecauseOfFuel(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	n, late := 0, 0
	for i, id := range longRoads() {
		r := between[id]
		o := sim.NewOffer(rng, sim.EURules, sim.Cargoes[0], 1, r.meters, r.work)
		stations := []sim.Station{{}}
		for _, p := range r.pumps() {
			stations = append(stations, sim.Station{Leg: 1, Stop: p.stop})
		}
		s := stations[i%len(stations)]
		segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, s.Pump(sim.Truck, []sim.Leg{{Drive: sim.ShortDrive}, r.work})...)
		if n++; o.OpenFor+segments[len(segments)-1].End > o.DueIn {
			late++
		}
	}
	t.Logf("%d of %d loads would be late", late, n)
	if late > n/1000 {
		t.Errorf("%d of %d loads cannot be delivered in time when taken last and with an empty tank", late, n)
	}
}

// The invented stations are like those of 341 real roads between the cities: about 2 in
// 100 km, and there is one every 25 minutes in the middle. One road in 50 has none.
func TestPumpsAreLikeTheRealOnes(t *testing.T) {
	var gaps []float64
	kinds, countries := map[string]int{}, map[string]int{}
	km, roads, none, n := 0.0, 0, 0, 0
	for i, id := range longRoads() {
		if i%10 > 0 {
			continue
		}
		r := between[id]
		last := time.Duration(0)
		km, roads = km+float64(r.meters)/1000, roads+1
		if len(r.pumps()) == 0 {
			none++
		}
		for _, p := range r.pumps() {
			at := r.work.Stops[p.stop-1].At
			gaps, last, n = append(gaps, (at-last).Minutes()), at, n+1
			kinds[p.kind]++
			countries[p.country]++
		}
	}
	slices.Sort(gaps)
	t.Logf("%.2f stations every 100 km, %.0f minutes apart in the middle, %d of %d roads have none, %v, %v", 100*float64(n)/km, gaps[len(gaps)/2], none, roads, kinds, countries)
	if every := 100 * float64(n) / km; every < 1.8 || every > 2.3 || gaps[len(gaps)/2] < 20 || gaps[len(gaps)/2] > 32 || none > roads/20 {
		t.Error("want 2.0, 25 minutes and 2%")
	}
	if kinds["services"] < n*7/10 || kinds["fuel"] < n/12 || countries["DE"] < n/3 || countries["CZ"] < n/8 || countries["PL"] < n/12 || countries["AT"] < n/15 || countries["SK"] < n/50 { // about as many as cities
		t.Errorf("%v in %v", kinds, countries)
	}
}
