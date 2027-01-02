// Package game runs the world: it applies player commands and processes timed
// events, always inside database transactions.
package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"sync"
	"sync/atomic"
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
	ErrHasPlan   = errors.New("the vehicle has a plan and waits for its next step, take that out of the plan first")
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
	own     *rand.Rand // for everything in the yards, so that nobody else has other luck because of them
	worn    *rand.Rand // the same for breakdowns because of worn parts
	used    *rand.Rand // and for used vehicles
	lookout *rand.Rand // and for the beautiful places
	gates   *rand.Rand // and for the loads for a border
	seas    *rand.Rand // and for those over the sea
	cb      cbRadio    // with one of its own, too
	atlas   atlas
	halves  sync.Map // roads to and from the ports of ferries, see toPort
	closed  sync.Map // ways without a road
	prices  priceList
	records worldRecords
	roads   openTrouble
	shut    openClosures
	checks  checkRate
	chances bool

	nextLoads int       // for each truck. Always sim.NextLoads, only the test with a world of version 0.20.1 changes it.
	laterFee  sim.Money // for giving back a further load. The same goes for sim.LaterCancelFee.

	decideWithin time.Duration // what a new question gets, see sim. Tests of old worlds use another one.

	mapLevel atomic.Int32 // of the route planner, see growths
	mapSeen  atomic.Bool  // the level is known, because the route planner has answered
	notOpen  sync.Map     // ids of the cities that are not on its map yet, or behind a closed border

	behindBorder atomic.Bool                             // the map ends at a border that is still closed in this world, see closedRegions
	regions      func(context.Context) ([]string, error) // see Config.Closed
	borders      chan struct{}                           // somebody has opened one
	behind       atomic.Pointer[behind]                  // what is behind a closed border, see border.go
	waits        sync.Map                                // ids of the parts that are closed although the route planner has them
	planner      planner

	// Own trains, see lines.go. Without them, all of this is empty.
	lines       []line
	isLineTest  bool
	luck        *rand.Rand                    // for the orders and for what happens to the trains
	runways     atomic.Pointer[closedRunways] // that people know of, see line_runways.go
	others      sync.Map                      // other trains, planes and boats by line, see othersOf
	lineNews    atomic.Int64
	lineNewsAll atomic.Int64
	lineNewsOf  sync.Map // by company

	carNews     sync.Map // of the small car, by company
	carNewsLock sync.Mutex

	fuelSecret []byte // see fuel.go

	wake chan struct{}
	look chan struct{} // for a way around a trouble

	loadNews chan struct{} // prices or closed stops have changed, see watchNextLoads
	driven   chan struct{} // a trip may have ended, see keepRoadMap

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
	Own   *rand.Rand       // the same for the yards
	Worn  *rand.Rand       // and for worn parts
	Used  *rand.Rand       // and for used vehicles
	Views *rand.Rand       // and for the beautiful places
	Gates *rand.Rand       // and for the loads for a border
	Seas  *rand.Rand       // for loads over the sea
	Luck  *rand.Rand       // and for the own trains

	// Chances makes that things happen on the road: trouble and breakdowns. Tests
	// want to decide that themselves.
	Chances bool

	// Cities are the only StartCities that come into the world. Without them, all
	// do. Only tests use it, because most of them are much quicker on a small map.
	Cities []string

	// Closed asks for the ids of the parts of the map that are still behind a closed border
	// in this world, see growths. Without it, everything is open that the route planner has.
	Closed func(context.Context) ([]string, error)

	// Lines lets companies have trains. No released world has them yet.
	Lines LinesMode

	// OnlyLines are the only ones that open. Without them, all do whose stops are on the map. Only tests use it.
	OnlyLines []string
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
	if cfg.Own == nil {
		cfg.Own = rand.New(globalSource{})
	}
	if cfg.Worn == nil {
		cfg.Worn = rand.New(globalSource{})
	}
	if cfg.Used == nil {
		cfg.Used = rand.New(globalSource{})
	}
	if cfg.Views == nil {
		cfg.Views = rand.New(globalSource{})
	}
	if cfg.Gates == nil {
		cfg.Gates = rand.New(globalSource{})
	}
	if cfg.Seas == nil {
		cfg.Seas = rand.New(globalSource{})
	}
	if cfg.Luck == nil {
		cfg.Luck = rand.New(globalSource{})
	}
	clock, cities, err := createWorld(ctx, db, cfg.Now().Truncate(time.Millisecond), cfg.Speed, cfg.Rand, cfg.Cities)
	if err != nil {
		return nil, fmt.Errorf("create world: %w", err)
	}
	g := &Game{
		db: db, router: router, clock: clock, borders: make(chan struct{}, 1), regions: cfg.Closed, rng: cfg.Rand, own: cfg.Own, worn: cfg.Worn, used: cfg.Used, lookout: cfg.Views, gates: cfg.Gates, seas: cfg.Seas, luck: cfg.Luck, atlas: cities,
		cb: cbRadio{rng: rand.New(globalSource{}), ears: map[int64]*cbEar{}},
		// Milliseconds everywhere, so browser, server and database agree exactly.
		now:           func() time.Time { return cfg.Now().Truncate(time.Millisecond) },
		wake:          make(chan struct{}, 1),
		look:          make(chan struct{}, 1),
		loadNews:      make(chan struct{}, 1),
		driven:        make(chan struct{}, 1),
		chances:       cfg.Chances,
		nextLoads:     sim.NextLoads,
		laterFee:      sim.LaterCancelFee,
		decideWithin:  sim.DecideWithin,
		OnTruckChange: func(int64) {},
		OnNextChange:  func(int64, int64) {},
	}
	if g.regions == nil {
		g.regions = g.readBorders
	}
	if _, err := g.closedRegions(ctx); err != nil {
		return nil, fmt.Errorf("look at the borders: %w", err)
	}
	if err := errors.Join(g.loadPrices(ctx), g.loadFuelSecret(ctx)); err != nil {
		return nil, fmt.Errorf("load prices: %w", err)
	}
	if err := g.giveSites(ctx); err != nil {
		return nil, fmt.Errorf("give yards a place: %w", err)
	}
	if err := g.giveHomes(ctx); err != nil {
		return nil, fmt.Errorf("give everybody a home: %w", err)
	}
	if err := pgx.BeginFunc(ctx, db, func(tx pgx.Tx) error { return g.givePlates(ctx, tx, 0) }); err != nil {
		return nil, fmt.Errorf("give vehicles their number plates: %w", err)
	}
	if err := g.beginDiaries(ctx); err != nil {
		return nil, fmt.Errorf("begin the diaries: %w", err)
	}
	if err := g.startDays(ctx); err != nil {
		return nil, fmt.Errorf("begin the day: %w", err)
	}
	if err := g.startTrouble(ctx); err != nil {
		return nil, fmt.Errorf("look for trouble on the roads: %w", err)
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
	if err := g.openLines(ctx, cfg.Lines, cfg.OnlyLines...); err != nil {
		return nil, fmt.Errorf("open the lines: %w", err)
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
	To        string `json:"to"`        // only for empty trips: a city, or a sight near the van
	Next      bool   `json:"next"`      // only for quotes: after the trip that the truck is on

	// Start is the place or the stop where the trip begins in the quote that the player has
	// seen, and TrailerID the trailer. If one of them has changed, it is another
	// trip, and nothing happens. Without them, nobody checks.
	Start     string `json:"start"`
	TrailerID int64  `json:"trailerId"`

	// Trailer is the kind to take along on an empty trip. Without one, the truck
	// keeps what it has. A load decides by itself.
	Trailer sim.TrailerKind `json:"trailer"`

	// Fetch is a free trailer in another city, 0 for none. An empty trip leads there and
	// ends with the change. A load that needs this trailer comes after it.
	Fetch int64 `json:"fetch"`

	// GoOn and GiveUp are only for a vehicle that waits at a stop with a load on board. It
	// drives on, or it brings the load to the nearest city. The player has to know the price
	// of that.
	GoOn   bool      `json:"goOn"`
	GiveUp bool      `json:"giveUp"`
	Price  sim.Money `json:"price"`

	Fuel *FuelChoice `json:"fuel"` // null lets the plan decide

	// Service is false to leave out a service that is due, and true to get it even if the
	// load is late then. Null lets the plan decide.
	Service *bool `json:"service"`

	notBefore time.Time // only for a step of a draft, after a rest
}

// whereabouts says where a truck can start its next trip: where it stands, or
// where its current trip ends.
type whereabouts struct {
	vehicle  sim.VehicleType
	crew     sim.Crew
	driverID *int64 // nil if nobody drives it
	isOwner  bool   // the player drives it
	home     *ownHome
	city     string
	place    string          // empty at a stop
	stop     *standing       // where it stands on the road, nil for most. Then the city is only the nearest one.
	later    *time.Time      // its company sees the loads of its goals only some time after it leaves, until then. See lookAfter.
	paused   bool            // with a load on board
	isShown  bool            // in the museum
	turn     *turning        // how the player lets its trip end on the way, nil for most
	since    time.Time       // the arrival there, or the last one of the driver
	arrived  time.Time       // that of the vehicle itself, the zero time if nobody knows
	hours    sim.DriverHours // of the driver, at that moment
	ready    time.Time       // when the driver is there, who may still sit in a train, and the vehicle has nothing else to do
	onTrip   bool            // or it has to wait for its next step
	waits    bool            // it stands in a city, and its next step begins later
	booked   int             // next steps that it has already
	loads    int             // those of them with a load
	leaves   bool            // goes back to the dealer as soon as it stands still
	trailer  *Towed          // nil without one
	tank     sim.Tank
	service  servicing
	bases    bases      // the yards of its company, none for a vehicle at a stop
	homes    bases      // always all of them
	wear     *wearing   // nil if the maintenance is paid with every kilometre
	busy     *time.Time // until then it has something else to do
}

// plan is a trip from one city to another. The legs follow each other without a
// pause. With freight, there is a drive before the main one if the load waits at
// another place than the truck, in the same city or even in another one.
type plan struct {
	vehicle    sim.VehicleType
	driverID   *int64
	from       string // with freight, the city where that waits
	to         string
	start      string // the place, empty at a stop
	fromStop   *standing
	marketAt   *time.Time // when the company sees the loads of the goal, nil for at once
	legs       []leg
	freight    *freightOrder
	onTrip     bool      // the truck has to finish another trip first
	ordered    time.Time // when the player decided
	notBefore  time.Time // the driver rests until then, the zero time for none
	departs    time.Time
	segments   []sim.Segment
	hoursAfter sim.DriverHours
	freeSince  time.Duration // game time from the departure, if the driver was free before the trip was over. Otherwise 0.
	rates      *sim.Rates    // promised with a booking, otherwise those of now
	costs      sim.TripCosts

	byDispatcher bool // who gets something for it
	isFromBefore bool // booked before there were tanks
	after        int  // next loads that come before this one

	takes   *Towed        // another trailer, at the start. Nil to keep the one that the truck has.
	trailer *Towed        // behind the truck on the trip, nil for none
	left    *Towed        // that stays where the trip begins, nil if there was none
	swap    time.Duration // how long the change takes, in game time
	fetch   *fetching     // another one on the way, nil for none
	turn    *turning      // where the player ends it before its goal, nil for most
	parks   []parking     // where it has waited because of that
	sea     []seaFacts    // what it has promised about its ferries when it departed. Nil before that, and for nearly all.
	care    *careFacts    // nil if the maintenance is paid with every kilometre

	base         *base         // the own yard in the city where it begins, or nil
	service      time.Duration // in the workshop there, before everything else. 0 for none.
	papers       time.Duration // how much sooner it is loaded, because the player has a desk
	leftOut      time.Duration // one that is due, but not on this trip
	wantsService *bool         // see Order
	protection   int           // level of the workshop whose service still helps, 0 for none
	perLoad      sim.Money     // for the dispatcher who has booked it

	crew       sim.Crew
	hours      sim.DriverHours // at the departure
	happenings []happening     // on the way, by leg and place. Nil before somebody has looked.
	shut       []shut          // stops on its road that the driver knows to be closed. The same.

	// Worked out with the stages.
	detours  []DetourView
	detourOf []int // for each stage, -1 on the road of the leg
	firstOf  []int // happening of each leg
	extra    int64 // meters of the detours

	comesLater map[int]time.Duration // to the port of a leg, only to see what happens then

	wish *FuelChoice // of the player, nil if there is none
	fuel *fuelFacts  // decided when the trip begins. Nil for one from before there were tanks.
	lost error       // why the wish is not possible

	burns     int64     // ml
	filled    *fuelStop // where it really fills up
	used      sim.Used  // only with facts about the fuel
	tankAfter sim.Tank
}

func (p plan) meters() (sum int64) {
	for _, l := range p.legs {
		sum += l.Meters
	}
	return sum + p.extra
}

func (p plan) arrives(c sim.Clock) time.Time {
	return p.departs.Add(c.Real(p.segments[len(p.segments)-1].End)).Truncate(time.Millisecond) // as it is stored
}

// income is what the customer will pay, less a penalty for a late delivery.
func (p plan) income(c sim.Clock) sim.Money {
	if p.turn != nil && p.turn.Choice != later {
		return -p.turn.Penalty
	}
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
//
// Nobody locks a truck FOR UPDATE. That would also stop those who only write its id
// into another row, such as the papers of a trailer. They hold the trailers, so two
// could wait for each other for ever.
func locate(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (whereabouts, error) {
	var w whereabouts
	var model string
	var city, place *string
	var busy, arrived *time.Time
	err := tx.QueryRow(ctx, `SELECT model, city_id, place_id, driver_id, tank_ml, tank_value, busy_until, at_stop, looks_later_until FROM truck WHERE id = $1 AND company_id = $2 AND gone_at IS NULL FOR NO KEY UPDATE`,
		truckID, companyID).Scan(&model, &city, &place, &w.driverID, &w.tank.Ml, &w.tank.Value, &busy, &w.stop, &w.later)
	if errors.Is(err, pgx.ErrNoRows) {
		return w, fmt.Errorf("truck: %w", ErrNotFound)
	} else if err != nil {
		return w, err
	}
	w.crew = sim.Crew{Model: sim.ModelByID(model), Driver: sim.Usual}
	w.vehicle = w.crew.Model.Type
	if err := tx.QueryRow(ctx, `SELECT `+behindTruck+`, `+serviceOf+`, `+basesOf+`, `+wearOf+`, EXISTS (SELECT FROM museum_stand s WHERE s.truck_id = k.id), `+homeOf+` FROM truck k WHERE k.id = $1`, truckID).Scan(&w.trailer, &w.service, &w.bases, &w.wear, &w.isShown, &w.home); err != nil {
		return w, err
	}
	w.homes, w.busy = w.bases, busy
	// Not joined above: after waiting for the lock, a single statement would
	// still see the driver, the lease and the trip as they were before.
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM lease WHERE truck_id = $1 AND missed >= $2)`, truckID, sim.MissedPayments).Scan(&w.leaves); err != nil {
		return w, err
	}
	if w.driverID != nil {
		if err := tx.QueryRow(ctx, `SELECT `+driverRules+`, hours, hours_at, ready_at, is_owner FROM driver d WHERE id = $1`, *w.driverID).
			Scan(&w.crew.Driver.Wage, &w.crew.Driver.Traits, &w.hours, &w.since, &w.ready, &w.isOwner); err != nil {
			return w, err
		}
	}
	if city != nil {
		w.city, w.place = *city, *place
		// Only the last trip counts: after another one, somebody has put the vehicle there.
		if err := tx.QueryRow(ctx, `SELECT CASE WHEN to_city = $2 THEN arrives_at END FROM trip WHERE truck_id = $1 AND state = 'done' ORDER BY arrives_at DESC, id DESC LIMIT 1`, truckID, w.city).Scan(&arrived); err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return w, err
		} else if arrived != nil {
			w.arrived = *arrived
		}
		if busy != nil && busy.After(w.ready) {
			w.ready = *busy
		}
		if err := tx.QueryRow(ctx, `SELECT count(*), count(freight_id) FROM booking WHERE truck_id = $1 AND state = 'waiting'`, truckID).Scan(&w.booked, &w.loads); err != nil {
			return w, err
		}
		w.waits = w.booked > 0
		w.onTrip = w.waits
		return w, nil
	}
	if w.stop != nil {
		w.city, w.bases = w.stop.City, bases{} // it is not in a yard there
		// What a trip that waits has done to the parts is not in the books of the vehicle yet.
		if err := tx.QueryRow(ctx, `SELECT `+wearAfter+` FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.truck_id = $1 AND t.state = 'paused'`, truckID).Scan(&w.wear); err == nil {
			w.paused = true
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return w, err
		}
		w.onTrip = w.paused
		return w, nil
	}
	w.onTrip = true
	return w, w.afterTrip(ctx, tx, truckID, "active")
}

// afterTrip reads where a trip leads that is on the road or waits at a stop, and how
// everything is there. The caller has locked the truck.
func (w *whereabouts) afterTrip(ctx context.Context, tx pgx.Tx, truckID int64, state string) error {
	err := tx.QueryRow(ctx, `SELECT t.to_city, t.to_place, t.hours_after, t.arrives_at,
			(SELECT count(*) FROM booking b WHERE b.truck_id = t.truck_id AND b.state = 'waiting'),
			(SELECT count(*) FROM booking b WHERE b.truck_id = t.truck_id AND b.state = 'waiting' AND b.freight_id IS NOT NULL), `+tankAfter+`, `+serviceAfter+`, `+trailerAfter+`, `+wearAfter+`, t.plan->'turn'
		FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.truck_id = $1 AND t.state = $2`, truckID, state).
		Scan(&w.city, &w.place, &w.hours, &w.since, &w.booked, &w.loads, &w.tank, &w.service, &w.trailer, &w.wear, &w.turn)
	w.arrived = w.since
	return err
}

// beforeNext is where the next loads of a vehicle begin. That is not where it will stand, if
// it waits at a stop with a load or is going to: then it counts as if it would drive on.
func (g *Game) beforeNext(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (whereabouts, error) {
	w, err := locate(ctx, tx, companyID, truckID)
	if err != nil || !w.paused && !w.turn.isWait() {
		return w, err
	}
	state := "active"
	if w.paused {
		state = paused
	}
	var trip int64
	if err := tx.QueryRow(ctx, `SELECT id FROM trip WHERE truck_id = $1 AND state = $2`, truckID, state).Scan(&trip); err != nil {
		return w, err
	}
	p, err := g.withoutWait(ctx, tx, trip, state)
	if err != nil {
		return w, err
	}
	bases := w.homes
	if err := w.afterTrip(ctx, tx, truckID, state); err != nil {
		return w, err
	}
	w.stop, w.bases, w.paused, w.turn = nil, bases, false, nil
	w.since, w.hours, w.tank = p.arrives(g.clock), p.hoursAfter, p.tankAfter
	w.arrived = w.since
	return w, nil
}

// available locates the truck for an order and checks that it can take it. For a
// next step, that is where the truck will be after all others that it has.
func (g *Game) available(ctx context.Context, tx pgx.Tx, companyID int64, o Order) (whereabouts, error) {
	w, _, err := g.whenFree(ctx, tx, companyID, o, func(w whereabouts) error {
		switch {
		case o.Next && (o.FreightID != 0 || o.To == "") && w.loads >= g.nextLoads:
			return tooManyLoads(g.nextLoads)
		case o.Next && w.booked >= sim.NextSteps:
			return ErrManySteps
		}
		return nil
	})
	return w, err
}

// whenFree does the same with any answer to the question whether there is room for another
// step. It also returns those that are booked.
func (g *Game) whenFree(ctx context.Context, tx pgx.Tx, companyID int64, o Order, isFull func(whereabouts) error) (whereabouts, []plan, error) {
	w, err := locate(ctx, tx, companyID, o.TruckID)
	if err != nil {
		return w, nil, err
	}
	full := isFull(w)
	switch {
	case w.paused:
		return w, nil, ErrPaused
	case w.isShown:
		return w, nil, ErrInMuseum
	case o.Next && w.turn.isOnRoad():
		return w, nil, ErrStopsSoon // it never gets to its old goal, or only after a wait
	case !o.Next && w.waits:
		return w, nil, ErrHasPlan
	case !o.Next && w.onTrip:
		return w, nil, ErrBusy
	case full != nil:
		return w, nil, full
	case w.leaves:
		return w, nil, ErrLeaves
	case w.driverID == nil:
		return w, nil, ErrNoDriver
	}
	if !o.Next || w.booked == 0 {
		return w, nil, nil
	}
	loads, err := waiting(ctx, tx, o.TruckID)
	if err != nil {
		return w, nil, err
	}
	booked := g.follow(w, loads)
	return w.then(booked[len(booked)-1], g.clock), booked, nil
}

// prepare finds the truck, the freight and the roads. It runs outside any
// longer transaction, because a road may have to be calculated first.
func (g *Game) prepare(ctx context.Context, companyID int64, o Order) (plan, error) {
	if o.Next && o.FreightID == 0 && (o.To == "" || o.Fetch != 0) {
		return plan{}, Invalid("only a load or an empty drive to a city can be booked ahead")
	}
	if o.Trailer != "" && (o.FreightID != 0 || trailerNames[o.Trailer] == "") {
		return plan{}, Invalid("choose a trailer from the list, and only for an empty trip")
	}
	wish, err := o.Fuel.checked()
	if err != nil {
		return plan{}, err
	}
	var w whereabouts
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) (err error) {
		w, err = g.available(ctx, tx, companyID, o)
		return err
	})
	if err != nil {
		return plan{}, err
	}
	if o.Start != "" && o.Start != w.start() {
		return plan{}, ErrNewPlan
	}
	return g.outline(ctx, companyID, o, w, wish)
}

// outline finds the freight and the roads of a trip from where a vehicle will be.
func (g *Game) outline(ctx context.Context, companyID int64, o Order, w whereabouts, wish *FuelChoice) (plan, error) {
	var err error
	p := plan{vehicle: w.vehicle, from: w.city, to: o.To, start: w.place, fromStop: w.stop, wish: wish, wantsService: o.Service, notBefore: o.notBefore}
	if o.Fetch != 0 {
		if p, err = g.goToTrailer(ctx, companyID, o, p, w); err != nil {
			return plan{}, err
		}
	}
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
		if p.fetch != nil {
			return p, nil
		}
		if isSight(p.to) {
			return g.toSight(ctx, w, p)
		}
		if p.to == p.from && w.stop == nil && !isSight(p.start) {
			return plan{}, ErrSameCity
		}
		empty, err := g.empty(ctx, w, p.to)
		p.legs = []leg{empty}
		return p, g.whyNoRoad(err, p.from, p.to)
	}
	start := p.start
	if p.fetch != nil {
		start = *p.legs[0].ToPlace
	}
	if p.freight.fromPlace != start {
		var approach leg
		if start == "" {
			approach, err = g.roadFromStop(ctx, w.stop.StopRef, p.freight.fromPlace, roadClass[p.vehicle.ID])
		} else {
			approach, err = g.road(ctx, way{start, p.freight.fromPlace, roadClass[p.vehicle.ID]})
		}
		if err != nil {
			return plan{}, err
		}
		p.legs = append(p.legs, approach)
	}
	main, err := g.offerRoad(ctx, p.freight, roadClass[p.vehicle.ID])
	main.Loaded = true
	p.legs = append(p.legs, main)
	return p, err
}

// start says where a vehicle is: a place, or the id of a stop.
func (w whereabouts) start() string {
	if w.stop != nil {
		return w.stop.ID
	}
	return w.place
}

// complete works out the trip if the player orders it now, and locks the truck.
func (g *Game) complete(ctx context.Context, tx pgx.Tx, companyID int64, o Order, p plan) (plan, error) {
	w, err := g.available(ctx, tx, companyID, o)
	if err != nil {
		return plan{}, err
	}
	if w.start() != (whereabouts{place: p.start, stop: p.fromStop}).start() {
		// It was sent elsewhere in the meantime, or somebody has booked a next load
		// for it. The trip would not be the one that the player has seen.
		if o.Next {
			return plan{}, ErrNewPlan
		}
		return plan{}, ErrBusy
	}
	return g.arrange(ctx, tx, companyID, o, p, w, nil)
}

// arrange works out a trip from where a truck will be, which is locked. Trailers that
// others have in mind already count as taken.
func (g *Game) arrange(ctx context.Context, tx pgx.Tx, companyID int64, o Order, p plan, w whereabouts, taken []int64) (plan, error) {
	kind := o.Trailer
	if p.freight != nil {
		kind = p.freight.trailer
	}
	var err error
	if p.fetch != nil {
		if err = g.reserveTrailer(ctx, tx, companyID, w, p); err == nil && slices.Contains(taken, p.fetch.ID) {
			err = ErrTrailerBusy
		}
	} else {
		p.takes, err = g.hitchOther(ctx, tx, companyID, w, kind, o.Fetch, taken)
	}
	if err != nil {
		return plan{}, err
	}
	if err := lockTank(ctx, tx, &w); err != nil {
		return plan{}, err
	}
	p.after = w.booked
	p = g.workOut(p, w, g.now())
	if o.TrailerID != 0 && (p.trailer == nil || p.trailer.ID != o.TrailerID) {
		return plan{}, ErrNewPlan
	}
	if goal := p.legs[len(p.legs)-1].ToPlace; goal != nil && g.closedUntil(*goal, p.arrives(g.clock)) != nil {
		return plan{}, ErrSightClosed
	}
	return p, p.lost
}

// workOut fills in the stages, times and costs of a trip. It starts when it is
// ordered, when the truck is there or when the driver is, whichever comes last.
func (g *Game) workOut(p plan, w whereabouts, ordered time.Time) plan {
	p.vehicle, p.driverID, p.onTrip, p.ordered, p.departs = w.vehicle, w.driverID, w.onTrip, ordered, ordered
	for _, t := range []time.Time{w.since, w.ready, p.notBefore} {
		if t.After(p.departs) {
			p.departs = t
		}
	}
	p.trailer, p.left, p.swap = w.trailer, nil, 0
	if p.takes != nil {
		p.trailer, p.left, p.swap = p.takes, w.trailer, sim.SwapTime
	}
	rules := sim.EURules
	p.crew = w.crew
	if w.stop == nil { // at a stop, the city is only the nearest one
		help := w.home.helpIn(w.city)
		p.crew.Driver.Breakfast = help.Breakfast()
		if w.isOwner {
			rules = help.Rested(rules)
		}
	}
	p.hours = w.hours.AfterIdle(rules, g.clock.Game(w.since), g.clock.Game(p.departs))
	if p.freight != nil && p.vehicle.ID == sim.Truck.ID {
		p.papers = w.home.helpIn(p.freight.from).Papers(p.freight.handling)
	}
	if p.trailer != nil {
		p.crew.Trailer = sim.TrailerOf(p.trailer.Kind)
	}
	if p.rates == nil {
		p.rates = g.rates()
	}
	if p.isFromBefore {
		p.tankAfter = w.tank
		return g.calculate(p)
	}
	p.fuel = &fuelFacts{Tank: w.tank, Usual: g.rates().FuelPerLitre}
	p.base = w.bases.in(w.city)
	p = g.withCare(p, w)
	p.marketAt = g.opensAt(p, w.later)
	return p
}

// Quote previews an order without changing anything.
func (g *Game) Quote(ctx context.Context, companyID int64, o Order) (Quote, error) {
	if o.GoOn || o.GiveUp {
		return g.quoteOn(ctx, companyID, o)
	}
	o.TrailerID = 0 // the player has seen nothing yet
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
	heard, err := g.Radio(ctx, companyID)
	if err != nil {
		return Quote{}, err
	}
	return g.quoteOf(p, heard), nil
}

// quoteOf is what the player sees of a trip that has been worked out.
func (g *Game) quoteOf(p plan, heard []Heard) Quote {
	q := Quote{
		From: p.from, To: p.to, Meters: p.meters(),
		DepartsAt: p.departs.UnixMilli(), ArrivesAt: p.arrives(g.clock).UnixMilli(),
		Income: p.income(g.clock), Costs: p.costs,
	}
	if p.freight != nil {
		q.Penalty = p.freight.reward - q.Income
	}
	q.Profit, q.MarketAt = p.profit(g.clock), milli(p.marketAt)
	if p.fromStop != nil {
		q.FromStop = &p.fromStop.StopRef
	}
	for _, l := range p.legs {
		q.Legs = append(q.Legs, l.LegView)
	}
	q.Segments, q.Detours, q.Behind = g.views(p), listed(p.detours), p.behind()
	q.Fuel, q.Service, q.Wear, q.Ferries = g.fuelQuote(p), p.serviceQuote(), p.wearQuote(), g.ferriesOfPlan(p)
	if q.Check != nil {
		q.Check.Heard = heardOn(heard, p.legs)
	}
	return q
}

// Dispatch carries out an order. Repeating a call with the same key changes
// nothing, so a double click or a retry cannot start two trips.
func (g *Game) Dispatch(ctx context.Context, companyID int64, o Order, key string) error {
	if o.Next {
		return Invalid("a next load has to be booked, the truck cannot leave with it now")
	}
	if o.GoOn || o.GiveUp {
		return g.dispatchOn(ctx, companyID, o, key)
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
	g.trucksOnLines(companyID)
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
		if err := g.canAffordEmpty(ctx, tx, companyID, p); err != nil {
			return err
		}
	}
	if err := g.depart(ctx, tx, o.TruckID, p, &key); err != nil {
		return err
	}
	return g.askDispatcher(ctx, tx, companyID, o.TruckID)
}

// canAffordEmpty checks a trip that nobody pays for.
func (g *Game) canAffordEmpty(ctx context.Context, tx pgx.Tx, companyID int64, p plan) error {
	if p.vehicle.ID == sim.Van.ID { // it needs this market when it leaves, see welcomeVan, and that comes before the company
		if err := lockMarket(ctx, tx, p.to); err != nil {
			return err
		}
	}
	err := g.canAfford(ctx, tx, companyID, p.costs.Total())
	if !errors.Is(err, ErrNoMoney) {
		return err
	}
	if is, failed := g.isWayOut(ctx, tx, companyID, p); failed != nil || is {
		return failed
	}
	return err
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
	if err := g.onTheWay(ctx, tx, companyID, func(costs, income sim.Money) { loss += max(costs-income, 0) }); err != nil {
		return err
	}
	if cash-loss < -sim.Overdraft {
		return ErrNoMoney
	}
	return nil
}

// onTheWay calls a function for each trip on the road, at a stop or planned for later. What they cost and bring is
// only booked when they are over.
func (g *Game) onTheWay(ctx context.Context, q querier, companyID int64, each func(costs, income sim.Money)) error {
	rows, err := q.Query(ctx, `SELECT t.id IS NOT NULL, coalesce(t.fuel + t.tolls + t.wages + t.upkeep + t.dispatcher + t.service + t.fines + t.ferry + t.penalty, 0), coalesce(f.reward, 0), coalesce(f.due_at, t.arrives_at, now()), coalesce(t.arrives_at, now()), `+nextLoads+`
		FROM truck k LEFT JOIN trip t ON t.truck_id = k.id AND t.state IN ($1, 'paused') LEFT JOIN freight f ON f.id = t.freight_id LEFT JOIN driver d ON d.id = k.driver_id
		WHERE k.company_id = $2 AND (t.id IS NOT NULL OR EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting'))`, "active", companyID)
	if err != nil {
		return err
	}
	var isUnderWay bool
	var costs, reward int64
	var due, arrives time.Time
	var data []byte
	_, err = pgx.ForEachRow(rows, []any{&isUnderWay, &costs, &reward, &due, &arrives, &data}, func() error {
		if isUnderWay {
			each(sim.Money(costs), sim.Payment(sim.Money(reward), lateness(g.clock, arrives, due)))
		}
		next, err := g.nextViews(data, nil, nil)
		for _, n := range next {
			each(n.Costs.Total(), n.Income)
		}
		return err
	})
	return err
}

// depart starts a trip that has been worked out. The key is nil for a trip
// from a booking, which keeps the key itself.
func (g *Game) depart(ctx context.Context, tx pgx.Tx, truckID int64, p plan, key *string) error {
	var freightID *int64
	if p.freight != nil {
		freightID = &p.freight.id
	}
	segments := g.views(p)
	// A booking from before version 0.6.0 has a road without places. The truck
	// still ends where its freight has to go.
	to := p.legs[len(p.legs)-1].ToPlace
	if to == nil {
		to = &p.freight.toPlace
	}
	var trailerID, leftID, fetchID *int64
	if p.trailer != nil {
		trailerID = &p.trailer.ID
	}
	if p.left != nil {
		leftID = &p.left.ID
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM truck WHERE id = $1`, truckID).Scan(&companyID); err != nil {
		return err
	}
	if p.fetch != nil {
		fetchID = &p.fetch.ID
	}
	if p.takes != nil || p.fetch != nil {
		// Before the trip is there: it names two trailers, and that alone stops whoever
		// wants to change them and has this lock already.
		if err := lockTrailers(ctx, tx, companyID); err != nil {
			return err
		}
	}
	worn := p.strain()
	p.sea = p.promisesOfSea(g)
	var tripID int64
	if err := tx.QueryRow(ctx, `INSERT INTO trip (truck_id, from_city, to_city, to_place, idempotency_key, departed_at, arrives_at, hours_after,
			freight_id, fuel, tolls, wages, upkeep, driver_id, by_dispatcher, dispatcher, extra_meters, plan, trailer_id, left_trailer, tank, fetches, from_stop, opens_market, market_at, worn_meters, worn_meter_tonnes, ferry)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28) RETURNING id`,
		truckID, p.from, p.to, to, key, p.departs, p.arrives(g.clock), p.hoursAfter, freightID,
		int64(p.costs.Fuel), int64(p.costs.Tolls), int64(p.costs.Wages), int64(p.costs.Upkeep), p.driverID, p.byDispatcher, int64(p.costs.Dispatcher), p.extra, factsOf(p), trailerID, leftID, p.tankUse(), fetchID, p.fromStop, p.marketAt == nil, p.marketAt, worn.Meters, worn.MeterTonnes, int64(p.costs.Ferry)).Scan(&tripID); err != nil {
		return err
	}
	for i, l := range p.legs {
		if _, err := tx.Exec(ctx, `INSERT INTO trip_leg (trip_id, seq, route_id, loaded) VALUES ($1, $2, $3, $4)`, tripID, i, l.RoadID, l.Loaded); err != nil {
			return err
		}
	}
	if err := g.store(ctx, tx, tripID, p, segments); err != nil {
		return err
	}
	if err := swap(ctx, tx, truckID, p); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE truck SET city_id = NULL, place_id = NULL, at_stop = NULL, busy_with = NULL, busy_until = NULL WHERE id = $1`, truckID); err != nil {
		return err
	}
	if p.takes != nil {
		if err := sendTrailersBack(ctx, tx, truckID, p.ordered); err != nil { // the one that stays here
			return err
		}
	}
	if err := schedule(ctx, tx, time.UnixMilli(segments[0].EndsAt), segmentEnd, segmentEndPayload{tripID, 0}); err != nil {
		return err
	}
	if p.marketAt != nil {
		if err := schedule(ctx, tx, *p.marketAt, marketOpens, marketOpensPayload{tripID}); err != nil {
			return err
		}
	}
	if err := noteWork(ctx, tx, truckID, tripID, p); err != nil {
		return err
	}
	if err := g.leaveYard(ctx, tx, truckID, p); err != nil {
		return err
	}
	if err := g.setOut(ctx, tx, companyID, truckID, tripID, p); err != nil {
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
	return repeated(q.QueryRow(ctx, `SELECT t.truck_id = $2 AND coalesce(t.freight_id, 0) = $3 AND (t.freight_id IS NOT NULL OR $5::bigint <> 0 OR t.to_city = $4) AND $5::bigint IN (0, t.fetches, t.trailer_id)
		FROM trip t WHERE t.idempotency_key = $1`,
		key, o.TruckID, o.FreightID, o.To, o.Fetch))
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
