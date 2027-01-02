package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A player can stop a trip. The vehicle drives to the next stop on its way and stands
// there, or it stays where it stands already. That never changes what has happened before,
// and it says nothing about what is still a secret: the answer comes only from the plan
// that the player sees anyway.
//
//   - Without a load on board, the trip is over there. A load that it was going to fetch
//     goes back to the market.
//   - With one, the player can let it wait. The trip is only paused then, and goes on
//     later. Or the player gives the load up. Then the vehicle turns at the stop, brings
//     the load to the nearest city and is free there.
//
// A vehicle at a stop is in no city: it sees no market there, and finds no trailer, no
// yard and no workshop. The nearest city is only where somebody goes who gets out.

// What a player can choose.
const (
	stopHere = "stop"
	later    = "later"
	giveUp   = "giveUp"
	driveOn  = "driveOn" // takes back "later" as long as the vehicle is not there yet
)

const (
	paused = "paused" // state of a trip

	// GiveUpPercent is what a customer wants whose load does not arrive, as a share of the
	// full reward. The latest delivery still brings half of it, so nobody saves money with
	// this.
	GiveUpPercent = 20

	// A company sees the loads of a city as soon as a truck leaves for it. So somebody could
	// send it, look, let it stop at the next place and drive back to take the better one of
	// both. Before each load, that brought up to 8% more to somebody who is always there,
	// see look_test.go in the package sim. A truck can still stop at the next place. But if
	// it has driven for less than lookAfter by then, its company sees the loads of its goals
	// only so long after it leaves, for the time of lookPause.
	lookAfter = 90 * time.Minute   // of driving, in game time. It was 60 with 51 cities.
	lookPause = 4 * 24 * time.Hour // real time

	// soon is game time that the driver needs to hear of it.
	soon = 2 * time.Minute

	marketOpens = "market_opens" // an event: from now on, the company sees the loads of the goal of a trip
	waitsLong   = "waits_long"   // an event: a vehicle stands at a stop for more than a real day
	longWaiting = 24 * time.Hour
)

var (
	ErrOtherStop  = errors.New("the vehicle is somewhere else by now, look at it again")
	ErrPaused     = errors.New("this vehicle has a load on board, so let it drive on or give the load up first")
	ErrNotPaused  = errors.New("this vehicle does not wait with a load")
	ErrNoCityNear = errors.New("no road leads from there to a city now, try again later")
	ErrStopsSoon  = errors.New("this vehicle is going to stop on the road, so it can take no next load now")
)

// standing is a stop on the road where a vehicle stands. All of it is stored with the
// vehicle, so a later map changes nothing.
type standing struct {
	StopRef
	City  string `json:"city"`  // the nearest one
	Since int64  `json:"since"` // milliseconds

	RouteID  string `json:"routeId"`  // the road on which it came, for the picture
	DrivenMs int64  `json:"drivenMs"` // driving time on it until there
}

// parking is a wait at a stop in the middle of a trip that is over.
type parking struct {
	Leg    int   `json:"leg"`
	StopNo int   `json:"stopNo"` // counted from 1 in the stops of the leg
	ForMs  int64 `json:"forMs"`  // game time

	WaitedMs int64 `json:"waitedMs,omitempty"` // before that, in a port for the ferry
}

// turning is where and how a trip leaves its plan because the player wants that.
type turning struct {
	Choice   string    `json:"choice"`
	Leg      int       `json:"leg"`
	Stop     *StopRef  `json:"stop"`               // null in a city
	StopNo   int       `json:"stopNo"`             // counted from 1 in the stops of the leg, 0 for its beginning or end
	City     string    `json:"city"`               // where it stays, or the nearest one to the stop
	Place    string    `json:"place"`              // empty at a stop
	UntilMs  int64     `json:"untilMs"`            // driving time on the leg, -1 for all of it
	CutMs    int64     `json:"cutMs"`              // game time from the departure if it stands there already. 0 if it still has to get there.
	Then     *leg      `json:"then"`               // to the nearest city, only for giving up
	Penalty  sim.Money `json:"penalty"`            // the same
	JustLeft bool      `json:"justLeft,omitempty"` // it has driven for less than lookAfter
	FreeMs   int64     `json:"freeMs"`             // game time from the departure since when the driver is free, if that was before the end. Otherwise 0.

	WaitedMs int64 `json:"waitedMs,omitempty"` // game time in a port, until the player wanted something else
}

// isOnRoad reports whether the vehicle stands at a stop in the end.
func (t *turning) isOnRoad() bool { return t != nil && t.Stop != nil && t.Choice != giveUp }

// isWait reports whether it is going to wait there with its load.
func (t *turning) isWait() bool { return t != nil && t.Choice == later }

// drive lets the planner work out the stages of a trip.
func (p plan) drive(work []sim.Leg) plan {
	for _, x := range p.parks {
		work[x.Leg].Parks = append(work[x.Leg].Parks, sim.Parking{Stop: x.StopNo, For: ms(x.ForMs), Before: ms(x.WaitedMs)})
	}
	t := p.turn
	if t == nil {
		p.segments, p.hoursAfter = sim.PlanTrip(sim.EURules, p.hours, work...)
		return p
	}
	p.legs = slices.Clone(p.legs[:t.Leg+1])
	if t.CutMs > 0 {
		p.segments, p.hoursAfter, p.freeSince = sim.PlanTripUntil(sim.EURules, p.hours, ms(t.CutMs), work...)
		return p
	}
	turn := &sim.Turn{Stop: t.StopNo, AtOnce: t.Choice == stopHere, Before: ms(t.WaitedMs)}
	if t.Then != nil { // its work is the last one, see calculate
		turn.Then, work = work[t.Leg+1:], work[:t.Leg+1]
		turn.Then[0].Load = 0 // that is on board
		p.legs = append(p.legs, *t.Then)
	}
	work[t.Leg].Turn = turn
	p.segments, p.hoursAfter = sim.PlanTrip(sim.EURules, p.hours, work...)
	return p
}

// cut is how much shorter a trip gets because it leaves a leg before its end. It is
// negative.
func (p plan) cut() int64 {
	if p.turn == nil || p.turn.UntilMs < 0 {
		return 0
	}
	l := p.legs[p.turn.Leg]
	return l.metersTo(p.turn.UntilMs) - l.Meters
}

// StopChoice is one thing that a player can choose, with everything that it costs at once.
// What the trip itself costs until then comes as always.
type StopChoice struct {
	ID        string    `json:"id"`
	Price     sim.Money `json:"price"`
	Parts     StopParts `json:"parts"`
	Fees                // of the load that it was going to fetch and of the next ones, in this order
	NextLoads int       `json:"nextLoads"` // that go back

	City      *string `json:"giveUpCity"` // where it brings the load that is given up, null for the others
	Meters    *int64  `json:"giveUpMeters"`
	ArrivesAt *int64  `json:"arrivesAt"`
}

// StopParts are the parts of the price.
type StopParts struct {
	Load    sim.Money `json:"load"` // that it was going to fetch
	Next    sim.Money `json:"next"`
	Penalty sim.Money `json:"penalty"`
}

// StopQuote says what happens if a player stops a trip now.
type StopQuote struct {
	CanStop bool         `json:"canStop"`
	Why     *string      `json:"why"`    // not. Null if it can.
	FreeAt  *int64       `json:"freeAt"` // when it is free without that, if somebody can say it
	Stop    *StopRef     `json:"stop"`   // either this one or a city
	City    *string      `json:"city"`
	StopsAt *int64       `json:"stopsAt"`
	Choices []StopChoice `json:"choices"`

	LooksLater *LooksLater `json:"looksLater"` // null for most
}

// LooksLater is what a stop shortly after the departure means for the next goals of the
// vehicle.
type LooksLater struct {
	Until   int64 `json:"until"`   // from then on, everything is as usual
	Minutes int   `json:"minutes"` // of real driving after a departure, until the company sees the loads there
}

// StopOrder is what the player has chosen, and what the quote said then.
type StopOrder struct {
	Choice string    `json:"choice"`
	Stop   string    `json:"stop"` // its id, or empty
	City   string    `json:"city"` // or this one
	Price  sim.Money `json:"price"`
}

// cannot is a reason why a trip cannot be stopped now. Its text is for the player.
type cannot struct {
	text string
	free time.Time
}

func (c cannot) Error() string { return c.text }

// gameNow is how much game time has passed since the departure of a trip.
func (g *Game) gameSince(p plan, at time.Time) time.Duration {
	return g.clock.Game(at).Sub(g.clock.Game(p.departs))
}

// whereToStop finds out where a trip can end from now on, and whether its load is on board
// then.
func (g *Game) whereToStop(p plan, fromStop *standing, now time.Time) (t turning, isLoaded bool, err error) {
	at := g.gameSince(p, now)
	arrives := p.arrives(g.clock)
	i := slices.IndexFunc(p.segments, func(s sim.Segment) bool { return s.End > at })
	switch {
	case at < 0:
		return t, false, cannot{"The driver is still on the way to this vehicle.", p.departs}
	case i < 0:
		return t, false, cannot{"It gets there right now.", arrives}
	}
	s := p.segments[i]
	last := len(p.legs) - 1
	drive := func(n int) time.Duration { return ms(p.legs[n].DriveMs) }
	stands := s.Kind != sim.Drive && s.Way == sim.Main

	// It is in a city, at the beginning or at the end of a leg.
	if isEnd := s.DriveFrom >= drive(s.Leg); stands && s.Stop == 0 && s.Hold == 0 && (isEnd || s.DriveFrom == 0) {
		if isEnd && s.Leg == last {
			return t, false, cannot{alreadyThere, arrives}
		}
		if s.Kind == sim.Swap && isEnd {
			return t, false, cannot{alreadyThere, p.departs.Add(g.clock.Real(s.End))} // it has let the old trailer go
		}
		end, no := p.moment(i, at), i
		for n := i; n < len(p.segments) && p.segments[n].Kind != sim.Drive; n++ {
			if x := p.segments[n]; x.Kind == sim.Swap && x.DriveFrom >= drive(x.Leg) {
				break // the trailer that it was going to fetch stays there
			}
			if k := p.segments[n].Kind; k == sim.Shop || k == sim.Service || k == sim.Swap || k == sim.Refuel {
				end, no = p.segments[n].End, n // that is paid or promised already
			}
		}
		x := p.segments[no]
		t = turning{Leg: x.Leg, UntilMs: 0, CutMs: end.Milliseconds()}
		if p.freight == nil {
			t.JustLeft = true // with a load, it costs a fee
		}
		where := p.legs[x.Leg].FromPlace
		if x.DriveFrom >= drive(x.Leg) {
			t.UntilMs, where = -1, p.legs[x.Leg].ToPlace
		}
		if x.Leg == 0 && t.UntilMs == 0 && fromStop != nil {
			t.Stop, t.City = &fromStop.StopRef, fromStop.City
			return t, false, nil
		}
		if where == nil {
			return t, false, cannot{"This trip is from an older version of the game and goes to its end.", arrives}
		}
		t.Place, t.City = *where, g.atlas.cityOf(*where)
		return t, false, nil
	}

	isLoaded = p.freight != nil && p.legs[s.Leg].Loaded
	at = max(at+soon, s.Start)
	atStop := func(no int, until int64) turning {
		stop := stopRef(p.legs[s.Leg].Stops[no-1].ID)
		if stop == nil {
			return turning{}
		}
		return turning{Leg: s.Leg, Stop: stop, StopNo: no, City: g.nearestCities(*stop)[0], UntilMs: until}
	}
	// It stops there in any case, but shortly after the departure somebody has only looked.
	from := func(t turning, there time.Duration) turning {
		t.JustLeft = !isLoaded && p.drivenBy(there) < g.lookAfterNow()
		return t
	}
	if s.Stop > 0 && s.Way != sim.FromStop && (s.Kind == sim.Break || s.Kind == sim.Rest || s.Kind == sim.Refuel || s.Way == sim.ToStop) {
		if t = atStop(s.Stop, p.legs[s.Leg].Stops[s.Stop-1].At); t.Stop != nil {
			if s.Kind != sim.Drive && !isLoaded {
				t.CutMs = p.moment(i, at-soon).Milliseconds()
				if s.Kind == sim.Refuel {
					t.CutMs = s.End.Milliseconds()
				}
			}
			return from(t, at), isLoaded, nil
		}
	}
	// In a port, until the ferry leaves.
	if s.Kind == sim.Harbour && s.Stop > 0 && at < s.End {
		if t = atStop(s.Stop, p.legs[s.Leg].Stops[s.Stop-1].At); t.Stop != nil {
			t.WaitedMs = (at - s.Start).Milliseconds()
			return from(t, at), isLoaded, nil
		}
	}
	// The next stop right at the road that is open then.
	leg := s.Leg
	for _, x := range p.segments[i:] {
		if x.Leg != leg {
			if to := p.legs[leg].ToPlace; to != nil {
				return turning{Leg: leg, City: g.atlas.cityOf(*to), Place: *to, UntilMs: -1}, false, nil
			}
			break
		}
		if x.Kind == sim.AtSea {
			// Nobody can turn round at sea, so that is the port on the other side.
			if n := slices.IndexFunc(p.legs[leg].Stops, func(stop roadStop) bool { return ms(stop.At) == x.DriveTo }); n >= 0 {
				if t = atStop(n+1, x.DriveTo.Milliseconds()); t.Stop != nil {
					return from(t, x.End), isLoaded, nil
				}
			}
		}
		if x.Kind != sim.Drive || x.Way != sim.Main {
			continue
		}
		for n, stop := range p.legs[leg].Stops {
			there := x.Start + ms(stop.At) - x.DriveFrom
			if stop.In != 0 || ms(stop.At) <= x.DriveFrom || ms(stop.At) > x.DriveTo || ms(stop.At) >= drive(leg) || there < at {
				continue
			}
			when := p.departs.Add(g.clock.Real(there))
			if slices.ContainsFunc(p.shut, func(c shut) bool { return c.Stop == stop.ID && c.isAt(when) && !c.OnlyFuel }) {
				continue
			}
			if t = atStop(n+1, stop.At); t.Stop != nil {
				return from(t, there), isLoaded, nil
			}
		}
	}
	return t, isLoaded, cannot{"There is no place to stop any more before it gets there.", arrives}
}

// drivenBy is how long the vehicle has driven at some moment.
func (p plan) drivenBy(at time.Duration) (sum time.Duration) {
	for _, s := range p.segments {
		if s.Kind == sim.Drive && s.Start < at {
			sum += min(s.End, at) - s.Start
		}
	}
	return sum
}

// moment is when a stage ends that the player ends now: a little later, because the
// server needs a moment, too.
func (p plan) moment(stage int, at time.Duration) time.Duration {
	s := p.segments[stage]
	return min(max(at, s.Start)+2*time.Second, s.End)
}

// nearestCities lists all that are on the map by their distance from a stop.
func (g *Game) nearestCities(s StopRef) []string {
	type far struct {
		id     string
		meters float64
	}
	var list []far
	for id, t := range g.atlas {
		if len(t.places) > 0 && g.isOpen(id) {
			list = append(list, far{id, asTheCrowFlies(routing.LonLat{Lon: s.Lon, Lat: s.Lat}, t.places[0].position())})
		}
	}
	slices.SortFunc(list, func(a, b far) int {
		if a.meters != b.meters {
			return int(math.Copysign(1, a.meters-b.meters))
		}
		if a.id < b.id {
			return -1
		}
		return 1
	})
	ids := make([]string, len(list))
	for i, x := range list {
		ids[i] = x.id
	}
	return ids
}

// roadFromStop returns the road from a stop to a place. It asks the routing engine only the
// first time, and outside any transaction, because that can take seconds.
func (g *Game) roadFromStop(ctx context.Context, from StopRef, to, class string) (leg, error) {
	known := func() (leg, error) {
		l := leg{LegView: LegView{ToPlace: &to}, fromStop: from.ID}
		err := g.db.QueryRow(ctx, `SELECT id, public_id::text, meters, drive_ms, stops, sea FROM route_cache WHERE from_stop = $1 AND to_place = $2 AND vehicle_class = $3`, from.ID, to, class).
			Scan(&l.RoadID, &l.RouteID, &l.Meters, &l.DriveMs, &l.Stops, &l.Sea)
		return l, err
	}
	if l, err := known(); !errors.Is(err, pgx.ErrNoRows) {
		return l, err
	}
	place, ok := g.atlas.place(to)
	if !ok {
		return leg{}, fmt.Errorf("place %s: %w", to, ErrNotFound)
	}
	if !g.isOpen(g.atlas.cityOf(to)) {
		return leg{}, routing.ErrNoRoute // the route planner may know one, but nobody may go there yet
	}
	here := routing.LonLat{Lon: from.Lon, Lat: from.Lat}
	var found routing.Route
	var err error
	if a, b := g.landAt(here), g.atlas[g.atlas.cityOf(to)].land; a != b {
		found, err = g.overSea(ctx, here, place.position(), a, b, class)
	} else {
		found, err = g.ask(ctx, here, place.position(), class)
	}
	if err != nil {
		return leg{}, err
	}
	if found.Drive <= 0 || found.Meters <= 0 {
		return leg{}, routing.ErrNoRoute
	}
	list, ids := stopsAtRoad(found.Points, class)
	if _, err := g.db.Exec(ctx, `INSERT INTO route_cache (from_city, to_city, to_place, from_stop, vehicle_class, meters, drive_ms, points, stops, stop_ids, has_looked, map_level, sea)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13) ON CONFLICT DO NOTHING`,
		g.nearestCities(from)[0], g.atlas.cityOf(to), to, from.ID, class, found.Meters, found.Drive.Milliseconds(), found.Points, list, ids, !hasLongGap(found.Points, class, list), g.mapLevel.Load(), found.Sea); err != nil {
		return leg{}, err
	}
	return known() // somebody else may have stored it first
}

// wayToCity is the road from a stop to the nearest city that has one.
func (g *Game) wayToCity(ctx context.Context, from StopRef, v sim.VehicleType) (leg, error) {
	land := g.landAt(routing.LonLat{Lon: from.Lon, Lat: from.Lat})
	cities := slices.DeleteFunc(g.nearestCities(from), func(id string) bool { return g.atlas[id].land != land }) // never over the sea
	for _, city := range cities[:min(len(cities), 5)] {
		l, err := g.roadFromStop(ctx, from, g.atlas[city].placesFor(v)[0].ID, roadClass[v.ID])
		if !errors.Is(err, routing.ErrNoRoute) {
			l.Loaded = true
			return l, err
		}
	}
	return leg{}, ErrNoCityNear
}

// emptyFromStop is the road from a stop to a city, see emptyRoad.
func (g *Game) emptyFromStop(ctx context.Context, v sim.VehicleType, from StopRef, city string) (leg, error) {
	t := g.atlas[city]
	if t == nil || len(t.places) == 0 {
		return leg{}, fmt.Errorf("city: %w", ErrNotFound)
	}
	for _, to := range t.placesFor(v) {
		if l, err := g.roadFromStop(ctx, from, to.ID, roadClass[v.ID]); !errors.Is(err, routing.ErrNoRoute) {
			return l, err
		}
	}
	return leg{}, routing.ErrNoRoute
}

// empty is the road to a city for a vehicle without freight, from wherever it stands.
func (g *Game) empty(ctx context.Context, w whereabouts, city string) (leg, error) {
	if w.stop != nil {
		return g.emptyFromStop(ctx, w.vehicle, w.stop.StopRef, city)
	}
	return g.emptyRoad(ctx, w.vehicle, w.place, city)
}

// AtStop is where a vehicle stands on the road.
type AtStop struct {
	Stop     StopRef  `json:"stop"`
	City     string   `json:"city"` // the nearest one
	Since    int64    `json:"since"`
	RouteID  string   `json:"routeId"`  // the road on which it came, for the picture
	DrivenMs int64    `json:"drivenMs"` // driving time on it until there
	Load     *OnBoard `json:"load"`     // null without one, and for other companies
}

// OnBoard is a load that waits with its vehicle.
type OnBoard struct {
	From      string    `json:"from"`
	To        string    `json:"to"`
	FromPlace string    `json:"fromPlace"`
	ToPlace   string    `json:"toPlace"`
	Cargo     string    `json:"cargo"`
	Tonnes    float64   `json:"tonnes"`
	Reward    sim.Money `json:"reward"`
	DueAt     int64     `json:"dueAt"`
}

// StopsAt says where a trip will end or wait because the player wants that.
type StopsAt struct {
	Choice string   `json:"choice"`
	Stop   *StopRef `json:"stop"` // either this one or a city
	City   *string  `json:"city"`
	At     int64    `json:"at"`
}

// stopsAt returns nil for a trip that goes to its goal, or that has passed the stop where
// it turned.
func (t *turning) stopsAt(v *TripView, now int64) *StopsAt {
	if t == nil {
		return nil
	}
	x := &StopsAt{Choice: t.Choice, Stop: t.Stop, At: v.ArrivesAt}
	if t.Stop == nil {
		x.City = &t.City
	}
	if t.Choice == giveUp {
		i := slices.IndexFunc(v.Segments, func(s SegmentView) bool { return s.Leg > t.Leg })
		if i < 0 || v.Segments[i].StartsAt <= now {
			return nil
		}
		x.At = v.Segments[i].StartsAt
	}
	return x
}

// Stopped says how a player has ended a trip before its goal. It is part of its report.
type Stopped struct {
	Choice string   `json:"choice"`
	Stop   *StopRef `json:"stop"` // null if it was still in a city
	City   string   `json:"city"` // that one, or the nearest one to the stop
}

// GaveUp is the load that the player has given up on a trip.
type GaveUp struct {
	Cargo   string    `json:"cargo"`
	Tonnes  float64   `json:"tonnes"`
	From    string    `json:"from"`
	To      string    `json:"to"`
	Reward  sim.Money `json:"reward"`
	Penalty sim.Money `json:"penalty"`
}

// StopQuote says what a player can do with a trip that is on the road.
func (g *Game) StopQuote(ctx context.Context, companyID, truckID int64) (q StopQuote, err error) {
	var trip int64
	if err := g.db.QueryRow(ctx, `SELECT coalesce((SELECT t.id FROM trip t WHERE t.truck_id = k.id AND t.state = 'active'), 0) FROM truck k WHERE k.id = $1 AND k.company_id = $2 AND k.gone_at IS NULL`,
		truckID, companyID).Scan(&trip); err != nil {
		return q, missing("truck", err)
	}
	if trip == 0 {
		return q, ErrNotOnTrip
	}
	var then *leg
	for range 3 { // in the meantime, the vehicle can have passed the stop
		var ask *StopRef
		var v sim.VehicleType
		err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
			r, err := g.readTrip(ctx, tx, trip, "active")
			if err != nil {
				return err
			}
			o, err := g.stopOptions(ctx, tx, r, then)
			q, ask, v = o.quote, o.needsWay, r.plan.vehicle
			return err
		})
		if errors.Is(err, errNotRunning) {
			return q, ErrNotOnTrip
		} else if err != nil || ask == nil {
			return q, err
		}
		// Outside of any transaction, because the routing engine can take seconds.
		l, err := g.wayToCity(ctx, *ask, v)
		if errors.Is(err, routing.ErrUnavailable) || errors.Is(err, ErrNoCityNear) {
			return q, nil // the load can still wait there, which needs no road
		} else if err != nil {
			return q, err
		}
		then = &l
	}
	return q, ErrOtherStop
}

// stopOptions is what a player can choose now, and how the trip would go on.
type stopOptions struct {
	quote StopQuote
	turns map[string]*turning // by choice
	loads []booked            // next ones

	needsWay *StopRef // from there to the nearest city, before anybody can give the load up
}

// stopOptions works them out for a trip on the road. For a load on board, it needs the way
// from the stop to the nearest city.
func (g *Game) stopOptions(ctx context.Context, tx pgx.Tx, r running, then *leg) (o stopOptions, err error) {
	o.turns = map[string]*turning{}
	o.quote.Choices = []StopChoice{}
	if t := r.facts.Turn; t != nil {
		return g.afterChoice(r, *t), nil
	}
	var from *standing
	var isTraining bool
	fetches := returned{agreed: sim.CancelFee}
	var last *time.Time
	if err := tx.QueryRow(ctx, `SELECT t.from_stop, coalesce(f.training_for IS NOT NULL, false), coalesce(f.id, 0), coalesce(f.old_fee, false), c.gave_back_at
		FROM trip t JOIN truck k ON k.id = t.truck_id JOIN company c ON c.id = k.company_id LEFT JOIN freight f ON f.id = t.freight_id WHERE t.id = $1`, r.id).
		Scan(&from, &isTraining, &fetches.freight, &fetches.isOld, &last); err != nil {
		return o, err
	}
	t, isLoaded, err := g.whereToStop(r.plan, from, g.now())
	if isTraining {
		err = cannot{"This is the training trip. It always goes to its end.", r.plan.arrives(g.clock)}
	}
	if why, ok := errors.AsType[cannot](err); ok {
		o.quote.Why, o.quote.FreeAt = &why.text, new(why.free.UnixMilli())
		return o, nil
	} else if err != nil {
		return o, err
	}
	if o.loads, err = waiting(ctx, tx, r.truckID); err != nil {
		return o, err
	}
	q := &o.quote
	q.CanStop, q.Stop = true, t.Stop
	if t.JustLeft {
		q.LooksLater = &LooksLater{g.now().Add(lookPause).UnixMilli(), int(math.Ceil(g.clock.Real(g.lookAfterNow()).Minutes()))}
	}
	if t.Stop == nil {
		q.City = &t.City
	}
	add := func(choice string, parts StopParts) *StopChoice {
		x := t
		x.Choice, x.Penalty = choice, parts.Penalty
		o.turns[choice] = &x
		c := StopChoice{ID: choice, Parts: parts, Fees: g.feesFor(nil, nil)}
		if back := returnedOf(o.loads); choice != later {
			if c.NextLoads = len(o.loads); !isLoaded && r.plan.freight != nil {
				back = append([]returned{fetches}, back...)
				c.Parts.Load = g.feesFor(back[:1], last).sum
			}
			c.Fees = g.feesFor(back, last)
			c.Parts.Next = c.Fees.sum - c.Parts.Load
		}
		c.Price = c.Parts.Load + c.Parts.Next + c.Parts.Penalty
		q.Choices = append(q.Choices, c)
		return &q.Choices[len(q.Choices)-1]
	}
	if !isLoaded {
		add(stopHere, StopParts{})
		q.StopsAt = new(g.withTurn(r, o.turns[stopHere]).arrives(g.clock).UnixMilli())
		return o, nil
	}
	add(later, StopParts{})
	q.StopsAt = new(g.withTurn(r, o.turns[later]).arrives(g.clock).UnixMilli())
	if then == nil || !isFrom(*then, *t.Stop) {
		o.needsWay = t.Stop
	}
	if o.needsWay == nil {
		g.addGivingUp(add(giveUp, StopParts{Penalty: penaltyFor(r.plan.freight.reward)}), r, o.turns[giveUp], then)
	}
	return o, nil
}

// isFrom reports whether a road begins at a stop. The engine moves a point a little.
func isFrom(l leg, s StopRef) bool { return l.fromStop == s.ID }

func penaltyFor(reward sim.Money) sim.Money { return (reward*GiveUpPercent + 50) / 100 }

func (g *Game) addGivingUp(c *StopChoice, r running, t *turning, then *leg) {
	t.Then, t.City, t.Place = then, g.atlas.cityOf(*then.ToPlace), *then.ToPlace
	c.City, c.Meters = &t.City, &then.Meters
	c.ArrivesAt = new(g.withTurn(r, t).arrives(g.clock).UnixMilli())
}

// withTurn works out a trip as it would be with a turn. Trouble on the new road has no id
// yet, because the trip has not met it.
func (g *Game) withTurn(r running, t *turning) plan {
	f, list := r.facts, r.plan.happenings
	if f.Turn = t; t != nil && t.Then != nil {
		for _, h := range g.troubleOn(r.plan.vehicle, []leg{*t.Then}) {
			h.leg = t.Leg + 1
			list = append(slices.Clip(list), h)
		}
	}
	return g.withHappenings(f, r.departed, list)
}

// afterChoice is for a trip that the player has stopped already. Only a wait can still be
// taken back.
func (g *Game) afterChoice(r running, t turning) (o stopOptions) {
	o.turns = map[string]*turning{driveOn: nil}
	o.quote = StopQuote{Stop: t.Stop, StopsAt: new(r.plan.arrives(g.clock).UnixMilli()), Choices: []StopChoice{}}
	if t.Stop == nil {
		o.quote.City = &t.City
	}
	if t.Choice == later {
		o.quote.CanStop, o.quote.Choices = true, append(o.quote.Choices, StopChoice{ID: driveOn})
		return o
	}
	o.quote.Why, o.quote.FreeAt = new("You have stopped this trip already."), o.quote.StopsAt
	return o
}

// StopTrip carries out what the player has chosen. The stop and the price have to be those
// that the player has seen, or nothing happens.
func (g *Game) StopTrip(ctx context.Context, companyID, truckID int64, o StopOrder, key string) error {
	// The road is stored after the quote. If it is not, somebody has to ask now.
	if _, err := g.StopQuote(ctx, companyID, truckID); err != nil && !errors.Is(err, ErrNotOnTrip) {
		return err
	}
	var paid sim.Money
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "stop", "vehicle": truckID, "choice": o.Choice, "stop": o.Stop, "city": o.City, "price": o.Price}, func(tx pgx.Tx) (int64, error) {
		r, err := g.lockActive(ctx, tx, companyID, truckID, "active")
		if err != nil {
			return 0, err
		}
		if err := g.lockStopFees(ctx, tx, r); err != nil {
			return 0, err
		}
		options, err := g.stopOptions(ctx, tx, r, nil)
		if err == nil && options.needsWay != nil {
			var then leg
			if then, err = g.storedWayToCity(ctx, tx, *options.needsWay, r.plan.vehicle); err == nil {
				options, err = g.stopOptions(ctx, tx, r, &then)
			} else if errors.Is(err, ErrOtherStop) && o.Choice == later {
				err = nil // no road is known, and it needs none
			}
		}
		if err != nil {
			return 0, err
		}
		q := options.quote
		if !q.CanStop {
			return 0, CannotStop(*q.Why)
		}
		n := slices.IndexFunc(q.Choices, func(c StopChoice) bool { return c.ID == o.Choice })
		if n < 0 || q.Stop != nil && q.Stop.ID != o.Stop || q.City != nil && *q.City != o.City || q.Choices[n].Price != o.Price {
			return 0, ErrOtherStop
		}
		paid = q.Choices[n].Fees.sum
		return 0, g.turn(ctx, tx, r, options.turns[o.Choice], q.Choices[n], options.loads)
	})
	if err == nil {
		g.OnTruckChange(truckID)
		g.trucksOnLines(companyID)
		g.feesChanged(ctx, companyID, paid)
		g.wakeWorker()
	}
	return err
}

// lockStopFees does what lockFees does, for all loads that go back if a trip ends on the way.
func (g *Game) lockStopFees(ctx context.Context, tx pgx.Tx, r running) error {
	loads, err := waiting(ctx, tx, r.truckID)
	if err != nil {
		return err
	}
	fetches, err := lockLoadOf(ctx, tx, r)
	if err != nil {
		return err
	}
	return lockFees(ctx, tx, r.companyID, append(returnedOf(loads), returned{freight: fetches}))
}

// lockLoadOf returns the load of a trip, or 0. If it belongs to a line, it goes back there when the trip
// ends on the way, see loseLineLoad, and that lock comes before those of the fees.
func lockLoadOf(ctx context.Context, tx pgx.Tx, r running) (freight int64, err error) {
	var isOnLine bool
	err = tx.QueryRow(ctx, `SELECT coalesce(freight_id, 0), EXISTS (SELECT FROM freight f WHERE f.id = t.freight_id AND f.line_load IS NOT NULL) FROM trip t WHERE t.id = $1`, r.id).Scan(&freight, &isOnLine)
	if err == nil && isOnLine {
		err = lockLines(ctx, tx, r.companyID)
	}
	return freight, err
}

const alreadyThere = "It is there already and has only a little more to do."

// CannotStop is a refusal with a text that says why.
type CannotStop string

func (e CannotStop) Error() string { return string(e) }

// lockActive locks the trip of a vehicle, and then the vehicle, as when a trip ends.
func (g *Game) lockActive(ctx context.Context, tx pgx.Tx, companyID, truckID int64, state string) (r running, err error) {
	var trip int64
	err = tx.QueryRow(ctx, `SELECT t.id FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.id = $1 AND k.company_id = $2 AND k.gone_at IS NULL AND t.state = $3 FOR UPDATE OF t`, truckID, companyID, state).Scan(&trip)
	if errors.Is(err, pgx.ErrNoRows) {
		if err := tx.QueryRow(ctx, `SELECT id FROM truck WHERE id = $1 AND company_id = $2 AND gone_at IS NULL`, truckID, companyID).Scan(&trip); err != nil {
			return r, missing("truck", err)
		}
		if state == paused {
			return r, ErrNotPaused
		}
		return r, ErrNotOnTrip
	} else if err != nil {
		return r, err
	}
	r, err = g.lockTripIn(ctx, tx, trip, state)
	if errors.Is(err, errNotRunning) {
		return r, CannotStop("This trip is from an older version of the game and goes to its end.")
	}
	return r, err
}

// storedWayToCity reads the road that a quote has stored: that to the nearest city which has
// one.
func (g *Game) storedWayToCity(ctx context.Context, tx pgx.Tx, from StopRef, v sim.VehicleType) (leg, error) {
	var places []string
	for _, city := range g.nearestCities(from) {
		places = append(places, g.atlas[city].placesFor(v)[0].ID)
	}
	l := leg{LegView: LegView{ToPlace: new(""), Loaded: true}, fromStop: from.ID}
	err := tx.QueryRow(ctx, `SELECT id, public_id::text, meters, drive_ms, stops, to_place FROM route_cache WHERE from_stop = $1 AND vehicle_class = $2 AND to_place = ANY ($3)
		ORDER BY array_position($3, to_place) LIMIT 1`, from.ID, roadClass[v.ID], places).Scan(&l.RoadID, &l.RouteID, &l.Meters, &l.DriveMs, &l.Stops, l.ToPlace)
	if errors.Is(err, pgx.ErrNoRows) {
		return l, ErrOtherStop
	}
	return l, err
}

// turn makes a trip end at another place, or takes that back without one. The caller has
// locked it.
func (g *Game) turn(ctx context.Context, tx pgx.Tx, r running, t *turning, c StopChoice, loads []booked) error {
	now := g.now()
	r.facts.Turn = t
	next := r
	next.plan = g.withTurn(r, t)
	for i, h := range next.plan.happenings {
		if h.kind == trouble && h.id == 0 { // new on its way
			if err := g.addTrouble(ctx, tx, next, h, g.meets(next.plan, i)); err != nil {
				return err
			}
		}
	}
	if t == nil || t.Choice == later {
		_, err := g.replan(ctx, tx, r, now)
		return err
	}
	t.FreeMs = next.plan.freeSince.Milliseconds()
	// The load that it was going to fetch, or that it has on board.
	var freight, trailer *int64
	if err := tx.QueryRow(ctx, `SELECT t.freight_id, (SELECT r.id FROM trailer r WHERE r.id = t.fetches AND r.city_id IS NOT NULL) FROM trip t WHERE t.id = $1`, r.id).Scan(&freight, &trailer); err != nil {
		return err
	}
	stopped, err := json.Marshal(map[string]any{"choice": t.Choice, "stop": t.Stop, "city": t.City})
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE trip SET stopped = $2, freight_id = NULL, gave_up = CASE WHEN $3 THEN freight_id END, penalty = $4, opens_market = $3,
			dispatcher = CASE WHEN $3 THEN dispatcher ELSE 0 END, told = NOT $3, fetches = CASE WHEN $5 THEN NULL ELSE fetches END,
			to_city = CASE WHEN $6 = '' THEN to_city ELSE $7 END, to_place = CASE WHEN $6 = '' THEN to_place ELSE $6 END WHERE id = $1`,
		r.id, stopped, t.Choice == giveUp, int64(t.Penalty), trailer != nil, t.Place, t.City); err != nil {
		return err
	}
	if freight != nil && t.Choice == stopHere {
		// The row names the city of the load as its beginning. Now it is a trip without one,
		// from where the vehicle was to where it is now, or would have gone first.
		from, to := next.plan.legs[0].FromPlace, next.plan.legs[t.Leg].ToPlace
		if from != nil {
			if _, err := tx.Exec(ctx, `UPDATE trip SET from_city = $2 WHERE id = $1`, r.id, g.atlas.cityOf(*from)); err != nil {
				return err
			}
		} else if _, err := tx.Exec(ctx, `UPDATE trip SET from_city = coalesce(from_stop->>'city', from_city) WHERE id = $1`, r.id); err != nil {
			return err
		}
		if t.Stop != nil && to != nil {
			if _, err := tx.Exec(ctx, `UPDATE trip SET to_city = $2, to_place = $3 WHERE id = $1`, r.id, g.atlas.cityOf(*to), *to); err != nil {
				return err
			}
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM trip_leg WHERE trip_id = $1 AND seq > $2`, r.id, t.Leg); err != nil {
		return err
	}
	if t.UntilMs >= 0 {
		if _, err := tx.Exec(ctx, `UPDATE trip_leg SET until_ms = $3 WHERE trip_id = $1 AND seq = $2`, r.id, t.Leg, t.UntilMs); err != nil {
			return err
		}
	}
	if t.Then != nil {
		if _, err := tx.Exec(ctx, `INSERT INTO trip_leg (trip_id, seq, route_id, loaded) VALUES ($1, $2, $3, true)`, r.id, t.Leg+1, t.Then.RoadID); err != nil {
			return err
		}
	}
	if freight != nil && t.Choice == giveUp {
		if err := g.loseLineLoad(ctx, tx, r.companyID, *freight); err != nil {
			return err
		}
	}
	var back []int64
	for _, l := range loads {
		back = append(back, l.ID)
	}
	if freight != nil && t.Choice == stopHere {
		if err := lockYardsOf(ctx, tx, append(back, *freight)); err != nil { // all at once, because of their order
			return err
		}
		if err := putBack(ctx, tx, []int64{*freight}, now); err != nil {
			return err
		}
	}
	if len(loads) > 0 {
		if err := dropNext(ctx, tx, r.truckID, 0, now); err != nil {
			return err
		}
	} else if trailer != nil {
		if err := sendTrailersBack(ctx, tx, r.truckID, now); err != nil {
			return err
		}
	}
	if err := g.payFees(ctx, tx, r.companyID, r.truckID, c.Fees.sum, now); err != nil {
		return err
	}
	// The player probably has another plan, see Cancel.
	if _, err := tx.Exec(ctx, `UPDATE truck SET hands_off_until = $2 WHERE id = $1 AND is_planned`, r.truckID, now.Add(g.clock.Real(sim.HandsOff))); err != nil {
		return err
	}
	if t.JustLeft {
		if _, err := tx.Exec(ctx, `UPDATE truck SET looks_later_until = $2 WHERE id = $1`, r.truckID, now.Add(lookPause)); err != nil {
			return err
		}
	}
	p, err := g.replan(ctx, tx, r, now)
	if err != nil || t.Then == nil {
		return err
	}
	// On the new road, the police can stand, too.
	p.legs = slices.Clone(p.legs)
	for i := range p.legs[:t.Leg+1] {
		p.legs[i].Stops = nil // those are known already
	}
	return g.meetChecks(ctx, tx, r.id, p)
}

// putBack returns loads to the market that are still wanted.
func putBack(ctx context.Context, tx pgx.Tx, loads []int64, now time.Time) error {
	if _, err := tx.Exec(ctx, `UPDATE freight SET company_id = NULL WHERE id = ANY ($1)`, loads); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM freight WHERE id = ANY ($1) AND expires_at <= $2`, loads, now); err != nil {
		return err
	}
	return dropOwnLoads(ctx, tx, loads)
}

// arriveAtStop is the end of a trip that the player has stopped on the road, or a pause of
// one with a load on board. The caller has locked the trip.
func (g *Game) arriveAtStop(ctx context.Context, tx pgx.Tx, companyID, truckID, tripID int64, t turning, arrived, free time.Time) error {
	at := standing{StopRef: *t.Stop, City: g.nearestCities(*t.Stop)[0], Since: free.UnixMilli(), DrivenMs: max(t.UntilMs, 0)}
	if err := tx.QueryRow(ctx, `SELECT r.public_id::text FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = $1 AND l.seq = $2`, tripID, t.Leg).Scan(&at.RouteID); err != nil {
		return err
	}
	isOver := t.Choice != later
	if _, err := tx.Exec(ctx, `UPDATE truck SET at_stop = $2 WHERE id = $1`, truckID, at); err != nil {
		return err
	}
	if err := schedule(ctx, tx, arrived.Add(longWaiting), waitsLong, waitsLongPayload{truckID, at.Since}); err != nil {
		return err
	}
	if isOver {
		return dropNext(ctx, tx, truckID, 0, g.now()) // there are none, see available
	}
	if _, err := tx.Exec(ctx, `UPDATE trip SET state = $2 WHERE id = $1`, tripID, paused); err != nil {
		return err
	}
	// What waits on the rest of the road stays there, and nobody learns of it. One that happens right now
	// on another server is left alone, as in moveSecrets: whoever handles it waits for this trip.
	_, err := tx.Exec(ctx, `UPDATE game_event SET run_at = $3 WHERE id IN (SELECT id FROM game_event WHERE done_at IS NULL AND kind = ANY ($1) AND (payload->>'tripId')::bigint = $2 FOR UPDATE SKIP LOCKED)`,
		[]string{breakDown, weighTruck}, tripID, afterTheWait(arrived))
	return err
}

// afterTheWait is when something on the road happens to a trip that waits. When it goes on, that gets its
// real time again, see moveSecrets.
func afterTheWait(now time.Time) time.Time { return now.AddDate(100, 0, 0) }

type waitsLongPayload struct {
	TruckID int64 `json:"truckId"`
	Since   int64 `json:"since"`
}

// remind writes one quiet message about a vehicle that waits for long.
func (g *Game) remind(ctx context.Context, tx pgx.Tx, p waitsLongPayload) (owner int64, err error) {
	var name string
	var at standing
	var isLoaded bool
	err = tx.QueryRow(ctx, `SELECT company_id, name, at_stop, EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.state = 'paused') FROM truck k WHERE id = $1 AND (at_stop->>'since')::bigint = $2`, p.TruckID, p.Since).
		Scan(&owner, &name, &at, &isLoaded)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil // it has left
	} else if err != nil {
		return 0, err
	}
	text := fmt.Sprintf("%s waits at %s and has nothing to do.", name, at.title())
	if isLoaded {
		text = fmt.Sprintf("%s still waits at %s with a load on board.", name, at.title())
	}
	now := g.now()
	_, err = tx.Exec(ctx, `INSERT INTO news (company_id, text, starts_at, ends_at, told) VALUES ($1, $2, $3, $4, true)`, owner, text, now, now.Add(noticeLength))
	return owner, err
}

// title is the name of a stop for a sentence. Most have none.
func (s StopRef) title() string {
	if s.Name != "" {
		return s.Name
	}
	return "a rest area near " + s.Near
}

// resume works out how a trip goes on that waits at a stop, and locks the prices if it really does. With giving up, the
// vehicle brings its load to the nearest city.
func (g *Game) resume(ctx context.Context, tx pgx.Tx, companyID int64, o Order, then *leg, isReal bool) (r running, p plan, c StopChoice, loads []booked, err error) {
	if r, err = g.lockActive(ctx, tx, companyID, o.TruckID, paused); err != nil {
		return r, p, c, nil, err
	}
	t := *r.facts.Turn
	on := g.drivingOn(&r)
	if !o.GiveUp {
		return r, on, c, nil, nil
	}
	if loads, err = waiting(ctx, tx, o.TruckID); err != nil {
		return r, p, c, nil, err
	}
	if isReal {
		if _, err := lockLoadOf(ctx, tx, r); err != nil {
			return r, p, c, nil, err
		}
		if err := lockFees(ctx, tx, companyID, returnedOf(loads)); err != nil {
			return r, p, c, nil, err
		}
	}
	last, err := lastGivenBack(ctx, tx, companyID)
	if err != nil {
		return r, p, c, nil, err
	}
	t.Choice, t.Penalty = giveUp, penaltyFor(r.plan.freight.reward)
	c = StopChoice{ID: giveUp, Fees: g.feesFor(returnedOf(loads), last), NextLoads: len(loads)}
	c.Parts = StopParts{Next: c.Fees.sum, Penalty: t.Penalty}
	c.Price = c.Parts.Next + c.Parts.Penalty
	g.addGivingUp(&c, r, &t, then)
	r.facts.Turn = &t
	return r, g.withTurn(r, &t), c, loads, nil
}

// pausedAt returns the stop where a vehicle waits with a load.
func (g *Game) pausedAt(ctx context.Context, companyID, truckID int64) (at standing, v sim.VehicleType, err error) {
	var model string
	err = g.db.QueryRow(ctx, `SELECT k.at_stop, k.model FROM truck k JOIN trip t ON t.truck_id = k.id AND t.state = 'paused' WHERE k.id = $1 AND k.company_id = $2`, truckID, companyID).Scan(&at, &model)
	if errors.Is(err, pgx.ErrNoRows) {
		return at, v, ErrNotPaused
	} else if err != nil {
		return at, v, err
	}
	return at, sim.ModelByID(model).Type, nil
}

// wayOn is the road to the nearest city if somebody gives a load up, otherwise nil.
func (g *Game) wayOn(ctx context.Context, companyID int64, o Order) (*leg, error) {
	at, v, err := g.pausedAt(ctx, companyID, o.TruckID)
	if err != nil || !o.GiveUp {
		return nil, err
	}
	l, err := g.wayToCity(ctx, at.StopRef, v)
	return &l, err
}

// quoteOn previews how a trip goes on that waits at a stop.
func (g *Game) quoteOn(ctx context.Context, companyID int64, o Order) (q Quote, err error) {
	then, err := g.wayOn(ctx, companyID, o)
	if err != nil {
		return q, err
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		r, p, c, _, err := g.resume(ctx, tx, companyID, o, then, false)
		if err != nil {
			return err
		}
		q = Quote{From: g.atlas.cityOf(p.start), Meters: p.meters(), DepartsAt: g.now().UnixMilli(), ArrivesAt: p.arrives(g.clock).UnixMilli(), Income: p.income(g.clock), Costs: p.costs, Profit: p.profit(g.clock), Price: c.Price}
		if err := tx.QueryRow(ctx, `SELECT from_city, to_city FROM trip WHERE id = $1`, r.id).Scan(&q.From, &q.To); err != nil {
			return err
		}
		if o.GiveUp {
			q.To = *c.City
		} else {
			q.Penalty = p.freight.reward - q.Income
		}
		for _, l := range p.legs {
			q.Legs = append(q.Legs, l.LegView)
		}
		q.Segments, q.Detours, q.Behind = g.views(p), listed(p.detours), p.behind()
		return nil
	})
	return q, err
}

// dispatchOn lets it go on.
func (g *Game) dispatchOn(ctx context.Context, companyID int64, o Order, key string) error {
	then, err := g.wayOn(ctx, companyID, o)
	if err != nil && !errors.Is(err, ErrNotPaused) { // it may be the same request again
		return err
	}
	var paid sim.Money
	_, err = g.once(ctx, companyID, key, map[string]any{"do": "go on", "vehicle": o.TruckID, "giveUp": o.GiveUp, "price": o.Price}, func(tx pgx.Tx) (int64, error) {
		r, on, c, loads, err := g.resume(ctx, tx, companyID, o, then, true)
		if err != nil {
			return 0, err
		}
		if c.Price != o.Price {
			return 0, ErrOtherPrice
		}
		if _, err := tx.Exec(ctx, `UPDATE truck SET at_stop = NULL WHERE id = $1`, o.TruckID); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE trip SET state = 'active' WHERE id = $1`, r.id); err != nil {
			return 0, err
		}
		if err := g.meetNew(ctx, tx, r.id, on); err != nil {
			return 0, err
		}
		paid = c.Fees.sum
		return 0, g.turn(ctx, tx, r, r.facts.Turn, c, loads)
	})
	if err == nil {
		g.OnTruckChange(o.TruckID)
		g.trucksOnLines(companyID)
		g.feesChanged(ctx, companyID, paid)
		g.wakeWorker()
	}
	return err
}

// pausedTrip is one that waits, together with what its next loads need.
type pausedTrip struct {
	id    int64
	state string // "active" as long as it is on its way to the stop
	next  []byte
}

// nextAfterPause works out the next loads of a vehicle that waits with a load, as if it
// would drive on now.
func (g *Game) nextAfterPause(ctx context.Context, v *TruckView, x pausedTrip, heard []Heard) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		p, err := g.withoutWait(ctx, tx, x.id, x.state)
		if errors.Is(err, errNotRunning) {
			return nil // it has just left or come, and a new message comes
		} else if err != nil {
			return err
		}
		next, err := g.nextViews(x.next, heard, &p)
		v.show(next)
		return err
	})
}

// withoutWait works out a trip that waits at a stop, or is going to, as if it would drive on
// now, or not stop at all.
func (g *Game) withoutWait(ctx context.Context, tx pgx.Tx, tripID int64, state string) (plan, error) {
	r, err := g.readTrip(ctx, tx, tripID, state)
	if err != nil {
		return plan{}, err
	}
	if state == paused {
		return g.drivingOn(&r), nil
	}
	return g.withTurn(r, nil), nil
}

// drivingOn puts the wait until now into the facts of a trip that waits, and works it out.
func (g *Game) drivingOn(r *running) plan {
	t := r.facts.Turn
	arrived := time.UnixMilli(r.stages[len(r.stages)-1].EndsAt)
	waited := max(g.clock.Game(g.now()).Sub(g.clock.Game(arrived)), time.Second) // never nothing, or it would not have stood there
	r.facts.Parks = append(slices.Clip(r.facts.Parks), parking{t.Leg, t.StopNo, waited.Milliseconds(), t.WaitedMs})
	r.facts.Turn = nil
	// What has begun on the rest of the road in the meantime.
	for _, h := range g.troubleOn(r.plan.vehicle, r.facts.Legs) {
		if (h.leg > t.Leg || h.leg == t.Leg && h.at.Milliseconds() > t.UntilMs) && !slices.ContainsFunc(r.plan.happenings, func(x happening) bool { return x.trouble == h.trouble }) {
			r.plan.happenings = append(slices.Clip(r.plan.happenings), h)
		}
	}
	return g.withTurn(*r, nil)
}

// meetNew lets a trip that drives on after a wait meet the checks that have come to the rest
// of its road in the meantime, like a trip that begins now. Otherwise nobody would have to
// pass one who waits for a moment first. The plan is the one with which it goes on.
func (g *Game) meetNew(ctx context.Context, tx pgx.Tx, tripID int64, p plan) error {
	if p.turn != nil {
		return nil // it leaves this road, see turn
	}
	if _, err := tx.Exec(ctx, `DELETE FROM game_event WHERE id IN (SELECT id FROM game_event WHERE done_at IS NULL AND kind = $1 AND (payload->>'tripId')::bigint = $2 FOR UPDATE SKIP LOCKED)`, weighTruck, tripID); err != nil {
		return err
	}
	return g.meetChecks(ctx, tx, tripID, p)
}

// opensAt is when the company sees the loads of the goal of a new trip, for a vehicle that
// has stopped too soon the last time. Nil is at once.
func (g *Game) opensAt(p plan, later *time.Time) *time.Time {
	if later == nil || !later.After(p.departs) {
		return nil
	}
	left := g.lookAfterNow()
	for _, s := range p.segments {
		if s.Kind != sim.Drive {
			continue
		}
		if way := s.End - s.Start; way < left {
			left -= way
			continue
		}
		return new(p.departs.Add(g.clock.Real(s.Start + left)).Truncate(time.Millisecond))
	}
	return new(p.arrives(g.clock)) // it is there before that
}

type marketOpensPayload struct {
	TripID int64 `json:"tripId"`
}

// openMarketOf lets the company see the loads of the goal of a trip, if it still goes there.
func openMarketOf(ctx context.Context, tx pgx.Tx, p marketOpensPayload) (truckID, owner int64, err error) {
	err = tx.QueryRow(ctx, `UPDATE trip t SET opens_market = true FROM truck k WHERE t.id = $1 AND k.id = t.truck_id AND t.state IN ('active', 'paused') AND (t.stopped IS NULL OR t.stopped->>'choice' = $2)
		RETURNING k.id, k.company_id`, p.TripID, giveUp).Scan(&truckID, &owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, 0, nil
	}
	return truckID, owner, err
}
