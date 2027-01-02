package game

import (
	"context"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The own crane of a company. Its trains and planes load and unload quicker there, and all have a place of their own, so
// they never wait for a track, a stand or a berth of the others. A trip keeps what it was planned with.

// OwnCrane says at which ends of a trip there is one.
type OwnCrane struct {
	From bool `json:"from"`
	To   bool `json:"to"`
}

func ownCrane(levels [2]int) *OwnCrane {
	if levels == [2]int{} {
		return nil
	}
	return &OwnCrane{levels[0] > 0, levels[1] > 0}
}

// cranesOf returns the levels of those at both ends of a trip, 0 for none and while the buildings sleep.
func (g *Game) cranesOf(ctx context.Context, q querier, companyID int64, lineID, from, to string) (levels [2]int, err error) {
	for i, stop := range []string{from, to} {
		b, err := g.worksAt(ctx, q, companyID, lineID, stop, sim.Crane)
		if err != nil {
			return levels, err
		}
		levels[i] = b
	}
	return levels, nil
}

// worksAt is the highest level of an own building at a stop that works now, or 0.
func (g *Game) worksAt(ctx context.Context, q querier, companyID int64, lineID, stop string, kind sim.LandKind) (level int, err error) {
	err = q.QueryRow(ctx, `SELECT coalesce(max(b.level), 0) FROM line_land a JOIN line_building b ON b.land_id = a.id
		WHERE a.company_id = $1 AND a.line = $2 AND a.stop = $3 AND a.left_at IS NULL AND b.kind = $4 AND NOT EXISTS (SELECT FROM yard_books w WHERE w.company_id = a.company_id AND w.is_asleep)`,
		companyID, lineID, stop, kind).Scan(&level)
	return level, err
}

// kindOf is the kind of a line, also while the lines are switched off.
func kindOf(lineID string) (k sim.LineKind) {
	for _, l := range allLines {
		if l.id == lineID {
			return l.kind
		}
	}
	return k
}

// unloadsAt is how long it takes to unload a trip at a stop, which is not always its goal. The own crane is only there.
func (t carrierTrip) unloadsAt(stop string) time.Duration {
	if stop == t.to {
		return t.unload
	}
	return kindOf(t.line).Later(t.unload, t.cranes[1]).Truncate(time.Millisecond)
}

// unloads is the same for where it ends, as far as anybody knows.
func (t carrierTrip) unloads() time.Duration {
	if t.endsAt != nil {
		return t.unloadsAt(*t.endsAt)
	}
	return t.unload
}

// isCraneBusy reports whether the crane on this land loads or unloads somebody right now.
func (g *Game) isCraneBusy(ctx context.Context, q querier, l *land) (bool, error) {
	if l.on(string(sim.Crane)) == nil {
		return false, nil
	}
	of, err := g.line(l.line)
	if err != nil {
		return false, err
	}
	rows, err := q.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id
		WHERE c.company_id = $1 AND c.line = $2 AND t.state IN ('planned', 'underway') AND (t.from_stop = $3 AND t.crane_from > 0 OR t.to_stop = $3 AND t.crane_to > 0)`, l.companyID, l.line, l.stop)
	if err != nil {
		return false, err
	}
	trips, err := pgx.CollectRows(rows, scanCarrierTrip)
	now := g.now()
	return slices.ContainsFunc(trips, func(t carrierTrip) bool {
		if t.from == l.stop && t.state == "planned" {
			return !now.Before(t.departs.Add(-g.clock.Real(of.kind.Sooner(of.kind.Closes, t.cranes[0]))))
		}
		return t.to == l.stop && t.state == "underway" && !t.asks() && !now.Before(t.arrives.Add(-t.unload))
	}), err
}
