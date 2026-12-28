package game

import (
	"context"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// FilmInfo is a season of which there is a film, because trips have ended in it.
// With the usual speed, each season is one real week.
type FilmInfo struct {
	Season int  `json:"season"` // since the world began, counted from 0
	Trips  int  `json:"trips"`
	IsOver bool `json:"isOver"` // if not, more trips may come
}

// Film is what the page needs to show the season of a company as a short film.
type Film struct {
	FilmInfo
	Shown    []FilmTrip                 `json:"shown"` // the trips, in the order of their arrival
	Roads    map[string][]routing.Point `json:"roads"` // of all legs, by the id of the route, for a picture from far away
	Vehicles []FilmVehicle              `json:"vehicles"`
	Trailers []FilmTrailer              `json:"trailers"`
}

type FilmTrip struct {
	TripSummary
	Legs         []LegView     `json:"legs"`
	Detours      []DetourView  `json:"detours"`
	Segments     []SegmentView `json:"segments"`
	IsFirstVisit bool          `json:"isFirstVisit"` // no vehicle of the company had been in that city before
}

// FilmVehicle joined the company in the season.
type FilmVehicle struct {
	Type string `json:"type"`
	Name string `json:"name"`
	At   int64  `json:"at"`
}

// FilmTrailer joined the company in the season, and not together with a truck.
type FilmTrailer struct {
	Kind sim.TrailerKind `json:"kind"`
	At   int64           `json:"at"`
}

// filmDetail is how many points of a road matter. A film shows a road at about
// this many pixels, so nobody sees smaller bends.
const filmDetail = 1500

func (g *Game) seasonOf(t time.Time) int { return g.clock.Day(t) / sim.DaysInSeason }

// Films lists the seasons in which trips of a company have ended, the latest
// first.
func (g *Game) Films(ctx context.Context, companyID int64) ([]FilmInfo, error) {
	rows, err := g.db.Query(ctx, `SELECT t.arrives_at FROM trip t JOIN truck k ON k.id = t.truck_id
		WHERE k.company_id = $1 AND t.state = 'done' ORDER BY t.arrives_at DESC`, companyID)
	if err != nil {
		return nil, err
	}
	films, now := []FilmInfo{}, g.seasonOf(g.now())
	var arrived time.Time
	_, err = pgx.ForEachRow(rows, []any{&arrived}, func() error {
		season := g.seasonOf(arrived)
		if len(films) == 0 || films[len(films)-1].Season != season {
			films = append(films, FilmInfo{Season: season, IsOver: season < now})
		}
		films[len(films)-1].Trips++
		return nil
	})
	return films, err
}

// Film returns the film of one season. A trip belongs to the season in which it
// ended, like its money.
func (g *Game) Film(ctx context.Context, companyID int64, season int) (Film, error) {
	f := Film{FilmInfo: FilmInfo{Season: season, IsOver: season < g.seasonOf(g.now())}, Shown: []FilmTrip{}, Roads: map[string][]routing.Point{}, Vehicles: []FilmVehicle{}, Trailers: []FilmTrailer{}}
	if season < 0 || season > g.seasonOf(g.now()) {
		return f, fmt.Errorf("film: %w", ErrNotFound)
	}
	from, until := g.clock.DayStart(season*sim.DaysInSeason), g.clock.DayStart((season+1)*sim.DaysInSeason)
	rows, err := g.db.Query(ctx, finishedTrips+` AND t.arrives_at >= $2 AND t.arrives_at < $3 ORDER BY t.arrives_at, t.id`, companyID, from, until)
	if err != nil {
		return f, err
	}
	f.Shown, err = pgx.AppendRows(f.Shown, rows, func(row pgx.CollectableRow) (FilmTrip, error) {
		r, err := g.scanReport(row)
		return FilmTrip{TripSummary: r.TripSummary}, err
	})
	if err != nil {
		return f, err
	}
	if f.Trips = len(f.Shown); f.Trips == 0 {
		return f, fmt.Errorf("film: %w", ErrNotFound)
	}
	ids, at := make([]int64, f.Trips), make(map[int64]*FilmTrip, f.Trips)
	for i := range f.Shown {
		ids[i], at[f.Shown[i].ID] = f.Shown[i].ID, &f.Shown[i]
	}

	// A finished trip never changes, so these need no common look at the world.
	rows, err = g.db.Query(ctx, `SELECT t.id, `+tripLegs+`, `+tripSegments+`, `+tripDetours+`, EXISTS (SELECT FROM city_visit v WHERE v.trip_id = t.id
			AND NOT EXISTS (SELECT FROM city_visit o WHERE o.company_id = v.company_id AND o.city_id = v.city_id AND (o.at, o.id) < (v.at, v.id)))
		FROM trip t WHERE t.id = ANY ($1)`, ids)
	if err != nil {
		return f, err
	}
	var id int64
	var legs []LegView
	var segments []storedStage
	var detours []DetourView
	var isFirst bool
	if _, err := pgx.ForEachRow(rows, []any{&id, &legs, &segments, &detours, &isFirst}, func() error {
		t := at[id]
		t.Legs, t.Segments, t.Detours, t.IsFirstVisit = legs, viewsOf(segments), listed(detours), isFirst
		legs, segments, detours = nil, nil, nil // or the next row would be written into the same memory
		return nil
	}); err != nil {
		return f, err
	}
	rows, err = g.db.Query(ctx, `SELECT r.public_id::text, r.meters, r.points FROM route_cache r
		WHERE r.id IN (SELECT l.route_id FROM trip_leg l WHERE l.trip_id = ANY ($1) UNION SELECT o.route_id FROM trip_detour o WHERE o.trip_id = ANY ($1))`, ids)
	if err != nil {
		return f, err
	}
	var route string
	var meters int64
	var points []routing.Point
	if _, err := pgx.ForEachRow(rows, []any{&route, &meters, &points}, func() error {
		f.Roads[route] = routing.Simplify(points, float64(meters)/filmDetail)
		points = nil
		return nil
	}); err != nil {
		return f, err
	}
	rows, err = g.db.Query(ctx, `SELECT type, name, since FROM truck
		WHERE company_id = $1 AND NOT is_inherited AND since >= $2 AND since < $3 ORDER BY since, id`, companyID, from, until)
	if err != nil {
		return f, err
	}
	f.Vehicles, err = pgx.AppendRows(f.Vehicles, rows, func(row pgx.CollectableRow) (v FilmVehicle, err error) {
		var since time.Time
		err = row.Scan(&v.Type, &v.Name, &since)
		v.At = since.UnixMilli()
		return v, err
	})
	if err != nil {
		return f, err
	}
	// The bank knows when it was. A trailer itself does not, because two normal ones can
	// change their papers. A deposit is paid only once, and comes back at the end.
	rows, err = g.db.Query(ctx, `SELECT r.kind, t.at FROM money_transaction t JOIN trailer r ON r.id = t.trailer_id
		WHERE t.company_id = $1 AND t.at >= $2 AND t.at < $3 AND t.kind IN ('vehicle', 'deposit')
			AND EXISTS (SELECT FROM ledger_entry e WHERE e.transaction_id = t.id AND e.account = 'cash' AND e.amount < 0) ORDER BY t.at, t.id`, companyID, from, until)
	if err != nil {
		return f, err
	}
	f.Trailers, err = pgx.AppendRows(f.Trailers, rows, func(row pgx.CollectableRow) (r FilmTrailer, err error) {
		var at time.Time
		err = row.Scan(&r.Kind, &at)
		r.At = at.UnixMilli()
		return r, err
	})
	return f, err
}
