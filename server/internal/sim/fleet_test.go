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
	name    string
	visits  []float64 // hours of the real day
	evening sim.Money // what the van brings in a real day, on average
	habits
}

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
}

// wise is a player who thinks and knows what the board can do.
var wise = habits{points: lookingAhead, ahead: sim.NextLoads, reach: 300_000, readsPlan: true, isPatient: true}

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
}

// spot is where and when a truck can start its next trip.
type spot struct {
	city  int
	at    string        // the place
	free  time.Duration // since when, or from when on
	hours sim.DriverHours
}

// journey is a trip with a load that has been worked out, as far as the player
// knows.
type journey struct {
	ends spot
	sim.Candidate

	offer
	booked time.Duration
	fate                 // what nobody knows yet
	real   *journey      // the same trip with that, when it is on the road. Nil if nothing happens.
	begins time.Duration // the first thing that happens
	broke  time.Duration // the vehicle stands and the player can answer. 0 if not.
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
	seen   notes
	cash   sim.Money
	trucks []*asset
	bought []time.Duration // when the second truck came, the third and so on
	lowest sim.Money
	wage   time.Duration // when the dispatcher gets the next one
	at     time.Duration // now, and not only in full hours
	log    log
	study  func(a *asset, broken journey) // of every breakdown when it is not yet known
}

// log counts what has happened to all trucks of a company.
type log struct {
	trips, late, breakdowns, troubles, answers int
	took                                       time.Duration // all trips together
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
	l.took += j.ends.free - max(began, j.booked)
}

func (l *log) addAll(o log) {
	l.trips, l.late, l.breakdowns, l.troubles, l.answers = l.trips+o.trips, l.late+o.late, l.breakdowns+o.breakdowns, l.troubles+o.troubles, l.answers+o.answers
	l.took += o.took
}

// share is how many of all trips that is, in percent.
func (l log) share(n int) float64 { return 100 * float64(n) / float64(max(l.trips, 1)) }

var gameMonday = time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)

func (f *firm) add(home int, m sim.Model) *asset {
	a := &asset{model: m, since: f.now, stands: spot{home, startOf(f.cities[home]), f.now, sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}}}
	f.trucks = append(f.trucks, a)
	return a
}

// work plans a trip with a load, from where a truck is then.
func (f *firm) work(m sim.Model, from spot, o offer) journey {
	return f.workOut(m, from, o, f.now, fate{}, noAnswer)
}

// workOut does the same for a trip that has been booked at some time and on which
// something happens.
func (f *firm) workOut(m sim.Model, from spot, o offer, booked time.Duration, x fate, a answer) journey {
	departs := max(from.free, booked)
	c := sim.Candidate{Meters: o.road.meters}
	legs := []sim.Leg{o.road.work}
	if o.at != from.at {
		way := between[[2]string{from.at, o.at}]
		legs, c.Meters = []sim.Leg{{Drive: way.work.Drive}, o.road.work}, c.Meters+way.meters
		if way.work.Load > 0 { // not within the city
			c.Empty = way.meters
		}
	}
	legs = f.road(legs, x, a)
	segments, after := sim.PlanTrip(sim.EURules, from.hours.AfterIdle(sim.EURules, gameMonday.Add(from.free), gameMonday.Add(departs)), legs...)
	arrives := departs + segments[len(segments)-1].End
	j := journey{ends: spot{o.to, o.end, arrives, after}, offer: o, booked: booked, fate: x}
	c.Income = sim.Payment(o.Reward, arrives-o.deadline)
	c.Costs = sim.Crew{Model: m, Driver: sim.Usual}.CostOf(sim.StandardRates, c.Meters, segments).Total()
	if f.rules != nil {
		c.Costs += sim.DispatcherPerLoad
	}
	for _, s := range segments {
		if s.Hold == 0 {
			continue
		}
		if j.begins == 0 {
			j.begins = departs + s.Start
		}
		if s.Kind == sim.Repair {
			j.broke = departs + s.Start
			c.Costs += a.Price
		}
	}
	j.Candidate = c
	return j
}

// depart finds out what will happen to a truck on the trip that begins now.
func (f *firm) depart(a *asset) {
	j := &a.trips[0]
	if j.real != nil || j.fate == (fate{}) || j.begins > 0 {
		return
	}
	if r := f.workOut(a.model, a.stands, j.offer, j.booked, j.fate, noAnswer); r.begins > 0 {
		j.real = &r
		if f.study != nil && r.broke > 0 {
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
		x := next.fate
		*next = f.workOut(a.model, a.trips[i].ends, next.offer, next.booked, fate{}, noAnswer)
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
func (f *firm) after(a *asset, broken journey, x answer) []journey {
	then := *a
	then.trips = slices.Clone(a.trips)
	f.change(&then, f.workOut(a.model, a.stands, broken.offer, broken.booked, broken.fate, x))
	return then.trips
}

// help answers a driver who has broken down, if there is still time for it.
func (f *firm) help(a *asset) {
	if len(a.trips) == 0 || a.trips[0].broke == 0 || f.at < a.trips[0].broke || f.at >= a.trips[0].broke+noAnswer.after {
		return
	}
	j := a.trips[0]
	cheap, quick := f.after(a, j, answer{f.at - j.broke, sim.CheapService}), f.after(a, j, answer{f.at - j.broke, sim.QuickService})
	if a.trips = cheap; value(quick) > value(cheap) {
		a.trips = quick
	}
	a.trips[0].broke = 0
	f.log.answers++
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
			f.cash += done.Income - done.Costs
			a.stands, a.meters, a.trips = done.ends, a.meters+done.Meters, a.trips[1:]
		}
		for a.isLeased && a.due <= t {
			f.cash -= a.model.Terms.Payment
			a.due += time.Duration(a.model.Terms.Days) * 24 * time.Hour
		}
	}
	for f.rules != nil && f.wage <= t {
		f.cash -= sim.DispatcherWage
		f.wage += sim.DispatcherWageDays * 24 * time.Hour
	}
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
		for _, j := range a.trips {
			add(j.ends.city)
		}
	}
	return cities
}

// option is a load that a truck could take.
type option struct {
	from, index int // city, and place in its market
	journey
	points float64
}

// options lists what a truck can do from a spot, with the points for it.
func (f *firm) options(m sim.Model, from spot, cities []int) (list []option) {
	points := f.points
	if points == nil {
		points = bestPay
	}
	for _, city := range cities {
		open := f.look(city)
		if f.points != nil {
			f.seen.add(city, open)
		}
		for i, o := range open {
			j := journey{}
			if f.readsPlan {
				if j = f.work(m, from, o); j.Empty > f.reach {
					continue
				}
				o.perKm = float64(j.Income) / float64(j.Meters) * 1000
			}
			list = append(list, option{city, i, j, points(o, f.seen)})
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
	list := f.options(a.model, from, cities)
	if f.peeks > 1 {
		list = f.peek(a.model, list)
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
	j := f.work(a.model, from, f.take(list[best].from, list[best].index))
	legs := []sim.Leg{j.road.work}
	if j.offer.at != from.at {
		legs = append(legs, sim.Leg{Drive: between[[2]string{from.at, j.offer.at}].work.Drive})
		slices.Reverse(legs)
	}
	j.fate = f.fate(legs)
	a.trips = append(a.trips, j)
	return true
}

// peek looks at the markets where the best loads end, and pays for each booking
// that it cancels afterwards. It gives new points by the best pair of loads.
func (f *firm) peek(m sim.Model, list []option) []option {
	slices.SortStableFunc(list, func(x, y option) int { return cmp.Compare(y.points, x.points) })
	list = list[:min(len(list), f.peeks)]
	f.cash -= f.fee * sim.Money(max(len(list)-1, 0))
	for i, o := range list {
		best := math.Inf(-1)
		for _, then := range f.options(m, o.ends, []int{o.ends.city}) {
			best = max(best, 1000*float64(o.Income+then.Income)/float64(o.Meters+then.Meters)+f.seen.usual(then.ends.city))
		}
		list[i].points = best
	}
	return list
}

// visit gives work to all trucks. The player knows when the next visit will be.
func (f *firm) visit(next time.Duration) {
	for _, a := range f.trucks {
		if f.points != nil {
			f.help(a)
		}
		for len(a.trips) < 1+max(f.ahead, 1) && !(f.isPatient && len(a.trips) > 0 && a.last().free > next) && f.best(a) {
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
	return sum
}

// wish is the next vehicle that a player saves for.
type wish struct {
	model    string
	isLeased bool
}

func (w wish) costs() sim.Money {
	m := sim.ModelByID(w.model)
	if w.isLeased {
		return m.Terms.Deposit + m.Terms.Payment
	}
	return m.Price
}

const untilThen = 0

// live plays some real days with a company that starts in a city. It gets the
// vehicles that the player wishes for, one after the other, as soon as there is
// enough money for the vehicle and for finding a driver. Instead of a number of
// days, untilThen stops when the last wish has come true.
func live(m *market, home int, p player, days int, wishes ...wish) *firm {
	saves := days == untilThen
	const day = 24 * sim.DefaultSpeed * float64(time.Hour)
	f := &firm{market: m, habits: p.habits, seen: make(notes, len(m.cities)), cash: sim.StartCapital, lowest: sim.StartCapital}
	f.add(home, sim.ModelByID("bozena"))
	if saves {
		days = 90
	}
	for d := range days {
		for i, h := range p.visits {
			f.until(time.Duration((float64(d) + h/24) * day))
			f.visit(time.Duration((float64(d) + p.after(i)/24) * day))
			for len(wishes) > 0 && f.cash >= wishes[0].costs()+sim.AdvertPrice {
				w := wishes[0]
				f.cash -= w.costs() + sim.AdvertPrice
				a := f.add(home, sim.ModelByID(w.model))
				a.stands.free += sim.TrainRide(100_000) // the driver
				if w.isLeased {
					a.isLeased, a.deposit, a.due = true, a.model.Terms.Deposit, f.now+time.Duration(a.model.Terms.Days)*24*time.Hour
				} else {
					a.paid = a.model.Price
				}
				f.bought = append(f.bought, f.now)
				wishes = wishes[1:]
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
func inFirms(p player, days int, wishes ...wish) []*firm { return firmsIn(3, p, days, wishes...) }

// firmsIn does the same for something that luck must not decide. In 3 worlds, the
// time until the largest truck is up to 2 days longer or shorter.
func firmsIn(worlds uint64, p player, days int, wishes ...wish) []*firm {
	var all []*firm
	var mu sync.Mutex
	var wg sync.WaitGroup
	for seed := range worlds {
		cities := randomWorld(seed)
		for home := range cities {
			wg.Go(func() {
				f := live(openMarket(cities, seed, calendar{season: wholeYear}), home, p, days, wishes...)
				mu.Lock()
				defer mu.Unlock()
				all = append(all, f)
			})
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
		when, _ := middle(firmsIn(12, average, untilThen, w), realDays(0))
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
					if m.Type.ID != sim.Truck.ID {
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
		if m.Type.ID == sim.Truck.ID && !best[wish{m.ID, false}] && !best[wish{m.ID, true}] {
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
