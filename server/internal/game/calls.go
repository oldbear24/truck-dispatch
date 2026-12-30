package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

// Strangers who stand beside a road near a yard call the workshop there. The player can
// send a service truck, which gets money for it. Nobody has to: whoever does not answer
// loses nothing, and somebody else helps the stranger.
//
// Where they stand has nothing to do with trouble, weight checks or anything else that will
// happen: it is any point of any road from or to that city, and the same ones come again.

const newCalls = "new_calls" // the workshop of a yard looks whether somebody needs help

type newCallsPayload struct {
	YardID int64 `json:"yardId"`
	At     int64 `json:"at"` // when it is due, so that an event counts only once
}

var (
	ErrCallGone = errors.New("somebody else has helped by now")
	ErrNoSpot   = errors.New("no road to a place near by is known yet, try it again in a minute")
)

const (
	// spotsOfSite is how many places a site has. More would only be more roads to store.
	spotsOfSite = 24
	// In one round, because other roads wait for the route planner, too.
	spotsAtOnce, sitesAtOnce = 3, 4

	nearestSpot, farthestSpot = 3_000.0, 75_000.0 // metres, as the crow flies
	shortestCall              = 5 * time.Minute

	// noSpotsYet is how soon a new workshop looks again, in real time.
	noSpotsYet = time.Minute
	// nobodyThere is the same for one that nobody looks after.
	nobodyThere = time.Hour
)

func (g *Game) nextCalls(ctx context.Context, tx pgx.Tx, yardID int64, at time.Time) error {
	if _, err := tx.Exec(ctx, `UPDATE yard SET calls_at = $2 WHERE id = $1`, yardID, at); err != nil {
		return err
	}
	return schedule(ctx, tx, at, newCalls, newCallsPayload{yardID, at.UnixMilli()})
}

// endCalls takes back the open calls of a yard. A service truck that is on its way goes on.
func endCalls(ctx context.Context, tx pgx.Tx, yardID int64) error {
	_, err := tx.Exec(ctx, `DELETE FROM service_call WHERE yard_id = $1 AND taken_at IS NULL`, yardID)
	return err
}

// bringCalls lets strangers call a workshop. It returns the company if something changed.
func (g *Game) bringCalls(ctx context.Context, tx pgx.Tx, p newCallsPayload) (owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM yard WHERE id = $1`, p.YardID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("yard %d: %w", p.YardID, err)
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	var callsAt *time.Time
	var site *string
	var trucks, free int
	if err := tx.QueryRow(ctx, `SELECT y.calls_at, y.site_id, x.n, (SELECT count(*) FROM service_truck s WHERE s.yard_id = y.id AND s.number <= x.n AND NOT `+isAway+`)
		FROM yard y, LATERAL (SELECT `+trucksAt+` AS n) x WHERE y.id = $2`, g.now(), p.YardID).Scan(&callsAt, &site, &trucks, &free); err != nil {
		return 0, err
	}
	if callsAt == nil || !callsAt.Equal(time.UnixMilli(p.At)) {
		return 0, nil
	}
	now := g.now()
	next := func(d time.Duration) error { return g.nextCalls(ctx, tx, p.YardID, now.Add(d)) }
	tag, err := tx.Exec(ctx, `DELETE FROM service_call WHERE yard_id = $1 AND taken_at IS NULL AND until <= $2`, p.YardID, now)
	if err != nil {
		return 0, err
	}
	if tag.RowsAffected() > 0 {
		owner = companyID
	}
	b, err := readBooks(ctx, tx, companyID)
	if err != nil {
		return 0, err
	}
	if trucks == 0 || site == nil || b == nil || now.After(b.seen.Add(sim.CallsWait)) {
		return owner, next(nobodyThere)
	}
	if free == 0 {
		return owner, next(sim.NewCalls)
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM service_call WHERE yard_id = $1 AND taken_at IS NULL`, p.YardID).Scan(&open); err != nil {
		return 0, err
	}
	for range sim.MoreCalls(g.own, open) {
		if err := g.addCall(ctx, tx, p.YardID, *site); errors.Is(err, ErrNoSpot) {
			g.lookAround()
			return owner, next(noSpotsYet)
		} else if err != nil {
			return 0, err
		}
		owner = companyID
	}
	return owner, next(sim.NewCalls)
}

// addCall puts a stranger at one of the places of a site where nobody stands yet.
func (g *Game) addCall(ctx context.Context, tx pgx.Tx, yardID int64, site string) error {
	rows, err := tx.Query(ctx, `SELECT p.id, r.meters FROM call_spot p JOIN route_cache r ON r.id = p.route_id
		WHERE p.site_id = $1 AND NOT EXISTS (SELECT FROM service_call c WHERE c.spot_id = p.id AND c.yard_id = $2 AND c.until > $3) ORDER BY p.id`, site, yardID, g.now())
	if err != nil {
		return err
	}
	type spot struct{ ID, Meters int64 }
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[spot])
	if err != nil {
		return err
	}
	if len(list) == 0 {
		return ErrNoSpot
	}
	s := list[g.own.IntN(len(list))]
	c := sim.NewCall(g.own, s.Meters)
	pays := max(c.Pays*sim.Money(g.yardPrices().calls)/100, sim.ServiceDrive(s.Meters))
	_, err = tx.Exec(ctx, `INSERT INTO service_call (yard_id, spot_id, cause, vehicle, work_ms, pays, began_at, until) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		yardID, s.ID, c.Cause, c.Vehicle, c.Work.Milliseconds(), int64(pays), g.now(), g.now().Add(c.Waits))
	return err
}

// AddCall lets somebody call a workshop now, for an admin. The also function runs in the
// same transaction.
func (g *Game) AddCall(ctx context.Context, yardID int64, also func(tx pgx.Tx, f FinishedYard) error) error {
	var companyID int64
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		f := FinishedYard{ID: yardID}
		var site *string
		var trucks int
		if err := tx.QueryRow(ctx, `SELECT c.id, c.name, y.city_id, y.site_id, `+trucksAt+` FROM yard y JOIN company c ON c.id = y.company_id WHERE y.id = $1 AND y.left_at IS NULL`, yardID).
			Scan(&companyID, &f.Company, &f.City, &site, &trucks); err != nil {
			return missing("yard", err)
		}
		if trucks == 0 || site == nil {
			return ErrServiceGone
		}
		if err := lockYards(ctx, tx, companyID); err != nil {
			return err
		}
		if err := g.addCall(ctx, tx, yardID, *site); err != nil {
			return err
		}
		return also(tx, f)
	})
	if err == nil {
		g.OnNextChange(companyID, 0)
	}
	return err
}

// CallView is somebody who waits for help. Only the company of the yard sees them.
type CallView struct {
	ID           int64     `json:"id"`
	YardID       int64     `json:"yardId"`
	Cause        string    `json:"cause"`
	Vehicle      string    `json:"vehicle"`
	Near         string    `json:"near"`
	Lon          float64   `json:"lon"`
	Lat          float64   `json:"lat"`
	RouteID      string    `json:"routeId"`
	Km           int64     `json:"km"`           // there
	DriveMinutes int       `json:"driveMinutes"` // the same, of the game
	ThereAt      int64     `json:"thereAt"`      // if somebody sends a service truck now
	WorkMinutes  int       `json:"workMinutes"`
	Pays         sim.Money `json:"pays"`
	Costs        sim.Money `json:"costs"` // of the drive there and back
	Until        int64     `json:"until"`
}

// Calls returns who waits for a service truck of a company.
func (g *Game) Calls(ctx context.Context, companyID int64) ([]CallView, error) {
	now := g.now()
	rows, err := g.db.Query(ctx, `SELECT c.id, y.id, c.cause, c.vehicle, p.near, p.lon, p.lat, r.public_id::text, r.meters, r.drive_ms, c.work_ms, c.pays, c.until
		FROM service_call c JOIN yard y ON y.id = c.yard_id JOIN call_spot p ON p.id = c.spot_id JOIN route_cache r ON r.id = p.route_id
		WHERE y.company_id = $1 AND c.taken_at IS NULL AND c.until > $2 AND `+trucksAt+` > 0 ORDER BY c.id`, companyID, now)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v CallView, err error) {
		var meters, drive, work, pays int64
		var until time.Time
		err = row.Scan(&v.ID, &v.YardID, &v.Cause, &v.Vehicle, &v.Near, &v.Lon, &v.Lat, &v.RouteID, &meters, &drive, &work, &pays, &until)
		v.Km, v.DriveMinutes, v.WorkMinutes = (meters+500)/1000, int(ms(drive).Minutes()+0.5), int(ms(work).Minutes())
		v.ThereAt = now.Add(g.clock.Real(sim.ServiceTruckStarts + ms(drive))).UnixMilli()
		v.Pays, v.Costs, v.Until = sim.Money(pays), sim.ServiceDrive(meters), until.UnixMilli()
		return v, err
	})
	if list == nil {
		list = []CallView{}
	}
	return list, err
}

// TakeCall sends a service truck to a stranger. Repeating it with the same key changes
// nothing.
func (g *Game) TakeCall(ctx context.Context, companyID, callID, truckID int64, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "take call", "call": callID, "truck": truckID}, func(tx pgx.Tx) (int64, error) {
		now := g.now()
		j := job{kind: strangerHelp, call: &callID, truck: truckID}
		var yardID, meters, drive, work, pays int64
		var until time.Time
		var taken *time.Time
		// First the call and then the service truck, like everybody.
		err := tx.QueryRow(ctx, `SELECT c.yard_id, c.cause, p.near, p.route_id, r.meters, r.drive_ms, c.work_ms, c.pays, c.until, c.taken_at
			FROM service_call c JOIN yard y ON y.id = c.yard_id JOIN call_spot p ON p.id = c.spot_id JOIN route_cache r ON r.id = p.route_id
			WHERE c.id = $1 AND y.company_id = $2 FOR UPDATE OF c`, callID, companyID).Scan(&yardID, &j.cause, &j.near, &j.road, &meters, &drive, &work, &pays, &until, &taken)
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrCallGone // deleted, or that of somebody else, which nobody has to know
		} else if err != nil {
			return 0, err
		}
		if taken != nil || !until.After(now) {
			return 0, ErrCallGone
		}
		if tag, err := tx.Exec(ctx, `SELECT FROM service_truck WHERE id = $1 AND yard_id = $2 FOR UPDATE`, truckID, yardID); err != nil {
			return 0, err
		} else if tag.RowsAffected() == 0 {
			return 0, fmt.Errorf("service truck: %w", ErrNotFound)
		}
		var works, away bool
		if err := tx.QueryRow(ctx, `SELECT s.number <= `+trucksAt+`, `+isAway+` FROM service_truck s JOIN yard y ON y.id = s.yard_id WHERE s.id = $2`, now, truckID).Scan(&works, &away); err != nil {
			return 0, err
		}
		switch {
		case !works:
			return 0, ErrServiceGone
		case away:
			return 0, ErrServiceBusy
		}
		after := func(t time.Time, d time.Duration) time.Time { return t.Add(g.clock.Real(d)).Truncate(time.Millisecond) }
		j.pays, j.costs = sim.Money(pays), sim.ServiceDrive(meters)
		j.starts = after(now, sim.ServiceTruckStarts)
		j.there = after(j.starts, ms(drive))
		j.ready = after(j.there, ms(work))
		j.back = after(j.ready, ms(drive))
		if _, err := tx.Exec(ctx, `UPDATE service_call SET taken_at = $2 WHERE id = $1`, callID, now); err != nil {
			return 0, err
		}
		return g.beginJob(ctx, tx, j)
	})
	if err == nil {
		g.OnTruckChange(0) // everybody sees it
		g.wakeWorker()
	}
	return err
}

// findSpots looks for places where strangers can stand, for sites that do not have enough
// of them yet. It asks the route planner, so it is no timed event.
func (g *Game) findSpots(ctx context.Context) error {
	rows, err := g.db.Query(ctx, `SELECT site, city FROM (SELECT y.site_id AS site, y.city_id AS city, (SELECT count(*) FROM call_spot p WHERE p.site_id = y.site_id) AS spots
			FROM yard y WHERE y.calls_at IS NOT NULL AND y.site_id IS NOT NULL AND `+trucksAt+` > 0 GROUP BY y.site_id, y.city_id) x
		WHERE spots < $1 ORDER BY spots, random() LIMIT $2`, spotsOfSite, sitesAtOnce) // first those that have none
	if err != nil {
		return err
	}
	type task struct{ Site, City string }
	tasks, err := pgx.CollectRows(rows, pgx.RowToStructByPos[task])
	if err != nil {
		return err
	}
	for _, t := range tasks {
		s, ok := sites.ByID(t.Site)
		if !ok {
			continue
		}
		at := routing.LonLat{Lon: s.Lon, Lat: s.Lat}
		for range spotsAtOnce {
			place, ok, err := g.besideSomeRoad(ctx, t.City, at)
			if err != nil {
				return err
			}
			if !ok {
				continue
			}
			id, road, err := g.serviceRoad(ctx, t.City, at, place, sim.LongestCall)
			if err != nil {
				return err
			}
			if id == 0 || road.Drive < shortestCall {
				continue
			}
			end := road.Points[len(road.Points)-1]
			if _, err := g.db.Exec(ctx, `INSERT INTO call_spot (site_id, route_id, near, lon, lat) VALUES ($1, $2, $3, $4, $5)`, t.Site, id, nearPoint(end.LonLat), end.Lon, end.Lat); err != nil {
				return err
			}
		}
	}
	return nil
}

// besideSomeRoad returns any point of any road from or to a city that is near enough to a
// site.
func (g *Game) besideSomeRoad(ctx context.Context, city string, site routing.LonLat) (place routing.LonLat, ok bool, err error) {
	var points []routing.Point
	err = g.db.QueryRow(ctx, `SELECT points FROM route_cache WHERE (from_city = $1 OR to_city = $1) AND from_city <> to_city AND from_place IS NOT NULL AND NOT is_replaced AND jsonb_array_length(points) > 1
		ORDER BY random() LIMIT 1`, city).Scan(&points)
	if errors.Is(err, pgx.ErrNoRows) {
		return place, false, nil
	} else if err != nil {
		return place, false, err
	}
	end := points[len(points)-1].Drive
	for range 20 {
		place = pointAt(points, time.Duration(g.own.Int64N(int64(max(end, 1)))))
		if d := routing.Distance(place, site); d >= nearestSpot && d <= farthestSpot {
			return place, true, nil
		}
	}
	return place, false, nil
}
