package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Traffic: other trains, planes and boats, and the places that a trip has among them. See sim/traffic.go
// for the others, who follow from the day, and for how a trip finds its place.
//
// What a trip needs is reserved with it: one row for each cell of a place, and the key of that table
// refuses a second one. Whoever reads what is taken and writes something holds lockTraffic, so it never
// comes to that.

// trafficLock is for everybody who plans, changes or ends a trip on a line, of all companies.
const trafficLock = 7_283_008 // any constant, together with a number for the line

// lockTraffic lets only one transaction at a time give away the places of a line, with those of the stops that it
// shares. It comes after the lines of a company. Nobody needs more than one line, and the hosts of its stops come before
// it in allLines, so everybody locks them in the same order.
func lockTraffic(ctx context.Context, tx pgx.Tx, l line) error {
	list := []int{slices.IndexFunc(allLines, func(x line) bool { return x.id == l.id })}
	for _, stop := range l.allStops() {
		list = append(list, hostOf(l, stop))
	}
	slices.Sort(list)
	for _, n := range slices.Compact(list) {
		if _, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, $2)`, int32(trafficLock), int32(n)); err != nil {
			return err
		}
	}
	return nil
}

// ErrLineFull is for a departure for which there is no place among the others.
var ErrLineFull = errors.New("there is too much traffic at that time, so choose a later departure")

const (
	// planIsLater is how much later than the player has seen a trip may arrive without asking again, in game time.
	planIsLater = 10 * time.Minute

	signalBefore = 1_000 // metres from a terminal to its signal
)

// othersOf remembers the others of a line. They are always the same, so nobody has to work them out twice.
type othersOf struct {
	mu     sync.Mutex
	trains map[int][]sim.Other // by day
	rails  map[sim.Slot]*sim.Who
	planes map[airportHour][]sim.Other
	river  *sim.River
}

type airportHour struct {
	airport string
	hour    int64
}

const planesKept = 4_000 // airports and hours

func (g *Game) othersOn(l line) *othersOf {
	x, _ := g.others.LoadOrStore(l.id, &othersOf{trains: map[int][]sim.Other{}, rails: map[sim.Slot]*sim.Who{}, planes: map[airportHour][]sim.Other{}})
	return x.(*othersOf)
}

// forOthers is a line as all others use it. A single trip can have another way: behind the islands, or the one from before
// a new map. The others are kept for everybody, so they must not depend on whose trip asks about them first.
func (g *Game) forOthers(l line) line {
	if i := slices.IndexFunc(g.lines, func(x line) bool { return x.id == l.id }); i >= 0 {
		return g.lines[i]
	}
	return l
}

// trainsOn returns those that leave on a day. The caller holds the lock.
func (x *othersOf) trainsOn(g *Game, l line, day int) []sim.Other {
	if day < 0 {
		return nil
	}
	list, ok := x.trains[day]
	if !ok {
		l = g.forOthers(l)
		list = l.kind.Way.TrainsOn(g.dayLuck(l, "trains", int64(day)), day, l.way.Meters, l.stops, l.kind.Closes, l.kind.Unload)
		x.trains[day] = list
		for i := range list {
			for _, s := range list[i].Slots {
				x.rails[s] = &list[i].Who
			}
		}
	}
	return list
}

// trainsAround returns all trains that can be on the way for somebody who leaves on a day.
func (g *Game) trainsAround(l line, day int) (list []sim.Other) {
	x := g.othersOn(l)
	x.mu.Lock()
	defer x.mu.Unlock()
	for d := day - 1; d <= day+2; d++ {
		list = append(list, x.trainsOn(g, l, d)...)
	}
	return list
}

func (g *Game) planesIn(l line, airport string, hour int64) []sim.Other {
	l = g.host(l, airport)
	x := g.othersOn(l)
	x.mu.Lock()
	defer x.mu.Unlock()
	if len(x.planes) > planesKept {
		clear(x.planes)
	}
	key := airportHour{airport, hour}
	list, ok := x.planes[key]
	if !ok {
		list = l.kind.Way.PlanesIn(g.dayLuck(l, "planes "+airport, hour), airport, hour)
		x.planes[key] = list
	}
	return list
}

// onRiver does something with all other boats.
func (g *Game) onRiver(l line, do func(r *sim.River)) {
	x := g.othersOn(l)
	x.mu.Lock()
	defer x.mu.Unlock()
	if x.river == nil {
		l = g.forOthers(l)
		quays := l.stops
		for i, stop := range quays {
			if allLines[hostOf(l, stop)].id != l.id {
				quays[i] = "" // the others of its host call there
			}
		}
		x.river = l.kind.Way.River(l.way.Meters, quays, l.kind.Closes, l.kind.Unload, func(day, way int) *rand.Rand {
			return g.dayLuck(l, fmt.Sprintf("boats %d", way), int64(day))
		})
	}
	do(x.river)
}

const boatsLast = 3 // days, at most

// otherAt says which of the others has a cell.
func (g *Game) otherAt(l line, s sim.Slot) (who *sim.Who) {
	if !l.kind.Way.HasOthers || s.Cell < 0 {
		return nil
	}
	at := s.Starts()
	switch space, stop, _ := s.Space(); space {
	case sim.Runway:
		for _, o := range g.planesIn(l, stop, int64(at/sim.Moment(time.Hour))) {
			if slices.Contains(o.Slots, s) && g.isHere(g.closedNow(), stop, o) {
				return &o.Who
			}
		}
	case sim.Start, sim.Track:
		x := g.othersOn(l)
		x.mu.Lock()
		defer x.mu.Unlock()
		for d := at.Day() - 1; d <= at.Day()+1; d++ {
			x.trainsOn(g, l, d)
		}
		return x.rails[s]
	case sim.Narrow, sim.Chamber:
		g.onRiver(l, func(r *sim.River) { who = r.Taken(s, at.Day()+1) })
	case sim.Berth:
		g.onRiver(g.host(l, stop), func(r *sim.River) { who = r.Taken(s, at.Day()+1) })
	}
	return who
}

// takenOn reads what is taken on a line: by the others, and by all trips of companies but one.
func (g *Game) takenOn(ctx context.Context, q querier, l line, but int64) (sim.Taken, error) {
	x, err := g.slotsOn(ctx, q, l, but)
	return x.who, err
}

// lineSlots is what is taken on a line. All others follow from the day, but some have made room for a plane that had
// to land first.
type lineSlots struct {
	g     *Game
	l     line
	has   map[sim.Slot]*sim.Who
	moved map[sim.Slot]sim.Slot // from the cell that one of the others had to the one that it has now
	from  map[sim.Slot]sim.Slot // and the other way round
}

func (g *Game) slotsOn(ctx context.Context, q querier, l line, but int64) (x lineSlots, err error) {
	x = lineSlots{g, l, map[sim.Slot]*sim.Who{}, map[sim.Slot]sim.Slot{}, map[sim.Slot]sim.Slot{}}
	if l.kind.Air != nil {
		if _, err := g.readRunways(ctx, q); err != nil {
			return x, err
		}
	}
	stops, hosts := l.sharedStops()
	rows, err := q.Query(ctx, `SELECT s.place, s.cell, s.trip_id, s.is_going, s.moved_from, coalesce(t.legs->-1->>'why', '')
		FROM line_slot s JOIN carrier_trip t ON t.id = s.trip_id WHERE (s.trip_id <> $2 OR s.moved_from IS NOT NULL)
			AND (s.line = $1 OR (s.line, split_part(s.place, ' ', 2)) IN (SELECT * FROM unnest($3::text[], $4::text[])))`, l.id, but, hosts, stops)
	if err != nil {
		return x, err
	}
	var s sim.Slot
	var trip int64
	var isGoing bool
	var before *int64
	var why string // of its last leg
	_, err = pgx.ForEachRow(rows, []any{&s.Place, &s.Cell, &trip, &isGoing, &before, &why}, func() error {
		if before == nil {
			x.has[s] = &sim.Who{ID: playerID(trip), Kind: l.kind.ID, IsPlayer: true, IsGoing: isGoing, IsFirst: l.isFirst(why)}
			return nil
		}
		old := sim.Slot{Place: s.Place, Cell: *before}
		if who := g.otherAt(l, old); who != nil {
			x.has[s], x.moved[old], x.from[s] = who, s, old
		}
		return nil
	})
	return x, err
}

// who has a cell, or nil.
func (x lineSlots) who(s sim.Slot) *sim.Who {
	if w := x.has[s]; w != nil {
		return w
	}
	if _, hasGone := x.moved[s]; hasGone {
		return nil
	}
	return x.g.otherAt(x.l, s)
}

// room is one of the others that gives its cell away and gets a later one.
type room struct {
	had, gets sim.Slot
	first     int64 // the cell that it had at the very beginning
	isGoing   bool
}

// roomFor is who has to make room, so that somebody can have a cell: whoever is there takes the next one, the one
// behind it, too, and so on until there is a gap. So they stay in their order. The planes of players never move.
func (x lineSlots) roomFor(s sim.Slot) (list []room) {
	for who := x.who(s); who != nil && !who.IsPlayer; {
		gets := s
		next := (*sim.Who)(nil)
		for gets.Cell++; ; gets.Cell++ {
			if next = x.who(gets); next == nil || !next.IsPlayer {
				break
			}
		}
		first := s.Cell
		if old, ok := x.from[s]; ok {
			first = old.Cell
		}
		list = append(list, room{s, gets, first, who.IsGoing})
		s, who = gets, next
	}
	return list
}

const roomKept = 2 * time.Hour // of the game, as long as somebody can still see who has made room

// makeRoom moves those of the others that have what a plane needs which lands first. The caller holds lockTraffic.
func (x lineSlots) makeRoom(ctx context.Context, tx pgx.Tx, tripID int64, slots []sim.Slot) error {
	old := int64(x.g.clock.Moment(x.g.now()).Add(-roomKept) / sim.Moment(sim.Runway.Cell))
	_, hosts := x.l.sharedStops()
	if _, err := tx.Exec(ctx, `DELETE FROM line_slot WHERE line = ANY ($1) AND moved_from IS NOT NULL AND cell < $2`, append(hosts, x.l.id), old); err != nil {
		return err
	}
	for _, s := range slots {
		line := x.l.slotLine(s)
		list := x.roomFor(s)
		for _, r := range slices.Backward(list) { // the last one goes first, so that its cell is free for the one before it
			if _, err := tx.Exec(ctx, `DELETE FROM line_slot WHERE line = $1 AND place = $2 AND cell = $3 AND moved_from IS NOT NULL`, line, r.had.Place, r.had.Cell); err != nil {
				return err
			}
			if _, err := tx.Exec(ctx, `INSERT INTO line_slot (line, place, cell, trip_id, is_going, moved_from) VALUES ($1, $2, $3, $4, $5, $6)`, line, r.gets.Place, r.gets.Cell, tripID, r.isGoing, r.first); err != nil {
				return err
			}
		}
	}
	return nil
}

// playerID is how others know a trip of a company.
func playerID(trip int64) string { return fmt.Sprintf("trip-%d", trip) }

// keepSlots reserves the places of a trip. The caller holds lockTraffic.
func keepSlots(ctx context.Context, tx pgx.Tx, l line, tripID int64, from string, slots []sim.Slot) error {
	var lines, places []string
	var cells []int64
	var going []bool
	for _, s := range slots {
		_, stop, _ := s.Space()
		lines, places, cells, going = append(lines, l.slotLine(s)), append(places, s.Place), append(cells, s.Cell), append(going, stop == from)
	}
	_, err := tx.Exec(ctx, `INSERT INTO line_slot (line, place, cell, trip_id, is_going) SELECT l, p, c, $2, x FROM unnest($1::text[], $3::text[], $4::bigint[], $5::boolean[]) u (l, p, c, x)`, lines, tripID, places, cells, going)
	return err
}

// freeSlots gives back what a trip has still ahead of it at some moment. From the very beginning, that is everything.
func (g *Game) freeSlots(ctx context.Context, tx pgx.Tx, t carrierTrip, from time.Time) error {
	rows, err := tx.Query(ctx, `SELECT place, cell FROM line_slot WHERE trip_id = $1 AND moved_from IS NULL`, t.id)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[sim.Slot])
	if err != nil {
		return err
	}
	now := g.clock.Moment(from)
	for _, s := range list {
		if s.Starts() > now {
			if _, err := tx.Exec(ctx, `DELETE FROM line_slot WHERE trip_id = $1 AND place = $2 AND cell = $3 AND moved_from IS NULL`, t.id, s.Place, s.Cell); err != nil {
				return err
			}
		}
	}
	return nil
}

// dropSlots is for a trip that is over. Nobody asks about the past. Those that have made room for it keep their new places.
func dropSlots(ctx context.Context, tx pgx.Tx, tripID int64) error {
	_, err := tx.Exec(ctx, `DELETE FROM line_slot WHERE trip_id = $1 AND moved_from IS NULL`, tripID)
	return err
}

// fixed are the stops of a trip that have nothing to do with others.
type fixedStops struct {
	rail  []sim.Stay
	ice   *sim.Stay
	river sim.RiverStops
}

// findPlace looks for the place of a trip among the others.
func (g *Game) findPlace(l line, run sim.Run, m sim.WayMode, fixed fixedStops, taken sim.Taken) sim.Found {
	w := l.kind.Way
	if !w.HasOthers { // nobody needs a place
		list := slices.Clone(fixed.rail)
		if fixed.ice != nil {
			list = append(list, *fixed.ice)
		}
		if r := fixed.river; (r.Bridge || r.Lock) && len(w.Spots) > 0 || len(r.Storms) > 0 || w.HasLocks() {
			return w.PlanRiver(run, fixed.river, func(sim.Slot) *sim.Who { return nil })
		}
		if run.IsBack {
			slices.Reverse(list)
		}
		return sim.Found{Stays: list, IsOk: true}
	}
	switch {
	case l.kind.Air != nil:
		return w.PlanAir(run, fixed.ice, taken)
	case l.kind.Water != nil, l.kind.Sea != nil:
		return w.PlanRiver(run, fixed.river, taken)
	}
	return w.PlanRail(run, g.trainsAround(l, run.Starts.Day()), m, fixed.rail, taken)
}

// runOf is a whole trip that looks for its place. The unloading is in real time, because it takes longer with worn parts.
func (g *Game) runOf(l line, from, to string, departs time.Time, moves, unload time.Duration, atAnchor bool, cranes [2]int) sim.Run {
	r := sim.Run{Starts: g.clock.Moment(departs), Moves: moves, IsBack: from == l.stops[1], Meters: l.way.Meters, From: from, To: to, Loads: l.kind.Sooner(l.kind.Closes, cranes[0]), Unload: g.gameTime(unload), OwnFrom: cranes[0] > 0, OwnTo: cranes[1] > 0}
	if atAnchor {
		r.After = func(start sim.Moment, moved time.Duration) sim.Moment {
			return g.clock.Moment(g.afterMoving(true, g.clock.At(start), g.clock.Real(moved)))
		}
	}
	return r
}

// staysOf turns what a search has found into the stops of a leg. They are where the carrier waits, which is a bit
// before the place for which it waits.
func (l line) staysOf(g *Game, run sim.Run, found sim.Found) (list []tripStay) {
	for _, s := range found.Stays {
		x := tripStay{Kind: s.Kind, Where: s.Spot.Name, Meters: s.Spot.Meters, Ms: g.clock.Real(s.Takes).Milliseconds(), Price: s.Price, Before: s.Before}
		for _, d := range s.Ups {
			x.Ups = append(x.Ups, g.clock.Real(d).Milliseconds())
		}
		if s.By != nil {
			x.By = stayBy(s.By)
		}
		part := run.Part(s.Spot.Meters)
		switch {
		case s.Spot.Name != run.From && s.Spot.Name != run.To:
		case s.Spot.Name == run.From && s.Kind != sim.StayHolding:
			part, x.Where = 0, g.stopName(l, run.From)
		default:
			x.Where = g.stopName(l, run.To)
			before := float64(signalBefore)
			if l.kind.Air != nil {
				before = circlesBefore
			} else if p, ok := l.ground("anchor", run.To, 0); ok {
				before = math.Abs(float64(s.Spot.Meters - p.At))
			}
			far := float64(run.Meters)
			if l.kind.Air != nil && !l.hasOwnWay(run.From) {
				far = straight(l.position(run.From), l.position(run.To))
			}
			part = 1 - before/far
			if x.Meters = int64(float64(run.Meters) * part); run.IsBack {
				x.Meters = run.Meters - x.Meters
			}
		}
		if run.IsUnderway { // the stops of a leg count from its beginning
			part = max(0, (part-run.Behind)/max(1-run.Behind, 1e-9))
		}
		if x.Part = run.Pace.TimeAt(part); isWeather(s.Kind) {
			x.Where = l.seaMark(s.Spot.Meters)
		}
		list = append(list, x)
	}
	slices.SortStableFunc(list, func(a, b tripStay) int {
		if a.Part < b.Part-nearly {
			return -1
		} else if a.Part > b.Part+nearly {
			return 1
		}
		return 0
	})
	return list
}

// StayBy is somebody for whom a carrier waits. The same id is in the movements.
type StayBy struct {
	ID       string `json:"id"`
	Kind     string `json:"kind"`
	IsPlayer bool   `json:"isPlayer"`

	LandsFirst bool `json:"landsFirst,omitempty"` // a plane with a fire on board
}

func stayBy(who *sim.Who) *StayBy {
	if who == nil {
		return nil
	}
	return &StayBy{who.ID, who.Kind, who.IsPlayer, who.IsFirst}
}

// seenNow changes for whom a plane waits, if that one has made room for a plane that lands first: then it waits for
// the one that has come into its place. Its own slot stays the same.
func (g *Game) seenNow(ctx context.Context, q querier, l line, t carrierTrip, parts []LinePart) error {
	var slots *lineSlots
	for i, p := range parts {
		if l.kind.Air == nil || p.Stay == nil || p.Stay.By == nil || p.Stay.By.IsPlayer || p.EndsAt < g.now().UnixMilli() {
			continue
		}
		if slots == nil {
			x, err := g.slotsOn(ctx, q, l, t.id)
			if err != nil {
				return err
			}
			slots = &x
		}
		for old := range slots.moved {
			if who := g.otherAt(l, old); who == nil || who.ID != p.Stay.By.ID {
				continue
			}
			if who := slots.who(old); who != nil {
				stay := *p.Stay // the list of the trip keeps what it has
				stay.By = stayBy(who)
				parts[i].Stay = &stay
			}
			break
		}
	}
	return nil
}

// ground finds a place beside a line: of a kind, at a stop or with the name of a WaySpot, and with a number if there
// are several.
func (l line) ground(kind, at string, n int) (lines.Place, bool) {
	list, runway := lines.Places(), ""
	switch kind {
	case "out":
		runway = l.out
	case "in":
		runway = l.in
	}
	i := slices.IndexFunc(list, func(p lines.Place) bool {
		return p.Line == l.id && p.Kind == kind && p.Runway == runway && (p.Stop == at || p.Name == at && at != "") && (n == 0 || p.Stand == n || kind == "track" && strings.HasSuffix(p.ID, fmt.Sprintf("-%d", n)))
	})
	if i < 0 {
		return lines.Place{}, false
	}
	return list[i], true
}

// withPlaces tells the rules where somebody stands who waits: on a side track, or before a narrow place.
func (l line) withPlaces() line {
	const head = 40 // metres from the end of a side track to the locomotive
	l.kind.Way.Spots, l.kind.Way.Sides = slices.Clone(l.kind.Way.Spots), slices.Clone(l.kind.Way.Sides)
	for i := range len(l.kind.Way.Spots) + len(l.kind.Way.Sides) {
		s := &l.kind.Way.Spots[0]
		if n := len(l.kind.Way.Spots); i < n {
			s = &l.kind.Way.Spots[i]
		} else {
			s = &l.kind.Way.Sides[i-n]
		}
		if p, ok := l.ground("side", s.Name, 0); ok {
			s.Stands = [2]int64{p.To - head, p.From + head}
		}
		for _, p := range lines.Places() {
			if p.Line != l.id || p.Kind != "wait" || p.Name != s.Name {
				continue
			}
			if p.At < s.Meters {
				s.Stands[0] = p.At
			} else {
				s.Stands[1] = p.At
			}
		}
	}
	return l
}

// numberOf is which track, berth or stand a trip has at a stop, 0 for none.
func numberOf(slots []sim.Slot, space sim.Space, stop string) int {
	for _, s := range slots {
		if x, at, n := s.Space(); x == space && at == stop {
			return n
		}
	}
	return 0
}

// standsOf says for each plane of a company that is at an airport on which stand it is: where it has come to, or next to
// that if another own one is there, also of another line. There are only a few, so it can be on none.
func standsOf(ctx context.Context, q querier, companyID int64, l line) (map[int64]int, error) {
	rows, err := q.Query(ctx, `SELECT c.id, c.stop, coalesce((SELECT (t.legs->-1->>'comes')::int FROM carrier_trip t WHERE t.carrier_id = c.id AND t.state = 'done' ORDER BY t.id DESC LIMIT 1), 0)
		FROM carrier c WHERE c.company_id = $1 AND c.line = ANY ($2) AND c.stop IS NOT NULL AND c.gone_at IS NULL ORDER BY c.id`, companyID, l.sameKind())
	if err != nil {
		return nil, err
	}
	type at struct {
		stop string
		n    int
	}
	stands, used := map[int64]int{}, map[at]bool{}
	var id int64
	var x at
	_, err = pgx.ForEachRow(rows, []any{&id, &x.stop, &x.n}, func() error {
		x.n = max(x.n, 1)
		for range sim.Stand.Count {
			if !used[x] {
				used[x], stands[id] = true, x.n
				break
			}
			x.n = x.n%sim.Stand.Count + 1
		}
		return nil
	})
	return stands, err
}

// placesFromBefore reserves places for trips from before there was traffic, as far as they are free. Those trips keep all
// their times, also where somebody else is. So nobody who plans a trip now comes into their way.
func (g *Game) placesFromBefore(ctx context.Context, tx pgx.Tx, l line) error {
	if err := lockTraffic(ctx, tx, l); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.line = $1 AND t.state IN ('planned', 'underway') AND t.legs IS NULL AND NOT EXISTS (SELECT FROM line_slot s WHERE s.trip_id = t.id) ORDER BY t.id`, l.id)
	if err != nil {
		return err
	}
	trips, err := pgx.CollectRows(rows, scanCarrierTrip)
	if err != nil {
		return err
	}
	for _, t := range trips {
		of, err := g.lineOn(t)
		if err != nil {
			continue // from a later version
		}
		taken, err := g.takenOn(ctx, tx, of, t.id)
		if err != nil {
			return err
		}
		goal := t.to
		if t.endsAt != nil {
			goal = *t.endsAt
		}
		lands := g.clock.Moment(g.timeTable(of, t).arrives.Add(-t.unload))
		leaves, unload := g.clock.Moment(t.departs), g.gameTime(t.unload)
		space, slots := sim.Track, []sim.Slot{}
		switch {
		case l.kind.Air != nil:
			space, slots = sim.Stand, sim.Runway.Slots(goal, 1, lands, time.Second)
			if t.state == "planned" {
				slots = append(slots, sim.Runway.Slots(t.from, 1, leaves, time.Second)...)
			}
		case l.kind.Water != nil:
			space = sim.Berth
		case t.state == "planned":
			slots = sim.Start.Slots(t.from, 1, leaves, time.Second)
		}
		for n := range space.Count {
			list := space.Slots(goal, n+1, lands, unload)
			if !slices.ContainsFunc(list, func(s sim.Slot) bool { return taken(s) != nil }) {
				slots = append(slots, list...)
				break
			}
		}
		slots = slices.DeleteFunc(slots, func(s sim.Slot) bool { return taken(s) != nil })
		if err := keepSlots(ctx, tx, l, t.id, t.from, slots); err != nil {
			return err
		}
	}
	return nil
}
