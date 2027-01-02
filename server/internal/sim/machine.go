package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// The machine of a train, a plane or a boat: its energy, its parts that wear, and what a bad one does.
// The condition of a part follows from the same formula as for trucks, see WearPart. The numbers follow
// from machine_test.go, where somebody careful, somebody normal and somebody careless use one.

// Machine is what a kind of carrier has of all that.
type Machine struct {
	Energy Energy

	PerKm       Money // what its care costs somebody normal, about
	UsualTonnes float64
	Parts       []CarrierPart
	UpTo        Money   // what a rule pays at most after an arrival, if the player changes nothing
	Chance      float64 // of an emergency on one trip with parts that are neither new nor worn

	CheckEvery int64 // metres
	CheckPrice Money
	CheckTakes time.Duration
	WashPrice  Money
	WashTakes  time.Duration
	DirtyAfter int64 // metres, until it cannot get any dirtier

	// EasyAfter is the length of a trip, in metres, after which each more km wears only half as much. Taking off and
	// landing is hard for a plane, and the time high up is not. 0 if each km is the same.
	EasyAfter int64
}

// Energy is what moves it.
type Energy struct {
	Unit string // kWh, kg or l
	Tank int    // 0 for current, which nobody can keep
	New  int    // what a new one comes with

	PerKm      float64 // without any weight
	PerTonneKm float64
	PerHour    float64 // for a boat, which has to go through the water also when it flows against it
	PerTonneHr float64

	Price  Money          // for 100 units, as long as fuel for trucks has its usual price
	Places map[string]int // percent of that in a country, for current only
	IsSame bool           // the price is the same at each hour and in each country, for coal
}

// CarrierPart is a part that wears, and what it does then.
type CarrierPart struct {
	WearPart
	Does string // energy, slower, weight, stop or fire
	Much float64
}

// What a worn part does.
const (
	MoreEnergy = "energy"
	Slower     = "slower"
	LessWeight = "weight"
	LongerStop = "stop"
	CanBurn    = "fire"
)

// The worst that all parts of one kind can do together, as a share.
const (
	worstEnergy = 0.15
	worstSlower = 0.10
	worstWeight = 0.20
	worstStop   = 1.00

	worstRisk   = 6.0 // times as many emergencies
	mostSaved   = 0.4 // of them with new parts
	lateCheck   = 1.5 // times as many
	mostChance  = 0.5
	wornCosts   = 1.5 // times as much for an emergency, if the part that fails was worn
	PatchedTo   = 40  // the condition after a repair on the way
	badDayWears = 1.2
	easyWears   = 0.5
)

func part(id string, km int64, share float64, hours float64, byWeight float64, does string, much float64, risk float64) CarrierPart {
	return CarrierPart{WearPart: WearPart{ID: id, Life: km * 1000, Share: share, Takes: time.Duration(hours * float64(time.Hour)), byWeight: byWeight, risk: risk}, Does: does, Much: much}
}

var (
	trainMachine = Machine{
		Energy: Energy{Unit: "kWh", PerKm: 3, PerTonneKm: 0.0258, Price: 7_80, Places: map[string]int{"CZ": 92, "DE": 104}},
		PerKm:  60, UsualTonnes: 450, UpTo: 9_000 * Euro, Chance: 0.08,
		Parts: []CarrierPart{
			part("motors", 60_000, 22, 10, 0.5, Slower, 1, 0.35),
			part("transformer", 90_000, 16, 8, 0.3, MoreEnergy, 0.3, 0.25),
			part("brakes", 25_000, 16, 3, 0.6, LessWeight, 0.6, 0),
			part("wheels", 40_000, 20, 5, 0.5, MoreEnergy, 0.3, 0),
			part("collector", 15_000, 10, 1, 0, MoreEnergy, 0.4, 0.4),
			part("couplings", 50_000, 16, 4, 0.7, LessWeight, 0.4, 0),
		},
		CheckEvery: 20_000_000, CheckPrice: 600 * Euro, CheckTakes: 3 * time.Hour, WashPrice: 180 * Euro, WashTakes: time.Hour, DirtyAfter: 12_000_000,
	}
	planeMachine = Machine{
		Energy: Energy{Unit: "kg", Tank: 1_600, New: 590, Price: 42 * Euro},
		PerKm:  137, UsualTonnes: 2, UpTo: 9_000 * Euro, Chance: 0.07,
		Parts: []CarrierPart{
			part("left", 20_000, 22, 8, 0.3, CanBurn, 0, 0.5),
			part("right", 20_000, 22, 8, 0.3, CanBurn, 0, 0.5),
			part("propellers", 12_000, 14, 3, 0, MoreEnergy, 0.4, 0),
			part("tyres", 5_000, 8, 1, 0.5, LessWeight, 1, 0),
			part("flaps", 16_000, 12, 3, 0.2, MoreEnergy, 0.2, 0),
			part("instruments", 24_000, 10, 2, 0, LongerStop, 1, 0),
			part("hull", 30_000, 12, 6, 0.2, MoreEnergy, 0.4, 0),
		},
		CheckEvery: 4_000_000, CheckPrice: 450 * Euro, CheckTakes: 2 * time.Hour, WashPrice: 120 * Euro, WashTakes: time.Hour, DirtyAfter: 8_000_000, EasyAfter: 300_000,
	}
	boatMachine = Machine{
		Energy: Energy{Unit: "l", Tank: 5_000, New: 1_700, PerHour: 30, PerTonneHr: 0.02, Price: 29_75},
		PerKm:  120, UsualTonnes: 700, UpTo: 9_000 * Euro, Chance: 0.08,
		Parts: []CarrierPart{
			part("engine", 25_000, 26, 12, 0.4, Slower, 0.6, 0.5),
			part("gearbox", 20_000, 16, 8, 0.4, Slower, 0.4, 0.2),
			part("screw", 8_000, 14, 4, 0.2, MoreEnergy, 0.5, 0.1),
			part("rudder", 12_000, 12, 4, 0.3, LongerStop, 1, 0),
			part("pumps", 6_000, 10, 2, 0.3, LessWeight, 1, 0.2),
			part("hull", 15_000, 22, 12, 0.4, MoreEnergy, 0.5, 0),
		},
		CheckEvery: 3_000_000, CheckPrice: 400 * Euro, CheckTakes: 3 * time.Hour, WashPrice: 250 * Euro, WashTakes: 2 * time.Hour, DirtyAfter: 5_000_000,
	}
)

// CanFail reports whether a part can stop a trip.
func (p CarrierPart) CanFail() bool { return p.risk > 0 }

// Part returns one of them.
func (m Machine) Part(id string) (CarrierPart, bool) {
	i := slices.IndexFunc(m.Parts, func(p CarrierPart) bool { return p.ID == id })
	if i < 0 {
		return CarrierPart{}, false
	}
	return m.Parts[i], true
}

// Wears is how many metres of a trip count for the parts.
func (m Machine) Wears(meters int64) float64 {
	if m.EasyAfter == 0 || meters <= m.EasyAfter {
		return float64(meters)
	}
	return float64(m.EasyAfter) + easyWears*float64(meters-m.EasyAfter)
}

// Strain is that of one trip, which counts more on a bad day or with a crew that is hard on things.
func (m Machine) Strain(meters int64, tonnes float64, hard float64) Strain {
	w := m.Wears(meters) * hard
	return Strain{int64(math.Round(w)), int64(math.Round(w * tonnes))}
}

// HardDay is how much more a day wears.
func HardDay(s Sky) float64 {
	if s == Snow || s == Frost || s == Storm {
		return badDayWears
	}
	return 1
}

// Of is the condition of a part, between 0 and 100.
func (m Machine) Of(p CarrierPart, s PartState) float64 { return p.conditionWith(m.UsualTonnes, s) }

// KmLeft is how far it can still go with usual loads until the part is worn.
func (m Machine) KmLeft(p CarrierPart, s PartState) int64 {
	return p.kmLeftAt(m.Of(p, s), s.IsCheap)
}

// Price is what a new part costs, with the work.
func (m Machine) Price(p CarrierPart, isCheap bool) Money {
	price := p.Share / 100 * float64(m.PerKm) * float64(p.Life) / 1000 * partPrice
	if isCheap {
		price *= cheapPrice
	}
	const step = 5 * Euro
	return Money(math.Round(price/float64(step))) * step
}

// CarrierEffects is what the parts do to a trip.
type CarrierEffects struct {
	Energy float64 // more, as a share
	Slower float64
	Weight float64 // less
	Stop   float64 // longer
	Risk   float64 // times as many emergencies

	causes []float64
}

// Effects works that out, for the conditions of all parts.
func (m Machine) Effects(conditions []float64, isCheckLate bool) CarrierEffects {
	e := CarrierEffects{Risk: 1, causes: make([]float64, len(m.Parts))}
	good := 0.0
	for i, p := range m.Parts {
		bad := min(max(WornAt-conditions[i], 0)/WornAt, 1)
		switch p.Does {
		case MoreEnergy:
			e.Energy += worstEnergy * p.Much * bad
		case Slower:
			e.Slower += worstSlower * p.Much * bad
		case LessWeight:
			e.Weight += worstWeight * p.Much * bad
		case LongerStop:
			e.Stop += worstStop * p.Much * bad
		}
		// Without any worn part, each that can fail does so now and then.
		e.causes[i] = p.risk * (0.1 + bad)
		e.Risk += (worstRisk - 1) * p.risk * bad
		good += max(conditions[i]-WornAt, 0) / (100 - WornAt) / float64(len(m.Parts))
	}
	e.Risk *= 1 - mostSaved*good
	if isCheckLate {
		e.Risk *= lateCheck
	}
	return e
}

// ChanceOf is how likely a trip has an emergency, from 0 to 1.
func (m Machine) ChanceOf(e CarrierEffects) float64 { return min(m.Chance*e.Risk, mostChance) }

// Fails picks the part that an emergency is about. A worn one is much more likely.
func (m Machine) Fails(rng *rand.Rand, e CarrierEffects) CarrierPart {
	all := 0.0
	for _, c := range e.causes {
		all += c
	}
	pick := rng.Float64() * all
	last := m.Parts[0]
	for i, c := range e.causes {
		if c > 0 {
			if last = m.Parts[i]; pick < c {
				break
			}
			pick -= c
		}
	}
	return last
}

// WornFee is what somebody takes in an emergency with a part that was worn.
func WornFee(price Money) Money { return Money(math.Round(float64(price) * wornCosts)) }

// Needs is how much energy a trip takes, for what wears out more of it. For a plane, see AirRules.Fuel.
func (e Energy) Needs(meters int64, tonnes float64, drive time.Duration, more float64) int {
	km := float64(meters) / 1000
	return int(math.Ceil((km*(e.PerKm+tonnes*e.PerTonneKm)+drive.Hours()*(e.PerHour+tonnes*e.PerTonneHr))*more - 1e-9))
}

// EnergyHours is what current costs by the hour of the departure, in percent.
var EnergyHours = func() (list []int) {
	for h := range 24 {
		switch {
		case h < 6 || h >= 22:
			list = append(list, 80)
		case h >= 6 && h < 9 || h >= 16 && h < 20:
			list = append(list, 125)
		default:
			list = append(list, 100)
		}
	}
	return list
}()

// Costs is the price of some units in whole euros, for what 100 of them cost.
func (e Energy) Costs(units int, per100 Money) Money {
	return Money(share(int64(per100), int64(max(units, 0)), 100*int64(Euro))) * Euro
}
