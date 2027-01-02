package game

import (
	"context"
	"errors"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// The album has a sticker for each thing that a player has found in "Ride along". It is worth
// nothing but joy. The server cannot know what somebody has really seen, so it only looks
// whether the thing exists and the vehicle is on a trip, also one of another company.

// Stickers are all things that one can find. The page has a picture, a name and a hint for each
// of them. Add new ones here, and never take one away, because somebody may have it.
var Stickers = []string{
	"cow", "hay", "church", "castle", "windmill", "stork", "deer", "tractor", "bus", "ice-cream-van", "police-car", "balloon", "train", "other-truck",
	"plate-at", "plate-cz", "plate-de", "plate-fi", "plate-pl", "plate-sk",
	"northern-hare", "wedding-car", "circus-truck", // rare ones
}

// ErrNotDriving is for a vehicle beside which nobody can see anything now.
var ErrNotDriving = errors.New("you can only find something while the vehicle is on a trip")

// Sticker is one in the album of a company.
type Sticker struct {
	Sticker string `json:"sticker"`
	At      int64  `json:"at"`
	City    string `json:"city"`    // the next one to where the vehicle was
	TruckID int64  `json:"truckId"` // 0 for the small car of the owner
	ByCar   bool   `json:"byCar,omitempty"`
}

// Album returns the stickers of a company, the newest first. Nobody else ever sees them.
func (g *Game) Album(ctx context.Context, companyID int64) ([]Sticker, error) {
	rows, err := g.db.Query(ctx, `SELECT sticker, at, city_id, coalesce(truck_id, 0), car_id IS NOT NULL FROM sticker WHERE company_id = $1 ORDER BY at DESC, sticker`, companyID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (s Sticker, err error) {
		var at time.Time
		err = row.Scan(&s.Sticker, &at, &s.City, &s.TruckID, &s.ByCar)
		s.At = at.UnixMilli()
		return s, err
	})
	return listed(list), err
}

// Stick puts a sticker into the album. It reports whether that is new.
func (g *Game) Stick(ctx context.Context, companyID int64, sticker string, truckID int64) (isNew bool, err error) {
	if !slices.Contains(Stickers, sticker) {
		return false, Invalid("there is no such sticker")
	}
	now := g.now()
	city, err := g.cityNear(ctx, truckID, now)
	if err != nil {
		return false, err
	}
	tag, err := g.db.Exec(ctx, `INSERT INTO sticker (company_id, sticker, at, city_id, truck_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, companyID, sticker, now, city, truckID)
	return tag.RowsAffected() > 0, err
}

// cityNear returns the city next to a vehicle that is on a trip.
func (g *Game) cityNear(ctx context.Context, truckID int64, now time.Time) (string, error) {
	var city string
	var starts, ends *time.Time
	var from, to *int64
	var points []routing.Point
	err := g.db.QueryRow(ctx, `SELECT t.from_city, s.starts_at, s.ends_at, s.drive_from_ms, s.drive_to_ms, r.points
		FROM trip t LEFT JOIN LATERAL (SELECT * FROM trip_segment s WHERE s.trip_id = t.id AND s.starts_at <= $2 ORDER BY s.seq DESC LIMIT 1) s ON true
			LEFT JOIN trip_leg l ON l.trip_id = t.id AND l.seq = s.leg LEFT JOIN trip_detour o ON o.trip_id = t.id AND o.seq = s.detour LEFT JOIN route_cache r ON r.id = coalesce(o.route_id, l.route_id)
		WHERE t.truck_id = $1 AND t.state = 'active'`, truckID, now).Scan(&city, &starts, &ends, &from, &to, &points)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotDriving
	}
	if err != nil || starts == nil || len(points) == 0 {
		return city, err // it has not left yet
	}
	share := 1.0
	if ends.After(*starts) {
		share = min(1, float64(now.Sub(*starts))/float64(ends.Sub(*starts)))
	}
	here := pointAt(points, ms(*from+int64(share*float64(*to-*from))))
	least := math.Inf(1)
	for id, t := range g.atlas {
		if g.isBehind(id) {
			continue
		}
		if d := routing.Distance(here, routing.LonLat{Lon: t.lon, Lat: t.lat}); d < least || d == least && id < city {
			least, city = d, id
		}
	}
	return city, nil
}
