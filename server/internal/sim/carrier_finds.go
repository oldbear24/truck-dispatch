package sim

import (
	"time"
)

// Great finds: now and then, somebody has seen a train, a plane or a boat that no dealer has. It costs
// little, does not go, and is made like new step by step, as an old truck from a barn, see barn.go.
// Afterwards it is slow and small, but customers pay more for a load that comes with it.

const (
	// FindPrice is what somebody wants for it, whatever is in the shed.
	FindPrice = 4_000 * Euro
	// FindTrips is how many a company has finished with that kind before anybody tells it something.
	FindTrips = 5
	// OldPaysMore is what customers pay more for a load that came with an old one, in percent.
	OldPaysMore = 25

	// It is brought to the stop slowly and by night. The way is not worth a question, so it is always the same.
	findWay = 9 * time.Hour
)

// FindWay is how long it takes to the stop, in game time.
func FindWay() time.Duration { return findWay }

// FindSteps are those of a kind, in the usual order. They can be done in any.
var FindSteps = map[string][]BarnWork{
	"train": {
		{"boiler", 9_000 * Euro, 48 * time.Hour},
		{"wheels", 5_500 * Euro, 30 * time.Hour},
		{"cab", 2_500 * Euro, 16 * time.Hour},
		{"paint", 3_000 * Euro, 16 * time.Hour},
		{"whistle", 500 * Euro, 4 * time.Hour},
	},
	"plane": {
		{"engines", 12_000 * Euro, 48 * time.Hour},
		{"wings", 7_500 * Euro, 36 * time.Hour},
		{"cockpit", 4_000 * Euro, 20 * time.Hour},
		{"paint", 2_500 * Euro, 16 * time.Hour},
		{"tyres", 800 * Euro, 4 * time.Hour},
	},
	"boat": {
		{"hull", 7_500 * Euro, 48 * time.Hour},
		{"engine", 9_000 * Euro, 40 * time.Hour},
		{"bridge", 2_500 * Euro, 16 * time.Hour},
		{"paint", 2_500 * Euro, 16 * time.Hour},
		{"ropes", 500 * Euro, 4 * time.Hour},
	},
}

// oldModels are those that nobody sells. They are not among the models of their kind, so the one in the
// middle there is still the usual one.
var oldModels = map[string]CarrierModel{
	"train": {ID: "rail_old", Name: "Rail Old", IsOld: true, MaxLoads: 7, MaxTonnes: 230, Empty: 18, Fast: 60, Slow: 42, shares: modelShares{1.3, 1, 0.1},
		energy: &Energy{Unit: "kg", PerKm: 10, PerTonneKm: 0.02, Price: 13 * Euro, IsSame: true}},
	"plane": {ID: "air_old", Name: "Air Old", IsOld: true, MaxLoads: 3, MaxTonnes: 6.5, Fast: 230, Slow: 230, shares: modelShares{0.8, 1, 0.7},
		air: &AirRules{MostTonnes: 6.5, EmptyTonnes: 4.1, TankKg: 1_100, KgPerMinute: 4, Kmh: 230, UpAndDown: 10 * time.Minute, Reserve: 30 * time.Minute, LandElsewhere: 400 * Euro, NightFee: 200 * Euro, Ice: 20 * Euro}, newTank: 740},
	"boat": {ID: "river_old", Name: "River Old", IsOld: true, MaxLoads: 16, MaxTonnes: 400, Fast: 11, Slow: 7, shares: modelShares{1.35, 0.9, 0.6},
		emptyCm: 40, tonnesPerCm: 4.5, kmh: 9, tank: 2_500, newTank: 1_000},
}

// oldLooks are how they look when they are ready. The page shows the same before somebody pays.
var oldLooks = map[string]CarrierLook{
	"train": {"#23282c", "#a5342a", "plain", []string{}},
	"plane": {"#d9dfe3", "#2f5f8f", "twotone", []string{}},
	"boat":  {"#1f2a33", "#a5342a", "plain", []string{}},
}

// OldLook is the look of that model after its restoration.
func (k LineKind) OldLook() CarrierLook { return oldLooks[k.ID] }

// Old is the model of a kind that nobody sells.
func (k LineKind) Old() CarrierModel { return oldModels[k.ID] }

// Sold returns a model that the dealer has.
func (k LineKind) Sold(id string) (CarrierModel, bool) {
	m, ok := k.Model(id)
	return m, ok && !m.IsOld
}

// OldBonus is what customers pay on top of an order, if so many of its loads came with an old carrier.
func OldBonus(paid Money, loads, old int) Money {
	return Money(share(int64(paid), int64(old)*OldPaysMore, int64(loads)*100))
}
