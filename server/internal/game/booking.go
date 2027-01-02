package game

import (
	"cmp"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrNotOnTrip  = errors.New("the vehicle is not on a trip, send it right away instead")
	ErrNextBooked = tooManyLoads(sim.NextLoads)
	ErrManySteps  = errors.New("the plan of this vehicle is full, take a step out first")
	ErrNoNext     = errors.New("there is no next load to cancel, the vehicle may have started it already")
	ErrNewPlan    = errors.New("the plan of this vehicle has just changed, look at it again")
	ErrFee        = errors.New("cancelling this load has another price now, load the page again to see it")
)

// tooManyLoads is the refusal of a load for a truck that has so many next ones.
type tooManyLoads int

func (n tooManyLoads) Error() string {
	return fmt.Sprintf("the vehicle already has %s next loads, cancel one first", []string{"no", "one", "two", "three", "four"}[n])
}

func (tooManyLoads) Is(other error) bool { _, ok := other.(tooManyLoads); return ok }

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
	state, rests := "waiting", p.notBefore.After(g.now())
	if !p.onTrip && !rests {
		state = "started"
	}
	var fetch, approach, takes, freight *int64
	var goal *string
	var notBefore *time.Time
	fee := sim.Money(0) // an empty drive shows nothing before the truck leaves
	if p.freight != nil {
		freight, fee = &p.freight.id, sim.CancelFee
	} else {
		goal = &p.to
	}
	if !p.notBefore.IsZero() {
		notBefore = &p.notBefore
	}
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
	tag, err := tx.Exec(ctx, `INSERT INTO booking (idempotency_key, truck_id, freight_id, approach_id, route_id, state, booked_at, rates, seq, fee, by_dispatcher, trailer_id, fuel, service, per_load, fetch_id, goal, not_before)
		VALUES (coalesce($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, nullif($15, 0), $16, $17, $18) ON CONFLICT (idempotency_key) DO NOTHING`,
		key, truckID, freight, approach, p.legs[len(p.legs)-1].RoadID, state, p.ordered, p.rates, p.after+1, int64(fee), p.byDispatcher, takes, cmp.Or(p.wish, &FuelChoice{}), p.wantsService, int64(p.perLoad), fetch, goal, notBefore)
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
	if rests {
		return schedule(ctx, tx, p.notBefore, nextStep, nextStepPayload{truckID})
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
	return g.giveUp(ctx, companyID, truckID, fee, func(l booked) bool { return l.ID == freightID && !l.isEmpty() })
}

// CancelStep does the same for any step of the plan, also for an empty drive. That is free, but
// the loads after it are not.
func (g *Game) CancelStep(ctx context.Context, companyID, truckID int64, step string, fee sim.Money) error {
	return g.giveUp(ctx, companyID, truckID, fee, func(l booked) bool { return l.Step == step })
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
		g.feesChanged(ctx, companyID, fee)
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
	back := returnedOf(loads[from:])
	if err := lockFees(ctx, tx, companyID, back); err != nil {
		return err
	}
	last, err := lastGivenBack(ctx, tx, companyID)
	if err != nil {
		return err
	}
	if g.feesFor(back, last).sum != fee {
		return ErrFee
	}
	if err := dropNext(ctx, tx, truckID, from, now); err != nil {
		return err
	}
	if err := g.payFees(ctx, tx, companyID, truckID, fee, now); err != nil {
		return err
	}
	// The player probably has another plan, so the dispatcher does not book the
	// next one at once.
	_, err = tx.Exec(ctx, `UPDATE truck SET hands_off_until = $2 WHERE id = $1 AND is_planned`, truckID, now.Add(g.clock.Real(sim.HandsOff)))
	return err
}

// dropNext cancels the next loads of a truck that is locked, all but the first
// few.
func dropNext(ctx context.Context, tx pgx.Tx, truckID int64, keep int, now time.Time) error {
	rows, err := tx.Query(ctx, `UPDATE booking SET state = 'cancelled' WHERE truck_id = $1 AND state = 'waiting' AND seq > $2 RETURNING coalesce(freight_id, 0)`, truckID, keep)
	if err != nil {
		return err
	}
	loads, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	loads = slices.DeleteFunc(loads, func(id int64) bool { return id == 0 }) // an empty drive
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

// booked is a next step as the database has it: a load, or an empty drive. It is only what
// was agreed: the plan and the costs are worked out again whenever somebody asks, because the
// arrival before it can still change.
type booked struct {
	Step      string     `json:"step"`      // its id
	NotBefore *time.Time `json:"notBefore"` // the driver rests until then. Null for none.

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
	Fee          sim.Money `json:"fee"`    // as it was agreed, see returned
	OldFee       bool      `json:"oldFee"` // from before version 0.21.0
	ByDispatcher bool      `json:"byDispatcher"`
	IsTraining   bool      `json:"isTraining"`
	Takes        *Towed    `json:"takes"`   // another trailer, or null
	FetchIn      *string   `json:"fetchIn"` // the other city where that stands, at the end of the first leg. Null if it is taken at the start.

	Fuel *FuelChoice `json:"fuel"` // null if it was booked before there were tanks

	Service *bool     `json:"service"` // see Order
	PerLoad sim.Money `json:"perLoad"` // for the dispatcher, 0 for the usual amount
}

func (l booked) isEmpty() bool { return l.ID == 0 }

func (l booked) rests() (until time.Time) {
	if l.NotBefore != nil {
		until = *l.NotBefore
	}
	return until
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
const bookedLegs = `(SELECT json_agg(` + planLegJSON + `x.n = 3 AND b.freight_id IS NOT NULL) ORDER BY x.n)
	FROM (VALUES (1, b.fetch_id), (2, b.approach_id), (3, b.route_id)) x (n, id) JOIN route_cache r ON r.id = x.id)`

// bookedLoads is a subquery for the next steps of truck k in their order, or
// null. An empty drive begins where the truck is then.
const bookedLoads = `(SELECT json_agg(json_build_object(
		'step', b.idempotency_key, 'notBefore', b.not_before,
		'id', coalesce(nf.id, 0), 'from', coalesce(nf.from_city, ''), 'to', coalesce(nf.to_city, b.goal), 'fromPlace', coalesce(nf.from_place, ''), 'toPlace', coalesce(nf.to_place, ''), 'cargo', coalesce(nf.cargo, ''), 'tonnes', coalesce(nf.tonnes, 0),
		'reward', coalesce(nf.reward, 0), 'due', nf.due_at, 'handlingMs', coalesce(nf.handling_ms, 0), 'legs', ` + bookedLegs + `,
		'booked', b.booked_at, 'rates', b.rates, 'fee', b.fee, 'oldFee', coalesce(nf.old_fee, false), 'byDispatcher', b.by_dispatcher, 'isTraining', nf.training_for IS NOT NULL, 'fuel', b.fuel, 'service', b.service, 'perLoad', coalesce(b.per_load, 0), 'fetchIn', (SELECT r.to_city FROM route_cache r WHERE r.id = b.fetch_id),
		'takes', (SELECT json_build_object('id', r.id, 'number', r.number, 'kind', r.kind) FROM trailer r WHERE r.id = b.trailer_id)) ORDER BY b.seq)
	FROM booking b LEFT JOIN freight nf ON nf.id = b.freight_id WHERE b.truck_id = k.id AND b.state = 'waiting')`

// waiting reads the next steps of a truck that is locked.
func waiting(ctx context.Context, tx pgx.Tx, truckID int64) (loads []booked, err error) {
	err = tx.QueryRow(ctx, `SELECT `+bookedLoads+` FROM truck k WHERE k.id = $1`, truckID).Scan(&loads)
	return loads, err
}

// follow works out all next trips of a truck, one after the other, in the same
// way as startNext will. The first one starts at the whereabouts.
func (g *Game) follow(w whereabouts, loads []booked) []plan {
	plans := make([]plan, len(loads))
	for i, l := range loads {
		var f *freightOrder
		if l.isEmpty() {
			l.From = w.city
		} else {
			f = &freightOrder{id: l.ID, vehicle: w.vehicle.ID, handling: time.Duration(l.HandlingMs) * time.Millisecond,
				from: l.From, to: l.To, fromPlace: l.FromPlace, toPlace: l.ToPlace, reward: l.Reward, dueAt: l.Due, tonnes: l.Tonnes, isTraining: l.IsTraining}
		}
		plans[i] = g.workOut(plan{from: l.From, to: l.To, start: w.place, legs: l.Legs, freight: f, rates: &l.Rates, byDispatcher: l.ByDispatcher, after: i, takes: l.Takes, wish: l.wish(), isFromBefore: l.Fuel == nil, wantsService: l.Service, perLoad: l.PerLoad, notBefore: l.rests()}.fetching(l.FetchIn), w, l.Booked)
		w = w.then(plans[i], g.clock)
	}
	return plans
}

// then says where a truck is after one more trip.
func (w whereabouts) then(p plan, c sim.Clock) whereabouts {
	w.city, w.place, w.since, w.hours = p.to, "", p.arrives(c), p.hoursAfter
	if p.freight != nil {
		w.city, w.place = p.freight.to, p.freight.toPlace
	} else if goal := p.legs[len(p.legs)-1].ToPlace; goal != nil {
		w.place = *goal
	}
	w.arrived, w.busy = w.since, nil
	w.trailer, w.tank, w.service, w.wear = p.trailer, p.tankAfter, w.service.after(p), w.wear.after(p)
	if p.fetch != nil {
		w.trailer = &p.fetch.Towed
	}
	return w
}

// nextStep is the event of a truck whose driver has rested as long as the plan says.
const nextStep = "next_step"

type nextStepPayload struct {
	TruckID int64 `json:"truckId"`
}

// goOnAfterRest begins the next step of a truck that has waited for it. If the player has
// changed the plan in the meantime, there is nothing to do, or another event comes later.
func (g *Game) goOnAfterRest(ctx context.Context, tx pgx.Tx, truckID int64) (changed int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM truck WHERE id = $1`, truckID).Scan(&companyID); err != nil {
		return 0, err
	}
	w, err := locate(ctx, tx, companyID, truckID)
	if errors.Is(err, ErrNotFound) || err == nil && !w.waits {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	loads, err := waiting(ctx, tx, truckID)
	if err != nil || loads[0].rests().After(g.now()) {
		return 0, err
	}
	if err := g.startNext(ctx, tx, companyID, truckID); err != nil {
		return 0, err
	}
	return truckID, g.askDispatcher(ctx, tx, companyID, truckID)
}

// startNext sends a truck that has just arrived on to its next step, if it has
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
	if until := loads[0].rests(); until.After(g.now()) {
		return schedule(ctx, tx, until, nextStep, nextStepPayload{truckID})
	}
	w.onTrip, w.waits = false, false // it leaves now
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
	// One after the other: two steps may not have the same number, not even for a moment, and one
	// statement for all changes the rows in any order.
	for seq := 2; seq <= len(loads); seq++ {
		if _, err := tx.Exec(ctx, `UPDATE booking SET seq = seq - 1 WHERE truck_id = $1 AND state = 'waiting' AND seq = $2`, truckID, seq); err != nil {
			return err
		}
	}
	return g.depart(ctx, tx, truckID, g.follow(w, loads[:1])[0], nil)
}

// NextView is a next step of a truck, as it looks from now.
type NextView struct {
	Step       string    `json:"step"`       // its id
	Kind       StepKind  `json:"kind"`       // "load" or "drive"
	RestsUntil *int64    `json:"restsUntil"` // the driver rests before it. Null for none.
	Time       *TimeView `json:"time"`       // null for an empty drive

	OpensMarket bool `json:"opensMarket"` // the company sees the loads where it ends already now

	FreightID    int64         `json:"freightId"` // 0 for an empty drive, which has no cargo and no income either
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
	Fees
	Behind
	Fuel *FuelView  `json:"fuel"` // null if it was booked before there were tanks
	Wear *WearQuote `json:"wear"` // null if there is nothing to say

	Ferries []FerryTrip `json:"ferries,omitempty"`
}

// nextLoads is a subquery for the next steps of truck k with driver d on trip t, or in a city
// without one, which only the company in $2 may see. It has the secret of the driver, so it
// never leaves the server like this.
var nextLoads = `(SELECT json_build_object('loads', x.loads, 'model', k.model, 'home', ` + homeOf + `, 'isOwner', d.is_owner, 'wage', d.wage, 'traits', array_remove(d.traits || d.hidden, NULL),
		'arrival', coalesce(t.arrives_at, d.hours_at), 'place', coalesce(t.to_place, k.place_id), 'hours', coalesce(t.hours_after, d.hours), 'ready', CASE WHEN t.id IS NULL THEN greatest(d.ready_at, k.busy_until) END, 'onTrip', t.id IS NOT NULL, 'gaveBack', (SELECT c.gave_back_at FROM company c WHERE c.id = k.company_id),
		'trailer', ` + trailerAfter + `, 'tank', ` + tankAfter + `, 'service', CASE WHEN t.id IS NULL THEN ` + serviceOf + ` ELSE ` + serviceAfter + ` END, 'wear', CASE WHEN t.id IS NULL THEN ` + wearOf + ` ELSE ` + wearAfter + ` END, 'bases', ` + basesOf + `)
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
		Home    *ownHome        `json:"home"`
		IsOwner bool            `json:"isOwner"`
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
		Ready   *time.Time      `json:"ready"`  // only without a trip
		OnTrip  bool            `json:"onTrip"` // otherwise it waits for the first step

		GaveBack *time.Time `json:"gaveBack"` // see lastGivenBack
	}
	if err := json.Unmarshal(data, &in); err != nil {
		return nil, err
	}
	if paused != nil {
		in.Arrival, in.Hours, in.Tank = paused.arrives(g.clock), paused.hoursAfter, paused.tankAfter
	}
	model := sim.ModelByID(in.Model)
	w := whereabouts{home: in.Home, isOwner: in.IsOwner, vehicle: model.Type, crew: sim.Crew{Model: model, Driver: sim.Driver{Wage: in.Wage, Traits: in.Traits}}, place: in.Place, since: in.Arrival, arrived: in.Arrival, hours: in.Hours, trailer: in.Trailer, tank: in.Tank, service: in.Service, bases: in.Bases, wear: in.Wear,
		city: g.atlas.cityOf(in.Place)}
	if in.Ready != nil {
		w.ready = *in.Ready
	}
	views := make([]*NextView, len(in.Loads))
	plans := g.follow(w, in.Loads)
	free := w.since
	if w.ready.After(free) {
		free = w.ready
	}
	times := g.times(free, in.OnTrip, plans)
	loads := 0
	for i, p := range plans {
		l := in.Loads[i]
		v := &NextView{Step: l.Step, Kind: StepDrive, RestsUntil: milli(l.NotBefore), Time: times[i], FreightID: l.ID, From: p.from, To: l.To, Cargo: l.Cargo, Tonnes: l.Tonnes, Reward: l.Reward, DueAt: l.Due.UnixMilli(),
			Meters: p.meters(), Income: p.income(g.clock), Costs: p.costs, Profit: p.profit(g.clock), DepartsAt: p.departs.UnixMilli(), ArrivesAt: p.arrives(g.clock).UnixMilli(),
			ByDispatcher: l.ByDispatcher, Fees: g.feesFor(returnedOf(in.Loads[i:]), in.GaveBack)}
		v.CancelFee = v.Fees.sum
		for _, leg := range p.legs {
			v.Legs = append(v.Legs, leg.LegView)
		}
		v.Segments, v.Detours, v.Behind, v.Fuel, v.Wear = g.views(p), listed(p.detours), p.behind(), p.tankUse().view(), p.wearQuote()
		v.Ferries = g.ownFerries(g.ferriesOn(v.Legs, v.Segments), p.costs.Ferry, p.promisesOfSea(g))
		if v.Check != nil {
			v.Check.Heard = heardOn(heard, p.legs)
		}
		if !l.isEmpty() {
			loads++
			v.Kind, v.OpensMarket = StepLoad, loads <= sim.MarketsAhead
		}
		views[i] = v
	}
	return views, nil
}
