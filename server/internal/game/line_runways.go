package game

import (
	"context"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Runways that nobody can use for some time. All planes use the other one then, so more of them want the same slots. A
// slot that somebody has already keeps its time: only its way on the ground, and the beginning or the end of its
// flight, are other ones.

const runwayNews = "line_runway" // an event: something begins or ends that the pages show

// closedRunway is one of them. Nobody may learn of it before it is known.
type closedRunway struct {
	Stop, Runway, Kind string
	known, from, to    time.Time
}

// ClosedRunway is what everybody sees of it.
type ClosedRunway struct {
	Stop     string `json:"stop"`
	Runway   string `json:"runway"` // its id in the list of the ways on the ground
	Name     string `json:"name"`   // such as 12/30
	Kind     string `json:"kind"`
	IsUsual  bool   `json:"isUsual"` // planes normally use it
	StartsAt int64  `json:"startsAt"`
	EndsAt   int64  `json:"endsAt"`
}

type closedRunways []closedRunway

// runwaysAt are those of an airport, the usual one first. Two lines that share it have its runways twice, each with its
// own way to them. These are the ones of its host, and by them, everybody knows which one is closed.
func runwaysAt(stop string) []lines.Place {
	i := slices.IndexFunc(allLines, func(l line) bool { return l.hasStop(stop) })
	if i < 0 {
		return nil
	}
	return allLines[i].runways(stop)
}

// runways are the same as this line has them. Nobody else has more or fewer of them.
func (l line) runways(stop string) (list []lines.Place) {
	for _, p := range lines.Places() {
		if p.Kind == "runway" && p.Stop == stop && p.Line == l.id {
			list = append(list, p)
		}
	}
	slices.SortStableFunc(list, func(a, b lines.Place) int { return asInt(b.IsUsual) - asInt(a.IsUsual) })
	return list
}

func asInt(b bool) int {
	if b {
		return 1
	}
	return 0
}

// at is the closure at an airport in some moment, or nil.
func (c closedRunways) at(stop string, at time.Time) *closedRunway {
	for i, x := range c {
		if x.Stop == stop && !at.Before(x.from) && at.Before(x.to) {
			return &c[i]
		}
	}
	return nil
}

// isHere reports whether one of the other planes is there at all. Those that are diverted only come while a runway is
// closed, and nobody comes to an airport that has no other one.
func (g *Game) isHere(c closedRunways, stop string, o sim.Other) bool {
	x := c.at(stop, g.clock.At(o.Starts()))
	if x == nil {
		return !o.IsDiverted
	}
	return len(runwaysAt(stop)) > 1
}

// uses is the second runway if a plane with a slot in some moment has to use it, and nothing if it uses the usual one.
// Whoever has begun his way before people knew of the closure stays with his runway.
func (c closedRunways) uses(l line, stop string, slot, begins time.Time) (second lines.Place, ok bool) {
	x := c.at(stop, slot)
	if x == nil || begins.Before(x.known) {
		return second, false
	}
	list := l.runways(stop)
	if len(list) < 2 || runwaysAt(stop)[0].ID != x.Runway {
		return second, false
	}
	return list[1], true
}

// closedNow are those that people know of, as somebody has read them last. Every answer for a player reads them first.
func (g *Game) closedNow() closedRunways {
	if c := g.runways.Load(); c != nil {
		return *c
	}
	return nil
}

// readRunways reads what people know of now.
func (g *Game) readRunways(ctx context.Context, q querier) (closedRunways, error) {
	rows, err := q.Query(ctx, `SELECT stop, runway, kind, known_at, starts_at, ends_at FROM runway_closure WHERE known_at <= $1 AND ends_at > $2 ORDER BY starts_at, stop`, g.now(), g.now().Add(-g.clock.Real(trafficTo)))
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (x closedRunway, err error) {
		return x, row.Scan(&x.Stop, &x.Runway, &x.Kind, &x.known, &x.from, &x.to)
	})
	if err == nil {
		g.runways.Store((*closedRunways)(&list))
	}
	return list, err
}

func (c closedRunways) view(l line, is func(x closedRunway) bool) []ClosedRunway {
	list := []ClosedRunway{}
	for _, x := range c {
		if !is(x) {
			continue
		}
		v := ClosedRunway{Stop: x.Stop, Runway: x.Runway, Kind: x.Kind, StartsAt: x.from.UnixMilli(), EndsAt: x.to.UnixMilli()}
		for _, r := range runwaysAt(x.Stop) {
			if r.ID == x.Runway {
				v.Name, v.IsUsual = r.Name, r.IsUsual
			}
		}
		for _, r := range l.runways(x.Stop) { // as it is called on this line
			if r.IsUsual == v.IsUsual {
				v.Runway = r.ID
			}
		}
		list = append(list, v)
	}
	return list
}

// planRunways decides what is closed: maintenance for tomorrow, and for today what nobody has planned. The weather of
// today is there already. Another server that does the same gets the same result.
func (g *Game) planRunways(ctx context.Context, tx pgx.Tx, today int) error {
	for _, l := range g.openNow() {
		if l.kind.Air == nil {
			continue
		}
		for _, stop := range l.allStops() {
			l := g.host(l, stop) // and two lines that share it decide the same
			runways := runwaysAt(stop)
			if len(runways) == 0 {
				continue
			}
			plan := func(c sim.RunwayClosure) error {
				r := runways[0]
				if !c.IsUsual {
					r = runways[1]
				}
				known, from, to := g.clock.At(c.Known), g.clock.At(c.From), g.clock.At(c.To)
				if known.Before(g.now()) {
					return nil // nobody could prepare for it any more
				}
				// Never both runways of an airport at once.
				tag, err := tx.Exec(ctx, `INSERT INTO runway_closure (stop, runway, kind, known_at, starts_at, ends_at) SELECT $1, $2, $3, $4, $5, $6
					WHERE NOT EXISTS (SELECT FROM runway_closure WHERE stop = $1 AND starts_at < $6 AND ends_at > $5) ON CONFLICT DO NOTHING`, stop, r.ID, c.Kind, known, from, to)
				if err != nil || tag.RowsAffected() == 0 {
					return err
				}
				for _, at := range []time.Time{known, from, to} {
					if err := schedule(ctx, tx, at, runwayNews, struct{}{}); err != nil {
						return err
					}
				}
				return nil
			}
			hasTwo := len(runways) > 1
			if !hasTwo && l.kind.Way.Airports[stop].IsAlone {
				continue
			}
			if c, ok := sim.MaintenanceOn(g.dayLuck(l, "maintenance "+stop, int64(today+1)), today+1, hasTwo); ok {
				if err := plan(c); err != nil {
					return err
				}
			}
			if !hasTwo {
				continue
			}
			sky, err := g.skyAt(ctx, tx, l, stop, g.clock.DayStart(today).Add(time.Second))
			if err != nil {
				return err
			}
			for _, c := range sim.SuddenOn(g.dayLuck(l, "sudden "+stop, int64(today)), today, sky == sim.Snow) {
				if err := plan(c); err != nil {
					return err
				}
			}
		}
	}
	_, err := tx.Exec(ctx, `DELETE FROM runway_closure WHERE ends_at < $1`, g.now().Add(-2*g.clock.Real(trafficTo)))
	return err
}

// fallback is where a carrier lands that cannot land at its goal. That is the airport beside the line, if it is open.
func (l line) fallback() string {
	if l.elsewhere != "" {
		return l.elsewhere
	}
	return l.alternate.ID
}

// runwaysOf says which second runways a flight uses, at its start and at its goal. It follows from its time table with
// the usual ones.
func (g *Game) runwaysOf(l line, t carrierTrip, parts []LinePart, c closedRunways) (out, in lines.Place) {
	if len(c) == 0 || len(t.legs) == 0 {
		return out, in
	}
	last := t.legs[len(t.legs)-1]
	begins, passes := time.Time{}, time.Time{}
	for _, p := range parts {
		switch {
		case p.Phase == phaseTaxiOut && begins.IsZero():
			begins = time.UnixMilli(p.StartsAt)
		case p.Phase == phaseTakeOff && !begins.IsZero():
			if r, ok := c.uses(l, t.from, time.UnixMilli(p.StartsAt), begins); ok {
				out = r
			}
		case p.Phase == phaseLanding:
			if last.Off != nil {
				passes = time.UnixMilli(last.At)
			}
			if r, ok := c.uses(l, last.Ends, time.UnixMilli(p.EndsAt), passes); ok && !passes.IsZero() {
				in = r
			}
		}
		// The moment in which it comes to the place from where it flies to one runway or the other.
		if list := l.runways(last.Ends); passes.IsZero() && last.Off == nil && len(list) > 1 && p.Ground == nil && p.FromMeters != p.ToMeters {
			near := func(m int64) int64 { return max(l.endAt(last.Ends)-m, m-l.endAt(last.Ends)) }
			if a, b := near(p.FromMeters), near(p.ToMeters); b <= list[1].Joins && a > b {
				share := max(0, float64(a-list[1].Joins)/float64(a-b))
				passes = time.UnixMilli(p.StartsAt + int64(share*float64(p.EndsAt-p.StartsAt)))
			}
		}
	}
	return out, in
}

// endAt is the metre of the line at one of its two stops.
func (l line) endAt(stop string) int64 {
	if stop == l.stops[1] {
		return l.way.Meters
	}
	return 0
}

// overRunways changes the first and the last kilometres of a flight, if it uses a second runway there. The metres stay
// those of the line, and go to its very end.
func (l line) overRunways(t carrierTrip, parts []LinePart, out, in lines.Place) []LinePart {
	if out.ID != "" && l.hasOwnWay(t.from) {
		parts = l.overOne(parts, out, t.from, out.Up, true)
	} else if first := t.legs[0]; out.ID != "" && first.Off != nil { // from the airport beside the line, it flies straight away
		whole, old := straight(first.Off.From, first.Off.To), first.Off.From
		for i, p := range parts {
			if p.Off == nil || len(t.legs) > 1 && p.StartsAt >= t.legs[1].At {
				continue
			}
			move := func(x [2]float64) [2]float64 {
				share := min(1, straight(x, first.Off.To)/max(whole, 1))
				return [2]float64{x[0] + share*(out.Up[0]-old[0]), x[1] + share*(out.Up[1]-old[1])}
			}
			parts[i].Off = &OffLine{From: move(p.Off.From), To: move(p.Off.To)}
		}
	}
	if last := t.legs[len(t.legs)-1]; in.ID != "" && last.Off == nil {
		parts = l.overOne(parts, in, last.Ends, in.Down, false)
	} else if in.ID != "" {
		// It comes straight from somewhere else.
		whole, old := straight(last.Off.From, last.Off.To), last.Off.To
		for i, p := range parts {
			if p.Off == nil || p.StartsAt < last.At {
				continue
			}
			move := func(x [2]float64) [2]float64 {
				share := min(1, straight(last.Off.From, x)/max(whole, 1))
				return [2]float64{x[0] + share*(in.Down[0]-old[0]), x[1] + share*(in.Down[1]-old[1])}
			}
			parts[i].Off = &OffLine{From: move(p.Off.From), To: move(p.Off.To)}
		}
	}
	return parts
}

// overOne does it for one of the two ends.
func (l line) overOne(parts []LinePart, r lines.Place, stop string, point [2]float64, isStart bool) []LinePart {
	end := l.endAt(stop)
	joins := r.Joins
	if end > 0 {
		joins = end - r.Joins
	}
	meets := l.way.At(float64(joins))
	// Planes do not touch the ground at the very ends of the line on the usual runway.
	first, last := int64(-1), int64(-1)
	for _, p := range parts {
		if p.Ground == nil && p.Phase != phaseBoarding && p.Phase != phaseUnloading {
			if first < 0 {
				first = p.FromMeters
			}
			last = p.ToMeters
		}
	}
	touches := last
	if isStart {
		touches = first
	}
	inside := func(m int64) bool { return max(m-end, end-m) < r.Joins }
	// behind is how much of the way between the runway and the line there is from the runway on, from 0 to 1.
	behind := func(m int64) float64 {
		return max(0, min(float64(m-touches)/float64(joins-touches), 1))
	}
	at := func(m int64) (int64, [2]float64) {
		x := behind(m)
		return end + int64(math.Round(x*float64(joins-end))), [2]float64{point[0] + x*(meets[0]-point[0]), point[1] + x*(meets[1]-point[1])}
	}
	list := make([]LinePart, 0, len(parts)+1)
	over := func(p LinePart) LinePart {
		a, from := at(p.FromMeters)
		b, to := at(p.ToMeters)
		p.FromMeters, p.ToMeters, p.Off = a, b, &OffLine{From: from, To: to, Runway: r.ID}
		return p
	}
	for _, p := range parts {
		a, b := inside(p.FromMeters), inside(p.ToMeters)
		switch {
		case !a && !b:
			list = append(list, p)
		case p.Ground != nil || p.Phase == phaseBoarding || p.Phase == phaseUnloading || p.Phase == phaseTaxiIn:
			p.FromMeters, p.ToMeters = end, end
			list = append(list, p)
		case a && b:
			list = append(list, over(p))
		default: // it goes over the place where both meet
			share := float64(joins-p.FromMeters) / float64(p.ToMeters-p.FromMeters)
			one, two := p, p
			one.ToMeters, two.FromMeters = joins, joins
			one.EndsAt = p.StartsAt + int64(math.Round(share*float64(p.EndsAt-p.StartsAt)))
			two.StartsAt = one.EndsAt
			if a {
				one = over(one)
			} else {
				two = over(two)
			}
			for _, x := range []LinePart{one, two} {
				if x.EndsAt > x.StartsAt {
					list = append(list, x)
				}
			}
		}
	}
	return list
}

// planRunwaysOf looks at the closures on the day of a flight: where it lands if it cannot land at its goal, and what the
// player has to know.
func (g *Game) planRunwaysOf(ctx context.Context, q querier, p *CarrierPlan) error {
	closed, err := g.readRunways(ctx, q)
	if err != nil {
		return err
	}
	l := p.line
	lands := p.departs.Add(g.clock.Real(l.kind.Air.Flight(p.meters())))
	until := lands.Add(g.clock.Real(elsewhereFor)) // it can circle for some time before it flies on
	meets := func(x closedRunway, from, to time.Time) bool { return x.from.Before(to) && x.to.After(from) }
	p.line.elsewhere = ""
	// One with two runways always has an open one.
	if len(runwaysAt(l.alternate.ID)) < 2 && slices.ContainsFunc(closed, func(x closedRunway) bool { return x.Stop == l.alternate.ID && meets(x, p.departs, until) }) {
		p.line.elsewhere = l.other(p.to)
	}
	p.Elsewhere = new(p.line.fallback())
	p.ClosedRunways = closed.view(l, func(x closedRunway) bool {
		switch x.Stop {
		case p.from:
			return meets(x, p.departs, p.departs.Add(g.clock.Real(time.Hour)))
		case p.to:
			return meets(x, lands, lands.Add(g.clock.Real(time.Hour)))
		}
		return p.line.elsewhere != ""
	})
	return nil
}

const elsewhereFor = 4 * time.Hour // of the game
