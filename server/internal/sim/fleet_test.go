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
}

var (
	// An evening of 3 hours with the van brings about 250 EUR, see
	// TestVanIsWorthItAndTheTruckEarnsMore. The average player has time for it
	// every second day.
	average = player{"average", []float64{7, 12.5, 17, 20, 22.5}, 125 * sim.Euro}
	seldom  = player{"seldom", []float64{8, 21}, 0}
	always  = player{"always", hourly(), 125 * sim.Euro}
)

func hourly() (list []float64) {
	for h := range 48 {
		list = append(list, float64(h)/2)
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
	city     int
	at       string
	free     time.Duration // when it arrived, or will
	hours    sim.DriverHours
	next     *offer
	income   sim.Money // of the trip that it is on, less its costs
	onTrip   bool
	meters   int64
	tripKm   int64
	isLeased bool
}

type firm struct {
	*market
	points strategy // nil takes the best pay per km
	seen   notes
	cash   sim.Money
	trucks []*asset
	bought []time.Duration // when the second truck came, the third and so on
	lowest sim.Money
}

var gameMonday = time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)

func (f *firm) add(home int, m sim.Model) *asset {
	a := &asset{model: m, since: f.now, city: home, at: startOf(f.cities[home]), free: f.now, hours: sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}}
	f.trucks = append(f.trucks, a)
	return a
}

// drive sends a truck to a load, from where it stands since some moment.
func (f *firm) drive(a *asset, o offer, departs time.Duration) {
	legs, meters := []sim.Leg{o.road.work}, o.road.meters
	if o.at != a.at {
		short := between[[2]string{a.at, o.at}]
		legs, meters = []sim.Leg{short.work, o.road.work}, meters+short.meters
	}
	segments, after := sim.PlanTrip(sim.EURules, a.hours.AfterIdle(sim.EURules, gameMonday.Add(a.free), gameMonday.Add(departs)), legs...)
	arrives := departs + segments[len(segments)-1].End
	a.income = sim.Payment(o.Reward, arrives-o.deadline) - sim.Crew{Model: a.model, Driver: sim.Usual}.CostOf(sim.StandardRates, meters, segments).Total()
	a.city, a.at, a.hours, a.free, a.onTrip, a.tripKm = o.to, o.end, after, arrives, true, meters
}

// until lets everything happen that the player does not see.
func (f *firm) until(t time.Duration) {
	for f.now+time.Hour <= t {
		f.now += time.Hour
	}
	for _, a := range f.trucks {
		for a.onTrip && a.free <= t {
			f.cash += a.income
			a.meters, a.onTrip = a.meters+a.tripKm, false
			if a.next != nil {
				o := *a.next
				a.next = nil
				f.drive(a, o, a.free)
			}
		}
		for a.isLeased && a.due <= t {
			f.cash -= a.model.Terms.Payment
			a.due += time.Duration(a.model.Terms.Days) * 24 * time.Hour
		}
	}
	f.lowest = min(f.lowest, f.cash)
}

func (f *firm) best(city int) (offer, bool) {
	open := f.look(city)
	if len(open) == 0 {
		return offer{}, false
	}
	points := f.points
	if points == nil {
		points = bestPay
	} else {
		f.seen.add(city, open)
	}
	best, most := 0, math.Inf(-1)
	for i, o := range open {
		if p := points(o, f.seen); p > most {
			best, most = i, p
		}
	}
	return f.take(city, best), true
}

func (f *firm) visit() {
	for _, a := range f.trucks {
		if !a.onTrip && a.free <= f.now {
			if o, ok := f.best(a.city); ok {
				f.drive(a, o, f.now)
			}
		}
		if a.onTrip && a.next == nil {
			if o, ok := f.best(a.city); ok {
				a.next = &o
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
	f := &firm{market: m, cash: sim.StartCapital, lowest: sim.StartCapital}
	f.add(home, sim.ModelByID("bozena"))
	if saves {
		days = 90
	}
	for d := range days {
		for _, h := range p.visits {
			f.until(time.Duration((float64(d) + h/24) * day))
			f.visit()
			for len(wishes) > 0 && f.cash >= wishes[0].costs()+sim.AdvertPrice {
				w := wishes[0]
				f.cash -= w.costs() + sim.AdvertPrice
				a := f.add(home, sim.ModelByID(w.model))
				a.free += sim.TrainRide(100_000) // the driver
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
func inFirms(p player, days int, wishes ...wish) []*firm {
	const worlds = 3
	var all []*firm
	var mu sync.Mutex
	var wg sync.WaitGroup
	for seed := range uint64(worlds) {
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
		when, _ := middle(inFirms(average, untilThen, w), realDays(0))
		how := "bought"
		if w.isLeased {
			how = "leased"
		}
		t.Logf("saving for a %s %s from the start takes %.1f real days", how, w.model, when)
		if when > 60 {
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
	}{{seldom, leased}, {average, leased}, {always, leased}, {average, bought}} {
		firms := inFirms(tc.player, untilThen, slices.Repeat([]wish{tc.wish}, trucks-1)...)
		day := func(n int) float64 { d, _ := middle(firms, realDays(n-2)); return d }
		lowest := slices.MinFunc(firms, func(a, b *firm) int { return cmp.Compare(a.lowest, b.lowest) }).lowest / sim.Euro
		t.Logf("%-8s player, %s, leased %-5v: 3 trucks after %4.1f real days, 5 after %4.1f, 7 after %4.1f and %d after %4.1f. The lowest balance was %d EUR",
			tc.name, tc.model, tc.isLeased, day(3), day(5), day(7), trucks, day(trucks), lowest)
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
