package sim

import "time"

// Ships on the open sea. Each one makes about one trip in a real day, also for somebody who looks in once. Their numbers
// follow from a plan outside the game, and from sea_year_test.go.

var shipModels = []CarrierModel{
	{ID: "sea_1", Name: "Sea 1", Price: 380_000 * Euro, Terms: &Lease{88_000 * Euro, 4_750 * Euro, 7}, MaxLoads: 90, MaxTonnes: 2_200, Fast: 25, Slow: 23, shares: usualShares},
}

// Ship is the kind of all lines over the sea.
var Ship = LineKind{
	ID:     "ship",
	Models: shipModels,
	Closes: 6 * time.Hour, Unload: 6 * time.Hour,
	PerTrip: 3_000 * Euro, // five people and both pilots are in there, see CrewRoles
	Vehicle: Truck, Look: shipLook, Machine: shipMachine, Way: shipRules,
	Orders: LineOrders{Goods: express("containers", "sea_goods", "steel", "paper", "timber", "machinery"), Open: 6, NewAfter: 6 * time.Hour, Within: 100, DueIn: 288 * time.Hour, Waits: [2]time.Duration{36 * time.Hour, 72 * time.Hour},
		Loads: [2]int{12, 50}, EasyLoads: 12, EasyTonnes: 25, Step: 1, PerLoad: 362 * Euro, PerRoadKm: 100},
	Hire: HiredVehicle{PerLoad: 60 * Euro, PerKm: 150, Comes: time.Hour, Loads: time.Hour},
	Sea:  &SeaRules{MostWaves: 2.8, InStorm: 0.55, BehindWaves: 0.5, BehindSpeed: 0.95, BehindPilot: 600 * Euro, PilotKmh: 16, PilotMeters: 12_000},
	Emergency: LineEmergency{Kind: "shipEngine", Safe: "repair", Waits: 2 * time.Hour, Choices: []LineChoice{
		{ID: "repair", Price: 900 * Euro, Takes: 8 * time.Hour},
		{ID: "tug", Price: 4_500 * Euro, Takes: 3 * time.Hour},
	}},
}

var shipRules = LineWay{
	HasOthers: true,
	Modes:     []WayMode{{ID: "slow", Speed: 0.88, Energy: 0.86}, {ID: UsualMode, Speed: 1, Energy: 1}, {ID: "fast", Speed: 1.2, Energy: 1.75}},
}

var shipLook = LookRules{Usual: CarrierLook{"#8a3b2c", "#e9ecee", "plain", []string{}}, Paint: 3_600 * Euro, Extras: boatLook.Extras}

var shipMachine = Machine{
	Energy: Energy{Unit: "l", Tank: 30_000, New: 14_000, PerHour: 150, PerTonneHr: 0.06, Price: boatMachine.Energy.Price},
	PerKm:  110, UsualTonnes: 1_700, UpTo: 14_000 * Euro, Chance: 0.07,
	Parts: []CarrierPart{
		part("engine", 52_000, 26, 16, 0.4, Slower, 0.6, 0.5),
		part("gearbox", 42_000, 16, 10, 0.4, Slower, 0.4, 0.2),
		part("screw", 17_000, 14, 6, 0.2, MoreEnergy, 0.5, 0.1),
		part("rudder", 25_000, 12, 5, 0.3, LongerStop, 1, 0),
		part("pumps", 13_000, 10, 3, 0.3, LessWeight, 1, 0.2),
		part("hull", 32_000, 22, 16, 0.4, MoreEnergy, 0.5, 0),
	},
	CheckEvery: 6_500_000, CheckPrice: 700 * Euro, CheckTakes: 4 * time.Hour, WashPrice: 500 * Euro, WashTakes: 3 * time.Hour, DirtyAfter: 12_000_000,
}

// LuebeckHelsinki is the way over the Baltic Sea. In the south it has the weather of the German coast, in the Gulf of
// Finland that of Southern Finland, and the sea between them has something of both.
var LuebeckHelsinki = Route{
	Spots: []WaySpot{{Name: "Travemünde", Meters: 3_000}, {Name: "Vuosaari", Meters: 1_151_000}},
	Waters: []SeaWater{
		{ID: "south", Until: [2]int64{373_000, 381_000}, Regions: []string{"coast"}},
		{ID: "middle", Until: [2]int64{984_000, 1_025_000}, Regions: []string{"coast", "southfinland"}},
		{ID: "gulf", Until: [2]int64{1_157_037, 1_196_401}, Regions: []string{"southfinland"}},
	},
	Marks: []SeaMark{{"Fehmarn", [2]float64{11.2, 54.45}}, {"Rügen", [2]float64{13.4, 54.5}}, {"Bornholm", [2]float64{14.9, 55.15}}, {"Öland", [2]float64{16.7, 56.7}}, {"Gotland", [2]float64{18.5, 57.5}}, {"Hiiumaa", [2]float64{22.4, 58.95}}, {"Hanko", [2]float64{23, 59.8}}},
	Boats: struct{ Day, Night int }{28, 20},
	Kmh:   [2]float64{26, 26},
	Ferry: "travemuende-helsinki",
	// Near Helsinki, there is hardly any other port or terminal. So containers also come straight from a warehouse.
	AlsoFrom: map[string][]PlaceKind{"containers": {Warehouse, Industrial}},
	Back:     []string{"paper", "timber"}, // more of these come from Finland
}
