package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"time"
)

// A player can look after a vehicle himself instead of paying for its maintenance with every
// kilometre. Then its parts wear, and somebody has to replace them.
//
// The numbers follow from wear_test.go: in a normal workshop, the parts cost a little less
// than the usual maintenance, and with an own workshop much less.

// Care is how a vehicle is looked after.
type Care string

const (
	CareAll   Care = "all"   // paid with every kilometre, and nothing ever wears
	CareRules Care = "rules" // a rule of the player replaces what is worn
	CareSelf  Care = "self"  // the player decides about every part
)

const (
	// WornAt is the condition from which on a part has bad effects. Above it, nothing
	// happens. It is also the end of its life, which begins at 100.
	WornAt = 30
	// SoonAt is the condition from which on the player reads a friendly word.
	SoonAt = 40
	// KeptAt is the condition of a vehicle that somebody else has looked after. Whoever
	// takes this over begins with it, and has to give it back like that. So nobody can
	// drive new parts down and go back for free.
	KeptAt = 80
)

// WearPart is a part of a vehicle that wears. The page knows its name.
type WearPart struct {
	ID    string        // stored in the database, so it may never disappear
	Life  int64         // metres from new to WornAt, on average
	Share float64       // of the usual maintenance, in percent. All of them together are 100.
	Takes time.Duration // to replace it in a normal workshop, in game time

	// byWeight is how much of its wear comes from the weight of the loads, and the rest
	// from the way alone.
	byWeight float64
	// breaks is what happens on the road with a worn one, see Breakdowns.
	breaks string
	// Each is a share of what the worst condition of all parts means.
	fuel, pull, risk float64
}

// wearParts are those of a vehicle with three axles, in the order of the page. See
// Model.Parts.
var wearParts = []WearPart{
	{ID: "engine", Life: 200_000_000, Share: 12, Takes: 240 * time.Minute, byWeight: 0.3, breaks: "belt", pull: 0.4, risk: 0.15},
	{ID: "oil", Life: 12_000_000, Share: 14, Takes: 20 * time.Minute, byWeight: 0.2, breaks: "belt", fuel: 0.4, risk: 0.15},
	{ID: "cooling", Life: 60_000_000, Share: 5, Takes: 40 * time.Minute, byWeight: 0.2, breaks: "belt", pull: 0.2, risk: 0.1},
	{ID: "gearbox", Life: 120_000_000, Share: 10, Takes: 120 * time.Minute, byWeight: 0.4, breaks: "belt", pull: 0.4, risk: 0.1},
	{ID: "brakes", Life: 30_000_000, Share: 12, Takes: 40 * time.Minute, byWeight: 0.5, breaks: "hose", risk: 0.1},
	{ID: "tyres-1", Life: 30_000_000, Share: 8, Takes: 20 * time.Minute, byWeight: 0.4, breaks: "flat_tyre", fuel: 0.2, risk: 0.08},
	{ID: "tyres-2", Life: 30_000_000, Share: 8, Takes: 20 * time.Minute, byWeight: 0.4, breaks: "flat_tyre", fuel: 0.2, risk: 0.08},
	{ID: "tyres-3", Life: 30_000_000, Share: 8, Takes: 20 * time.Minute, byWeight: 0.4, breaks: "flat_tyre", fuel: 0.2, risk: 0.08},
	{ID: "battery", Life: 40_000_000, Share: 5, Takes: 10 * time.Minute, breaks: "battery", risk: 0.1},
	{ID: "suspension", Life: 70_000_000, Share: 10, Takes: 60 * time.Minute, byWeight: 0.6, breaks: "lights", risk: 0.03},
	{ID: "body", Life: 50_000_000, Share: 8, Takes: 60 * time.Minute, breaks: "lights", risk: 0.03},
}

const (
	// usualTonnes is the average load of a truck over all its kilometres, also the empty
	// ones, and usualVanTonnes that of a van. Both are from the simulation, where all models
	// of trucks carry the same.
	usualTonnes    = 17
	usualVanTonnes = 0.4

	// partPrice is what the parts cost together, as a share of the usual maintenance for the
	// way that they last. Nobody uses them up completely, and it is some trouble, so without
	// this, whoever looks after a vehicle himself would pay more than the others. With it, a
	// rule saves a little, and somebody who thinks saves some more.
	partPrice = 0.915

	// Cheap parts cost less, and last less long. For each kilometre they are about 8%
	// cheaper, but the vehicle is in the workshop more often.
	cheapPrice = 0.60
	cheapLife  = 0.65

	// The worst that worn parts can do.
	mostFuel   = 0.06 // more for every trip
	mostPull   = 0.05 // more with a load of more than heavyLoad
	heavyLoad  = 15   // tonnes
	mostBreaks = 4    // times as many breakdowns

	// The best that good ones can do: with all of them new, so many of the breakdowns do
	// not happen that everybody has. It falls to nothing with all of them at WornAt.
	mostSpared = 0.30
)

// twoAxles are the parts of most vehicles. Their tyres cost as much together as three pairs.
var twoAxles = func() (list []WearPart) {
	for _, p := range wearParts {
		if p.ID == "tyres-3" {
			continue
		}
		if strings.HasPrefix(p.ID, "tyres-") {
			p.Share, p.fuel, p.risk = p.Share*3/2, p.fuel*3/2, p.risk*3/2
		}
		list = append(list, p)
	}
	return list
}()

// Parts are those of a model that wear, in the order of the page.
func (m Model) Parts() []WearPart {
	if m.Axles == 3 {
		return wearParts
	}
	return twoAxles
}

// Part returns one of them.
func (m Model) Part(id string) (WearPart, bool) {
	i := slices.IndexFunc(m.Parts(), func(p WearPart) bool { return p.ID == id })
	if i < 0 {
		return WearPart{}, false
	}
	return m.Parts()[i], true
}

// Strain is what a vehicle has gone through: its way, and the same times the tonnes on
// board. Both count more with a driver who is hard on vehicles.
type Strain struct {
	Meters      int64 `json:"meters"`
	MeterTonnes int64 `json:"meterTonnes"`
}

// StrainOf is that of one leg with one driver.
func StrainOf(d Driver, meters int64, tonnes float64) Strain {
	h := d.habits().Upkeep
	return Strain{int64(math.Round(float64(meters) * h)), int64(math.Round(float64(meters) * h * tonnes))}
}

func (s Strain) Plus(o Strain) Strain {
	return Strain{s.Meters + o.Meters, s.MeterTonnes + o.MeterTonnes}
}
func (s Strain) Minus(o Strain) Strain {
	return Strain{s.Meters - o.Meters, s.MeterTonnes - o.MeterTonnes}
}

// PartState is the last time when somebody has looked after a part.
type PartState struct {
	From    float64 `json:"from"`    // the condition then, 100 for a new one
	Since   Strain  `json:"since"`   // of the vehicle since then
	IsCheap bool    `json:"isCheap"` // not an original one
}

func (p WearPart) life(isCheap bool) float64 {
	if isCheap {
		return float64(p.Life) * cheapLife
	}
	return float64(p.Life)
}

// LifeKm is how far a new part lasts on average until it has bad effects.
func (p WearPart) LifeKm(isCheap bool) int64 { return int64(p.life(isCheap) / 1000) }

// wear is the way that a strain counts for a part, in metres.
func (p WearPart) wear(t VehicleType, s Strain) float64 {
	usual := float64(usualTonnes)
	if t.ID == Van.ID {
		usual = usualVanTonnes
	}
	return p.wearWith(usual, s)
}

func (p WearPart) wearWith(usualTonnes float64, s Strain) float64 {
	return (1-p.byWeight)*float64(s.Meters) + p.byWeight*float64(s.MeterTonnes)/usualTonnes
}

// conditionWith is the condition for a vehicle that carries so many tonnes on average.
func (p WearPart) conditionWith(usualTonnes float64, s PartState) float64 {
	return max(s.From-(100-WornAt)*p.wearWith(usualTonnes, s.Since)/p.life(s.IsCheap), 0)
}

func (p WearPart) kmLeftAt(condition float64, isCheap bool) int64 {
	return int64(max((condition-WornAt)/(100-WornAt)*p.life(isCheap), 0) / 1000)
}

// Condition is between 0 and 100.
func (p WearPart) Condition(t VehicleType, s PartState) float64 {
	return max(s.From-(100-WornAt)*p.wear(t, s.Since)/p.life(s.IsCheap), 0)
}

// KmLeft is how far a vehicle can still drive with usual loads until the part is worn.
func (p WearPart) KmLeft(t VehicleType, s PartState) int64 {
	left := (p.Condition(t, s) - WornAt) / (100 - WornAt) * p.life(s.IsCheap)
	return int64(max(left, 0) / 1000)
}

// Price is what a new part costs in a normal workshop, with the work. The rates are those
// of a big truck.
func (p WearPart) Price(m Model, truck Rates, isCheap bool) Money {
	price := p.usual(m, truck) * partPrice
	if isCheap {
		price *= cheapPrice
	}
	return halfEuros(price)
}

// usual is what the usual maintenance costs for the way that a part lasts.
func (p WearPart) usual(m Model, truck Rates) float64 {
	return p.Share / 100 * float64(m.Type.Rates(truck).UpkeepPerKm) * m.Upkeep * float64(p.Life) / 1000
}

// halfEuros rounds a price, because those for a van and an Ox are small.
func halfEuros(cents float64) Money { return Money(math.Round(cents/50)) * 50 }

// Own is the price and the time of the same work in an own workshop.
func (l BuildingLevel) Own(price Money, takes time.Duration) (Money, time.Duration) {
	return halfEuros(float64(price*(100-l.PartsOff)) / 100), (takes * 7 / 10).Truncate(time.Minute)
}

// Away is the price in the normal workshop of any other city. The own one orders the parts for
// all vehicles of its company, so they cost less everywhere.
func (l BuildingLevel) Away(price Money) Money {
	return halfEuros(float64(price*(200-l.PartsOff)) / 200)
}

// ToKept is what a normal workshop takes to bring a part to KeptAt. That is as much as the
// usual maintenance would have cost for the same way, so nobody saves anything by leaving it
// for a while.
func (p WearPart) ToKept(m Model, truck Rates, condition float64) Money {
	return Money(math.Round(p.usual(m, truck) * max(KeptAt-condition, 0) / (100 - WornAt)))
}

// Wear is what the condition of all parts does to a trip.
type Wear struct {
	Fuel float64 // more, as a share, with any load
	Pull float64 // the same on top of that with a heavy one
	Risk float64 // times as many breakdowns, 1 for as many as usual

	// Spared is the share of the usual breakdowns that do not happen because of good parts.
	Spared float64

	parts  []WearPart
	causes []float64 // how much each of them adds to the risk
}

// WearOf works that out, for some parts with their conditions.
func WearOf(parts []WearPart, conditions []float64) Wear {
	w := Wear{Risk: 1, parts: parts, causes: make([]float64, len(parts))}
	for i, p := range parts {
		bad := min(max(WornAt-conditions[i], 0)/WornAt, 1)
		w.Fuel += mostFuel * p.fuel * bad
		w.Pull += mostPull * p.pull * bad
		w.causes[i] = (mostBreaks - 1) * p.risk * bad
		w.Risk += w.causes[i]
		w.Spared += mostSpared * max(conditions[i]-WornAt, 0) / (100 - WornAt) / float64(len(parts))
	}
	return w
}

// WreckPercent is the least that a vehicle is worth in a bad condition, as a share of what
// it would be worth in a good one. A complete service book makes it a little more.
const (
	WreckPercent    = 20
	BookMorePercent = 1
	// BookMoreAfter is how far somebody has to look after it for that, in metres. Otherwise
	// a click before the sale would be enough.
	BookMoreAfter = 5_000_000
)

// ValueWith returns the value of a vehicle whose parts need some money first.
func ValueWith(usual, owed Money, hasCompleteBook bool) Money {
	v := max(usual-owed, usual*WreckPercent/100, 0)
	if hasCompleteBook {
		v += usual * BookMorePercent / 100
	}
	return v
}

// MoreFuel is for a trip with a load. This is the only thing that worn parts do to a trip
// that everybody can see before. If they should make it slower, too, it would be here, but
// then the whole plan of the trip has to know it.
func (w Wear) MoreFuel(tonnes float64) float64 {
	if tonnes > heavyLoad {
		return w.Fuel + w.Pull
	}
	return w.Fuel
}

// IsSpared decides whether good parts keep a vehicle from a breakdown that would happen
// otherwise. Nobody may ever learn that. It takes a number from the rng only if they can.
func (w Wear) IsSpared(rng *rand.Rand) bool { return w.Spared > 0 && rng.Float64() < w.Spared }

// PickWornBreakdown decides whether a worn part stops a vehicle on a trip where nothing else
// does, see PickBreakdown. With good parts it never does, and takes nothing from the rng.
func PickWornBreakdown(rng *rand.Rand, w Wear, drive time.Duration) (b Breakdown, at time.Duration, ok bool) {
	return PickWornBreakdownIn(rng, w, drive, driveBetweenBreakdowns)
}

// PickWornBreakdownIn is the same for a world with another number, see PickBreakdownIn.
func PickWornBreakdownIn(rng *rand.Rand, w Wear, drive, between time.Duration) (b Breakdown, at time.Duration, ok bool) {
	if w.Risk <= 1 {
		return b, 0, false
	}
	at = time.Duration(rng.Float64() * float64(between) / (w.Risk - 1))
	if at <= 0 || at >= drive {
		return b, 0, false
	}
	pick := rng.Float64() * (w.Risk - 1)
	for i, share := range w.causes {
		if pick -= share; share > 0 && pick < 0 || i == len(w.causes)-1 {
			b, ok = BreakdownByID(w.parts[i].breaks)
			break
		}
	}
	return b, at.Truncate(time.Second), ok
}
