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

type carrier struct {
	ID        int64
	CompanyID int64
	Line      string
	Number    int
	Model     string
	Stop      *string // nil on the way
	Busy      *time.Time

	Name      *string
	Sign      *string // nil only for a moment
	IsOwnSign bool
	Home      string
	Look      *sim.CarrierLook // nil for the usual one
	Bought    time.Time

	Meters    int64
	Worn      sim.Strain
	Checked   int64 // metres
	Washed    int64
	Tank      *int // nil without one
	Care      string
	CareBelow int
	CareUpTo  sim.Money
	Price     sim.Money // 0 for a leased one
	GoesOn    bool      // hired trucks went on by themselves the last time

	BeforeMeters int64 // its life before, 0 for a new one
	BeforeYears  int
	Defect       *defect // that the seller has left out, until the first repair

	InWorks bool // the own ones, until it is ready
}

const carrierRow = `c.id, c.company_id, c.line, c.number, c.model, c.stop, c.busy_until, c.name, c.sign, c.is_own_sign, c.home, c.look, c.bought_at, coalesce(c.meters, 0), json_build_object('meters', c.worn_meters, 'meterTonnes', c.worn_meter_tonnes), c.checked_meters, c.washed_meters, c.tank, c.care, c.care_below, c.care_up_to, c.price, c.goes_on, c.before_meters, c.before_years, c.defect, c.in_works`

// carrierTrip is one trip of a carrier, with what only the server knows.
type carrierTrip struct {
	id        int64
	carrierID int64
	companyID int64
	line      string
	model     string
	from, to  string // stops
	state     string
	departs   time.Time
	drive     time.Duration // real time for the whole way
	unload    time.Duration
	arrives   time.Time
	tonnes    float64
	cost      sim.Money

	strikes *time.Time // secret until asked is there
	asked   *time.Time
	until   *time.Time
	choice  *string
	goesOn  *time.Time

	endsAt  *string // where it lands, nil for the goal
	why     *string
	fuel    *int // kg
	wait    time.Duration
	near    *time.Time
	hold    *string    // the weather that keeps the goal closed
	clears  *time.Time // secret until isClear
	isClear bool

	mode  string
	stays []tripStay // that were known before

	needs      *int // energy for the way, nil for a trip from before
	bought     int
	energyCost sim.Money
	part       *string // that fails, secret until asked is there
	isWorn     bool    // it was worn already

	bringsOn bool // hired trucks fetch the loads at the goal by themselves

	atAnchor bool          // a boat rests in the nights
	stood    time.Duration // in those before the emergency

	legs []tripLeg // the time table, nil for a trip from before there was traffic

	cranes    [2]int // the levels of the own ones at the start and at the goal, when it was planned
	wayMeters int64  // of its line when it was planned. 0 is the length of today.
	keelCm    int    // that had to stay free below it then

	elsewhere *string // where it lands if it cannot land at its goal, nil for the alternate

	way   *string // of a ship: sheltered, or nil for the usual one
	storm *string // what its company has chosen for a storm, nil for all others

	trouble *string // the kind of its emergency, nil for that of its line. Secret until asked is there.
}

const carrierTripRow = `t.id, t.carrier_id, c.company_id, c.line, c.model, t.from_stop, t.to_stop, t.state, t.departs_at, t.drive_ms, t.unload_ms, t.arrives_at, t.tonnes, t.cost, t.strikes_at, t.asked_at, t.decide_until, t.choice, t.goes_on_at, t.ends_at, t.why, t.fuel_kg, t.wait_ms, t.near_at, t.hold_kind, t.clears_at, t.is_clear, t.needs, t.bought, t.energy_cost, t.part, t.is_worn, t.mode, t.stays, t.at_anchor, t.stood_ms, t.goes_on, t.legs, t.crane_from, t.crane_to, coalesce(t.way_meters, 0), t.keel_cm, t.elsewhere, t.way, t.storm, t.trouble`

func scanCarrierTrip(row pgx.CollectableRow) (t carrierTrip, err error) {
	var drive, unload, cost, wait, energy, stood int64
	err = row.Scan(&t.id, &t.carrierID, &t.companyID, &t.line, &t.model, &t.from, &t.to, &t.state, &t.departs, &drive, &unload, &t.arrives, &t.tonnes, &cost, &t.strikes, &t.asked, &t.until, &t.choice, &t.goesOn, &t.endsAt, &t.why, &t.fuel, &wait, &t.near, &t.hold, &t.clears, &t.isClear, &t.needs, &t.bought, &energy, &t.part, &t.isWorn, &t.mode, &t.stays, &t.atAnchor, &stood, &t.bringsOn, &t.legs, &t.cranes[0], &t.cranes[1], &t.wayMeters, &t.keelCm, &t.elsewhere, &t.way, &t.storm, &t.trouble)
	t.drive, t.unload, t.cost, t.wait = ms(drive), ms(unload), sim.Money(cost), ms(wait)
	t.energyCost, t.stood = sim.Money(energy), ms(stood)
	if len(t.legs) == 0 {
		t.legs = nil // as a trip from before
	}
	return t, err
}

// openTripOf returns the trip that a carrier has planned or is on. The caller has locked the lines
// of its company.
func openTripOf(ctx context.Context, q querier, carrierID int64) (carrierTrip, error) {
	return oneCarrierTrip(ctx, q, `t.carrier_id = $1 AND t.state IN ('planned', 'underway')`, carrierID)
}

func oneCarrierTrip(ctx context.Context, q querier, where string, id int64) (carrierTrip, error) {
	rows, err := q.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE `+where, id)
	if err != nil {
		return carrierTrip{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanCarrierTrip)
}

func readCarrier(ctx context.Context, q querier, companyID, id int64) (carrier, error) {
	rows, err := q.Query(ctx, `SELECT `+carrierRow+` FROM carrier c WHERE c.id = $1 AND c.company_id = $2 AND c.gone_at IS NULL`, id, companyID)
	if err != nil {
		return carrier{}, err
	}
	c, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[carrier])
	if errors.Is(err, pgx.ErrNoRows) {
		return c, fmt.Errorf("carrier: %w", ErrNotFound)
	}
	return c, err
}

// departures are the next ones that somebody can still plan. None for a line that leaves at any time.
func (g *Game) departures(k sim.LineKind, n int) (list []time.Time) {
	if k.Every == 0 {
		return nil
	}
	earliest := g.clock.Game(g.now()).Add(k.Closes)
	for at := earliest.UTC().Truncate(k.Every); len(list) < n; at = at.Add(k.Every) {
		if !at.Before(earliest) {
			list = append(list, g.clock.Epoch.Add(g.clock.Real(at.Sub(g.clock.Epoch))).Truncate(time.Millisecond))
		}
	}
	return list
}

const fuelReserve = 5 // a fifth more than the way needs, if the player chooses nothing

const (
	lineDepartures = 8              // that one can choose from
	lineAhead      = 48 * time.Hour // in game time, for a line that leaves at any time
)

// CarrierOrder is what a player wants a carrier to do.
type CarrierOrder struct {
	Loads      []int64 `json:"loads"`
	DepartsAt  *int64  `json:"departsAt"`  // null for as soon as everything is on board, only on a line without fixed times
	Fuel       *int    `json:"fuel"`       // in the tank at the departure, null for the least. Only for a plane or a boat.
	FuelKg     *int    `json:"fuelKg"`     // the same for a plane
	Mode       string  `json:"mode"`       // the slot, the height or the pace. Empty for the usual one.
	To         string  `json:"to"`         // only from a place beside the line, where both stops are possible
	GoOn       *bool   `json:"goOn"`       // hired trucks go on by themselves at the goal, null for as the last time
	IsArranged bool    `json:"isArranged"` // the loads of a plane stand in this order, from the front to the back. Otherwise they stand where they are best.
	Storm      string  `json:"storm"`      // only for a ship: wait, behind or slow. Empty for behind.
	AtAnchor   bool    `json:"atAnchor"`   // only for a boat: it rests in the nights instead of hiring a second crew
	ArrivesAt  *int64  `json:"arrivesAt"`  // what the player has seen. If others were quicker and it would be much later now, nothing happens.
}

// CarrierPlan is a trip as it would be. If it is not possible, it has the numbers that can be worked
// out anyway, and the first reason.
type CarrierPlan struct {
	Tonnes    float64     `json:"tonnes"` // of the loads and of what comes along for them
	Kmh       int         `json:"kmh"`
	Cost      sim.Money   `json:"cost"`
	PerLoad   *sim.Money  `json:"perLoad"` // the cost for each load, null without one
	DepartsAt int64       `json:"departsAt"`
	ArrivesAt int64       `json:"arrivesAt"` // the loads are in the store then, if nothing happens
	ComesAt   int64       `json:"comesAt"`   // at the goal, before the unloading
	Energy    *EnergyPlan `json:"energy"`
	Effects   EffectsView `json:"effects"` // of worn parts
	Late      []int64     `json:"late"`    // orders that cannot be in time any more
	Why       *string     `json:"why"`     // it is not possible, null if it is

	// Only for a plane, null for all others.
	Fuel    *FuelPlan   `json:"fuel"`
	Weight  *WeightPlan `json:"weight"`
	Weather *SkyPlan    `json:"weather"`

	Water *WaterPlan `json:"water"` // only for a boat
	Sea   *SeaPlan   `json:"sea"`   // only for a ship
	Way   WayPlan    `json:"way"`
	Risks []Risk     `json:"risks"`

	Crew *CrewPlan `json:"crew"`
	GoOn GoOnPlan  `json:"goOn"`

	Result *TripResult `json:"result"` // null without any load

	Wagons  []WagonPlan  `json:"wagons"`  // null for planes and boats
	Places  []int64      `json:"places"`  // the loads of a plane from the front to the back, null for all others
	Balance *BalancePlan `json:"balance"` // the same

	ClosedRunways []ClosedRunway `json:"closedRunways"` // those that matter for this flight
	Elsewhere     *string        `json:"elsewhere"`     // the stop where it lands if it cannot land at its goal. Null for all but planes.

	NextAt *int64 `json:"nextAt"` // if there is too much traffic, the next departure for which there is a place

	OwnCrane *OwnCrane `json:"ownCrane"` // null if there is none on this trip

	cranes [2]int      // the levels of the own ones at both ends, 0 for none
	store  energyStore // the own one at the start, empty for none
	taken  sim.Taken   // what others have
	slots  []sim.Slot  // what this trip needs
	stand  int         // where a plane stands now
	isFull bool
	Bonus  sim.Money `json:"bonus"` // what customers pay more for these loads, because an old one brings them

	chance  float64 // of an emergency
	hasWorn bool    // a part that can fail
	problem error
	line    line
	from    string
	to      string
	drive   time.Duration
	unload  time.Duration
	wait    time.Duration
	stays   []tripStay
	startCm int // the water at the departure

	sea    sea // only for a ship
	kmh    float64
	pace   sim.Pace
	storms []sim.SeaStand

	atAnchor bool
	loads    []lineLoad // in the order of the player
	departs  time.Time
	arrives  time.Time
}

// planOne works a trip out and changes nothing. An error is only for a question without any
// sense. Everything else that is in the way is in the plan.
func (g *Game) planOne(ctx context.Context, q querier, companyID, carrierID int64, order CarrierOrder) (p CarrierPlan, err error) {
	ids := order.Loads
	if err := checkLoads(ids); err != nil {
		return p, err
	}
	if ids == nil {
		ids = []int64{}
	}
	c, err := readCarrier(ctx, q, companyID, carrierID)
	if err != nil {
		return p, err
	}
	if p.line, err = g.lineFor(c.Line, c.Model); err != nil {
		return p, err
	}
	kind := p.line.kind
	wish := order.Fuel
	if wish == nil {
		wish = order.FuelKg
	}
	if order.AtAnchor && kind.Water == nil {
		return p, Invalid("only a boat can lie at anchor")
	}
	if order.Storm != "" && kind.Sea == nil {
		return p, Invalid("only a ship can choose what to do in a storm")
	}
	if wish != nil && kind.Machine.Energy.Tank == 0 {
		return p, Invalid("this one has no tank")
	}
	machine, err := conditionOf(ctx, q, kind, c)
	if err != nil {
		return p, err
	}
	mode, ok := kind.Way.Mode(order.Mode)
	if !ok {
		return p, Invalid("choose one of the three ways to go from the list")
	}
	p.Way, p.atAnchor, p.ClosedRunways = WayPlan{Mode: mode.ID, Stays: []StayView{}}, order.AtAnchor, []ClosedRunway{}
	worn := machine.effects
	p.chance, p.Effects, p.hasWorn = kind.Machine.ChanceOf(worn), effectsView(kind, worn), machine.canFail()
	p.unload = time.Duration(float64(g.clock.Real(kind.Unload)) * (1 + worn.Stop)).Truncate(time.Millisecond)
	less := kind.Carries() * worn.Weight
	hinder := func(why error) {
		if p.problem == nil {
			p.problem = why
		}
	}
	if _, err := openTripOf(ctx, q, c.ID); err == nil || c.Stop == nil {
		hinder(ErrCarrierBusy)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return p, err
	}
	p.from = p.line.stops[0]
	if c.Stop != nil {
		p.from = *c.Stop
	}
	if kind.Air != nil {
		stands, err := standsOf(ctx, q, companyID, p.line)
		if err != nil {
			return p, err
		}
		p.stand = stands[c.ID]
	}
	if p.to = p.line.other(p.from); !slices.Contains(p.line.stops[:], p.from) {
		if p.to = order.To; !slices.Contains(p.line.stops[:], p.to) {
			return p, Invalid("choose to which of the two stops it goes")
		}
	}

	// An own crane is quicker, and nobody else is at its place.
	if p.cranes, err = g.cranesOf(ctx, q, companyID, c.Line, p.from, p.to); err != nil {
		return p, err
	}
	// Only for this trip: where all others are follows from the time of the line.
	kind.Closes, p.unload = kind.Sooner(kind.Closes, p.cranes[0]), kind.Sooner(p.unload, p.cranes[1]).Truncate(time.Millisecond)
	p.OwnCrane = ownCrane(p.cranes)
	if s, isAwake, err := g.storeAt(ctx, q, companyID, p.line, p.from); err != nil {
		return p, err
	} else if isAwake {
		p.store = s
	}

	// When it leaves. Loads that still come can have their place already.
	now := g.now()
	soonest := now.Add(g.clock.Real(kind.Closes)).Truncate(time.Millisecond)
	switch {
	case order.DepartsAt != nil:
		p.departs = time.UnixMilli(*order.DepartsAt)
		if kind.Every > 0 {
			if list := g.departures(kind, lineDepartures); !slices.ContainsFunc(list, p.departs.Equal) {
				hinder(ErrDeparted)
				// The numbers are for a moment near by, because the calendar does not know all others.
				if last := list[len(list)-1]; p.departs.After(last) {
					p.departs = last
				} else if p.departs.Before(now) {
					p.departs = now
				}
			}
		} else if last := now.Add(g.clock.Real(lineAhead)).Truncate(time.Millisecond); p.departs.Before(soonest) { // the numbers are for the nearest possible moment
			hinder(ErrDeparted)
			p.departs = soonest
		} else if p.departs.After(last) {
			hinder(Invalid("nobody knows the weather so far ahead, so choose an earlier departure"))
			p.departs = last
		}
	case kind.Every > 0:
		return p, Invalid("choose a departure")
	default:
		var last *time.Time
		if err := q.QueryRow(ctx, `SELECT max(coalesce(l.arrives_at, t.arrives_at)) FROM line_load l LEFT JOIN trip t ON t.freight_id = l.freight_id AND t.state = 'active' WHERE l.id = ANY ($1) AND l.state IN ('customer', 'hired')
				AND EXISTS (SELECT FROM line_order o WHERE o.id = l.order_id AND o.company_id = $2)`, ids, companyID).Scan(&last); err != nil {
			return p, err
		}
		if p.departs = soonest; last != nil && last.Add(g.clock.Real(kind.Closes)).After(soonest) {
			p.departs = last.Add(g.clock.Real(kind.Closes) + time.Millisecond).Truncate(time.Millisecond)
		}
	}
	if c.Busy != nil && p.departs.Before(*c.Busy) {
		if order.DepartsAt != nil {
			hinder(Invalid("it is being repaired until then, so choose a later departure"))
		} else {
			p.departs = *c.Busy
		}
	}

	if kind.Sea != nil {
		m := kind.Usual()
		if err := g.planStorm(ctx, q, &p, order, float64(m.Fast+m.Slow)/2*mode.Speed*(1-worn.Slower)); err != nil {
			return p, err
		}
	}

	// Loads of others count as if they did not exist.
	closes := p.departs.Add(-g.clock.Real(kind.Closes))
	rows, err := q.Query(ctx, `SELECT `+lineOrderRow+`, x.loads, x.waiting, x.coming, x.gone
		FROM line_order o CROSS JOIN LATERAL (SELECT array_agg(l.id) AS loads,
				count(*) FILTER (WHERE l.trip_id IS NULL AND l.state = 'customer' AND f.company_id IS NULL) AS waiting,
				count(*) FILTER (WHERE l.trip_id IS NULL AND (l.state = 'hired' AND l.arrives_at > $4 OR l.state = 'customer' AND f.company_id IS NOT NULL AND (t.arrives_at IS NULL OR t.arrives_at > $4))) AS coming,
				count(*) FILTER (WHERE l.trip_id IS NOT NULL OR l.state NOT IN ('customer', 'hired', 'stored') OR coalesce(l.stop, o.from_stop) <> $5) AS gone
			FROM line_load l LEFT JOIN freight f ON f.id = l.freight_id LEFT JOIN trip t ON t.freight_id = f.id AND t.state = 'active' WHERE l.order_id = o.id AND l.id = ANY ($1)) x
		WHERE o.company_id = $2 AND o.line = $3 AND o.id IN (SELECT order_id FROM line_load WHERE id = ANY ($1)) ORDER BY o.id`, ids, companyID, c.Line, closes, p.from)
	if err != nil {
		return p, err
	}
	type part struct {
		lineOrder
		Loads   []int64
		Waiting int // at the customer, without a truck
		Coming  int // on a truck, but too late
		Gone    int
	}
	parts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[part])
	if err != nil {
		return p, err
	}
	var tonnes []float64
	var known []int64
	weighs, wagons := map[int64]float64{}, map[sim.WagonKind]int{}
	waiting, coming, gone := 0, 0, 0
	for _, o := range parts {
		known = append(known, o.Loads...)
		for _, id := range o.Loads {
			tonnes, weighs[id] = append(tonnes, o.Tonnes), o.Tonnes
		}
		wagons[sim.WagonFor(sim.CargoByID(o.Cargo))] += len(o.Loads)
		if o.State != "taken" || o.ToStop != p.to {
			gone += len(o.Loads)
			continue
		}
		waiting, coming, gone = waiting+o.Waiting, coming+o.Coming, gone+o.Gone
	}
	gone += len(ids) - len(known)
	count := func(n int, one, many string) {
		if n == 1 {
			hinder(Invalid("one of these loads " + one))
		} else if n > 1 {
			hinder(Invalid(fmt.Sprintf("%d of these loads %s", n, many)))
		}
	}
	count(gone, "is gone", "are gone")
	count(waiting, "still waits at the customer, so send a "+kind.Vehicle.ID+" first", "still wait at the customer, so send a "+kind.Vehicle.ID+" first")
	count(coming, "is still on its way and comes too late for this departure", "are still on their way and come too late for this departure")
	if p.loads, err = readLineLoads(ctx, q, `l.id = ANY ($1)`, known); err != nil {
		return p, err
	}
	slices.SortFunc(p.loads, func(a, b lineLoad) int { return slices.Index(ids, a.ID) - slices.Index(ids, b.ID) })
	m, _ := kind.Model(c.Model)
	if len(ids) > m.MaxLoads {
		hinder(Invalid(fmt.Sprintf("this one takes at most %d loads", m.MaxLoads)))
	}
	p.Tonnes, p.Cost = math.Round(m.Weight(tonnes)*100)/100, p.Cost+kind.Cost(p.line.way.Meters, len(known))
	if p.Wagons, err = wagonsFor(ctx, q, companyID, p.line, p.from, wagons); err != nil {
		return p, err
	}
	for _, w := range p.Wagons {
		p.Cost -= w.Saves
	}
	tips := p.arrange(kind, m, weighs, order.IsArranged)
	speed := m.Speed(p.Tonnes) * (1 - worn.Slower)
	game := time.Duration(float64(p.line.way.Meters) / 1000 / speed * float64(time.Hour))
	switch {
	case kind.Air != nil: // see planFlight
	case p.Tonnes > m.MaxTonnes:
		hinder(Invalid(fmt.Sprintf("this is %.0f tonnes, and it can take %.0f", p.Tonnes, m.MaxTonnes)))
	case p.Tonnes > m.MaxTonnes-less:
		hinder(Invalid(fmt.Sprintf("with its worn parts, it can only take %.0f tonnes, and this is %.0f", m.MaxTonnes-less, p.Tonnes)))
	}
	// How long it moves without the habits of anybody.
	var water river
	usual, flown := game, sim.Flown{}
	if kind.Air != nil {
		if err := g.planRunwaysOf(ctx, q, &p); err != nil {
			return p, err
		}
		air, views, err := g.airAlong(ctx, q, &p)
		if err != nil {
			return p, err
		}
		flown = kind.Air.Fly(air, mode.High, course(p.line.position(p.from), p.line.position(p.to)))
		p.Way.Air, p.Way.Wind, p.Way.StormMs = views, new(int(math.Round(flown.Wind))), g.clock.Real(flown.Storms).Milliseconds()
		if price := flown.Price(*kind.Air); price > 0 {
			p.Way.Ice = &IcePlan{int64(math.Round(flown.Meters)), price}
			p.Cost += price
		}
		usual = mode.Climbs + flown.Takes(*kind.Air, p.meters())
	} else if kind.Water != nil {
		if water, err = g.riverOn(ctx, q, p.line, g.clock.Day(now)); err != nil {
			return p, err
		}
		sky, err := g.outlook(ctx, q, p.line, p.from, p.departs)
		if err != nil {
			return p, err
		}
		share, why := sim.RiverSlower(sky.Kind)
		if why != "" {
			p.Way.Slower = &why
		}
		speed, game = g.planWater(water, &p, mode.Speed*share*(1-worn.Slower), hinder)
		usual = game
	}
	quick := 1.0 // how many times as fast it goes in a test game
	if kind.Sea != nil {
		usual = g.planSea(&p, speed*mode.Speed)
		if g.isLineTest {
			quick = quickTestBoats
		}
		game = usual
		speed = float64(p.line.way.Meters) / 1000 / usual.Hours() / quick
	}
	// Who goes along follows from the hours, and they have all stops in them that are known.
	var cargo []string
	for _, o := range parts {
		cargo = append(cargo, o.Cargo)
	}
	stops, err := g.staysOn(ctx, q, &p, mode, usual, cargo)
	if err != nil {
		return p, err
	}
	flies := usual
	usual += g.gameTime(carrierTrip{stays: stops}.stands())
	if g.isLineTest && (kind.Water != nil || kind.Sea != nil) {
		usual *= quickTestBoats
	}
	if p.Crew, err = g.planCrew(ctx, q, p.line, c.ID, p.departs, usual, order.AtAnchor); err != nil {
		return p, err
	}
	if kind.Air != nil {
		// The circles before the landing need fuel, and whether there are any follows from the minute.
		if stops, err = g.staysOn(ctx, q, &p, mode, time.Duration(float64(flies)*p.Crew.factors.Time), cargo); err != nil {
			return p, err
		}
		game = g.planFlight(&p, c, mode, flown, g.gameTime(circles(stops)), wish, less, (1+worn.Energy)*p.Crew.factors.Energy*(1+tips), hinder)
	} else {
		e, hours := kind.Machine.Energy, time.Duration(float64(p.line.way.Meters)/1000/speed*float64(time.Hour))
		needs := e.Needs(p.line.way.Meters, p.Tonnes, hours, (1+worn.Energy)*p.Crew.factors.Energy*mode.Energy)
		g.planEnergy(&p, c, needs, min(needs+needs/fuelReserve, e.Tank), e.Tank, wish, hinder)
	}
	game = p.withCrew(game)
	p.Cost += mode.Price
	stands, err := g.planStays(ctx, q, &p, mode, game, cargo)
	if err != nil {
		return p, err
	}
	if p.isFull {
		next, err := g.nextPlace(ctx, q, p, mode, game, cargo)
		if err != nil {
			return p, err
		}
		if next != nil && order.DepartsAt == nil {
			order.DepartsAt = next
			return g.planOne(ctx, q, companyID, carrierID, order)
		}
		p.NextAt = next
		if kind.Air != nil && g.closedNow().at(p.from, p.departs) != nil && len(runwaysAt(p.from)) < 2 {
			hinder(Invalid("the only runway there is closed at that time, so choose a later departure"))
		}
		hinder(ErrLineFull)
	}
	p.drive = max(g.clock.Real(game).Truncate(time.Millisecond), time.Millisecond) + stands
	if g.isNightAt(p.line, p.from, p.departs) || g.isNightAt(p.line, p.to, p.departs.Add(p.drive)) {
		p.Way.NightFee = kind.Air.NightFee
		p.Cost += p.Way.NightFee
	}
	p.arrives = g.afterMoving(order.AtAnchor, p.departs, p.drive).Add(p.unload)
	p.Crew.AtAnchorMs = (p.arrives.Sub(p.departs) - p.drive - p.unload).Milliseconds()
	p.Kmh = int(math.Round(speed))
	if n := sim.Money(len(known)); n > 0 {
		p.PerLoad = new((p.Cost + n/2) / n)
	}
	p.DepartsAt, p.ArrivesAt, p.ComesAt, p.Late = p.departs.UnixMilli(), p.arrives.UnixMilli(), p.arrives.Add(-p.unload).UnixMilli(), []int64{}
	p.GoOn = GoOnPlan{IsOn: c.GoesOn, Loads: len(known)}
	if order.GoOn != nil {
		p.GoOn.IsOn = *order.GoOn
	}
	own, err := g.officesOf(ctx, q, companyID)
	if err != nil {
		return p, err
	}
	var orders []lineOrder                  // of each load
	var pays, lateCosts, latePays sim.Money // what these loads bring, see TripResult
	for _, o := range parts {
		for range o.Loads {
			orders = append(orders, o.lineOrder)
		}
		price, takes, _, _ := g.hireFor(own, o.lineOrder, lastLeg)
		p.GoOn.Price += price * sim.Money(len(o.Loads))
		// What these loads bring: a share of the order, less what being late takes away, and more if an old one
		// carries them. That is worked out from the lowered pay, as at the end.
		share := func(pay sim.Money) (sum, bonus sim.Money) {
			if kind.Usual().IsOld {
				bonus = sim.OldBonus(pay, o.lineOrder.Loads, len(o.Loads))
			}
			return pay * sim.Money(len(o.Loads)) / sim.Money(o.lineOrder.Loads), bonus
		}
		full, more := share(o.Pay)
		left, bonus := share(sim.Payment(o.Pay, lateness(g.clock, p.arrives.Add(takes), o.DueAt)))
		pays, p.Bonus = pays+left, p.Bonus+bonus
		if costs := full + more - left - bonus; costs > 0 {
			lateCosts, latePays = lateCosts+costs, latePays+left+bonus
		}
		if p.arrives.Add(takes).After(o.DueAt) {
			p.Late = append(p.Late, o.ID)
		}
	}
	if p.Result = p.result(kind, pays, tonnes); p.Result != nil {
		p.Result.LateCosts, p.Result.LatePays = lateCosts, latePays
	}
	if kind.Air != nil {
		if err := g.addRisks(ctx, q, &p, orders, hinder); err != nil {
			return p, err
		}
	} else if kind.Water != nil {
		g.addWaterRisks(water, &p)
	} else if kind.Sea != nil {
		g.addSeaRisks(&p)
	} else {
		p.Risks = []Risk{g.standingRisk(&p)}
	}
	if owes, err := debtOf(ctx, q, c.ID); err != nil {
		return p, err
	} else if owes != nil && owes.Waits() {
		hinder(Invalid(fmt.Sprintf("%d payments for it are late, so pay one of them first", owes.Missed)))
	}
	if cash, err := balance(ctx, q, companyID); err != nil {
		return p, err
	} else if cash < p.Cost {
		hinder(ErrTooExpensive)
	}
	if p.problem != nil {
		p.Why = new(p.problem.Error())
	}
	return p, nil
}

// arrange lets the loads of a plane stand where they are best, if the player has not decided it. It returns
// how much more fuel their places cost, as a share.
func (p *CarrierPlan) arrange(kind sim.LineKind, m sim.CarrierModel, weighs map[int64]float64, isArranged bool) float64 {
	if kind.Air == nil {
		return 0
	}
	weights := func() (list []float64) {
		for _, l := range p.loads {
			list = append(list, weighs[l.ID])
		}
		return list
	}
	now := sim.BalanceOf(weights(), m.MaxLoads, kind.Carries())
	if !isArranged && now.More > 0 {
		old := slices.Clone(p.loads)
		for i, x := range sim.BestPlaces(weights()) {
			p.loads[i] = old[x]
		}
		now = sim.BalanceOf(weights(), m.MaxLoads, kind.Carries())
	}
	p.Places = []int64{}
	for _, l := range p.loads {
		p.Places = append(p.Places, l.ID)
	}
	p.Balance = &BalancePlan{int(math.Round(100 * now.Shift)), int(math.Ceil(100*now.More - 1e-9))}
	return now.More
}

// TripResult is what a trip leaves to the company, so that nobody loses money without knowing it. The trucks
// that have brought the loads are not in it, because that money is gone already.
type TripResult struct {
	Earns     sim.Money `json:"earns"`     // less than 0 for a loss. With hired trucks at the goal, the wear, and its energy also if that is in the tank already
	Wear      sim.Money `json:"wear"`      // a part of that, for the care of its parts later
	MoreLoads *int      `json:"moreLoads"` // so many more loads like these, and it loses nothing. Null if that is not possible, or not necessary

	LateCosts sim.Money `json:"lateCosts"` // what the customers take off because of the delay in this plan, 0 if nothing is late
	LatePays  sim.Money `json:"latePays"`  // what the loads of the late orders still bring, 0 if nothing is late
}

// result works that out at the end of a plan.
func (p CarrierPlan) result(kind sim.LineKind, pays sim.Money, tonnes []float64) *TripResult {
	n := len(tonnes)
	if n == 0 {
		return nil
	}
	e, meters := p.Energy, p.line.way.Meters
	r := &TripResult{Wear: sim.Money(float64(kind.Machine.PerKm)*kind.Machine.Wears(meters)/1000) / sim.Euro * sim.Euro}
	r.Earns = pays + p.Bonus - p.GoOn.Price - r.Wear - (p.Cost - e.Price + e.costs(kind.Machine.Energy, e.Needs))
	if r.Earns >= 0 {
		return r
	}
	m := kind.Usual()
	// One more load like these on average, which also costs something on the way.
	one := (pays+p.Bonus-p.GoOn.Price)/sim.Money(n) - (kind.Cost(meters, n+10)-kind.Cost(meters, n))/10
	if one <= 0 {
		return r
	}
	more := int((-r.Earns + one - 1) / one)
	room := m.MaxTonnes - p.Tonnes
	if p.Weight != nil {
		room = p.Weight.Most - p.Weight.Tonnes
	} else if p.Water != nil {
		room = p.Water.RoomTonnes
	}
	if n+more <= m.MaxLoads && p.Tonnes/float64(n)*float64(more) <= room {
		r.MoreLoads = &more
	}
	return r
}

// QuoteCarrier previews a trip.
func (g *Game) QuoteCarrier(ctx context.Context, companyID, carrierID int64, o CarrierOrder) (p CarrierPlan, err error) {
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) (err error) {
		p, err = g.planCarrier(ctx, tx, companyID, carrierID, o)
		return err
	})
	return p, err
}

// PlanCarrierTrip puts loads from the store on a carrier, which leaves with them at a departure. The
// trip is paid now. It returns its id.
func (g *Game) PlanCarrierTrip(ctx context.Context, companyID, carrierID int64, o CarrierOrder, price sim.Money, key string) (int64, error) {
	return g.onLines(ctx, companyID, key, map[string]any{"do": "plan carrier", "carrier": carrierID, "order": o, "price": price}, func(tx pgx.Tx) (id int64, err error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.line(c.Line)
		if err != nil {
			return 0, err
		}
		if err := lockTraffic(ctx, tx, l); err != nil {
			return 0, err
		}
		p, err := g.planOne(ctx, tx, companyID, carrierID, o)
		if err != nil {
			return 0, err
		}
		if o.ArrivesAt != nil && p.arrives.After(time.UnixMilli(*o.ArrivesAt).Add(g.clock.Real(planIsLater))) {
			return 0, ErrNewPlan // somebody else has its place now
		}
		if p.problem != nil {
			return 0, p.problem
		}
		if p.Cost != price {
			return 0, ErrOtherPrice
		}
		var fuel *int
		if p.Fuel != nil {
			fuel = &p.Fuel.Kg
		}
		if err := tx.QueryRow(ctx, `INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, fuel_kg, wait_ms, needs, bought, energy_cost, mode, stays, at_anchor, goes_on, legs, crane_from, crane_to, way_meters, keel_cm, elsewhere, way, storm)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, nullif($24, ''), nullif($25, ''), nullif($26, '')) RETURNING id`, carrierID, p.from, p.to, p.departs, p.drive.Milliseconds(), p.unload.Milliseconds(), p.arrives, p.Tonnes, int64(p.Cost), fuel, p.wait.Milliseconds(), p.Energy.Needs, p.Energy.Buys, int64(p.Energy.Price), p.Way.Mode, listed(p.stays), o.AtAnchor, p.GoOn.IsOn, []tripLeg{g.firstLeg(p)}, p.cranes[0], p.cranes[1], p.line.way.Meters, p.line.keelCm(), p.line.elsewhere, p.wayID(), p.stormID()).Scan(&id); err != nil {
			return 0, err
		}
		if err := keepSlots(ctx, tx, p.line, id, p.from, p.slots); err != nil {
			return 0, err
		}
		if err := g.takeEnergy(ctx, tx, companyID, id, p); err != nil {
			return 0, err
		}
		if err := takeWagons(ctx, tx, companyID, p.line, p.from, id, p.Wagons); err != nil {
			return 0, err
		}
		if err := p.Crew.store(ctx, tx, id); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE carrier SET tank = tank + $2, goes_on = $3 WHERE id = $1`, carrierID, p.Energy.Buys, p.GoOn.IsOn); err != nil {
			return 0, err
		}
		for i, l := range p.loads {
			// Those that are still on their way only get their place.
			if _, err := tx.Exec(ctx, `UPDATE line_load SET state = CASE WHEN state = 'stored' THEN 'aboard' ELSE state END, trip_id = $2, place = $3, waits_for = NULL WHERE id = $1`, l.ID, id, i); err != nil {
				return 0, err
			}
		}
		if err := schedule(ctx, tx, p.departs, lineStep, lineStepPayload{id, stepDeparts, p.departs.UnixMilli()}); err != nil {
			return 0, err
		}
		return id, g.spendOn(ctx, tx, companyID, "line_trip", about{carrier: &carrierID, what: fmt.Sprintf("%d loads", len(o.Loads))}, entry{"lines", p.Energy.Price - p.Cost}, entry{"fuel", -p.Energy.Price})
	})
}

// CancelCarrierTrip takes the plan of a trip back before it has left, and all of its money.
func (g *Game) CancelCarrierTrip(ctx context.Context, companyID, carrierID int64, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "cancel carrier", "carrier": carrierID}, func(tx pgx.Tx) (int64, error) {
		if _, err := readCarrier(ctx, tx, companyID, carrierID); err != nil {
			return 0, err
		}
		t, err := openTripOf(ctx, tx, carrierID)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && (t.state != "planned" || !g.now().Before(t.departs)) {
			return 0, ErrDeparted
		} else if err != nil {
			return 0, err
		}
		l, err := g.line(t.line)
		if err != nil {
			return 0, err
		}
		if err := lockTraffic(ctx, tx, l); err != nil {
			return 0, err
		}
		return 0, g.endPlan(ctx, tx, t, g.now(), nil)
	})
	return err
}

// endPlan is for a trip that never leaves. Its loads are where they were, and the money and the places come back.
func (g *Game) endPlan(ctx context.Context, tx pgx.Tx, t carrierTrip, at time.Time, why *string) error {
	if err := dropSlots(ctx, tx, t.id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET state = 'cancelled', why = $2 WHERE id = $1`, t.id, why); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE line_load SET state = CASE WHEN state = 'aboard' THEN 'stored' ELSE state END, trip_id = NULL, place = NULL WHERE trip_id = $1`, t.id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier SET tank = CASE WHEN tank IS NOT NULL THEN greatest(tank - $2, 0) END WHERE id = $1`, t.carrierID, t.bought); err != nil {
		return err
	}
	if err := leaveWagons(ctx, tx, t.id, t.from); err != nil {
		return err
	}
	if err := g.returnEnergy(ctx, tx, t); err != nil {
		return err
	}
	return bookAll(ctx, tx, t.companyID, at, "line_trip_back", about{carrier: &t.carrierID}, nil, entry{"lines", t.cost - t.energyCost}, entry{"fuel", t.energyCost})
}

type lineStepPayload struct {
	TripID int64  `json:"tripId"`
	What   string `json:"what"`
	At     int64  `json:"at"` // when it is due, so that an event counts only once
}

const (
	stepDeparts = "departs"
	stepStrikes = "strikes" // the emergency
	stepDecides = "decides" // nobody has chosen in time
	stepNears   = "nears"   // a plane sees the weather at its goal, or a boat comes to the shallow place
	stepClears  = "clears"  // and can go on
	stepLeaves  = "leaves"  // or has to land elsewhere
	stepArrives = "arrives"
)

func (t carrierTrip) asks() bool  { return t.asked != nil && t.choice == nil }
func (t carrierTrip) holds() bool { return t.hold != nil && !t.isClear && t.endsAt == nil }

// nextLineStep plans what is due next on a trip.
func (g *Game) nextLineStep(ctx context.Context, tx pgx.Tx, l line, t carrierTrip) error {
	what, at := stepArrives, t.arrives
	x := g.timeTable(l, t)
	sees := (l.kind.Air != nil || l.kind.Water != nil) && t.near == nil && t.endsAt == nil || l.kind.Sea != nil && !x.near.IsZero()
	switch {
	case t.state == "planned":
		what, at = stepDeparts, t.departs
	case t.strikes != nil && t.asked == nil && !(sees && x.near.Before(*t.strikes)) && !t.holds():
		what, at = stepStrikes, *t.strikes
	case t.asks():
		what, at = stepDecides, *t.until
	case sees:
		what, at = stepNears, x.near
	case t.holds() && t.clears.After(x.until):
		what, at = stepLeaves, x.until
	case t.holds():
		what, at = stepClears, *t.clears
	}
	return schedule(ctx, tx, at, lineStep, lineStepPayload{t.id, what, at.UnixMilli()})
}

// stepOnLine does what is due on a trip. It counts from the moment that was planned, and not from
// when the server got to it. It returns the company, or 0 if the step has counted already.
func (g *Game) stepOnLine(ctx context.Context, tx pgx.Tx, p lineStepPayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT c.company_id FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE t.id = $1`, p.TripID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("trip %d of a carrier: %w", p.TripID, err)
	}
	if p.What == stepArrives { // a rule can spend money then, and nobody may count on the same money
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return 0, err
		}
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	t, err := oneCarrierTrip(ctx, tx, `t.id = $1`, p.TripID)
	if err != nil {
		return 0, err
	}
	if err := g.noticesOpening(ctx, t.line); err != nil {
		return 0, err
	}
	l, err := g.lineOn(t)
	if err != nil {
		return 0, nil // it goes on when the line is there again, see openLines
	}
	if err := lockTraffic(ctx, tx, l); err != nil {
		return 0, err
	}
	if l.kind.Air != nil { // which runway it uses decides how far it really flies
		if _, err := g.readRunways(ctx, tx); err != nil {
			return 0, err
		}
	}
	is := func(at *time.Time) bool { return at != nil && at.UnixMilli() == p.At }
	x, underway := g.timeTable(l, t), t.state == "underway"
	switch {
	case p.What == stepDeparts && t.state == "planned" && is(&t.departs):
		err = g.departCarrier(ctx, tx, l, &t)
	case p.What == stepStrikes && underway && t.asked == nil && is(t.strikes):
		err = g.askCarrier(ctx, tx, l, &t)
	case p.What == stepDecides && underway && t.asks() && is(t.until):
		err = g.decideCarrier(ctx, tx, l, &t, l.safe(t), *t.until)
	case p.What == stepNears && underway && !t.asks() && (t.near == nil || l.kind.Sea != nil) && t.endsAt == nil && is(&x.near):
		if l.kind.Sea != nil {
			err = g.lookAtSea(ctx, tx, l, &t, x.near)
		} else if l.kind.Water != nil {
			err = g.crossShallow(ctx, tx, l, &t, x.near)
		} else {
			err = g.nearCarrier(ctx, tx, l, &t, x.near)
		}
	case p.What == stepClears && underway && t.holds() && is(t.clears):
		err = g.clearsUp(ctx, tx, l, &t)
	case p.What == stepLeaves && underway && t.holds() && is(&x.until):
		err = g.landElsewhere(ctx, tx, l, &t, x.until)
	case p.What == stepArrives && underway && !t.asks() && !t.holds() && is(&t.arrives):
		return companyID, g.arriveCarrier(ctx, tx, l, t)
	default:
		return 0, nil
	}
	if err != nil || t.state == "cancelled" {
		return companyID, err
	}
	return companyID, g.nextLineStep(ctx, tx, l, t)
}

// saveLineTrip stores what has changed on the way.
func (g *Game) saveLineTrip(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	t.arrives = g.timeTable(l, *t).arrives
	_, err := tx.Exec(ctx, `UPDATE carrier_trip SET state = $2, arrives_at = $3, strikes_at = $4, asked_at = $5, decide_until = $6, choice = $7, goes_on_at = $8, ends_at = $9, why = $10, near_at = $11, hold_kind = $12, clears_at = $13, is_clear = $14, part = $15, is_worn = $16, legs = $17, trouble = $18 WHERE id = $1`,
		t.id, t.state, t.arrives, t.strikes, t.asked, t.until, t.choice, t.goesOn, t.endsAt, t.why, t.near, t.hold, t.clears, t.isClear, t.part, t.isWorn, t.legs, t.trouble)
	return err
}

// isFirstTest reports whether this is the first trip of a company on a line in a test game.
func (g *Game) isFirstTest(ctx context.Context, tx pgx.Tx, t carrierTrip) (is bool, err error) {
	if g.isLineTest {
		err = tx.QueryRow(ctx, `SELECT NOT EXISTS (SELECT FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.company_id = $1 AND c.line = $2 AND t.state IN ('underway', 'done') AND t.id <> $3)`, t.companyID, t.line, t.id).Scan(&is)
	}
	return is, err
}

// departCarrier leaves with the loads that are there. Those that are still on their way stay behind and
// can go with another trip. The trip costs the same and goes as it was planned.
func (g *Game) departCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	if l.kind.Air != nil {
		if sky, err := g.skyAt(ctx, tx, l, t.from, t.departs); err != nil {
			return err
		} else if sky == sim.Storm {
			t.state = "cancelled"
			return g.endPlan(ctx, tx, *t, t.departs, new("stormAtStart"))
		}
	}
	if l.kind.Water != nil {
		if _, _, is, err := g.tooMuch(ctx, tx, l, *t, t.departs); err != nil {
			return err
		} else if is {
			t.state = "cancelled"
			return g.endPlan(ctx, tx, *t, t.departs, new("lowWaterAtStart"))
		}
	}
	isFirst, err := g.isFirstTest(ctx, tx, *t)
	if err != nil {
		return err
	}
	c, err := readCarrier(ctx, tx, t.companyID, t.carrierID)
	if err != nil {
		return err
	}
	machine, err := conditionOf(ctx, tx, l.kind, c)
	if err != nil {
		return err
	}
	if part, does := l.kind.Emergency.Strikes(g.luck, l.kind.Machine.ChanceOf(machine.effects), isFirst); does {
		failed := l.kind.Machine.Fails(g.luck, machine.effects)
		t.part, t.isWorn = &failed.ID, machine.isWorn(failed.ID)
		t.strikes = new(g.afterMoving(t.atAnchor, t.departs, time.Duration(part*float64(t.drive))).Truncate(time.Millisecond))
	}
	if _, err := tx.Exec(ctx, `UPDATE line_load SET trip_id = NULL, place = NULL WHERE trip_id = $1 AND state <> 'aboard'`, t.id); err != nil {
		return err
	}
	if l.kind.Sea != nil && t.strikes == nil {
		if err := g.mayLoosen(ctx, tx, l, t); err != nil {
			return err
		}
		if t.strikes == nil {
			g.mayFallIll(t)
		}
	}
	t.state = "underway"
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil {
		return err
	}
	if _, err = tx.Exec(ctx, `UPDATE carrier SET stop = NULL, busy_until = NULL WHERE id = $1`, t.carrierID); err != nil {
		return err
	}
	return g.planCrewNews(ctx, tx, l, *t, t.departs)
}

// askCarrier begins the emergency. As long as nobody has chosen, the arrival counts with the safe
// choice at the last moment.
func (g *Game) askCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	t.asked, t.until = t.strikes, new(t.strikes.Add(g.asksFor(l.kind.Emergency)).Truncate(time.Millisecond))
	if t.legs != nil {
		g.cut(l, t, *t.asked)
		if err := g.freeSlots(ctx, tx, *t, *t.asked); err != nil {
			return err
		}
	} else if t.atAnchor {
		t.stood = g.nightsBefore(*t)
		if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET stood_ms = $2 WHERE id = $1`, t.id, t.stood.Milliseconds()); err != nil {
			return err
		}
	}
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil {
		return err
	}
	return g.crewWrites(ctx, tx, l, *t, l.kind.Emergency.Kind, *t.asked)
}

func (g *Game) decideCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, c sim.LineChoice, at time.Time) error {
	t.choice, t.goesOn = &c.ID, new(at.Add(g.clock.Real(c.Takes)).Truncate(time.Millisecond))
	if c.Ends != sim.AtGoal {
		t.endsAt, t.why = new(l.end(*t, c.Ends)), &l.kind.Emergency.Kind
	}
	if t.legs != nil {
		var s sim.Sailed
		if l.kind.Sea != nil { // it goes on through the weather that people know of now
			last := t.legs[len(t.legs)-1]
			if c.Slow > 0 {
				last.Kmh /= c.Slow
			}
			var err error
			if s, err = g.sailsOn(ctx, tx, l.on(*t), *t, last, *t.goesOn, g.clock.Day(at), last.Cut.Meters); err != nil {
				return err
			}
		}
		if err := g.nextLeg(ctx, tx, l, t, func(last tripLeg, taken sim.Taken) (tripLeg, []sim.Slot) {
			if l.kind.Sea != nil && s.Moves > 0 {
				if c.Slow > 0 {
					last.Kmh /= c.Slow
				}
				return g.sailsFrom(l, *t, last, *t.goesOn, s, l.kind.Emergency.Kind, taken)
			}
			return g.legAfterChoice(l, *t, last, c, *t.goesOn, taken)
		}); err != nil {
			return err
		}
	}
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil {
		return err
	}
	return bookAll(ctx, tx, t.companyID, at, "line_emergency", about{carrier: &t.carrierID, what: c.ID}, nil, entry{"lines", -c.Price})
}

// ChooseForCarrier answers the question of an emergency. The safe choice also works without enough
// money, as if nobody had chosen.
func (g *Game) ChooseForCarrier(ctx context.Context, companyID, carrierID int64, choice string, price sim.Money, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "choose for carrier", "carrier": carrierID, "choice": choice, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.lineFor(c.Line, c.Model)
		if err != nil {
			return 0, err
		}
		t, err := openTripOf(ctx, tx, carrierID)
		l = l.on(t)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && (t.asked == nil || t.choice != nil || !g.now().Before(*t.until)) {
			return 0, ErrNoQuestion
		} else if err != nil {
			return 0, err
		}
		list := l.choices(t)
		i := slices.IndexFunc(list, func(c sim.LineChoice) bool { return c.ID == choice })
		if i < 0 {
			return 0, Invalid("choose what to do from the list")
		}
		x := list[i]
		if x.Price != price {
			return 0, ErrOtherPrice
		}
		if cash, err := balance(ctx, tx, companyID); err != nil {
			return 0, err
		} else if cash < x.Price && choice != l.safe(t).ID {
			return 0, ErrTooExpensive
		}
		if err := lockTraffic(ctx, tx, l); err != nil {
			return 0, err
		}
		if err := g.decideCarrier(ctx, tx, l, &t, x, g.now()); err != nil {
			return 0, err
		}
		return 0, g.nextLineStep(ctx, tx, l, t)
	})
	return err
}

// arriveCarrier puts the loads into the store where it has landed. At the goal, trucks or vans can fetch
// them there. After a landing elsewhere, they wait for another trip or for somebody who is hired.
func (g *Game) arriveCarrier(ctx context.Context, tx pgx.Tx, l line, t carrierTrip) error {
	ends := t.to
	if t.endsAt != nil {
		ends = *t.endsAt
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET state = 'done' WHERE id = $1`, t.id); err != nil {
		return err
	}
	if err := dropSlots(ctx, tx, t.id); err != nil {
		return err
	}
	if err := leaveWagons(ctx, tx, t.id, ends); err != nil {
		return err
	}
	crew, err := g.factorsOnTrip(ctx, tx, l, t)
	if err != nil {
		return err
	}
	if err := g.crewIsBack(ctx, tx, l, t); err != nil {
		return err
	}
	if err := g.noteCarrierTrip(ctx, tx, l, t, `trip_id = $1 AND l.state = 'aboard'`); err != nil {
		return err
	}
	var busy *time.Time
	if t.choice != nil && l.kind.Repair > 0 {
		busy = new(t.arrives.Add(g.clock.Real(l.kind.Repair)).Truncate(time.Millisecond))
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier SET stop = $2, busy_until = $3, in_works = false WHERE id = $1`, t.carrierID, ends, busy); err != nil {
		return err
	}
	if err := g.noteMachine(ctx, tx, l, t, crewFactors{crew.Energy, crew.Wear}); err != nil {
		return err
	}
	if err := g.patchPart(ctx, tx, l, t); err != nil {
		return err
	}
	if err := g.careByRule(ctx, tx, l, t.companyID, t.carrierID, t.arrives); err != nil {
		return err
	}
	if err := sendCarrierBack(ctx, tx, t.carrierID, t.arrives); err != nil {
		return err
	}
	if ends != t.to {
		rows, err := tx.Query(ctx, `UPDATE line_load l SET state = 'stored', trip_id = NULL, place = NULL, stop = nullif($2, o.from_stop) FROM line_order o WHERE o.id = l.order_id AND l.trip_id = $1 AND l.state = 'aboard' RETURNING l.id`, t.id, ends)
		if err != nil {
			return err
		}
		ids, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil || !t.bringsOn || ends == t.from {
			return err
		}
		return g.bringOnWith(ctx, tx, t, ids)
	}
	loads, err := readLineLoads(ctx, tx, `l.trip_id = $1 AND l.state = 'aboard'`, t.id)
	if err != nil {
		return err
	}
	var ids []int64
	for _, x := range loads {
		o, err := readLineOrder(ctx, tx, t.companyID, x.OrderID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE line_load SET state = 'far', stop = NULL WHERE id = $1`, x.ID); err != nil {
			return err
		}
		if err := g.offerLineLoad(ctx, tx, t.companyID, o, x.ID, true, t.arrives); err != nil {
			return err
		}
		ids = append(ids, x.ID)
	}
	if !t.bringsOn {
		return nil
	}
	return g.bringOnWith(ctx, tx, t, ids)
}

// bringOnWith lets hired trucks bring the loads of a trip on that has just ended.
func (g *Game) bringOnWith(ctx context.Context, tx pgx.Tx, t carrierTrip, ids []int64) error {
	loads, err := readLineLoads(ctx, tx, `l.id = ANY ($1)`, ids)
	if err != nil {
		return err
	}
	return g.bringOn(ctx, tx, t.companyID, loads, t.arrives)
}
