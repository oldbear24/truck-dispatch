package game

import (
	"context"
	"math"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// How long it takes until a building at a stop has paid for itself is an estimate, as for the yards: what it brings
// with every bill from others, and what it would have saved with what the carriers of this company have done in the last
// days. The same numbers say what a building saves that stands there already. The prices were measured with a
// simulation, and line_estimate_test.go compares both.

// landHabits are what a company does on a line between two bills, on average, in cents and trips.
type landHabits struct {
	trips  float64   // from this stop
	care   float64   // parts and checks at both stops
	trucks float64   // hired ones at this stop
	net    float64   // what a load leaves after its trucks
	energy []oneTank // what each trip has bought here, for the whole time of the look back
	bills  float64   // in that time
}

// oneTank is the energy of one trip from a stop.
type oneTank struct {
	units  float64
	per100 float64 // the price of that moment
}

const (
	// careHere is the part of all care that the own works can do. The carriers come there on every second trip, and who
	// has works can wait with a part until then.
	careHere = 0.8
	// leastDays is for a new company on a line, so that one good trip does not promise too much.
	leastDays = 7 // of the game
)

// shedWorth is which part of their pay own orders bring on top. Most of them only take the place of a usual order.
var shedWorth = map[string]float64{sim.Train.ID: 0.15, sim.Plane.ID: 0.06, sim.Boat.ID: 0.25, sim.Ship.ID: 0.25}

func (g *Game) landHabitsOf(ctx context.Context, q querier, companyID int64, l line, stop string) (h landHabits, err error) {
	now := g.now()
	since := now.Add(-g.clock.Real(lookBack * 24 * time.Hour))
	var first *time.Time
	var care, trucks, paid, loads float64
	if err := q.QueryRow(ctx, `SELECT
			(SELECT min(t.departs_at) FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.company_id = $1 AND c.line = $2 AND t.state = 'done'),
			(SELECT count(*)::float8 FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.company_id = $1 AND c.line = $2 AND t.state = 'done' AND t.from_stop = $3 AND t.departs_at > $4),
			(SELECT coalesce(sum(x.price), 0)::float8 FROM carrier_work x JOIN carrier c ON c.id = x.carrier_id WHERE c.company_id = $1 AND c.line = $2 AND x.at > $4 AND x.what <> $5 AND x.done_by IN ($6, $7)),
			(SELECT coalesce(-sum(e.amount), 0)::float8 FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' JOIN line_order o ON o.id = m.line_order WHERE m.company_id = $1 AND m.kind = 'hired_truck' AND m.at > $4 AND o.line = $2),
			(SELECT coalesce(sum(o.paid), 0)::float8 FROM line_order o WHERE o.company_id = $1 AND o.line = $2 AND o.state = 'done' AND o.ended_at > $4),
			(SELECT coalesce(sum(o.loads), 0)::float8 FROM line_order o WHERE o.company_id = $1 AND o.line = $2 AND o.state = 'done' AND o.ended_at > $4)`,
		companyID, l.id, stop, since, workWash, byPlayer, byRule).Scan(&first, &h.trips, &care, &trucks, &paid, &loads); err != nil {
		return h, err
	}
	if first == nil {
		return h, nil // nobody can say more than what others pay
	}
	days := float64(g.gameTime(now.Sub(*first))) / float64(24*time.Hour)
	h.bills = min(max(days, leastDays), lookBack) / sim.YardBillDays
	h.trips, h.care, h.trucks = h.trips/h.bills, care/h.bills, trucks/h.bills/2
	if loads > 0 {
		h.net = max(0, (paid-trucks)/loads)
	}
	// What came from the own store had another price.
	rows, err := q.Query(ctx, `SELECT t.bought::float8, coalesce((t.energy_cost - t.own_value / 100.0) * 100 / nullif(t.bought - t.own_energy, 0), 0)::float8 FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id
		WHERE c.company_id = $1 AND c.line = $2 AND t.state = 'done' AND t.from_stop = $3 AND t.departs_at > $4 AND t.bought > 0`, companyID, l.id, stop, since)
	if err != nil {
		return h, err
	}
	h.energy, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (x oneTank, err error) {
		err = row.Scan(&x.units, &x.per100)
		if x.per100 <= 0 {
			x.per100 = float64(g.energyAt(l, stop, sim.DayOfEnergy()))
		}
		return x, err
	})
	return h, err
}

// saves is what one level saves or brings between two bills, without what others pay.
func (h landHabits) saves(k sim.LineKind, kind sim.LandKind, level int, day sim.Money) float64 {
	l := kind.Level(level)
	switch kind {
	case sim.Works:
		return h.care * careHere * float64(l.PartsOff) / 100
	case sim.LineOffice:
		return h.trucks * float64(l.TrucksOff) / 100
	case sim.GoodsShed:
		// Not more than the customers have.
		perLook := float64(k.ShedEvery()) / float64(sim.YardBillDays*24*time.Hour)
		orders := float64(l.Orders) * min(h.trips, 1/perLook)
		return orders * float64(k.Orders.OfShed().Loads[0]) * h.net * shedWorth[k.ID]
	case sim.EnergyStore:
		if h.bills == 0 {
			return 0
		}
		sum := 0.0
		for _, x := range h.energy {
			less := x.per100 * float64(l.PercentOff) / 100
			if k.Machine.Energy.Tank == 0 { // the store pays the average of the day, whatever the hour costs
				less = max(0, x.per100-float64(day)*float64(100-l.PercentOff)/100)
			}
			sum += min(x.units, float64(l.Fillings*k.Filling())) * less / 100
		}
		return sum / h.bills
	}
	return 0 // a crane lives from what others pay
}

// landPaysBack returns after how many game days a level has paid for its price, compared with the one below it. Nil if
// that is too long to say it.
func (h landHabits) landPaysBack(k sim.LineKind, kind sim.LandKind, level int, day sim.Money, percent yardLevels) *int {
	brings := func(n int) float64 {
		l := kind.Level(n)
		return float64(int64(l.Earns)*percent.earnings-int64(l.Costs)*percent.costs)/100 + h.saves(k, kind, n, day)
	}
	more := brings(level) - brings(level-1)
	if more <= 0 {
		return nil
	}
	days := math.Ceil(float64(percent.price(kind.Level(level).Price)) / more * sim.YardBillDays)
	if days > tooLong {
		return nil
	}
	return new(int(days))
}
