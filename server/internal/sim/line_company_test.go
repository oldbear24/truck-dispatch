package sim_test

import (
	"fmt"
	"math"
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What trains, planes and boats do to the money of a whole company. The player looks in a few times a day,
// and nobody does anything for the carriers in between. All luck here is apart from that of the trucks, so
// whoever has no carrier plays exactly the same as before.
//
// This only measures: it takes long and runs if somebody asks for it, with LINE_COMPANY as the number of
// worlds.

// lineOffer is an order at a stop, or one that the company has taken.
type lineOffer struct {
	sim.LineOrder
	expires     time.Duration
	due         time.Duration
	first, last int64 // metres of the trucks
}

// ownLine is a line on which a company has one carrier.
type ownLine struct {
	kind   sim.LineKind // of its model
	usual  sim.LineKind
	meters int64
	rng    *rand.Rand
	paid   sim.Money
	since  time.Duration

	offers [2][]lineOffer
	looked time.Duration // the next time when new ones come
	at     int           // the stop where it stands, or to which it goes
	free   time.Duration // from then on it stands there
	gone   int64         // metres
	aboard []lineOffer
	comes  []income

	river []int // cm on each game day

	lineLog
}

type income struct {
	at    time.Duration
	money sim.Money
}

type lineLog struct {
	trips, empty, loads, orders, late, clicks, emergencies int
	earned, spent                                          sim.Money // orders, and everything that they cost
	paidBack                                               time.Duration
}

var lineMeters = map[string]int64{"train": 694_523, "plane": 291_047, "boat": 287_468}

func openLine(k sim.LineKind, model string, seed uint64, now time.Duration) *ownLine {
	l := &ownLine{kind: k.With(model), usual: k, meters: lineMeters[k.ID], rng: rand.New(rand.NewPCG(seed, 77)), since: now, free: now, looked: now}
	l.paid = l.kind.Usual().Price
	if k.Water != nil {
		l.river = riverFor(seed, 56*4+10)
	}
	return l
}

// riverFor is the water of some days of the game, from the weather that the game deals.
func riverFor(seed uint64, n int) []int {
	rng := rand.New(rand.NewPCG(seed, 78))
	regions := []sim.Climate{{Swing: 1.1, Wind: 0.7}, {Swing: 1.05, Wind: 1}}
	last := []sim.Weather{regions[0].Typical(sim.DateOf(0)), regions[1].Typical(sim.DateOf(0))}
	var days []sim.WaterDay
	for day := range n {
		d := sim.WaterDay{Season: sim.DateOf(day).Season}
		for i, c := range regions {
			next := c.Next(rng, sim.DateOf(day), last[i], false)
			d.Rain, d.Melted = d.Rain+next.Rain/2, d.Melted+max(0, last[i].Snow-next.Snow)/2
			last[i] = next
		}
		days = append(days, d)
	}
	var list []int
	for _, x := range sim.WaterAfter(days) {
		list = append(list, x.Cm)
	}
	return list
}

func (l *ownLine) cm(at time.Duration) int {
	return l.river[min(int(at/(24*time.Hour)), len(l.river)-1)]
}

// road is the way of a hired truck: customers live up to the limit of the line from the stop.
func (l *ownLine) road() int64 {
	most := l.usual.Orders.Within
	if most == 0 {
		most = 25
	}
	return int64((8 + l.rng.Float64()*(most*1.25-8)) * 1000)
}

// truck is what a hired one costs and how long it takes.
func (l *ownLine) truck(meters int64) (sim.Money, time.Duration) {
	return l.usual.Hire.For(meters, time.Duration(float64(meters)/60_000*float64(time.Hour)))
}

// newOffers fills the lists at both stops, as the server does.
func (l *ownLine) newOffers(now time.Duration) {
	o := l.usual.Orders
	for ; l.looked <= now; l.looked += o.NewAfter {
		for i := range l.offers {
			l.offers[i] = slices.DeleteFunc(l.offers[i], func(x lineOffer) bool { return x.expires <= l.looked })
			for len(l.offers[i]) < o.Open {
				easy := !slices.ContainsFunc(l.offers[i], func(x lineOffer) bool { return x.Loads == o.EasyLoads })
				x := lineOffer{first: l.road(), last: l.road()}
				x.LineOrder = o.New(l.rng, o.Goods[l.rng.IntN(len(o.Goods))], l.meters, x.first+x.last, easy)
				x.expires = l.looked + x.OpenFor
				l.offers[i] = append(l.offers[i], x)
			}
		}
	}
}

// until lets everything happen that the player does not see, and returns the money that came.
func (l *ownLine) until(now time.Duration) (sum sim.Money) {
	l.newOffers(now)
	l.comes = slices.DeleteFunc(l.comes, func(x income) bool {
		if x.at <= now {
			sum += x.money
			return true
		}
		return false
	})
	l.earned += sum
	if l.paidBack == 0 && l.earned-l.spent >= l.paid {
		l.paidBack = now - l.since
	}
	return sum
}

// visit is what a normal player does with one look: trucks for what has arrived, and then orders, trucks
// and a plan for the next trip, all at once. It returns what that costs.
func (l *ownLine) visit(now time.Duration) (costs sim.Money) {
	l.clicks++ // to look
	if l.free > now {
		return 0
	}
	for _, o := range l.aboard {
		price, takes := l.truck(o.last)
		costs += price * sim.Money(o.Loads)
		l.clicks, l.orders = l.clicks+1, l.orders+1
		paid := sim.Payment(o.Pay, now+takes-o.due)
		if now+takes > o.due {
			l.late++
		}
		l.comes = append(l.comes, income{now + takes, paid})
	}
	l.aboard = nil
	defer func() { l.spent += costs }()

	m := l.kind.Usual()
	most, places := m.MaxTonnes, m.MaxLoads
	if w := l.kind.Water; w != nil {
		most = min(most, w.Most(l.cm(now+12*time.Hour)))
	}
	var needs int
	if a := l.kind.Air; a != nil {
		way, reserve := a.Fuel(float64(l.meters), 124_000, 1)
		most, needs = a.MostTonnes-a.EmptyTonnes-float64(way+reserve)/1000, way
	}
	// The best pay for each load first, as long as a whole order fits.
	list := slices.Clone(l.offers[l.at])
	slices.SortFunc(list, func(a, b lineOffer) int { return int(l.net(b) - l.net(a)) })
	var takes []lineOffer
	loads, tonnes, ready := 0, 0.0, now
	var trucks, brings sim.Money
	for _, o := range list {
		more := float64(o.Loads) * (o.Tonnes + m.Empty)
		if loads+o.Loads > places || tonnes+more > most {
			continue
		}
		price, drive := l.truck(o.first)
		takes = append(takes, o)
		loads, tonnes, trucks, brings, ready = loads+o.Loads, tonnes+more, trucks+price*sim.Money(o.Loads), brings+l.net(o)*sim.Money(o.Loads), max(ready, now+drive)
	}
	departs := ready + l.kind.Closes
	if every := l.kind.Every; every > 0 {
		departs = (departs + every - 1) / every * every
	}
	var drive time.Duration
	speed := 1.0
	if l.kind.Air != nil {
		drive = l.kind.Air.Flight(float64(l.meters))
	} else {
		speed = m.Speed(tonnes)
		if w := l.kind.Water; w != nil {
			speed = w.Speed(l.cm(departs), l.at == 0)
		}
		drive = time.Duration(float64(l.meters) / 1000 / speed * float64(time.Hour))
		needs = l.kind.Machine.Energy.Needs(l.meters, tonnes, drive, 1)
	}
	care := sim.Money(float64(l.kind.Machine.PerKm)*float64(l.meters)/1000) + l.kind.Machine.CheckPrice*sim.Money(l.meters)/sim.Money(l.kind.Machine.CheckEvery)
	trip := l.kind.Cost(l.meters, loads) + l.kind.Machine.Energy.Costs(needs, l.kind.Machine.Energy.Price) + care
	if brings < trip { // nobody goes for a loss, unless nothing has come here for long
		if now-l.free < 24*time.Hour {
			return costs
		}
		l.empty++
	}
	l.clicks += 2*len(takes) + 2 // take and hire for each order, choose the loads, and leave
	for _, o := range takes {
		o.due = now + o.DueIn
		l.aboard = append(l.aboard, o)
		i := slices.IndexFunc(l.offers[l.at], func(x lineOffer) bool { return x.expires == o.expires && x.Pay == o.Pay })
		l.offers[l.at] = slices.Delete(l.offers[l.at], i, i+1)
	}
	costs += trucks + trip
	// The rule keeps the parts good, so they are in the middle between new and worn on average.
	parts := make([]float64, len(l.kind.Machine.Parts))
	for i := range parts {
		parts[i] = 65
	}
	drive += 45 * time.Minute // others on the way
	if l.rng.Float64() < l.kind.Machine.ChanceOf(l.kind.Machine.Effects(parts, false)) {
		l.emergencies++
		e := l.kind.Emergency
		c, ok := e.Choice(e.Safe)
		if !ok {
			c = e.Choices[0]
			drive += drive + 4*time.Hour // back, and once more
			costs += trip
		}
		costs, drive = costs+c.Price, drive+c.Takes+e.Waits
	}
	l.trips, l.loads = l.trips+1, l.loads+loads
	l.at, l.free, l.gone = 1-l.at, departs+drive+l.kind.Unload, l.gone+l.meters
	return costs
}

// net is what one load of an order leaves after both trucks.
func (l *ownLine) net(o lineOffer) sim.Money {
	first, _ := l.truck(o.first)
	last, _ := l.truck(o.last)
	return o.Pay/sim.Money(o.Loads) - first - last
}

func (l *ownLine) worth(now time.Duration) sim.Money {
	return l.kind.Usual().Value(l.paid, now-l.since, l.gone)
}

// wishes of a company: a model of a carrier, or a truck.
func lineOf(model string) (k sim.LineKind, ok bool) {
	for _, k := range []sim.LineKind{sim.Train, sim.Plane, sim.Boat} {
		if _, ok := k.Model(model); ok {
			return k, true
		}
	}
	return k, false
}

// company is how one did, week by week.
type company struct {
	worth, cash []sim.Money
	lines       []*ownLine
	trucks      *firm
	clicks      int // for the trucks
}

func (c company) at(week int) sim.Money { return c.worth[week-1] }

// liveWithLines is like live, with carriers among the wishes.
func liveWithLines(m *market, home int, seed uint64, p player, weeks int, wishes ...wish) (c company) {
	const day = 24 * sim.DefaultSpeed * float64(time.Hour)
	f := &firm{market: m, habits: p.habits, seen: make(notes, len(m.cities)), cash: sim.StartCapital, lowest: sim.StartCapital, radio: p.radio()}
	f.add(home, sim.ModelByID("bozena"))
	c.trucks = f
	for d := range 7 * weeks {
		for i, h := range p.visits {
			now := time.Duration((float64(d) + h/24) * day)
			f.until(now)
			for _, l := range c.lines {
				f.cash += l.until(now)
				if l.free <= now && f.cash < 15_000*sim.Euro && len(l.aboard) == 0 {
					l.clicks++ // it cannot pay for the trucks of a whole trip now
					continue
				}
				f.cash -= l.visit(now)
			}
			f.visit(time.Duration((float64(d) + p.after(i)/24) * day))
			for len(wishes) > 0 {
				w := wishes[0]
				if k, ok := lineOf(w.model); ok {
					x, _ := k.Model(w.model)
					// Somebody who buys one wants to be able to load it, too.
					if f.cash < x.Price+10_000*sim.Euro {
						break
					}
					f.cash -= x.Price
					c.lines = append(c.lines, openLine(k, w.model, seed*100+uint64(home), now))
				} else {
					if f.cash < w.costs() {
						break
					}
					f.cash -= w.costs()
					a := f.add(home, sim.ModelByID(w.model))
					a.stands.free += sim.TrainRide(100_000)
					if w.isLeased {
						a.isLeased, a.deposit, a.due = true, a.model.Terms.Deposit, f.now+time.Duration(a.model.Terms.Days)*24*time.Hour
					} else {
						a.paid = a.model.Price
					}
					f.bought = append(f.bought, f.now)
				}
				wishes = wishes[1:]
			}
		}
		f.cash += p.evening
		if d%7 == 6 {
			sum := f.worth()
			for _, l := range c.lines {
				sum += l.worth(f.now)
			}
			c.worth, c.cash = append(c.worth, sum), append(c.cash, f.cash)
		}
	}
	return c
}

func TestCompaniesWithTrainsPlanesAndBoats(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LINE_COMPANY"))
	if err != nil {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	const weeks = 8
	truck := wish{"regional", true}
	three := slices.Repeat([]wish{truck}, 2) // and the first one is there
	all := func(first ...string) (list []wish) {
		list = slices.Clone(three)
		for _, m := range first {
			list = append(list, wish{m, false})
		}
		return append(list, slices.Repeat([]wish{truck}, 7)...)
	}
	players := []player{average, average.with(wise), seldom}
	players[1].name, players[0].apart, players[1].apart, players[2].apart = "wise", 3, 3, 3
	for _, p := range players {
		var usual []float64
		for _, way := range []struct {
			name   string
			wishes []wish
		}{
			{"trucks only", all()},
			{"small train", all("rail_0")}, {"train", all("rail_1")},
			{"small plane", all("air_0")}, {"plane", all("air_1")},
			{"small boat", all("river_0")}, {"boat", all("river_1")},
			{"all three", all("rail_1", "air_1", "river_1")},
		} {
			var list []company
			var mu sync.Mutex
			var wg sync.WaitGroup
			for seed := range uint64(worlds) {
				cities := randomWorld(seed)
				for home := range cities {
					if !p.livesIn(home, seed) {
						continue
					}
					wg.Go(inTurn(func() {
						c := liveWithLines(openMarket(cities, seed, calendar{season: wholeYear}), home, seed, p, weeks, way.wishes...)
						mu.Lock()
						defer mu.Unlock()
						list = append(list, c)
					}))
				}
			}
			wg.Wait()
			middleOf := func(of func(company) float64) float64 {
				var x []float64
				for _, c := range list {
					x = append(x, of(c))
				}
				slices.Sort(x)
				return x[len(x)/2]
			}
			var row []string
			var worth []float64
			for w := 1; w <= weeks; w++ {
				v := middleOf(func(c company) float64 { return float64(c.at(w)) / 100 })
				worth = append(worth, v)
				row = append(row, fmt.Sprintf("%.0f", v/1000))
			}
			if usual == nil {
				usual = worth
			}
			t.Logf("%s, %s: worth after each week, in thousand EUR: %s. That is %.1f times as much as with trucks only. %.0f trucks, and they earn EUR %.0f in a real day each",
				p.name, way.name, strings.Join(row, " "), worth[weeks-1]/usual[weeks-1],
				middleOf(func(c company) float64 { return float64(len(c.trucks.trucks)) }),
				middleOf(func(c company) float64 {
					return float64(c.trucks.log.income) / 100 / (7 * weeks) / float64(len(c.trucks.trucks))
				}))
			for i := range way.wishes {
				var got []*ownLine
				for _, c := range list {
					if i < len(c.lines) {
						got = append(got, c.lines[i])
					}
				}
				if len(got) == 0 {
					break
				}
				med := func(of func(*ownLine) float64) float64 {
					var x []float64
					for _, l := range got {
						x = append(x, of(l))
					}
					slices.Sort(x)
					return x[len(x)/2]
				}
				real := func(d time.Duration) float64 { return d.Hours() / 24 / sim.DefaultSpeed }
				end := time.Duration(7 * weeks * 24 * sim.DefaultSpeed * float64(time.Hour))
				days := func(l *ownLine) float64 { return max(real(end-l.since), 0.1) }
				t.Logf("    %s in %d of %d companies, bought after %.1f real days, and it has paid for itself %.1f days later. EUR %.0f in a real day, %.1f trips a day with %.1f loads, %.0f of 100 orders late, %.0f clicks a day",
					got[0].kind.Usual().ID, len(got), len(list), med(func(l *ownLine) float64 { return real(l.since) }),
					med(func(l *ownLine) float64 {
						if l.paidBack == 0 {
							return math.Inf(1)
						}
						return real(l.paidBack)
					}),
					med(func(l *ownLine) float64 { return float64(l.earned-l.spent) / 100 / days(l) }),
					med(func(l *ownLine) float64 { return float64(l.trips) / days(l) }),
					med(func(l *ownLine) float64 { return float64(l.loads) / float64(max(l.trips, 1)) }),
					med(func(l *ownLine) float64 { return 100 * float64(l.late) / math.Max(float64(l.orders), 1) }),
					med(func(l *ownLine) float64 { return float64(l.clicks) / days(l) }))
			}
		}
	}
}
