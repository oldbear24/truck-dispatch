// Package game runs the world: it applies player commands and processes timed
// events, always inside database transactions.
package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

var (
	ErrNotFound  = errors.New("not found")
	ErrBusy      = errors.New("the vehicle is already on a trip")
	ErrSameCity  = errors.New("the vehicle is already in that city")
	ErrWrongType = errors.New("this load is for another type of vehicle")
	ErrKeyUsed   = errors.New("this request key was used for another trip")
)

type Router interface {
	Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error)
}

type Game struct {
	db      *pgxpool.Pool
	router  Router
	clock   sim.Clock
	now     func() time.Time
	rng     *rand.Rand
	atlas   atlas
	closed  sync.Map // ways without a road
	prices  priceList
	records worldRecords
	wake    chan struct{}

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
	clock, cities, err := createWorld(ctx, db, cfg.Now().Truncate(time.Millisecond), cfg.Speed, cfg.Rand)
	if err != nil {
		return nil, fmt.Errorf("create world: %w", err)
	}
	g := &Game{
		db: db, router: router, clock: clock, rng: cfg.Rand, atlas: cities,
		// Milliseconds everywhere, so browser, server and database agree exactly.
		now:           func() time.Time { return cfg.Now().Truncate(time.Millisecond) },
		wake:          make(chan struct{}, 1),
		OnTruckChange: func(int64) {},
		OnNextChange:  func(int64, int64) {},
	}
	if err := g.loadPrices(ctx); err != nil {
		return nil, fmt.Errorf("load prices: %w", err)
	}
	if err := g.startDays(ctx); err != nil {
		return nil, fmt.Errorf("begin the day: %w", err)
	}
	if err := g.openMarkets(ctx); err != nil {
		return nil, fmt.Errorf("open markets: %w", err)
	}
	if err := g.offerTrainings(ctx); err != nil {
		return nil, fmt.Errorf("offer training trips: %w", err)
	}
	if err := g.sendFirstLetters(ctx); err != nil {
		return nil, fmt.Errorf("send letters: %w", err)
	}
	return g, nil
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

// Order says where a truck should go: to pick up and deliver freight, or empty
// to a city.
type Order struct {
	TruckID   int64  `json:"truckId"`
	FreightID int64  `json:"freightId"` // 0 drives empty
	To        string `json:"to"`        // only for empty trips
	Next      bool   `json:"next"`      // only for quotes: after the trip that the truck is on

	// Start is the place where the trip begins in the quote that the player has
	// seen. If that has changed, it is another trip, and nothing happens. Without
	// it, nobody checks.
	Start string `json:"start"`
}

// whereabouts says where a truck can start its next trip: where it stands, or
// where its current trip ends.
type whereabouts struct {
	vehicle  sim.VehicleType
	crew     sim.Crew
	driverID *int64 // nil if nobody drives it
	city     string
	place    string
	since    time.Time       // the arrival there, or the last one of the driver
	hours    sim.DriverHours // of the driver, at that moment
	ready    time.Time       // when the driver is there, who may still sit in a train
	onTrip   bool
	booked   int  // next loads that it has already
	leaves   bool // goes back to the dealer as soon as it stands still
}

// plan is a trip from one city to another. The legs follow each other without a
// pause. With freight, there is a drive before the main one if the load waits at
// another place than the truck, in the same city or even in another one.
type plan struct {
	vehicle    sim.VehicleType
	driverID   *int64
	from       string // with freight, the city where that waits
	to         string
	start      string // the place
	legs       []leg
	freight    *freightOrder
	onTrip     bool      // the truck has to finish another trip first
	ordered    time.Time // when the player decided
	departs    time.Time
	segments   []sim.Segment
	hoursAfter sim.DriverHours
	rates      *sim.Rates // promised with a booking, otherwise those of now
	costs      sim.TripCosts

	byDispatcher bool // who gets something for it
	after        int  // next loads that come before this one
}

func (p plan) meters() (sum int64) {
	for _, l := range p.legs {
		sum += l.Meters
	}
	return sum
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

func (p plan) profit(c sim.Clock) sim.Money { return p.income(c) - p.costs.Total() }

// lateness is in game time, and negative for an early delivery.
func lateness(c sim.Clock, arrives, due time.Time) time.Duration {
	return c.Game(arrives).Sub(c.Game(due))
}

// locate finds a truck and locks it until the transaction ends, so that two
// commands cannot both send it. Another company's truck counts as not found.
func locate(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (whereabouts, error) {
	var w whereabouts
	var model string
	var city, place *string
	err := tx.QueryRow(ctx, `SELECT model, city_id, place_id, driver_id FROM truck WHERE id = $1 AND company_id = $2 AND gone_at IS NULL FOR UPDATE`,
		truckID, companyID).Scan(&model, &city, &place, &w.driverID)
	if errors.Is(err, pgx.ErrNoRows) {
		return w, fmt.Errorf("truck: %w", ErrNotFound)
	} else if err != nil {
		return w, err
	}
	w.crew = sim.Crew{Model: sim.ModelByID(model), Driver: sim.Usual}
	w.vehicle = w.crew.Model.Type
	// Not joined above: after waiting for the lock, a single statement would
	// still see the driver, the lease and the trip as they were before.
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM lease WHERE truck_id = $1 AND missed >= $2)`, truckID, sim.MissedPayments).Scan(&w.leaves); err != nil {
		return w, err
	}
	if w.driverID != nil {
		if err := tx.QueryRow(ctx, `SELECT `+driverRules+`, hours, hours_at, ready_at FROM driver d WHERE id = $1`, *w.driverID).
			Scan(&w.crew.Driver.Wage, &w.crew.Driver.Traits, &w.hours, &w.since, &w.ready); err != nil {
			return w, err
		}
	}
	if city != nil {
		w.city, w.place = *city, *place
		return w, nil
	}
	w.onTrip = true
	err = tx.QueryRow(ctx, `SELECT t.to_city, t.to_place, t.hours_after, t.arrives_at,
			(SELECT count(*) FROM booking b WHERE b.truck_id = t.truck_id AND b.state = 'waiting')
		FROM trip t WHERE t.truck_id = $1 AND t.state = 'active'`, truckID).
		Scan(&w.city, &w.place, &w.hours, &w.since, &w.booked)
	return w, err
}

// available locates the truck for an order and checks that it can take it. For a
// next load, that is where the truck will be after all others that it has.
func (g *Game) available(ctx context.Context, tx pgx.Tx, companyID int64, o Order) (whereabouts, error) {
	w, err := locate(ctx, tx, companyID, o.TruckID)
	switch {
	case err != nil:
		return w, err
	case !o.Next && w.onTrip:
		return w, ErrBusy
	case o.Next && w.booked >= sim.NextLoads:
		return w, ErrNextBooked
	case w.leaves:
		return w, ErrLeaves
	case w.driverID == nil:
		return w, ErrNoDriver
	}
	if !o.Next || w.booked == 0 {
		return w, nil
	}
	loads, err := waiting(ctx, tx, o.TruckID)
	if err == nil {
		w = w.then(g.follow(w, loads)[len(loads)-1], g.clock)
	}
	return w, err
}

// prepare finds the truck, the freight and the roads. It runs outside any
// longer transaction, because a road may have to be calculated first.
func (g *Game) prepare(ctx context.Context, companyID int64, o Order) (plan, error) {
	if o.Next && o.FreightID == 0 {
		return plan{}, Invalid("only freight can be booked ahead, not an empty trip")
	}
	var w whereabouts
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
		w, err = g.available(ctx, tx, companyID, o)
		return err
	})
	if err != nil {
		return plan{}, err
	}
	if o.Start != "" && o.Start != w.place {
		return plan{}, ErrNewPlan
	}
	p := plan{vehicle: w.vehicle, from: w.city, to: o.To, start: w.place}
	if o.FreightID != 0 {
		f, err := g.openFreight(ctx, g.db, companyID, o.FreightID)
		if err != nil {
			return plan{}, err
		}
		// Vans stay near a city, and the roads between the cities are not known for
		// them.
		if f.from != p.from && p.vehicle.ID != sim.Truck.ID {
			return plan{}, ErrFreightElsewhere
		}
		if f.vehicle != p.vehicle.ID {
			return plan{}, ErrWrongType
		}
		p.from, p.to, p.freight = f.from, f.to, &f
	}
	if p.freight == nil {
		if p.to == p.from {
			return plan{}, ErrSameCity
		}
		empty, err := g.emptyRoad(ctx, p.vehicle, p.start, p.to)
		p.legs = []leg{empty}
		return p, err
	}
	if p.freight.fromPlace != p.start {
		approach, err := g.road(ctx, way{p.start, p.freight.fromPlace, roadClass[p.vehicle.ID]})
		if err != nil {
			return plan{}, err
		}
		p.legs = append(p.legs, approach)
	}
	main, err := g.road(ctx, way{p.freight.fromPlace, p.freight.toPlace, roadClass[p.vehicle.ID]})
	main.Loaded = true
	p.legs = append(p.legs, main)
	return p, err
}

// complete works out the trip if the player orders it now, and locks the truck.
func (g *Game) complete(ctx context.Context, tx pgx.Tx, companyID int64, o Order, p plan) (plan, error) {
	w, err := g.available(ctx, tx, companyID, o)
	if err != nil {
		return plan{}, err
	}
	if w.place != p.start {
		// It was sent elsewhere in the meantime, or somebody has booked a next load
		// for it. The trip would not be the one that the player has seen.
		if o.Next {
			return plan{}, ErrNewPlan
		}
		return plan{}, ErrBusy
	}
	p.after = w.booked
	return g.workOut(p, w, g.now()), nil
}

// workOut fills in the stages, times and costs of a trip. It starts when it is
// ordered, when the truck is there or when the driver is, whichever comes last.
func (g *Game) workOut(p plan, w whereabouts, ordered time.Time) plan {
	p.vehicle, p.driverID, p.onTrip, p.ordered, p.departs = w.vehicle, w.driverID, w.onTrip, ordered, ordered
	for _, t := range []time.Time{w.since, w.ready} {
		if t.After(p.departs) {
			p.departs = t
		}
	}
	hours := w.hours.AfterIdle(sim.EURules, g.clock.Game(w.since), g.clock.Game(p.departs))
	work := make([]sim.Leg, len(p.legs))
	for i, l := range p.legs {
		work[i] = l.work(p.freight)
	}
	p.segments, p.hoursAfter = sim.PlanTrip(sim.EURules, hours, work...)
	if p.rates == nil {
		p.rates = g.rates()
	}
	p.costs = w.crew.CostOf(*p.rates, p.meters(), p.segments)
	if p.byDispatcher {
		p.costs.Dispatcher = sim.DispatcherPerLoad
	}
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
		From: p.from, To: p.to, Meters: p.meters(),
		DepartsAt: p.departs.UnixMilli(), ArrivesAt: p.arrives(g.clock).UnixMilli(),
		Income: p.income(g.clock), Costs: p.costs,
	}
	if p.freight != nil {
		q.Penalty = p.freight.reward - q.Income
	}
	q.Profit = p.profit(g.clock)
	for _, l := range p.legs {
		q.Legs = append(q.Legs, l.LegView)
	}
	for _, s := range p.segments {
		q.Segments = append(q.Segments, g.segmentView(p.departs, s))
	}
	return q, nil
}

func (g *Game) segmentView(departs time.Time, s sim.Segment) SegmentView {
	return SegmentView{
		Kind:      string(s.Kind),
		Leg:       s.Leg,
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
		if err := g.canAffordLoss(ctx, tx, companyID, p); err != nil {
			return err
		}
	}
	if p.freight == nil {
		if err := g.canAfford(ctx, tx, companyID, p.costs.Total()); err != nil {
			return err
		}
	}
	if err := g.depart(ctx, tx, o.TruckID, p, &key); err != nil {
		return err
	}
	return g.askDispatcher(ctx, tx, companyID, o.TruckID)
}

// canAffordLoss checks a trip with a long empty drive to its load, if the
// customer does not pay enough for both. A load where the truck is can always be
// taken, so that nobody gets stuck.
func (g *Game) canAffordLoss(ctx context.Context, tx pgx.Tx, companyID int64, p plan) error {
	if loss := -p.profit(g.clock); loss > 0 && g.isAway(p) {
		return g.canAfford(ctx, tx, companyID, loss)
	}
	return nil
}

// isAway reports whether the load of a plan waits in another city than the truck.
func (g *Game) isAway(p plan) bool {
	return p.freight != nil && g.atlas.cityOf(p.start) != p.freight.from
}

// canAfford looks at everything that a company will lose money with: trips on the
// road and next loads, together with one more loss. Nobody has paid for them yet.
// The company stays locked, so that two trucks cannot leave at the same moment
// for the same money.
func (g *Game) canAfford(ctx context.Context, tx pgx.Tx, companyID int64, loss sim.Money) error {
	if err := holdCompany(ctx, tx, companyID); err != nil {
		return err
	}
	cash, err := balance(ctx, tx, companyID)
	if err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT t.fuel + t.tolls + t.wages + t.upkeep + t.dispatcher, coalesce(f.reward, 0), coalesce(f.due_at, t.arrives_at), t.arrives_at, `+nextLoads+`
		FROM truck k JOIN trip t ON t.truck_id = k.id AND t.state = $1 LEFT JOIN freight f ON f.id = t.freight_id LEFT JOIN driver d ON d.id = k.driver_id
		WHERE k.company_id = $2`, "active", companyID)
	if err != nil {
		return err
	}
	var costs, reward int64
	var due, arrives time.Time
	var data []byte
	if _, err := pgx.ForEachRow(rows, []any{&costs, &reward, &due, &arrives, &data}, func() error {
		loss += max(sim.Money(costs)-sim.Payment(sim.Money(reward), lateness(g.clock, arrives, due)), 0)
		next, err := g.nextViews(data)
		for _, n := range next {
			loss += max(-n.Profit, 0)
		}
		return err
	}); err != nil {
		return err
	}
	if cash-loss < -sim.Overdraft {
		return ErrNoMoney
	}
	return nil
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
	// A booking from before version 0.6.0 has a road without places. The truck
	// still ends where its freight has to go.
	to := p.legs[len(p.legs)-1].ToPlace
	if to == nil {
		to = &p.freight.toPlace
	}
	var tripID int64
	if err := tx.QueryRow(ctx, `INSERT INTO trip (truck_id, from_city, to_city, to_place, idempotency_key, departed_at, arrives_at, hours_after,
			freight_id, fuel, tolls, wages, upkeep, driver_id, by_dispatcher, dispatcher)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16) RETURNING id`,
		truckID, p.from, p.to, to, key, p.departs, p.arrives(g.clock), p.hoursAfter, freightID,
		int64(p.costs.Fuel), int64(p.costs.Tolls), int64(p.costs.Wages), int64(p.costs.Upkeep), p.driverID, p.byDispatcher, int64(p.costs.Dispatcher)).Scan(&tripID); err != nil {
		return err
	}
	for i, l := range p.legs {
		if _, err := tx.Exec(ctx, `INSERT INTO trip_leg (trip_id, seq, route_id, loaded) VALUES ($1, $2, $3, $4)`, tripID, i, l.RoadID, l.Loaded); err != nil {
			return err
		}
	}
	for i, s := range segments {
		if _, err := tx.Exec(ctx, `INSERT INTO trip_segment (trip_id, seq, kind, leg, starts_at, ends_at, drive_from_ms, drive_to_ms)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
			tripID, i, s.Kind, s.Leg, time.UnixMilli(s.StartsAt), time.UnixMilli(s.EndsAt), s.DriveFrom, s.DriveTo); err != nil {
			return err
		}
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `UPDATE truck SET city_id = NULL, place_id = NULL WHERE id = $1 RETURNING company_id`, truckID).Scan(&companyID); err != nil {
		return err
	}
	if err := schedule(ctx, tx, time.UnixMilli(segments[0].EndsAt), segmentEnd, segmentEndPayload{tripID, 0}); err != nil {
		return err
	}
	if err := g.welcomeVan(ctx, tx, p); err != nil {
		return err
	}
	if p.segments[0].Kind == sim.Rest { // the driver is too tired to load
		return send(ctx, tx, companyID, story.FirstRest, p.departs)
	}
	return nil
}

func alreadyDispatched(ctx context.Context, q querier, o Order, key string) (bool, error) {
	return repeated(q.QueryRow(ctx, `SELECT t.truck_id = $2 AND coalesce(t.freight_id, 0) = $3 AND (t.freight_id IS NOT NULL OR t.to_city = $4)
		FROM trip t WHERE t.idempotency_key = $1`,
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
