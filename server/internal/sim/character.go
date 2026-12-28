package sim

import (
	"math"
	"math/rand/v2"
	"slices"
)

// Flavour is the part of a city's character that fits the real place. It is the
// same in every world, and everybody can read it in the public source code.
type Flavour struct {
	Sends []string // cargo that starts here, the most common first
	Needs []string // cargo that comes here more often than to other cities
}

// Character says what a city's market is like. What makes a city good or poor
// is different in every world and stays secret, so that players can only find
// it out by driving there.
type Character struct {
	Flavour         // in full: a character needs more than the public flavour says
	Loads   int     // how many offers are open when nobody takes any
	Pay     float64 // what customers here pay, relative to the usual rate
}

// Ordinary is neither good nor poor.
var Ordinary = Character{Flavour: Flavour{Sends: []string{"pallets", "food", "furniture"}}, Loads: 5, Pay: 1}

// City is one that freight can go to.
type City struct {
	ID string
	Character
}

const (
	needWeight    = 8    // how much more often a cargo goes to a city that needs it
	restockChance = 0.15 // for every missing offer in every game hour
	hardship      = 0.3  // how much of a poor next load the customer pays in advance

	// From the poorest to the best city. The simulation in the tests shows
	// what these numbers lead to.
	fewLoads, manyLoads  = 2, 8
	poorPay, goodPay     = 0.69, 1.06 // relative to the usual rate, with the cargo
	poorNeeds, goodNeeds = 3, 1       // secret ones: a poor city gets much and sends little
	bandWidth            = 0.15       // of all grades, for each of the good and the poor cities
)

// Deal invents the characters of some cities. One half gets good ones and the
// other half poor ones, and only chance decides which. So no world is dull,
// and none is rich or poor as a whole.
func Deal(rng *rand.Rand, cities []Flavour) []Character {
	dealt := make([]Character, len(cities))
	for i, city := range rng.Perm(len(cities)) {
		dealt[city] = describe(rng, cities[city], (float64(i)+rng.Float64())/float64(len(cities)))
	}
	return dealt
}

// Change gives n cities a new character, for example in a new season, and
// returns it by index. Good cities become poor and poor ones good, because
// nobody would notice less. The larger side always gives first, so that the
// world keeps its contrast however often this happens.
func Change(rng *rand.Rand, cities []Character, flavours []Flavour, n int) map[int]Character {
	average := 0.0
	for _, c := range cities {
		average += c.level() / float64(len(cities))
	}
	var good, poor []int
	for _, i := range rng.Perm(len(cities)) {
		if cities[i].level() > average {
			good = append(good, i)
		} else {
			poor = append(poor, i)
		}
	}
	lead := len(good) - len(poor)
	changed := map[int]Character{}
	for len(changed) < min(n, len(cities)) {
		grade := rng.Float64() / 2
		if len(poor) == 0 || len(good) > 0 && (lead > 0 || lead == 0 && rng.IntN(2) == 0) {
			changed[good[0]] = describe(rng, flavours[good[0]], grade)
			good, lead = good[1:], lead-2
		} else {
			changed[poor[0]] = describe(rng, flavours[poor[0]], 0.5+grade)
			poor, lead = poor[1:], lead+2
		}
	}
	return changed
}

// describe turns a grade between 0 and 1 into a character. Nobody gets one
// from the middle of the scale.
func describe(rng *rand.Rand, f Flavour, grade float64) Character {
	if grade < 0.5 {
		grade *= 2 * bandWidth
	} else {
		grade = 1 - (1-grade)*2*bandWidth
	}
	between := func(poor, good float64) float64 { return poor + grade*(good-poor) }

	needs := slices.Clone(f.Needs)
	secret := int(math.Round(between(poorNeeds, goodNeeds)))
	for _, i := range rng.Perm(len(Cargoes)) {
		if id := Cargoes[i].ID; secret > 0 && !slices.Contains(f.Sends, id) && !slices.Contains(f.Needs, id) {
			needs = append(needs, id)
			secret--
		}
	}
	loads := math.Round(between(fewLoads, manyLoads) + 2*rng.Float64() - 1)
	return Character{
		Flavour: Flavour{Sends: f.Sends, Needs: needs},
		Loads:   int(max(fewLoads, min(manyLoads, loads))),
		Pay:     between(poorPay, goodPay) / f.cargoPay(),
	}
}

// cargoPay is what the cargo from here pays on average with a normal trailer. A
// city with cheap cargo can be as good as any other, and so its flavour tells
// nothing.
func (f Flavour) cargoPay() float64 {
	f.Sends, _ = Split(f.Sends)
	sum, weights := 0.0, 0
	for i, id := range f.Sends {
		sum += CargoByID(id).Pay * float64(f.weight(i))
		weights += f.weight(i)
	}
	return sum / float64(weights)
}

// weight is how often a city sends its i-th cargo.
func (f Flavour) weight(i int) int { return len(f.Sends) - i }

// level is what loads from here pay, relative to the usual rate.
func (c Character) level() float64 { return c.Pay * c.cargoPay() }

// Restock returns how many new offers a city gets in one game hour. A market
// opens with all of them. Later, new ones come one by one.
func Restock(rng *rand.Rand, c Character, open int) int {
	if open == 0 {
		return c.Loads
	}
	n := 0
	for range c.Loads - open {
		if rng.Float64() < restockChance {
			n++
		}
	}
	return n
}

// Choice is what a city sends out: a cargo, and the road that it takes.
type Choice struct {
	Cargo Cargo
	To    City
	Road  int // index
}

// PickLoad decides which of its goods a city sends out next, to which of the
// other cities, and along which of the roads to them. The cargo comes first, so
// that the places of a city do not change what it sends and needs. PickLoad
// returns false if no cargo from here suits both ends of any road.
func PickLoad(rng *rand.Rand, goods []Good, cities []City, roads []Road) (Choice, bool) {
	possible := make([]int, len(goods)) // weights
	for i, g := range goods {
		if slices.ContainsFunc(roads, func(r Road) bool { return g.Carries(r.From, r.To) }) {
			possible[i] = g.Often
		}
	}
	if !slices.ContainsFunc(possible, func(weight int) bool { return weight > 0 }) {
		return Choice{}, false
	}
	c := goods[pick(rng, len(possible), func(i int) int { return possible[i] })].Cargo
	suitable := make(map[string]int, len(cities)) // number of roads by city
	for _, r := range roads {
		if c.Carries(r.From, r.To) {
			suitable[r.City]++
		}
	}
	to := cities[pick(rng, len(cities), func(i int) int {
		switch {
		case suitable[cities[i].ID] == 0:
			return 0
		case slices.Contains(cities[i].Needs, c.ID):
			return needWeight
		}
		return 1
	})]
	n := rng.IntN(suitable[to.ID])
	road := slices.IndexFunc(roads, func(r Road) bool {
		if r.City == to.ID && c.Carries(r.From, r.To) {
			n--
		}
		return n < 0
	})
	return Choice{c, to, road}, true
}

// pick returns one of n indexes by weight. At least one weight is not zero.
func pick(rng *rand.Rand, n int, weight func(int) int) int {
	total := 0
	for i := range n {
		total += weight(i)
	}
	i := 0
	for at := rng.IntN(total) - weight(0); at >= 0; at -= weight(i) {
		i++
	}
	return i
}

// PayFactor returns what a load between two cities pays, relative to the usual
// rate. Few drivers want to go where they wait for a good next load, so those
// customers pay more. It makes up for only a part of the trouble, because
// otherwise it would not matter where a truck ends up.
func PayFactor(from, to Character) float64 {
	return from.Pay * (1 + hardship*(1-to.onward()/Ordinary.onward()))
}

// onward is what the best of the usual offers in a city pays, relative to the
// usual rate.
func (c Character) onward() float64 {
	n := float64(c.Loads)
	return c.level() * (minLuck + (maxLuck-minLuck)*n/(n+1)) // the expected maximum of n equal chances
}
