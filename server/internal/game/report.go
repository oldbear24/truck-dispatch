package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// TripSummary is one line in the list of finished trips.
type TripSummary struct {
	ID          int64     `json:"id"`
	TruckNumber int       `json:"truckNumber"`
	TruckType   string    `json:"truckType"`
	TruckName   string    `json:"truckName"`
	From        string    `json:"from"`
	To          string    `json:"to"`
	FromPlace   *string   `json:"fromPlace"` // without the drive to the load. Null for trips from before there were places.
	ToPlace     *string   `json:"toPlace"`
	Cargo       *string   `json:"cargo"` // null when empty
	Tonnes      *float64  `json:"tonnes"`
	Meters      int64     `json:"meters"` // of all legs
	DepartedAt  int64     `json:"departedAt"`
	ArrivedAt   int64     `json:"arrivedAt"`
	Income      sim.Money `json:"income"` // after the penalty
	Profit      sim.Money `json:"profit"`
	Late        bool      `json:"late"`

	Trailer  *sim.TrailerKind `json:"trailer"`  // behind the truck. Null without one, for a van, and for trips from before there were any.
	TooHeavy float64          `json:"tooHeavy"` // tonnes above the limit at the start, 0 for most

	Stopped *Stopped `json:"stopped"` // the player has ended it before its goal, null for most
	GaveUp  *GaveUp  `json:"gaveUp"`  // the load of such a trip, null for most
}

// TripReport explains the result of a finished trip.
type TripReport struct {
	TripSummary
	Legs     []LegView     `json:"legs"`
	Detours  []DetourView  `json:"detours"`
	Segments []SegmentView `json:"segments"`
	Reward   *sim.Money    `json:"reward"` // null when empty
	DueAt    *int64        `json:"dueAt"`  // the same
	LateBy   int64         `json:"lateBy"` // in game milliseconds, because the penalty counts game hours
	Penalty  sim.Money     `json:"penalty"`
	Costs    sim.TripCosts `json:"costs"`
	Fuel     *FuelView     `json:"fuel"` // null for a trip from before there were tanks

	Fetched *sim.TrailerKind `json:"fetched"` // the trailer that it has taken on the way, null for most

	FromStop *StopRef `json:"fromStop"` // where it began, for one from a stop on the road

	Helpers []HelperOfTrip `json:"serviceTrucks"` // that came from a yard after a breakdown, never null

	Ferries []FerryTrip `json:"ferries,omitempty"`
}

// HelperOfTrip is a service truck that has helped on a trip.
type HelperOfTrip struct {
	Kind        string `json:"kind"` // "own" or "neighbour"
	Name        string `json:"name"`
	CompanyID   int64  `json:"companyId"`
	CompanyName string `json:"companyName"`
}

const tripListLength = 50

// The money comes from the ledger and is not worked out again, so a report
// always matches the bank statement. Trips from before version 0.3.0 have none.
const finishedTrips = `SELECT t.id, k.number, k.type, k.name, t.from_city, t.to_city, e.from_place, e.to_place, f.cargo, f.tonnes,
		(SELECT sum(r.meters)::bigint FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id) + t.extra_meters, t.departed_at, t.arrives_at,
		f.reward, f.due_at, (SELECT json_object_agg(e.account, -e.amount) FROM money_transaction m
			JOIN ledger_entry e ON e.transaction_id = m.id WHERE m.trip_id = t.id AND e.account <> 'cash'),
		(SELECT r.kind FROM trailer r WHERE r.id = CASE WHEN t.freight_id IS NULL THEN t.trailer_id ELSE coalesce(t.fetches, t.trailer_id) END), t.stopped,
		(SELECT json_build_object('cargo', x.cargo, 'tonnes', x.tonnes, 'from', x.from_city, 'to', x.to_city, 'reward', x.reward, 'penalty', t.penalty) FROM freight x WHERE x.id = t.gave_up)
	FROM trip t JOIN truck k ON k.id = t.truck_id LEFT JOIN freight f ON f.id = t.freight_id
		LEFT JOIN LATERAL (SELECT r.from_place, r.to_place FROM trip_leg l JOIN route_cache r ON r.id = l.route_id
			WHERE l.trip_id = t.id ORDER BY l.seq DESC LIMIT 1) e ON true
	WHERE k.company_id = $1 AND t.state = 'done'`

// FinishedTrips returns a company's latest finished trips, newest first.
func (g *Game) FinishedTrips(ctx context.Context, companyID int64) ([]TripSummary, error) {
	rows, err := g.db.Query(ctx, finishedTrips+` ORDER BY t.arrives_at DESC, t.id DESC LIMIT $2`, companyID, tripListLength)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (TripSummary, error) {
		r, err := g.scanReport(row)
		return r.TripSummary, err
	})
}

// TripReport returns one finished trip. Another company's trip counts as not
// found, and so does one that is still on the road.
func (g *Game) TripReport(ctx context.Context, companyID, tripID int64) (TripReport, error) {
	r, err := g.scanReport(g.db.QueryRow(ctx, finishedTrips+` AND t.id = $2`, companyID, tripID))
	if errors.Is(err, pgx.ErrNoRows) {
		return r, fmt.Errorf("trip: %w", ErrNotFound)
	} else if err != nil {
		return r, err
	}
	var stages []storedStage
	var use *tankUse
	err = g.db.QueryRow(ctx, `SELECT `+tripLegs+`, `+tripSegments+`, `+tripDetours+`, t.tank, (SELECT coalesce(json_agg(json_build_object('kind', j.kind, 'name', s.name, 'companyId', c.id, 'companyName', c.name) ORDER BY j.id), '[]')
			FROM service_job j JOIN incident i ON i.id = j.incident_id JOIN service_truck s ON s.id = j.service_truck_id JOIN yard y ON y.id = s.yard_id JOIN company c ON c.id = y.company_id WHERE i.trip_id = t.id), (SELECT r.kind FROM trailer r WHERE r.id = t.fetches), t.from_stop
		FROM trip t WHERE t.id = $1`, tripID).Scan(&r.Legs, &stages, &r.Detours, &use, &r.Helpers, &r.Fetched, &r.FromStop)
	r.Segments, r.Detours, r.Fuel = viewsOf(stages), listed(r.Detours), use.view()
	r.Ferries = g.ownFerries(g.ferriesOn(r.Legs, r.Segments), r.Costs.Ferry, nil)
	return r, err
}

func (g *Game) scanReport(row pgx.Row) (TripReport, error) {
	var r TripReport
	var departed, arrived time.Time
	var reward *int64
	var due *time.Time
	var money map[string]sim.Money
	if err := row.Scan(&r.ID, &r.TruckNumber, &r.TruckType, &r.TruckName, &r.From, &r.To, &r.FromPlace, &r.ToPlace, &r.Cargo, &r.Tonnes, &r.Meters, &departed, &arrived,
		&reward, &due, &money, &r.Trailer, &r.Stopped, &r.GaveUp); err != nil {
		return r, err
	}
	if r.Tonnes != nil && r.TruckType == sim.Truck.ID {
		r.TooHeavy = sim.TooHeavy(*r.Tonnes)
	}
	r.DepartedAt, r.ArrivedAt = departed.UnixMilli(), arrived.UnixMilli()
	r.Income = money["freight"]
	r.Costs = sim.TripCosts{Fuel: -money["fuel"], Tolls: -money["tolls"], Wages: -money["wages"], Upkeep: -money["upkeep"], Dispatcher: -money["dispatcher"], Service: -money["service"],
		Fines: -money["fines"], Ferry: -money["ferry"]}
	r.Profit = r.Income - r.Costs.Total()
	if reward != nil {
		r.Reward, r.DueAt = new(sim.Money(*reward)), new(due.UnixMilli())
		r.Penalty = *r.Reward - r.Income
		if late := lateness(g.clock, arrived, *due); late > 0 {
			r.Late, r.LateBy = true, ceilMillis(late)
		}
	}
	return r, nil
}

// ceilMillis never turns a late delivery into one that is late by nothing.
func ceilMillis(d time.Duration) int64 { return int64((d + time.Millisecond - 1) / time.Millisecond) }
