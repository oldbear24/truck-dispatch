package sim_test

import (
	"math"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// caring is how a test company looks after its trucks if it does not pay for the maintenance
// with every kilometre.
type caring struct {
	below   float64 // it replaces every part in a worse condition
	atHome  float64 // the same for the own workshop, where it is cheaper. 0 for the same.
	isLazy  bool    // goes only there
	isCheap bool    // parts
}

// shopping is what a truck gets before a trip.
type shopping struct {
	parts []sim.PartState // after that
	price sim.Money
	takes time.Duration
	wear  sim.Wear
}

// kept is a truck that somebody else has looked after.
func kept(m sim.Model) []sim.PartState {
	list := make([]sim.PartState, len(m.Parts()))
	for i := range list {
		list[i].From = sim.KeptAt
	}
	return list
}

func (c *caring) nothing(m sim.Model, from spot) shopping {
	parts := from.worn
	if parts == nil {
		parts = kept(m)
	}
	conditions := make([]float64, len(parts))
	for i, p := range m.Parts() {
		conditions[i] = p.Condition(sim.Truck, parts[i])
	}
	return shopping{parts: parts, wear: sim.WearOf(m.Parts(), conditions)}
}

func (c *caring) shop(f *firm, m sim.Model, from spot) shopping {
	if c == nil {
		return shopping{}
	}
	s := c.nothing(m, from)
	own := f.yard.level(sim.Workshop)
	isHome := own.PartsOff > 0 && from.city == f.yard.home
	parts := append([]sim.PartState{}, s.parts...)
	conditions := make([]float64, len(parts))
	for i, p := range m.Parts() {
		conditions[i] = p.Condition(sim.Truck, parts[i])
		limit := c.below
		if isHome {
			limit = max(limit, c.atHome)
		}
		if conditions[i] >= limit || c.isLazy && !isHome {
			continue
		}
		price, takes := p.Price(m, sim.StandardRates, c.isCheap), p.Takes
		if isHome {
			price, takes = own.Own(price, takes)
		}
		s.price, s.takes = s.price+price, s.takes+takes
		parts[i], conditions[i] = sim.PartState{From: 100, IsCheap: c.isCheap}, 100
	}
	s.parts, s.wear = parts, sim.WearOf(m.Parts(), conditions)
	return s
}

// after is the state of all parts after a trip.
func (s shopping) after(meters, loaded int64, tonnes float64) []sim.PartState {
	if s.parts == nil {
		return nil
	}
	more := sim.StrainOf(sim.Usual, meters-loaded, 0).Plus(sim.StrainOf(sim.Usual, loaded, tonnes))
	list := make([]sim.PartState, len(s.parts))
	for i, p := range s.parts {
		p.Since = p.Since.Plus(more)
		list[i] = p
	}
	return list
}

// strikes lets a worn part break where nothing else happens.
func (c *caring) strikes(m *market, f fate, w sim.Wear, drive time.Duration) fate {
	if c == nil || f.breaks > 0 || m.isQuiet {
		return f
	}
	if b, at, ok := sim.PickWornBreakdown(m.worn, w, drive); ok {
		f.breakdown, f.breaks = b, at
	}
	return f
}

// owesCare is what it costs to give all trucks back as they were.
func (f *firm) owesCare() (sum sim.Money) {
	if f.care == nil {
		return 0
	}
	for _, a := range f.trucks {
		for i, p := range a.model.Parts() {
			if worn := a.last().worn; worn != nil {
				sum += p.ToKept(a.model, sim.StandardRates, p.Condition(sim.Truck, worn[i]))
			}
		}
	}
	return sum
}

// What the page says about the three ways, for every model: a rule costs about as much as the
// usual way, or a little less, and somebody who thinks saves some more. An own workshop
// makes the parts much cheaper.
func TestPartsAreALittleCheaperThanTheUsualWay(t *testing.T) {
	level := sim.Workshop.Level(1)
	for _, m := range sim.Models {
		usual := float64(m.Type.Rates(sim.StandardRates).UpkeepPerKm) * m.Upkeep
		share := 0.0
		costs := func(at float64, isCheap, isOwn bool) (saves float64) {
			sum := 0.0
			for _, p := range m.Parts() {
				price := p.Price(m, sim.StandardRates, isCheap)
				if isOwn {
					price, _ = level.Own(price, 0)
				}
				sum += float64(price) / float64(p.LifeKm(isCheap)) * (100 - sim.WornAt) / (100 - at)
			}
			return 100 * (1 - sum/usual)
		}
		for _, p := range m.Parts() {
			share += p.Share
		}
		if n := len(m.Parts()); math.Abs(share-100) > 1e-9 || n != 10 && (m.ID != "heavy" || n != 11) {
			t.Errorf("%s: %d parts with %.1f%% together", m.ID, n, share)
		}
		rule, self, ownRule, ownSelf, cheap := costs(35, false, false), costs(32, false, false), costs(35, false, true), costs(32, false, true), costs(35, true, false)
		t.Logf("%-9s the usual way costs %.1f cents for each km. A rule saves %.1f%%, somebody who thinks %.1f%%, with cheap parts %.1f%%. With an own workshop %.1f%% and %.1f%%", m.ID, usual, rule, self, cheap, ownRule, ownSelf)
		if rule < 0 || rule > 3 || self < 4 || self > 8 || ownRule < 25 || ownRule > 30 || ownSelf < 28 || ownSelf > 35 {
			t.Errorf("%s: want 0 to 3%%, 4 to 8%%, 25 to 30%% and 28 to 35%%", m.ID)
		}
		// Whoever leaves the usual way and comes back has saved nothing.
		back := 0.0
		for _, p := range m.Parts() {
			back += float64(p.ToKept(m, sim.StandardRates, sim.KeptAt-10)) / (float64(p.Life) / 1000 / 7)
		}
		if math.Abs(back/usual-1) > 0.01 {
			t.Errorf("%s: going back costs %.3f cents for each km, want %.3f", m.ID, back, usual)
		}
	}
}

// careResult is what one way of care means for a truck.
type careResult struct {
	perKm  float64 // cents for the parts, with what it costs to give the truck back as it was
	shop   float64 // hours in the workshop for each 1,000 km
	broken float64 // percent of the trips
	perDay float64 // EUR that a truck earns in a real day
}

func (p player) looksAfter(model string, trucks, level int, c *caring, worlds, days int) careResult {
	o := p.run(trucks, worlds, days, func(f *firm) {
		if level > 0 {
			build(map[sim.BuildingKind]int{sim.Workshop: level})(f)
		}
		f.drives, f.care = model, c
	})
	km := float64(o.meters) / 1000
	m := sim.ModelByID(model)
	r := careResult{float64(o.parts) / km, o.inShop.Hours() / km * 1000, o.share(o.breakdowns), o.perTruck}
	if c == nil {
		r.perKm = float64(m.Type.Rates(sim.StandardRates).UpkeepPerKm) * m.Upkeep
	}
	return r
}

// Looking after a truck is a small gain for somebody who has a workshop and thinks of it,
// and neglect is a clear loss. Nobody has to do it.
func TestCareIsWorthALittle(t *testing.T) {
	const worlds, days = 2, 40
	ways := map[int][]struct {
		name string
		caring
	}{
		0: {{"rule at 35%", caring{below: 35}}, {"in time at 32%", caring{below: 32}}, {"cheap parts", caring{below: 35, isCheap: true}}, {"never", caring{}}},
		1: {{"rule at 35%", caring{below: 35}}, {"35%, at home 50%", caring{below: 35, atHome: 50}}, {"only at home, 50%", caring{below: 50, isLazy: true}}},
		3: {{"rule at 35%", caring{below: 35}}, {"35%, at home 50%", caring{below: 35, atHome: 50}}},
	}
	for _, p := range []player{average, average.with(wise)} {
		for _, model := range []string{"bozena", "heavy"} {
			for _, level := range []int{0, 1, 3} {
				all := p.looksAfter(model, 1, level, nil, worlds, days)
				t.Logf("wise %-5v %-7s workshop %d: the usual way costs %.2f cents for each km, %.1f%% of the trips break down, and the truck earns %.0f EUR in a real day", p.points != nil, model, level, all.perKm, all.broken, all.perDay)
				for _, w := range ways[level] {
					r := p.looksAfter(model, 1, level, &w.caring, worlds, days)
					more := 100 * (r.perDay/all.perDay - 1)
					t.Logf("wise %-5v %-7s workshop %d, %-18s: %.2f cents, %+5.1f%%. %.2f hours in the workshop for 1,000 km, %4.1f%% break down, and it earns %+.0f EUR, %+.1f%%",
						p.points != nil, model, level, w.name, r.perKm, 100*(r.perKm/all.perKm-1), r.shop, r.broken, r.perDay-all.perDay, more)
					if w.name == "never" && (more > -5 || more < -16) {
						t.Errorf("neglect changes the income by %.1f%%, want about -10%%", more)
					}
				}
			}
		}
	}
}
