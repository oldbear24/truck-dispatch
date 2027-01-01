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
	paid   sim.Money // 0 for a leased one
	since  time.Duration
	lease  *sim.Lease // nil for one that was bought
	due    time.Duration
	rates  int       // that it still owes, for one that is half paid
	rate   sim.Money // one of them

	offers [2][]lineOffer
	looked time.Duration // the next time when new ones come
	at     int           // the stop where it stands, or to which it goes
	free   time.Duration // from then on it stands there
	gone   int64         // metres
	aboard []lineOffer
	comes  []income

	river []int // cm on each game day

	waits  bool // trucks or vans wait at the goal, and nobody has to send them
	longer float64

	lineLog
}

type income struct {
	at    time.Duration
	money sim.Money
}

type lineLog struct {
	trips, empty, loads, orders, late, clicks, emergencies int
	atOnce                                                 int
	earned, spent                                          sim.Money // orders, and everything that they cost
	paidBack                                               time.Duration
}

var lineMeters = map[string]int64{"train": 694_523, "plane": 291_047, "boat": 287_468}

// tuning is another version of the numbers, to compare. The zero value is the game as it is.
type tuning struct {
	name   string
	pay    float64 // of the orders, as a share, 0 for as it is
	open   int     // fewer orders at each stop, 0 for as it is
	rarely float64 // how many times as long until new ones come, 0 for as it is
	runs   float64 // the cost of a trip with all of its loads, as a share, 0 for as it is
	energy float64 // the price of energy, the same
	each   float64 // what each load costs on the way, the same
	waits  bool
	longer float64 // others are on the way, so a trip takes this share longer
	small  bool    // the small models cost less on their trips
	half   bool    // one pays half of it now, and the rest later
}

func (t tuning) of(k sim.LineKind) sim.LineKind {
	times := func(m sim.Money, x float64) sim.Money { return sim.Money(float64(m) * x) }
	if t.pay > 0 {
		k.Orders.PerLoad, k.Orders.PerTonne, k.Orders.PerLineKm = times(k.Orders.PerLoad, t.pay), times(k.Orders.PerTonne, t.pay), times(k.Orders.PerLineKm, t.pay)
	}
	if t.open > 0 {
		k.Orders.Open = t.open
	}
	if t.rarely > 0 {
		k.Orders.NewAfter = time.Duration(float64(k.Orders.NewAfter) * t.rarely)
	}
	if t.runs > 0 {
		k.PerTrip, k.PerKm, k.PerLoadKm = times(k.PerTrip, t.runs), times(k.PerKm, t.runs), times(k.PerLoadKm, t.runs)
	}
	if t.energy > 0 {
		k.Machine.Energy.Price = times(k.Machine.Energy.Price, t.energy)
	}
	if t.each > 0 {
		k.PerLoadKm = times(k.PerLoadKm, t.each)
	}
	return k
}

func openLine(k sim.LineKind, model string, seed uint64, now time.Duration, t tuning) *ownLine {
	k = t.of(k)
	own := k.With(model)
	if t.small {
		own = lessForSmall(own, model)
	}
	l := &ownLine{waits: t.waits, longer: t.longer, kind: own, usual: k, meters: lineMeters[k.ID], rng: rand.New(rand.NewPCG(seed, 77)), since: now, free: now, looked: now}
	l.paid = l.kind.Usual().Price
	if k.Water != nil {
		l.river = riverFor(seed, 56*4+10)
	}
	return l
}

// lessForSmall is what the small models would cost on their trips: 80, 55 and 50 of 100 for a train
// instead of 90, 75 and 80, and 85, 40 and 40 for a boat instead of 100, 60 and 70.
func lessForSmall(k sim.LineKind, model string) sim.LineKind {
	x, ok := map[string][3]float64{"rail_0": {0.8 / 0.9, 0.55 / 0.75, 0.5 / 0.8}, "river_0": {0.85, 0.4 / 0.6, 0.4 / 0.7}}[model]
	if !ok {
		return k
	}
	times := func(m sim.Money, x float64) sim.Money { return sim.Money(float64(m) * x) }
	k.PerTrip, k.PerKm = times(k.PerTrip, x[0]), times(k.PerKm, x[0])
	c, e := &k.Machine, &k.Machine.Energy
	e.PerKm, e.PerTonneKm, e.PerHour, e.PerTonneHr = e.PerKm*x[1], e.PerTonneKm*x[1], e.PerHour*x[1], e.PerTonneHr*x[1]
	c.PerKm, c.CheckPrice = times(c.PerKm, x[2]), times(c.CheckPrice, x[2])
	return k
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
	rent := sim.Money(0)
	for l.lease != nil && l.due <= now {
		rent, l.due = rent+l.lease.Payment, l.due+time.Duration(l.lease.Days)*24*time.Hour
	}
	for l.rates > 0 && l.due <= now {
		rent, l.due, l.rates = rent+l.rate, l.due+rateEvery, l.rates-1
	}
	l.spent += rent
	defer func() { sum -= rent }()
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
	from := now
	if l.waits {
		from = l.free
	}
	for _, o := range l.aboard {
		price, takes := l.truck(o.last)
		costs += price * sim.Money(o.Loads)
		if l.orders++; !l.waits {
			l.clicks++
		}
		paid := sim.Payment(o.Pay, from+takes-o.due)
		if l.kind.Usual().IsOld {
			paid += sim.OldBonus(paid, 1, 1)
		}
		if from+takes > o.due {
			l.late++
		}
		l.comes = append(l.comes, income{max(from+takes, now), paid})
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
	if l.kind.Air != nil {
		needs = int(float64(needs) * (1 + l.longer)) // it burns fuel in its circles, too
	}
	care := sim.Money(float64(l.kind.Machine.PerKm)*float64(l.meters)/1000) + l.kind.Machine.CheckPrice*sim.Money(l.meters)/sim.Money(l.kind.Machine.CheckEvery)
	trip := l.kind.Cost(l.meters, loads) + l.kind.Machine.Energy.Costs(needs, l.kind.Machine.Energy.Price) + care
	if brings < trip { // nobody goes for a loss, unless nothing has come here for long
		if now-l.free < 24*time.Hour {
			return costs
		}
		l.empty++
	}
	l.clicks += len(takes) + 2 // take each order, choose the loads, and leave
	if !l.waits {
		l.clicks += len(takes) // and hire for each
	} else if len(takes) > 0 {
		l.atOnce += len(takes) - 1 // what one click for all that fits would save
	}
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
	drive = time.Duration(float64(drive)*(1+l.longer)) + 45*time.Minute // others on the way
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
	pay := o.Pay / sim.Money(o.Loads)
	if l.kind.Usual().IsOld {
		pay += sim.OldBonus(pay, 1, 1)
	}
	return pay - first - last
}

func (l *ownLine) worth(now time.Duration) sim.Money {
	if l.lease != nil {
		return l.lease.Deposit
	}
	return l.kind.Usual().Value(l.paid, now-l.since, l.gone) - sim.Money(l.rates)*l.rate
}

// Half now, and the rest in eight real weeks with a small fee on that half.
const (
	rateEvery = 7 * 24 * time.Hour // game time, as for a lease
	rateCount = 32
	rateFee   = 0.06
)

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
}

func (c company) at(week int) sim.Money { return c.worth[week-1] }

// liveWithLines is like live, with carriers among the wishes.
func liveWithLines(m *market, home int, seed uint64, p player, weeks int, tune map[string]tuning, wishes ...wish) (c company) {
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
				if l.free <= now && f.cash < 3_000*sim.Euro && len(l.aboard) == 0 {
					l.clicks++ // there is nothing to pay for the next trip with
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
					costs := x.Price
					if w.isLeased {
						costs = x.Terms.Deposit + x.Terms.Payment
					}
					isHalf := tune[k.ID].half && !w.isLeased
					if isHalf {
						costs = x.Price / 2
					}
					if f.cash < costs+8_000*sim.Euro {
						break
					}
					f.cash -= costs
					l := openLine(k, w.model, seed*100+uint64(home), now, tune[k.ID])
					if w.isLeased {
						l.paid, l.lease, l.due = 0, x.Terms, now+time.Duration(x.Terms.Days)*24*time.Hour
					}
					if isHalf {
						l.rates, l.rate, l.due = rateCount, sim.Money(float64(x.Price-costs)*(1+rateFee)/rateCount), now+rateEvery
					}
					c.lines = append(c.lines, l)
				} else {
					// It keeps what the next trip of each carrier costs.
					if f.cash < w.costs()+sim.Money(len(c.lines))*8_000*sim.Euro {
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

// set is a version of the numbers for all kinds of lines.
type set struct {
	name string
	of   map[string]tuning // by kind
}

// corrections are those to choose from, next to the game as it is.
var corrections = []set{
	{"as it is", nil},
	{"ten weeks", map[string]tuning{"train": {pay: 0.58, energy: 0.6, open: 3, rarely: 2, waits: true}, "plane": {pay: 0.55, energy: 0.6, waits: true}, "boat": {pay: 0.79, energy: 0.35, each: 0.15, open: 2, rarely: 1.5, waits: true}}},
	{"ten weeks, as many orders as now", map[string]tuning{"train": {pay: 0.52, energy: 0.6, waits: true}, "plane": {pay: 0.52, energy: 0.35, waits: true}, "boat": {pay: 0.7, energy: 0.35, each: 0.15, waits: true}}},
	{"half way", map[string]tuning{"train": {pay: 0.65, energy: 0.6, open: 3, rarely: 2, waits: true}, "plane": {pay: 0.65, energy: 0.6, waits: true}, "boat": {pay: 0.85, energy: 0.35, each: 0.15, open: 2, rarely: 1.5, waits: true}}},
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
	players := []player{average, average.with(wise)}
	players[1].name, players[0].apart, players[1].apart = "wise", 3, 3
	sets := corrections
	type version struct {
		set
		name   string
		wishes []wish
	}
	for _, p := range players {
		var usual []float64
		ways := []version{{sets[0], "trucks only", all()}}
		for _, x := range sets {
			ways = append(ways, version{x, "small train", all("rail_0")}, version{x, "train", all("rail_1")}, version{x, "plane", all("air_1")}, version{x, "boat", all("river_1")}, version{x, "train, plane and boat", all("rail_1", "air_1", "river_1")})
		}
		for _, way := range ways {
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
						c := liveWithLines(openMarket(cities, seed, calendar{season: wholeYear}), home, seed, p, weeks, way.of, way.wishes...)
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
			t.Logf("%s, %s, %s: worth after each week, in thousand EUR: %s. That is %.1f times as much as with trucks only. %.0f trucks, and all of them together leave EUR %.0f in a real day. They take %.0f loads a day",
				p.name, way.set.name, way.name, strings.Join(row, " "), worth[weeks-1]/usual[weeks-1],
				middleOf(func(c company) float64 { return float64(len(c.trucks.trucks)) }),
				middleOf(func(c company) float64 {
					sum := c.trucks.worth() // everything that the carriers have cost and brought is in the cash
					for _, l := range c.lines {
						sum += l.paid + l.spent - l.earned
					}
					return float64(sum-sim.StartCapital) / 100 / (7 * weeks)
				}),
				middleOf(func(c company) float64 { return float64(c.trucks.log.trips) / (7 * weeks) }))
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

// What one carrier brings to somebody who looks in a few times a day and always has the money for its
// trips, with other numbers, too. That takes only seconds.
func TestCarriersWithOtherNumbers(t *testing.T) {
	if os.Getenv("LINE_COMPANY") == "" {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	const weeks, worlds = 12, 40
	for _, tune := range []tuning{
		{name: "as it is"}, {name: "trucks wait at the goal", waits: true},
		{name: "pay 80%", pay: 0.8, waits: true}, {name: "pay 65%", pay: 0.65, waits: true}, {name: "pay 50%", pay: 0.5, waits: true},
		{name: "a third of the orders", open: 2, rarely: 3, waits: true}, {name: "two orders, new ones after 6 times as long", open: 2, rarely: 6, waits: true},
		{name: "pay 65%, a third of the orders", pay: 0.65, open: 2, rarely: 3, waits: true},
		{name: "pay 50%, trips for 50%", pay: 0.5, runs: 0.5, waits: true}, {name: "pay 50%, trips for 50%, a third of the orders", pay: 0.5, runs: 0.5, open: 2, rarely: 3, waits: true},
	} {
		t.Logf("%s:", tune.name)
		for _, model := range []string{"rail_0", "rail_1", "rail_2", "air_0", "air_1", "air_2", "river_0", "river_1", "river_2"} {
			k, _ := lineOf(model)
			var text []string
			for _, p := range []player{average, seldom} {
				var day, trips, loads, late, orders, clicks float64
				for seed := range uint64(worlds) {
					l := openLine(k, model, seed, 0, tune)
					for d := range 7 * weeks {
						for _, h := range p.visits {
							now := time.Duration((float64(d) + h/24) * 24 * sim.DefaultSpeed * float64(time.Hour))
							l.until(now)
							l.visit(now)
						}
					}
					l.until(time.Duration(7 * weeks * 24 * sim.DefaultSpeed * float64(time.Hour)))
					const all = worlds * 7 * weeks
					day, trips, loads, late, orders, clicks = day+float64(l.earned-l.spent)/100/all, trips+float64(l.trips)/all, loads+float64(l.loads), late+float64(l.late), orders+float64(l.orders), clicks+float64(l.clicks)/all
				}
				price := float64(k.With(model).Usual().Price) / 100
				pays := "never pays for itself"
				if day > 0 {
					pays = fmt.Sprintf("paid after %.1f weeks", price/day/7)
				}
				text = append(text, fmt.Sprintf("%s: EUR %6.0f a real day, %s, %.1f trips with %.1f loads, %.0f%% late, %.0f clicks", p.name, day, pays, trips, loads/(trips*worlds*7*weeks), 100*late/max(orders, 1), clicks))
			}
			t.Logf("    %-8s %s", model, strings.Join(text, " | "))
		}
	}
}

// carrierAlone is what one brings in a real day, its trips and its loads.
func carrierAlone(model string, p player, tune tuning, worlds, weeks int) (day, trips, loads, clicks, atOnce float64) {
	k, _ := lineOf(model)
	for seed := range uint64(worlds) {
		l := openLine(k, model, seed, 0, tune)
		for d := range 7 * weeks {
			for _, h := range p.visits {
				now := time.Duration((float64(d) + h/24) * 24 * sim.DefaultSpeed * float64(time.Hour))
				l.until(now)
				l.visit(now)
			}
		}
		l.until(time.Duration(float64(7*weeks) * 24 * sim.DefaultSpeed * float64(time.Hour)))
		all := float64(worlds * 7 * weeks)
		day, trips, loads, clicks = day+float64(l.earned-l.spent)/100/all, trips+float64(l.trips)/all, loads+float64(l.loads)/all, clicks+float64(l.clicks)/all
		atOnce += float64(l.clicks-l.atOnce) / all
	}
	return day, trips, loads / max(trips, 0.01), clicks, atOnce
}

// Which numbers let all three models of a kind pay for themselves after about ten real weeks?
func TestNumbersForTenWeeks(t *testing.T) {
	if os.Getenv("LINE_COMPANY") == "" {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	type found struct {
		tuning
		weeks [3]float64
		off   float64
	}
	for _, k := range []sim.LineKind{sim.Train, sim.Boat, sim.Plane} {
		var list []found
		for pay := 0.40; pay < 1.01; pay += 0.03 {
			for _, energy := range []float64{1, 0.6, 0.35} {
				for _, each := range []float64{1, 0.5, 0.15} {
					for _, open := range []int{0, k.Orders.Open * 2 / 3, k.Orders.Open / 2, 2} {
						if k.PerLoadKm == 0 && each != 1 {
							continue
						}
						x := found{tuning: tuning{pay: pay, energy: energy, each: each, open: open, waits: true}}
						if open > 0 {
							x.rarely = float64(k.Orders.Open) / float64(open)
						}
						for i, m := range k.Models {
							day, _, _, _, _ := carrierAlone(m.ID, average, x.tuning, 6, 8)
							x.weeks[i] = float64(m.Price) / 100 / max(day, 1) / 7
							x.off = max(x.off, math.Abs(math.Log(x.weeks[i]/10)))
						}
						list = append(list, x)
					}
				}
			}
		}
		slices.SortFunc(list, func(a, b found) int { return int(math.Copysign(1, a.off-b.off)) })
		for _, x := range list[:6] {
			t.Logf("%s: pay %.2f, energy %.2f, each load %.2f, orders %d: paid after %.1f, %.1f and %.1f weeks", k.ID, x.pay, x.energy, x.each, x.open, x.weeks[0], x.weeks[1], x.weeks[2])
		}
	}
}

// recommended is the second correction a little milder, with small models that cost less on their trips.
var recommended = set{"recommended", map[string]tuning{"train": {pay: 0.53, energy: 0.6, waits: true, small: true}, "plane": {pay: 0.55, energy: 0.35, waits: true, small: true}, "boat": {pay: 0.69, energy: 0.35, each: 0.15, waits: true, small: true}}}

// with returns the same numbers with something else changed for all three.
func (s set) with(name string, change func(*tuning)) set {
	n := set{name, map[string]tuning{}}
	for id, t := range s.of {
		change(&t)
		n.of[id] = t
	}
	return n
}

var inTraffic = recommended.with("recommended, and trips 8% longer", func(t *tuning) { t.longer = 0.08 })

// One table for all models: as it is, and with each correction.
func TestTableOfCorrections(t *testing.T) {
	if os.Getenv("LINE_COMPANY") == "" {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	sets := append(slices.Clone(corrections), recommended, inTraffic, recommended.with("recommended, and trips 25% longer", func(t *tuning) { t.longer = 0.25 }), set{"as it is, and trucks go by themselves", map[string]tuning{"train": {waits: true}, "plane": {waits: true}, "boat": {waits: true}}})
	for _, x := range sets {
		t.Logf("%s:", x.name)
		for _, model := range []string{"rail_0", "rail_1", "rail_2", "air_0", "air_1", "air_2", "river_0", "river_1", "river_2", "rail_old", "air_old", "river_old"} {
			k, _ := lineOf(model)
			price := float64(k.With(model).Usual().Price) / 100
			if price == 0 {
				price = float64(sim.FindPrice) / 100
				for _, step := range sim.FindSteps[k.ID] {
					price += float64(step.Price) / 100
				}
			}
			var text []string
			for _, p := range []player{average, seldom} {
				day, trips, loads, clicks, atOnce := carrierAlone(model, p, x.of[k.ID], 30, 12)
				text = append(text, fmt.Sprintf("%s EUR %.0f a day, %.1f weeks, %.1f trips with %.1f loads, %.0f clicks, %.0f with one for all orders", p.name, day, price/max(day, 1)/7, trips, loads, clicks, atOnce))
			}
			t.Logf("    %-8s %s", model, strings.Join(text, " | "))
		}
	}
}

// When is a train or a plane the right step for a company? Bought or leased, with a few trucks or many.
func TestWhenToBuyATrain(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LINE_COMPANY"))
	if err != nil {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	const weeks = 16
	after := func(trucks int, model string, isLeased bool) (list []wish) {
		list = slices.Repeat([]wish{{"regional", true}}, 9)
		if model == "" {
			return list
		}
		return slices.Insert(list, trucks-1, wish{model, isLeased})
	}
	players := []player{average, average.with(wise)}
	players[1].name, players[0].apart, players[1].apart = "wise", 3, 3
	type way struct {
		name   string
		of     map[string]tuning
		wishes []wish
	}
	// Planes and boats that are paid better, to see whether that helps somebody who saves for one.
	more := inTraffic.with("", func(*tuning) {})
	plane, boat := more.of["plane"], more.of["boat"]
	plane.pay, boat.pay = 0.63, 0.77
	more.of["plane"], more.of["boat"] = plane, boat
	now, half := inTraffic.of, inTraffic.with("", func(t *tuning) { t.half = true }).of
	ways := map[string][]way{
		"train": {{"train bought with 3 trucks", now, after(3, "rail_1", false)}, {"train bought with 6 trucks", now, after(6, "rail_1", false)}, {"train bought with 10 trucks", now, after(10, "rail_1", false)},
			{"train leased with 3 trucks", now, after(3, "rail_1", true)}, {"train leased with 6 trucks", now, after(6, "rail_1", true)}},
		"plane": {{"plane bought with 6 trucks", now, after(6, "air_1", false)}, {"plane bought with 10 trucks", now, after(10, "air_1", false)}, {"plane leased with 3 trucks", now, after(3, "air_1", true)}, {"plane leased with 6 trucks", now, after(6, "air_1", true)}},
		"boat":  {{"boat bought with 6 trucks", now, after(6, "river_1", false)}, {"boat bought with 10 trucks", now, after(10, "river_1", false)}, {"boat leased with 3 trucks", now, after(3, "river_1", true)}, {"boat leased with 6 trucks", now, after(6, "river_1", true)}},
		"more":  {{"plane with more pay, bought with 6 trucks", more.of, after(6, "air_1", false)}, {"plane with more pay, bought with 10 trucks", more.of, after(10, "air_1", false)}, {"boat with more pay, bought with 6 trucks", more.of, after(6, "river_1", false)}, {"boat with more pay, bought with 10 trucks", more.of, after(10, "river_1", false)}},
		"half": {{"train half paid with 3 trucks", half, after(3, "rail_1", false)}, {"train half paid with 6 trucks", half, after(6, "rail_1", false)}, {"plane half paid with 3 trucks", half, after(3, "air_1", false)}, {"plane half paid with 6 trucks", half, after(6, "air_1", false)},
			{"boat half paid with 3 trucks", half, after(3, "river_1", false)}, {"boat half paid with 6 trucks", half, after(6, "river_1", false)}},
		"small": {{"small train bought with 3 trucks", now, after(3, "rail_0", false)}, {"small train bought with 6 trucks", now, after(6, "rail_0", false)}, {"small plane bought with 6 trucks", now, after(6, "air_0", false)}, {"small boat bought with 6 trucks", now, after(6, "river_0", false)}},
	}[os.Getenv("LINE_WAYS")]
	for _, p := range players {
		var usual []float64
		for _, way := range append([]way{{"trucks only", nil, after(0, "", false)}}, ways...) {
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
						c := liveWithLines(openMarket(cities, seed, calendar{season: wholeYear}), home, seed, p, weeks, way.of, way.wishes...)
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
			var worth []float64
			for w := 1; w <= weeks; w++ {
				worth = append(worth, middleOf(func(c company) float64 { return float64(c.at(w)) / 100_000 }))
			}
			if usual == nil {
				usual = worth
			}
			ahead := "never in these weeks"
			for w := weeks; w > 0 && worth[w-1] >= usual[w-1]; w-- {
				ahead = fmt.Sprintf("from week %d on", w)
			}
			since := middleOf(func(c company) float64 {
				if len(c.lines) == 0 {
					return math.Inf(1)
				}
				return c.lines[0].since.Hours() / 24 / sim.DefaultSpeed
			})
			t.Logf("%s, %s: after %.0f days. Worth after 4, 6, 8, 10, 12 and 16 weeks: %.0f, %.0f, %.0f, %.0f, %.0f, %.0f thousand. After 8 weeks %+.0f%%, after 12 %+.0f%%, and ahead %s",
				p.name, way.name, since, worth[3], worth[5], worth[7], worth[9], worth[11], worth[15], 100*(worth[7]/usual[7]-1), 100*(worth[11]/usual[11]-1), ahead)
		}
	}
}
