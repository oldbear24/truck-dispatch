package sim

import "time"

// The models of trains, planes and boats, from small and old to large and new. All of them go on the same
// lines, and a model only says what is different, see LineKind.With. That none of them is the best one for
// everything follows from carrier_models_test.go.

// modelShares is what a model costs on its trips, as a share of the usual one.
type modelShares struct {
	runs  float64 // of the price of a trip without energy. The crew is in it, so it hardly changes.
	uses  float64 // of the energy
	wears float64 // of the care
}

var usualShares = modelShares{1, 1, 1}

var trainModels = []CarrierModel{
	{ID: "rail_0", Name: "Rail 0", Price: 60_000 * Euro, MaxLoads: 10, MaxTonnes: 340, Empty: 18, Fast: 80, Slow: 55, shares: modelShares{1.07, 0.6, 0.2}},
	{ID: "rail_1", Name: "Rail 1", Price: 120_000 * Euro, Terms: &Lease{27_500 * Euro, 1_500 * Euro, 7}, MaxLoads: 20, MaxTonnes: 720, Empty: 18, Fast: 90, Slow: 60, shares: usualShares},
	{ID: "rail_2", Name: "Rail 2", Price: 230_000 * Euro, Terms: &Lease{53_000 * Euro, 2_700 * Euro, 7}, MaxLoads: 32, MaxTonnes: 1_150, Empty: 18, Fast: 85, Slow: 65, shares: modelShares{1.15, 0.95, 1.3}},
}

var planeModels = []CarrierModel{
	{ID: "air_0", Name: "Air 0", Price: 85_000 * Euro, MaxLoads: 3, MaxTonnes: 4.4, Fast: 260, Slow: 260, shares: modelShares{0.67, 1, 0.12},
		air: &AirRules{MostTonnes: 4.4, EmptyTonnes: 2.1, TankKg: 700, KgPerMinute: 2.5, Kmh: 260, UpAndDown: 10 * time.Minute, Reserve: 30 * time.Minute, LandElsewhere: 250 * Euro, NightFee: 90 * Euro, Ice: 17 * Euro}, newTank: 420},
	{ID: "air_1", Name: "Air 1", Price: 180_000 * Euro, Terms: &Lease{41_000 * Euro, 2_250 * Euro, 7}, MaxLoads: 8, MaxTonnes: 8.6, Fast: 370, Slow: 370, shares: usualShares},
	{ID: "air_2", Name: "Air 2", Price: 380_000 * Euro, Terms: &Lease{87_000 * Euro, 4_500 * Euro, 7}, MaxLoads: 14, MaxTonnes: 15.4, Fast: 470, Slow: 470, shares: modelShares{1.7, 1, 1.7},
		air: &AirRules{MostTonnes: 15.4, EmptyTonnes: 8.9, TankKg: 2_600, KgPerMinute: 8, Kmh: 470, UpAndDown: 10 * time.Minute, Reserve: 30 * time.Minute, LandElsewhere: 900 * Euro, NightFee: 600 * Euro, Ice: 42 * Euro}, newTank: 900},
}

var boatModels = []CarrierModel{
	{ID: "river_0", Name: "River 0", Price: 70_000 * Euro, MaxLoads: 24, MaxTonnes: 560, Fast: 12, Slow: 7, shares: modelShares{1.09, 0.2, 0.1},
		emptyCm: 30, tonnesPerCm: 5, kmh: 9.5, tank: 3_000, newTank: 1_000},
	{ID: "river_1", Name: "River 1", Price: 150_000 * Euro, Terms: &Lease{35_000 * Euro, 1_900 * Euro, 7}, MaxLoads: 60, MaxTonnes: 1_350, Fast: 13, Slow: 8, shares: usualShares},
	{ID: "river_2", Name: "River 2", Price: 290_000 * Euro, Terms: &Lease{67_000 * Euro, 3_400 * Euro, 7}, MaxLoads: 110, MaxTonnes: 2_700, Fast: 13, Slow: 8, shares: modelShares{1.25, 1.55, 1.5},
		emptyCm: 70, tonnesPerCm: 10.5, kmh: 10.5, tank: 8_000, newTank: 2_600},
}

// Usual is the model in the middle, whose numbers are those of the kind itself.
func (k LineKind) Usual() CarrierModel { return k.Models[len(k.Models)/2] }

// With returns what counts for one model. An unknown one is like the usual one.
func (k LineKind) With(id string) LineKind {
	m, ok := k.Model(id)
	if !ok || len(k.Models) == 1 {
		return k
	}
	usual := k.Usual()
	k.Models = []CarrierModel{m}
	s := m.shares
	times := func(p Money, share float64) Money { return Money(float64(p)*share + 0.5) }
	k.PerTrip, k.PerKm = times(k.PerTrip, s.runs), times(k.PerKm, s.runs)
	c, e := &k.Machine, &k.Machine.Energy // k is a copy, and so are these
	c.PerKm, c.CheckPrice, c.WashPrice, c.UpTo = times(c.PerKm, s.wears), wholeTens(times(c.CheckPrice, s.wears)), wholeTens(times(c.WashPrice, s.wears)), max(c.UpTo, times(c.UpTo, s.wears))
	c.UsualTonnes *= m.MaxTonnes / usual.MaxTonnes
	if m.energy != nil {
		*e = *m.energy
	}
	e.PerKm, e.PerTonneKm, e.PerHour, e.PerTonneHr = e.PerKm*s.uses, e.PerTonneKm*s.uses, e.PerHour*s.uses, e.PerTonneHr*s.uses
	if m.air != nil {
		air := *m.air
		if kg := k.Way.Tanks[m.ID]; kg > 0 {
			air.TankKg = kg
		}
		k.Air, e.Tank = &air, air.TankKg
	}
	if m.waves > 0 {
		sea := *k.Sea
		sea.MostWaves, sea.MostIce, e.Tank = m.waves, m.ice, m.tank
		k.Sea = &sea
	}
	if m.kmh > 0 {
		w := *k.Water
		w.EmptyCm, w.TonnesPerCm, w.Kmh = m.emptyCm, m.tonnesPerCm, m.kmh
		k.Water, e.Tank = &w, m.tank
	}
	if m.newTank > 0 {
		e.New = m.newTank
	}
	return k
}

func wholeTens(m Money) Money { return (m + 5*Euro) / (10 * Euro) * (10 * Euro) }

// Value is what the dealer pays for one that a company has bought, if all of its parts are as they should
// be. It loses as much as a truck.
func (m CarrierModel) Value(paid Money, age time.Duration, meters int64) Money {
	if m.IsOld { // whoever has made it like new gets that back
		return Model{roadLoss: 0.02}.Value(paid, age, meters)
	}
	return carrierLoss.Value(paid, age, meters)
}

// carrierLoss is that of trucks. Only for a used one, the dealer takes off less: he has few of them.
var carrierLoss = Model{firstLoss: 0.10, yearLoss: 0.06, roadLoss: 0.08, usedLoss: 0.15}

// ToKept is what it costs to bring a part to the condition in which somebody else would have left it.
func (m Machine) ToKept(p CarrierPart, condition float64) Money {
	usual := p.Share / 100 * float64(m.PerKm) * float64(p.Life) / 1000
	return Money(usual*max(KeptAt-condition, 0)/(100-WornAt)/100+0.5) * 100
}

// YearOfUse is how far somebody normal goes in a game year, in metres. The dealer only uses it to say what
// one will be worth.
func (k LineKind) YearOfUse() int64 {
	switch {
	case k.Air != nil:
		return 80_000_000
	case k.Water != nil:
		return 20_000_000
	case k.Sea != nil:
		return 32_000_000
	}
	return 120_000_000
}

// EnergyPer100Km is about what it takes when it is half full.
func (k LineKind) EnergyPer100Km() int {
	m := k.Usual()
	if a := k.Air; a != nil {
		return int(100/a.Kmh*60*a.KgPerMinute + 0.5)
	}
	tonnes := m.MaxTonnes / 2
	kmh := m.Speed(tonnes)
	if w := k.Water; w != nil {
		kmh = w.Kmh
	}
	return k.Machine.Energy.Needs(100_000, tonnes, time.Duration(100/kmh*float64(time.Hour)), 1)
}
