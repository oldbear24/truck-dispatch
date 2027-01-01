package game

import (
	"context"
	"errors"
	"math"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What the crew changes on the way: its habits, the nights of a boat at anchor, and the change of the
// engine drivers.

// meters is how long the trip of a plan is.
func (p *CarrierPlan) meters() float64 {
	if p.line.hasOwnWay(p.from) {
		return float64(p.line.way.Meters)
	}
	return straight(p.line.position(p.from), p.line.position(p.to))
}

func (l line) hasOwnWay(from string) bool { return from == l.stops[0] || from == l.stops[1] }

// withCrew puts the people of a trip into its price, and returns how long it really moves, in game time.
// What their habits change about the energy is in the price of that already.
func (p *CarrierPlan) withCrew(game time.Duration) time.Duration {
	c, e, costs := p.Crew, p.Energy, p.line.kind.Machine.Energy.Costs
	p.Cost += c.adds
	less := int(math.Round(float64(e.Needs) * (1/c.factors.Energy - 1)))
	c.Saves = costs(max(less, 0), e.Per100) - costs(max(-less, 0), e.Per100) - c.adds
	return time.Duration(float64(game) * c.factors.Time)
}

// stay is a night at anchor, in real time.
type stay struct{ from, until time.Time }

func (g *Game) realTime(at time.Time) time.Time {
	return g.clock.Epoch.Add(g.clock.Real(at.Sub(g.clock.Epoch))).Truncate(time.Millisecond)
}

// staysOf returns where a boat rests that moves for so long from some moment on, and when it has done
// that. Without nights at anchor, it goes on all the time.
func (g *Game) staysOf(atAnchor bool, from time.Time, moves time.Duration) (list []stay, end time.Time) {
	if !atAnchor {
		return nil, from.Add(moves)
	}
	night := time.Duration(sim.AnchorFor)
	if g.isLineTest {
		night /= quickTestBoats // like its trips
	}
	const nearly = time.Second // of the game, because real time is in whole milliseconds
	for now := from; ; {
		at := g.clock.Game(now).Add(nearly)
		if until, is := sim.AtAnchor(at, night); is {
			next := g.realTime(until).Add(time.Millisecond)
			list, now = append(list, stay{now, next}), next
			at = g.clock.Game(now).Add(nearly)
		}
		evening := g.realTime(sim.NextAnchor(at))
		if left := evening.Sub(now); moves > left {
			moves, now = moves-left, evening
			continue
		}
		return list, now.Add(moves)
	}
}

// oneNight is how much longer something can take that keeps a boat on its way: it can push the rest of
// the trip into one more night, and never into two. 0 for all that do not rest.
func (g *Game) oneNight(atAnchor bool) time.Duration {
	if !atAnchor {
		return 0
	}
	night := g.clock.Real(sim.AnchorFor)
	if g.isLineTest {
		night /= quickTestBoats
	}
	return night
}

// later is how much later a trip comes at most if it stands still on its way for some time. It has lost its places
// then, so others can keep it waiting again, and a boat can get into one more night for each day that this takes.
func (g *Game) later(p *CarrierPlan, stands time.Duration) time.Duration {
	moves := p.drive
	for _, s := range p.stays {
		moves -= ms(s.Ms)
	}
	m, _ := p.line.kind.Way.Mode(p.Way.Mode)
	stands += g.clock.Real(p.line.kind.WaitsAgain(g.gameTime(moves), g.gameTime(p.unload), m))
	day := g.clock.Real(24*time.Hour - sim.AnchorFor)
	return stands + g.oneNight(p.atAnchor)*((stands+day-1)/day)
}

// afterMoving is when a carrier has moved for so long.
func (g *Game) afterMoving(atAnchor bool, from time.Time, moves time.Duration) time.Time {
	_, end := g.staysOf(atAnchor, from, moves)
	return end
}

// nights is how long a boat rests between two moments.
func (g *Game) nights(atAnchor bool, from, to time.Time) (sum time.Duration) {
	list, _ := g.staysOf(atAnchor, from, to.Sub(from)) // that goes at least so far
	for _, s := range list {
		if s.from.Before(to) {
			sum += sooner(s.until, to).Sub(s.from)
		}
	}
	return sum
}

func sooner(a, b time.Time) time.Time {
	if a.Before(b) {
		return a
	}
	return b
}

// nightsBefore is how long a boat has rested until its emergency. While a second boat takes some of its
// load, it rests, too, and that counts only once.
func (g *Game) nightsBefore(t carrierTrip) time.Duration {
	if t.hold == nil || !t.near.Before(*t.asked) {
		return g.nights(t.atAnchor, t.departs, *t.asked)
	}
	return g.nights(t.atAnchor, t.departs, *t.near) + g.nights(t.atAnchor, *t.clears, *t.asked)
}

// restsBetween is the same for a whole trip.
func (g *Game) restsBetween(t carrierTrip, from, to time.Time) time.Duration {
	return g.nights(t.atAnchor, from, to)
}

// sailByDay is a part of the time table of a boat that rests in the nights. It goes on from some part of
// the way to another one, and stops at the shallow place if it has to.
func (g *Game) sailByDay(l line, t carrierTrip, x *lineTime, takes time.Duration, gone, to float64, now *time.Time, move func(until time.Time, to float64)) {
	run := func(takes time.Duration, from, to float64) {
		if takes <= 0 {
			return
		}
		stays, end := g.staysOf(true, *now, takes)
		moved := time.Duration(0)
		for _, s := range stays {
			if d := s.from.Sub(*now); d > 0 {
				moved += d
				move(s.from, from+(to-from)*float64(moved)/float64(takes))
			}
			move(s.until, from+(to-from)*float64(moved)/float64(takes))
		}
		move(end, to)
	}
	s := t.partAt(l.shallow(t.from))
	if s < gone || s >= to {
		run(takes, gone, to)
		return
	}
	first := time.Duration(float64(takes) * (s - gone) / (to - gone))
	run(first, gone, s)
	if x.near = now.Truncate(time.Millisecond); t.near != nil {
		x.near = *t.near
	}
	if t.hold != nil {
		x.until = *t.clears
		move(x.until, s)
	}
	run(takes-first, s, to)
}

// behind is how much of the way is behind a carrier at some moment.
func (l line) behind(x lineTime, t carrierTrip, at time.Time) float64 {
	if len(x.parts) == 0 || !at.After(t.departs) {
		return 0
	}
	for _, p := range x.parts {
		if at.UnixMilli() > p.EndsAt {
			continue
		}
		share := float64(at.UnixMilli()-p.StartsAt) / float64(max(p.EndsAt-p.StartsAt, 1))
		if p.Off != nil || !l.hasOwnWay(t.from) {
			return min(1, float64(at.Sub(t.departs))/float64(max(t.drive, 1)))
		}
		gone := (float64(p.FromMeters) + share*float64(p.ToMeters-p.FromMeters)) / float64(l.way.Meters)
		if t.from == l.stops[1] {
			gone = 1 - gone
		}
		return gone
	}
	return 1
}

func (g *Game) townNear(at [2]float64) string {
	return g.nearPoint(routing.LonLat{Lon: at[0], Lat: at[1]})
}

const lineCrew = "line_crew" // something usual happens on the way, about which the crew writes

type lineCrewPayload struct {
	TripID int64  `json:"tripId"`
	What   string `json:"what"` // change or night
	At     int64  `json:"at"`
}

// planCrewNews plans the next thing of that kind after some moment. Only own people write.
func (g *Game) planCrewNews(ctx context.Context, tx pgx.Tx, l line, t carrierTrip, after time.Time) error {
	what, at := "", time.Time{}
	switch {
	case l.kind.ID == sim.Train.ID:
		what, at = "change", t.departs.Add(t.drive/2)
	case t.atAnchor:
		for _, s := range g.restsOn(l, t) {
			if s.After(after) {
				what, at = "night", s
				break
			}
		}
	}
	if what == "" || !at.After(after) {
		return nil
	}
	return schedule(ctx, tx, at, lineCrew, lineCrewPayload{t.id, what, at.UnixMilli()})
}

// restsOn are the evenings on which a boat goes to anchor, as far as anybody knows.
func (g *Game) restsOn(l line, t carrierTrip) (list []time.Time) {
	stays, _ := g.staysOf(t.atAnchor, t.departs, t.arrives.Add(-t.unload).Sub(t.departs))
	for _, s := range stays {
		if s.from.Before(t.arrives.Add(-t.unload)) {
			list = append(list, s.from)
		}
	}
	return list
}

// crewNews is such a moment. If something has kept the trip on its way, the change comes later.
func (g *Game) crewNews(ctx context.Context, tx pgx.Tx, p lineCrewPayload) (int64, error) {
	at := time.UnixMilli(p.At)
	if !g.HasLines() {
		return 0, nil
	}
	t, err := oneCarrierTrip(ctx, tx, `t.id = $1`, p.TripID)
	if err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, t.companyID); err != nil {
		return 0, err
	}
	if t, err = oneCarrierTrip(ctx, tx, `t.id = $1 AND t.state = 'underway'`, p.TripID); errors.Is(err, pgx.ErrNoRows) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	l, err := g.lineFor(t.line, t.model)
	if err != nil {
		return 0, nil
	}
	if p.What == "change" {
		x := g.timeTable(l, t)
		if l.behind(x, t, at) < 0.499 {
			half := (l.way.Meters + 1) / 2
			for _, part := range x.parts {
				if a, b := part.FromMeters, part.ToMeters; a != b && min(a, b) <= half && half <= max(a, b) {
					then := time.UnixMilli(part.StartsAt + int64(float64(part.EndsAt-part.StartsAt)*math.Abs(float64(half-a)/float64(b-a))))
					if then.After(at) {
						return 0, schedule(ctx, tx, then, lineCrew, lineCrewPayload{t.id, p.What, then.UnixMilli()})
					}
				}
			}
		}
	}
	if err := g.crewWrites(ctx, tx, l, t, p.What, at); err != nil {
		return 0, err
	}
	if p.What == "night" {
		if err := g.planCrewNews(ctx, tx, l, t, at); err != nil {
			return 0, err
		}
	}
	return t.companyID, nil
}
