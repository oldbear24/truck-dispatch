package game

import (
	"context"
	"fmt"
	"math/rand/v2"
	"slices"
	"sync"
	"sync/atomic"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// prices are the values that an admin can change while the game runs. Trips on
// the road and booked loads keep the ones that they started with.
type prices struct {
	rates      sim.Rates
	freightPay int64 // of new offers, in percent of what the code says
	fuel       fuelLevels
	yards      yardLevels
}

// yardLevels are for all land and all buildings, in percent of what the code says.
type yardLevels struct {
	prices, costs, earnings, calls int64

	isBeforePoland bool // no admin can change that, see usualPrices
}

func (l yardLevels) price(m sim.Money) sim.Money { return m * sim.Money(l.prices) / 100 }

// of returns what a level of a building does in this world. Ask it wherever it matters what the
// building earns. The first bill after the opening has the new number for its whole week, also for
// the days before. That is at most 20 EUR for a workshop, once, and to count those days apart would
// lock all yards while the border opens.
func (l yardLevels) of(k sim.BuildingKind, level int) sim.BuildingLevel {
	t := k.Level(level)
	if l.isBeforePoland && k == sim.Workshop && level == 2 {
		t.Earns = sim.WorkshopBefore
	}
	return t
}

// fuelLevels say what fuel costs in each country, in percent of the usual price.
type fuelLevels struct{ germany, czechia, poland, slovakia, austria, finland int64 }

func (l fuelLevels) byCountry() map[string]int64 {
	return map[string]int64{"DE": l.germany, "CZ": l.czechia, "PL": l.poland, "SK": l.slovakia, "AT": l.austria, "FI": l.finland}
}

var standardPrices = prices{rates: sim.StandardRates, freightPay: 100,
	fuel:  fuelLevels{sim.FuelCountries["DE"], sim.FuelCountries["CZ"], sim.FuelCountries["PL"], sim.FuelCountries["SK"], sim.FuelCountries["AT"], sim.FuelCountries["FI"]},
	yards: yardLevels{prices: 100, costs: 100, earnings: 100, calls: 100}}

type priceRule struct {
	name, unit string
	min, max   int64
	of         func(*prices) *int64
}

// The limits keep a typing mistake from ruining every company.
var priceRules = []priceRule{
	{"fuelPerLitre", "cents per litre", 75, 400, func(p *prices) *int64 { return (*int64)(&p.rates.FuelPerLitre) }},
	{"tollPerKm", "cents per km", 0, 80, func(p *prices) *int64 { return (*int64)(&p.rates.TollPerKm) }},
	{"wagePerHour", "cents per hour", 700, 4000, func(p *prices) *int64 { return (*int64)(&p.rates.WagePerHour) }},
	{"upkeepPerKm", "cents per km", 0, 30, func(p *prices) *int64 { return (*int64)(&p.rates.UpkeepPerKm) }},
	{"freightPay", "percent", 50, 200, func(p *prices) *int64 { return &p.freightPay }},
	{"fuelGermany", "percent", 70, 140, func(p *prices) *int64 { return &p.fuel.germany }},
	{"fuelCzechia", "percent", 70, 140, func(p *prices) *int64 { return &p.fuel.czechia }},
	{"fuelPoland", "percent", 70, 140, func(p *prices) *int64 { return &p.fuel.poland }},
	{"fuelSlovakia", "percent", 70, 140, func(p *prices) *int64 { return &p.fuel.slovakia }},
	{"fuelAustria", "percent", 70, 140, func(p *prices) *int64 { return &p.fuel.austria }},
	{"fuelFinland", "percent", 70, 140, func(p *prices) *int64 { return &p.fuel.finland }},
	{"yardPrices", "percent", 25, 400, func(p *prices) *int64 { return &p.yards.prices }},
	{"yardCosts", "percent", 0, 400, func(p *prices) *int64 { return &p.yards.costs }},
	{"yardEarnings", "percent", 0, 400, func(p *prices) *int64 { return &p.yards.earnings }},
	{"callPay", "percent", 25, 400, func(p *prices) *int64 { return &p.yards.calls }},
}

// priceList keeps the current prices at hand. They are stored in the database.
type priceList struct {
	change sync.Mutex // so that memory and database see changes in the same order
	now    atomic.Pointer[prices]
}

func (g *Game) loadPrices(ctx context.Context) error {
	p, err := readPrices(ctx, g.db, g.usualPrices())
	g.prices.now.Store(&p)
	return err
}

// usualPrices are those that nobody has changed.
func (g *Game) usualPrices() prices {
	p := standardPrices
	if g.isBeforePoland() {
		p.fuel.poland = sim.FuelInPolandBefore
		p.yards.isBeforePoland = true
	}
	return p
}

func readPrices(ctx context.Context, q querier, p prices) (prices, error) {
	rows, err := q.Query(ctx, `SELECT name, value FROM price`)
	if err != nil {
		return p, err
	}
	var name string
	var value int64
	_, err = pgx.ForEachRow(rows, []any{&name, &value}, func() error {
		for _, rule := range priceRules { // a name that this version does not know changes nothing
			if rule.name == name {
				*rule.of(&p) = value
			}
		}
		return nil
	})
	return p, err
}

// rates are the running costs of a trip that is planned now.
func (g *Game) rates() *sim.Rates { return &g.prices.now.Load().rates }

// freightPay is a factor for the pay of every new load.
func (g *Game) freightPay() float64 { return float64(g.prices.now.Load().freightPay) / 100 }

// safeOffer is sim.SafeOffer with the costs of now.
func (g *Game) safeOffer(rng *rand.Rand, r sim.HoursRules, c sim.Cargo, pay float64, meters int64, w sim.Leg) sim.Offer {
	return sim.SafeOffer(rng, r, *g.rates(), c, pay, meters, w)
}

// tollFree are the lands in which trucks pay no tolls, see growth.
var tollFree = []string{"finland"}

func (g *Game) isTollFree(city string) bool {
	t := g.atlas[city]
	return t != nil && slices.Contains(tollFree, t.land)
}

// withoutTolls is how many metres of a trip cost no tolls. Like the fuel, they count evenly on each leg.
func (g *Game) withoutTolls(p plan) (sum int64) {
	isFree, all := g.isTollFree(p.from), true
	for i, l := range p.legs {
		until := l.DriveMs
		if p.turn != nil && p.turn.Leg == i && p.turn.UntilMs >= 0 {
			until = p.turn.UntilMs
		}
		from := int64(0)
		if all = all && isFree; l.Sea != nil && until > l.Sea.AtMs { // it gets to the other side
			if from = l.metersTo(l.Sea.AtMs); isFree {
				sum += from
			}
			f, ok := sim.FerryByID(l.Sea.Ferry)
			isFree = ok && slices.Contains(tollFree, f.Ports[1-l.Sea.From].Land)
			all = all && isFree
		}
		if isFree {
			sum += l.metersTo(until) - from
		}
	}
	if all {
		return p.meters() // with every detour
	}
	return sum
}

// onRoad is an offer for a big truck as it is worth on a road that begins in a city.
func (g *Game) onRoad(o sim.Offer, from string, road leg) sim.Offer {
	if free := g.withoutTolls(plan{from: from, legs: []leg{road}}); free > 0 {
		return o.WithoutTolls(free, g.freightPay())
	}
	return o
}

// Price is a value that an admin can change.
type Price struct {
	Name    string `json:"name"`
	Unit    string `json:"unit"`
	Value   int64  `json:"value"`
	Default int64  `json:"default"` // in the code of this version
	Min     int64  `json:"min"`
	Max     int64  `json:"max"`
}

// Prices returns all values that an admin can change.
func (g *Game) Prices() []Price {
	now, standard := *g.prices.now.Load(), g.usualPrices()
	list := make([]Price, len(priceRules))
	for i, r := range priceRules {
		list[i] = Price{r.name, r.unit, *r.of(&now), *r.of(&standard), r.min, r.max}
	}
	return list
}

// ChangePrices changes some prices at once. Null goes back to the value in the
// code, which may be another one in a later version. The also function runs in
// the same transaction, with the old and new values of what really changes. If
// nothing does, it does not run.
func (g *Game) ChangePrices(ctx context.Context, changes map[string]*int64, also func(tx pgx.Tx, before, after map[string]int64) error) error {
	for name, value := range changes {
		i := slices.IndexFunc(priceRules, func(r priceRule) bool { return r.name == name })
		if i < 0 {
			return Invalid(fmt.Sprintf("there is no price with the name %.40q", name))
		}
		if r := priceRules[i]; value != nil && (*value < r.min || *value > r.max) {
			return Invalid(fmt.Sprintf("%s must be from %d to %d %s", name, r.min, r.max, r.unit))
		}
	}
	g.prices.change.Lock()
	defer g.prices.change.Unlock()
	var next prices
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		// One change at a time, also on two servers. Everybody can still read them.
		if _, err := tx.Exec(ctx, `LOCK TABLE price IN SHARE ROW EXCLUSIVE MODE`); err != nil {
			return err
		}
		now, err := readPrices(ctx, tx, g.usualPrices())
		if err != nil {
			return err
		}
		next = now
		standard := g.usualPrices()
		before, after := map[string]int64{}, map[string]int64{}
		for _, r := range priceRules {
			value, asked := changes[r.name]
			if !asked {
				continue
			}
			if value == nil {
				value = r.of(&standard)
			}
			if *value == *r.of(&now) {
				continue
			}
			before[r.name], after[r.name] = *r.of(&now), *value
			*r.of(&next) = *value
		}
		if len(after) == 0 {
			return nil
		}
		if next.yards.costs != now.yards.costs || next.yards.earnings != now.yards.earnings {
			if err := g.countAllYards(ctx, tx); err != nil { // with the old ones
				return err
			}
		}
		for _, r := range priceRules {
			value, changes := after[r.name]
			if !changes {
				continue
			}
			if value == *r.of(&standard) {
				_, err = tx.Exec(ctx, `DELETE FROM price WHERE name = $1`, r.name)
			} else {
				_, err = tx.Exec(ctx, `INSERT INTO price (name, value) VALUES ($1, $2) ON CONFLICT (name) DO UPDATE SET value = $2`, r.name, value)
			}
			if err != nil {
				return err
			}
		}
		return also(tx, before, after)
	})
	if err == nil {
		g.prices.now.Store(&next)
		g.loadsChanged()
	}
	return err
}
