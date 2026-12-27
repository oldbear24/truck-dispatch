package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// CityNotes is what a company knows about a city from its own visits. At least
// half of them saw a number of loads between LoadsFrom and LoadsTo. The pay is
// per km. It is null, like the cargo, if there never was a load.
type CityNotes struct {
	City        string     `json:"city"`
	Visits      int        `json:"visits"`
	LastVisitAt int64      `json:"lastVisitAt"`
	LoadsFrom   int        `json:"loadsFrom"`
	LoadsTo     int        `json:"loadsTo"`
	AveragePay  *sim.Money `json:"averagePay"`
	BestPay     *sim.Money `json:"bestPay"`
	TopCargo    *string    `json:"topCargo"` // seen most often
}

// recordVisit notes what a city offers to trucks when one of the company's
// vehicles arrives, or when the company is founded there. Small loads are alike
// in every city, so there is nothing to remember about them. If the server
// handles an arrival late, for example after downtime, this is on purpose the
// market as it is now: nobody knows any more what it looked like at that time,
// and the player finds the city like this too. Loads that help in an event are
// left out, because they say nothing about what the city is usually like.
func (g *Game) recordVisit(ctx context.Context, tx pgx.Tx, companyID int64, city string, tripID *int64, at time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO city_visit (company_id, city_id, trip_id, at, cargo, per_km)
		SELECT $1, $2, $3, $4, coalesce(array_agg(cargo ORDER BY id), '{}'),
			coalesce(array_agg(round(reward * 1000.0 / meters)::bigint ORDER BY id), '{}')
		FROM freight WHERE from_city = $2 AND vehicle = 'truck' AND training_for IS NULL AND event_id IS NULL AND company_id IS NULL AND expires_at > $5 AND meters > 0`,
		companyID, city, tripID, at, g.now())
	return err
}

// recordArrival notes the visit at the end of a trip, and brings a letter if it
// is the first one to another city than the home city. A trip within a city is
// no visit, because the vehicle never left.
func (g *Game) recordArrival(ctx context.Context, tx pgx.Tx, tripID int64) error {
	var companyID int64
	var home, from, city string
	var at time.Time
	if err := tx.QueryRow(ctx, `SELECT c.id, c.home_city, t.from_city, t.to_city, t.arrives_at
		FROM trip t JOIN truck k ON k.id = t.truck_id JOIN company c ON c.id = k.company_id WHERE t.id = $1`, tripID).
		Scan(&companyID, &home, &from, &city, &at); err != nil || from == city {
		return err
	}
	if city != home {
		if err := send(ctx, tx, companyID, story.FirstCity, at); err != nil {
			return err
		}
	}
	return g.recordVisit(ctx, tx, companyID, city, &tripID, at)
}

// Notebook returns a company's notes, the latest visit first.
func (g *Game) Notebook(ctx context.Context, companyID int64) ([]CityNotes, error) {
	rows, err := g.db.Query(ctx, `
		SELECT v.city_id, count(*), max(v.at),
			percentile_disc(0.25) WITHIN GROUP (ORDER BY cardinality(v.cargo)),
			percentile_disc(0.75) WITHIN GROUP (ORDER BY cardinality(v.cargo)),
			(SELECT round(avg(p))::bigint FROM city_visit o, unnest(o.per_km) p WHERE o.company_id = $1 AND o.city_id = v.city_id),
			(SELECT max(p) FROM city_visit o, unnest(o.per_km) p WHERE o.company_id = $1 AND o.city_id = v.city_id),
			(SELECT c FROM city_visit o, unnest(o.cargo) c WHERE o.company_id = $1 AND o.city_id = v.city_id
				GROUP BY c ORDER BY count(*) DESC, c LIMIT 1)
		FROM city_visit v WHERE v.company_id = $1 GROUP BY v.city_id ORDER BY max(v.at) DESC, v.city_id`, companyID)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (n CityNotes, err error) {
		var last time.Time
		err = row.Scan(&n.City, &n.Visits, &last, &n.LoadsFrom, &n.LoadsTo, &n.AveragePay, &n.BestPay, &n.TopCargo)
		n.LastVisitAt = last.UnixMilli()
		return n, err
	})
}
