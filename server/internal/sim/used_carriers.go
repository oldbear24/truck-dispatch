package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// Used trains, planes and boats. They are in the same newspaper as used trucks, and everything goes as for
// those, see used.go: what a seller says is true, but not everything, and only a mechanic finds the rest.
// The numbers follow from used_carriers_test.go.

const (
	// CarrierCheckPrice is more than for a truck, because such a machine has much more to look at.
	CarrierCheckPrice = 400 * Euro

	// CarrierAdsAtATime is about how many there are in the whole world.
	CarrierAdsAtATime = 2
	// CarrierAdsEvery is how often a new one comes on average, in game time.
	CarrierAdsEvery = 3 * 24 * time.Hour
)

// CarrierSeller is somebody who sells a train, a plane or a boat.
type CarrierSeller struct {
	SellerRule
	Kind string // train, plane or boat
}

// CarrierSellers has all of them, four for each kind. Each kind has somebody honest.
var CarrierSellers = []CarrierSeller{
	{SellerRule{ID: "railway-club", Defect: "transformer", dirt: [2]float64{0, 0.1}, paints: []string{"#8a2f2f", "#2f5f3a", "#22384c"}}, "train"},
	{SellerRule{ID: "otakar", Defect: "motors"}, "train"},
	{SellerRule{ID: "ingrid", parts: [2]float64{68, 94}, dirt: [2]float64{0, 0.3}}, "train"},
	{SellerRule{ID: "kolejka", Defect: "brakes", paints: []string{""}}, "train"},

	{SellerRule{ID: "flying-school", Defect: "tyres", some: map[string][2]float64{"propellers": {46, 60}}}, "plane"},
	{SellerRule{ID: "bedrich", Defect: "instruments"}, "plane"},
	{SellerRule{ID: "leona", parts: [2]float64{64, 92}}, "plane"},
	{SellerRule{ID: "marek", Defect: "left", some: map[string][2]float64{"right": {90, 98}}}, "plane"},

	{SellerRule{ID: "vojta", Defect: "engine", kmPerYear: 0.85}, "boat"},
	{SellerRule{ID: "greta", Defect: "pumps", dirt: [2]float64{0, 0.3}}, "boat"},
	{SellerRule{ID: "hugo", Defect: "rudder"}, "boat"},
	{SellerRule{ID: "river-works", parts: [2]float64{42, 64}, paints: []string{""}}, "boat"},
}

var (
	carrierYears  = [2]int{3, 8}
	carrierWay    = [2]float64{0.5, 0.9} // of what somebody normal goes in a year
	carrierOften  = []int{35, 45, 20}    // the small one, the usual one and the large one
	carrierPaints = []string{"", "", "", "#d8dcdf", "#3d7a58", "#2f5f8f", "#b8452f", "#e0a526", "#5b6470"}
)

// carrierPrices is the price in an ad, as a share of what is left of a new one after its years and its way.
var carrierPrices = map[string]float64{"rail_0": 1.14, "rail_1": 1.14, "rail_2": 1.22, "air_0": 1.05, "air_1": 1.08, "air_2": 1.11, "river_0": 0.75, "river_1": 0.72, "river_2": 0.76}

// mostOfNew is the most that somebody wants, as a share of a new one. Nobody would pay more for a used one.
const mostOfNew = 0.8

// bigRepairIsMore is how much more a big repair costs than a new part, at least.
const bigRepairIsMore = 1.25

func carrierDefectShares(part string) [2]float64 {
	switch part {
	case "motors", "transformer", "left", "right", "engine":
		return [2]float64{0.07, 0.12}
	case "brakes", "instruments", "rudder":
		return [2]float64{0.05, 0.08}
	default:
		return [2]float64{0.04, 0.05}
	}
}

// SeenCarrier is what everybody sees of a used train, plane or boat.
type SeenCarrier struct {
	Seller string
	Model  CarrierModel
	Years  int
	Meters int64
	Price  Money
	Dirt   float64 // from 0 to 1
	Body   int     // what one sees of it, in percent
	Paint  string  // empty for the usual one
	Stays  time.Duration
}

// NewUsedCarrier invents one for a seller. The kind is that of a whole line, with all of its models.
func NewUsedCarrier(rng *rand.Rand, k LineKind, seller CarrierSeller) (SeenCarrier, Unseen) {
	pick, m := rng.IntN(100), k.Models[len(k.Models)-1]
	for i, often := range carrierOften {
		if pick -= often; pick < 0 {
			m = k.Models[min(i, len(k.Models)-1)]
			break
		}
	}
	own := k.With(m.ID).Machine
	s := SeenCarrier{Seller: seller.ID, Model: m, Years: carrierYears[0] + rng.IntN(carrierYears[1]-carrierYears[0]+1), Dirt: math.Round(20*between(rng, orUsual(seller.dirt, usualDirt))) / 20}
	km := between(rng, carrierWay) * float64(k.YearOfUse()) / 1000 * float64(s.Years)
	if seller.kmPerYear > 0 {
		km *= seller.kmPerYear
	}
	s.Meters = int64(math.Round(km/1_000)) * 1_000_000
	colours := seller.paints
	if colours == nil {
		colours = carrierPaints
	}
	s.Paint = colours[rng.IntN(len(colours))]
	s.Stays = time.Duration(between(rng, [2]float64{float64(adStays[0]), float64(adStays[1])})).Truncate(time.Minute)

	var parts []string
	for _, p := range own.Parts {
		parts = append(parts, p.ID)
	}
	u, hasDefect := seller.leavesOut(rng, parts)
	if hasDefect {
		p, _ := own.Part(seller.Defect)
		price := max(between(rng, carrierDefectShares(seller.Defect))*float64(m.Price), bigRepairIsMore*float64(own.Price(p, false)))
		u.Defect = &BigRepair{seller.Defect, Money(math.Ceil(price/float64(50*Euro))) * 50 * Euro}
	}
	// From outside, one sees the hull, or all in all how somebody has looked after it. A hidden defect
	// must not show there.
	seen, n := 0.0, 0.0
	for id, c := range u.Conditions {
		if id == "hull" {
			seen, n = c, 1
			break
		}
		if id != seller.Defect {
			seen, n = seen+c, n+1
		}
	}
	const step = 10 // nobody can see it exactly
	s.Body = int(math.Ceil(seen/n/step)) * step

	price := float64(m.Price) * carrierPrices[m.ID] * math.Pow(1-carrierLoss.yearLoss, float64(min(s.Years, oldest))) * math.Pow(1-carrierLoss.roadLoss, km/100_000) * between(rng, [2]float64{0.93, 1.07})
	s.Price = roundPrice(min(price, mostOfNew*float64(m.Price)))
	u.Haggle = newHaggle(rng, s.Price)
	return s, u
}

// ValueUsed is what the dealer pays for one that a company has bought from a seller, without what it needs.
func (m CarrierModel) ValueUsed(paid Money, age time.Duration, meters int64) Money {
	v := carrierLoss
	v.firstLoss = v.usedLoss
	return v.Value(paid, age, meters)
}

// CarrierPaint is the look of a used one: its paint, and now and then something on it.
func CarrierPaint(rng *rand.Rand, r LookRules, paint string) CarrierLook {
	look := r.Usual
	if paint != "" {
		look.Main = paint
		look.Scheme = CarrierSchemes[rng.IntN(len(CarrierSchemes))]
	}
	look.Extras = []string{}
	for _, x := range r.Extras {
		if rng.Float64() < 0.15 {
			look.Extras = append(look.Extras, x.ID)
		}
	}
	return look
}

// SellersFor are those who sell one kind.
func SellersFor(kinds []string) []CarrierSeller {
	return slices.DeleteFunc(slices.Clone(CarrierSellers), func(s CarrierSeller) bool { return !slices.Contains(kinds, s.Kind) })
}
