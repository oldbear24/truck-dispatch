package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What only planes have: how fuel and freight share the weight, and what the weather does at the goal.
// Players see the forecast of the almanac and, before they agree, everything that can happen with this
// fuel. How long a fog really lasts stays secret, also in the log, until it is over.

// FuelPlan is the fuel of a flight. All times are real.
type FuelPlan struct {
	Kg          int     `json:"kg"`
	LeastKg     int     `json:"leastKg"`
	MostKg      int     `json:"mostKg"` // with these loads
	WayKg       int     `json:"wayKg"`
	ReserveKg   int     `json:"reserveKg"` // for the way from the goal to the other airport, and some time more
	WaitsMs     int64   `json:"waitsMs"`   // over the goal, without the reserve
	KgPerMinute float64 `json:"kgPerMinute"`
}

type WeightPlan struct {
	Tonnes float64 `json:"tonnes"` // at the take-off: the plane, the loads and the fuel
	Most   float64 `json:"most"`
}

type SkyPlan struct {
	Start Outlook `json:"start"`
	Goal  Outlook `json:"goal"`
}

// Outlook is what everybody can know about the weather at some moment.
type Outlook struct {
	Kind sim.Sky `json:"kind"`
	Day  int     `json:"day"`  // of the season
	Sure string  `json:"sure"` // now, tomorrow or later

	ahead   int // days
	season  sim.Season
	degrees int
}

// Risk is something that can happen on a flight.
type Risk struct {
	Kind        string    `json:"kind"`
	Chance      int       `json:"chance"`      // of 100
	Lands       *int      `json:"lands"`       // of 100, at the goal nevertheless. Null if it has nothing to do with that.
	CostsAtMost sim.Money `json:"costsAtMost"` // more than the price of the trip, without the penalties of customers
	LateAtMost  int64     `json:"lateAtMost"`  // ms
}

func regionOf(city string) string {
	i := slices.IndexFunc(Regions, func(r Region) bool { return slices.Contains(r.Cities, city) })
	if i < 0 {
		return ""
	}
	return Regions[i].ID
}

// skyAt is the real weather at a stop. It is secret for later days. Beside the line, nobody looks at it.
func (g *Game) skyAt(ctx context.Context, q querier, l line, stop string, at time.Time) (sky sim.Sky, err error) {
	if !slices.Contains(l.stops[:], stop) {
		return sim.Clear, nil
	}
	err = q.QueryRow(ctx, `SELECT kind FROM weather WHERE region = $1 AND day = $2`, regionOf(g.atlas.cityOf(stop)), g.clock.Day(at)).Scan(&sky)
	if errors.Is(err, pgx.ErrNoRows) {
		return sim.Clear, nil // the server is late
	}
	return sky, err
}

// outlook is what players know about the weather at a stop: that of today, or a forecast.
func (g *Game) outlook(ctx context.Context, q querier, l line, stop string, at time.Time) (o Outlook, err error) {
	day := g.clock.Day(at)
	date := sim.DateOf(day)
	o = Outlook{Kind: sim.Clear, Day: date.Day, degrees: 15, season: date.Season, ahead: max(0, min(day-g.clock.Day(g.now()), forecastDays))}
	o.Sure = []string{"now", "tomorrow", "later"}[o.ahead]
	if !slices.Contains(l.stops[:], stop) {
		return o, nil
	}
	err = q.QueryRow(ctx, `SELECT CASE $3::int WHEN 0 THEN kind WHEN 1 THEN late_kind ELSE early_kind END, CASE $3::int WHEN 0 THEN temperature WHEN 1 THEN late_temperature ELSE early_temperature END FROM weather WHERE region = $1 AND day = $2`, regionOf(g.atlas.cityOf(stop)), day, o.ahead).Scan(&o.Kind, &o.degrees)
	if errors.Is(err, pgx.ErrNoRows) {
		return o, nil
	}
	return o, err
}

// planFlight works out the fuel and the weight of a plan, and returns how long the flight takes in game
// time.
func (g *Game) planFlight(p *CarrierPlan, c carrier, mode sim.WayMode, flown sim.Flown, circles time.Duration, wish *int, less, more float64, hinder func(error)) time.Duration {
	a, freight := *p.line.kind.Air, p.Tonnes
	a.UpAndDown, more = a.UpAndDown+mode.Climbs, more*mode.Energy
	way := p.meters()
	f := &FuelPlan{MostKg: a.Most(freight, less), KgPerMinute: a.KgPerMinute * g.clock.Speed * more}
	f.WayKg, f.ReserveKg = flown.Fuel(a, way, straight(p.line.position(p.to), p.line.position(p.line.fallback())), more)
	f.WayKg += a.Kg(circles.Minutes() * a.KgPerMinute * more)
	f.LeastKg = f.WayKg + f.ReserveKg
	g.planEnergy(p, c, f.WayKg, f.LeastKg, f.MostKg, wish, hinder)
	f.Kg = p.Energy.Amount
	p.wait = g.clock.Real(time.Duration(float64(a.CanWait(f.Kg-f.LeastKg)) / more)).Truncate(time.Millisecond)
	f.WaitsMs, p.Fuel = p.wait.Milliseconds(), f
	p.Weight = &WeightPlan{math.Round((a.EmptyTonnes+freight+float64(f.Kg)/1000)*100) / 100, math.Round((a.MostTonnes-less)*100) / 100}
	if f.Kg > f.MostKg {
		hinder(Invalid(fmt.Sprintf("this is %.2f tonnes, and it can take off with %.1f", p.Weight.Tonnes, p.Weight.Most)))
	}
	return flown.Takes(a, way)
}

// addRisks tells everything that can happen on a flight, with the order of each load. All four things are
// always there, also if one of them cannot happen today, and two more at an airport with only one runway.
func (g *Game) addRisks(ctx context.Context, q querier, p *CarrierPlan, loads []lineOrder, hinder func(error)) error {
	a, e := p.line.kind.Air, p.line.kind.Emergency
	var w SkyPlan
	var err error
	if w.Start, err = g.outlook(ctx, q, p.line, p.from, p.departs); err != nil {
		return err
	}
	if w.Goal, err = g.outlook(ctx, q, p.line, p.to, p.departs.Add(p.drive)); err != nil {
		return err
	}
	p.Weather = &w

	// What it costs if the loads have to go on from the airport beside the line.
	var vans sim.Money
	var later time.Duration // of the last van, more than from the goal
	for _, o := range loads {
		price, takes, _ := g.hire(o, elseLeg)
		_, usual, _ := g.hire(o, lastLeg)
		vans, later = vans+price, max(later, takes-usual)
	}
	hop := func(from string) time.Duration {
		return g.clock.Real(a.Flight(straight(p.line.position(from), p.line.position(p.line.fallback()))))
	}
	waits := time.Duration(math.Round(float64(p.wait) * g.clock.Speed))
	closed := func(kind string, chance, lands int, longest time.Duration) {
		r := Risk{Kind: kind, Chance: chance, Lands: &lands}
		if lands == 100 {
			r.LateAtMost = g.later(p, g.clock.Real(longest)).Milliseconds()
		} else {
			r.CostsAtMost = a.LandElsewhere + vans
			r.LateAtMost = g.later(p, p.wait+hop(p.to)+later).Milliseconds()
			if p.line.fallback() != p.line.alternate.ID { // it is back at a stop of the line, and has to fly once more
				r.CostsAtMost = a.LandElsewhere + p.Cost
				r.LateAtMost = g.later(p, p.wait+hop(p.to)+2*p.unload+p.drive+g.clock.Real(p.line.kind.Closes)).Milliseconds()
			}
		}
		p.Risks = append(p.Risks, r)
	}
	for _, sky := range []sim.Sky{sim.Fog, sim.Storm} {
		closed(string(sky), sim.SkyChance(sky, w.Goal.Kind, w.Goal.ahead, w.Goal.season), sim.Lands(sky, waits), sim.LongestClosed(sky))
	}
	// Nobody takes off on the day of a storm.
	nextDay := g.clock.DayStart(g.clock.Day(p.departs) + 1)
	p.Risks = append(p.Risks, Risk{Kind: "stormAtStart", Chance: sim.SkyChance(sim.Storm, w.Start.Kind, w.Start.ahead, w.Start.season), LateAtMost: nextDay.Sub(p.departs).Milliseconds()})
	if w.Start.ahead == 0 && w.Start.Kind == sim.Storm {
		hinder(Invalid(fmt.Sprintf("there is a storm in %s at that time, so it cannot take off", g.atlas[g.atlas.cityOf(p.from)].name)))
	}
	fire, first := Risk{Kind: e.Kind, Chance: int(math.Ceil(100 * p.chance))}, time.Duration(0) // it lands before all others
	if p.line.kind.Way.HasOthers {
		first = g.clock.Real(sim.FirstAgain)
	}
	for _, c := range p.line.choices(carrierTrip{from: p.from, to: p.to, isWorn: p.hasWorn}) {
		costs, late := c.Price, g.asksFor(e)+g.clock.Real(c.Takes)
		switch c.Ends {
		case sim.AtAlternate:
			costs, late = costs+vans, late+hop(p.from)+later+first
		case sim.AtStart: // and then once more, after the repair
			costs, late = costs+p.Cost, g.later(p, late+2*p.drive+p.unload+first+g.clock.Real(p.line.kind.Repair+p.line.kind.Closes))
		default:
			late += time.Duration(float64(p.drive)*max(c.Slow-1, 0)) + first
		}
		fire.CostsAtMost, fire.LateAtMost = max(fire.CostsAtMost, costs), max(fire.LateAtMost, late.Milliseconds())
	}
	p.Risks = append(p.Risks, fire)
	if p.line.kind.Way.Airports[p.to].IsAlone { // and only there, something can be on the only runway
		for _, r := range sim.LonelyKinds(sim.SkyChance(sim.Snow, w.Goal.Kind, w.Goal.ahead, w.Goal.season)) {
			closed(r.Kind, r.Chance, r.Lands(waits), r.Longest())
		}
	}
	return nil
}

// nearCarrier is the moment in which a plane comes close to its goal and sees the weather there.
func (g *Game) nearCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, at time.Time) error {
	t.near = &at
	sky, err := g.skyAt(ctx, tx, l, t.to, at)
	if err != nil {
		return err
	}
	isFirst, err := g.isFirstTest(ctx, tx, *t)
	if err != nil {
		return err
	}
	why, closed := string(sky), sim.ClosedBy(g.luck, sky)
	if closed == 0 && l.kind.Way.Airports[t.to].IsAlone {
		why, closed = sim.LonelyWait(g.luck, sky)
	}
	if closed > 0 && !isFirst { // the first one in a test game has enough to do with the fire
		t.hold, t.clears = &why, new(at.Add(g.clock.Real(closed)).Truncate(time.Millisecond))
		if t.legs != nil {
			g.cut(l, t, at)
			if err := g.freeSlots(ctx, tx, *t, at); err != nil {
				return err
			}
		}
	}
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil || t.hold == nil {
		return err
	}
	return g.crewWrites(ctx, tx, l, *t, *t.hold, at)
}

// clearsUp is when a plane can land after all. It needs a new place on the runway. A boat at the shallow place has
// found its place already, because everybody has known how long it stays.
func (g *Game) clearsUp(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	if t.isClear = true; t.legs != nil && l.kind.Air != nil {
		if err := g.nextLeg(ctx, tx, l, t, func(last tripLeg, taken sim.Taken) (tripLeg, []sim.Slot) {
			return g.goesOnFrom(l, *t, last, *t.clears, last.left(), *t.hold, taken)
		}); err != nil {
			return err
		}
	}
	return g.saveLineTrip(ctx, tx, l, t)
}

// landElsewhere is for a plane that cannot wait any longer.
func (g *Game) landElsewhere(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, at time.Time) error {
	l = l.on(*t)
	t.endsAt, t.why = new(l.fallback()), t.hold
	if t.legs != nil {
		if err := g.nextLeg(ctx, tx, l, t, func(last tripLeg, taken sim.Taken) (tripLeg, []sim.Slot) {
			return g.fliesTo(l, *t, last, l.fallback(), at, *t.hold, taken)
		}); err != nil {
			return err
		}
	}
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil {
		return err
	}
	return bookAll(ctx, tx, t.companyID, at, "line_emergency", about{carrier: &t.carrierID, what: *t.hold}, nil, entry{"lines", -l.kind.Air.LandElsewhere})
}
