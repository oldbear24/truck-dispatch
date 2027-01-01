package game

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrNotOnTrip  = errors.New("the vehicle is not on a trip, send it right away instead")
	ErrNextBooked = errors.New("the vehicle already has two next loads, cancel one first")
	ErrNoNext     = errors.New("there is no next load to cancel, the vehicle may have started it already")
	ErrNewPlan    = errors.New("the plan of this vehicle has just changed, look at it again")
	ErrFee        = errors.New("cancelling this load has another price now, load the page again to see it")
)

// Book reserves freight for a truck that is still on the road, after everything
// that it has to do already. The next trip starts by itself on arrival, or at
// once if the truck is already there. Repeating a call with the same key changes
// nothing.
func (g *Game) Book(ctx context.Context, companyID, truckID, freightID int64, key string) error {
	return g.BookAsSeen(ctx, companyID, Order{TruckID: truckID, FreightID: freightID}, key)
}

// BookAsSeen does so only if the trip still begins at the place and goes with the
// trailer that the player has seen in the quote. In the meantime, the dispatcher may
// have booked a load.
func (g *Game) BookAsSeen(ctx context.Context, companyID int64, o Order, key string) error {
	o.Next, o.To = true, ""
	truckID := o.TruckID
	if done, err := alreadyBooked(ctx, g.db, companyID, o, key); done || err != nil {
		return err
	}
	p, err := g.prepare(ctx, companyID, o)
	if err == nil {
		err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
			p, err = g.reserve(ctx, tx, companyID, o, p, key)
			return err
		})
	}
	if err != nil {
		// The first of two identical requests may have just won.
		if done, _ := alreadyBooked(ctx, g.db, companyID, o, key); done {
			return nil
		}
		return err
	}
	g.trucksOnLines(companyID)
	if p.onTrip {
		g.OnNextChange(companyID, truckID)
		return nil
	}
	g.OnTruckChange(truckID)
	g.wakeWorker()
	return nil
}

func (g *Game) reserve(ctx context.Context, tx pgx.Tx, companyID int64, o Order, p plan, key string) (plan, error) {
	p, err := g.complete(ctx, tx, companyID, o, p)
	if err != nil {
		return p, err
	}
	if err := g.take(ctx, tx, companyID, p); err != nil {
		return p, err
	}
	if err := g.canAffordLoss(ctx, tx, companyID, p); err != nil {
		return p, err
	}
	return p, g.promise(ctx, tx, companyID, o.TruckID, p, &key)
}

// promise stores a plan with freight that the company has just taken, and starts
// it if the truck is there. Without a key, it makes one.
func (g *Game) promise(ctx context.Context, tx pgx.Tx, companyID, truckID int64, p plan, key *string) error {
	state := "waiting"
	if !p.onTrip {
		state = "started"
	}
	var fetch, approach, takes *int64
	before := p.legs[:len(p.legs)-1] // the load
	if p.takes != nil {
		takes = &p.takes.ID
	}
	if p.fetch != nil {
		fetch, takes, before = &before[0].RoadID, &p.fetch.ID, before[1:]
	}
	if len(before) > 0 {
		approach = &before[0].RoadID
	}
	tag, err := tx.Exec(ctx, `INSERT INTO booking (idempotency_key, truck_id, freight_id, approach_id, route_id, state, booked_at, rates, seq, fee, by_dispatcher, trailer_id, fuel, service, per_load, fetch_id)
		VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, nullif($15, 0), $16) ON CONFLICT (idempotency_key) DO NOTHING`,
		key, truckID, p.freight.id, approach, p.legs[len(p.legs)-1].RoadID, state, p.ordered, p.rates, p.after+1, int64(sim.CancelFee), p.byDispatcher, takes, cmp.Or(p.wish, &FuelChoice{}), p.wantsService, int64(p.perLoad), fetch)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrKeyUsed
	}
	if _, err := tx.Exec(ctx, `UPDATE truck SET plan_note = NULL WHERE id = $1 AND plan_note IS NOT NULL`, truckID); err != nil {
		return err
	}
	if p.onTrip {
		return nil
	}
	if err := g.depart(ctx, tx, truckID, p, nil); err != nil {
		return err
	}
	return g.askDispatcher(ctx, tx, companyID, truckID)
}

func alreadyBooked(ctx context.Context, q querier, companyID int64, o Order, key string) (bool, error) {
	return repeated(q.QueryRow(ctx, `SELECT b.truck_id = $2 AND b.freight_id = $3 AND k.company_id = $4
		FROM booking b JOIN truck k ON k.id = b.truck_id WHERE b.idempotency_key = $1`,
		key, o.TruckID, o.FreightID, companyID))
}

// Cancel gives up a next load of a truck, and those after it, because they start
// where it ends. The offers return to the market if they are still open. The
// player has to know the fee, or nothing happens.
func (g *Game) Cancel(ctx context.Context, companyID, truckID, freightID int64, fee sim.Money) error {
	return g.giveUp(ctx, companyID, truckID, fee, func(l booked) bool { return l.ID == freightID })
}

// CancelAll gives up all next loads of a truck, if that is free. Pages from
// before version 0.9.0 use it, which do not know the fee.
func (g *Game) CancelAll(ctx context.Context, companyID, truckID int64) error {
	return g.giveUp(ctx, companyID, truckID, 0, func(booked) bool { return true })
}

func (g *Game) giveUp(ctx context.Context, companyID, truckID int64, fee sim.Money, first func(booked) bool) error {
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.cancel(ctx, tx, companyID, truckID, fee, first) })
	if err == nil {
		g.OnNextChange(companyID, truckID)
		g.trucksOnLines(companyID)
	}
	return err
}

func (g *Game) cancel(ctx context.Context, tx pgx.Tx, companyID, truckID int64, fee sim.Money, first func(booked) bool) error {
	w, err := g.beforeNext(ctx, tx, companyID, truckID)
	if err != nil {
		return err
	}
	loads, err := waiting(ctx, tx, truckID)
	if err != nil {
		return err
	}
	now := g.now()
	from := slices.IndexFunc(loads, first)
	// On the planned departure the next trip has begun, even if the server is
	// behind and has yet to record it.
	if from < 0 || !g.follow(w, loads)[from].departs.After(now) {
		return ErrNoNext
	}
	if feeOf(loads[from:]) != fee {
		return ErrFee
	}
	if err := dropNext(ctx, tx, truckID, from, now); err != nil {
		return err
	}
	if fee > 0 {
		if err := bookVehicle(ctx, tx, companyID, now, "cancel_fee", &truckID, nil, entry{"cancel_fees", -fee}); err != nil {
			return err
		}
	}
	// The player probably has another plan, so the dispatcher does not book the
	// next one at once.
	_, err = tx.Exec(ctx, `UPDATE truck SET hands_off_until = $2 WHERE id = $1 AND is_planned`, truckID, now.Add(g.clock.Real(sim.HandsOff)))
	return err
}

func feeOf(loads []booked) (sum sim.Money) {
	for _, l := range loads {
		sum += l.Fee
	}
	return sum
}

// dropNext cancels the next loads of a truck that is locked, all but the first
// few.
func dropNext(ctx context.Context, tx pgx.Tx, truckID int64, keep int, now time.Time) error {
	rows, err := tx.Query(ctx, `UPDATE booking SET state = 'cancelled' WHERE truck_id = $1 AND state = 'waiting' AND seq > $2 RETURNING freight_id`, truckID, keep)
	if err != nil {
		return err
	}
	loads, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE freight SET company_id = NULL WHERE id = ANY ($1)`, loads); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM freight WHERE id = ANY ($1) AND expires_at <= $2`, loads, now); err != nil {
		return err
	}
	if err := sendTrailersBack(ctx, tx, truckID, now); err != nil { // one that nobody needs any more
		return err
	}
	return dropOwnLoads(ctx, tx, loads)
}

// booked is a next load as the database has it. It is only what was agreed: the
// plan and the costs are worked out again whenever somebody asks, because the
// arrival before it can still change.
type booked struct {
	ID           int64     `json:"id"` // of the freight
	From         string    `json:"from"`
	To           string    `json:"to"`
	FromPlace    string    `json:"fromPlace"`
	ToPlace      string    `json:"toPlace"`
	Cargo        string    `json:"cargo"`
	Tonnes       float64   `json:"tonnes"`
	Reward       sim.Money `json:"reward"`
	Due          time.Time `json:"due"`
	HandlingMs   int64     `json:"handlingMs"`
	Legs         []leg     `json:"legs"`
	Booked       time.Time `json:"booked"`
	Rates        sim.Rates `json:"rates"`
	Fee          sim.Money `json:"fee"`
	ByDispatcher bool      `json:"byDispatcher"`
	IsTraining   bool      `json:"isTraining"`
	Takes        *Towed    `json:"takes"`   // another trailer, or null
	FetchIn      *string   `json:"fetchIn"` // the other city where that stands, at the end of the first leg. Null if it is taken at the start.

	Fuel *FuelChoice `json:"fuel"` // null if it was booked before there were tanks

	Service *bool     `json:"service"` // see Order
	PerLoad sim.Money `json:"perLoad"` // for the dispatcher, 0 for the usual amount
}

// wish is what the player has said about the fuel, or nil.
func (l booked) wish() *FuelChoice {
	if l.Fuel == nil || l.Fuel.At == "" {
		return nil
	}
	return l.Fuel
}

// bookedLegs is a subquery for the roads of booking b. The way to a trailer is first, then
// that to the load. Two of them can be the same road.
const bookedLegs = `(SELECT json_agg(` + planLegJSON + `x.n = 3) ORDER BY x.n)
	FROM (VALUES (1, b.fetch_id), (2, b.approach_id), (3, b.route_id)) x (n, id) JOIN route_cache r ON r.id = x.id)`

// bookedLoads is a subquery for the next loads of truck k in their order, or
// null.
const bookedLoads = `(SELECT json_agg(json_build_object(
		'id', nf.id, 'from', nf.from_city, 'to', nf.to_city, 'fromPlace', nf.from_place, 'toPlace', nf.to_place, 'cargo', nf.cargo, 'tonnes', nf.tonnes,
		'reward', nf.reward, 'due', nf.due_at, 'handlingMs', nf.handling_ms, 'legs', ` + bookedLegs + `,
		'booked', b.booked_at, 'rates', b.rates, 'fee', b.fee, 'byDispatcher', b.by_dispatcher, 'isTraining', nf.training_for IS NOT NULL, 'fuel', b.fuel, 'service', b.service, 'perLoad', coalesce(b.per_load, 0), 'fetchIn', (SELECT r.to_city FROM route_cache r WHERE r.id = b.fetch_id),
		'takes', (SELECT json_build_object('id', r.id, 'number', r.number, 'kind', r.kind) FROM trailer r WHERE r.id = b.trailer_id)) ORDER BY b.seq)
	FROM booking b JOIN freight nf ON nf.id = b.freight_id WHERE b.truck_id = k.id AND b.state = 'waiting')`

// waiting reads the next loads of a truck that is locked.
func waiting(ctx context.Context, tx pgx.Tx, truckID int64) (loads []booked, err error) {
	err = tx.QueryRow(ctx, `SELECT `+bookedLoads+` FROM truck k WHERE k.id = $1`, truckID).Scan(&loads)
	return loads, err
}

// follow works out all next trips of a truck, one after the other, in the same
// way as startNext will. The first one starts at the whereabouts.
func (g *Game) follow(w whereabouts, loads []booked) []plan {
	plans := make([]plan, len(loads))
	for i, l := range loads {
		f := &freightOrder{id: l.ID, vehicle: w.vehicle.ID, handling: time.Duration(l.HandlingMs) * time.Millisecond,
			from: l.From, to: l.To, fromPlace: l.FromPlace, toPlace: l.ToPlace, reward: l.Reward, dueAt: l.Due, tonnes: l.Tonnes, isTraining: l.IsTraining}
		plans[i] = g.workOut(plan{from: l.From, to: l.To, start: w.place, legs: l.Legs, freight: f, rates: &l.Rates, byDispatcher: l.ByDispatcher, after: i, takes: l.Takes, wish: l.wish(), isFromBefore: l.Fuel == nil, wantsService: l.Service, perLoad: l.PerLoad}.fetching(l.FetchIn), w, l.Booked)
		w = w.then(plans[i], g.clock)
	}
	return plans
}

// then says where a truck is after one more trip with freight.
func (w whereabouts) then(p plan, c sim.Clock) whereabouts {
	w.city, w.place, w.since, w.hours = p.freight.to, p.freight.toPlace, p.arrives(c), p.hoursAfter
	w.arrived, w.busy = w.since, nil
	w.trailer, w.tank, w.service, w.wear = p.trailer, p.tankAfter, w.service.after(p), w.wear.after(p)
	if p.fetch != nil {
		w.trailer = &p.fetch.Towed
	}
	return w
}

// startNext sends a truck that has just arrived on to its next load, if it has
// one. The caller has locked the truck, so nobody can cancel at the same time.
func (g *Game) startNext(ctx context.Context, tx pgx.Tx, companyID, truckID int64) error {
	loads, err := waiting(ctx, tx, truckID)
	if err != nil || len(loads) == 0 {
		return err
	}
	w, err := locate(ctx, tx, companyID, truckID)
	if err != nil {
		return err
	}
	if w.stop != nil {
		return nil // its next loads begin in a city, and it never got there
	}
	if loads[0].Takes != nil {
		if err := lockTrailers(ctx, tx, companyID); err != nil {
			return err
		}
	}
	if err := lockTank(ctx, tx, &w); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE booking SET state = 'started' WHERE truck_id = $1 AND state = 'waiting' AND seq = 1`, truckID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE booking SET seq = seq - 1 WHERE truck_id = $1 AND state = 'waiting'`, truckID); err != nil {
		return err
	}
	return g.depart(ctx, tx, truckID, g.follow(w, loads[:1])[0], nil)
}

// NextView is a next load of a truck, as it looks from now.
type NextView struct {
	FreightID    int64         `json:"freightId"`
	From         string        `json:"from"`
	To           string        `json:"to"`
	Legs         []LegView     `json:"legs"`
	Detours      []DetourView  `json:"detours"`
	Segments     []SegmentView `json:"segments"`
	Cargo        string        `json:"cargo"`
	Tonnes       float64       `json:"tonnes"`
	Meters       int64         `json:"meters"` // of all legs
	Reward       sim.Money     `json:"reward"`
	Income       sim.Money     `json:"income"` // after the penalty for a late delivery
	Costs        sim.TripCosts `json:"costs"`
	Profit       sim.Money     `json:"profit"`
	DueAt        int64         `json:"dueAt"`
	DepartsAt    int64         `json:"departsAt"`
	ArrivesAt    int64         `json:"arrivesAt"`
	ByDispatcher bool          `json:"byDispatcher"`
	CancelFee    sim.Money     `json:"cancelFee"` // together with the loads after it, which go too
	Behind
	Fuel *FuelView  `json:"fuel"` // null if it was booked before there were tanks
	Wear *WearQuote `json:"wear"` // null if there is nothing to say
}

// nextLoads is a subquery for the next loads of truck k with driver d on trip t,
// which only the company in $2 may see. It has the secret of the driver, so it
// never leaves the server like this.
var nextLoads = `(SELECT json_build_object('loads', x.loads, 'model', k.model, 'wage', d.wage, 'traits', array_remove(d.traits || d.hidden, NULL),
		'arrival', t.arrives_at, 'place', t.to_place, 'hours', t.hours_after, 'trailer', ` + trailerAfter + `, 'tank', ` + tankAfter + `, 'service', ` + serviceAfter + `, 'wear', ` + wearAfter + `, 'bases', ` + basesOf + `)
	FROM (SELECT ` + bookedLoads + ` AS loads) x WHERE x.loads IS NOT NULL AND k.company_id = $2)`

// nextViews works them out. A load that is too heavy says whether the company has heard
// of a check on its road.
//
// For a trip that waits at a stop, paused is how it would go on now.
func (g *Game) nextViews(data []byte, heard []Heard, paused *plan) ([]*NextView, error) {
	if data == nil {
		return nil, nil
	}
	var in struct {
		Loads   []booked        `json:"loads"`
		Model   string          `json:"model"`
		Wage    int             `json:"wage"`
		Traits  []string        `json:"traits"`
		Arrival time.Time       `json:"arrival"`
		Place   string          `json:"place"`
		Hours   sim.DriverHours `json:"hours"`
		Trailer *Towed          `json:"trailer"`
		Tank    sim.Tank        `json:"tank"`
		Service servicing       `json:"service"`
		Bases   bases           `json:"bases"`
		Wear    *wearing        `json:"wear"`
	}
	if err := json.Unmarshal(data, &in); err != nil {
		return nil, err
	}
	if paused != nil {
		in.Arrival, in.Hours, in.Tank = paused.arrives(g.clock), paused.hoursAfter, paused.tankAfter
	}
	model := sim.ModelByID(in.Model)
	w := whereabouts{vehicle: model.Type, crew: sim.Crew{Model: model, Driver: sim.Driver{Wage: in.Wage, Traits: in.Traits}}, place: in.Place, since: in.Arrival, arrived: in.Arrival, hours: in.Hours, trailer: in.Trailer, tank: in.Tank, service: in.Service, bases: in.Bases, wear: in.Wear,
		city: g.atlas.cityOf(in.Place)}
	views := make([]*NextView, len(in.Loads))
	for i, p := range g.follow(w, in.Loads) {
		l := in.Loads[i]
		v := &NextView{FreightID: l.ID, From: l.From, To: l.To, Cargo: l.Cargo, Tonnes: l.Tonnes, Reward: l.Reward, DueAt: l.Due.UnixMilli(),
			Meters: p.meters(), Income: p.income(g.clock), Costs: p.costs, Profit: p.profit(g.clock), DepartsAt: p.departs.UnixMilli(), ArrivesAt: p.arrives(g.clock).UnixMilli(),
			ByDispatcher: l.ByDispatcher, CancelFee: feeOf(in.Loads[i:])}
		for _, leg := range p.legs {
			v.Legs = append(v.Legs, leg.LegView)
		}
		v.Segments, v.Detours, v.Behind, v.Fuel, v.Wear = g.views(p), listed(p.detours), p.behind(), p.tankUse().view(), p.wearQuote()
		if v.Check != nil {
			v.Check.Heard = heardOn(heard, p.legs)
		}
		views[i] = v
	}
	return views, nil
}
