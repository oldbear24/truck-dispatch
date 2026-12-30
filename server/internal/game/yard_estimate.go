package game

import (
	"context"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// How long it takes until a building has paid for itself is an estimate from what the
// company has really done in the last days. Everything in it is something that the player
// has seen: bills, breakdowns that have happened, fuel that was bought in that city, and
// loads that a dispatcher has booked. So it tells nothing about any chance.

const (
	// lookBack is how many game days the estimate looks at, because many things do not
	// happen every day.
	lookBack = 28

	// protected is how much of what the trucks drive is soon after a service, when they
	// come home as often as in the simulation.
	protected = 0.5

	// anHour is what the time of a truck is worth that stands on the road.
	anHour = 15 * sim.Euro

	// tooLong is when the answer is that nobody can say, in game days.
	tooLong = 4 * 365
)

// habits are what a company has done in lookBack days.
type habits struct {
	breakdowns float64 // cents, with the time
	fuel       float64 // cents, bought in the city of the yard
	booked     float64 // loads, by a dispatcher
	calls      float64 // cents that one service truck has earned
}

func (g *Game) habitsOf(ctx context.Context, companyID int64, city string) (h habits, err error) {
	since := g.now().Add(-g.clock.Real(lookBack * 24 * time.Hour))
	err = g.db.QueryRow(ctx, `SELECT
			(SELECT coalesce(sum(i.price + i.hold_ms / 3600000.0 * $4), 0)::float8 FROM incident i JOIN trip t ON t.id = i.trip_id JOIN truck k ON k.id = t.truck_id
				WHERE k.company_id = $1 AND i.kind = 'breakdown' AND i.happened_at > $2),
			(SELECT coalesce(sum((t.tank->'stop'->>'ml')::float8 / 1000 * (t.tank->'stop'->>'price')::float8), 0) FROM trip t JOIN truck k ON k.id = t.truck_id
				WHERE k.company_id = $1 AND t.departed_at > $2 AND t.tank->'stop'->>'city' = $3),
			(SELECT count(*)::float8 FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.company_id = $1 AND t.departed_at > $2 AND t.by_dispatcher),
			(SELECT coalesce(sum(j.pays - j.costs) / count(DISTINCT s.id), 0)::float8 FROM service_job j JOIN service_truck s ON s.id = j.service_truck_id JOIN yard y ON y.id = s.yard_id
				WHERE y.company_id = $1 AND y.city_id = $3 AND j.kind <> 'own' AND j.starts_at > $2)`,
		companyID, since, city, int64(anHour)).Scan(&h.breakdowns, &h.fuel, &h.booked, &h.calls)
	return h, err
}

// brings is what one level of a building would have brought in lookBack days, in cents.
func (h habits) brings(l sim.BuildingLevel, percent yardLevels) float64 {
	const bills = lookBack / sim.YardBillDays
	sum := bills * float64(int64(l.Earns)*percent.earnings-int64(l.Costs)*percent.costs) / 100
	sum += h.breakdowns * protected * float64(l.FewerBreakdowns) / 100
	sum += h.fuel * float64(l.PercentOff) / 100
	sum += h.calls * float64(l.ServiceTrucks)
	if l.PerLoad > 0 {
		sum += h.booked * float64(sim.DispatcherPerLoad-l.PerLoad)
	}
	return sum
}

// paysBack returns after how many game days a level has paid for its price, compared with
// the one below it. Nil if nobody can say that.
func (h habits) paysBack(kind sim.BuildingKind, level int, percent yardLevels) *int {
	more := h.brings(kind.Level(level), percent) - h.brings(kind.Level(level-1), percent)
	if more <= 0 {
		return nil
	}
	days := math.Ceil(float64(percent.price(kind.Level(level).Price)) / more * lookBack)
	if days > tooLong {
		return nil
	}
	return new(int(days))
}

// cityOfEstimate is that of the yard that a player looks at, or of the one at home.
func (g *Game) cityOfEstimate(ctx context.Context, companyID, yardID int64) (string, error) {
	yards, err := yardsOf(ctx, g.db, companyID)
	if err != nil || len(yards) == 0 {
		return "", err
	}
	if yardID == 0 {
		return yards[0].city, nil
	}
	i := slices.IndexFunc(yards, func(y *yard) bool { return y.id == yardID })
	if i < 0 {
		return "", fmt.Errorf("yard: %w", ErrNotFound)
	}
	return yards[i].city, nil
}
