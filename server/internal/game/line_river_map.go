package game

import (
	"context"
	"time"

	"github.com/jackc/pgx/v5"
)

// The map of the water: how deep a river is on each stretch. It comes from the same river as every quote, so both never
// say different things: at the shallow place there is exactly the level of the day, and more everywhere else. Nobody
// learns more days than from the line itself.

type RiverMap struct {
	Shallow ShallowWaters `json:"shallow"`
	Days    []RiverDay    `json:"days"`
	Locks   []RiverLock   `json:"locks"`
	Boats   []RiverBoat   `json:"boats"` // own ones with a trip
}

type RiverDay struct {
	Day          int            `json:"day"`
	StartsAt     int64          `json:"startsAt"`
	Sure         string         `json:"sure"`
	Cm           int            `json:"cm"`
	IsFlood      bool           `json:"isFlood"`      // all boats stay
	IsLockNeeded bool           `json:"isLockNeeded"` // a boat that leaves on that day goes through the lock for low water
	Stretches    []RiverStretch `json:"stretches"`
}

type RiverStretch struct {
	From    int64 `json:"from"`
	To      int64 `json:"to"`
	DepthCm int   `json:"depthCm"` // for a day to come, what people expect
	LeastCm int   `json:"leastCm"` // whatever the weather does
}

type RiverLock struct {
	Name     string `json:"name"`
	Meters   int64  `json:"meters"`
	IsAlways bool   `json:"isAlways"` // false if boats only need it when the water is low
	TakesMs  int64  `json:"takesMs"`
	WaitMs   int64  `json:"waitMs"` // on average over the next 24 hours of the game
}

// RiverBoat is what an own boat needs on its trip.
type RiverBoat struct {
	CarrierID int64   `json:"carrierId"`
	TripID    int64   `json:"tripId"`
	NeedsCm   int     `json:"needsCm"`
	Tonnes    float64 `json:"tonnes"`
	CrossesAt *int64  `json:"crossesAt"` // when it is at the shallow place, null if it has been there
}

// RiverMap returns that of a line of boats.
func (g *Game) RiverMap(ctx context.Context, companyID int64, lineID string) (v RiverMap, err error) {
	l, err := g.line(lineID)
	if err != nil {
		return v, err
	}
	if l.kind.Water == nil {
		return v, Invalid("there is no river on this line")
	}
	v = RiverMap{Shallow: ShallowWaters{l.kind.Water.Shallow, int64(l.kind.Water.ShallowMeters)}, Days: []RiverDay{}, Locks: []RiverLock{}, Boats: []RiverBoat{}}
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		today := g.clock.Day(g.now())
		r, err := g.riverOn(ctx, tx, l, today)
		if err != nil {
			return err
		}
		reaches := l.kind.Way.Reaches(l.way.Meters)
		for day := today; day <= today+waterShown; day++ {
			x, least := r.at(day), r.lowest(day)
			d := RiverDay{Day: x.Day, StartsAt: x.StartsAt, Sure: x.Sure, Cm: x.Cm, IsFlood: x.Cm > r.rules.FloodCm, IsLockNeeded: l.kind.Way.Lock.Name != "" && r.rules.NeedsLock(x.Cm)}
			for _, s := range reaches {
				d.Stretches = append(d.Stretches, RiverStretch{s.From, s.To, s.Depth(x.Cm), s.Depth(least)})
			}
			v.Days = append(v.Days, d)
		}
		if v.Locks, err = g.riverLocks(ctx, tx, l); err != nil {
			return err
		}
		v.Boats, err = g.riverBoats(ctx, tx, l, companyID)
		return err
	})
	return v, err
}

func (g *Game) riverLocks(ctx context.Context, q querier, l line) ([]RiverLock, error) {
	w, list := l.kind.Way, []RiverLock{}
	takes := g.clock.Real(w.LockTakes()).Milliseconds()
	taken, err := g.takenOn(ctx, q, l, 0)
	if err != nil {
		return nil, err
	}
	for _, s := range w.Spots {
		if s.Gate == 0 {
			continue
		}
		const times = 48
		var sum time.Duration
		if w.HasOthers {
			for n := range times {
				sum += w.LockWait(taken, s, g.clock.Moment(g.now()).Add(time.Duration(n)*24*time.Hour/times))
			}
		}
		list = append(list, RiverLock{Name: s.Name, Meters: s.Gate, IsAlways: true, TakesMs: takes, WaitMs: g.clock.Real(sum / times).Milliseconds()})
	}
	if w.Lock.Name != "" {
		list = append(list, RiverLock{Name: w.Lock.Name, Meters: w.Lock.Meters, TakesMs: takes})
	}
	return list, nil
}

func (g *Game) riverBoats(ctx context.Context, q querier, l line, companyID int64) ([]RiverBoat, error) {
	rows, err := q.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.line = $1 AND c.company_id = $2 AND t.state IN ('planned', 'underway') ORDER BY t.id`, l.id, companyID)
	if err != nil {
		return nil, err
	}
	trips, err := pgx.CollectRows(rows, scanCarrierTrip)
	if err != nil {
		return nil, err
	}
	list := []RiverBoat{}
	for _, t := range trips {
		of, err := g.lineOn(t)
		if err != nil {
			return nil, err
		}
		of = of.on(t)
		b := RiverBoat{CarrierID: t.carrierID, TripID: t.id, NeedsCm: of.kind.Water.Needs(t.tonnes), Tonnes: t.tonnes}
		if t.near == nil && t.endsAt == nil {
			b.CrossesAt = new(g.timeTable(of, t).near.UnixMilli())
		}
		list = append(list, b)
	}
	return list, nil
}
