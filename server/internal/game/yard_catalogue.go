package game

import (
	"context"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// YardCatalogue is everything that can be bought for a yard, with the prices of now. The
// page has none of these numbers itself. What decoration costs is in its own list, which
// comes from the page.
type YardCatalogue struct {
	Sizes     map[sim.YardSize]SizeTerms          `json:"sizes"`
	Buildings map[sim.BuildingKind][]LevelForSale `json:"buildings"`
	BillDays  int                                 `json:"billDays"` // game days
	Stop      StopTerms                           `json:"stop"`
	Land      LandTerms                           `json:"land"`

	// NextTruck is what another truck would bring, so that nobody believes that a building
	// is the quickest way to more money. Null if nobody can say that.
	NextTruck *NextTruck `json:"nextTruck"`
}

// NextTruck is an estimate from what the trucks of the company have earned in the last days.
type NextTruck struct {
	Price  sim.Money `json:"price"`  // to lease the cheapest one, with its deposit
	Brings sim.Money `json:"brings"` // in the time between two bills, after its lease
}

type SizeTerms struct {
	Plots       int                              `json:"plots"`
	TruckPlaces int                              `json:"truckPlaces"`
	Sites       int                              `json:"sites"` // at the same time
	Allows      map[sim.BuildingKind]AllowedView `json:"allows"`
	Grow        *GrowTerms                       `json:"grow"` // null for the largest one
}

type AllowedView struct {
	Level int `json:"level"`
	Count int `json:"count"`
}

type GrowTerms struct {
	Price sim.Money `json:"price"`
	Hours float64   `json:"hours"` // of the game
}

// LevelForSale is one level of a building.
type LevelForSale struct {
	Price sim.Money `json:"price"`
	Hours float64   `json:"hours"` // of the game
	Costs sim.Money `json:"costs"` // with every bill

	// Does has only what the level does, so the names depend on the building.
	Does map[string]int64 `json:"does"`

	// PaysBackDays is how many game days it takes until the level has paid for itself, if
	// the company goes on as in the last days. Null if nobody can say that.
	PaysBackDays *int `json:"paysBackDays"`
}

type StopTerms struct {
	FreeMinutes  int `json:"freeMinutes"` // of real time
	PercentLater int `json:"percentLater"`
}

type LandTerms struct {
	Price       sim.Money `json:"price"` // of a small yard in another city
	PercentBack int       `json:"percentBack"`
	Move        sim.Money `json:"move"` // to another place in the same city
}

// YardCatalogue returns what a company can build. How long that takes to pay for itself is
// for one of its yards, or for the one at home if the id is 0.
func (g *Game) YardCatalogue(ctx context.Context, companyID, yardID int64) (YardCatalogue, error) {
	percent := g.yardPrices()
	city, err := g.cityOfEstimate(ctx, companyID, yardID)
	if err != nil {
		return YardCatalogue{}, err
	}
	habits, err := g.habitsOf(ctx, companyID, city)
	if err != nil {
		return YardCatalogue{}, err
	}
	next, err := g.nextTruck(ctx, companyID)
	if err != nil {
		return YardCatalogue{}, err
	}
	c := YardCatalogue{NextTruck: next, Sizes: map[sim.YardSize]SizeTerms{}, Buildings: map[sim.BuildingKind][]LevelForSale{}, BillDays: sim.YardBillDays,
		Stop: StopTerms{int(sim.StopFree.Minutes()), sim.StopLater}, Land: LandTerms{percent.price(sim.YardLand), sim.PercentBack, percent.price(sim.YardMove)}}
	for _, size := range sim.YardSizes {
		t := size.Terms()
		s := SizeTerms{Plots: t.Plots, TruckPlaces: t.TruckPlaces, Sites: t.Sites, Allows: map[sim.BuildingKind]AllowedView{}}
		for kind, a := range t.Allows {
			s.Allows[kind] = AllowedView(a)
		}
		if t.Grow != nil {
			s.Grow = &GrowTerms{percent.price(t.Grow.Price), t.Grow.Takes.Hours()}
		}
		c.Sizes[size] = s
	}
	for _, kind := range sim.BuildingKinds {
		for i := range kind.Levels() {
			l := percent.of(kind, i+1)
			c.Buildings[kind] = append(c.Buildings[kind], LevelForSale{Price: percent.price(l.Price), Hours: l.Takes.Hours(), Costs: l.Costs * sim.Money(percent.costs) / 100, Does: does(l, percent),
				PaysBackDays: habits.paysBack(kind, i+1, percent)})
		}
	}
	return c, nil
}

func does(l sim.BuildingLevel, percent yardLevels) map[string]int64 {
	list := map[string]int64{
		"earns":           int64(l.Earns) * percent.earnings / 100,
		"fewerBreakdowns": int64(l.FewerBreakdowns), "minutes": int64(l.Service.Minutes()), "serviceTrucks": int64(l.ServiceTrucks),
		"loads":  int64(l.Loads),
		"cities": int64(l.Cities), "perLoad": int64(l.PerLoad),
		"litres": litres(l.Tank), "percentOff": l.PercentOff,
		"stands": int64(l.Stands),
	}
	for name, n := range list {
		if n == 0 {
			delete(list, name)
		}
	}
	return list
}
