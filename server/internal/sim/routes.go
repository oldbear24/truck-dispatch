package sim

import (
	"slices"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
)

// Route is what one line has of its own: everything with a name on the map, and the water of its river. What all lines
// of a kind have in common, such as speeds and prices, is in LineKind. Nothing else here may know a line by its name.
type Route struct {
	Pays float64 // what customers pay here, as a share of what all lines of this kind have. 0 is as much.

	Spots []WaySpot // real places, in metres from the first stop: stations, or narrow places and locks
	Sides []WaySpot // more stations where a train can wait. Nothing else happens there, so that the works stay where they are.
	Snowy string    // the spot where trains wait until the snow is gone

	Airports  map[string]AirTraffic // both of a line in the air, and the one beside it
	Elsewhere string                // the id of the choice in an emergency that leads to the airport beside the line
	Tanks     map[string]int        // kg for the models that have a larger tank on this line, or they could not fly against the wind

	Lock    WaySpot                  // on a river, that boats only need when the water is low. It is near the port at one end.
	Bridge  string                   // the spot with a low bridge
	Shorter int64                    // metres that a river has lost at its end. Others from there leave later, so they are everywhere else when they always were.
	Stream  *Stream                  // the water
	Lake    int64                    // metres of still water above a lock, 0 if it goes on to the lock before. See Reaches.
	Beds    []Bed                    // how much deeper than at the shallow place it is, where no lock holds the water back
	Boats   struct{ Day, Night int } // how many of 100 half hours have another boat that leaves, at each end

	Waters    []SeaWater             // the parts of the sea, along the line
	Marks     []SeaMark              // names near it
	Kmh       [2]float64             // of the others, on the way there and back. 0 is as on a river.
	Ferry     string                 // the id of the one that goes the same way, so that nobody lies in its way
	AlsoFrom  map[string][]PlaceKind // see LineOrders
	TakeTurns bool                   // there are so few customers that one of them would come again and again
	GaugeMm   int                    // between the rails, if it is another one than usual. So its trains never leave the line.
	Back      []string               // the same
}

// AirTraffic is how much the others use an airport.
type AirTraffic struct {
	Usual    Movements
	Diverted Movements // so many more use a runway while the other one is closed
	IsAlone  bool      // it has only one runway, and nobody else is near. So that is never closed for work.
}

// Movements are how many take off or land in an hour.
type Movements struct{ Quiet, Busy, Night int }

// Stream is how the water of a river behaves, and what boats do because of it.
type Stream struct {
	Regions []string // above, whose rain comes down

	Usual   [4]float64 // cm without any rain, by season
	Dry     float64    // cm less than usual in a drought
	OfRain  float64    // cm after a day with the heaviest rain everywhere
	OfSnow  float64    // cm if all of the deepest snow melts at once
	LeastCm float64    // Only a drought goes down to it, and an easy order still fits then.
	MostCm  float64

	LowCm, HighCm int // below the first one and from the second one on, people call it low and high
	LockCm        int // below that, the water of the way to the port is held back by a lock
	BridgeCm      int // from here on, a boat with containers needs more water inside to fit under the bridge
	FloodCm       int // all boats stay

	Shallow       string  // the place that decides, if the water has fallen on the way
	ShallowMeters float64 // from the first stop
}

// Bed is the ground of a river from some metre on.
type Bed struct {
	From int64
	More int // cm of water more than at the shallow place
}

// On returns the rules of a kind on one line.
func (k LineKind) On(r Route) LineKind {
	k.Way.Route, k.Orders.Share, k.Orders.AlsoFrom, k.Orders.Back = r, r.Pays, r.AlsoFrom, r.Back
	if k.Water != nil && r.Stream != nil {
		w := *k.Water
		w.Stream = *r.Stream
		k.Water = &w
	}
	if r.Elsewhere != "" {
		k.Emergency.Choices = slices.Clone(k.Emergency.Choices)
		for i := range k.Emergency.Choices {
			if k.Emergency.Choices[i].Ends == AtAlternate {
				k.Emergency.Choices[i].ID = r.Elsewhere
			}
		}
	}
	return k
}

// PragueHamburg is the way of the trains over Dresden and Berlin.
var PragueHamburg = Route{
	Spots: []WaySpot{{Name: "Lovosice", Meters: 100_300}, {Name: "Děčín", Meters: 143_600}, {Name: "Dresden", Meters: 205_700}, {Name: "Berlin", Meters: 384_800}, {Name: "Stendal", Meters: 489_900}, {Name: "Ludwigslust", Meters: 587_700}, {Name: "Büchen", Meters: 656_600}},
	Sides: []WaySpot{{Name: "Elsterwerda", Meters: 259_000}, {Name: "Doberlug-Kirchhain", Meters: 280_200}, {Name: "Luckau-Uckro", Meters: 305_600}, {Name: "Baruth", Meters: 331_600}, {Name: "Rathenow", Meters: 454_700}},
	Snowy: "Děčín",
}

// PragueVienna is the way of the planes, with Brno beside it.
var PragueVienna = Route{
	Airports: map[string]AirTraffic{
		"prague-airport": {Usual: Movements{4, 16, 1}, Diverted: Movements{3, 5, 1}},
		"vienna-airport": {Usual: Movements{8, 22, 2}, Diverted: Movements{4, 3, 1}},
		"brno-airport":   {Usual: Movements{1, 4, 0}},
	},
	Elsewhere: "brno",
}

// DresdenMagdeburg is the way of the boats on the Elbe. Its usual water is 10 cm more than it was before boats kept 20 cm of
// water below their keel: without that, a usual boat earned a fifth less than it should.
var DresdenMagdeburg = Route{
	Spots:   []WaySpot{{Name: "Meissen", Meters: 21_600}, {Name: "Riesa", Meters: 47_000}, {Name: "Torgau", Meters: 94_900}, {Name: "Wittenberg", Meters: 154_700}, {Name: "Rosslau", Meters: 196_700}, {Name: "Aken", Meters: 214_900}, {Name: "Barby", Meters: 232_300}},
	Lock:    WaySpot{Name: "Magdeburg", Meters: 273_978},
	Bridge:  "Torgau",
	Shorter: 287_468 - 275_561,
	Boats:   struct{ Day, Night int }{90, 5},
	Stream: &Stream{Regions: []string{"bohemia", "saxony"}, Usual: [4]float64{200, 135, 155, 185}, Dry: 40, OfRain: 140, OfSnow: 150, LeastCm: 132, MostCm: 420,
		LowCm: 180, HighCm: 300, LockCm: 170, BridgeCm: 320, FloodCm: 390, Shallow: "Coswig", ShallowMeters: 181_000},
	// Invented, but the water of the Mulde comes at Rosslau and that of the Saale at Barby.
	Beds: []Bed{{0, 20}, {60_000, 15}, {130_000, 10}, {172_000, 0}, {190_000, 10}, {196_700, 15}, {232_300, 25}},
}

// fromMap adds what the map knows about a line: its stations and side tracks, its locks, and the shallow place.
func (r Route) fromMap(line string) Route {
	if r.Stream != nil {
		s := *r.Stream
		r.Stream = &s
	}
	for _, p := range lines.Places() {
		if p.Line != line {
			continue
		}
		switch spot := (WaySpot{Name: p.Name, Meters: p.At}); p.Kind {
		case "side":
			if p.IsMain {
				r.Spots = append(r.Spots, spot)
			} else {
				r.Sides = append(r.Sides, spot)
			}
			if p.HasSnow {
				r.Snowy = p.Name
			}
		case "lock":
			spot.Gate = p.At
			r.Spots = append(r.Spots, spot)
		case "shallow":
			r.Stream.Shallow, r.Stream.ShallowMeters = p.Name, float64(p.At)
		}
	}
	inOrder := func(a, b WaySpot) int { return int(a.Meters - b.Meters) }
	slices.SortFunc(r.Spots, inOrder)
	slices.SortFunc(r.Sides, inOrder)
	return r
}

// NurembergVienna is the way of the trains over Regensburg, Passau and Linz. It is shorter, so each trip brings less, but
// there are more of them. With this pay, a usual train earns as much as on the first line in the real game.
var NurembergVienna = Route{Pays: 1.03}.fromMap("rail-2")

// BerlinMunich is the way of the planes, with Leipzig beside it. At night, more planes land there than by day.
var BerlinMunich = Route{
	Airports: map[string]AirTraffic{
		"berlin-airport":  {Usual: Movements{7, 20, 1}, Diverted: Movements{4, 4, 1}},
		"munich-airport":  {Usual: Movements{9, 22, 1}, Diverted: Movements{4, 3, 1}},
		"leipzig-airport": {Usual: Movements{2, 4, 9}, Diverted: Movements{2, 2, 4}},
	},
	Elsewhere: "elsewhere",
	Tanks:     map[string]int{"air_0": 900, "air_old": 1_700},
	Pays:      1.15, // it is a longer flight, with more fuel and fewer loads. So each plane earns within 15% of what it does on the first line
}.fromMap("air-2")

// LinzBratislava is the way of the boats on the Danube, through seven locks. They take time, but the water is always deep
// enough: on average as on the Elbe, and hardly ever much more or less.
var LinzBratislava = Route{
	Boats: struct{ Day, Night int }{40, 10},
	Stream: &Stream{Regions: []string{"upperdanube", "bavaria", "alps"}, Usual: [4]float64{215, 200, 195, 205}, Dry: 15, OfRain: 60, OfSnow: 70, LeastCm: 175, MostCm: 420,
		LowCm: 190, HighCm: 300, BridgeCm: 1_000, FloodCm: 390},
	Beds: []Bed{{0, 15}, {230_000, 0}, {246_000, 60}}, // the lake of Gabčíkovo begins before Bratislava
}.fromMap("river-2")

// RostockBrno is the way of the trains over Berlin, Dresden and Prague, and the longest of all. Each trip brings more, and
// there are fewer of them. With this pay, each train earns within 10% of what it does on the first line in the real game.
var RostockBrno = Route{Pays: 0.985}.fromMap("rail-3")

// LeipzigBratislava is the way of the planes, with Prague beside it. Everybody has the same traffic at an airport, so that
// of two lines is there only once.
var LeipzigBratislava = Route{
	Airports: map[string]AirTraffic{
		"leipzig-airport":    BerlinMunich.Airports["leipzig-airport"],
		"bratislava-airport": {Usual: Movements{2, 7, 1}, Diverted: Movements{2, 2, 1}},
		"prague-airport":     PragueVienna.Airports["prague-airport"],
	},
	Elsewhere: "elsewhere",
	Tanks:     map[string]int{"air_0": 900, "air_old": 1_700},
	Pays:      1.13, // as on the line to Munich
}.fromMap("air-3")

// MagdeburgHamburg is the way of the boats on the Elbe below the first line, with one lock that is always there. Its water
// is that of the Elbe, with more rain from the plain.
var MagdeburgHamburg = Route{
	Lock:  WaySpot{Name: "Magdeburg", Meters: 1_485},
	Lake:  28_000, // to Bleckede
	Boats: struct{ Day, Night int }{60, 15},
	Stream: &Stream{Regions: []string{"bohemia", "saxony", "plain"}, Usual: [4]float64{205, 145, 160, 190}, Dry: 35, OfRain: 130, OfSnow: 130, LeastCm: 132, MostCm: 420,
		LowCm: 180, HighCm: 300, LockCm: 170, BridgeCm: 1_000, FloodCm: 390},
	// Invented, but the water of the Havel comes before Wittenberge, and the one below the lock has the tide.
	Beds: []Bed{{0, 10}, {60_000, 15}, {120_000, 20}, {175_000, 10}, {188_000, 0}, {202_000, 10}, {258_559, 150}},
}.fromMap("river-3")

// HelsinkiOulu is the way of the trains through Finland, over Tampere and the ridge of Suomenselkä, where the snow lies.
// There are only few customers in Oulu, and no other terminal near them. So containers also come from a warehouse there.
var HelsinkiOulu = Route{
	Pays:      0.935, // trucks drive less than half as far for a load as on the first line, so more of its pay would stay here
	TakeTurns: true,
	GaugeMm:   1_524,
	AlsoFrom:  map[string][]PlaceKind{"containers": {Warehouse, Industrial}},
}.fromMap("rail-4")

// HelsinkiRovaniemi is the way of the planes to the Arctic Circle, with Oulu beside it. It is the longest flight, so it
// takes more fuel and more care. Only Helsinki has a second runway.
var HelsinkiRovaniemi = Route{
	Airports: map[string]AirTraffic{
		"helsinki-airport":  {Usual: Movements{6, 18, 2}, Diverted: Movements{4, 4, 1}},
		"rovaniemi-airport": {Usual: Movements{1, 2, 0}, IsAlone: true},
		"oulu-airport":      {Usual: Movements{1, 3, 0}, IsAlone: true},
	},
	Elsewhere: "elsewhere",
	Tanks:     map[string]int{"air_0": 1_100, "air_old": 2_200},
	Pays:      1.35, // not measured yet
}.fromMap("air-4")
