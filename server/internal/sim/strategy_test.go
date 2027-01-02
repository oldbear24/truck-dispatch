package sim_test

import (
	"cmp"
	"math"
	"math/rand/v2"
	"os"
	"runtime"
	"runtime/debug"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The companies need little memory but leave a lot of rubbish behind, so clearing
// it less often saves a quarter of the time. The limit is for small machines, such as
// those of GitHub.
func TestMain(m *testing.M) {
	debug.SetGCPercent(400)
	debug.SetMemoryLimit(4 << 30)
	os.Exit(m.Run())
}

var atOnce = make(chan struct{}, runtime.GOMAXPROCS(0))

// inTurn lets only as many play at the same time as there are processors. All others
// would only wait, and need many gigabytes for it. Nothing in f may do so again.
func inTurn(f func()) func() {
	return func() {
		atOnce <- struct{}{}
		defer func() { <-atOnce }()
		f()
	}
}

// onLand are the cities of the world: those on the mainland, or those behind the sea with
// LAND=finland. No road leads from one land to another, so they have nothing to do with each other.
// landRates are the costs there.
var onLand, landRates = func() (list []game.StartCity, rates sim.Rates) {
	hasTolls := os.Getenv("LAND") != "finland"
	for _, c := range game.StartCities {
		if (c.Country == "FI") != hasTolls {
			list = append(list, c)
		}
	}
	rates = sim.StandardRates
	if !hasTolls {
		rates.TollPerKm = 0
	}
	return list, rates
}()

// placesOnLand are the places of these cities.
var placesOnLand = slices.DeleteFunc(slices.Clone(places.All()), func(p places.Place) bool {
	return !slices.ContainsFunc(onLand, func(c game.StartCity) bool { return c.ID == p.City })
})

// here is an offer on a road of this land.
func here(o sim.Offer, meters int64) sim.Offer {
	if landRates.TollPerKm == 0 {
		return o.WithoutTolls(meters, 1)
	}
	return o
}

type city struct {
	game.City
	sim.Character
	seasonal []string
	special  sim.Flavour
}

// sends reports whether a city has loads for a kind of special trailer in a
// season. Everybody may know that.
func (c city) sends(k sim.TrailerKind, s sim.Season) bool {
	return slices.ContainsFunc(c.specialGoods(s), func(g sim.Good) bool { return g.Trailer == k })
}

func (c city) specialGoods(s sim.Season) []sim.Good {
	_, seasonal := sim.Split(c.seasonal)
	return s.Goods(c.special.Sends, seasonal)
}

// calendar says what is different at some time of a world. The zero value is a
// world without seasons.
type calendar struct {
	season  func(now time.Duration) sim.Season
	isDry   bool     // a drought that never ends
	border  []string // cities that send for building material, nil for most worlds
	isPlain bool     // no special loads, no heavy ones and no weight checks, as before there were trailers
	noTanks bool     // fuel costs the same everywhere, and nobody has to fill up, as before there were tanks
	isOpen  bool     // no stop ever closes
}

func only(s sim.Season) calendar {
	return calendar{season: func(time.Duration) sim.Season { return s }}
}

func wholeYear(now time.Duration) sim.Season { return sim.DateOf(int(now / (24 * time.Hour))).Season }

func rules(p places.Place) sim.Place { return sim.Place{ID: p.ID, Kind: sim.PlaceKind(p.Kind)} }

// flavours returns what is public about the cities.
func flavours() (list []sim.Flavour) {
	for _, c := range onLand {
		list = append(list, c.Flavour)
	}
	return list
}

// randomWorld deals characters to the real cities, as the game does. In every
// second world some of them have changed in a new season.
func randomWorld(seed uint64) (cities []city) {
	rng := rand.New(rand.NewPCG(seed, 7))
	characters := sim.Deal(rng, flavours())
	if seed%2 == 1 {
		for i, c := range sim.Change(rng, characters, flavours(), 3) {
			characters[i] = c
		}
	}
	for i, c := range characters {
		cities = append(cities, city{onLand[i].City, c, onLand[i].Seasonal, onLand[i].Special()})
	}
	return cities
}

// market is the freight market of all cities without a database. It follows
// the same rules as the game, with an estimate for the roads.
type market struct {
	calendar
	rng    *rand.Rand
	cities []city
	others [][]sim.City  // where the loads of each city can go
	buyers [][]sim.City  // the same for special loads
	starts []string      // where a new truck stands in each city
	roads  [][]sim.Road  // and along which roads
	now    time.Duration // game time, in full hours
	open   [][]offer     // by city, as they were when somebody looked
	looked []time.Duration

	worn    *rand.Rand // for breakdowns because of worn parts
	extras  *rand.Rand // for special and heavy loads. All luck is apart from the other, so that none of it changes the usual freight.
	fates   *rand.Rand
	isQuiet bool // nothing happens on the road, and drivers can stop everywhere
	fuel    *fuelMarket

	closings *rand.Rand // for closed stops and the radio
	gates    *rand.Rand // for a border
	moved    int        // drivers who had to fill up somewhere else
}

type offer struct {
	sim.Offer
	trailer  sim.TrailerKind
	to       int
	at, end  string // places
	road     road
	isAid    bool
	perKm    float64 // cents
	risk     float64 // cents per km, what the weight costs on average
	expires  time.Duration
	deadline time.Duration
}

type road struct {
	meters int64
	work   sim.Leg
	pumps  func() []pump // nil for none
}

// between has the roads from place to place.
var between = func() map[[2]string]road {
	all := map[[2]string]road{}
	for _, a := range placesOnLand {
		for _, b := range placesOnLand {
			all[[2]string{a.ID, b.ID}] = estimate(a, b)
		}
	}
	return all
}()

// estimate guesses the road from one place to another. Short drives within a
// city follow the real roads there: those are 1.47 times as long as a straight
// line on average. The speed leaves some time for traffic lights.
func estimate(a, b places.Place) road {
	const degree = 111.2 // km
	east := (b.Lon - a.Lon) * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	km := degree * math.Hypot(east, b.Lat-a.Lat)
	if a.City == b.City {
		km *= 1.47
		return road{int64(km * 1000), sim.Leg{Drive: time.Duration(km / 40 * float64(time.Hour))}, nil}
	}
	km *= 1.25
	drive := time.Duration(km / 72 * float64(time.Hour))
	list := stopsAlong(a.ID+" "+b.ID, drive)
	return road{int64(km * 1000), sim.Leg{Load: time.Hour, Drive: drive, Unload: time.Hour, Stops: list}, sync.OnceValue(func() []pump { return pumpsAlong(a, b, drive, list) })} // there are many roads, and most of them have no trips
}

// near are how many other cities get every road that freight can use. The rest
// gets one for each cargo, as in the road plan of the game.
const near = 8

// roadsFrom has the roads for the freight of a city, as when the game has
// learned them.
var roadsFrom = func() map[string][]sim.Road {
	roads := map[string][]sim.Road{}
	for _, c := range onLand {
		distance := func(o game.StartCity) float64 {
			return math.Hypot((o.Lon-c.Lon)*math.Cos(c.Lat*math.Pi/180), o.Lat-c.Lat)
		}
		others := slices.Clone(onLand)
		slices.SortFunc(others, func(a, b game.StartCity) int { return cmp.Compare(distance(a), distance(b)) })
		isFar := map[string]bool{}
		for _, o := range others[min(near+1, len(others)):] { // the first one is the city itself
			isFar[o.ID] = true
		}
		served := map[string]bool{} // cargo and far city
		for _, a := range placesOnLand {
			for _, b := range placesOnLand {
				r := sim.Road{From: rules(a), To: rules(b), City: b.City}
				carries := func(id string) bool { return sim.CargoByID(id).Carries(r.From, r.To) }
				if a.City == c.ID && isFar[b.City] {
					isNew := false
					goods := slices.Concat(c.Sends, c.Seasonal)
					if len(sim.AidRoads([]sim.Road{r})) > 0 {
						goods = append(goods, "aid")
					}
					goods = append(goods, c.More.Sends...)
					for _, id := range goods {
						if (id == "aid" || carries(id)) && !served[id+b.City] {
							served[id+b.City], isNew = true, true
						}
					}
					if isNew {
						roads[a.City] = append(roads[a.City], r)
					}
					continue
				}
				if a.City == c.ID && b.City != c.ID && (slices.ContainsFunc(c.Sends, carries) || slices.ContainsFunc(c.Seasonal, carries) || slices.ContainsFunc(c.More.Sends, carries) || len(sim.AidRoads([]sim.Road{r})) > 0) {
					roads[a.City] = append(roads[a.City], r)
				}
			}
		}
	}
	return roads
}()

// startOf returns where a new truck stands in a city.
func startOf(c city) string {
	var list []sim.Place
	for _, p := range places.All() {
		if p.City == c.ID {
			list = append(list, rules(p))
		}
	}
	return c.Sort(list)[0].ID
}

func openMarket(cities []city, seed uint64, when calendar) *market {
	m := &market{calendar: when, rng: rand.New(rand.NewPCG(seed, 1)), cities: cities, open: make([][]offer, len(cities)), looked: make([]time.Duration, len(cities)), extras: rand.New(rand.NewPCG(seed, 19)), worn: rand.New(rand.NewPCG(seed, 37)), fates: rand.New(rand.NewPCG(seed, 13)), fuel: openPumps(seed), closings: rand.New(rand.NewPCG(seed, 29)), gates: rand.New(rand.NewPCG(seed, 41))}
	for from := range cities {
		var others, buyers []sim.City
		for to, c := range cities {
			if to != from {
				others = append(others, sim.City{ID: c.ID, Character: c.Character})
				c.Needs = c.special.Needs
				buyers = append(buyers, sim.City{ID: c.ID, Character: c.Character})
			}
		}
		m.others, m.buyers, m.roads = append(m.others, others), append(m.buyers, buyers), append(m.roads, roadsFrom[cities[from].ID])
	}
	for i, c := range cities {
		m.starts = append(m.starts, startOf(c))
		m.tick(i)
		for m.count(i, special) < c.SpecialLoads() && !when.isPlain && m.extras.Float64() < 0.8 {
			m.addSpecial(i)
		}
	}
	return m
}

// memory is longer than any offer stays open, so what was before it makes no
// difference to a market.
const memory = 72 * time.Hour

// look returns what is open in a city. A truck sees only the city where it is,
// so the market there catches up when somebody looks, and nobody has to work out
// all the others in every hour.
func (m *market) look(city int) []offer {
	now := m.now
	for m.now = max(m.looked[city]+time.Hour, now-memory); m.now <= now; m.now += time.Hour {
		m.tick(city)
	}
	m.now, m.looked[city] = now, now
	return m.open[city]
}

// tick is what happens in a market in an hour.
func (m *market) tick(city int) {
	c := m.cities[city]
	m.open[city] = slices.DeleteFunc(m.open[city], func(o offer) bool { return o.expires <= m.now })
	for range sim.Restock(m.rng, c.Character, m.count(city, usual)) {
		for m.add(city, true); m.open[city][len(m.open[city])-1].group() == heavy; {
			m.add(city, true) // like in the game, those do not count
		}
	}
	if m.isDry && isRiverPort(c) {
		for range sim.Restock(m.rng, c.Character, m.count(city, aid)) {
			m.addAid(city)
		}
	}
	if m.border != nil {
		for range sim.RestockBorder(m.gates, m.count(city, aid)) {
			m.addForBorder(city)
		}
	}
	if !m.isPlain {
		for range sim.RestockSpecial(m.extras, c.Character, m.count(city, special)) {
			m.addSpecial(city)
		}
	}
}

// group is what counts together for the number of offers.
type group int

const (
	usual group = iota
	aid
	special
	heavy // on top of the usual ones, so that nobody has a smaller choice who never takes one
)

func (o offer) group() group {
	switch {
	case o.isAid:
		return aid
	case o.trailer != sim.Curtain:
		return special
	case !o.isSafe():
		return heavy
	}
	return usual
}

// isSafe says whether every truck can take it that comes from the factory, without
// any risk.
func (o offer) isSafe() bool { return o.trailer == sim.Curtain && sim.TooHeavy(o.Tonnes) == 0 }

func isRiverPort(c city) bool {
	return slices.Contains(game.RiverPorts, c.ID)
}

func (m *market) count(city int, g group) (n int) {
	for _, o := range m.open[city] {
		if o.group() == g {
			n++
		}
	}
	return n
}

func (m *market) today() (s sim.Season) {
	if m.season != nil {
		s = m.season(m.now)
	}
	return s
}

func (m *market) add(from int, canBeHeavy bool) {
	c := m.cities[from]
	sends, _ := sim.Split(c.Sends)
	seasonal, _ := sim.Split(c.seasonal)
	m.put(m.rng, from, c.Character, m.today().Goods(sends, seasonal), m.others[from], m.roads[from], false, canBeHeavy)
}

func (m *market) addSpecial(from int) {
	c := m.cities[from]
	m.put(m.extras, from, c.Character, c.specialGoods(m.today()), m.buyers[from], m.roads[from], false, true)
}

func (m *market) addAid(from int) {
	var roads []sim.Road
	for _, i := range sim.AidRoads(m.roads[from]) {
		roads = append(roads, m.roads[from][i])
	}
	m.put(m.rng, from, sim.AidSender, sim.AidGoods, m.others[from], roads, true, false)
}

// addForBorder does the same as the game, where not every city has a road for it.
func (m *market) addForBorder(from int) {
	var towns []sim.City
	for _, id := range m.border {
		if id != m.cities[from].ID {
			towns = append(towns, sim.City{ID: id, Character: sim.Ordinary})
		}
	}
	roads := slices.DeleteFunc(slices.Clone(m.roads[from]), func(r sim.Road) bool {
		return !slices.ContainsFunc(towns, func(c sim.City) bool { return c.ID == r.City }) || !slices.ContainsFunc(sim.BorderGoods, func(g sim.Good) bool { return g.Carries(r.From, r.To) })
	})
	if len(roads) > 0 {
		m.put(m.gates, from, sim.BorderPay(m.cities[from].Character), sim.BorderGoods, towns, roads, true, false)
	}
}

func (m *market) put(rng *rand.Rand, from int, sender sim.Character, goods []sim.Good, others []sim.City, roads []sim.Road, isAid, canBeHeavy bool) {
	c, ok := sim.PickLoad(rng, goods, others, roads)
	if !ok {
		panic("no load from " + m.cities[from].ID)
	}
	to := slices.IndexFunc(m.cities, func(other city) bool { return other.ID == c.To.ID })
	at, end := roads[c.Road].From.ID, roads[c.Road].To.ID
	r := between[[2]string{at, end}]
	o := here(sim.NewOffer(rng, sim.EURules, c.Cargo, sim.PayFactor(sender, c.To.Character), r.meters, r.work), r.meters)
	if canBeHeavy && !m.isPlain {
		o = sim.Overload(m.extras, o)
	}
	m.open[from] = append(m.open[from], offer{Offer: o, trailer: c.Cargo.Trailer, to: to, at: at, end: end, road: r, isAid: isAid,
		perKm: float64(o.Reward) / float64(r.meters) * 1000, risk: riskOf(o, r.meters) / float64(r.meters) * 1000, expires: m.now + o.OpenFor, deadline: m.now + o.DueIn})
}

// pays returns what the customer pays if a trip that begins then takes so long.
func (o offer) pays(departs time.Duration) func(time.Duration) (sim.Money, bool) {
	return func(took time.Duration) (sim.Money, bool) {
		late := departs + took - o.deadline
		return sim.Payment(o.Reward, late), late > 0
	}
}

// riskOf is what a player who thinks expects to pay for the weight, in cents: the
// fine, the other truck, and some hours that are lost.
func riskOf(o sim.Offer, meters int64) float64 {
	if sim.TooHeavy(o.Tonnes) == 0 {
		return 0
	}
	return sim.CheckChance(meters) * float64(sim.Fine(o.Tonnes)+sim.CheapHelp.Price+100*sim.Euro)
}

func (m *market) take(from, i int) offer {
	o := m.open[from][i]
	m.open[from] = slices.Delete(m.open[from], i, i+1)
	if m.count(from, usual) == 0 {
		m.add(from, false)
	}
	return o
}

// notes are what a player knows from own visits: the pay per km of all offers
// seen in each city. That is a part of the notebook in the game.
type notes []struct{ sum, offers float64 }

func (n notes) add(city int, open []offer) {
	for _, o := range open {
		if o.isSafe() {
			n[city].sum, n[city].offers = n[city].sum+o.perKm, n[city].offers+1
		}
	}
}

// usual is what a player expects from a city, and from any for -1.
func (n notes) usual(city int) float64 {
	seen := struct{ sum, offers float64 }{}
	if city >= 0 {
		seen = n[city]
	}
	if seen.offers == 0 { // never been there, so expect the average
		for _, c := range n {
			seen.sum, seen.offers = seen.sum+c.sum, seen.offers+c.offers
		}
	}
	return seen.sum / seen.offers
}

// knowledge is what a player expects in a city.
type knowledge interface{ usual(city int) float64 }

// A strategy gives points to an offer. The player takes the one with the most.
type strategy func(o offer, k knowledge) float64

func bestPay(o offer, _ knowledge) float64      { return o.perKm }
func lookingAhead(o offer, k knowledge) float64 { return o.perKm - o.risk + k.usual(o.to) }

const (
	testWorlds = 16
	playTime   = 120 * 24 * time.Hour // game time, a month of real time
	thinking   = time.Hour            // between two trips
)

// career is what one truck did in the whole time.
type career struct {
	profit, lowest sim.Money // the end, and the most that it was behind on the way
	trips, late    int
	aid            float64 // tonnes
	short          int     // drives within a city, before a load
	shortMeters    int64
	shortCosts     sim.Money
	meters         int64   // of a van
	weight         float64 // the same times the tonnes on board
}

func (c *career) add(o career) {
	c.profit, c.lowest = c.profit+o.profit, min(c.lowest, o.lowest)
	c.trips, c.late, c.aid = c.trips+o.trips, c.late+o.late, c.aid+o.aid
	c.short, c.shortMeters, c.shortCosts = c.short+o.short, c.shortMeters+o.shortMeters, c.shortCosts+o.shortCosts
	c.meters, c.weight = c.meters+o.meters, c.weight+o.weight
}

func play(m *market, home int, points strategy) (c career) {
	monday := time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)
	city, free, n := home, time.Duration(0), make(notes, len(m.cities))
	at := m.starts[home]
	hours := sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}
	truck := sim.Crew{Model: sim.ModelByID("bozena"), Driver: sim.Usual}
	tank := sim.Truck.FullTank(sim.StandardRates.FuelPerLitre)
	for free < playTime {
		departs := free + thinking
		for m.now+time.Hour <= departs {
			m.now += time.Hour
		}
		open := m.look(city)
		best, most := 0, math.Inf(-1)
		n.add(city, open)
		for i, o := range open {
			if p := points(o, n); p > most && o.trailer == sim.Curtain {
				best, most = i, p
			}
		}
		o := m.take(city, best)
		legs, meters := []sim.Leg{o.road.work}, []int64{o.road.meters}
		if o.at != at {
			short := between[[2]string{at, o.at}]
			legs, meters = []sim.Leg{short.work, o.road.work}, []int64{short.meters, o.road.meters}
			alone, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, short.work)
			c.add(career{short: 1, shortMeters: short.meters, shortCosts: sim.CostOf(landRates, short.meters, alone).Total()})
		}
		legs = m.road(legs, m.fate(legs, o.road), noAnswer, o.Tonnes)
		segments, after, costs, left, _ := m.drive(tour{Crew: truck, tank: tank, hours: hours.AfterIdle(sim.EURules, monday.Add(free), monday.Add(departs)), from: m.cities[city].City,
			day: int(departs / (24 * time.Hour)), legs: legs, meters: meters, road: o.road, pays: o.pays(departs)})
		city, at, hours, free, tank = o.to, o.end, after, departs+segments[len(segments)-1].End, left
		if free > o.deadline {
			c.late++
		}
		c.trips++
		if o.isAid {
			c.aid += o.Tonnes
		}
		c.profit += sim.Payment(o.Reward, free-o.deadline) - costs.Total()
		c.profit -= onTheRoad(segments, noAnswer, o.Tonnes)
		c.lowest = min(c.lowest, c.profit)
	}
	return c
}

// result is what both players earned in one world, on average over all home
// cities, and the worst that happened to the one who takes the best pay.
type result struct {
	greedy, ahead sim.Money
	poorest       sim.Money // earned from the worst home city
	lowest        sim.Money // most that somebody was behind
	all           career    // of everybody who takes the best pay
	margin        float64   // of all loads in percent, before empty trips
	losses        float64   // percent of all loads
}

func (r result) gain() float64 { return 100 * (float64(r.ahead)/float64(r.greedy) - 1) }

func compare(cities []city, seed uint64, when calendar) result {
	r := result{poorest: math.MaxInt64}
	for home := range cities {
		greedy := play(openMarket(cities, seed, when), home, bestPay)
		ahead := play(openMarket(cities, seed, when), home, lookingAhead)
		r.greedy += greedy.profit / sim.Money(len(cities))
		r.ahead += ahead.profit / sim.Money(len(cities))
		r.poorest, r.lowest = min(r.poorest, greedy.profit), min(r.lowest, greedy.lowest)
		r.all.add(greedy)
	}
	r.margin, r.losses = margin(cities, seed, when)
	return r
}

// margin looks at the loads of many opening days.
func margin(cities []city, seed uint64, when calendar) (percent, losses float64) {
	var income, costs sim.Money
	n, lost := 0, 0
	for day := range uint64(20) {
		for _, open := range openMarket(cities, 1000*seed+day, when).open {
			for _, o := range open {
				if !o.isSafe() {
					continue
				}
				segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, o.road.work)
				cost := sim.CostOf(landRates, o.road.meters, segments).Total()
				income, costs, n = income+o.Reward, costs+cost, n+1
				if o.Reward < cost {
					lost++
				}
			}
		}
	}
	return 100 * (1 - float64(costs)/float64(income)), 100 * float64(lost) / float64(n)
}

// inWorlds compares both players in many worlds at the same time.
func inWorlds(n int, when calendar, world func(seed uint64) []city) []result {
	results := make([]result, n)
	var wg sync.WaitGroup
	for i := range results {
		wg.Go(inTurn(func() { results[i] = compare(world(uint64(i)), uint64(i), when) }))
	}
	wg.Wait()
	return results
}

// The goal of the characters: it matters most where a truck ends up, in every
// world. Whoever always takes the best pay per km lives, also a beginner from a
// poor home city. Whoever also looks at what the destination usually offers
// earns clearly more.
func TestDestinationMattersInEveryWorld(t *testing.T) {
	destinationMatters(t, wholeYears())
}

// wholeYears plays many worlds through the seasons. It takes long, and more than
// one test needs the results, so they are worked out once. Nobody may change
// them.
var wholeYears = sync.OnceValue(func() []result {
	return inWorlds(testWorlds, calendar{season: wholeYear}, randomWorld)
})

// The same must be true if a season never ended, and none may be much better
// than the others.
func TestDestinationMattersInEverySeason(t *testing.T) {
	const worlds = 6
	best, worst := sim.Money(0), sim.Money(math.MaxInt64)
	for _, s := range sim.Seasons {
		t.Run(string(s), func(t *testing.T) {
			income := destinationMatters(t, inWorlds(worlds, only(s), randomWorld))
			best, worst = max(best, income), min(worst, income)
		})
	}
	if float64(best) > 1.08*float64(worst) {
		t.Errorf("in the best season, a company earns %d EUR and in the worst one %d EUR", best/sim.Euro, worst/sim.Euro)
	}
}

// destinationMatters returns what both players earn on average.
func destinationMatters(t *testing.T, played []result) (income sim.Money) {
	results := slices.Clone(played) // sorted below
	average, all := 0.0, career{}
	for i, r := range results {
		all.add(r.all)
		income += (r.greedy + r.ahead) / 2 / sim.Money(len(results))
		average += r.gain() / float64(len(results))
		if r.gain() < 8 {
			t.Errorf("world %d: looking ahead earns only %.1f%% more", i, r.gain())
		}
		if r.poorest < 20_000*sim.Euro || r.lowest < -1_000*sim.Euro {
			t.Errorf("world %d: taking the best pay earned %d EUR from the worst home city, and was %d EUR behind at one point",
				i, r.poorest/sim.Euro, -r.lowest/sim.Euro)
		}
		// The characters move money between cities, but freight as a whole pays
		// as in TestOffersAreFairAndProfitable. There are other worlds than
		// these, so they must keep a distance from the limit of 50%.
		if r.margin < 30 || r.margin > 49.5 || r.losses > 1 {
			t.Errorf("world %d: average margin %.1f%%, and %.1f%% of all loads lose money", i, r.margin, r.losses)
		}
	}
	if average < 15 {
		t.Errorf("looking ahead earns %.1f%% more on average, want at least 15%%", average)
	}
	// Most loads wait at another place than the truck, but the way to them is
	// only a small part of the work.
	share, costs := 100*float64(all.short)/float64(all.trips), 100*float64(all.shortCosts)/float64(all.profit)
	if share < 30 || share > 90 || costs > 8 {
		t.Errorf("%.0f%% of all trips begin with a short drive, and that costs %.1f%% of the profit", share, costs)
	}
	t.Logf("%.0f%% of all trips begin with a short drive, %.1f km long on average, which costs %.1f%% of the profit. %.1f%% arrive late",
		share, float64(all.shortMeters)/float64(all.short)/1000, costs, 100*float64(all.late)/float64(all.trips))
	slices.SortFunc(results, func(a, b result) int { return cmp.Compare(a.gain(), b.gain()) })
	show := func(name string, r result) {
		t.Logf("%-13s %+5.1f%%: best pay %d EUR, looking ahead %d EUR, worst home city %d EUR, margin %.1f%%, %.1f%% losses", name, r.gain(),
			r.greedy/sim.Euro, r.ahead/sim.Euro, r.poorest/sim.Euro, r.margin, r.losses)
	}
	t.Logf("%d worlds, looking ahead earns %+.1f%% on average", len(results), average)
	show("worst world", results[0])
	show("median world", results[len(results)/2])
	show("best world", results[len(results)-1])
	return income
}

// A drought that lasts for the whole time shows what helping is worth. Nobody gets
// rich because the rivers are dry. Whoever only wants to help earns about as much as
// in a usual summer: a real drought lasts 2.5 real days, and helping others should not
// cost anything. But it must not become a gold mine, so 5% more is the limit. In 48
// worlds it was 1.6% more.
func TestHelpingInADroughtIsNeitherATrapNorAGoldMine(t *testing.T) {
	const worlds = 16 // in 4, luck decides about 2%
	summer, dry := only(sim.Summer), only(sim.Summer)
	dry.isDry = true
	helping := func(cities []city) strategy {
		return func(o offer, n knowledge) float64 {
			points := lookingAhead(o, n)
			if o.isAid {
				points += 1_000
			}
			if isRiverPort(cities[o.to]) {
				points += 500
			}
			return points
		}
	}
	thinking := func([]city) strategy { return lookingAhead }
	unwise := func([]city) strategy { return bestPay }
	type player struct {
		when  calendar
		plays func([]city) strategy
	}
	players := []player{{summer, thinking}, {summer, unwise}, {dry, thinking}, {dry, helping}}
	sums := make([]career, len(players)*worlds)
	var wg sync.WaitGroup
	for i := range sums {
		wg.Go(inTurn(func() {
			seed, p := uint64(i/len(players)), players[i%len(players)]
			cities := randomWorld(seed)
			for home := range cities {
				sums[i].add(play(openMarket(cities, seed, p.when), home, p.plays(cities)))
			}
		}))
	}
	wg.Wait()
	total := make([]career, len(players))
	for i, c := range sums {
		total[i%len(players)].add(c)
	}
	perCompany := func(c career) float64 {
		return float64(c.profit/sim.Euro) / float64(worlds*len(onLand))
	}
	usual, simple, clever, helper := perCompany(total[0]), perCompany(total[1]), perCompany(total[2]), perCompany(total[3])
	if clever > 1.10*usual || clever < 0.95*usual || helper > 1.05*usual || helper < 0.80*usual || helper < simple {
		t.Errorf("a player who thinks earns %.0f EUR without and %.0f EUR during a drought, one who only helps %.0f EUR, and one who never thinks %.0f EUR", usual, clever, helper, simple)
	}
	// Whoever helps can bring much more than his part of the goal.
	tenDays := float64(worlds*len(onLand)) * playTime.Hours() / 240
	casual, eager := total[2].aid/tenDays, total[3].aid/tenDays
	if goal := float64(sim.DroughtGoal(100)) / 100; eager < 2*goal {
		t.Errorf("the goal is %.0f t for each company, but one that only helps brings %.0f t in ten game days", goal, eager)
	}
	t.Logf("in a usual summer %.0f EUR, or %.0f EUR for the best pay. In a drought %.0f EUR and %.0f t in ten game days, and only helping %.0f EUR and %.0f t",
		usual, simple, clever, casual, helper, eager)
}

// What changes with the season is public. A good and a poor city with the same
// flavour change in the same way, so nobody can tell them apart by it.
func TestSeasonsTellNothingAboutACharacter(t *testing.T) {
	for _, s := range sim.Seasons {
		t.Run(string(s), func(t *testing.T) {
			t.Parallel()
			seasonTellsNothing(t, s)
		})
	}
}

func seasonTellsNothing(t *testing.T, s sim.Season) {
	type sum struct{ loads, wanted, pay float64 }
	seen := map[string]*sum{}
	for seed := range uint64(250) {
		for _, when := range []sim.Season{"", s} {
			cities := randomWorld(seed)
			for i, open := range openMarket(cities, seed, only(when)).open {
				side := "poor"
				if cities[i].Loads >= 5 {
					side = "good"
				}
				for _, o := range open {
					if sim.TooHeavy(o.Tonnes) > 0 {
						continue
					}
					// The pay without what the character adds to it.
					fair := o.perKm / sim.PayFactor(cities[i].Character, cities[o.to].Character)
					for _, key := range []string{side + string(when), side + string(when) + cities[i].ID} {
						if seen[key] == nil {
							seen[key] = &sum{}
						}
						seen[key].loads++
						seen[key].pay += fair
						if slices.Contains(s.Wanted(), o.Cargo) {
							seen[key].wanted++
						}
					}
				}
			}
		}
	}
	more := func(key, city string) (wanted, pay float64) {
		before, now := seen[key+city], seen[key+string(s)+city]
		return now.wanted/now.loads - before.wanted/before.loads, (now.pay / now.loads) / (before.pay / before.loads)
	}
	goodShare, goodPay := more("good", "")
	poorShare, poorPay := more("poor", "")
	if math.Abs(goodShare-poorShare) > 0.03 || math.Abs(goodPay/poorPay-1) > 0.03 || goodShare < 0.06 {
		t.Errorf("in %s, good cities send %.2f more of what is wanted and pay %.3f times as much, poor ones %.2f and %.3f", s, goodShare, goodPay, poorShare, poorPay)
	}
	t.Logf("in %s, %.0f%% more loads are of the cargo that is wanted, and loads pay %.3f times as much", s, 100*(goodShare+poorShare)/2, (goodPay+poorPay)/2)
}

// Without characters there is nothing to know, so the gain above comes from
// them and not from the way the two players are compared.
func TestDestinationIsNothingWithoutCharacters(t *testing.T) {
	average := 0.0
	const worlds = 4
	for _, r := range inWorlds(worlds, calendar{}, func(uint64) (alike []city) {
		for _, c := range onLand {
			alike = append(alike, city{c.City, sim.Ordinary, c.Seasonal, c.Special()})
		}
		return alike
	}) {
		average += r.gain() / worlds
	}
	if average > 3 {
		t.Errorf("looking ahead earns %.1f%% more in a world where all cities are alike", average)
	}
}

// Checks the public table: a typing mistake would only show as a dull city.
func TestStartCitiesMakeSense(t *testing.T) {
	senders := map[string]int{}
	for _, c := range game.StartCities {
		if len(c.Seasonal) < 2 {
			t.Errorf("%s has only %v in some seasons", c.Name, c.Seasonal)
		}
		for _, cargo := range c.Seasonal {
			senders[cargo]++
		}
	}
	for _, c := range sim.SeasonalCargoes {
		if senders[c.ID] < 3 {
			t.Errorf("only %d cities send %s", senders[c.ID], c.ID)
		}
		delete(senders, c.ID)
	}
	if len(senders) > 0 {
		t.Errorf("%v is not seasonal", senders)
	}
	// What a normal trailer carries is enough for every city, and nobody finds
	// nothing for a special one.
	hasPort := map[string]bool{}
	for _, p := range places.All() {
		hasPort[p.City] = hasPort[p.City] || sim.PlaceKind(p.Kind) == sim.Port
	}
	from, to := map[string][]string{}, map[string][]string{}
	for _, c := range game.StartCities {
		sends, _ := sim.Split(c.Sends)
		needs, _ := sim.Split(c.Needs)
		special := c.Special()
		if len(sends) < 2 || len(needs) < 3 || len(special.Sends) == 0 || len(special.Needs) == 0 {
			t.Errorf("%s has too little flavour: %+v and %+v for special trailers", c.Name, c.Flavour, special)
		}
		// New trucks stand at the main place, and they have a normal trailer.
		main := places.All()[slices.IndexFunc(places.All(), func(p places.Place) bool {
			return p.ID == startOf(city{Character: sim.Character{Flavour: c.Flavour}, City: c.City})
		})]
		if !slices.ContainsFunc(sends, func(id string) bool { return sim.CargoByID(id).Suits(sim.PlaceKind(main.Kind)) }) {
			t.Errorf("%s has nothing for a normal trailer at %s", c.Name, main.Name)
		}
		if normal, _ := sim.Split(slices.Concat(c.More.Sends, c.More.Needs)); len(normal) > 0 {
			t.Errorf("%s has %v in the list for special trailers", c.Name, normal)
		}
		for _, cargo := range slices.Concat(c.Sends, c.More.Sends) {
			from[cargo] = append(from[cargo], c.ID)
			if slices.Contains(c.Needs, cargo) || slices.Contains(special.Needs, cargo) {
				t.Errorf("%s sends and needs %s", c.Name, cargo)
			}
			if cargo == "fish" && !hasPort[c.ID] {
				t.Errorf("%s has fish and no port", c.Name)
			}
		}
		for _, cargo := range slices.Concat(c.Needs, c.More.Needs) {
			to[cargo] = append(to[cargo], c.ID)
		}
	}
	for _, c := range slices.Concat(sim.Cargoes, sim.SpecialCargoes) {
		if len(from[c.ID]) < 2 || len(to[c.ID]) < 2 {
			t.Errorf("%s comes from %v and is needed in %v", c.ID, from[c.ID], to[c.ID])
		}
		delete(from, c.ID)
		delete(to, c.ID)
	}
	if len(from) > 0 || len(to) > 0 {
		t.Errorf("nobody knows %v and %v", from, to)
	}
}

func TestCoalComesFromTwoCities(t *testing.T) {
	for _, c := range game.StartCities {
		if got, want := slices.Contains(c.Special().Sends, "coal"), c.ID == "ostrava" || c.ID == "katowice"; got != want {
			t.Errorf("%s sends coal: %v", c.Name, got)
		}
	}
}

// What the owner said about the cities must follow from the rules, whichever
// of them are poor: Ostrava has steel and Hamburg port goods, and a lot goes to
// a poor city and little comes back, so loads to it pay more.
func TestCitiesHaveTheirCharacter(t *testing.T) {
	type sum struct{ out, in, payOut, payIn float64 }
	var good, poor sum
	cargo := map[string]float64{}
	for seed := range uint64(300) {
		cities := randomWorld(seed)
		side := func(i int) *sum {
			if cities[i].Loads >= 5 {
				return &good
			}
			return &poor
		}
		for i, open := range openMarket(cities, seed, calendar{}).open {
			for _, o := range open {
				if o.trailer != sim.Curtain {
					cargo[cities[i].ID+" special"]++
					cargo[cities[i].ID+" "+o.Cargo]++
					continue
				}
				from, to := side(i), side(o.to)
				from.out, from.payOut = from.out+1, from.payOut+o.perKm
				to.in, to.payIn = to.in+1, to.payIn+o.perKm
				cargo[cities[i].ID]++
				cargo[cities[i].ID+" "+o.Cargo]++
			}
		}
	}
	t.Logf("per world, good cities: %.0f loads out at %.2f EUR/km, %.0f in at %.2f EUR/km", good.out/300, good.payOut/good.out/100, good.in/300, good.payIn/good.in/100)
	t.Logf("per world, poor cities: %.0f loads out at %.2f EUR/km, %.0f in at %.2f EUR/km", poor.out/300, poor.payOut/poor.out/100, poor.in/300, poor.payIn/poor.in/100)
	if poor.in < 1.5*poor.out || good.in > good.out || poor.payOut/poor.out > 0.8*good.payOut/good.out || poor.payIn/poor.in < 1.03*good.payIn/good.in {
		t.Errorf("good cities %+v, poor cities %+v", good, poor)
	}
	if cargo["ostrava steel"] < 0.5*cargo["ostrava"] || cargo["hamburg containers"] < 0.4*cargo["hamburg special"] {
		t.Errorf("Ostrava sends steel in %.0f of %.0f loads, Hamburg containers in %.0f of %.0f for special trailers",
			cargo["ostrava steel"], cargo["ostrava"], cargo["hamburg containers"], cargo["hamburg special"])
	}
}
