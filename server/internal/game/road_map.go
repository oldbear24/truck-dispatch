package game

import (
	"context"
	"log/slog"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// The road map of a company shows every road that its vehicles have driven, and how many
// percent of all roads that is. The grid of routing.Cells says which roads are the same.
//
// All of it is worked out in the background, once for each road and each finished trip. So
// neither a trip nor a player ever waits for it, and nothing in the game depends on it.

const (
	// Only this much of a road in a square counts, in metres. Otherwise the two sides of a
	// motorway would touch other corners.
	leastInSquare = 150

	roadMapDetail = 60 // metres that a line in the picture may be wrong

	gridAtOnce    = 25 // roads
	mapTripsOnce  = 50 // trips of one company
	lookForDriven = time.Minute

	roadMapLock = 0x726f6164 // "road", for an advisory lock
)

// keepRoadMap works through all roads and trips that are not on the map yet, and then waits
// for the next ones. It rests as long as it works, because nobody is in a hurry.
func (g *Game) keepRoadMap(ctx context.Context) {
	for ctx.Err() == nil {
		began, done := time.Now(), 0
		for {
			step := time.Now()
			n, err := g.drawSome(ctx)
			if err != nil && ctx.Err() == nil {
				slog.Warn("draw the road maps", "error", err)
			}
			if done += n; err != nil || n == 0 {
				break
			}
			wait(ctx, time.Since(step))
		}
		if done > mapTripsOnce {
			slog.Info("drew the road maps", "roads and trips", done, "took", time.Since(began).Round(time.Second))
		}
		select {
		case <-ctx.Done():
		case <-g.driven:
		case <-time.After(lookForDriven):
		}
	}
}

// tellRoadMap wakes it up after something has happened.
func (g *Game) tellRoadMap() {
	select {
	case g.driven <- struct{}{}:
	default:
	}
}

// drawSome puts some roads on the grid, or some trips on the map of their company when all
// roads are there. The same goes for the great roads, see great_roads.go. It returns how many,
// and 0 if there is nothing left. Only one server works at a time.
func (g *Game) drawSome(ctx context.Context) (n int, err error) {
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var isFree bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, roadMapLock).Scan(&isFree); err != nil || !isFree {
			return err
		}
		for _, step := range []func(context.Context, pgx.Tx) (int, error){g.fillGrid, findGreatRoads, drawTrips, giveBadges} {
			if n, err = step(ctx, tx); err != nil || n > 0 {
				return err
			}
		}
		return nil
	})
	return n, err
}

// fillGrid adds the squares of some roads between places. Other ones, such as the ways around
// a trouble, do not count for the whole.
func (g *Game) fillGrid(ctx context.Context, tx pgx.Tx) (int, error) {
	rows, err := tx.Query(ctx, `SELECT id, CASE WHEN from_place IS NOT NULL AND to_place IS NOT NULL AND NOT is_replaced THEN points END FROM route_cache
		WHERE NOT is_on_grid ORDER BY id LIMIT $1`, gridAtOnce)
	if err != nil {
		return 0, err
	}
	var id int64
	var points []routing.Point
	var ids []int64
	var squares []int32
	if _, err := pgx.ForEachRow(rows, []any{&id, &points}, func() error {
		ids = append(ids, id)
		for _, part := range routing.OnLand(points) {
			for _, c := range routing.Cells(lineOf(part)) {
				if c.Meters >= leastInSquare {
					squares = append(squares, c.Square)
				}
			}
		}
		points = nil // or the next row would be written into the same memory
		return nil
	}); err != nil || len(ids) == 0 {
		return 0, err
	}
	slices.Sort(squares)
	if rows, err = tx.Query(ctx, `SELECT q FROM unnest($1::int[]) q WHERE NOT EXISTS (SELECT FROM road_square s WHERE s.id = q)`, slices.Compact(squares)); err != nil {
		return 0, err
	}
	if squares, err = pgx.CollectRows(rows, pgx.RowTo[int32]); err != nil {
		return 0, err
	}
	countries := make([]string, len(squares))
	signs := g.signs()
	for i, s := range squares {
		countries[i] = countryAt(signs, routing.SquareMiddle(s))
	}
	if _, err := tx.Exec(ctx, `INSERT INTO road_square SELECT * FROM unnest($1::int[], $2::text[])`, squares, countries); err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `UPDATE route_cache SET is_on_grid = true WHERE id = ANY ($1)`, ids)
	return len(ids), err
}

// sign is a point of which the country is known.
type sign struct {
	routing.LonLat
	country string
}

// signs are all stops and places.
func (g *Game) signs() (list []sign) {
	for _, s := range stops.All() {
		if g.IsStopBehind(s.ID) {
			continue
		}
		list = append(list, sign{routing.LonLat{Lon: s.Lon, Lat: s.Lat}, s.Country})
	}
	for id, t := range g.atlas {
		if g.isBehind(id) {
			continue
		}
		for _, p := range t.places {
			list = append(list, sign{p.position(), t.country})
		}
	}
	return list
}

// countryAt is that of the next sign. Right at a border, it can be the other one.
func countryAt(signs []sign, p routing.LonLat) (country string) {
	least, narrow := math.Inf(1), math.Cos(p.Lat*math.Pi/180)
	for _, s := range signs {
		x, y := (s.Lon-p.Lon)*narrow, s.Lat-p.Lat
		if d := x*x + y*y; d < least {
			least, country = d, s.country
		}
	}
	return country
}

func lineOf(points []routing.Point) []routing.LonLat {
	line := make([]routing.LonLat, len(points))
	for i, p := range points {
		line[i] = p.LonLat
	}
	return line
}

// part is a stretch of a road that a vehicle has driven, in driving time.
type part struct {
	Road     int64
	From, To int64 // ms
}

// drivenParts is a subquery for those of trip t, in their order. The stages know what the
// vehicle has really driven: a trip that somebody has stopped has none after that, and on a way
// around they lead over another road.
const drivenParts = `(SELECT coalesce(json_agg(json_build_object('road', coalesce(o.route_id, l.route_id), 'from', s.drive_from_ms, 'to', s.drive_to_ms) ORDER BY s.seq), '[]')
	FROM trip_segment s JOIN trip_leg l ON l.trip_id = s.trip_id AND l.seq = s.leg LEFT JOIN trip_detour o ON o.trip_id = s.trip_id AND o.seq = s.detour
	WHERE s.trip_id = t.id AND s.drive_to_ms > s.drive_from_ms)`

// joinedParts puts parts together that follow each other on the same road, for example before and
// after a break.
func joinedParts(parts []part) (list []part) {
	for _, p := range parts {
		if i := slices.IndexFunc(list, func(x part) bool { return x.Road == p.Road && x.To == p.From }); i >= 0 {
			list[i].To = p.To
		} else {
			list = append(list, p)
		}
	}
	return list
}

// between cuts a line at two moments of its driving time.
func between(points []routing.Point, from, to int64) (line []routing.LonLat) {
	if len(points) < 2 {
		return nil
	}
	line = append(line, pointAt(points, ms(from)))
	for _, p := range points {
		if p.Drive > ms(from) && p.Drive < ms(to) {
			line = append(line, p.LonLat)
		}
	}
	return append(line, pointAt(points, ms(to)))
}

// drawTrips adds what is new on some finished trips of one company, the oldest first.
func drawTrips(ctx context.Context, tx pgx.Tx) (n int, err error) {
	for _, j := range allJourneys {
		if n, err = drawJourneys(ctx, tx, j); err != nil || n > 0 {
			break
		}
	}
	return n, err
}

func drawJourneys(ctx context.Context, tx pgx.Tx, j journeys) (int, error) {
	type trip struct {
		id    int64
		parts []part
	}
	var company int64
	rows, err := tx.Query(ctx, `WITH one AS (SELECT x.company_id AS id FROM `+j.from+` WHERE t.state = 'done' AND NOT t.is_on_map ORDER BY t.id LIMIT 1)
		SELECT t.id, x.company_id, `+j.parts+` FROM `+j.from+` JOIN one ON one.id = x.company_id
		WHERE t.state = 'done' AND NOT t.is_on_map ORDER BY t.id LIMIT $1`, mapTripsOnce)
	if err != nil {
		return 0, err
	}
	trips, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (t trip, err error) {
		err = row.Scan(&t.id, &company, &t.parts)
		return t, err
	})
	if err != nil || len(trips) == 0 {
		return 0, err
	}
	var roads []int64
	ids := make([]int64, len(trips))
	for i, t := range trips {
		ids[i] = t.id
		for _, p := range t.parts {
			roads = append(roads, p.Road)
		}
	}
	lines := map[int64][]routing.Point{}
	if rows, err = tx.Query(ctx, `SELECT id, points FROM route_cache WHERE id = ANY ($1)`, roads); err != nil {
		return 0, err
	}
	var id int64
	var points []routing.Point
	if _, err := pgx.ForEachRow(rows, []any{&id, &points}, func() error {
		lines[id], points = points, nil
		return nil
	}); err != nil {
		return 0, err
	}
	known := map[int32]bool{}
	if rows, err = tx.Query(ctx, `SELECT unnest(squares) FROM driven_road WHERE company_id = $1`, company); err != nil {
		return 0, err
	}
	var square int32
	if _, err := pgx.ForEachRow(rows, []any{&square}, func() error { known[square] = true; return nil }); err != nil {
		return 0, err
	}
	for _, t := range trips {
		var d driven
		for _, p := range joinedParts(t.parts) {
			for _, part := range routing.OnLand(lines[p.Road]) {
				if n := len(part); n > 0 && part[0].Drive < ms(p.To) && part[n-1].Drive > ms(p.From) {
					d.add(routing.Cells(between(part, p.From, p.To)), known)
				}
			}
		}
		if len(d.squares) == 0 {
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO driven_road (`+j.column+`, company_id, squares, meters, lines) VALUES ($1, $2, $3, $4, $5)`,
			t.id, company, d.squares, int64(math.Round(d.meters)), d.lines); err != nil {
			return 0, err
		}
	}
	_, err = tx.Exec(ctx, `UPDATE `+j.table+` SET is_on_map = true WHERE id = ANY ($1)`, ids)
	return len(ids), err
}

// driven is what is new on a trip.
type driven struct {
	squares []int32
	meters  float64
	lines   []string
}

// add looks for squares where the company has not been, and notes them. The line for the picture
// begins one square earlier and ends one later, so that it meets the roads that are there.
func (d *driven) add(cells []routing.Cell, known map[int32]bool) {
	isNew := make([]bool, len(cells))
	for i, c := range cells {
		if isNew[i] = c.Meters >= leastInSquare && !known[c.Square]; isNew[i] {
			known[c.Square] = true
			d.squares, d.meters = append(d.squares, c.Square), d.meters+c.Meters
		}
	}
	isShown := func(i int) bool { return isNew[i] || i > 0 && isNew[i-1] || i+1 < len(cells) && isNew[i+1] }
	for i := 0; i < len(cells); i++ {
		if !isShown(i) {
			continue
		}
		line := cells[i].Points
		for i+1 < len(cells) && isShown(i+1) {
			i++
			line = append(slices.Clip(line), cells[i].Points[1:]...)
		}
		d.lines = append(d.lines, routing.Encode(simpler(line, roadMapDetail)))
	}
}

func simpler(line []routing.LonLat, tolerance float64) []routing.LonLat {
	points := make([]routing.Point, len(line))
	for i, p := range line {
		points[i].LonLat = p
	}
	return lineOf(routing.Simplify(points, tolerance))
}

// RoadMap is what a company has driven until now, on finished trips.
type RoadMap struct {
	Percent RoadPercent `json:"percent"`
	Meters  int64       `json:"meters"` // of different roads, about
	Lines   []string    `json:"lines"`  // see routing.Encode
}

type RoadPercent struct {
	All       float64          `json:"all"`
	Countries []CountryPercent `json:"countries"` // all with roads, in the order of the alphabet
}

type CountryPercent struct {
	Country string  `json:"country"` // such as "DE"
	Percent float64 `json:"percent"`
}

// percentOf has one decimal place. Something is never 0, and only everything is 100.
func percentOf(part, whole int) float64 {
	if part == 0 || part == whole {
		return 100 * float64(part) / float64(max(whole, 1))
	}
	return min(max(math.Round(1000*float64(part)/float64(whole))/10, 0.1), 99.9)
}

// RoadMap returns that of one company. Nobody else ever sees it.
func (g *Game) RoadMap(ctx context.Context, companyID int64) (m RoadMap, err error) {
	m = RoadMap{Percent: RoadPercent{Countries: []CountryPercent{}}, Lines: []string{}}
	rows, err := g.db.Query(ctx, `SELECT country, count(*), count(d.id) FROM road_square s LEFT JOIN (SELECT unnest(squares) AS id FROM driven_road WHERE company_id = $1) d USING (id)
		GROUP BY country ORDER BY country COLLATE "C"`, companyID)
	if err != nil {
		return m, err
	}
	var country string
	var whole, part, allOfThem, allDriven int
	if _, err := pgx.ForEachRow(rows, []any{&country, &whole, &part}, func() error {
		m.Percent.Countries = append(m.Percent.Countries, CountryPercent{country, percentOf(part, whole)})
		allOfThem, allDriven = allOfThem+whole, allDriven+part
		return nil
	}); err != nil {
		return m, err
	}
	m.Percent.All = percentOf(allDriven, allOfThem)
	if rows, err = g.db.Query(ctx, `SELECT meters, lines FROM driven_road WHERE company_id = $1 ORDER BY trip_id, car_trip_id`, companyID); err != nil {
		return m, err
	}
	var meters int64
	var lines []string
	_, err = pgx.ForEachRow(rows, []any{&meters, &lines}, func() error {
		m.Meters, m.Lines = m.Meters+meters, append(m.Lines, lines...)
		return nil
	})
	return m, err
}
