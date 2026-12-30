package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

// The service trucks of a workshop drive on real roads from the yard to somebody who needs
// help, and back again. That is a job. All its times are worked out once, when somebody
// sends the truck, and nothing changes them any more. So a vehicle that waits for one never
// waits in vain: its trip counts with the same times from that moment on, whatever happens
// to the workshop, the yard or the server.
//
// A service truck is locked before anybody gives it a job, and that is the last lock of
// all. Where they are is public, like that of trucks.

const (
	ownHelp       = "own"       // the player sends a service truck of the company
	neighbourHelp = "neighbour" // or one of another company, which gets money for it
	strangerHelp  = "stranger"  // see calls.go

	serviceDone = "service_done" // somebody pays for a job
)

var (
	ErrServiceBusy = errors.New("this service truck is on its way to somebody already")
	ErrServiceGone = errors.New("this service truck does not work any more, there is no workshop")
)

type serviceDonePayload struct {
	JobID int64 `json:"jobId"`
}

// serviceNames are what the player can change.
var serviceNames = [...]string{"Helper", "Second helper"}

// trucksAt is a subquery for how many service trucks a yard y has. They work as long as the
// buildings do not sleep.
var trucksAt = func() string {
	var each []string
	for _, l := range sim.Workshop.Levels() {
		each = append(each, fmt.Sprint(l.ServiceTrucks))
	}
	return `(SELECT coalesce(max((ARRAY[` + strings.Join(each, ", ") + `])[b.level]), 0) FROM building b JOIN yard_books w ON w.company_id = y.company_id AND NOT w.is_asleep
		WHERE b.yard_id = y.id AND b.kind = 'workshop' AND b.level > 0 AND y.left_at IS NULL)`
}()

// isAway is a condition for a service truck s that has a job at the time in $1.
const isAway = `EXISTS (SELECT FROM service_job j WHERE j.service_truck_id = s.id AND j.back_at > $1)`

// giveServiceTrucks puts them into a yard when its workshop is finished.
func giveServiceTrucks(ctx context.Context, tx pgx.Tx, yardID int64, count int) error {
	for i, name := range serviceNames[:min(count, len(serviceNames))] {
		if _, err := tx.Exec(ctx, `INSERT INTO service_truck (yard_id, number, name) VALUES ($1, $2, $3) ON CONFLICT (yard_id, number) DO NOTHING`, yardID, i+1, name); err != nil {
			return err
		}
	}
	return nil
}

// helper is a free service truck that can come to a vehicle.
type helper struct {
	truck     int64
	yard      int64
	company   int64
	name      string
	road      int64
	near      string
	meters    int64
	drive     time.Duration // game time
	isAnOwner bool          // of the vehicle, too
}

// comes is how long it takes from the order until it is there, in game time.
func (h helper) comes() time.Duration { return sim.ServiceTruckStarts + h.drive }

func (h helper) price() sim.Money {
	if h.isAnOwner {
		return sim.ServiceDrive(h.meters)
	}
	return sim.NeighbourHelp(h.meters)
}

// helpers returns the service trucks that could come to a breakdown now, the nearest first.
func (g *Game) helpers(ctx context.Context, q querier, incident, companyID int64) ([]helper, error) {
	rows, err := q.Query(ctx, `SELECT s.id, y.id, y.company_id, s.name, r.id, r.meters, r.drive_ms, (SELECT m.near FROM driver_message m WHERE m.incident_id = o.incident_id), y.company_id = $3
		FROM help_road o JOIN yard y ON y.id = o.yard_id AND y.site_id = o.site_id JOIN service_truck s ON s.yard_id = y.id JOIN route_cache r ON r.id = o.route_id
		WHERE o.incident_id = $2 AND (y.company_id = $3 OR s.helps_others) AND s.number <= `+trucksAt+` AND NOT `+isAway+` ORDER BY r.drive_ms, s.id`, g.now(), incident, companyID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (h helper, err error) {
		var drive int64
		var near *string
		err = row.Scan(&h.truck, &h.yard, &h.company, &h.name, &h.road, &h.meters, &drive, &near, &h.isAnOwner)
		if h.drive, h.near = ms(drive), "here"; near != nil {
			h.near = *near
		}
		return h, err
	})
}

// pickHelper returns the nearest one for an answer, or a certain one if the player has seen
// that. It returns nil if there is none.
func pickHelper(list []helper, choice string, truck int64) *helper {
	i := slices.IndexFunc(list, func(h helper) bool { return h.isAnOwner == (choice == ownHelp) && (truck == 0 || h.truck == truck) })
	if i < 0 {
		return nil
	}
	return &list[i]
}

// lockHelpers reads the helpers again when nobody else can give them a job any more.
func (g *Game) lockHelpers(ctx context.Context, tx pgx.Tx, incident, companyID int64) ([]helper, error) {
	list, err := g.helpers(ctx, tx, incident, companyID)
	if err != nil || len(list) == 0 {
		return nil, err
	}
	var ids []int64
	for _, h := range list {
		ids = append(ids, h.truck)
	}
	if _, err := tx.Exec(ctx, `SELECT FROM service_truck WHERE id = ANY ($1) ORDER BY id FOR UPDATE`, ids); err != nil {
		return nil, err
	}
	return g.helpers(ctx, tx, incident, companyID)
}

// sendHelper gives a service truck the job that a trip counts with from now on. The plan is
// already the new one, and the caller has locked the service truck.
func (g *Game) sendHelper(ctx context.Context, tx pgx.Tx, x helper, p plan, incident int64) error {
	i := slices.IndexFunc(p.happenings, func(h happening) bool { return h.id == incident })
	stage := slices.IndexFunc(p.segments, func(s sim.Segment) bool { return s.Kind == sim.Repair && s.Hold > 0 && p.firstOf[s.Leg]+s.Hold-1 == i })
	if i < 0 || stage < 0 {
		return ErrTooLate
	}
	h := p.happenings[i]
	b, ok := sim.BreakdownByID(h.cause)
	if !ok {
		return fmt.Errorf("unknown breakdown %q", h.cause)
	}
	// It is ready in the moment in which the vehicle drives on.
	ready := p.departs.Add(g.clock.Real(p.segments[stage].End)).Truncate(time.Millisecond)
	there := ready.Add(-g.clock.Real(b.Takes)).Truncate(time.Millisecond)
	j := job{kind: neighbourHelp, incident: &h.id, truck: x.truck, road: x.road, near: x.near, cause: h.cause, pays: h.price, costs: sim.ServiceDrive(x.meters),
		starts: there.Add(-g.clock.Real(x.drive)).Truncate(time.Millisecond), there: there, ready: ready, back: ready.Add(g.clock.Real(x.drive)).Truncate(time.Millisecond)}
	if x.isAnOwner {
		j.kind, j.pays = ownHelp, 0
	}
	_, err := g.beginJob(ctx, tx, j)
	return err
}

// job is what a service truck does once.
type job struct {
	kind           string
	incident, call *int64
	truck, road    int64
	near, cause    string
	pays, costs    sim.Money

	starts, there, ready, back time.Time
}

func (g *Game) beginJob(ctx context.Context, tx pgx.Tx, j job) (id int64, err error) {
	if err := tx.QueryRow(ctx, `INSERT INTO service_job (service_truck_id, kind, incident_id, call_id, route_id, near, cause, pays, costs, starts_at, there_at, ready_at, back_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) RETURNING id`,
		j.truck, j.kind, j.incident, j.call, j.road, j.near, j.cause, int64(j.pays), int64(j.costs), j.starts, j.there, j.ready, j.back).Scan(&id); err != nil {
		return 0, err
	}
	if j.kind == ownHelp {
		return id, nil // the trip pays for it
	}
	return id, schedule(ctx, tx, j.ready, serviceDone, serviceDonePayload{id})
}

var causeNames = map[string]string{"flat_tyre": "Flat tyre", "battery": "Empty battery", "hose": "Broken brake hose", "belt": "Broken belt", "lights": "No lights"}

// payForJob books what somebody pays for the help, and what the drive has cost.
func (g *Game) payForJob(ctx context.Context, tx pgx.Tx, p serviceDonePayload) (owner int64, err error) {
	var yard, pays, costs int64
	var cause, near string
	var ready time.Time
	if err := tx.QueryRow(ctx, `SELECT y.company_id, y.id, j.pays, j.costs, j.cause, j.near, j.ready_at FROM service_job j JOIN service_truck s ON s.id = j.service_truck_id JOIN yard y ON y.id = s.yard_id WHERE j.id = $1`, p.JobID).
		Scan(&owner, &yard, &pays, &costs, &cause, &near, &ready); err != nil {
		return 0, fmt.Errorf("job %d: %w", p.JobID, err)
	}
	return owner, bookAll(ctx, tx, owner, ready, "service_job", about{yard: &yard, what: causeNames[cause] + ", near " + near}, nil,
		entry{"service_income", sim.Money(pays)}, entry{"service", -sim.Money(costs)})
}

// HelperView is a service truck that can come to a vehicle.
type HelperView struct {
	ID        int64  `json:"id"`
	CompanyID int64  `json:"companyId"`
	Name      string `json:"name"`
	ComesAt   int64  `json:"comesAt"` // if somebody sends it now
}

func (g *Game) viewOfHelper(h helper) *HelperView {
	return &HelperView{h.truck, h.company, h.name, g.now().Add(g.clock.Real(h.comes())).UnixMilli()}
}

// ServiceTruckView is a service truck on the map.
type ServiceTruckView struct {
	ID          int64    `json:"id"`
	YardID      int64    `json:"yardId"`
	CompanyID   int64    `json:"companyId"`
	CompanyName string   `json:"companyName"`
	Name        string   `json:"name"`
	Plate       *Plate   `json:"plate"`
	City        string   `json:"city"`
	HelpsOthers *bool    `json:"helpsOthers"` // null for other companies
	Job         *JobView `json:"job"`         // null while it stands in the yard

	// How many strangers it can still help today, from when on it can help new ones, and the
	// same in words. All are null for other companies.
	CallsLeft   *int    `json:"callsLeft"`
	MoreCallsAt *int64  `json:"moreCallsAt"`
	CallsText   *string `json:"callsText"`
}

// callsText says how many strangers a service truck can still help today.
func callsText(left int) string {
	switch left {
	case 0:
		return "The mechanic has done enough for today. New calls come after midnight."
	case 1:
		return "1 more call today."
	}
	return fmt.Sprintf("%d more calls today.", left)
}

// JobView is what a service truck does now. On the way back, it drives the same road the
// other way round.
type JobView struct {
	Kind     string  `json:"kind"`    // "own", "neighbour" or "stranger"
	TruckID  *int64  `json:"truckId"` // the vehicle that waits, null for a stranger
	Vehicle  *string `json:"vehicle"` // of a stranger, otherwise null
	Cause    string  `json:"cause"`
	Near     string  `json:"near"`
	RouteID  string  `json:"routeId"`
	StartsAt int64   `json:"startsAt"`
	ThereAt  int64   `json:"thereAt"`
	ReadyAt  int64   `json:"readyAt"`
	BackAt   int64   `json:"backAt"`

	Pays  *sim.Money `json:"pays"` // to the owner. Both are null for other companies.
	Costs *sim.Money `json:"costs"`
}

// ServiceTrucks returns all of a company, and those of others that are on the road.
func (g *Game) ServiceTrucks(ctx context.Context, viewer int64) ([]ServiceTruckView, error) {
	now := g.now()
	midnight, tomorrow := g.midnights(now)
	rows, err := g.db.Query(ctx, `SELECT s.id, y.id, y.company_id, c.name, s.name, y.city_id, s.helps_others, j.kind, t.truck_id, a.vehicle, j.cause, j.near, r.public_id::text, j.starts_at, j.there_at, j.ready_at, j.back_at, j.pays, j.costs, `+takenToday("$3")+`, `+plateFor(PlateOfServiceTruck, "s.id")+`
		FROM service_truck s JOIN yard y ON y.id = s.yard_id JOIN company c ON c.id = y.company_id
		LEFT JOIN service_job j ON j.service_truck_id = s.id AND j.back_at > $1
		LEFT JOIN route_cache r ON r.id = j.route_id LEFT JOIN incident i ON i.id = j.incident_id LEFT JOIN trip t ON t.id = i.trip_id LEFT JOIN service_call a ON a.id = j.call_id
		WHERE j.id IS NOT NULL OR y.company_id = $2 AND s.number <= `+trucksAt+` ORDER BY s.id`, now, viewer, midnight)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v ServiceTruckView, err error) {
		var helps bool
		var kind, cause, near, route *string
		var j JobView
		var starts, there, ready, back *time.Time
		var pays, costs *int64
		var taken int
		if err := row.Scan(&v.ID, &v.YardID, &v.CompanyID, &v.CompanyName, &v.Name, &v.City, &helps, &kind, &j.TruckID, &j.Vehicle, &cause, &near, &route, &starts, &there, &ready, &back, &pays, &costs, &taken, &v.Plate); err != nil {
			return v, err
		}
		if v.CompanyID == viewer {
			left := max(sim.CallsEachDay-taken, 0)
			v.HelpsOthers, v.CallsLeft, v.MoreCallsAt, v.CallsText = &helps, &left, new(tomorrow.UnixMilli()), new(callsText(left))
		}
		if kind == nil {
			return v, nil
		}
		j.Kind, j.Cause, j.Near, j.RouteID = *kind, *cause, *near, *route
		j.StartsAt, j.ThereAt, j.ReadyAt, j.BackAt = starts.UnixMilli(), there.UnixMilli(), ready.UnixMilli(), back.UnixMilli()
		if v.CompanyID == viewer {
			j.Pays, j.Costs = new(sim.Money(*pays)), new(sim.Money(*costs))
		}
		v.Job = &j
		return v, nil
	})
	if list == nil {
		list = []ServiceTruckView{}
	}
	return list, err
}

// SetServiceTruck changes the name of a service truck, and whether it helps others. What is
// nil stays as it is.
func (g *Game) SetServiceTruck(ctx context.Context, companyID, id int64, name *string, helpsOthers *bool) error {
	if name != nil {
		clean, err := vehicleName(*name)
		if err != nil {
			return err
		}
		name = &clean
	}
	tag, err := g.db.Exec(ctx, `UPDATE service_truck s SET name = coalesce($3, s.name), helps_others = coalesce($4, s.helps_others) FROM yard y WHERE s.id = $1 AND y.id = s.yard_id AND y.company_id = $2`,
		id, companyID, name, helpsOthers)
	if err != nil {
		return err
	} else if tag.RowsAffected() == 0 {
		return fmt.Errorf("service truck: %w", ErrNotFound)
	}
	g.OnNextChange(companyID, 0)
	return nil
}

// The roads to a breakdown.

const (
	// As the crow flies. Whoever is further away cannot be there in time.
	nearForOwn       = 110_000.0
	nearForNeighbour = 75_000.0
	yardsAsked       = 2 // of the company, and as many of others

	// besideRoad is how far the end of a road may be from where somebody stands.
	besideRoad = 500.0
)

// findHelp looks for the roads from workshops to vehicles that have just broken down. It
// asks the route planner, so it is no timed event. Until it is done, the player only has
// the answers that are always there.
func (g *Game) findHelp(ctx context.Context) error {
	rows, err := g.db.Query(ctx, `SELECT i.id, i.trip_id, m.company_id FROM incident i JOIN driver_message m ON m.incident_id = i.id JOIN trip t ON t.id = i.trip_id
		WHERE i.kind = 'breakdown' AND i.choice IS NULL AND NOT i.sought_help AND t.state = 'active' AND m.until > $1 ORDER BY i.id`, g.now())
	if err != nil {
		return err
	}
	type task struct{ ID, Trip, Company int64 }
	tasks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[task])
	if err != nil {
		return err
	}
	for _, t := range tasks {
		found, err := g.findHelpFor(ctx, t.Trip, t.ID, t.Company)
		if errors.Is(err, routing.ErrUnavailable) {
			return err // later
		} else if err != nil {
			return fmt.Errorf("trip %d: %w", t.Trip, err)
		}
		if _, err := g.db.Exec(ctx, `UPDATE incident SET sought_help = true WHERE id = $1`, t.ID); err != nil {
			return err
		}
		if found {
			g.OnNextChange(t.Company, 0)
		}
	}
	return nil
}

func (g *Game) findHelpFor(ctx context.Context, tripID, incident, companyID int64) (found bool, err error) {
	var r running
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) (err error) {
		r, err = g.readTrip(ctx, tx, tripID, "active")
		return err
	})
	if errors.Is(err, errNotRunning) {
		return false, nil
	} else if err != nil {
		return false, err
	}
	i := slices.IndexFunc(r.plan.happenings, func(h happening) bool { return h.id == incident })
	if i < 0 {
		return false, nil
	}
	h := r.plan.happenings[i]
	points, err := pointsOf(ctx, g.db, r.plan.legs[h.leg].RoadID)
	if err != nil || len(points) == 0 {
		return false, err
	}
	place := pointAt(points, h.at)
	rows, err := g.db.Query(ctx, `SELECT y.id, y.site_id, y.city_id, y.company_id = $1 FROM yard y WHERE y.site_id IS NOT NULL AND `+trucksAt+` > 0
		AND (y.company_id = $1 OR EXISTS (SELECT FROM service_truck s WHERE s.yard_id = y.id AND s.helps_others)) ORDER BY y.id`, companyID)
	if err != nil {
		return false, err
	}
	type base struct {
		ID         int64
		Site, City string
		IsOwn      bool
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[base])
	if err != nil {
		return false, err
	}
	for _, isOwn := range []bool{true, false} {
		near, longest := nearForNeighbour, sim.LongestNeighbourDrive
		if isOwn {
			near, longest = nearForOwn, sim.LongestOwnDrive
		}
		type start struct {
			base
			at  routing.LonLat
			far float64
		}
		var starts []start
		for _, b := range list {
			s, ok := sites.ByID(b.Site)
			if at := (routing.LonLat{Lon: s.Lon, Lat: s.Lat}); ok && b.IsOwn == isOwn && routing.Distance(at, place) < near {
				starts = append(starts, start{b, at, routing.Distance(at, place)})
			}
		}
		slices.SortStableFunc(starts, func(a, b start) int { return int(a.far - b.far) })
		for _, s := range starts[:min(len(starts), yardsAsked)] {
			road, _, err := g.serviceRoad(ctx, s.City, s.at, place, 0, longest)
			if err != nil {
				return false, err
			}
			if _, err := g.db.Exec(ctx, `INSERT INTO help_road (incident_id, yard_id, site_id, route_id) VALUES ($1, $2, $3, nullif($4, 0)) ON CONFLICT DO NOTHING`, incident, s.ID, s.Site, road); err != nil {
				return false, err
			}
			found = found || road != 0
		}
	}
	return found, nil
}

// serviceRoad asks for the road of a service truck and stores it. The id is 0 if there is
// none, or if it is too short or too long.
func (g *Game) serviceRoad(ctx context.Context, city string, from, to routing.LonLat, shortest, longest time.Duration) (id int64, road routing.Route, err error) {
	road, err = g.planner.ask(ctx, func() (routing.Route, error) { return g.router.Route(ctx, from, to, routing.Van35) })
	if errors.Is(err, routing.ErrNoRoute) {
		return 0, road, nil
	} else if err != nil {
		return 0, road, err
	}
	if road.Drive < shortest || road.Drive > longest || len(road.Points) < 2 || routing.Distance(road.Points[len(road.Points)-1].LonLat, to) > besideRoad {
		return 0, road, nil
	}
	err = g.db.QueryRow(ctx, `INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points, stops, has_looked, detour_to)
		VALUES ($1, $1, $2, $3, $4, $5, '[]', true, 'service') RETURNING id`, city, routing.Van35, road.Meters, road.Drive.Milliseconds(), road.Points).Scan(&id)
	return id, road, err
}

// lookForHelp is one round of everything that service trucks need from the route planner.
func (g *Game) lookForHelp(ctx context.Context) {
	if err := errors.Join(g.findHelp(ctx), g.findSpots(ctx)); err != nil && ctx.Err() == nil {
		slog.Warn("look for the roads of service trucks", "error", err)
	}
}
