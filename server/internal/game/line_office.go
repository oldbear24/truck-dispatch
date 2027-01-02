package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// An own office at a stop makes the hired trucks there cheaper: those that bring loads to the stop, and those that take
// them away from it. Every price of a hired truck comes from hireFor, so it is the same in a quote, in a view and in the
// bank.

// offices are those of a company that work now, by the stop.
type offices map[string]office

type office struct {
	land int64
	off  sim.Money // percent
}

func (g *Game) officesOf(ctx context.Context, q querier, companyID int64) (offices, error) {
	rows, err := q.Query(ctx, `SELECT a.stop, a.id, max(b.level) FROM line_land a JOIN line_building b ON b.land_id = a.id AND b.kind = 'office' AND b.level > 0
		WHERE a.company_id = $1 AND a.left_at IS NULL AND NOT EXISTS (SELECT FROM yard_books w WHERE w.company_id = a.company_id AND w.is_asleep) GROUP BY a.id`, companyID)
	if err != nil {
		return nil, err
	}
	list := offices{}
	var stop string
	var land int64
	var level int
	_, err = pgx.ForEachRow(rows, []any{&stop, &land, &level}, func() error {
		list[stop] = office{land, sim.LineOffice.Level(level).TrucksOff}
		return nil
	})
	return list, err
}

// at returns the one where a truck loads or unloads at a stop. Away from both stops, nobody has one.
func (o offices) at(x lineOrder, on legOf) office {
	switch on {
	case firstLeg:
		return o[x.FromStop]
	case lastLeg:
		return o[x.ToStop]
	}
	return office{}
}

// hireFor is hire for a company with some offices. It also says what that saves.
func (g *Game) hireFor(own offices, o lineOrder, on legOf) (price sim.Money, takes time.Duration, meters int64, saves sim.Money) {
	price, takes, meters = g.hire(o, on)
	less := price * (100 - own.at(o, on).off) / 100
	return less, takes, meters, price - less
}

const savedDays = 28 // of the game

// noteSavings remembers what some hired trucks have cost less, by the land of the office.
func noteSavings(ctx context.Context, tx pgx.Tx, saved map[int64]sim.Money, at time.Time) error {
	for land, sum := range saved {
		if sum <= 0 {
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO line_saving (land_id, at, amount) VALUES ($1, $2, $3)`, land, at, int64(sum)); err != nil {
			return err
		}
	}
	return nil
}

// Saved is what an office has saved in the last days of the game.
type Saved struct {
	Amount sim.Money `json:"amount"`
	Days   int       `json:"days"`
}

// savedOn returns nil as long as nobody has hired a truck there.
func (g *Game) savedOn(ctx context.Context, q querier, landID int64) (*Saved, error) {
	now := g.now()
	var sum int64
	var first *time.Time
	if err := q.QueryRow(ctx, `SELECT coalesce(sum(amount) FILTER (WHERE at > $2), 0)::bigint, min(at) FROM line_saving WHERE land_id = $1`, landID, now.Add(-g.clock.Real(savedDays*24*time.Hour))).Scan(&sum, &first); err != nil || first == nil {
		return nil, err
	}
	return &Saved{sim.Money(sum), min(int(g.gameTime(now.Sub(*first))/(24*time.Hour))+1, savedDays)}, nil
}
