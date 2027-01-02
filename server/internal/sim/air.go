package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// Planes. The question before each flight is how much freight and how much fuel, because both together
// have a limit, and whether the weather at the goal is good enough.

// AirRules is what a kind of line has in the air.
type AirRules struct {
	MostTonnes    float64 // at the take-off, with everything
	EmptyTonnes   float64
	TankKg        int
	KgPerMinute   float64 // of game time
	Kmh           float64
	UpAndDown     time.Duration // for the take-off and the landing together
	Reserve       time.Duration // that always is left, on top of the way to the other airport
	LandElsewhere Money         // the fee of the other airport
	NightFee      Money         // for a take-off or a landing at night, where people live close to the airport
	Ice           Money         // for 100 km in the ice
}

func express(ids ...string) (list []Cargo) {
	for _, id := range ids {
		list = append(list, CargoByID(id))
	}
	return list
}

var Plane = LineKind{
	ID:     "plane",
	Models: planeModels,
	Closes: 30 * time.Minute, Unload: 30 * time.Minute, PerTrip: 790 * Euro,
	Vehicle: Van, Look: planeLook, Machine: planeMachine, Way: planeRules,
	Orders: LineOrders{Goods: express("small_parcels", "flowers", "medicine", "tools", "spare_parts"), Open: 5, NewAfter: time.Hour, DueIn: 10 * time.Hour, Waits: [2]time.Duration{6 * time.Hour, 12 * time.Hour},
		Loads: [2]int{1, 6}, Tonnes: [2]float64{0.3, 1.2}, EasyLoads: 2, EasyTonnes: 0.6, Step: 0.1, PerLoad: 495 * Euro, PerTonne: 495 * Euro},
	Hire: HiredVehicle{PerLoad: 35 * Euro, PerKm: 120, Comes: 30 * time.Minute, Loads: 20 * time.Minute},
	Air: &AirRules{MostTonnes: 8.6, EmptyTonnes: 5, TankKg: 1_600, KgPerMinute: 5, Kmh: 370, UpAndDown: 10 * time.Minute, Reserve: 30 * time.Minute,
		LandElsewhere: 600 * Euro, NightFee: 350 * Euro, Ice: 25 * Euro},
	Repair: 3 * time.Hour,
	Emergency: LineEmergency{Kind: "engineFire", Waits: 20 * time.Minute, WaitsReal: 90 * time.Second, Choices: []LineChoice{
		{ID: "back", Price: 900 * Euro, Ends: AtStart},
		{ID: "elsewhere", Price: 900 * Euro, Ends: AtAlternate}, // a line can call it otherwise, see Route
		{ID: "goOn", Price: 2_500 * Euro, Nearest: 900 * Euro, Slow: 1.6},
	}},
}

// Flight is how long a plane needs for a way.
func (a AirRules) Flight(meters float64) time.Duration {
	return a.UpAndDown + time.Duration(meters/1000/a.Kmh*float64(time.Hour))
}

const fuelStep = 10 // kg

func (a AirRules) kg(d time.Duration) int { return a.Kg(d.Minutes() * a.KgPerMinute) }

// Kg is an amount of fuel that one can order.
func (a AirRules) Kg(kg float64) int {
	return int(math.Ceil(kg/fuelStep-1e-9)) * fuelStep
}

// Fuel is what a flight needs at least: for the way itself, and the reserve, which is enough to fly from
// the goal to the other airport and some time more. Nobody waits with the reserve.
// The last number is how much more it burns than usual, such as 1.1.
func (a AirRules) Fuel(way, elsewhere, more float64) (wayKg, reserveKg int) {
	times := func(d time.Duration) time.Duration { return time.Duration(float64(d) * more) }
	wayKg = a.kg(times(a.Flight(way)))
	return wayKg, a.kg(times(a.Flight(way)+a.Flight(elsewhere)+a.Reserve)) - wayKg
}

// Most is how much fuel goes into the plane together with some tonnes of loads, if bad parts make the
// limit some tonnes less.
func (a AirRules) Most(tonnes, less float64) int {
	return max(0, min(a.TankKg, int(math.Floor((a.MostTonnes-less-a.EmptyTonnes-tonnes)*1000/fuelStep+1e-6))*fuelStep))
}

// loadTonnes is about what a load for a plane weighs, over a whole year.
const loadTonnes = 0.5

// FullFlight is how many loads a plane takes along a way, with no more fuel than it needs, and what each of them costs
// then: the trip, the fuel for its usual price, and the care. There is no wind. elsewhere is how far the other airport is
// from the goal.
func (k LineKind) FullFlight(meters int64, elsewhere float64) (loads float64, each Money) {
	a, e := k.Air, k.Machine.Energy
	way, reserve := a.Fuel(float64(meters), elsewhere, 1)
	loads = min(float64(k.Usual().MaxLoads), (a.MostTonnes-a.EmptyTonnes-float64(way+reserve)/1000)/loadTonnes)
	costs := float64(k.PerTrip) + float64(way)*float64(e.Price)/100 + float64(k.Machine.PerKm)*k.Machine.Wears(meters)/1000
	return loads, Money(math.Round(costs / loads))
}

// CanWait is how long a plane can circle over its goal with some fuel more than the least.
func (a AirRules) CanWait(moreKg int) time.Duration {
	return time.Duration(float64(max(moreKg, 0)) / a.KgPerMinute * float64(time.Minute))
}

// badSky is how long a kind of weather keeps a goal closed after somebody has come there. Each moment
// in between is as likely as the next one.
var badSky = map[Sky][2]time.Duration{
	Fog:   {30 * time.Minute, 180 * time.Minute},
	Storm: {20 * time.Minute, 90 * time.Minute},
}

// ClosedBy returns how long the weather keeps the goal closed, 0 if it does not.
func ClosedBy(rng *rand.Rand, s Sky) time.Duration {
	b, ok := badSky[s]
	if !ok {
		return 0
	}
	return b[0] + time.Duration(rng.Float64()*float64(b[1]-b[0]))
}

// LongestClosed is the most that a kind of weather can do.
func LongestClosed(s Sky) time.Duration { return badSky[s][1] }

// Lands is how likely a plane that can wait so long still lands at its goal, of 100.
func Lands(s Sky, waits time.Duration) int {
	return landsWithin(badSky[s], waits)
}

func landsWithin(b [2]time.Duration, waits time.Duration) int {
	return int(math.Floor(100*max(0, min(float64(waits-b[0])/float64(b[1]-b[0]), 1)) + 1e-9))
}

// SkyChance is how likely a kind of weather comes when the forecast for some days ahead says something,
// of 100. Players may know how often a forecast is right. If the weather is possible at all in this
// season, it is never 0.
func SkyChance(s, forecast Sky, daysAhead int, season Season) int {
	sure := []float64{1, sureTomorrow, sureLater}[max(0, min(daysAhead, 2))]
	if s == forecast {
		return int(math.Round(100 * sure))
	}
	i, all := slices.Index(Seasons, season), 0
	for _, r := range skies {
		if r.sky != forecast {
			all += r.often[i]
		}
	}
	return int(math.Ceil(100*(1-sure)*float64(ruleOf(s).often[i])/float64(max(all, 1)) - 1e-9))
}
