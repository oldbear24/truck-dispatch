package game

import (
	"context"
	"encoding/json"
	"errors"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrNotOnTrip  = errors.New("the vehicle is not on a trip, send it right away instead")
	ErrNextBooked = errors.New("the vehicle already has a next load, cancel that one first")
	ErrNoNext     = errors.New("there is no next load to cancel, the vehicle may have started it already")
)

// Book reserves freight for a truck that is still on the road. The next trip
// starts by itself on arrival, or at once if the truck is already there.
// Repeating a call with the same key changes nothing.
func (g *Game) Book(ctx context.Context, companyID, truckID, freightID int64, key string) error {
	o := Order{TruckID: truckID, FreightID: freightID, Next: true}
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
	state := "waiting"
	if !p.onTrip {
		state = "started"
	}
	var approach *int64
	if len(p.legs) > 1 {
		approach = &p.legs[0].RoadID
	}
	tag, err := tx.Exec(ctx, `INSERT INTO booking (idempotency_key, truck_id, freight_id, approach_id, route_id, state, booked_at, rates)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8) ON CONFLICT (idempotency_key) DO NOTHING`,
		key, o.TruckID, p.freight.id, approach, p.legs[len(p.legs)-1].RoadID, state, p.ordered, p.rates)
	if err != nil {
		return p, err
	}
	if tag.RowsAffected() == 0 {
		return p, ErrKeyUsed
	}
	if p.onTrip {
		return p, nil
	}
	return p, g.depart(ctx, tx, o.TruckID, p, nil)
}

func alreadyBooked(ctx context.Context, q querier, companyID int64, o Order, key string) (bool, error) {
	return repeated(q.QueryRow(ctx, `SELECT b.truck_id = $2 AND b.freight_id = $3 AND k.company_id = $4
		FROM booking b JOIN truck k ON k.id = b.truck_id WHERE b.idempotency_key = $1`,
		key, o.TruckID, o.FreightID, companyID))
}

// Cancel gives up a truck's next load. The offer returns to the market if it
// is still open.
func (g *Game) Cancel(ctx context.Context, companyID, truckID int64) error {
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.cancel(ctx, tx, companyID, truckID) })
	if err == nil {
		g.OnNextChange(companyID, truckID)
	}
	return err
}

func (g *Game) cancel(ctx context.Context, tx pgx.Tx, companyID, truckID int64) error {
	w, err := locate(ctx, tx, companyID, truckID)
	if err != nil {
		return err
	}
	now := g.now()
	// On the planned arrival the next trip has begun, even if the server is
	// behind and has yet to record it.
	if !w.booked || !w.since.After(now) {
		return ErrNoNext
	}
	return dropNext(ctx, tx, truckID, now)
}

// dropNext cancels the booking of a truck that is locked and has one.
func dropNext(ctx context.Context, tx pgx.Tx, truckID int64, now time.Time) error {
	var freightID int64
	if err := tx.QueryRow(ctx, `UPDATE booking SET state = 'cancelled' WHERE truck_id = $1 AND state = 'waiting' RETURNING freight_id`,
		truckID).Scan(&freightID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE freight SET company_id = NULL WHERE id = $1`, freightID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `DELETE FROM freight WHERE id = $1 AND expires_at <= $2`, freightID, now)
	return err
}

// startNext sends a truck that has just arrived on to its next load, if it has
// one. The caller has locked the truck, so nobody can cancel at the same time.
func (g *Game) startNext(ctx context.Context, tx pgx.Tx, truckID int64) error {
	var f freightOrder
	var legs []leg
	var w whereabouts
	var model string
	var booked time.Time
	var rates sim.Rates
	var reward, handling int64
	err := tx.QueryRow(ctx, `UPDATE booking b SET state = 'started' FROM truck k, driver d, freight f
		WHERE b.truck_id = $1 AND b.state = 'waiting' AND k.id = b.truck_id AND d.id = k.driver_id AND f.id = b.freight_id
		RETURNING b.booked_at, b.rates, k.model, d.id, `+driverRules+`, d.hours, d.hours_at, f.id, f.from_city, f.to_city, f.from_place, f.to_place, f.reward, f.due_at, f.handling_ms, `+bookedLegs, truckID).
		Scan(&booked, &rates, &model, &w.driverID, &w.crew.Driver.Wage, &w.crew.Driver.Traits, &w.hours, &w.since, &f.id, &f.from, &f.to, &f.fromPlace, &f.toPlace, &reward, &f.dueAt, &handling, &legs)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	w.crew.Model = sim.ModelByID(model)
	w.vehicle = w.crew.Model.Type
	f.reward, f.handling = sim.Money(reward), time.Duration(handling)*time.Millisecond
	return g.depart(ctx, tx, truckID, g.workOut(plan{from: f.from, to: f.to, legs: legs, freight: &f, rates: &rates}, w, booked), nil)
}

// NextView is a truck's next load, as it looks from now.
type NextView struct {
	FreightID int64         `json:"freightId"`
	From      string        `json:"from"`
	To        string        `json:"to"`
	Legs      []LegView     `json:"legs"`
	Cargo     string        `json:"cargo"`
	Tonnes    float64       `json:"tonnes"`
	Meters    int64         `json:"meters"` // of all legs
	Reward    sim.Money     `json:"reward"`
	Income    sim.Money     `json:"income"` // after the penalty for a late delivery
	Costs     sim.TripCosts `json:"costs"`
	Profit    sim.Money     `json:"profit"`
	DueAt     int64         `json:"dueAt"`
	DepartsAt int64         `json:"departsAt"`
	ArrivesAt int64         `json:"arrivesAt"`
}

// bookedLegs is a subquery for the roads of booking b. The short drive is first.
const bookedLegs = `(SELECT json_agg(` + legJSON + `r.id = b.route_id) ORDER BY r.id = b.route_id)
	FROM route_cache r WHERE r.id IN (b.approach_id, b.route_id))`

// nextLoad is a subquery for the next load of truck k with driver d on trip t,
// which only the company in $2 may see. It has the secret of the driver, so it
// never leaves the server like this.
const nextLoad = `(SELECT json_build_object(
		'freightId', nf.id, 'from', nf.from_city, 'to', nf.to_city, 'cargo', nf.cargo, 'tonnes', nf.tonnes,
		'reward', nf.reward, 'due', nf.due_at, 'handlingMs', nf.handling_ms, 'legs', ` + bookedLegs + `,
		'booked', b.booked_at, 'rates', b.rates, 'model', k.model, 'wage', d.wage, 'traits', array_remove(d.traits || d.hidden, NULL),
		'arrival', t.arrives_at, 'hours', t.hours_after)
	FROM booking b JOIN freight nf ON nf.id = b.freight_id
	WHERE b.truck_id = k.id AND b.state = 'waiting' AND k.company_id = $2)`

// nextView works out the next trip in the same way as startNext will.
func (g *Game) nextView(data []byte) (*NextView, error) {
	if data == nil {
		return nil, nil
	}
	var in struct {
		NextView
		Legs       []leg           `json:"legs"`
		Due        time.Time       `json:"due"`
		HandlingMs int64           `json:"handlingMs"`
		Booked     time.Time       `json:"booked"`
		Rates      sim.Rates       `json:"rates"`
		Model      string          `json:"model"`
		Wage       int             `json:"wage"`
		Traits     []string        `json:"traits"`
		Arrival    time.Time       `json:"arrival"`
		Hours      sim.DriverHours `json:"hours"`
	}
	if err := json.Unmarshal(data, &in); err != nil {
		return nil, err
	}
	v := in.NextView
	f := &freightOrder{reward: v.Reward, dueAt: in.Due, handling: time.Duration(in.HandlingMs) * time.Millisecond}
	model := sim.ModelByID(in.Model)
	w := whereabouts{vehicle: model.Type, crew: sim.Crew{Model: model, Driver: sim.Driver{Wage: in.Wage, Traits: in.Traits}}, since: in.Arrival, hours: in.Hours}
	p := g.workOut(plan{legs: in.Legs, freight: f, rates: &in.Rates}, w, in.Booked)
	for _, l := range p.legs {
		v.Legs = append(v.Legs, l.LegView)
	}
	v.Meters, v.Income, v.Costs = p.meters(), p.income(g.clock), p.costs
	v.Profit = v.Income - v.Costs.Total()
	v.DueAt, v.DepartsAt, v.ArrivesAt = in.Due.UnixMilli(), p.departs.UnixMilli(), p.arrives(g.clock).UnixMilli()
	return &v, nil
}
