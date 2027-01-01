package game

import (
	"context"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What only boats have: how deep they may be loaded, and what happens if the water falls on the way.
// Nothing here is a secret. The level follows from the weather that everybody has seen, and for the
// days to come from the forecast.

// Water is the level of a river on a day.
type Water struct {
	Day        int     `json:"day"`      // of the season
	StartsAt   int64   `json:"startsAt"` // that of today is in the past
	Cm         int     `json:"cm"`       // for a day to come, what people expect
	Level      string  `json:"level"`
	MostTonnes float64 `json:"mostTonnes"` // of the usual boat, or of the one that a plan is for

	Most map[string]float64 `json:"most"` // the same for each model

	Sure string `json:"sure"` // now, tomorrow or later, as for the weather. That of tomorrow is now already, because its rain has fallen.

	Change  int      `json:"change"`  // cm since the day before
	Because *string  `json:"because"` // the main reason for that: rain, melt, drought or usual, if it goes back to what is usual. Null without a change.
	Regions []string `json:"regions"` // where it has rained or melted on the day before, otherwise empty
}

type LineWater struct {
	Today   Water         `json:"today"`
	Next    []Water       `json:"next"`
	Shallow ShallowWaters `json:"shallow"`
	KeelCm  int           `json:"keelCm"` // that have to stay free below a boat
}

// ShallowWaters is the place that decides how deep a boat can be.
type ShallowWaters struct {
	Name   string `json:"name"`
	Meters int64  `json:"meters"`
}

type WaterModel struct {
	EmptyCm     int     `json:"emptyCm"` // that it needs without any freight, with what has to stay free below it
	TonnesPerCm float64 `json:"tonnesPerCm"`
}

type WaterPlan struct {
	Start      Water   `json:"start"`
	NeedsCm    int     `json:"needsCm"`
	RoomTonnes float64 `json:"roomTonnes"` // what it could load on top of that
	CrossesAt  int64   `json:"crossesAt"`  // when it is at the shallow place, if nothing happens
	Crossing   Water   `json:"crossing"`
	SafeTonnes float64 `json:"safeTonnes"` // with that it gets everywhere, whatever the weather does
}

const (
	waterShown = 3 // days after today
	waterDays  = 6 // the same, as far as a trip can lead

	lowWater = "shallow" // why a boat stops on its way

	// quickTestBoats is how much sooner a boat arrives in a test game (OWN_LINES=test), so that nobody
	// has to wait for an hour to try one. Everything else there is as usual, also the speed that is shown.
	quickTestBoats = 4
)

// river is the water of a line, as everybody can know it on some day.
type river struct {
	rules  sim.WaterRules
	most   float64        // tonnes of the boat
	kinds  []sim.LineKind // one for each model
	clock  sim.Clock
	first  int // the day of levels[0]
	today  int
	levels []sim.WaterLevel
	from   [][]string      // for each of them, the regions of its rain and melted snow
	odds   []sim.WaterOdds // from the day after tomorrow on
	least  []int           // the same without any rain
}

// riverOn works out the water around a day, which is today or has been today.
func (g *Game) riverOn(ctx context.Context, q querier, l line, today int) (r river, err error) {
	r = river{clock: g.clock, rules: *l.kind.Water, most: l.kind.Usual().MaxTonnes, first: today - sim.WaterRemembers + 1, today: today}

	usual, err := g.anyLine(l.id) // also for a trip from before, which has other rules
	if err != nil {
		return r, err
	}
	for _, m := range append(slices.Clone(usual.kind.Models), usual.kind.Old()) {
		r.kinds = append(r.kinds, usual.kind.With(m.ID))
	}

	// A drought counts as soon as people have been warned, and its end when they know it.
	rows, err := q.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE kind = $1 AND `+publicEvent+` AND $2 = ANY (cities)`, drought, g.atlas.cityOf(l.stops[0]))
	if err != nil {
		return r, err
	}
	droughts, err := pgx.CollectRows(rows, scanEvent)
	if err != nil {
		return r, err
	}
	isDry := func(day int) bool {
		at, now := g.clock.DayStart(day), g.now()
		return slices.ContainsFunc(droughts, func(e worldEvent) bool {
			return !at.Before(e.starts) && (at.Before(e.ends) || now.Before(e.ends) && !e.isEndKnown)
		})
	}

	// The real weather until today, and after that only what has been foretold.
	type skies struct {
		Region      string
		Day         int
		Sky         sim.Sky
		Temperature int
		Rain, Snow  float64
	}
	rows, err = q.Query(ctx, `SELECT region, day, CASE day - $3::int WHEN 1 THEN late_kind WHEN 2 THEN early_kind ELSE kind END, CASE day - $3::int WHEN 1 THEN late_temperature WHEN 2 THEN early_temperature ELSE temperature END,
			CASE WHEN day <= $3::int THEN rain ELSE 0 END, CASE WHEN day <= $3::int THEN snow ELSE 0 END
		FROM weather WHERE region = ANY ($1) AND day BETWEEN $2 AND $3::int + $4::int`, r.rules.Regions, r.first-2, today, forecastDays)
	if err != nil {
		return r, err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[skies])
	if err != nil {
		return r, err
	}
	known := map[string]map[int]skies{}
	for _, x := range list {
		if known[x.Region] == nil {
			known[x.Region] = map[int]skies{}
		}
		known[x.Region][x.Day] = x
	}

	n := float64(len(r.rules.Regions))
	snow := make([]float64, len(r.rules.Regions))
	for i, region := range r.rules.Regions {
		snow[i] = known[region][r.first-2].Snow
	}
	last := func(days []sim.WaterDay) int { all := r.rules.WaterAfter(days); return all[len(all)-1].Cm }
	var days, worst []sim.WaterDay
	for day := r.first - 1; day < today+waterDays; day++ {
		date := sim.DateOf(max(day, 0))
		d := sim.WaterDay{Season: date.Season, IsDry: isDry(day)}
		var sky []sim.RiverSky
		var brings []float64 // by region
		for i, region := range r.rules.Regions {
			x, isKnown := known[region][day]
			rain, left := x.Rain, x.Snow
			if day > today {
				s := sim.RiverSky{Ahead: day - today, Forecast: sim.Outlook{Sky: x.Sky, Temperature: x.Temperature}}
				if !isKnown { // no forecast goes so far, or the server is late
					s.Ahead = waterDays
				}
				rain, left = s.Expect(climateOf(region), date, snow[i], d.IsDry)
				sky = append(sky, s)
			} else if !isKnown {
				left = snow[i]
			}
			melted := max(0, snow[i]-left)
			d.Rain, d.Melted, snow[i] = d.Rain+rain/n, d.Melted+melted/n, left
			brings = append(brings, rain+melted)
		}
		if day > today {
			if day == today+1 {
				worst = slices.Clone(days)
			}
			before := r.rules.SureWater(last(days))
			if len(r.odds) > 0 {
				before = r.odds[len(r.odds)-1]
			}
			r.odds = append(r.odds, r.rules.OddsAfter(before, d, sky))
			// At worst, there is no rain at all, and in summer a drought that nobody has been warned of yet.
			worst = append(worst, sim.WaterDay{Season: d.Season, IsDry: d.IsDry || d.Season == sim.Summer && day > today+sim.DroughtWarning})
			r.least = append(r.least, last(worst))
		}
		days = append(days, d)
		var from []string
		for i, region := range r.rules.Regions {
			if sum := n * (d.Rain + d.Melted); sum > 0 && brings[i] >= sum/4 {
				from = append(from, region)
			}
		}
		r.from = append(r.from, from)
	}
	r.levels = r.rules.WaterAfter(days)
	return r, nil
}

func climateOf(region string) sim.Climate {
	if i := slices.IndexFunc(Regions, func(r Region) bool { return r.ID == region }); i >= 0 {
		return Regions[i].climate
	}
	return sim.Climate{Swing: 1, Wind: 1}
}

func (r river) index(day int) int { return max(0, min(day-r.first, len(r.levels)-1)) }

// at is the level of a day, or what people expect.
func (r river) at(day int) Water {
	i := r.index(day)
	x := r.levels[i]
	most := map[string]float64{}
	for _, k := range r.kinds {
		most[k.Usual().ID] = min(k.Water.Most(x.Cm), k.Usual().MaxTonnes)
	}
	w := Water{Most: most, Day: sim.DateOf(max(day, 0)).Day, StartsAt: r.clock.DayStart(day).UnixMilli(), Cm: x.Cm, Level: r.rules.WaterName(x.Cm), MostTonnes: min(r.rules.Most(x.Cm), r.most),
		Sure: []string{"now", "now", "tomorrow", "later"}[max(0, min(day-r.today, 3))], Change: x.Change, Regions: []string{}}
	if x.Why != sim.WaterSame {
		w.Because = new(string(x.Why))
	}
	if x.Why == sim.WaterRain || x.Why == sim.WaterSnow {
		w.Regions = append(w.Regions, r.from[i]...)
	}
	return w
}

// lowest is the least water that a day can have, as far as anybody knows today.
func (r river) lowest(day int) int {
	if day <= r.today+1 {
		return r.levels[r.index(day)].Cm
	}
	return r.least[min(day-r.today-2, len(r.least)-1)]
}

// below is how likely a day has less than some cm, of 100. Only what is certain is 0 or 100.
func (r river) below(day, cm int) int {
	if r.lowest(day) >= cm {
		return 0
	}
	if day <= r.today+1 {
		return 100
	}
	return max(1, min(int(math.Round(100*r.odds[min(day-r.today-2, len(r.odds)-1)].Below(cm))), 99))
}

// lineWater is what everybody sees of the river, null for all other lines.
func (g *Game) lineWater(ctx context.Context, q querier, l line) (*LineWater, error) {
	if l.kind.Water == nil {
		return nil, nil
	}
	today := g.clock.Day(g.now())
	r, err := g.riverOn(ctx, q, l, today)
	if err != nil {
		return nil, err
	}
	w := &LineWater{Today: r.at(today), Shallow: ShallowWaters{r.rules.Shallow, int64(r.rules.ShallowMeters)}, KeelCm: r.rules.KeelCm}
	for i := range waterShown {
		w.Next = append(w.Next, r.at(today+1+i))
	}
	return w, nil
}

// planWater works out how long a boat needs, in game time, and whether it can leave with its freight.
func (g *Game) planWater(r river, p *CarrierPlan, share float64, hinder func(error)) (speed float64, takes time.Duration) {
	start := r.at(g.clock.Day(p.departs))
	if p.startCm = start.Cm; start.Cm > r.rules.FloodCm {
		hinder(Invalid("the river is too high on that day, so all boats stay"))
	}
	if p.Tonnes > start.MostTonnes {
		hinder(Invalid(fmt.Sprintf("with the water of that day, it can take at most %.0f tonnes, and this is %.0f", start.MostTonnes, p.Tonnes)))
	}
	speed = r.rules.Speed(start.Cm, p.from == p.line.stops[0]) * share
	takes = time.Duration(float64(p.line.way.Meters) / 1000 / speed * float64(time.Hour))
	if g.isLineTest {
		takes /= quickTestBoats
	}
	return speed, takes
}

// addWaterRisks tells everything that can happen on a trip of a boat, always all three things.
func (g *Game) addWaterRisks(r river, p *CarrierPlan) {
	leaves := g.clock.Day(p.departs)
	crosses := g.afterMoving(p.atAnchor, p.departs, time.Duration(float64(p.drive)*carrierTrip{drive: p.drive, stays: p.stays}.partAt(p.line.shallow(p.from))))
	needs, start := r.rules.Needs(p.Tonnes), r.at(leaves)

	trouble := g.standingRisk(p)

	// After an emergency, it can come to the shallow place on a later day.
	first, last := g.clock.Day(crosses), g.clock.Day(crosses.Add(ms(trouble.LateAtMost)))
	least := r.lowest(first)
	for day := first + 1; day <= last; day++ {
		least = min(least, r.lowest(day))
	}
	p.Water = &WaterPlan{Start: start, NeedsCm: needs, RoomTonnes: max(0, start.MostTonnes-p.Tonnes), CrossesAt: crosses.UnixMilli(), Crossing: r.at(first),
		SafeTonnes: min(r.rules.Most(min(least, r.lowest(leaves))), r.most)}

	shallow := Risk{Kind: lowWater, Chance: r.below(first, needs)}
	if needs > least {
		shallow.Chance = max(shallow.Chance, 1)
		shallow.CostsAtMost, shallow.LateAtMost = r.rules.Lighten(p.Tonnes, least), g.later(p, g.clock.Real(r.rules.SecondBoat)).Milliseconds()
	}
	stays := Risk{Kind: "lowWaterAtStart", Chance: r.below(leaves, needs)}
	if stays.Chance > 0 {
		stays.LateAtMost = g.clock.DayStart(leaves + 1).Sub(p.departs).Milliseconds()
	}
	p.Risks = []Risk{shallow, stays, trouble}
}

// shallow is the part of the way after which a boat from a stop is at the shallow place.
func (l line) shallow(from string) float64 {
	part := l.kind.Water.ShallowMeters / float64(l.way.Meters)
	if from == l.stops[1] {
		part = 1 - part
	}
	return part
}

// tooMuch returns how many tonnes a boat really has on board, because some loads can have come too late,
// and whether the water of a day is too low for them.
func (g *Game) tooMuch(ctx context.Context, q querier, l line, t carrierTrip, at time.Time) (tonnes float64, cm int, is bool, err error) {
	l = l.on(t)
	if err := q.QueryRow(ctx, `SELECT coalesce(sum(o.tonnes), 0) FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.trip_id = $1 AND l.state = 'aboard'`, t.id).Scan(&tonnes); err != nil {
		return 0, 0, false, err
	}
	day := g.clock.Day(at)
	r, err := g.riverOn(ctx, q, l, day)
	if err != nil {
		return 0, 0, false, err
	}
	cm = r.at(day).Cm
	return tonnes, cm, r.rules.Needs(tonnes) > cm, nil
}

// crossShallow is the moment in which a boat comes to the shallow place. If the water has fallen, a second
// boat takes over what is too much. That costs some time and money, and nobody has to do anything.
func (g *Game) crossShallow(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, at time.Time) error {
	l = l.on(*t)
	t.near = &at
	tonnes, cm, is, err := g.tooMuch(ctx, tx, l, *t, at)
	if err != nil {
		return err
	} else if !is {
		return g.saveLineTrip(ctx, tx, l, t)
	}
	t.hold, t.clears = new(lowWater), new(at.Add(g.clock.Real(l.kind.Water.SecondBoat)).Truncate(time.Millisecond))
	if t.legs != nil {
		g.cut(l, t, at)
		if err := g.freeSlots(ctx, tx, *t, at); err != nil {
			return err
		}
		if err := g.nextLeg(ctx, tx, l, t, func(last tripLeg, taken sim.Taken) (tripLeg, []sim.Slot) {
			return g.goesOnFrom(l, *t, last, *t.clears, last.left(), lowWater, taken)
		}); err != nil {
			return err
		}
	}
	if t.strikes != nil && t.asked == nil { // that is still to come, at the same place as before
		t.strikes = new(g.afterMoving(t.atAnchor, *t.clears, t.strikes.Sub(at)-g.nights(t.atAnchor, at, *t.strikes)).Truncate(time.Millisecond))
	}
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil {
		return err
	}
	if err := g.crewWrites(ctx, tx, l, *t, lowWater, at); err != nil {
		return err
	}
	return bookAll(ctx, tx, t.companyID, at, "line_emergency", about{carrier: &t.carrierID, what: lowWater}, nil, entry{"lines", -l.kind.Water.Lighten(tonnes, cm)})
}
