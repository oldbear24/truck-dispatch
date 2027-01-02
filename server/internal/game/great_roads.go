package game

import (
	"cmp"
	"context"
	"math"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// A company gets a badge for each great road, with the first finished trip along it. The
// background worker of the road map finds them: first the stored roads that lead there, and
// then the trips on those. So nobody waits for it, and nothing in the game depends on it.

const (
	// besideGreatRoad is how far a line may usually be from the points of a great road, in metres. The
	// two sides of a motorway and two tubes of a tunnel are not as far from each other, and
	// another road does not come so near to all of its points.
	besideGreatRoad = 200

	badgeTripsOnce = 200
)

// along returns where a road leads along a great one, in either direction.
func along(points []routing.Point, r places.GreatRoad) (from, to time.Duration, ok bool) {
	var at []time.Duration
	for _, p := range r.Through {
		t, meters := closest(points, routing.LonLat{Lon: p.Lon, Lat: p.Lat})
		if meters > cmp.Or(r.Beside, besideGreatRoad) {
			return 0, 0, false
		}
		at = append(at, t)
	}
	first, last := at[0], at[len(at)-1]
	for i := 1; i < len(at); i++ {
		if (at[i] > at[i-1]) != (last > first) || at[i] == at[i-1] {
			return 0, 0, false // it only crosses the great road, or comes near to it somewhere
		}
	}
	return min(first, last), max(first, last), true
}

// closest returns when a line is next to a point, and how far away that is in metres.
func closest(points []routing.Point, p routing.LonLat) (at time.Duration, meters float64) {
	const near = 0.01 // degrees. Farther away, nobody has to know it exactly.
	meters = math.Inf(1)
	for i := 1; i < len(points); i++ {
		a, b := points[i-1], points[i]
		if max(a.Lon, b.Lon) < p.Lon-near || min(a.Lon, b.Lon) > p.Lon+near || max(a.Lat, b.Lat) < p.Lat-near || min(a.Lat, b.Lat) > p.Lat+near {
			continue
		}
		ax, ay := routing.Project(a.LonLat, p)
		bx, by := routing.Project(b.LonLat, p)
		dx, dy, share := bx-ax, by-ay, 0.0
		if l := dx*dx + dy*dy; l > 0 {
			share = max(0, min(1, -(ax*dx+ay*dy)/l))
		}
		if d := math.Hypot(ax+share*dx, ay+share*dy); d < meters {
			at, meters = a.Drive+time.Duration(share*float64(b.Drive-a.Drive)), d
		}
	}
	return at, meters
}

// findGreatRoads looks for great roads on some stored roads of any kind.
func findGreatRoads(ctx context.Context, tx pgx.Tx) (int, error) {
	all := places.GreatRoads()
	rows, err := tx.Query(ctx, `SELECT id, points FROM route_cache WHERE great_roads < $1 ORDER BY id LIMIT $2`, len(all), gridAtOnce)
	if err != nil {
		return 0, err
	}
	var id int64
	var points []routing.Point
	var ids []int64
	batch := &pgx.Batch{}
	if _, err := pgx.ForEachRow(rows, []any{&id, &points}, func() error {
		ids = append(ids, id)
		for _, r := range all {
			if from, to, ok := along(points, r); ok {
				batch.Queue(`INSERT INTO great_road_way (route_id, road, from_ms, to_ms) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, id, r.ID, from.Milliseconds(), to.Milliseconds())
			}
		}
		points = nil // or the next row would be written into the same memory
		return nil
	}); err != nil || len(ids) == 0 {
		return 0, err
	}
	batch.Queue(`UPDATE route_cache SET great_roads = $2 WHERE id = ANY ($1)`, ids, len(all))
	return len(ids), tx.SendBatch(ctx, batch).Close()
}

// giveBadges looks for great roads on some finished trips of any company.
func giveBadges(ctx context.Context, tx pgx.Tx) (n int, err error) {
	for _, j := range allJourneys {
		if n, err = giveBadgesFor(ctx, tx, j); err != nil || n > 0 {
			break
		}
	}
	return n, err
}

func giveBadgesFor(ctx context.Context, tx pgx.Tx, j journeys) (int, error) {
	type trip struct {
		id, company int64
		at          time.Time
		parts       []part
	}
	whole := len(places.GreatRoads())
	rows, err := tx.Query(ctx, `SELECT t.id, x.company_id, t.arrives_at, `+j.parts+` FROM `+j.from+`
		WHERE t.state = 'done' AND t.great_roads < $1 ORDER BY t.id LIMIT $2`, whole, badgeTripsOnce)
	if err != nil {
		return 0, err
	}
	trips, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (t trip, err error) {
		err = row.Scan(&t.id, &t.company, &t.at, &t.parts)
		return t, err
	})
	if err != nil || len(trips) == 0 {
		return 0, err
	}
	var ids, roads []int64
	for _, t := range trips {
		ids = append(ids, t.id)
		for _, p := range t.parts {
			roads = append(roads, p.Road)
		}
	}
	type stretch struct {
		road     string
		from, to int64
	}
	great := map[int64][]stretch{}
	if rows, err = tx.Query(ctx, `SELECT route_id, road, from_ms, to_ms FROM great_road_way WHERE route_id = ANY ($1)`, roads); err != nil {
		return 0, err
	}
	var id int64
	var s stretch
	if _, err := pgx.ForEachRow(rows, []any{&id, &s.road, &s.from, &s.to}, func() error {
		great[id] = append(great[id], s)
		return nil
	}); err != nil {
		return 0, err
	}
	batch := &pgx.Batch{}
	for _, t := range trips {
		for _, p := range joinedParts(t.parts) {
			for _, s := range great[p.Road] {
				if p.From <= s.from && p.To >= s.to {
					// A trip with a lower number can be over later.
					batch.Queue(`INSERT INTO great_road AS b (company_id, road, `+j.column+`, at) VALUES ($1, $2, $3, $4) ON CONFLICT (company_id, road)
						DO UPDATE SET trip_id = excluded.trip_id, car_trip_id = excluded.car_trip_id, at = excluded.at WHERE (excluded.at, coalesce(excluded.trip_id, 0)) < (b.at, coalesce(b.trip_id, 0))`, t.company, s.road, t.id, t.at)
				}
			}
		}
	}
	batch.Queue(`UPDATE `+j.table+` SET great_roads = $2 WHERE id = ANY ($1)`, ids, whole)
	return len(ids), tx.SendBatch(ctx, batch).Close()
}

// GreatRoadView is what everybody may know about a great road.
type GreatRoadView struct {
	ID      string  `json:"id"`
	Name    string  `json:"name"`
	Kind    string  `json:"kind"`    // pass, tunnel or bridge
	Country string  `json:"country"` // such as "AT"
	Lon     float64 `json:"lon"`
	Lat     float64 `json:"lat"`
	Fact    string  `json:"fact"` // such as "7.9 km long"
}

func greatRoads() []GreatRoadView {
	list := []GreatRoadView{}
	for _, r := range places.GreatRoads() {
		at := r.Through[len(r.Through)/2]
		list = append(list, GreatRoadView{r.ID, r.Name, r.Kind, r.Country, at.Lon, at.Lat, r.Fact})
	}
	return list
}

// GreatRoadBadge is one that a company has.
type GreatRoadBadge struct {
	ID     string     `json:"id"`
	At     int64      `json:"at"`
	Truck  BadgeTruck `json:"truck"`
	Driver *string    `json:"driver"`          // null for a trip from before there were drivers
	ByCar  bool       `json:"byCar,omitempty"` // the small car of the owner, which is no vehicle with a number
}

type BadgeTruck struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
}

// GreatRoads returns those of a company, the newest first. Nobody else ever sees them.
func (g *Game) GreatRoads(ctx context.Context, companyID int64) ([]GreatRoadBadge, error) {
	rows, err := g.db.Query(ctx, `SELECT b.road, b.at, coalesce(k.id, 0), coalesce(k.name, c.name), d.name, c.id IS NOT NULL FROM great_road b LEFT JOIN trip t ON t.id = b.trip_id LEFT JOIN truck k ON k.id = t.truck_id LEFT JOIN driver d ON d.id = t.driver_id
			LEFT JOIN car_trip ct ON ct.id = b.car_trip_id LEFT JOIN owner_car c ON c.id = ct.car_id
		WHERE b.company_id = $1 ORDER BY b.at DESC, b.road`, companyID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (b GreatRoadBadge, err error) {
		var at time.Time
		err = row.Scan(&b.ID, &at, &b.Truck.ID, &b.Truck.Name, &b.Driver, &b.ByCar)
		b.At = at.UnixMilli()
		return b, err
	})
	return listed(list), err
}

// LifeRoad is a great road in the diary of the vehicle that was the first one there.
type LifeRoad struct {
	ID string `json:"id"`
	At int64  `json:"at"`
}

func lifeRoads(ctx context.Context, tx pgx.Tx, truckID int64) ([]LifeRoad, error) {
	rows, err := tx.Query(ctx, `SELECT b.road, b.at FROM great_road b JOIN trip t ON t.id = b.trip_id WHERE t.truck_id = $1 ORDER BY b.at, b.road`, truckID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (r LifeRoad, err error) {
		var at time.Time
		err = row.Scan(&r.ID, &at)
		r.At = at.UnixMilli()
		return r, err
	})
	return listed(list), err
}
