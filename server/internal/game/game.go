// Package game runs the world: it applies player commands and processes timed
// events, always inside database transactions.
package game

import (
	"context"
	"errors"
	"fmt"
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
	wake   chan struct{}

	// OnTruckChange is called after a change is committed. Set it before Run.
	OnTruckChange func(truckID int64)
}

type Config struct {
	Speed float64          // used only when the world is created
	Now   func() time.Time // defaults to the system clock
}

func New(ctx context.Context, db *pgxpool.Pool, router Router, cfg Config) (*Game, error) {
	if cfg.Now == nil {
		cfg.Now = time.Now
	}
	if cfg.Speed == 0 {
		cfg.Speed = sim.DefaultSpeed
	}
	clock, err := createWorld(ctx, db, cfg.Now().Truncate(time.Millisecond), cfg.Speed)
	if err != nil {
		return nil, fmt.Errorf("create world: %w", err)
	}
	return &Game{
		db: db, router: router, clock: clock,
		// Milliseconds everywhere, so browser, server and database agree exactly.
		now:           func() time.Time { return cfg.Now().Truncate(time.Millisecond) },
		wake:          make(chan struct{}, 1),
		OnTruckChange: func(int64) {},
	}, nil
}

type querier interface {
	Query(ctx context.Context, sql string, args ...any) (pgx.Rows, error)
	QueryRow(ctx context.Context, sql string, args ...any) pgx.Row
}

type plan struct {
	from       string
	routeID    int64
	meters     int64
	departs    time.Time
	segments   []sim.Segment
	hoursAfter sim.DriverHours
}

type cachedRoute struct {
	id     int64
	meters int64
	drive  time.Duration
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

// planTrip works out the trip a truck would make if it left now.
func (g *Game) planTrip(ctx context.Context, q querier, companyID, truckID int64, to string, r cachedRoute, from string) (plan, error) {
	var city *string
	var hours sim.DriverHours
	var hoursAt time.Time
	// Locks the truck when q is a transaction, so two commands cannot both send it.
	err := q.QueryRow(ctx, `SELECT city_id, hours, hours_at FROM truck WHERE id = $1 AND company_id = $2 FOR UPDATE`,
		truckID, companyID).Scan(&city, &hours, &hoursAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return plan{}, fmt.Errorf("truck: %w", ErrNotFound)
	} else if err != nil {
		return plan{}, err
	}
	if city == nil || *city != from {
		return plan{}, ErrBusy
	}
	now := g.now()
	hours = hours.AfterIdle(sim.EURules, g.clock.Game(hoursAt), g.clock.Game(now))
	segments, after := sim.PlanTrip(sim.EURules, hours, sim.TripWork{Load: handlingTime, Drive: r.drive, Unload: handlingTime})
	return plan{from: from, routeID: r.id, meters: r.meters, departs: now, segments: segments, hoursAfter: after}, nil
}

// startRoute finds where the truck stands and the route it would take. Another
// company's truck counts as not found.
func (g *Game) startRoute(ctx context.Context, companyID, truckID int64, to string) (string, cachedRoute, error) {
	var from *string
	err := g.db.QueryRow(ctx, `SELECT city_id FROM truck WHERE id = $1 AND company_id = $2`, truckID, companyID).Scan(&from)
	switch {
	case errors.Is(err, pgx.ErrNoRows):
		return "", cachedRoute{}, fmt.Errorf("truck: %w", ErrNotFound)
	case err != nil:
		return "", cachedRoute{}, err
	case from == nil:
		return "", cachedRoute{}, ErrBusy
	case *from == to:
		return "", cachedRoute{}, ErrSameCity
	}
	r, err := g.route(ctx, *from, to)
	return *from, r, err
}

// Quote previews a trip without changing anything.
func (g *Game) Quote(ctx context.Context, companyID, truckID int64, to string) (Quote, error) {
	from, r, err := g.startRoute(ctx, companyID, truckID, to)
	if err != nil {
		return Quote{}, err
	}
	p, err := g.planTrip(ctx, g.db, companyID, truckID, to, r, from)
	if err != nil {
		return Quote{}, err
	}
	q := Quote{From: from, To: to, RouteID: r.id, Meters: r.meters, DepartsAt: p.departs.UnixMilli()}
	for _, s := range p.segments {
		q.Segments = append(q.Segments, g.segmentView(p.departs, s))
	}
	q.ArrivesAt = q.Segments[len(q.Segments)-1].EndsAt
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

// Dispatch sends a truck on a trip. Repeating a call with the same key changes
// nothing, so a double click or a retry cannot start two trips.
func (g *Game) Dispatch(ctx context.Context, companyID, truckID int64, to, key string) error {
	if done, err := g.alreadyDispatched(ctx, g.db, truckID, to, key); done || err != nil {
		return err
	}
	from, r, err := g.startRoute(ctx, companyID, truckID, to)
	if errors.Is(err, ErrBusy) {
		// The first of two identical requests may have just won.
		if done, err := g.alreadyDispatched(ctx, g.db, truckID, to, key); done || err != nil {
			return err
		}
	}
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		p, err := g.planTrip(ctx, tx, companyID, truckID, to, r, from)
		if errors.Is(err, ErrBusy) {
			if done, err := g.alreadyDispatched(ctx, tx, truckID, to, key); done || err != nil {
				return err
			}
		}
		if err != nil {
			return err
		}
		segments := make([]SegmentView, len(p.segments))
		for i, s := range p.segments {
			segments[i] = g.segmentView(p.departs, s)
		}
		arrives := time.UnixMilli(segments[len(segments)-1].EndsAt)
		var tripID int64
		if err := tx.QueryRow(ctx, `INSERT INTO trip (truck_id, route_id, idempotency_key, departed_at, arrives_at, hours_after)
			VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
			truckID, p.routeID, key, p.departs, arrives, p.hoursAfter).Scan(&tripID); err != nil {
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
	})
	if err != nil {
		return err
	}
	g.OnTruckChange(truckID)
	g.wakeWorker()
	return nil
}

func (g *Game) alreadyDispatched(ctx context.Context, q querier, truckID int64, to, key string) (bool, error) {
	var same bool
	err := q.QueryRow(ctx, `SELECT t.truck_id = $2 AND r.to_city = $3 FROM trip t JOIN route_cache r ON r.id = t.route_id
		WHERE t.idempotency_key = $1`, key, truckID, to).Scan(&same)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err == nil && !same {
		return false, ErrKeyUsed
	}
	return err == nil, err
}
