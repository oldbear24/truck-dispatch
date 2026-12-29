package game

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Record is a line in the record book. Everything is worked out from finished
// trips, so nothing has to be stored.
type Record struct {
	ID    string `json:"id"`
	Own   *Best  `json:"own"`   // null until the company has one
	World *Best  `json:"world"` // of all companies, null only in a world without any
}

// Best is the best that one company has done.
type Best struct {
	Company string  `json:"company"`
	IsOwn   bool    `json:"isOwn"`
	Value   int64   `json:"value"` // metres, cents or kilograms
	Day     int     `json:"day"`   // of the game, counted from 0. For a week, its first day.
	From    *string `json:"from"`  // cities, only for a trip
	To      *string `json:"to"`

	companyID int64
}

// finishedDay is Clock.Day in SQL, for the arrival of trip t in world w.
const finishedDay = `floor((extract(epoch FROM t.arrives_at - w.epoch) * w.speed::numeric
	+ extract(epoch FROM w.epoch - date_trunc('day', w.epoch, 'UTC'))) / 86400)::int`

// recordBook says in SQL who is the best: a company, a value, a game day and
// two cities. $1 is one company, or null for all of them. Whoever was first
// keeps a record that somebody else only equals.
var recordBook = []struct{ id, best string }{
	// Only with a load, and without the way to it. Otherwise an empty trip across the whole map would do.
	{"longest_trip", `SELECT k.company_id, sum(r.meters)::bigint, ` + finishedDay + `, t.from_city, t.to_city
		FROM trip t JOIN truck k ON k.id = t.truck_id CROSS JOIN world w
			JOIN trip_leg l ON l.trip_id = t.id AND l.loaded JOIN route_cache r ON r.id = l.route_id
		WHERE t.state = 'done' AND t.freight_id IS NOT NULL AND ($1::bigint IS NULL OR k.company_id = $1)
		GROUP BY t.id, k.company_id, w.epoch, w.speed ORDER BY 2 DESC, t.arrives_at, t.id LIMIT 1`},
	// What the trips of a day have brought, less their costs. Like in the trip reports, buying a truck does not count.
	{"best_day", `SELECT k.company_id, sum(e.amount)::bigint, ` + finishedDay + `, NULL::text, NULL::text
		FROM trip t JOIN truck k ON k.id = t.truck_id CROSS JOIN world w
			JOIN money_transaction m ON m.trip_id = t.id JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash'
		WHERE t.state = 'done' AND ($1::bigint IS NULL OR k.company_id = $1)
		GROUP BY 1, 3 HAVING sum(e.amount) > 0 ORDER BY 2 DESC, 3, 1 LIMIT 1`},
	// Each load counts with what a truck may carry. Everybody reads this book, and nobody may find out that a truck was too heavy.
	{"most_tonnes", `SELECT k.company_id, round(sum(least(f.tonnes, ` + fmt.Sprint(sim.MaxTonnes) + `))::numeric * 1000)::bigint, ` + finishedDay + ` / $2::int * $2::int, NULL::text, NULL::text
		FROM trip t JOIN truck k ON k.id = t.truck_id CROSS JOIN world w JOIN freight f ON f.id = t.freight_id
		WHERE t.state = 'done' AND ($1::bigint IS NULL OR k.company_id = $1)
		GROUP BY 1, 3 ORDER BY 2 DESC, 3, 1 LIMIT 1`},
}

// worldRecords are the same for everybody, and the server looks at all trips
// to find them. So it does that only from time to time.
type worldRecords struct {
	mu    sync.Mutex
	until time.Time
	best  map[string]*Best
}

const recordsLast = 5 * time.Minute

// Records returns the record book as one company sees it.
func (g *Game) Records(ctx context.Context, companyID int64) ([]Record, error) {
	own, err := g.bests(ctx, &companyID)
	if err != nil {
		return nil, err
	}
	world, err := g.worldBests(ctx)
	if err != nil {
		return nil, err
	}
	records := make([]Record, len(recordBook))
	for i, r := range recordBook {
		records[i] = Record{ID: r.id}
		if b := own[r.id]; b != nil {
			b.IsOwn = true
			records[i].Own = b
		}
		if b := world[r.id]; b != nil {
			seen := *b // the others see the same one, and for them it is not their own
			seen.IsOwn = b.companyID == companyID
			records[i].World = &seen
		}
		// The company's own part is newer.
		if b, w := records[i].Own, records[i].World; b != nil && (w == nil || b.Value > w.Value) {
			records[i].World = b
		}
	}
	return records, nil
}

func (g *Game) worldBests(ctx context.Context) (map[string]*Best, error) {
	g.records.mu.Lock()
	defer g.records.mu.Unlock()
	if now := g.now(); g.records.best == nil || !now.Before(g.records.until) {
		best, err := g.bests(ctx, nil)
		if err != nil {
			return nil, err
		}
		g.records.best, g.records.until = best, now.Add(recordsLast)
	}
	return g.records.best, nil
}

// bests works out the records of one company, or of all together.
func (g *Game) bests(ctx context.Context, companyID *int64) (map[string]*Best, error) {
	best := map[string]*Best{}
	for _, r := range recordBook {
		args := []any{companyID}
		if r.id == "most_tonnes" {
			args = append(args, sim.DaysInSeason)
		}
		var b Best
		err := g.db.QueryRow(ctx, `SELECT o.name, b.* FROM (`+r.best+`) AS b (company_id, value, day, from_city, to_city) JOIN company o ON o.id = b.company_id`, args...).
			Scan(&b.Company, &b.companyID, &b.Value, &b.Day, &b.From, &b.To)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		} else if err != nil {
			return nil, err
		}
		best[r.id] = &b
	}
	return best, nil
}
