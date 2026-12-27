// Package game runs the world: it applies player commands and processes timed
// events, always inside database transactions.
package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrNotFound = errors.New("not found")
	ErrBusy     = errors.New("the truck is already on a trip")
	ErrSameCity = errors.New("the truck is already in that city")
	ErrKeyUsed  = errors.New("this request key was used for another trip")
)

// Loading and unloading take a fixed time until milestone 2 adds cargo types.
const handlingTime = time.Hour

type Router interface {
	Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error)
}

type Game struct {
	db     *pgxpool.Pool
	router Router
	clock  sim.Clock
	now    func() time.Time
	rng    *rand.Rand
	wake   chan struct{}

	// OnTruckChange is called after a change is committed. Set it before Run.
	OnTruckChange func(truckID int64)
	// OnNextChange is the same for a truck's next load, which only its own
	// company may know about.
	OnNextChange func(companyID, truckID int64)
}

type Config struct {
	Speed float64          // used only when the world is created
	Now   func() time.Time // defaults to the system clock
	Rand  *rand.Rand       // defaults to a random seed
}

func New(ctx context.Context, db *pgxpool.Pool, router Router, cfg Config) (*Game, error) {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Speed == 0 {
		cfg.Speed = sim.DefaultSpeed
	}
	if cfg.Rand == nil {
		cfg.Rand = rand.New(globalSource{})
	}
	clock, err := createWorld(ctx, db, cfg.Now().Truncate(time.Millisecond), cfg.Speed, cfg.Rand)
	if err != nil {
		return nil, fmt.Errorf("create world: %w", err)
	}
	g := &Game{
		db: db, router: router, clock: clock, rng: cfg.Rand,
		// Milliseconds everywhere, so browser, server and database agree exactly.
		now:           func() time.Time { return cfg.Now().Truncate(time.Millisecond) },
		wake:          make(chan struct{}, 1),
		OnTruckChange: func(int64) {},
		OnNextChange:  func(int64, int64) {},
	}
	if err := g.openMarkets(ctx); err != nil {
		return nil, fmt.Errorf("open markets: %w", err)
	}
	return g, nil
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type cachedRoute struct {
	id     int64
	meters int64
	drive  time.Duration
}

func tripWork(r cachedRoute) sim.TripWork {
	return sim.TripWork{Load: handlingTime, Drive: r.drive, Unload: handlingTime}
}

// route returns the cached route, asking the routing engine only the first
// time. It runs outside any transaction because that call can take seconds.
func (g *Game) route(ctx context.Context, from, to string) (cachedRoute, error) {
	const lookup = `SELECT id, meters, drive_ms FROM route_cache WHERE from_city = $1 AND to_city = $2 AND vehicle_class = $3`
	read := func() (r cachedRoute, err error) {
		var ms int64
		err = g.db.QueryRow(ctx, lookup, from, to, routing.Artic40).Scan(&r.id, &r.meters, &ms)
		r.drive = time.Duration(ms) * time.Millisecond
		return r, err
	}
	if r, err := read(); !errors.Is(err, pgx.ErrNoRows) {
		return r, err
	}
	var a, b routing.LonLat
	err := g.db.QueryRow(ctx, `SELECT a.lon, a.lat, b.lon, b.lat FROM city a, city b WHERE a.id = $1 AND b.id = $2`, from, to).
		Scan(&a.Lon, &a.Lat, &b.Lon, &b.Lat)
	if errors.Is(err, pgx.ErrNoRows) {
		return cachedRoute{}, fmt.Errorf("city: %w", ErrNotFound)
	} else if err != nil {
		return cachedRoute{}, err
	}
	found, err := g.router.Route(ctx, a, b, routing.Artic40)
	if err != nil {
		return cachedRoute{}, err
	}
	if _, err := g.db.Exec(ctx, `INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points)
		VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`,
		from, to, routing.Artic40, found.Meters, found.Drive.Milliseconds(), found.Points); err != nil {
		return cachedRoute{}, err
	}
	return read() // another request may have stored it first
}

// Order says where a truck should go: to pick up and deliver freight, or empty
// to a city.
type Order struct {
	TruckID   int64  `json:"truckId"`
	FreightID int64  `json:"freightId"` // 0 drives empty
	To        string `json:"to"`        // only for empty trips
	Next      bool   `json:"next"`      // only for quotes: after the trip that the truck is on
}

// whereabouts says where a truck can start its next trip: where it stands, or
// where its current trip ends.
type whereabouts struct {
	city   string
	since  time.Time       // the arrival there
	hours  sim.DriverHours // on arrival
	onTrip bool
	booked bool // has a next load already
}

type plan struct {
	from       string
	to         string
	route      cachedRoute
	freight    *freightOrder
	onTrip     bool      // the truck has to finish another trip first
	ordered    time.Time // when the player decided
	departs    time.Time
	segments   []sim.Segment
	hoursAfter sim.DriverHours
	costs      sim.TripCosts
}

func (p plan) arrives(c sim.Clock) time.Time {
	return p.departs.Add(c.Real(p.segments[len(p.segments)-1].End)).Truncate(time.Millisecond) // as it is stored
}

// income is what the customer will pay, less a penalty for a late delivery.
func (p plan) income(c sim.Clock) sim.Money {
	if p.freight == nil {
		return 0
	}
	return sim.Payment(p.freight.reward, lateness(c, p.arrives(c), p.freight.dueAt))
}

// lateness is in game time, and negative for an early delivery.
func lateness(c sim.Clock, arrives, due time.Time) time.Duration {
	return c.Game(arrives).Sub(c.Game(due))
}

// locate finds a truck and locks it until the transaction ends, so that two
// commands cannot both send it. Another company's truck counts as not found.
func locate(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (whereabouts, error) {
	var w whereabouts
	var city *string
	err := tx.QueryRow(ctx, `SELECT city_id, hours, hours_at FROM truck WHERE id = $1 AND company_id = $2 FOR UPDATE`,
		truckID, companyID).Scan(&city, &w.hours, &w.since)
	if errors.Is(err, pgx.ErrNoRows) {
		return w, fmt.Errorf("truck: %w", ErrNotFound)
	} else if err != nil {
		return w, err
	}
	if city != nil {
		w.city = *city
		return w, nil
	}
	// Not joined above: after waiting for the lock, a single statement would
	// still see the trip as it was before.
	w.onTrip = true
	err = tx.QueryRow(ctx, `SELECT r.to_city, t.hours_after, t.arrives_at,
			EXISTS (SELECT FROM booking b WHERE b.truck_id = t.truck_id AND b.state = 'waiting')
		FROM trip t JOIN route_cache r ON r.id = t.route_id WHERE t.truck_id = $1 AND t.state = 'active'`, truckID).
		Scan(&w.city, &w.hours, &w.since, &w.booked)
	return w, err
}

// available locates the truck for an order and checks that it can take it.
func available(ctx context.Context, tx pgx.Tx, companyID int64, o Order) (whereabouts, error) {
	w, err := locate(ctx, tx, companyID, o.TruckID)
	switch {
	case err != nil:
		return w, err
	case !o.Next && w.onTrip:
		return w, ErrBusy
	case o.Next && w.booked:
		return w, ErrNextBooked
	}
	return w, nil
}

// prepare finds the truck, the freight and the route. It runs outside any
// longer transaction, because the route may have to be calculated first.
func (g *Game) prepare(ctx context.Context, companyID int64, o Order) (plan, error) {
	if o.Next && o.FreightID == 0 {
		return plan{}, Invalid("only freight can be booked ahead, not an empty trip")
	}
	var w whereabouts
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
		w, err = available(ctx, tx, companyID, o)
		return err
	})
	if err != nil {
		return plan{}, err
	}
	p := plan{from: w.city, to: o.To}
	if o.FreightID != 0 {
		f, err := g.openFreight(ctx, g.db, companyID, o.FreightID)
		if err != nil {
			return plan{}, err
		}
		if f.from != p.from {
			return plan{}, ErrFreightElsewhere
		}
		p.to, p.freight = f.to, &f
	}
	if p.to == p.from {
		return plan{}, ErrSameCity
	}
	p.route, err = g.route(ctx, p.from, p.to)
	return p, err
}

// complete works out the trip if the player orders it now, and locks the truck.
func (g *Game) complete(ctx context.Context, tx pgx.Tx, companyID int64, o Order, p plan) (plan, error) {
	w, err := available(ctx, tx, companyID, o)
	if err != nil {
		return plan{}, err
	}
	if w.city != p.from {
		return plan{}, ErrBusy // it was sent elsewhere in the meantime
	}
	return g.workOut(p, w, g.now()), nil
}

// workOut fills in the stages, times and costs of a trip. It starts when it is
// ordered or when the truck is there, whichever comes later.
func (g *Game) workOut(p plan, w whereabouts, ordered time.Time) plan {
	p.onTrip, p.ordered, p.departs = w.onTrip, ordered, ordered
	if w.since.After(ordered) {
		p.departs = w.since
	}
	hours := w.hours.AfterIdle(sim.EURules, g.clock.Game(w.since), g.clock.Game(p.departs))
	work := tripWork(p.route)
	if p.freight == nil {
		work.Load, work.Unload = 0, 0
	}
	p.segments, p.hoursAfter = sim.PlanTrip(sim.EURules, hours, work)
	p.costs = sim.CostOf(sim.StandardRates, p.route.meters, p.segments)
	return p
}

// Quote previews an order without changing anything.
func (g *Game) Quote(ctx context.Context, companyID int64, o Order) (Quote, error) {
	p, err := g.prepare(ctx, companyID, o)
	if err == nil {
		err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
			p, err = g.complete(ctx, tx, companyID, o, p)
			return err
		})
	}
	if err != nil {
		return Quote{}, err
	}
	if o.Next && !p.onTrip {
		return Quote{}, ErrNotOnTrip
	}
	q := Quote{
		From: p.from, To: p.to, RouteID: p.route.id, Meters: p.route.meters,
		DepartsAt: p.departs.UnixMilli(), ArrivesAt: p.arrives(g.clock).UnixMilli(),
		Income: p.income(g.clock), Costs: p.costs,
	}
	if p.freight != nil {
		q.Penalty = p.freight.reward - q.Income
	}
	q.Profit = q.Income - p.costs.Total()
	for _, s := range p.segments {
		q.Segments = append(q.Segments, g.segmentView(p.departs, s))
	}
	return q, nil
}

func (g *Game) segmentView(departs time.Time, s sim.Segment) SegmentView {
	return SegmentView{
		Kind:      string(s.Kind),
		StartsAt:  departs.Add(g.clock.Real(s.Start)).UnixMilli(),
		EndsAt:    departs.Add(g.clock.Real(s.End)).UnixMilli(),
		DriveFrom: s.DriveFrom.Milliseconds(),
		DriveTo:   s.DriveTo.Milliseconds(),
	}
}

// Dispatch carries out an order. Repeating a call with the same key changes
// nothing, so a double click or a retry cannot start two trips.
func (g *Game) Dispatch(ctx context.Context, companyID int64, o Order, key string) error {
	if o.Next {
		return Invalid("a next load has to be booked, the truck cannot leave with it now")
	}
	if done, err := alreadyDispatched(ctx, g.db, o, key); done || err != nil {
		return err
	}
	p, err := g.prepare(ctx, companyID, o)
	if err == nil {
		err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.start(ctx, tx, companyID, o, p, key) })
	}
	if errors.Is(err, ErrBusy) || errors.Is(err, ErrFreightGone) {
		// The first of two identical requests may have just won.
		if done, err := alreadyDispatched(ctx, g.db, o, key); done || err != nil {
			return err
		}
	}
	if err != nil {
		return err
	}
	g.OnTruckChange(o.TruckID)
	g.wakeWorker()
	return nil
}

func (g *Game) start(ctx context.Context, tx pgx.Tx, companyID int64, o Order, p plan, key string) error {
	p, err := g.complete(ctx, tx, companyID, o, p)
	if err != nil {
		return err
	}
	if p.freight != nil {
		if err := g.take(ctx, tx, companyID, p); err != nil {
			return err
		}
	} else if cash, err := balance(ctx, tx, companyID); err != nil {
		return err
	} else if cash-p.costs.Total() < -sim.Overdraft {
		return ErrNoMoney
	}
	return g.depart(ctx, tx, o.TruckID, p, &key)
}

// depart starts a trip that has been worked out. The key is nil for a trip
// from a booking, which keeps the key itself.
func (g *Game) depart(ctx context.Context, tx pgx.Tx, truckID int64, p plan, key *string) error {
	var freightID *int64
	if p.freight != nil {
		freightID = &p.freight.id
	}
	segments := make([]SegmentView, len(p.segments))
	for i, s := range p.segments {
		segments[i] = g.segmentView(p.departs, s)
	}
	var tripID int64
	if err := tx.QueryRow(ctx, `INSERT INTO trip (truck_id, route_id, idempotency_key, departed_at, arrives_at, hours_after,
			freight_id, fuel, tolls, wages, upkeep)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
		truckID, p.route.id, key, p.departs, p.arrives(g.clock), p.hoursAfter, freightID,
		int64(p.costs.Fuel), int64(p.costs.Tolls), int64(p.costs.Wages), int64(p.costs.Upkeep)).Scan(&tripID); err != nil {
		return err
	}
	for i, s := range segments {
		if _, err := tx.Exec(ctx, `INSERT INTO trip_segment VALUES ($1, $2, $3, $4, $5, $6, $7)`,
			tripID, i, s.Kind, time.UnixMilli(s.StartsAt), time.UnixMilli(s.EndsAt), s.DriveFrom, s.DriveTo); err != nil {
			return err
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE truck SET city_id = NULL WHERE id = $1`, truckID); err != nil {
		return err
	}
	return schedule(ctx, tx, time.UnixMilli(segments[0].EndsAt), segmentEnd, segmentEndPayload{tripID, 0})
}

func alreadyDispatched(ctx context.Context, q querier, o Order, key string) (bool, error) {
	return repeated(q.QueryRow(ctx, `SELECT t.truck_id = $2 AND coalesce(t.freight_id, 0) = $3 AND (t.freight_id IS NOT NULL OR r.to_city = $4)
		FROM trip t JOIN route_cache r ON r.id = t.route_id WHERE t.idempotency_key = $1`,
		key, o.TruckID, o.FreightID, o.To))
}

// repeated reads whether a key was used before, and for the same order.
func repeated(row pgx.Row) (bool, error) {
	var same bool
	err := row.Scan(&same)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err == nil && !same {
		return false, ErrKeyUsed
	}
	return err == nil, err
}
