package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Life is the diary of a vehicle. All of it comes from the trips that are stored
// anyway, so an old vehicle has a full one, too.
type Life struct {
	OldVehicle
	IsInherited bool      `json:"isInherited"`
	Trips       int       `json:"trips"`
	Income      sim.Money `json:"income"` // for the freight of all trips
	Profit      sim.Money `json:"profit"` // the same without the costs of the trips

	First     *LifeTrip `json:"first"` // these three are null before the first arrival
	Longest   *LifeTrip `json:"longest"`
	BestMonth *Month    `json:"bestMonth"`
	Countries []Visits  `json:"countries"` // in the order of the first visit, like the cities
	Cities    []Visits  `json:"cities"`

	Breakdowns int        `json:"breakdowns"`
	WorkshopMs int64      `json:"workshopMs"` // game time
	Badges     []Badge    `json:"badges"`     // the smallest first
	NextBadge  *NextBadge `json:"nextBadge"`  // null with the largest one
	ShowsFlags bool       `json:"showsFlags"`
	GreatRoads []LifeRoad `json:"greatRoads"` // where it was the first one of its company

	Ferries []LifeFerry `json:"ferries,omitempty"` // on which it has been, in the order of the first time
}

// LifeTrip is a trip in the diary.
type LifeTrip struct {
	ID        int64   `json:"id"`
	From      string  `json:"from"` // cities
	To        string  `json:"to"`
	Cargo     *string `json:"cargo"` // null for an empty trip
	Meters    int64   `json:"meters"`
	ArrivedAt int64   `json:"arrivedAt"`
}

// Month are 28 game days, which is a season.
type Month struct {
	Day    int       `json:"day"` // the first one, counted from 0
	Profit sim.Money `json:"profit"`
	Trips  int       `json:"trips"`
}

// Visits counts the trips that began or ended in a city or country.
type Visits struct {
	Where   string `json:"where"` // the id of a city, or a country such as "DE"
	Trips   int    `json:"trips"`
	FirstAt int64  `json:"firstAt"`
}

// Badge is one for the distance that a vehicle has driven for its company.
type Badge struct {
	Km int64 `json:"km"`
	At int64 `json:"at"`
}

type NextBadge struct {
	Km     int64 `json:"km"`
	KmLeft int64 `json:"kmLeft"`
}

// OldVehicle is one in the list of those that a company had, with what its picture needs.
type OldVehicle struct {
	ID      int64          `json:"id"`
	Number  int            `json:"number"`
	Type    string         `json:"type"`
	Model   string         `json:"model"`
	Name    string         `json:"name"`
	Look    catalogue.Look `json:"look"`
	Plate   *Plate         `json:"plate"`
	Since   int64          `json:"since"`
	GoneAt  *int64         `json:"goneAt"`  // null as long as the company has it
	SoldFor *sim.Money     `json:"soldFor"` // null for one that went back to the dealer
	Meters  int64          `json:"meters"`  // for this company
	Before  *LifeBefore    `json:"before"`  // null for one that nobody else had, as far as anybody knows
}

// LifeBefore is what a used vehicle had done before somebody bought it from an ad.
type LifeBefore struct {
	Meters int64 `json:"meters"`
	Years  int   `json:"years"` // of the game
}

const oldVehicles = `SELECT k.id, k.number, k.type, k.model, k.name, k.look, %s, k.since, k.gone_at, k.meters,
		(SELECT sum(e.amount)::bigint FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.company_id = k.company_id AND m.truck_id = k.id AND m.kind = 'sale'),
		CASE WHEN k.before_meters > 0 THEN json_build_object('meters', k.before_meters, 'years', k.before_years) END, k.is_inherited, k.shows_flags
	FROM truck k WHERE k.company_id = $1`

func scanOld(row pgx.Row) (v OldVehicle, isInherited, showsFlags bool, err error) {
	var since time.Time
	var gone *time.Time
	err = row.Scan(&v.ID, &v.Number, &v.Type, &v.Model, &v.Name, &v.Look, &v.Plate, &since, &gone, &v.Meters, &v.SoldFor, &v.Before, &isInherited, &showsFlags)
	v.Look, v.Since, v.GoneAt = v.Look.Whole(), since.UnixMilli(), milli(gone)
	return v, isInherited, showsFlags, err
}

// OldVehicles returns those that a company has sold or given back, the latest first.
func (g *Game) OldVehicles(ctx context.Context, companyID int64) ([]OldVehicle, error) {
	rows, err := g.db.Query(ctx, fmt.Sprintf(oldVehicles, plateFor(PlateOfTruck, "k.id"))+` AND k.gone_at IS NOT NULL ORDER BY k.gone_at DESC, k.id DESC`, companyID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (OldVehicle, error) {
		v, _, _, err := scanOld(row)
		return v, err
	})
	return listed(list), err
}

// hasArrived is a condition for a finished trip t that has ended in the city of its row. One
// that the player has stopped on the road has not.
const hasArrived = `(t.stopped IS NULL OR t.stopped->>'choice' = '` + giveUp + `' OR jsonb_typeof(t.stopped->'stop') = 'null')`

// wasIn are the cities of trip t in which the vehicle has really been, with the time and
// their order. The first one is where the trip began, or where its load waited. One that
// began at a stop on the road and has no load names only the nearest city.
const wasIn = `(VALUES (1, CASE WHEN t.from_stop IS NULL OR coalesce(t.freight_id, t.gave_up) IS NOT NULL THEN t.from_city END, t.departed_at),
	(2, CASE WHEN ` + hasArrived + ` THEN t.to_city END, t.arrives_at)) v (n, city, at)`

// firstVisit orders cities and countries by the first one of these for a group of trips.
const firstVisit = `min(ARRAY[extract(epoch FROM t.arrives_at), t.id, v.n])`

// lifeTrips are the finished trips of a vehicle, with the whole way of each and the way up
// to its end. $1 is the vehicle.
var lifeTrips = `WITH done AS (
		SELECT t.id, t.from_city, t.to_city, t.freight_id, t.departed_at, t.arrives_at,
			(SELECT coalesce(sum(r.meters), 0) FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id)::bigint + t.extra_meters AS meters, ` + hasArrived + ` AS has_arrived
		FROM trip t WHERE t.truck_id = $1 AND t.state = 'done'
	), t AS (SELECT *, sum(meters) OVER (ORDER BY arrives_at, id)::bigint AS so_far FROM done) `

// Life returns the diary of a vehicle, also of one that the company does not have any more.
func (g *Game) Life(ctx context.Context, companyID, truckID int64) (v Life, err error) {
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		if v.OldVehicle, v.IsInherited, v.ShowsFlags, err = scanOld(tx.QueryRow(ctx, fmt.Sprintf(oldVehicles, plateFor(PlateOfTruck, "k.id"))+` AND k.id = $2`, companyID, truckID)); err != nil {
			return missing("vehicle", err)
		}
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM trip WHERE truck_id = $1 AND state = 'done'`, truckID).Scan(&v.Trips); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT coalesce(sum(-e.amount) FILTER (WHERE e.account = 'freight'), 0)::bigint, coalesce(sum(e.amount) FILTER (WHERE e.account = 'cash'), 0)::bigint
			FROM money_transaction m JOIN trip t ON t.id = m.trip_id JOIN ledger_entry e ON e.transaction_id = m.id
			WHERE m.company_id = $1 AND t.truck_id = $2 AND t.state = 'done'`, companyID, truckID).Scan(&v.Income, &v.Profit); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT count(*) FROM incident i JOIN trip t ON t.id = i.trip_id WHERE t.truck_id = $1 AND i.kind = 'breakdown'`, truckID).Scan(&v.Breakdowns); err != nil {
			return err
		}
		if err := tx.QueryRow(ctx, `SELECT coalesce(sum(extract(epoch FROM s.ends_at - s.starts_at)) * 1000 * (SELECT speed FROM world)::numeric, 0)::bigint
			FROM trip_segment s JOIN trip t ON t.id = s.trip_id WHERE t.truck_id = $1 AND t.state = 'done' AND s.kind IN ($2, $3)`, truckID, sim.Service, sim.Shop).Scan(&v.WorkshopMs); err != nil {
			return err
		}
		if v.First, err = lifeTrip(ctx, tx, truckID, `t.arrives_at, t.id`); err != nil {
			return err
		}
		if v.Longest, err = lifeTrip(ctx, tx, truckID, `t.meters DESC, t.arrives_at, t.id`); err != nil {
			return err
		}
		if v.BestMonth, err = bestMonth(ctx, tx, companyID, truckID); err != nil {
			return err
		}
		if v.Countries, err = visits(ctx, tx, truckID, "c.country"); err != nil {
			return err
		}
		if v.Cities, err = visits(ctx, tx, truckID, "c.id"); err != nil {
			return err
		}
		if v.GreatRoads, err = lifeRoads(ctx, tx, truckID); err != nil {
			return err
		}
		if v.Ferries, err = lifeFerries(ctx, tx, truckID); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, lifeTrips+`SELECT b.km, min(t.arrives_at) FROM unnest($2::bigint[]) AS b (km) JOIN t ON t.so_far >= b.km * 1000 GROUP BY b.km ORDER BY b.km`, truckID, sim.BadgesAt)
		if err != nil {
			return err
		}
		v.Badges, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (b Badge, err error) {
			var at time.Time
			err = row.Scan(&b.Km, &at)
			b.At = at.UnixMilli()
			return b, err
		})
		return err
	})
	if next := sim.NextBadge(v.Meters); next > 0 {
		v.NextBadge = &NextBadge{next, next - v.Meters/1000}
	}
	v.Badges = listed(v.Badges)
	return v, err
}

func lifeTrip(ctx context.Context, tx pgx.Tx, truckID int64, order string) (*LifeTrip, error) {
	var l LifeTrip
	var at time.Time
	err := tx.QueryRow(ctx, lifeTrips+`SELECT t.id, t.from_city, t.to_city, f.cargo, t.meters, t.arrives_at FROM t LEFT JOIN freight f ON f.id = t.freight_id WHERE t.has_arrived ORDER BY `+order+` LIMIT 1`, truckID).
		Scan(&l.ID, &l.From, &l.To, &l.Cargo, &l.Meters, &at)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	l.ArrivedAt = at.UnixMilli()
	return &l, err
}

func bestMonth(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (*Month, error) {
	var m Month
	err := tx.QueryRow(ctx, `SELECT `+finishedDay+` / $3::int * $3::int, sum(x.profit)::bigint, count(*)
		FROM trip t CROSS JOIN world w JOIN LATERAL (SELECT coalesce(sum(e.amount), 0) AS profit FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash'
			WHERE m.company_id = $1 AND m.trip_id = t.id) x ON true
		WHERE t.truck_id = $2 AND t.state = 'done' GROUP BY 1 ORDER BY 2 DESC, 1 LIMIT 1`, companyID, truckID, sim.DaysInSeason).Scan(&m.Day, &m.Profit, &m.Trips)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &m, err
}

func visits(ctx context.Context, tx pgx.Tx, truckID int64, what string) ([]Visits, error) {
	rows, err := tx.Query(ctx, `SELECT `+what+`, count(DISTINCT t.id), min(v.at) FROM trip t
			CROSS JOIN LATERAL `+wasIn+` JOIN city c ON c.id = v.city
		WHERE t.truck_id = $1 AND t.state = 'done' GROUP BY 1 ORDER BY `+firstVisit+`, 1`, truckID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v Visits, err error) {
		var at time.Time
		err = row.Scan(&v.Where, &v.Trips, &at)
		v.FirstAt = at.UnixMilli()
		return v, err
	})
	return listed(list), err
}

// noteTrip keeps what everybody can see of a diary: the countries of a finished trip, and
// when the vehicle has got its highest badge. The distances are those of the vehicle before
// and after the trip.
func noteTrip(ctx context.Context, tx pgx.Tx, tripID, before, after int64) error {
	_, err := tx.Exec(ctx, `UPDATE truck k SET badge_at = CASE WHEN $2 THEN t.arrives_at ELSE k.badge_at END,
			countries = k.countries || ARRAY(SELECT c.country FROM `+wasIn+` JOIN city c ON c.id = v.city
				WHERE c.country <> ALL (k.countries) GROUP BY c.country ORDER BY min(v.n))
		FROM trip t WHERE t.id = $1 AND k.id = t.truck_id`, tripID, sim.BadgeFor(after) > sim.BadgeFor(before))
	return err
}

// beginDiaries does the same for all trips from before there were diaries. Whoever has
// finished a trip has been in a country, so it finds a vehicle only once.
func (g *Game) beginDiaries(ctx context.Context) error {
	_, err := g.db.Exec(ctx, `WITH done AS (
			SELECT t.id, t.truck_id, t.arrives_at,
				(SELECT coalesce(sum(r.meters), 0) FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id) + t.extra_meters AS meters
			FROM trip t WHERE t.state = 'done'
		), way AS (SELECT truck_id, arrives_at, sum(meters) OVER (PARTITION BY truck_id ORDER BY arrives_at, id) AS so_far FROM done)
		UPDATE truck k SET
			badge_at = (SELECT min(w.arrives_at) FROM way w WHERE w.truck_id = k.id AND w.so_far >= (SELECT max(b.km) * 1000 FROM unnest($1::bigint[]) b (km) WHERE b.km * 1000 <= k.meters)),
			countries = ARRAY(SELECT c.country FROM trip t CROSS JOIN LATERAL `+wasIn+` JOIN city c ON c.id = v.city
				WHERE t.truck_id = k.id AND t.state = 'done' GROUP BY c.country ORDER BY `+firstVisit+`, c.country)
		WHERE k.countries = '{}' AND EXISTS (SELECT FROM done d WHERE d.truck_id = k.id)`, sim.BadgesAt)
	return err
}

// ShowFlags puts small flags into the window of a vehicle, for the countries where it has
// been, or takes them away.
func (g *Game) ShowFlags(ctx context.Context, companyID, truckID int64, isOn bool) error {
	tag, err := g.db.Exec(ctx, `UPDATE truck SET shows_flags = $3 WHERE id = $2 AND company_id = $1 AND gone_at IS NULL`, companyID, truckID, isOn)
	if err == nil && tag.RowsAffected() == 0 {
		return missing("vehicle", pgx.ErrNoRows)
	}
	if err == nil {
		g.OnTruckChange(truckID)
	}
	return err
}

// flagsOf returns the countries that everybody can see on a vehicle.
func flagsOf(isOn bool, countries []string) []string {
	if !isOn {
		return []string{}
	}
	return listed(slices.Clone(countries))
}
