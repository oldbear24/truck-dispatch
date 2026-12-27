package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Times in views are real time in Unix milliseconds. Driving progress is in
// game milliseconds and matches the third value of each route point.

type WorldView struct {
	Now    int64   `json:"now"`
	Epoch  int64   `json:"epoch"`
	Speed  float64 `json:"speed"`
	Cities []City  `json:"cities"`
}

type TruckView struct {
	ID          int64     `json:"id"`
	Number      int       `json:"number"` // within the company
	CompanyID   int64     `json:"companyId"`
	CompanyName string    `json:"companyName"`
	CityID      *string   `json:"cityId"`
	Trip        *TripView `json:"trip"`
	Next        *NextView `json:"next"` // null when there is none, and for other companies
}

type TripView struct {
	ID         int64         `json:"id"`
	From       string        `json:"from"`
	To         string        `json:"to"`
	RouteID    int64         `json:"routeId"`
	Meters     int64         `json:"meters"`
	DepartedAt int64         `json:"departedAt"`
	ArrivesAt  int64         `json:"arrivesAt"`
	Segments   []SegmentView `json:"segments"`
	Cargo      *string       `json:"cargo"` // null when empty
	Tonnes     *int          `json:"tonnes"`
	Reward     *sim.Money    `json:"reward"` // null when empty, and for other companies
	DueAt      *int64        `json:"dueAt"`  // the same
	Income     *sim.Money    `json:"income"` // the same, after the penalty for a late delivery
}

type SegmentView struct {
	Kind      string `json:"kind"`
	StartsAt  int64  `json:"startsAt"`
	EndsAt    int64  `json:"endsAt"`
	DriveFrom int64  `json:"driveFrom"`
	DriveTo   int64  `json:"driveTo"`
}

type Quote struct {
	From      string        `json:"from"`
	To        string        `json:"to"`
	RouteID   int64         `json:"routeId"`
	Meters    int64         `json:"meters"`
	DepartsAt int64         `json:"departsAt"`
	ArrivesAt int64         `json:"arrivesAt"`
	Segments  []SegmentView `json:"segments"`
	Income    sim.Money     `json:"income"`  // after the penalty
	Penalty   sim.Money     `json:"penalty"` // for a late delivery
	Costs     sim.TripCosts `json:"costs"`
	Profit    sim.Money     `json:"profit"`
}

func (g *Game) World(ctx context.Context) (WorldView, error) {
	w := WorldView{Now: g.now().UnixMilli(), Epoch: g.clock.Epoch.UnixMilli(), Speed: g.clock.Speed}
	rows, err := g.db.Query(ctx, `SELECT id, name, country, lon, lat FROM city ORDER BY name`)
	if err != nil {
		return w, err
	}
	w.Cities, err = pgx.CollectRows(rows, pgx.RowToStructByPos[City])
	return w, err
}

// tripSegments is a subquery for the stages of trip t.
const tripSegments = `(SELECT json_agg(json_build_object(
		'kind', s.kind,
		'startsAt', (extract(epoch FROM s.starts_at) * 1000)::bigint,
		'endsAt', (extract(epoch FROM s.ends_at) * 1000)::bigint,
		'driveFrom', s.drive_from_ms, 'driveTo', s.drive_to_ms) ORDER BY s.seq)
	FROM trip_segment s WHERE s.trip_id = t.id)`

// Trucks returns all trucks, or only the given ones, as one company sees them:
// what a trip pays and when it is due stays between customer and owner, and
// only the owner knows a truck's next load.
func (g *Game) Trucks(ctx context.Context, viewer int64, ids ...int64) ([]TruckView, error) {
	rows, err := g.db.Query(ctx, `
		SELECT k.id, k.number, k.company_id, o.name, k.city_id, t.id, r.from_city, r.to_city, t.route_id, r.meters, t.departed_at, t.arrives_at,
			f.cargo, f.tonnes, CASE WHEN k.company_id = $2 THEN f.reward END, CASE WHEN k.company_id = $2 THEN f.due_at END,
			`+tripSegments+`, `+nextLoad+`
		FROM truck k
		JOIN company o ON o.id = k.company_id
		LEFT JOIN trip t ON t.truck_id = k.id AND t.state = 'active'
		LEFT JOIN route_cache r ON r.id = t.route_id
		LEFT JOIN freight f ON f.id = t.freight_id
		WHERE $1::bigint[] IS NULL OR k.id = ANY ($1)
		ORDER BY k.id`, ids, viewer)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (TruckView, error) {
		var v TruckView
		var tripID, routeID, meters *int64
		var from, to *string
		var departed, arrives, due *time.Time
		var cargo *string
		var tonnes *int
		var reward *int64
		var segments, nextData []byte
		if err := row.Scan(&v.ID, &v.Number, &v.CompanyID, &v.CompanyName, &v.CityID, &tripID, &from, &to, &routeID, &meters, &departed, &arrives,
			&cargo, &tonnes, &reward, &due, &segments, &nextData); err != nil {
			return v, err
		}
		if tripID == nil {
			return v, nil
		}
		v.Trip = &TripView{ID: *tripID, From: *from, To: *to, RouteID: *routeID, Meters: *meters,
			DepartedAt: departed.UnixMilli(), ArrivesAt: arrives.UnixMilli(), Cargo: cargo, Tonnes: tonnes}
		if reward != nil {
			v.Trip.Reward, v.Trip.DueAt = new(sim.Money(*reward)), new(due.UnixMilli())
			v.Trip.Income = new(sim.Payment(sim.Money(*reward), lateness(g.clock, *arrives, *due)))
		}
		next, err := g.nextView(nextData)
		if err != nil {
			return v, err
		}
		v.Next = next
		return v, json.Unmarshal(segments, &v.Trip.Segments)
	})
}

// RoutePoints returns a route's line as stored: [[lon, lat, driving ms], ...].
func (g *Game) RoutePoints(ctx context.Context, id int64) (json.RawMessage, error) {
	var points []byte
	err := g.db.QueryRow(ctx, `SELECT points FROM route_cache WHERE id = $1`, id).Scan(&points)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("route: %w", ErrNotFound)
	}
	return points, err
}
