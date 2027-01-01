package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// Used trucks and vans. Everybody reads the same ads. What a seller says is true, but not
// everything: most of them leave out a hidden defect. Only a mechanic finds that, or
// whoever has bought the vehicle.
//
// The numbers follow from used_test.go. After a game year, a used vehicle has cost a little
// less than a new one if somebody has looked at it before. Without that it is a gamble, and
// on average not better than a new one.

const (
	// CheckPrice is what a mechanic takes to look at all parts of a used vehicle.
	CheckPrice = 90 * Euro

	// AdsAtATime is about how many there are in the whole world. More would need more sellers,
	// because each of them is in the newspaper only now and then.
	AdsAtATime = 5
	// AdsEvery is how often a new one comes on average, in game time.
	AdsEvery = 24 * time.Hour
	// SellerRests is how long somebody is not in the newspaper after an ad: three real days.
	// Otherwise everybody would know all their words after an evening.
	SellerRests = 12 * 24 * time.Hour

	// BigRepairTakes is how much longer the first repair of a hidden defect takes.
	BigRepairTakes = 3

	// Offers is how often somebody can say another price.
	Offers = 3

	// oldest is the age from which on a vehicle does not lose more because of it.
	oldest = 14
)

// adStays is how long an ad stays in game time, which is one or two real days.
var adStays = [2]time.Duration{4 * 24 * time.Hour, 8 * 24 * time.Hour}

// repairedBefore is how often there is no hidden defect although the words of the seller sound
// like one, because somebody has repaired it. So nobody can learn the sellers by heart.
const repairedBefore = 1.0 / 3

// SellerRule says which vehicle fits to the words of a seller, see the package story.
type SellerRule struct {
	ID         string
	Defect     string // the part that the seller leaves out, empty for none
	trucksOnly bool
	years      [2]int     // {0, 0} for the usual ones
	kmPerYear  float64    // as a share of the usual way, 0 for that
	parts      [2]float64 // condition of all parts, {0, 0} for the usual ones
	some       map[string][2]float64
	dirt       [2]float64
	paints     []string   // "" is the one from the factory. Nil for the usual ones.
	shows      [2]float64 // what one sees of the body, {0, 0} for the truth
}

var (
	usualYears = [2]int{5, 13}
	usualParts = [2]float64{44, 88}
	usualDirt  = [2]float64{0.1, 0.7}
	gone       = [2]float64{1, 10}  // a hidden defect
	repaired   = [2]float64{86, 98} // the same part, if somebody has done that before
	paints     = []string{"", "", "", "#d8dcdf", "#3d7a58", "#2f5f8f", "#b8452f", "#e0a526", "#5b6470", "#7a4a2b"}
)

// SellerRules has all of them.
var SellerRules = []SellerRule{
	{ID: "alois", Defect: "gearbox", years: [2]int{8, 14}, kmPerYear: 1.15},
	{ID: "katrin", Defect: "gearbox"},
	{ID: "bruno", Defect: "brakes"},
	{ID: "milos", Defect: "battery", kmPerYear: 0.8, some: map[string][2]float64{"tyres-1": {34, 48}, "tyres-2": {34, 48}, "tyres-3": {34, 48}, "body": {70, 92}}, dirt: [2]float64{0, 0.15}},
	{ID: "renate", Defect: "cooling"},
	{ID: "radim", parts: [2]float64{62, 92}},
	{ID: "jan-and-pavel", Defect: "suspension", some: map[string][2]float64{"tyres-1": {32, 42}}},
	{ID: "silvia", Defect: "body", dirt: [2]float64{0, 0.2}, paints: []string{"#d9669a", "#5fa23f", "#8a5fb0", "#3f8fb8", "#e0a526"}, shows: [2]float64{78, 92}},
	{ID: "egon", Defect: "engine"},
	{ID: "hana", parts: [2]float64{76, 96}, dirt: [2]float64{0, 0.3}},
	{ID: "detlef", Defect: "tyres-2", parts: [2]float64{38, 72}, some: map[string][2]float64{"tyres-1": {96, 99}, "tyres-3": {32, 42}}},
	{ID: "ivo", Defect: "engine", some: map[string][2]float64{"oil": {4, 10}}, dirt: [2]float64{0, 0.2}},
	{ID: "viktor", Defect: "gearbox", trucksOnly: true, dirt: [2]float64{0.4, 0.8}},
	{ID: "fire-brigade", Defect: "cooling", trucksOnly: true, years: [2]int{30, 30}, kmPerYear: 0.04, some: map[string][2]float64{"gearbox": {40, 54}, "body": {80, 94}}, dirt: [2]float64{0, 0.05}, paints: []string{"#c62f26"}},
	{ID: "nordfracht", parts: [2]float64{42, 64}, paints: []string{""}},
}

// usedModel is one that people sell, with how far it drives in a year.
type usedModel struct {
	id        string
	often     int
	kmPerYear [2]float64
	price     float64 // in an ad, as a share of what is left of a new one after its years and its way
	defects   float64 // what a big repair costs, as a share of the usual ones
}

var usedModels = []usedModel{
	{"regional", 35, [2]float64{45_000, 75_000}, 1.12, 1},
	{"longhaul", 25, [2]float64{55_000, 85_000}, 1.26, 1},
	{"heavy", 12, [2]float64{50_000, 80_000}, 0.83, 0.6}, // it loses little, and its parts cost little
	{"van", 28, [2]float64{25_000, 42_000}, 0.95, 1},
}

// BigRepair is a hidden defect: the first repair of a part costs a lot, once. Until then the
// part does what others in its condition do.
type BigRepair struct {
	Part  string `json:"part"`
	Price Money  `json:"price"` // in a normal workshop, with an original part
}

// defectShares is what a big repair costs, as a share of the price of a new vehicle.
func defectShares(part string) (least, most float64) {
	switch part {
	case "body", "gearbox", "engine":
		return 0.07, 0.12
	case "brakes", "cooling", "suspension":
		return 0.05, 0.08
	default: // battery and tyres
		return 0.04, 0.05
	}
}

// Seen is what everybody sees of a used vehicle.
type Seen struct {
	Seller string
	Model  Model
	Years  int
	Meters int64
	Price  Money
	Dirt   float64 // from 0 to 1
	Body   int     // what one sees of it, in percent
	Paint  string  // empty for the usual one
	Stays  time.Duration
}

// Unseen is what nobody says. It may only reach a player who has paid for the check or for the
// vehicle, and Haggle never does.
type Unseen struct {
	Conditions map[string]float64 `json:"conditions"`
	Defect     *BigRepair         `json:"defect"` // null for none
	Haggle     Haggle             `json:"haggle"`
}

func between(rng *rand.Rand, r [2]float64) float64 { return r[0] + rng.Float64()*(r[1]-r[0]) }

func orUsual(r, usual [2]float64) [2]float64 {
	if r == [2]float64{} {
		return usual
	}
	return r
}

// NewUsed invents a vehicle for a seller.
func NewUsed(rng *rand.Rand, seller SellerRule) (Seen, Unseen) {
	models, sum := usedModels, 0
	if seller.trucksOnly {
		models = slices.DeleteFunc(slices.Clone(models), func(x usedModel) bool { return ModelByID(x.id).Type.ID != Truck.ID })
	}
	for _, x := range models {
		sum += x.often
	}
	pick, kind := rng.IntN(sum), models[0]
	for _, x := range models {
		if pick -= x.often; pick < 0 {
			kind = x
			break
		}
	}
	m := ModelByID(kind.id)
	years := seller.years
	if years == [2]int{} {
		years = usualYears
	}
	s := Seen{Seller: seller.ID, Model: m, Years: years[0] + rng.IntN(years[1]-years[0]+1), Dirt: math.Round(20*between(rng, orUsual(seller.dirt, usualDirt))) / 20}
	km := between(rng, kind.kmPerYear) * float64(s.Years)
	if seller.kmPerYear > 0 {
		km *= seller.kmPerYear
	}
	s.Meters = int64(math.Round(km/1_000)) * 1_000_000
	colours := seller.paints
	if colours == nil {
		colours = paints
	}
	s.Paint = colours[rng.IntN(len(colours))]
	s.Stays = time.Duration(between(rng, [2]float64{float64(adStays[0]), float64(adStays[1])})).Truncate(time.Minute)

	var parts []string
	for _, p := range m.Parts() {
		parts = append(parts, p.ID)
	}
	u, hasDefect := seller.leavesOut(rng, parts)
	if hasDefect {
		least, most := defectShares(seller.Defect)
		price := between(rng, [2]float64{least, most}) * kind.defects * float64(m.Price)
		u.Defect = &BigRepair{seller.Defect, Money(math.Round(price/float64(50*Euro))) * 50 * Euro}
	}
	const step = 10 // nobody can see it exactly
	seen := u.Conditions["body"]
	if hasDefect && seller.shows != [2]float64{} {
		seen = math.Round(between(rng, seller.shows))
	}
	s.Body = int(math.Ceil(seen/step)) * step

	price := float64(m.Price) * kind.price * math.Pow(1-m.yearLoss, float64(min(s.Years, oldest))) * math.Pow(1-m.roadLoss, km/100_000) * between(rng, [2]float64{0.93, 1.07})
	s.Price = roundPrice(price)
	u.Haggle = newHaggle(rng, s.Price)
	return s, u
}

// leavesOut decides in which condition the parts are, and whether the seller leaves a defect out.
func (r SellerRule) leavesOut(rng *rand.Rand, parts []string) (u Unseen, hasDefect bool) {
	u.Conditions = map[string]float64{}
	hasDefect = r.Defect != "" && rng.Float64() >= repairedBefore
	for _, id := range parts {
		c, ok := r.some[id]
		switch {
		case id == r.Defect && hasDefect:
			c = gone
		case id == r.Defect: // it must not look better than the others from outside
			c = orUsual(r.shows, repaired)
		case !ok || !hasDefect && c[0] < WornAt:
			c = orUsual(r.parts, usualParts)
		}
		u.Conditions[id] = math.Round(between(rng, c))
	}
	return u, hasDefect
}

// roundPrice makes a price that somebody would write into an ad.
func roundPrice(cents float64) Money {
	step := priceStep(Money(cents))
	return Money(math.Round(cents/float64(step))) * step
}

func priceStep(price Money) Money {
	if price < 10_000*Euro {
		return 50 * Euro
	}
	return 100 * Euro
}

// Haggle is what a seller has decided before anybody comes. So no answer depends on how
// near an offer was, and nobody can learn more from it than from the words.
type Haggle struct {
	Lowest Money   `json:"lowest"`
	Names  []Money `json:"names"` // the price after the first and the second offer
	Rude   Money   `json:"rude"`  // an offer below that ends the talk
}

func newHaggle(rng *rand.Rand, price Money) Haggle {
	at := func(share float64) Money { return roundPrice(float64(price) * share) }
	lowest := between(rng, [2]float64{0.86, 0.97})
	name := func(r [2]float64) Money { return max(at(lowest+(1-lowest)*between(rng, r)), at(lowest)) }
	h := Haggle{Lowest: at(lowest), Names: []Money{name([2]float64{0.45, 0.75}), 0}, Rude: at(between(rng, [2]float64{0.66, 0.82}))}
	h.Names[1] = min(name([2]float64{0.1, 0.4}), h.Names[0])
	return h
}

// Answer is what happens after an offer.
type Answer string

const (
	Takes    Answer = "takes"
	Counters Answer = "counters" // with another price
	Stays    Answer = "stays"    // at the price
	Ends     Answer = "ends"     // the talk
)

// Answer decides about an offer below the price of now, after some others. It also says what
// the seller wants from then on. After a rude one, that is what stands in the ad.
func (h Haggle) Answer(ad, now, offer Money, before int) (Answer, Money) {
	switch {
	case offer >= h.Lowest:
		return Takes, min(offer, now)
	case offer < h.Rude:
		return Ends, ad
	case before < len(h.Names) && h.Names[before] < now:
		return Counters, h.Names[before]
	default:
		return Stays, now
	}
}

// ValueUsed is what the dealer pays for a vehicle that a company has bought from a seller,
// without what it needs. Like for a new one, that is always less than what it has cost. So
// nobody earns anything by buying and selling, also not with repairs in between.
func (m Model) ValueUsed(paid Money, since time.Duration, meters int64) Money {
	m.firstLoss = m.usedLoss // the dealer takes it, but he does not like it
	return m.Value(paid, since, meters)
}
