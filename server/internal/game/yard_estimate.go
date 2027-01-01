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

	// usualCalls is what a service truck earns with strangers in lookBack days, for somebody
	// who has no workshop yet: about two calls in a real day, as in the simulation for a
	// player who looks that often.
	usualCalls = 560 * sim.Euro

	// tooLong is when the answer is that nobody can say, in game days.
	tooLong = 4 * 365
)

// habits are what a company has done in lookBack days.
type habits struct {
	breakdowns float64 // cents, with the time
	fuel       float64 // cents, bought in the city of the yard
	booked     float64 // loads, by a dispatcher
	calls      float64 // cents that one service truck has earned, or would earn if there is none yet
}

// habitsOf reads all trips of a company, which takes 50 ms for somebody with 300,000 of them.
// That is fine, because the page asks only when a player opens the list of buildings.
func (g *Game) habitsOf(ctx context.Context, companyID int64, city string) (h habits, err error) {
	since := g.now().Add(-g.clock.Real(lookBack * 24 * time.Hour))
	err = g.db.QueryRow(ctx, `SELECT
			(SELECT coalesce(sum(i.price + i.hold_ms / 3600000.0 * $4), 0)::float8 FROM incident i JOIN trip t ON t.id = i.trip_id JOIN truck k ON k.id = t.truck_id
				WHERE k.company_id = $1 AND i.kind = 'breakdown' AND i.happened_at > $2),
			(SELECT coalesce(sum((t.tank->'stop'->>'ml')::float8 / 1000 * (t.tank->'stop'->>'price')::float8), 0) FROM trip t JOIN truck k ON k.id = t.truck_id
				WHERE k.company_id = $1 AND t.departed_at > $2 AND t.tank->'stop'->>'city' = $3),
			(SELECT count(*)::float8 FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.company_id = $1 AND t.departed_at > $2 AND t.by_dispatcher),
			CASE WHEN EXISTS (SELECT FROM yard y JOIN building b ON b.yard_id = y.id WHERE y.company_id = $1 AND y.city_id = $3 AND b.kind = 'workshop' AND b.level > 0)
				THEN (SELECT coalesce(sum(j.pays - j.costs) / count(DISTINCT s.id), 0)::float8 FROM service_job j JOIN service_truck s ON s.id = j.service_truck_id JOIN yard y ON y.id = s.yard_id
					WHERE y.company_id = $1 AND y.city_id = $3 AND j.kind <> 'own' AND j.starts_at > $2) ELSE $5::float8 END`,
		companyID, since, city, int64(anHour), float64(usualCalls)).Scan(&h.breakdowns, &h.fuel, &h.booked, &h.calls)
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
	more := h.brings(percent.of(kind, level), percent) - h.brings(percent.of(kind, level-1), percent)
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

// nextTruck says what a leased truck would bring if it earned as much as those that the
// company has. A young company has fewer days to look at.
func (g *Game) nextTruck(ctx context.Context, companyID int64) (*NextTruck, error) {
	var model sim.Model
	for _, m := range sim.Models {
		if m.Type.ID == sim.Truck.ID && m.Terms != nil && (model.Terms == nil || m.Terms.Deposit+m.Terms.Payment < model.Terms.Deposit+model.Terms.Payment) {
			model = m
		}
	}
	since := g.now().Add(-g.clock.Real(lookBack * 24 * time.Hour))
	var earned, trucks, trips int64
	var begin *time.Time
	if err := g.db.QueryRow(ctx, `SELECT coalesce(sum(e.amount), 0)::bigint, (SELECT count(*) FROM truck WHERE company_id = $1 AND type = 'truck' AND gone_at IS NULL), count(DISTINCT t.id), greatest((SELECT created_at FROM company WHERE id = $1), $2)
		FROM trip t JOIN truck k ON k.id = t.truck_id AND k.type = 'truck' JOIN money_transaction m ON m.trip_id = t.id JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash'
		WHERE k.company_id = $1 AND t.state = 'done' AND t.arrives_at > $2`, companyID, since).Scan(&earned, &trucks, &trips, &begin); err != nil {
		return nil, err
	}
	const between = sim.YardBillDays * 24 * time.Hour
	days := g.gameTime(g.now().Sub(*begin))
	if trips < 3 || trucks == 0 || days < 24*time.Hour {
		return nil, nil // too little to say anything
	}
	each := sim.Money(float64(earned) / float64(trucks) * float64(between) / float64(days))
	lease := model.Terms.Payment * sim.YardBillDays / sim.Money(model.Terms.Days)
	if each <= lease {
		return nil, nil
	}
	return &NextTruck{model.Terms.Deposit + model.Terms.Payment, each - lease}, nil
}
