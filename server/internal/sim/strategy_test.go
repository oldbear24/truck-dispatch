package sim_test

import (
	"math"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// market is the freight market of all cities without a database. It follows
// the same rules as the game, with an estimate for the roads.
type market struct {
	rng    *rand.Rand
	cities []game.StartCity
	places [][]sim.Place // where the loads of each city can go
	now    time.Duration // game time
	open   [][]offer     // by city
}

type offer struct {
	sim.Offer
	to       int
	road     road
	perKm    float64 // cents
	expires  time.Duration
	deadline time.Duration
}

type road struct {
	meters int64
	work   sim.TripWork
}

func between(a, b game.City) road {
	const degree = 111.2 // km
	east := (b.Lon - a.Lon) * math.Cos((a.Lat+b.Lat)/2*math.Pi/180)
	km := 1.25 * degree * math.Hypot(east, b.Lat-a.Lat)
	return road{int64(km * 1000), sim.TripWork{Load: time.Hour, Drive: time.Duration(km / 72 * float64(time.Hour)), Unload: time.Hour}}
}

func openMarket(cities []game.StartCity, seed uint64) *market {
	m := &market{rng: rand.New(rand.NewPCG(seed, 1)), cities: cities, open: make([][]offer, len(cities))}
	for from := range cities {
		var places []sim.Place
		for to, c := range cities {
			if to != from {
				places = append(places, sim.Place{ID: c.ID, Character: c.Character})
			}
		}
		m.places = append(m.places, places)
	}
	m.tick()
	return m
}

func (m *market) tick() {
	for i, c := range m.cities {
		m.open[i] = slices.DeleteFunc(m.open[i], func(o offer) bool { return o.expires <= m.now })
		for range sim.Restock(m.rng, c.Character, len(m.open[i])) {
			m.add(i)
		}
	}
}

func (m *market) add(from int) {
	cargo, place := sim.PickLoad(m.rng, m.cities[from].Character, m.places[from])
	to := slices.IndexFunc(m.cities, func(c game.StartCity) bool { return c.ID == place.ID })
	r := between(m.cities[from].City, m.cities[to].City)
	o := sim.NewOffer(m.rng, sim.EURules, cargo, sim.PayFactor(m.cities[from].Character, place.Character), r.meters, r.work)
	m.open[from] = append(m.open[from], offer{o, to, r, float64(o.Reward) / float64(r.meters) * 1000, m.now + o.OpenFor, m.now + o.DueIn})
}

func (m *market) take(from, i int) offer {
	o := m.open[from][i]
	m.open[from] = slices.Delete(m.open[from], i, i+1)
	if len(m.open[from]) == 0 {
		m.add(from)
	}
	return o
}

// notes are what a player knows from own visits: the pay per km of all offers
// seen in each city. That is a part of the notebook in the game.
type notes [][]float64

func (n notes) usual(city int) float64 {
	seen := n[city]
	if len(seen) == 0 {
		seen = slices.Concat(n...) // never been there, so expect the average
	}
	sum := 0.0
	for _, perKm := range seen {
		sum += perKm
	}
	return sum / float64(len(seen))
}

// A strategy gives points to an offer. The player takes the one with the most.
type strategy func(o offer, n notes) float64

func bestPay(o offer, _ notes) float64      { return o.perKm }
func lookingAhead(o offer, n notes) float64 { return o.perKm + n.usual(o.to) }

const (
	playTime = 120 * 24 * time.Hour // game time, a month of real time
	thinking = time.Hour            // between two trips
)

// play returns what one truck earns.
func play(m *market, home int, points strategy) (profit sim.Money) {
	monday := time.Date(2027, 1, 4, 0, 0, 0, 0, time.UTC)
	city, free, n := home, time.Duration(0), make(notes, len(m.cities))
	hours := sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}
	for free < playTime {
		departs := free + thinking
		for m.now+time.Hour <= departs {
			m.now += time.Hour
			m.tick()
		}
		best, most := 0, math.Inf(-1)
		for _, o := range m.open[city] {
			n[city] = append(n[city], o.perKm)
		}
		for i, o := range m.open[city] {
			if p := points(o, n); p > most {
				best, most = i, p
			}
		}
		o := m.take(city, best)
		segments, after := sim.PlanTrip(sim.EURules, hours.AfterIdle(sim.EURules, monday.Add(free), monday.Add(departs)), o.road.work)
		city, hours, free = o.to, after, departs+segments[len(segments)-1].End
		profit += sim.Payment(o.Reward, free-o.deadline) - sim.CostOf(sim.StandardRates, o.road.meters, segments).Total()
	}
	return profit
}

// compare returns the average profit of both players for each home city, and
// the worst single result of the first one.
func compare(cities []game.StartCity, games uint64) (greedy, ahead []sim.Money, worst sim.Money) {
	worst = math.MaxInt64
	for home := range cities {
		var g, a sim.Money
		for seed := range games {
			p := play(openMarket(cities, seed), home, bestPay)
			g, worst = g+p, min(worst, p)
			a += play(openMarket(cities, seed), home, lookingAhead)
		}
		greedy, ahead = append(greedy, g/sim.Money(games)), append(ahead, a/sim.Money(games))
	}
	return greedy, ahead, worst
}

func total(m []sim.Money) (sum sim.Money) {
	for _, v := range m {
		sum += v
	}
	return sum
}

// The goal of the characters: it matters most where a truck ends up. Whoever
// always takes the best pay per km lives, and whoever also looks at what the
// destination usually offers earns clearly more.
func TestDestinationMatters(t *testing.T) {
	greedy, ahead, worst := compare(game.StartCities, 8)
	for i, c := range game.StartCities {
		gain := float64(ahead[i])/float64(greedy[i]) - 1
		t.Logf("%-10s best pay %6d EUR, looking ahead %6d EUR, %+.0f%%", c.Name, greedy[i]/sim.Euro, ahead[i]/sim.Euro, gain*100)
		if gain < 0.10 {
			t.Errorf("from %s, looking ahead earns only %.0f%% more", c.Name, gain*100)
		}
	}
	gain := float64(total(ahead))/float64(total(greedy)) - 1
	t.Logf("all: %+.1f%%, the worst game with the best pay earned %d EUR", gain*100, worst/sim.Euro)
	if gain < 0.15 {
		t.Errorf("looking ahead earns %.1f%% more, want at least 15%%", gain*100)
	}
	if worst < 10_000*sim.Euro {
		t.Errorf("a player who takes the best pay earned only %d EUR, want a clear profit from every home city", worst/sim.Euro)
	}
}

// Without characters there is nothing to know, so the gain above comes from
// them and not from the way the two players are compared.
func TestDestinationIsNothingWithoutCharacters(t *testing.T) {
	alike := slices.Clone(game.StartCities)
	for i := range alike {
		alike[i].Character = sim.Ordinary
	}
	greedy, ahead, _ := compare(alike, 4)
	if gain := float64(total(ahead))/float64(total(greedy)) - 1; gain > 0.03 {
		t.Errorf("looking ahead earns %.1f%% more in a world where all cities are alike", gain*100)
	}
}

// The characters move money between cities, but freight as a whole must pay as
// before, see TestOffersAreFairAndProfitable.
func TestCharactersKeepTheMargins(t *testing.T) {
	var income, costs sim.Money
	n, losses := 0, 0
	for seed := range uint64(20) {
		for _, open := range openMarket(game.StartCities, seed).open {
			for _, o := range open {
				segments, _ := sim.PlanTrip(sim.EURules, sim.DriverHours{}, o.road.work)
				cost := sim.CostOf(sim.StandardRates, o.road.meters, segments).Total()
				income, costs, n = income+o.Reward, costs+cost, n+1
				if o.Reward < cost {
					losses++
				}
			}
		}
	}
	margin := 1 - float64(costs)/float64(income)
	t.Logf("%d offers with an average margin of %.1f%%, %d lose money", n, margin*100, losses)
	if margin < 0.30 || margin > 0.50 {
		t.Errorf("average margin %.0f%%, want 30 to 50%%", margin*100)
	}
	if losses > n/100 {
		t.Errorf("%d of %d offers lose money when loaded", losses, n)
	}
}

// Checks the table itself: a typing mistake would only show as a dull city.
func TestStartCitiesMakeSense(t *testing.T) {
	known := func(cargo string) bool {
		return slices.ContainsFunc(sim.Cargoes, func(c sim.Cargo) bool { return c.ID == cargo })
	}
	for _, c := range game.StartCities {
		if c.Loads < 1 || c.Pay < 0.5 || c.Pay > 1.5 || len(c.Sends) == 0 || len(c.Needs) == 0 {
			t.Errorf("%s has a strange character: %+v", c.Name, c.Character)
		}
		for _, cargo := range c.Sends {
			needed := slices.ContainsFunc(game.StartCities, func(o game.StartCity) bool { return slices.Contains(o.Needs, cargo) })
			if !known(cargo) || !needed || slices.Contains(c.Needs, cargo) {
				t.Errorf("%s sends %s, which is unknown, needed nowhere, or needed there too", c.Name, cargo)
			}
		}
		for _, cargo := range c.Needs {
			if !slices.ContainsFunc(game.StartCities, func(o game.StartCity) bool { return slices.Contains(o.Sends, cargo) }) {
				t.Errorf("%s needs %s, which nobody sends", c.Name, cargo)
			}
		}
	}
}

// What the owner said about some cities must follow from the table.
func TestCitiesHaveTheirCharacter(t *testing.T) {
	type sum struct{ out, in, km, payOut, payIn float64 }
	cities, all := map[string]*sum{}, sum{}
	targets, cargo := map[string]map[string]bool{}, map[string]float64{}
	for _, c := range game.StartCities {
		cities[c.ID], targets[c.ID] = &sum{}, map[string]bool{}
	}
	for seed := range uint64(300) {
		for i, open := range openMarket(game.StartCities, seed).open {
			for _, o := range open {
				from, to := game.StartCities[i].ID, game.StartCities[o.to].ID
				for _, s := range []*sum{cities[from], &all} {
					s.out, s.km, s.payOut = s.out+1, s.km+float64(o.road.meters)/1000, s.payOut+o.perKm
				}
				cities[to].in++
				cities[to].payIn += o.perKm
				targets[from][to] = true
				cargo[from+" "+o.Cargo]++
			}
		}
	}
	for _, c := range game.StartCities {
		s := cities[c.ID]
		t.Logf("%-10s %3.0f loads out, %3.0f in per 100 markets, %.0f km, %.2f EUR/km out, %.2f EUR/km in", c.Name,
			s.out/3, s.in/3, s.km/s.out, s.payOut/s.out/100, s.payIn/s.in/100)
	}
	usual := all.payOut / all.out
	berlin, hamburg := cities["berlin"], cities["hamburg"]
	if berlin.in < 3*berlin.out || berlin.payIn/berlin.in < 1.05*usual || berlin.payOut/berlin.out > 0.85*usual {
		t.Errorf("Berlin = %+v, want many well-paid loads there and few poor ones back", *berlin)
	}
	if hamburg.out < 1.2*all.out/12 || hamburg.km/hamburg.out < 1.1*all.km/all.out || hamburg.payOut/hamburg.out < 1.1*usual || cargo["hamburg containers"] < 0.4*hamburg.out {
		t.Errorf("Hamburg = %+v, want many well-paid long trips with port goods", *hamburg)
	}
	if len(targets["leipzig"]) != len(game.StartCities)-1 {
		t.Errorf("Leipzig sends loads to %v, want every direction", targets["leipzig"])
	}
	if cargo["ostrava steel"] < 0.5*cities["ostrava"].out {
		t.Errorf("Ostrava sends steel in only %.0f of %.0f loads", cargo["ostrava steel"], cities["ostrava"].out)
	}
}
