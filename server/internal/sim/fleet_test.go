package sim_test

import (
	"cmp"
	"math"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// player is somebody who looks at the game at some hours of the real day. At
// every visit, each truck that stands still gets a load, and each truck on the
// road gets its next one. In the evening there is sometimes time for the van.
type player struct {
	name     string
	visits   []float64 // hours of the real day
	evening  sim.Money // what the van brings in a real day, on average
	isPlain  bool      // lives in a world as before there were trailers, see calendar
	noTanks  bool      // the same for fuel
	isOpen   bool      // and for stops that close
	hasRadio bool      // hears of weight checks before it comes to them
	others   float64   // how often another company has warned in time

	apart int // begins only in every n-th city, so that there can be more worlds. 0 for all cities
	habits
}

func (p player) livesIn(home int, seed uint64) bool { return (home+int(seed))%max(p.apart, 1) == 0 }

// habits are what somebody does with the plan of the trucks. The zero value is a
// player as in version 0.8.0, who always takes the best pay per km and books one
// next load from the city where the truck arrives.
type habits struct {
	points    strategy // nil takes the best pay per km
	ahead     int      // next loads for each truck, 0 for one
	reach     int64    // meters that a truck may drive empty to a load in another city
	readsPlan bool     // looks at all kilometres and at the penalty, and not only at the offer
	isPatient bool     // books only what a truck needs until the next visit
	peeks     int      // books, looks at the market there and cancels, until so many loads are known
	fee       sim.Money
	rules     *sim.DispatchRules // a dispatcher decides by them

	opens      int  // next loads that open the market where they end, 0 for all of them
	isPunctual bool // takes no next load that arrives late by the plan
	drafts     int  // looks for a second load after each of the best ones, as with a draft, in the markets that are open anyway

	looks    int  // before a truck takes a load, it leaves for another city, looks at the market there and turns around if that is no better, so many times. See look_test.go.
	oneByOne bool // books no next loads, so that it can do that every time

	plansFuel bool // looks at the prices of fuel for each trip, and not only at the plan

	weight  attitude
	isLoyal bool // a truck keeps the trailer that it has got, and never changes it where another one stands

	comfort  sim.HomeHelp // of the own home
	isHomely bool         // finds a load home everywhere, see homeward
}

// attitude is what somebody thinks of loads that are too heavy.
type attitude int

const (
	careful     attitude = iota // looks at the risk, if the strategy does that at all
	blind                       // looks only at the pay
	alwaysHeavy                 // takes one before all others, wherever it goes
	neverHeavy
)

// wise is a player who thinks and knows what the board can do. He never has a third next load,
// because it brings nothing, see TestMoreNextLoadsBringLittle.
var wise = habits{points: lookingAhead, ahead: 2, reach: 300_000, readsPlan: true, isPatient: true}

func (p player) with(h habits) player {
	p.habits = h
	return p
}

var (
	// An evening of 3 hours with the van brings about 250 EUR, see
	// TestVanIsWorthItAndTheTruckEarnsMore. The average player has time for it
	// every second day.
	average = player{name: "average", visits: []float64{7, 12.5, 17, 20, 22.5}, evening: 125 * sim.Euro}
	seldom  = player{name: "seldom", visits: []float64{8, 21}}
	always  = player{name: "always", visits: every(30 * time.Minute), evening: 125 * sim.Euro}
)

// after returns the hour of the visit after the i-th one, which can be tomorrow.
func (p player) after(i int) float64 {
	if i+1 < len(p.visits) {
		return p.visits[i+1]
	}
	return 24 + p.visits[0]
}

func every(d time.Duration) (list []float64) {
	for at := time.Duration(0); at < 24*time.Hour; at += d {
		list = append(list, at.Hours())
	}
	return list
}

// asset is a truck of a simulated company.
type asset struct {
	model    sim.Model
	paid     sim.Money // 0 for a leased or an inherited one
	deposit  sim.Money
	since    time.Duration
	due      time.Duration // of the next payment
	stands   spot          // where it is, or was before its trips
	trips    []journey     // the one that it is on, and then its next loads
	meters   int64
	isLeased bool
	fetches  sim.TrailerKind // the trailer that it has to get at home
	turned   time.Duration   // when it has turned around shortly after it had left, 0 for never
}

// trailer is one of a simulated company.
type trailer struct {
	sim.Trailer
	stands   bool // free in a city, and not behind a truck
	city     int
	isTaken  bool // a trip that has not begun will take it
	paid     sim.Money
	deposit  sim.Money
	since    time.Duration
	due      time.Duration
	isLeased bool
}

// spot is where and when a truck can start its next trip.
type spot struct {
	city  int
	at    string        // the place
	free  time.Duration // since when, or from when on
	hours sim.DriverHours
	pulls *trailer
	tank  sim.Tank
	served
	worn []sim.PartState // of each part, nil if it is paid with every kilometre
}

// order is a trip as a player books it, and what will happen on it.
type order struct {
	offer
	booked time.Duration
	takes  *trailer // instead of the one behind the truck. Nil to keep that one.
	fate            // what nobody knows yet

	wish    wishFuel
	decided *filling // from the departure on
}

// journey is a trip with a load that has been worked out, as far as the player
// knows.
type journey struct {
	ends spot
	sim.Candidate

	order
	real   *journey      // the same trip with that, when it is on the road. Nil if nothing happens.
	begins time.Duration // the first thing that happens
	broke  time.Duration // the vehicle stands and the player can answer. 0 if not.
	held   time.Duration // the same because it is too heavy
	fined  bool
	told   answers // so far

	fuel   filling
	burned sim.Money
	wear   sim.Wear
	shop   sim.Money // for new parts

	takesShop time.Duration
	tour      tour

	trip                 []sim.Segment
	isMoved, isElsewhere bool // because of a closed stop: fills up somewhere else, or stands still somewhere else
}

// last is where the truck will be after everything that it has to do.
func (a *asset) last() spot {
	if len(a.trips) == 0 {
		return a.stands
	}
	return a.trips[len(a.trips)-1].ends
}

type firm struct {
	*market
	habits
	seen     notes
	expects  float64 // cents for a litre at the next good place, see planFuel
	special  map[sim.TrailerKind]*specialNotes
	cash     sim.Money
	trucks   []*asset
	trailers []*trailer
	bought   []time.Duration // when the second truck came, the third and so on
	lowest   sim.Money
	wage     time.Duration  // when the dispatcher gets the next one
	at       time.Duration  // now, and not only in full hours
	gaveBack *time.Duration // when it has given a load back the last time, nil for never
	log      log
	aid      []delivery                      // loads that helped somebody
	study    func(a *asset, stopped journey) // of every breakdown and heavy load, when it is not yet known
	radio    *radio                          // nil if nobody hears anything
	yard     *ownYard                        // nil for somebody who never builds
	care     *caring                         // nil pays for the maintenance with every kilometre
	drives   string                          // model of the first trucks, empty for the usual one
	home     int                             // the city of the first truck
}

type delivery struct {
	at     time.Duration
	tonnes float64
}

// log counts what has happened to all trucks of a company.
type log struct {
	trips, late, breakdowns, troubles, answers int
	heavy, fined, checks, swaps, empties       int
	hours                                      float64 // of all trips together, more than a time.Duration can count
	meters, emptyMeters                        int64
	income                                     sim.Money

	fills       int       // stops for fuel
	fuel        sim.Money // what the trips paid for what they burned
	emergencies int       // trips on which the tank was not enough, although no station had closed

	// Trips on which a closed stop has changed the plan, those that had to fill up
	// somewhere else, those of them that found nothing, and trucks that went around a check.
	closed, moved, stranded, warned int

	parts  sim.Money     // what new parts cost
	weight float64       // metres times tonnes on board
	inShop time.Duration // for them

	farAhead int // booked as the third next load or later
	fromHome int // began in the city of the first truck
}

// boughtOnTheWay reports whether the tank was not enough. It can also be empty in the end
// because a truck left with exactly what it burns, and then nothing is wrong.
func (j journey) boughtOnTheWay() bool {
	var meters int64
	for _, m := range j.tour.meters {
		meters += m
	}
	fuel := sim.Fuel{Tank: j.tour.tank, Size: j.tour.Model.Type.Tank, Burns: j.tour.Burns(sim.StandardRates, meters), Usual: sim.StandardRates.FuelPerLitre, Fill: j.fuel.fill}
	return fuel.Result().Extra.Ml > 0
}

// add counts a trip that began, or could have begun, at some time.
func (l *log) add(j journey, began time.Duration) {
	l.trips++
	if j.ends.free > j.deadline {
		l.late++
	}
	if j.begins > 0 && j.breaks > 0 {
		l.breakdowns++
	}
	if j.begins > 0 && j.waits > 0 {
		l.troubles++
	}
	l.hours += (j.ends.free - max(began, j.booked)).Hours()
	if sim.TooHeavy(j.Tonnes) > 0 {
		l.heavy++
		if j.fined {
			l.fined++
		}
	}
	if j.weighed > 0 {
		l.checks++
	}
	if j.takes != nil {
		l.swaps++
	}
	if j.Reward == 0 {
		l.empties++
		l.emptyMeters += j.Meters
	}
	l.meters, l.emptyMeters, l.income = l.meters+j.Meters, l.emptyMeters+j.Empty, l.income+j.Income
	l.fuel, l.parts, l.inShop, l.weight = l.fuel+j.burned, l.parts+j.shop, l.inShop+j.takesShop, l.weight+float64(j.road.meters)*j.Tonnes
	if j.fuel.fill != nil {
		l.fills++
	}
	if ranDry := j.ends.tank.Ml == 0 && j.boughtOnTheWay(); ranDry && j.isMoved {
		l.stranded++
	} else if ranDry {
		l.emergencies++
	}
	if j.isMoved {
		l.moved++
	}
	if j.isElsewhere {
		l.closed++
	}
	if j.isWarned {
		l.warned++
	}
}

func (l *log) addAll(o log) {
	l.heavy, l.fined, l.checks, l.swaps, l.empties = l.heavy+o.heavy, l.fined+o.fined, l.checks+o.checks, l.swaps+o.swaps, l.empties+o.empties
	l.meters, l.emptyMeters, l.income = l.meters+o.meters, l.emptyMeters+o.emptyMeters, l.income+o.income
	l.trips, l.late, l.breakdowns, l.troubles, l.answers = l.trips+o.trips, l.late+o.late, l.breakdowns+o.breakdowns, l.troubles+o.troubles, l.answers+o.answers
	l.hours, l.parts, l.inShop, l.weight = l.hours+o.hours, l.parts+o.parts, l.inShop+o.inShop, l.weight+o.weight
	l.farAhead += o.farAhead
	l.fills, l.fuel, l.emergencies = l.fills+o.fills, l.fuel+o.fuel, l.emergencies+o.emergencies
	l.closed, l.moved, l.stranded, l.warned = l.closed+o.closed, l.moved+o.moved, l.stranded+o.stranded, l.warned+o.warned
}

// share is how many of all trips that is, in percent.
func (l log) share(n int) float64 { return 100 * float64(n) / float64(max(l.trips, 1)) }

var gameMonday = time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)

func (f *firm) add(home int, m sim.Model) *asset {
	t := &trailer{Trailer: sim.TrailerOf(sim.Curtain)}
	a := &asset{model: m, since: f.now, stands: spot{home, f.starts[home], f.now, sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}, t, m.Type.FullTank(sim.StandardRates.FuelPerLitre), served{}, nil}}
	if f.care != nil {
		a.stands.worn = kept(m)
	}
	f.trucks, f.trailers = append(f.trucks, a), append(f.trailers, t)
	if f.yard != nil {
		f.yard.home = home
	}
	return a
}

// addTrailer puts a special trailer into the home city, and tells the truck that
// is nearest to come and take it.
func (f *firm) addTrailer(home int, k sim.TrailerKind) *trailer {
	t := &trailer{Trailer: sim.TrailerOf(k), stands: true, city: home, since: f.now}
	f.trailers = append(f.trailers, t)
	var nearest *asset
	far := int64(math.MaxInt64)
	for _, a := range f.trucks {
		if l := a.last(); a.fetches == "" && l.pulls.Kind == sim.Curtain {
			if way := between[[2]string{l.at, f.starts[home]}].meters; way < far {
				nearest, far = a, way
			}
		}
	}
	if nearest != nil {
		nearest.fetches = k
	}
	return t
}

// work plans a trip with a load, from where a truck is then.
func (f *firm) work(m sim.Model, from spot, o offer, takes *trailer) journey {
	return f.workOut(m, from, order{offer: o, booked: f.now, takes: takes}, noAnswer)
}

// workOut does the same for a trip that has been booked at some time and on which
// something happens.
func (f *firm) workOut(m sim.Model, from spot, o order, a answers) journey {
	departs := max(from.free, o.booked)
	c := sim.Candidate{Meters: o.road.meters}
	pulls := from.pulls
	if o.takes != nil {
		pulls = o.takes
	}
	legs, meters := []sim.Leg{o.road.work}, []int64{o.road.meters}
	if o.at != from.at {
		way := between[[2]string{from.at, o.at}]
		legs, meters, c.Meters = []sim.Leg{{Drive: way.work.Drive}, o.road.work}, []int64{way.meters, o.road.meters}, c.Meters+way.meters
		if way.work.Load > 0 { // not within the city
			c.Empty = way.meters
		}
	}
	legs = f.road(legs, o.fate, a, o.Tonnes)
	if papers := f.helpIn(cityAt[o.at]).Papers(legs[len(legs)-1].Load); papers > 0 {
		legs = slices.Clone(legs)
		legs[len(legs)-1].Load -= papers
	}
	if o.takes != nil {
		legs = slices.Clone(legs)
		legs[0].Swap = sim.SwapTime
	}
	serve := f.yard.serves(from)
	if serve > 0 {
		legs = slices.Clone(legs)
		legs[0].Service = serve
	}
	shop := f.care.shop(f, m, from, departs)
	if shop.takes > 0 {
		legs = slices.Clone(legs)
		legs[0].Shop = shop.takes
	}
	t := tour{Crew: sim.Crew{Model: m, Driver: f.driverFrom(from.city), Trailer: pulls.Trailer}, tank: from.tank, from: f.cities[from.city].City,
		hours: from.hours.AfterIdle(f.helpIn(f.cities[from.city].ID).Rested(sim.EURules), gameMonday.Add(from.free), gameMonday.Add(departs)),
		day:   int(min(departs, max(f.at, f.now)) / (24 * time.Hour)), // nobody knows the prices of later
		legs:  legs, meters: meters, road: o.road, wish: o.wish, decided: o.decided, pays: o.pays(departs), atHome: f.yard.price(from.city)}
	moved := f.moved
	segments, after, costs, tank, fuel := f.drive(t)
	arrives := departs + segments[len(segments)-1].End
	if shop.takes > 0 && arrives > o.deadline {
		// The same goes for the parts.
		x := t
		x.legs = slices.Clone(legs)
		x.legs[0].Shop = 0
		if list, h, c, fuelled, y := f.drive(x); departs+list[len(list)-1].End <= o.deadline {
			t, shop, segments, after, costs, tank, fuel = x, f.care.nothing(m, from), list, h, c, fuelled, y
			arrives = departs + segments[len(segments)-1].End
			legs = x.legs
		}
	}
	if serve > 0 && arrives > o.deadline {
		// The plan leaves the service out if a load is late only because of it.
		x := t
		x.legs = slices.Clone(legs)
		x.legs[0].Service = 0
		if list, h, c, fuelled, y := f.drive(x); departs+list[len(list)-1].End <= o.deadline {
			t, serve, segments, after, costs, tank, fuel = x, 0, list, h, c, fuelled, y
			arrives = departs + segments[len(segments)-1].End
		}
	}
	if f.care != nil {
		costs.Upkeep = shop.price
		costs.Fuel += sim.Money(float64(costs.Fuel) * shop.wear.MoreFuel(o.Tonnes))
	}
	j := journey{ends: spot{o.to, o.end, arrives, after, pulls, tank, from.served.after(serve > 0, c.Meters), shop.after(c.Meters, o.road.meters, o.Tonnes)}, order: o, fuel: fuel, burned: costs.Fuel, tour: t, trip: segments, isMoved: f.moved > moved}
	c.Income = sim.Payment(o.Reward, arrives-o.deadline)
	c.Costs = costs.Total() + onTheRoad(segments, a, o.Tonnes)
	if f.rules != nil && o.Reward > 0 {
		c.Costs += sim.DispatcherPerLoad
	}
	if o.closed != nil {
		open := slices.Clone(legs)
		open[len(open)-1].Shut = nil
		x := t
		x.legs = open
		usual, _, _, _, _ := f.drive(x)
		j.isElsewhere = !slices.Equal(usual, segments)
	}
	if o.isWarned {
		c.Meters += 10_000
	}
	for _, s := range segments {
		if s.Hold == 0 {
			continue
		}
		if j.begins == 0 {
			j.begins = departs + s.Start
		}
		switch s.Kind {
		case sim.Repair:
			j.broke = departs + s.Start
		case sim.UnloadRest:
			j.held, j.fined = departs+s.Start, true
		}
	}
	j.Candidate, j.told, j.wear, j.shop, j.takesShop = c, a, shop.wear, shop.price, shop.takes
	return j
}

// depart finds out what will happen to a truck on the trip that begins now.
func (f *firm) depart(a *asset) {
	j := &a.trips[0]
	if t := j.takes; t != nil && t.isTaken {
		left := a.stands.pulls
		left.stands, left.city = true, a.stands.city
		t.stands, t.isTaken = false, false
	}
	if j.decided == nil && !f.noTanks {
		// From now on, the price of the fuel stays as it is.
		known := j.order
		known.fate = j.fate.atDeparture()
		now := f.workOut(a.model, a.stands, known, noAnswer)
		now.fate, now.decided = j.fate, &now.fuel
		f.yard.sets(a.stands, now)
		f.change(a, now)
		j = &a.trips[0]
	}
	if j.real != nil || j.fate == (fate{}) || j.begins > 0 {
		return
	}
	r := f.workOut(a.model, a.stands, j.order, noAnswer)
	if c := j.fate.closed; c != nil && len(c.later) > 0 {
		onlyClosed := j.order
		onlyClosed.fate = fate{closed: c}
		if x := f.workOut(a.model, a.stands, onlyClosed, noAnswer); !slices.Equal(x.trip, j.trip) { // from then on, the plan of before does not count
			at := max(a.stands.free, j.booked) + slices.MinFunc(c.later, func(a, b sim.Shut) int { return cmp.Compare(a.Heard, b.Heard) }).Heard
			if r.begins == 0 || at < r.begins {
				r.begins = at
			}
		}
	}
	if r.fined && f.radio != nil {
		departs := max(a.stands.free, j.booked)
		if f.hasWarned(a, &r, r.trip, departs) {
			j.isWarned = true
			if r = f.workOut(a.model, a.stands, j.order, noAnswer); r.begins == 0 {
				r.begins = departs + 1
			}
		}
	}
	if r.begins > 0 {
		j.real = &r
		if f.study != nil && (r.broke > 0 || r.held > 0) {
			f.study(a, r)
		}
	}
}

// change puts another plan in the place of the trip that a truck is on, and works
// out again what comes after it.
func (f *firm) change(a *asset, j journey) {
	a.trips[0] = j
	for i := range a.trips[1:] {
		next := &a.trips[i+1]
		known := next.order
		known.fate = fate{}
		x := next.fate
		*next = f.workOut(a.model, a.trips[i].ends, known, noAnswer)
		next.fate = x
	}
}

// value is how good the trips of a truck are that are booked: what they bring, and
// how long they take.
func value(trips []journey) (sum float64) {
	const anHour = 15 * sim.Euro // what the time of a truck is worth
	for _, j := range trips {
		sum += float64(j.Income - j.Costs)
	}
	return sum - trips[len(trips)-1].ends.free.Hours()*float64(anHour)
}

// after returns the trips of a truck if the player does something about its
// breakdown.
func (f *firm) after(a *asset, broken journey, x answers) []journey {
	then := *a
	then.trips = slices.Clone(a.trips)
	f.change(&then, f.workOut(a.model, a.stands, broken.order, x))
	return then.trips
}

// help answers a driver who stands on the road, if there is still time for it.
func (f *firm) help(a *asset) {
	if len(a.trips) == 0 {
		return
	}
	ask := func(since time.Duration, say func(*answers, answer), cheap, quick sim.ServiceTruck) {
		if since == 0 || f.at < since || f.at >= since+answerWithin {
			return
		}
		j := a.trips[0]
		one, other := j.told, j.told
		say(&one, answer{f.at - since, cheap})
		say(&other, answer{f.at - since, quick})
		slow, fast := f.after(a, j, one), f.after(a, j, other)
		if a.trips = slow; value(fast) > value(slow) {
			a.trips = fast
		}
		f.log.answers++
	}
	broke, held := a.trips[0].broke, a.trips[0].held
	ask(broke, func(to *answers, x answer) { to.repair = x }, sim.CheapService, sim.QuickService)
	ask(held, func(to *answers, x answer) { to.help = x }, sim.CheapHelp, sim.QuickHelp)
	if f.at >= broke {
		a.trips[0].broke = 0
	}
	if f.at >= held {
		a.trips[0].held = 0
	}
}

// until lets everything happen that the player does not see.
func (f *firm) until(t time.Duration) {
	for f.now+time.Hour <= t {
		f.now += time.Hour
	}
	f.at = t
	for _, a := range f.trucks {
		for len(a.trips) > 0 {
			f.depart(a)
			if r := a.trips[0].real; r != nil && r.begins <= t {
				f.change(a, *r)
			}
			if a.trips[0].ends.free > t {
				break
			}
			done := a.trips[0]
			f.log.add(done, a.stands.free)
			if a.stands.city == f.home {
				f.log.fromHome++
			}
			if done.isAid {
				f.aid = append(f.aid, delivery{done.ends.free, done.Tonnes})
			}
			if f.radio != nil && done.Reward > 0 {
				f.radio.history = append(f.radio.history, passedOn(done, max(a.stands.free, done.booked)))
				if n := len(f.radio.history); n > 200 && !f.radio.keepsAll {
					f.radio.history = slices.Clone(f.radio.history[n-100:])
				}
			}
			f.cash += done.Income - done.Costs
			a.stands, a.meters, a.trips = done.ends, a.meters+done.Meters, a.trips[1:]
		}
		for a.isLeased && a.due <= t {
			f.cash -= a.model.Terms.Payment
			a.due += time.Duration(a.model.Terms.Days) * 24 * time.Hour
		}
	}
	for _, x := range f.trailers {
		for x.isLeased && x.due <= t {
			f.cash -= x.Terms.Payment
			x.due += time.Duration(x.Terms.Days) * 24 * time.Hour
		}
	}
	for f.rules != nil && f.wage <= t {
		f.cash -= sim.DispatcherWage
		f.wage += sim.DispatcherWageDays * 24 * time.Hour
	}
	f.yard.until(f, t)
	f.lowest = min(f.lowest, f.cash)
}

// inSight are the cities whose markets the company can see: where its trucks
// stand or go to. A next load counts, too, or nobody could book one after it.
func (f *firm) inSight() (cities []int) {
	add := func(city int) {
		if !slices.Contains(cities, city) {
			cities = append(cities, city)
		}
	}
	for _, a := range f.trucks {
		if len(a.trips) == 0 {
			add(a.stands.city)
		}
		for i, j := range a.trips { // the first one is on the road
			if f.opens == 0 || i <= f.opens {
				add(j.ends.city)
			}
		}
	}
	for _, city := range f.yard.sees() {
		add(city)
	}
	return cities
}

// option is a load that a truck could take.
type option struct {
	from, index int // city, and place in its market
	journey
	points float64
}

// specialNotes are what a player knows about loads for a kind of special trailer:
// the best pay per km in each city, or 0 if there was no such load.
type specialNotes struct {
	*market
	kind       sim.TrailerKind
	sum, looks []float64
	at         []time.Duration // of the last look, so that one visit counts once
}

func (f *firm) notesOf(k sim.TrailerKind) *specialNotes {
	if f.special == nil {
		f.special = map[sim.TrailerKind]*specialNotes{}
	}
	if f.special[k] == nil {
		f.special[k] = &specialNotes{f.market, k, make([]float64, len(f.cities)), make([]float64, len(f.cities)), make([]time.Duration, len(f.cities))}
	}
	return f.special[k]
}

func (n *specialNotes) add(city int, open []offer, now time.Duration) {
	if n.at[city] == now && now > 0 {
		return
	}
	best := 0.0
	for _, o := range open {
		if o.trailer == n.kind {
			best = max(best, o.perKm-o.risk)
		}
	}
	n.sum[city], n.looks[city], n.at[city] = n.sum[city]+best, n.looks[city]+1, now
}

// usual expects of a city that nobody has seen what others are like that send the
// same. What a city sends is no secret.
func (n *specialNotes) usual(city int) float64 {
	guess := 0.0
	if s := n.today(); n.cities[city].sends(n.kind, s) {
		sum, looks := 2*100.0, 2.0
		for i, c := range n.cities {
			if c.sends(n.kind, s) {
				sum, looks = sum+n.sum[i], looks+n.looks[i]
			}
		}
		guess = sum / looks
	}
	return (n.sum[city] + 2*guess) / (n.looks[city] + 2)
}

// knows returns what a player with some trailer expects in a city.
func (f *firm) knows(k sim.TrailerKind) knowledge {
	if k == sim.Curtain {
		return f.seen
	}
	return f.notesOf(k)
}

// trailerFor says which trailer a truck has to take for a load. It is nil if it has
// the right one already.
func (f *firm) trailerFor(a *asset, from spot, k sim.TrailerKind) (*trailer, bool) {
	if a.fetches != "" && k != a.fetches {
		return nil, false
	}
	if from.pulls.Kind == k {
		return nil, true
	}
	if a.fetches == "" && (f.isLoyal || f.rules != nil) {
		return nil, false
	}
	for _, t := range f.trailers {
		if t.Kind == k && t.stands && !t.isTaken && t.city == from.city {
			return t, true
		}
	}
	return nil, false
}

// options lists what a truck can do from a spot, with the points for it.
func (f *firm) options(a *asset, from spot, cities []int) (list []option) {
	points := f.points
	if points == nil {
		points = bestPay
	}
	for _, city := range cities {
		open := f.look(city)
		if f.points != nil {
			f.seen.add(city, open)
			for _, n := range f.special {
				n.add(city, open, f.now)
			}
		}
		for i, o := range slices.Concat(open, f.yard.offers(city, f.now)) {
			o = f.homeward(from, o)
			takes, ok := f.trailerFor(a, from, o.trailer)
			isHeavy := sim.TooHeavy(o.Tonnes) > 0
			if !ok || isHeavy && (f.weight == neverHeavy || f.rules != nil) {
				continue
			}
			j := journey{order: order{takes: takes}}
			if f.readsPlan {
				if j = f.work(a.model, from, o, takes); j.Empty > f.reach || f.isPunctual && len(a.trips) > 0 && j.ends.free > o.deadline {
					continue
				}
				o.perKm, o.risk = float64(j.Income)/float64(j.Meters)*1000, o.risk*float64(o.road.meters)/float64(j.Meters)
			}
			if f.weight == blind {
				o.risk = 0
			}
			p := points(o, f.knows(o.trailer))
			if isHeavy && f.weight == alwaysHeavy {
				p += 1_000
			}
			list = append(list, option{city, i, j, p})
		}
	}
	return list
}

// best books the best load for a truck, if there is one.
func (f *firm) best(a *asset) bool {
	from := a.last()
	cities := []int{from.city}
	if f.reach > 0 {
		cities = f.inSight()
	}
	list := f.options(a, from, cities)
	lost := time.Duration(0)
	if f.looks > 0 && len(a.trips) == 0 {
		list, lost = f.lookAround(a, from, cities, list)
	}
	if f.peeks > 1 {
		list = f.peek(a, list)
	}
	if f.drafts > 1 {
		list = f.draft(a, list, cities)
	}
	best := -1
	if f.rules != nil {
		trips := make([]sim.Candidate, len(list))
		for i, o := range list {
			trips[i] = o.Candidate
		}
		best = f.rules.Choose(trips)
	} else {
		for i, o := range list {
			if best < 0 || o.points > list[best].points {
				best = i
			}
		}
	}
	if best < 0 {
		return false
	}
	if lost > 0 {
		f.driveAbout(a, lost)
		from = a.last()
	}
	o, isOwn := f.yard.take(list[best].from, list[best].index-len(f.open[list[best].from]))
	if !isOwn {
		o = f.take(list[best].from, list[best].index)
	}
	o = f.homeward(from, o)
	f.book(a, f.work(a.model, from, o, list[best].takes))
	return true
}

// book puts a trip behind the others of a truck.
func (f *firm) book(a *asset, j journey) {
	from := a.last()
	if j.takes != nil {
		j.takes.isTaken = true
	}
	if j.ends.pulls.Kind == a.fetches {
		a.fetches = ""
	}
	legs := []sim.Leg{j.road.work}
	if j.offer.at != from.at {
		legs = append(legs, sim.Leg{Drive: between[[2]string{from.at, j.offer.at}].work.Drive})
		slices.Reverse(legs)
	}
	j.fate = f.care.strikes(f.market, f.yard.spares(f.fate(legs, j.road), from, j), j.wear, driveOf(legs))
	if a.trips = append(a.trips, j); len(a.trips) > 3 {
		f.log.farAhead++
	}
	if f.plansFuel {
		f.planFuel(a)
	}
}

// goSomewhere sends a truck away empty that finds no load for its trailer: home to
// fetch the one that it should have, or to where such loads are.
func (f *firm) goSomewhere(a *asset) bool {
	from, to := a.last(), -1
	if a.fetches != "" {
		to = slices.IndexFunc(f.trailers, func(t *trailer) bool { return t.Kind == a.fetches && t.stands && !t.isTaken })
		if to < 0 {
			return false
		}
		if to = f.trailers[to].city; to == from.city {
			// Nothing to do there, so it takes the trailer along to another city.
			t, _ := f.trailerFor(a, from, a.fetches)
			if to = f.goal(from, a.fetches); to >= 0 {
				f.book(a, f.work(a.model, from, f.emptyTo(from, to, a.fetches), t))
			}
			return to >= 0
		}
	} else if from.pulls.Kind != sim.Curtain {
		to = f.goal(from, from.pulls.Kind)
	}
	if to < 0 {
		return false
	}
	f.book(a, f.work(a.model, from, f.emptyTo(from, to, from.pulls.Kind), nil))
	return true
}

// goal is the city where a truck with a special trailer expects most, with the way
// to it and an ordinary trip from there.
func (f *firm) goal(from spot, k sim.TrailerKind) int {
	best, most := -1, 0.0
	for i := range f.cities {
		const usual = 400_000
		way := between[[2]string{from.at, f.starts[i]}].meters
		if p := f.notesOf(k).usual(i) * usual / float64(usual+way); i != from.city && p > most {
			best, most = i, p
		}
	}
	return best
}

func (f *firm) emptyTo(from spot, to int, k sim.TrailerKind) offer {
	end := f.starts[to]
	r := between[[2]string{from.at, end}]
	r.work.Load, r.work.Unload = 0, 0
	return offer{trailer: k, to: to, at: from.at, end: end, road: r, deadline: math.MaxInt64}
}

// peek looks at the markets where the best loads end, and pays for each booking
// that it cancels afterwards. It gives new points by the best pair of loads.
func (f *firm) peek(a *asset, list []option) []option {
	slices.SortStableFunc(list, func(x, y option) int { return cmp.Compare(y.points, x.points) })
	list = list[:min(len(list), f.peeks)]
	for range len(list) - 1 {
		f.cash -= f.givesBack()
	}
	for i, o := range list {
		best := math.Inf(-1)
		for _, then := range f.options(a, o.ends, []int{o.ends.city}) {
			best = max(best, 1000*float64(o.Income+then.Income)/float64(o.Meters+then.Meters)+f.seen.usual(then.ends.city))
		}
		list[i].points = best
	}
	return list
}

// givesBack returns what a load costs that goes back now. The first one in a real day costs less
// than all others, and each one begins the day again.
func (f *firm) givesBack() sim.Money {
	if f.fee == 0 {
		return 0
	}
	fee := f.fee
	if f.gaveBack != nil && f.at-*f.gaveBack < sim.CancelFeeFalls*sim.DefaultSpeed {
		fee = sim.LaterCancelFee
	}
	f.gaveBack = new(f.at)
	return fee
}

// draft does the same without booking anything: it knows only the markets that are open. What
// ends somewhere else gets the points of an ordinary load from there.
func (f *firm) draft(a *asset, list []option, cities []int) []option {
	slices.SortStableFunc(list, func(x, y option) int { return cmp.Compare(y.points, x.points) })
	list = list[:min(len(list), f.drafts)]
	for i, o := range list {
		best := math.Inf(-1)
		for _, then := range f.options(a, o.ends, cities) {
			if then.from != o.from || then.index != o.index {
				best = max(best, 1000*float64(o.Income+then.Income)/float64(o.Meters+then.Meters)+f.seen.usual(then.ends.city))
			}
		}
		const usual = 400_000 // meters of a load that nobody knows yet
		unknown := (1000*float64(o.Income)+f.seen.usual(o.ends.city)*usual)/float64(o.Meters+usual) + f.seen.usual(-1)
		list[i].points = max(best, unknown)
	}
	return list
}

// visit gives work to all trucks. The player knows when the next visit will be.
func (f *firm) visit(next time.Duration) {
	for _, a := range f.trucks {
		if f.points != nil {
			f.help(a)
		}
		most := 1 + max(f.ahead, 1)
		if f.oneByOne {
			most = 1
		}
		for len(a.trips) < most && !(f.isPatient && len(a.trips) > 0 && a.last().free > next) {
			if !f.best(a) && (len(a.trips) > 0 || !f.goSomewhere(a)) {
				break
			}
		}
	}
}

// worth is what the company would have if it gave everything back now.
func (f *firm) worth() sim.Money {
	sum := f.cash
	for _, a := range f.trucks {
		sum += a.deposit
		if a.paid > 0 {
			sum += a.model.Value(a.paid, f.now-a.since, a.meters)
		}
	}
	for _, t := range f.trailers {
		sum += t.deposit
		if t.paid > 0 {
			sum += t.Value(t.paid, f.now-t.since)
		}
	}
	return sum
}

// wish is the next vehicle or trailer that a player saves for.
type wish struct {
	model    string // or kind of trailer, or a building at home such as "office 2"
	isLeased bool
}

func (w wish) trailer() (t sim.Trailer, ok bool) {
	ok = slices.ContainsFunc(sim.Trailers, func(t sim.Trailer) bool { return string(t.Kind) == w.model })
	if ok {
		t = sim.TrailerOf(sim.TrailerKind(w.model))
	}
	return t, ok
}

func (w wish) costs() sim.Money {
	if k, level := w.building(); level > 0 {
		return k.Level(level).Price
	}
	if t, ok := w.trailer(); ok {
		if w.isLeased {
			return t.Terms.Deposit + t.Terms.Payment
		}
		return t.Price
	}
	m := sim.ModelByID(w.model)
	if w.isLeased {
		return m.Terms.Deposit + m.Terms.Payment + sim.AdvertPrice
	}
	return m.Price + sim.AdvertPrice
}

const untilThen = 0

// live plays some real days with a company that starts in a city. It gets the
// vehicles that the player wishes for, one after the other, as soon as there is
// enough money for the vehicle and for finding a driver. Instead of a number of
// days, untilThen stops when the last wish has come true.
func live(m *market, home int, p player, days int, wishes ...wish) *firm {
	saves := days == untilThen
	const day = 24 * sim.DefaultSpeed * float64(time.Hour)
	f := &firm{market: m, habits: p.habits, home: home, seen: make(notes, len(m.cities)), cash: sim.StartCapital, lowest: sim.StartCapital, radio: p.radio()}
	f.add(home, sim.ModelByID("bozena"))
	if saves {
		days = 90
	}
	for d := range days {
		for i, h := range p.visits {
			f.until(time.Duration((float64(d) + h/24) * day))
			f.visit(time.Duration((float64(d) + p.after(i)/24) * day))
			for len(wishes) > 0 && f.cash >= wishes[0].costs() {
				w := wishes[0]
				wishes = wishes[1:]
				f.cash -= w.costs()
				if k, level := w.building(); level > 0 {
					f.build(home, k, level)
					continue
				}
				if x, ok := w.trailer(); ok {
					t := f.addTrailer(home, x.Kind)
					if w.isLeased {
						t.isLeased, t.deposit, t.due = true, x.Terms.Deposit, f.now+time.Duration(x.Terms.Days)*24*time.Hour
					} else {
						t.paid = x.Price
					}
					continue
				}
				a := f.add(home, sim.ModelByID(w.model))
				a.stands.free += sim.TrainRide(100_000) // the driver
				if w.isLeased {
					a.isLeased, a.deposit, a.due = true, a.model.Terms.Deposit, f.now+time.Duration(a.model.Terms.Days)*24*time.Hour
				} else {
					a.paid = a.model.Price
				}
				f.bought = append(f.bought, f.now)
			}
			if saves && len(wishes) == 0 {
				return f
			}
		}
		f.cash += p.evening
	}
	f.until(time.Duration(float64(days) * day))
	return f
}

// inFirms plays the same in several worlds and home cities.
func inFirms(p player, days int, wishes ...wish) []*firm {
	if p.apart > 0 {
		return firmsIn(12, p, days, wishes...)
	}
	return firmsIn(3, p, days, wishes...)
}

// firmsIn does the same for something that luck must not decide. In 3 worlds, the
// time until the largest truck is up to 2 days longer or shorter.
func firmsIn(worlds uint64, p player, days int, wishes ...wish) []*firm {
	var all []*firm
	var mu sync.Mutex
	var wg sync.WaitGroup
	for seed := range worlds {
		cities := randomWorld(seed)
		for home := range cities {
			if !p.livesIn(home, seed) {
				continue
			}
			wg.Go(inTurn(func() {
				f := live(openMarket(cities, seed, calendar{season: wholeYear, isPlain: p.isPlain, noTanks: p.noTanks, isOpen: p.isOpen}), home, p, days, wishes...)
				mu.Lock()
				defer mu.Unlock()
				all = append(all, f)
			}))
		}
	}
	wg.Wait()
	return all
}

// middle returns the median, and the one that is better than only 10%.
func middle[T cmp.Ordered](firms []*firm, of func(*firm) T) (median, tenth T) {
	list := make([]T, len(firms))
	for i, f := range firms {
		list[i] = of(f)
	}
	slices.Sort(list)
	return list[len(list)/2], list[len(list)/10]
}

// realDays says when the n-th vehicle came, or never.
func realDays(n int) func(*firm) float64 {
	return func(f *firm) float64 {
		if len(f.bought) <= n {
			return math.Inf(1)
		}
		return f.bought[n].Hours() / 24 / sim.DefaultSpeed
	}
}

func worth(f *firm) sim.Money { return f.worth() / sim.Euro }

// The goals of the plan for an average player: a second truck after about 2
// real days, and a third one after about a week.
func TestGrowth(t *testing.T) {
	rovina := wish{"regional", true}
	leased := inFirms(average, untilThen, rovina, rovina)
	second, _ := middle(leased, realDays(0))
	third, _ := middle(leased, realDays(1))
	t.Logf("leasing: the second truck comes after %.1f real days and the third after %.1f, in the middle of %d companies", second, third, len(leased))
	if second < 1 || second > 3 || third < 5 || third > 9 {
		t.Error("want the second truck after about 2 real days and the third after about a week")
	}
	for _, w := range []wish{{"bozena", false}, {"regional", false}, {"longhaul", false}, {"heavy", false}, {"van", true}, {"longhaul", true}} {
		worlds := uint64(3)
		if w.model == "heavy" {
			worlds = 12 // the only one near the limit
		}
		when, _ := middle(firmsIn(worlds, average, untilThen, w), realDays(0))
		how := "bought"
		if w.isLeased {
			how = "leased"
		}
		t.Logf("saving for a %s %s from the start takes %.1f real days", how, w.model, when)
		// About two months for a simple player with one truck. Every step of the map puts
		// cities between the others. The trips get shorter then, but loading takes as long
		// as before, so a truck earns a little less.
		if when > 65 {
			t.Errorf("nobody can have a %s", w.model)
		}
	}

	// A second truck pays off, also for those with bad luck, and more so the
	// more somebody plays.
	for _, p := range []player{seldom, average, always} {
		alone, _ := middle(inFirms(p, 30), worth)
		for _, w := range []wish{rovina, {"bozena", false}} {
			firms := inFirms(p, 30, w)
			two, poor := middle(firms, worth)
			lowest := slices.MinFunc(firms, func(a, b *firm) int { return cmp.Compare(a.lowest, b.lowest) }).lowest / sim.Euro
			km, _ := middle(firms, func(f *firm) int64 { return f.trucks[0].meters / 1000 / 30 })
			when, _ := middle(firms, realDays(0))
			t.Logf("%-8s player, after 30 real days: %d EUR with one truck, %d EUR with a second one (%s, leased %v) from day %.1f. The poorest tenth has %d EUR or less. The lowest balance of all was %d EUR. A truck drives %d km in a real day",
				p.name, alone, two, w.model, w.isLeased, when, poor, lowest, km)
			if two < alone+alone/10 && p.name != "seldom" || two < alone {
				t.Errorf("%s: a second truck does not pay off", p.name)
			}
		}
	}
}

// The plan wants ten trucks after about 6 real weeks for an average player. The
// test only shows how long it takes: the company always has the next truck in
// mind, never loses one and pays nothing for a yard, and the player looks after
// all of them alone.
func TestGrowthToTenTrucks(t *testing.T) {
	const trucks = 10
	leased, bought := wish{"regional", true}, wish{"bozena", false}
	for _, tc := range []struct {
		player
		wish
	}{{seldom, leased}, {average, leased}, {always, leased}, {average, bought}, {seldom.with(wise), leased}, {average.with(wise), leased}} {
		firms := inFirms(tc.player, untilThen, slices.Repeat([]wish{tc.wish}, trucks-1)...)
		day := func(n int) float64 { d, _ := middle(firms, realDays(n-2)); return d }
		lowest := slices.MinFunc(firms, func(a, b *firm) int { return cmp.Compare(a.lowest, b.lowest) }).lowest / sim.Euro
		t.Logf("%-8s player, wise %-5v, %s, leased %-5v: 3 trucks after %4.1f real days, 5 after %4.1f, 7 after %4.1f and %d after %4.1f. The lowest balance was %d EUR",
			tc.name, tc.points != nil, tc.model, tc.isLeased, day(3), day(5), day(7), trucks, day(trucks), lowest)
		if math.IsInf(day(trucks), 1) {
			t.Errorf("%s: most companies never get %d trucks", tc.name, trucks)
		}
	}
}

// With the kilometres that trucks drive above, every way to get one is the best
// for somebody: for as much money as there is, and the time that it stays.
func TestEveryModelIsTheBestForSomebody(t *testing.T) {
	best := map[wish]bool{}
	for _, km := range []int64{1500, 2050, 2450} { // in a real day
		for _, days := range []int{28, 84, 168} {
			for _, money := range []sim.Money{15_000, 30_000, 60_000, 100_000} {
				var choice wish
				least := sim.Money(math.MaxInt64)
				for _, m := range sim.Models {
					if m.Type.ID != sim.Truck.ID || m.IsOld { // nobody can buy those
						continue
					}
					road := sim.Crew{Model: m, Driver: sim.Usual}.CostOf(sim.StandardRates, km*1000, nil).Total()
					if m.Price <= money*sim.Euro {
						left := m.Value(m.Price, time.Duration(float64(days)*24*sim.DefaultSpeed)*time.Hour, km*1000*int64(days))
						if cost := road + (m.Price-left)/sim.Money(days); cost < least {
							choice, least = wish{m.ID, false}, cost
						}
					}
					if m.Terms != nil && m.Terms.Deposit+m.Terms.Payment <= money*sim.Euro {
						if cost := road + m.Terms.Payment*sim.DefaultSpeed/sim.Money(m.Terms.Days); cost < least {
							choice, least = wish{m.ID, true}, cost
						}
					}
				}
				best[choice] = true
				t.Logf("%d km in a real day, for %3d real days, with %6d EUR: %s, leased %v", km, days, money, choice.model, choice.isLeased)
			}
		}
	}
	for _, m := range sim.Models {
		if m.Type.ID == sim.Truck.ID && !m.IsOld && !best[wish{m.ID, false}] && !best[wish{m.ID, true}] {
			t.Errorf("%s is never the best choice", m.ID)
		}
	}
}

// A second van is for those who like to play in the evening. It must be worth
// it already for somebody who has time only every second day.
func TestVanCanBeLeased(t *testing.T) {
	m := sim.ModelByID("van")
	perDay := m.Terms.Payment * sim.DefaultSpeed / sim.Money(m.Terms.Days)
	t.Logf("a leased van costs %d EUR in a real day", perDay/sim.Euro)
	if average.evening < perDay*3/2 {
		t.Errorf("the van brings %d in a real day and costs %d", average.evening, perDay)
	}
}
