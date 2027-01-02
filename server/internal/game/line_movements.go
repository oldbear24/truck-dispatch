package game

import (
	"context"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What everybody sees of the traffic on a line: the others, and the carriers of other companies as soon as
// they move. It is the same that decides where somebody has to wait.

// Movement is something that moves on a line.
type Movement struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`  // train, plane or boat
	Model    string `json:"model"` // what it is: passenger, freight, airliner or barge, or the model of a carrier
	Look     int    `json:"look"`  // a number for its colours
	Way      string `json:"way"`   // the line
	IsBack   bool   `json:"isBack"`
	IsPlayer bool   `json:"isPlayer"`

	IsSheltered bool `json:"isSheltered,omitempty"` // a ship behind the islands, and its metres are those of that way

	Parts []LinePart `json:"parts"`

	Company   *string `json:"company,omitempty"`   // whose it is, as on its sign. Only for a carrier of a company.
	ArrivesAt *int64  `json:"arrivesAt,omitempty"` // when it is at its goal on this line. Not for a plane of others that flies away.
}

// BusyHour is how much of a stop is taken in an hour of the game.
type BusyHour struct {
	StartsAt int64   `json:"startsAt"`
	Where    string  `json:"where"` // stop
	Share    float64 `json:"share"` // from 0 to 1
}

// TrafficView is the traffic on a line for some time.
type TrafficView struct {
	Movements []Movement `json:"movements"`
	Busy      []BusyHour `json:"busy"` // the next 24 hours
}

const (
	trafficFor = 2 * time.Hour  // of the game, at most at once
	trafficTo  = 96 * time.Hour // ahead, as far as a trip that somebody can plan now, and as much back
	busyHours  = 24

	// Other planes are there from this far on, and come to the runway so long before their take-off.
	planesFrom  = 40_000.0 // metres
	othersQueue = 6 * time.Minute
	othersStand = 4 // the first stand that is not for the planes of companies
)

// Traffic returns what moves on a line between two moments.
func (g *Game) Traffic(ctx context.Context, companyID int64, lineID string, from, to time.Time) (v TrafficView, err error) {
	l, err := g.line(lineID)
	if err != nil {
		return v, err
	}
	now := g.now()
	if !to.After(from) || to.Sub(from) > g.clock.Real(trafficFor)+time.Second || from.Before(now.Add(-g.clock.Real(trafficTo))) || to.After(now.Add(g.clock.Real(trafficTo))) {
		return v, Invalid("ask for at most two hours of the game, and not too far away")
	}
	v.Movements, v.Busy = []Movement{}, []BusyHour{}
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		slots, err := g.slotsOn(ctx, tx, l, 0)
		if err != nil {
			return err
		}
		if l.kind.Way.HasOthers {
			v.Movements = append(v.Movements, g.othersBetween(l, from, to, slots)...)
			v.Busy = append(v.Busy, g.busyOn(l, now, slots.who)...)
		}
		rows, err := tx.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.line = $1 AND c.company_id <> $2 AND t.state IN ('planned', 'underway') ORDER BY t.id`, l.id, companyID)
		if err != nil {
			return err
		}
		trips, err := pgx.CollectRows(rows, scanCarrierTrip)
		if err != nil || len(trips) == 0 {
			return err
		}
		names, err := companyNames(ctx, tx)
		if err != nil {
			return err
		}
		for _, t := range trips {
			of, err := g.lineOn(t)
			if err != nil {
				return err
			}
			parts := of.today(g.timeTable(of, t).parts)
			// Nobody can read the plan of somebody else: before it moves, it is not there.
			i := slices.IndexFunc(parts, func(p LinePart) bool { return p.Phase != phaseBoarding && p.Phase != phaseLoading })
			if i < 0 || parts[i].StartsAt > now.UnixMilli() {
				continue
			}
			arrives := arrivalOf(parts)
			if arrives != nil && *arrives > now.Add(g.clock.Real(trafficTo)).UnixMilli() {
				arrives = nil // nobody can ask so far ahead
			}
			if parts = partsBetween(parts[i:], from, to); len(parts) > 0 {
				name := names[t.companyID]
				v.Movements = append(v.Movements, Movement{ID: playerID(t.id), Kind: l.kind.ID, Model: t.model, Look: int(t.carrierID % 1000), Way: l.id, IsBack: t.from == l.stops[1], IsPlayer: true, IsSheltered: of.isBehind, Parts: parts, Company: &name, ArrivesAt: arrives})
			}
		}
		return nil
	})
	return v, err
}

// arrivalOf is when something is at its goal: when it begins to unload there, or at the end of its way.
func arrivalOf(parts []LinePart) *int64 {
	if len(parts) == 0 {
		return nil
	}
	for _, p := range parts {
		if p.Phase == phaseUnloading {
			return new(p.StartsAt)
		}
	}
	last := parts[len(parts)-1]
	if last.Phase == phaseClimb { // it flies to somewhere else
		return nil
	}
	return new(last.EndsAt)
}

// companyNames are those that everybody reads on the signs.
func companyNames(ctx context.Context, q querier) (map[int64]string, error) {
	rows, err := q.Query(ctx, `SELECT id, name FROM company`)
	if err != nil {
		return nil, err
	}
	names := map[int64]string{}
	var id int64
	var name string
	_, err = pgx.ForEachRow(rows, []any{&id, &name}, func() error { names[id] = name; return nil })
	return names, err
}

// partsBetween leaves only the parts that somebody can see in some time. Whom another company waits for is nobody's business.
func partsBetween(parts []LinePart, from, to time.Time) (list []LinePart) {
	for _, p := range parts {
		if p.EndsAt > from.UnixMilli() && p.StartsAt < to.UnixMilli() {
			list = append(list, p)
		}
	}
	return list
}

func (g *Game) othersBetween(l line, from, to time.Time, slots lineSlots) (list []Movement) {
	a, b := g.clock.Moment(from), g.clock.Moment(to)
	add := func(o sim.Other, parts []LinePart) {
		arrives := arrivalOf(parts)
		if parts = partsBetween(parts, from, to); len(parts) > 0 {
			list = append(list, Movement{ID: o.ID, Kind: l.kind.ID, Model: o.Kind, Look: o.Look, Way: l.id, IsBack: o.IsBack, Parts: parts, ArrivesAt: arrives})
		}
	}
	switch {
	case l.kind.Air != nil:
		for _, airport := range l.allStops() {
			for hour := int64(a/sim.Moment(time.Hour)) - 2; hour <= int64(b/sim.Moment(time.Hour))+1; hour++ {
				if hour < 0 {
					continue
				}
				for _, o := range g.planesIn(l, airport, hour) {
					if !g.isHere(g.closedNow(), airport, o) {
						continue
					}
					_, hasMoved := slots.moved[o.Slots[0]]
					if who := slots.has[o.Slots[0]]; who != nil && who.IsPlayer && !hasMoved {
						continue // a diverted one, and a player has had that slot before, so it goes somewhere else
					}
					add(o, g.partsOfPlane(l, o, airport, slots))
				}
			}
		}
	case l.kind.Water != nil, l.kind.Sea != nil:
		for d := max(a.Day()-boatsLast, 0); d <= b.Day()+1; d++ {
			var boats []sim.Other
			g.onRiver(l, func(r *sim.River) { boats = slices.Clone(r.On(d)) })
			for _, o := range boats {
				if o.Kind == "ferry" {
					continue // the map has it already, with its own timetable
				}
				add(o, g.partsOfOther(l, o, sim.Berth))
			}
		}
	default:
		for _, o := range g.trainsAround(l, a.Day()) {
			add(o, g.partsOfOther(l, o, sim.Track))
		}
	}
	return list
}

// partsOfOther are those of a train or a boat.
func (g *Game) partsOfOther(l line, o sim.Other, space sim.Space) (parts []LinePart) {
	start, goal := l.stops[0], l.stops[1]
	if o.IsBack {
		start, goal = goal, start
	}
	add := func(from, to sim.Moment, a, b int64, phase string, ground string) *LinePart {
		p := LinePart{StartsAt: g.clock.At(from).UnixMilli(), EndsAt: g.clock.At(to).UnixMilli(), FromMeters: a, ToMeters: b, Phase: phase}
		if ground != "" {
			p.Ground = &PartGround{Way: ground}
		}
		parts = append(parts, p)
		return &parts[len(parts)-1]
	}
	at := func(stop string) (string, bool) {
		n := numberOf(o.Slots, space, stop)
		way, ok := l.ground("track", stop, n)
		if !ok {
			return "", n > 0
		}
		return way.ID, n > 0
	}
	first, last := o.Passes[0], o.Passes[len(o.Passes)-1]
	if way, loads := at(start); loads {
		add(first.At.Add(-l.kind.Closes), first.At, first.Meters, first.Meters, phaseLoading, way)
	}
	for i, p := range o.Passes[1:] {
		before := o.Passes[i]
		add(before.Leaves, p.At, before.Meters, p.Meters, phaseDrive, "")
		if p.Leaves > p.At {
			x := add(p.At, p.Leaves, p.Meters, p.Meters, sim.StayOncoming, "")
			for _, s := range l.kind.Way.Spots {
				if s.Gate != 0 && s.Gate == p.Meters {
					x.Phase, x.Stay = sim.StayChamber, &PartStay{Kind: sim.StayChamber, Where: s.Name}
				}
				if s.Stands[0] == p.Meters || s.Stands[1] == p.Meters {
					if s.Gate != 0 {
						x.Phase = sim.StayLockQueue
					}
					x.Stay = &PartStay{Kind: x.Phase, Where: s.Name}
					if p.By != nil {
						x.Stay.By = stayBy(p.By)
					}
					x.Ground = l.narrowWait(s.Name, o.IsBack)
				}
			}
		}
	}
	if way, unloads := at(goal); unloads {
		add(last.Leaves, last.Leaves.Add(l.kind.Unload), last.Meters, last.Meters, phaseUnloading, way)
	}
	return parts
}

// narrowWait is where a boat waits before a narrow place.
func (l line) narrowWait(name string, isBack bool) *PartGround {
	p, ok := l.ground("wait", name, 0)
	if !ok {
		return nil
	}
	if isBack { // there is one on each side
		p.ID = p.ID[:len(p.ID)-len("down")] + "up"
	}
	return &PartGround{Way: p.ID}
}

// partsOfPlane are those of a plane that takes off or lands. It comes from somewhere else, or goes there. If it has made
// room for somebody, it waits for its new slot where it is then: in a circle, or in the queue.
func (g *Game) partsOfPlane(l line, o sim.Other, airport string, slots lineSlots) (parts []LinePart) {
	slot := o.Starts()
	goes := slot
	if s, ok := slots.moved[o.Slots[0]]; ok {
		goes = s.Starts()
	}
	second, isSecond := g.closedNow().uses(l, airport, g.clock.At(slot), g.clock.At(slot))
	if isSecond {
		l.out, l.in = second.ID, second.ID
	}
	stands := 0
	for n := othersStand; ; n++ {
		if _, ok := l.ground("out", airport, n); !ok {
			break
		}
		stands++
	}
	if stands == 0 {
		return nil
	}
	n := othersStand + int(slot/sim.Moment(sim.Runway.Cell))%stands // so two that come after each other never have the same one
	kind := "in"
	if o.IsGoing {
		kind = "out"
	}
	way, _ := l.ground(kind, airport, n)
	runway, meters := l.position(airport), int64(0)
	if isSecond {
		if meters, runway = l.endAt(airport), second.Down; o.IsGoing {
			runway = second.Up
		}
	} else if airport != l.alternate.ID {
		meters = way.At
		runway = l.way.At(float64(meters))
	} else if l.alternate.ID == airport {
		meters = l.way.Meters
	}
	away := aside(runway, o.Course, planesFrom)
	now := slot
	// add goes from one part of its way in the air to another one, seen from the runway.
	add := func(takes time.Duration, a, b float64, phase string, ground *PartGround, before *int) {
		if takes <= 0 {
			return
		}
		mix := func(x float64) [2]float64 {
			return [2]float64{runway[0] + (away[0]-runway[0])*x, runway[1] + (away[1]-runway[1])*x}
		}
		parts = append(parts, LinePart{StartsAt: g.clock.At(now).UnixMilli(), EndsAt: g.clock.At(now.Add(takes)).UnixMilli(), FromMeters: meters, ToMeters: meters, Off: &OffLine{From: mix(a), To: mix(b)}, Phase: phase, Ground: ground, Before: before})
		now = now.Add(takes)
	}
	taxi := func(m int64) time.Duration { return time.Duration(float64(m) / 1000 / taxiKmh * float64(time.Hour)) }
	if !o.IsGoing {
		const comes = 10 * time.Minute
		now = slot.Add(-comes)
		add(comes-3*time.Minute, 1, 0.25, phaseDescent, nil, nil)
		if add(goes.Sub(slot), 0.25, 0.25, sim.StayHolding, nil, nil); goes > slot {
			p := &parts[len(parts)-1]
			p.Stay = &PartStay{Kind: sim.StayHolding, Where: airport, By: stayBy(slots.who(o.Slots[0]))}
		}
		add(2*time.Minute, 0.25, 0.02, phaseApproach, nil, nil)
		add(time.Minute, 0.02, 0, phaseLanding, nil, nil)
		now = goes
		add(taxi(way.Meters), 0, 0, phaseTaxiIn, &PartGround{way.ID, 0, way.Meters}, nil)
		return parts
	}
	// Everybody who takes off in the minutes before it is in front of it.
	var ups []sim.Moment
	for c := slot.Add(-othersQueue); c < goes; c = c.Add(sim.Runway.Cell) {
		if who := slots.who(sim.Slot{Place: sim.Runway.Name + " " + airport, Cell: int64(c / sim.Moment(sim.Runway.Cell))}); who != nil && who.IsGoing {
			ups = append(ups, c.Add(sim.Runway.Cell))
		}
	}
	place := func(n int) int64 { return max(way.Meters-firstWaits-nextWaits*int64(n), way.Push) }
	before := len(ups)
	push := time.Duration(float64(way.Push) / 1000 / pushKmh * float64(time.Hour))
	rolls := taxi(place(before) - way.Push)
	now = slot.Add(-othersQueue - rolls - push)
	add(push, 0, 0, phaseTaxiOut, &PartGround{way.ID, 0, way.Push}, nil)
	add(rolls, 0, 0, phaseTaxiOut, &PartGround{way.ID, way.Push, place(before)}, nil)
	now = slot.Add(-othersQueue)
	for _, up := range ups {
		add(up.Sub(now), 0, 0, sim.StayQueue, &PartGround{way.ID, place(before), place(before)}, new(before))
		if before--; now.Add(rollTakes) < goes {
			add(rollTakes, 0, 0, sim.StayQueue, &PartGround{way.ID, place(before + 1), place(before)}, new(before))
		}
	}
	add(goes.Add(-rollTakes).Sub(now), 0, 0, sim.StayQueue, &PartGround{way.ID, place(before), place(before)}, new(before))
	add(goes.Sub(now), 0, 0, sim.StayQueue, &PartGround{way.ID, place(before), way.Meters}, new(before))
	now = goes
	add(takeOffTakes, 0, 0.03, phaseTakeOff, nil, nil)
	add(climbTakes, 0.03, 1, phaseClimb, nil, nil)
	return parts
}

// aside is a point some metres away in a direction, in degrees from north.
func aside(from [2]float64, course, meters float64) [2]float64 {
	const degree = 111_200 // metres
	s, c := math.Sincos(course * math.Pi / 180)
	return [2]float64{from[0] + meters*s/degree/math.Cos(from[1]*math.Pi/180), from[1] + meters*c/degree}
}

// busyOn says for each of the next hours how much is taken at both stops: of the runway, of the tracks, or of the narrow
// places on that half of the river.
func (g *Game) busyOn(l line, now time.Time, taken sim.Taken) (list []BusyHour) {
	first := g.clock.Moment(now)
	first -= first % sim.Moment(time.Hour)
	for _, stop := range l.stops {
		for h := range busyHours {
			at := first.Add(time.Duration(h) * time.Hour)
			all, has := 0, 0
			count := func(slots []sim.Slot) {
				for _, s := range slots {
					if all++; taken(s) != nil {
						has++
					}
				}
			}
			switch {
			case l.kind.Air != nil:
				count(sim.Runway.Slots(stop, 1, at, time.Hour))
			case l.kind.Water != nil:
				for _, s := range l.kind.Way.Spots {
					if (s.Meters > l.way.Meters/2) == (stop == l.stops[1]) {
						space := sim.Narrow
						if s.Gate != 0 {
							space = sim.Chamber
						}
						for n := range space.Count {
							count(space.Slots(s.Name, n+1, at, time.Hour))
						}
					}
				}
			case l.kind.Sea != nil:
				for n := range sim.Berth.Count {
					count(sim.Berth.Slots(stop, n+1, at, time.Hour))
				}
			default:
				for n := range sim.Track.Count {
					count(sim.Track.Slots(stop, n+1, at, time.Hour))
				}
			}
			list = append(list, BusyHour{g.clock.At(at).UnixMilli(), stop, math.Round(100*float64(has)/float64(max(all, 1))) / 100})
		}
	}
	return list
}
