package sim_test

import (
	"cmp"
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

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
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
	isOwn       bool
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
	debt   sim.Debt // for one that is half paid

	offers [2][]lineOffer
	looked time.Duration // the next time when new ones come
	at     int           // the stop where it stands, or to which it goes
	free   time.Duration // from then on it stands there
	gone   int64         // metres
	aboard []lineOffer
	comes  []income

	river  []int      // cm on each game day
	beside [2]float64 // from each stop to the other airport, in metres

	waits  bool // trucks or vans wait at the goal, and nobody has to send them
	longer float64
	who    string
	land   map[sim.LandKind]int // levels at the first stop
	own    time.Duration        // the next time when the customers of the shed come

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

var lineMeters = map[string]int64{"train": 694_523, "plane": 291_047, "boat": 275_561}

// newerLine is what is different on the second or third line of a kind.
type newerLine struct {
	kind     sim.LineKind
	meters   int64
	beside   [2]float64 // from each of the two stops to the airport beside the line, in metres
	climates []sim.Climate
	longer   float64 // see waitsFor
}

var newerLines = [...]map[string]newerLine{2: {
	"train": {kind: sim.Train.On(sim.NurembergVienna), meters: lines.WayOf("rail-2").Meters, longer: 0.095},
	"plane": {kind: sim.Plane.On(sim.BerlinMunich), meters: lines.WayOf("air-2").Meters, beside: [2]float64{139_000, 333_000}, longer: 0.053},
	"boat":  {kind: sim.Boat.On(sim.LinzBratislava), meters: lines.WayOf("river-2").Meters, climates: []sim.Climate{{Swing: 1.1, Wind: 0.8}, {Warmth: -0.5, Swing: 1.05, Wind: 1}, {Warmth: -1, Swing: 1.05, Wind: 1}}, longer: 0.16},
}, 3: {
	"train": {kind: sim.Train.On(sim.RostockBrno), meters: lines.WayOf("rail-3").Meters, longer: 0.095},
	"plane": {kind: sim.Plane.On(sim.LeipzigBratislava), meters: lines.WayOf("air-3").Meters, beside: [2]float64{202_000, 304_000}, longer: 0.053},
	"boat":  {kind: sim.Boat.On(sim.MagdeburgHamburg), meters: lines.WayOf("river-3").Meters, climates: []sim.Climate{{Swing: 1.1, Wind: 0.7}, {Swing: 1.05, Wind: 1}, {Warmth: 0.5, Swing: 1, Wind: 1}}, longer: 0.03},
}}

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
	half   bool    // one pays half of it now, and the rest later
	who    string  // naive, middle or the sensible one, see TestAYearOnTheLines
	land   map[sim.LandKind]int
	nth    int // on the second or third line of its kind, 0 for the first one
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
	meters, beside, climates := lineMeters[k.ID], [2]float64{124_000, 124_000}, []sim.Climate{{Swing: 1.1, Wind: 0.7}, {Swing: 1.05, Wind: 1}}
	if t.nth > 0 {
		x := newerLines[t.nth][k.ID]
		k, meters, beside, climates = x.kind, x.meters, x.beside, x.climates
	}
	k = t.of(k)
	own := k.With(model)
	l := &ownLine{waits: t.waits, longer: t.longer, who: t.who, land: t.land, kind: own, usual: k, meters: meters, beside: beside, rng: rand.New(rand.NewPCG(seed, 77)), since: now, free: now, looked: now}
	l.paid = l.kind.Usual().Price
	if k.Water != nil {
		l.river = riverFor(seed, 56*4+10, k.Water.Stream, climates)
	}
	return l
}

// riverFor is the water of some days of the game, from the weather that the game deals.
func riverFor(seed uint64, n int, stream sim.Stream, regions []sim.Climate) []int {
	rng := rand.New(rand.NewPCG(seed, 78))
	var last []sim.Weather
	for _, c := range regions {
		last = append(last, c.Typical(sim.DateOf(0)))
	}
	share := float64(len(regions))
	var days []sim.WaterDay
	for day := range n {
		d := sim.WaterDay{Season: sim.DateOf(day).Season}
		for i, c := range regions {
			next := c.Next(rng, sim.DateOf(day), last[i], false)
			d.Rain, d.Melted = d.Rain+next.Rain/share, d.Melted+max(0, last[i].Snow-next.Snow)/share
			last[i] = next
		}
		days = append(days, d)
	}
	var list []int
	for _, x := range stream.WaterAfter(days) {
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
		most = 42 // in the cities of the airports, 30 km on average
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
			for l.openTo(i, false) < o.Open {
				easy := !slices.ContainsFunc(l.offers[i], func(x lineOffer) bool { return x.Loads == o.EasyLoads })
				x := lineOffer{first: l.road(), last: l.road()}
				x.LineOrder = o.New(l.rng, o.Goods[l.rng.IntN(len(o.Goods))], l.meters, x.first+x.last, easy)
				x.expires = l.looked + x.OpenFor
				l.offers[i] = append(l.offers[i], x)
			}
		}
	}
}

// does is what a building does at a stop. Only the first one has any.
func (l *ownLine) does(stop int, k sim.LandKind) sim.LandLevel {
	if stop != 0 {
		return sim.LandLevel{}
	}
	return k.Level(l.land[k])
}

func (l *ownLine) openTo(stop int, isOwn bool) (n int) {
	for _, o := range l.offers[stop] {
		if o.isOwn == isOwn {
			n++
		}
	}
	return n
}

// newOwn lets the customers of the shed come, as those of a warehouse do.
func (l *ownLine) newOwn(now time.Duration) {
	o := l.usual.Orders.OfShed()
	for ; l.own <= now; l.own += l.usual.ShedEvery() {
		for l.openTo(0, true) < l.does(0, sim.GoodsShed).Orders {
			x := lineOffer{first: l.road(), last: l.road(), isOwn: true}
			x.LineOrder = o.New(l.rng, o.Goods[l.rng.IntN(len(o.Goods))], l.meters, x.first+x.last, false)
			x.Pay, x.expires = sim.Money(float64(x.Pay)*sim.OwnLoadPay), l.own+x.OpenFor
			l.offers[0] = append(l.offers[0], x)
		}
	}
}

// until lets everything happen that the player does not see, and returns the money that came.
func (l *ownLine) until(now time.Duration) (sum sim.Money) {
	l.newOffers(now)
	l.newOwn(now)
	rent := sim.Money(0)
	for l.lease != nil && l.due <= now {
		rent, l.due = rent+l.lease.Payment, l.due+time.Duration(l.lease.Days)*24*time.Hour
	}
	for l.debt.Left > 0 && l.due <= now { // as if there were always enough money, which the company sees to
		rent, l.due = rent+l.debt.Due(1<<50), l.due+sim.HalfEvery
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
		price -= price * l.does(l.at, sim.LineOffice).TrucksOff / 100
		costs += price * sim.Money(o.Loads)
		if l.orders++; !l.waits {
			l.clicks++
		}
		paid := sim.Payment(o.Pay, from+takes-o.due)
		if l.kind.Air != nil {
			paid = paid * 91 / 100 // fog, storms and nights in Brno, which only the real game has. Measured with TestAYearOnTheLines.
		}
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
		way, reserve := a.Fuel(float64(l.meters), l.beside[1-l.at], 1)
		most, needs = a.MostTonnes-a.EmptyTonnes-float64(way+reserve)/1000, way
	}
	// The best pay for each load first, as long as a whole order fits.
	list := slices.Clone(l.offers[l.at])
	if l.who != "naive" {
		slices.SortFunc(list, func(a, b lineOffer) int { return int(l.net(b) - l.net(a)) })
	}
	var takes []lineOffer
	loads, tonnes, ready := 0, 0.0, now
	var trucks, brings sim.Money
	for _, o := range list {
		more := float64(o.Loads) * (o.Tonnes + m.Empty)
		if loads+o.Loads > places || tonnes+more > most {
			continue
		}
		price, drive := l.truck(o.first)
		price -= price * l.does(l.at, sim.LineOffice).TrucksOff / 100
		takes = append(takes, o)
		loads, tonnes, trucks, brings, ready = loads+o.Loads, tonnes+more, trucks+price*sim.Money(o.Loads), brings+l.net(o)*sim.Money(o.Loads), max(ready, now+drive)
	}
	quicker := func(stop int, d time.Duration) time.Duration {
		return d * time.Duration(100-l.kind.CraneLess(l.land[sim.Crane]*(1-stop))) / 100
	}
	departs := ready + quicker(l.at, l.kind.Closes)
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
	care := sim.Money(float64(l.kind.Machine.PerKm)*l.kind.Machine.Wears(l.meters)/1000) + l.kind.Machine.CheckPrice*sim.Money(l.meters)/sim.Money(l.kind.Machine.CheckEvery)
	care -= care * l.does(l.at, sim.Works).PartsOff / 100 // where it has arrived
	energy := l.kind.Machine.Energy.Costs(needs, l.kind.Machine.Energy.Price)
	energy -= energy * sim.Money(l.does(l.at, sim.EnergyStore).PercentOff) / 100
	trip := l.kind.Cost(l.meters, loads) + energy + care
	if l.kind.Air != nil && l.rng.Float64() < 0.34 { // it takes off or lands in a night
		trip += l.kind.Air.NightFee
	}
	if l.who == "middle" && loads*2 < places && tonnes*2 < most {
		return costs
	}
	if l.who == "" && brings < trip { // nobody goes for a loss, unless nothing has come here for long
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
	drive = time.Duration(float64(drive) * (1 + l.longer)) // others are on the way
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
	l.at, l.free, l.gone = 1-l.at, departs+drive+quicker(1-l.at, l.kind.Unload), l.gone+l.meters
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
	return l.kind.Usual().Value(l.paid, now-l.since, l.gone) - l.debt.Next(l.debt.Left)
}

// wishes of a company: a model of a carrier, or a truck.
func lineOf(model string) (k sim.LineKind, ok bool) {
	for _, k := range []sim.LineKind{sim.Train.On(sim.PragueHamburg), sim.Plane.On(sim.PragueVienna), sim.Boat.On(sim.DresdenMagdeburg)} {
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
						costs = x.Half().Now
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
						l.debt, l.due = x.Half().Debt(), now+sim.HalfEvery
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
	sets := []set{usualNow}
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

// usualNow is what the game has: hired trucks go on by themselves.
var usualNow = set{"as it is", map[string]tuning{"train": {waits: true}, "plane": {waits: true}, "boat": {waits: true}}}

// with returns the same numbers with something else changed for all three.
func (s set) with(name string, change func(*tuning)) set {
	n := set{name, map[string]tuning{}}
	for id, t := range s.of {
		if t.longer = waitsFor[id]; change != nil {
			change(&t)
		}
		n.of[id] = t
	}
	return n
}

var inTraffic = usualNow.with("with others on the way", nil)

// waitsFor is how much longer a trip takes because others are on the way, as a share, without any choice of
// the player. Measured over 200 days with the rules of the traffic.
var waitsFor = map[string]float64{"train": 0.095, "plane": 0.053, "boat": 0.024}

// One table for all models: as it is, and with each correction.
func TestTableOfCorrections(t *testing.T) {
	if os.Getenv("LINE_COMPANY") == "" {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	sets := []set{usualNow, inTraffic, usualNow.with("trips 25% longer", func(t *tuning) { t.longer = 0.25 })}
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
	now, half := inTraffic.of, inTraffic.with("", func(t *tuning) { t.half = true }).of
	ways := map[string][]way{
		"train": {{"train bought with 3 trucks", now, after(3, "rail_1", false)}, {"train bought with 6 trucks", now, after(6, "rail_1", false)}, {"train bought with 10 trucks", now, after(10, "rail_1", false)},
			{"train leased with 3 trucks", now, after(3, "rail_1", true)}, {"train leased with 6 trucks", now, after(6, "rail_1", true)}},
		"plane": {{"plane bought with 6 trucks", now, after(6, "air_1", false)}, {"plane bought with 10 trucks", now, after(10, "air_1", false)}, {"plane leased with 3 trucks", now, after(3, "air_1", true)}, {"plane leased with 6 trucks", now, after(6, "air_1", true)}},
		"boat":  {{"boat bought with 6 trucks", now, after(6, "river_1", false)}, {"boat bought with 10 trucks", now, after(10, "river_1", false)}, {"boat leased with 3 trucks", now, after(3, "river_1", true)}, {"boat leased with 6 trucks", now, after(6, "river_1", true)}},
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

// What one of each kind leaves to the three players of TestAYearOnTheLines, who all look in five times a day.
func TestThreePlayersOfALine(t *testing.T) {
	if os.Getenv("LINE_COMPANY") == "" {
		t.Skip("only if somebody asks for it: LINE_COMPANY=3")
	}
	for _, model := range []string{"rail_0", "rail_1", "rail_2", "air_0", "air_1", "air_2", "river_0", "river_1", "river_2", "rail_old", "air_old", "river_old"} {
		k, _ := lineOf(model)
		var text []string
		for _, who := range []string{"naive", "middle", ""} {
			day, trips, loads, _, _ := carrierAlone(model, average, tuning{waits: true, longer: waitsFor[k.ID], who: who}, 30, 12)
			text = append(text, fmt.Sprintf("%s %5.0f a day, %.1f trips with %.1f loads", cmp.Or(who, "sensible"), day, trips, loads))
		}
		t.Logf("%-9s %s", k.With(model).Usual().ID, strings.Join(text, " | "))
	}
}

// Does a train, a plane or a boat earn about as much on the newer lines of its kind as on the first one?
func TestNewerLinesEarnAsMuch(t *testing.T) {
	worlds, err := strconv.Atoi(os.Getenv("LINE_COMPANY"))
	if err != nil {
		t.Skip("only if somebody asks for it: LINE_COMPANY=100")
	}
	for _, model := range []string{"rail_0", "rail_1", "rail_2", "air_0", "air_1", "air_2", "river_0", "river_1", "river_2"} {
		k, _ := lineOf(model)
		for _, who := range []string{"naive", "middle", ""} {
			day, trips, loads, _, _ := carrierAlone(model, average, tuning{waits: true, longer: waitsFor[k.ID], who: who}, worlds, 12)
			text := fmt.Sprintf("%-8s %-8s first %5.0f a day, %.1f trips with %4.1f loads", model, cmp.Or(who, "sensible"), day, trips, loads)
			for nth := 2; nth < len(newerLines); nth++ {
				if only := os.Getenv("LINE_NTH"); only != "" && only != strconv.Itoa(nth) {
					continue
				}
				day2, trips2, loads2, _, _ := carrierAlone(model, average, tuning{waits: true, longer: newerLines[nth][k.ID].longer, who: who, nth: nth}, worlds, 12)
				text += fmt.Sprintf(" | line %d %5.0f a day, %.1f trips with %4.1f loads, %+3.0f%%", nth, day2, trips2, loads2, 100*(day2/day-1))
			}
			t.Log(text)
		}
	}
}
