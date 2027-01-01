package sim

import (
	"math"
	"slices"
	"time"
)

// Boats. A river decides how deep one may load, and its water follows from the weather that everybody
// sees: rain and melting snow in the regions above come down on the next day, and without them the level
// falls back to what is usual in the season. So whoever reads the almanac can see it come.

// WaterRules is what a kind of line has on a river. It flows from the first stop to the second one.
type WaterRules struct {
	Regions []string // above, whose rain comes down

	EmptyCm     int     // how deep a boat is in the water without any freight
	TonnesPerCm float64 // and for each centimetre more
	KeelCm      int     // that have to stay free below it
	Kmh         float64 // in still water

	Shallow       string  // the place that decides, if the water has fallen on the way
	ShallowMeters float64 // from the first stop
	SecondBoat    time.Duration
	PerTonne      Money // for what the second boat takes
	AtLeast       Money
}

const (
	waterFalls  = 0.3   // of what is above or below the usual level, each day
	waterOfRain = 140.0 // cm after a day with the heaviest rain everywhere
	waterOfSnow = 150.0 // cm if all of the deepest snow melts at once
	waterDry    = 40.0  // cm less than usual in a drought

	leastWater, mostWater = 132, 420 // cm. Only a drought goes down to the least, and an easy order still fits then.

	// WaterRemembers is how many days of weather decide about the level. What was before that is much
	// less than a millimetre.
	WaterRemembers = 40
)

// usualWater is the level without any rain, in cm. It is 10 cm more than it was before boats kept 20 cm of water below
// their keel: without that, a usual boat earned a fifth less than it should.
var usualWater = [4]float64{200, 135, 155, 185}

// WaterDay is what a day does to a river.
type WaterDay struct {
	Season Season
	Rain   float64 // on average over the regions above, 0 to 1
	Melted float64 // of the snow on the ground, the same
	IsDry  bool
}

// WaterWhy is the main reason why the level is another one than on the day before.
type WaterWhy string

const (
	WaterSame    WaterWhy = ""
	WaterRain    WaterWhy = "rain"
	WaterSnow    WaterWhy = "melt"    // of snow
	WaterDrought WaterWhy = "drought" // it falls, and it does not rain
	WaterUsual   WaterWhy = "usual"   // it goes back to what is usual
)

// WaterLevel is the water of a day.
type WaterLevel struct {
	Cm     int
	Change int // since the day before
	Why    WaterWhy
}

func (d WaterDay) usual() float64 {
	u := usualWater[slices.Index(Seasons, d.Season)]
	if d.IsDry {
		u -= waterDry
	}
	return max(u, leastWater)
}

// after is the level on the day after this one.
func (d WaterDay) after(level float64) (next float64, why WaterWhy) {
	back, rain, snow := waterFalls*(d.usual()-level), waterOfRain*d.Rain, waterOfSnow*d.Melted
	switch next = max(leastWater, min(level+back+rain+snow, mostWater)); {
	case next < level && d.IsDry:
		why = WaterDrought
	case next < level || back > max(rain, snow):
		why = WaterUsual
	case snow > rain:
		why = WaterSnow
	default:
		why = WaterRain
	}
	return next, why
}

// WaterAfter returns the level on the day after each of some days that follow each other.
func WaterAfter(days []WaterDay) (list []WaterLevel) {
	if len(days) == 0 {
		return nil
	}
	level := days[0].usual()
	for _, d := range days {
		next, why := d.after(level)
		x := WaterLevel{Cm: int(math.Round(next)), Change: int(math.Round(next)) - int(math.Round(level)), Why: why}
		if x.Change == 0 {
			x.Why = WaterSame
		}
		list, level = append(list, x), next
	}
	return list
}

// WaterName is how people call a level.
func WaterName(cm int) string {
	switch {
	case cm < 180:
		return "low"
	case cm >= 300:
		return "high"
	}
	return "normal"
}

// Most is what a boat may load at a level, before the limit of the boat itself.
func (w WaterRules) Most(cm int) float64 {
	return float64(max(cm-w.EmptyCm-w.KeelCm, 0)) * w.TonnesPerCm
}

// Needs is the level that a boat needs with some tonnes.
func (w WaterRules) Needs(tonnes float64) int {
	return w.EmptyCm + w.KeelCm + int(math.Ceil(tonnes/w.TonnesPerCm-1e-9))
}

// Speed is that over the ground, with the water or against it.
func (w WaterRules) Speed(cm int, isDown bool) float64 {
	flows := max(0.3, min(1.5+float64(cm-230)/100, 3.5))
	if isDown {
		return w.Kmh + flows
	}
	return w.Kmh - flows
}

// Lighten is what a second boat takes for the tonnes that are too much at a level.
func (w WaterRules) Lighten(tonnes float64, cm int) Money {
	return max(w.AtLeast, Money(math.Ceil(tonnes-w.Most(cm)-1e-9))*w.PerTonne)
}

// RiverSky is what people know about a day to come in one region: a forecast, and nothing at all about
// the days after that.
type RiverSky struct {
	Forecast Outlook
	Ahead    int // days: 1 for tomorrow, 2 for the day after it, more for those without a forecast
}

// chances returns how likely each kind of weather is, in the order of skies. That is the same for
// everybody, and says nothing about whether the forecast is right.
func (s RiverSky) chances(season Season, isDry bool) []float64 {
	list, all, i := make([]float64, len(skies)), 0.0, slices.Index(Seasons, season)
	isKnown := s.Ahead <= 2
	for n, r := range skies {
		if !(isKnown && r.sky == s.Forecast.Sky) && !(isDry && r.isWet) {
			list[n] = float64(r.often[i])
			all += list[n]
		}
	}
	sure := 0.0
	if isKnown {
		sure = []float64{1, sureTomorrow, sureLater}[max(0, s.Ahead)]
	}
	for n, r := range skies {
		if list[n] *= (1 - sure) / max(all, 1); isKnown && r.sky == s.Forecast.Sky {
			list[n] = sure
		}
	}
	return list
}

// Expect is how the day will be on average, with the snow that is left from the day before.
func (s RiverSky) Expect(c Climate, d Date, snow float64, isDry bool) (rain, left float64) {
	fall, degrees := 0.0, c.usual(d)
	if s.Ahead <= 2 {
		r := ruleOf(s.Forecast.Sky)
		rain, fall, degrees = (r.rain[0]+r.rain[1])/2, (r.snow[0]+r.snow[1])/2, float64(s.Forecast.Temperature)
	} else {
		for n, chance := range s.chances(d.Season, isDry) {
			rain += chance * (skies[n].rain[0] + skies[n].rain[1]) / 2
			fall += chance * (skies[n].snow[0] + skies[n].snow[1]) / 2
		}
	}
	return rain, max(0, min(snow+freshSnow*fall-thaw*max(degrees, 0)-rainThaw*rain, 1))
}

// WaterOdds is how likely each level is, by cm.
type WaterOdds []float64

// SureWater is for a level that everybody knows.
func SureWater(cm int) WaterOdds {
	o := make(WaterOdds, mostWater+1)
	o[cm] = 1
	return o
}

// After returns the odds on the day after one of which only the forecasts of the regions are known.
func (o WaterOdds) After(d WaterDay, regions []RiverSky) WaterOdds {
	// How much the rain of the day brings, in cm. Each kind of weather has little, usual or much rain.
	rains := []float64{1}
	for _, s := range regions {
		next := make([]float64, int(waterOfRain)+2)
		for n, chance := range s.chances(d.Season, d.IsDry) {
			for _, part := range []float64{1. / 6, 1. / 2, 5. / 6} {
				cm := waterOfRain * (skies[n].rain[0] + part*(skies[n].rain[1]-skies[n].rain[0])) / float64(len(regions))
				for before, x := range rains {
					if x > 0 && chance > 0 {
						next[before+int(math.Round(cm))] += x * chance / 3
					}
				}
			}
		}
		rains = next
	}
	list := make(WaterOdds, mostWater+1)
	for level, chance := range o {
		if chance > 0 {
			for cm, x := range rains {
				if x > 0 {
					d.Rain = float64(cm) / waterOfRain
					next, _ := d.after(float64(level))
					list[int(math.Round(next))] += chance * x
				}
			}
		}
	}
	return list
}

// Below is how likely it is that there is less than some cm.
func (o WaterOdds) Below(cm int) (sum float64) {
	for _, x := range o[:max(0, min(cm, len(o)))] {
		sum += x
	}
	return min(sum, 1)
}

var Boat = LineKind{
	ID:     "boat",
	Models: boatModels,
	Closes: 2 * time.Hour, Unload: 4 * time.Hour,
	PerTrip: 1_050 * Euro, PerLoadKm: 3, // four people for day and night are in there, see CrewRoles
	Vehicle: Truck, Look: boatLook, Machine: boatMachine, Way: boatWay,
	Orders: LineOrders{Goods: express("grain", "coal", "sand", "salt", "building_material", "containers", "steel"), Open: 3, NewAfter: 6 * time.Hour, Within: 60, DueIn: 168 * time.Hour, Waits: [2]time.Duration{24 * time.Hour, 48 * time.Hour},
		Loads: [2]int{10, 40}, EasyLoads: 10, EasyTonnes: 25, Step: 1, PerLoad: 279 * Euro, PerRoadKm: 100},
	Hire: HiredVehicle{PerLoad: 60 * Euro, PerKm: 150, Comes: time.Hour, Loads: time.Hour},
	Water: &WaterRules{Regions: []string{"bohemia", "saxony"}, EmptyCm: 60, TonnesPerCm: 6, KeelCm: 20, Kmh: 10.5,
		Shallow: "Coswig", ShallowMeters: 181_000, SecondBoat: 6 * time.Hour, PerTonne: 2 * Euro, AtLeast: 200 * Euro},
	Emergency: LineEmergency{Kind: "engineTrouble", Safe: "repair", Waits: 2 * time.Hour, Choices: []LineChoice{
		{ID: "repair", Price: 600 * Euro, Takes: 8 * time.Hour},
		{ID: "tug", Price: 2_000 * Euro, Takes: 2 * time.Hour},
	}},
}
