package game

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// The people on trains, planes and boats. They are like truck drivers, and have tables of their own, so
// that nothing about trucks has to know them. A seat belongs to a carrier, and whoever sits there
// travels with it. If a seat is empty, or its person cannot go, somebody is hired for that trip. So
// nobody ever has to click for a crew.

var (
	ErrCrewOnTrip  = errors.New("it has a plan or is on its way, so its crew stays as it is")
	ErrCrewAway    = errors.New("this person is on the way with another one, or has a plan there")
	ErrManyCrew    = errors.New("you have more people for this job than seats already, so get another one first")
	ErrCrewWaiting = errors.New("people for this job are already waiting, talk to them first")
	ErrPupil       = errors.New("this person is still learning and sits beside the others")
	ErrNotForSeat  = errors.New("this person has learned another job")
	ErrStaysTruck  = errors.New("this driver belongs to the trucks and always stays there")
)

// crewMember is somebody who works on a carrier.
type crewMember struct {
	ID        int64
	Role      string
	Name      string
	Age       int
	Face      int
	Home      string
	Wage      int // see sim.CrewPerson
	Traits    []string
	Hidden    *string // secret, until the person has finished some trips
	Trips     int
	Carrier   *int64
	Seat      *string
	City      *string // without a carrier
	Ready     time.Time
	WorkedMs  int64      // of the game, since the last rest
	FreeAt    *time.Time // since the last work, nil before the first one
	Lessons   *int       // null for somebody with a licence
	WasDriver *int64
	Knows     int // trips with this carrier
}

const crewRow = `p.id, p.role, p.name, p.age, p.face, p.home_city, p.wage, p.traits, p.hidden, p.trips, p.carrier_id, p.seat, p.city_id, p.ready_at, p.worked_ms, p.free_at, p.lessons, p.was_driver,
	(SELECT count(*) FROM carrier_trip_crew x JOIN carrier_trip t ON t.id = x.trip_id WHERE x.member_id = p.id AND t.carrier_id = p.carrier_id AND t.state = 'done')`

func readCrew(ctx context.Context, q querier, where string, args ...any) ([]crewMember, error) {
	rows, err := q.Query(ctx, `SELECT `+crewRow+` FROM crew_member p WHERE `+where+` ORDER BY p.id`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[crewMember])
}

// oneOfCrew returns somebody who works for a company.
func oneOfCrew(ctx context.Context, q querier, companyID, id int64) (crewMember, error) {
	list, err := readCrew(ctx, q, `p.id = $1 AND p.company_id = $2 AND p.left_at IS NULL`, id, companyID)
	if err == nil && len(list) == 0 {
		return crewMember{}, missing("person", pgx.ErrNoRows)
	} else if err != nil {
		return crewMember{}, err
	}
	return list[0], nil
}

func (p crewMember) rules() sim.CrewPerson {
	traits := p.Traits
	if p.Hidden != nil {
		traits = append(slices.Clip(traits), *p.Hidden)
	}
	return sim.CrewPerson{Wage: p.Wage, Traits: traits, Knows: p.Knows}
}

// known are the traits that the company knows about.
func (p crewMember) known() []TraitView {
	ids := p.Traits
	if p.Hidden != nil && p.Trips >= sim.NoticedAfter {
		ids = append(slices.Clip(ids), *p.Hidden)
	}
	list := []TraitView{}
	for _, id := range ids {
		list = append(list, TraitView{id, sim.CrewTraitByID(id).Text})
	}
	return list
}

func (p crewMember) duty(c sim.Clock) sim.CrewDuty {
	if p.FreeAt == nil {
		return sim.CrewDuty{}
	}
	return sim.CrewDuty{Worked: ms(p.WorkedMs), FreeAt: c.Game(*p.FreeAt)}
}

// CrewPlan is who goes along on a trip, as part of a plan.
type CrewPlan struct {
	Seats      []SeatPlan `json:"seats"`
	Saves      sim.Money  `json:"saves"`      // less than with hired people only
	OwnAt      *int64     `json:"ownAt"`      // from then on, all own people of this carrier can go. Null if they can now, or there are none.
	AtAnchorMs int64      `json:"atAnchorMs"` // how long a boat rests in the nights

	factors  sim.CrewFactors
	moves    time.Duration // of the game, as usual
	atAnchor bool
	adds     sim.Money // to the price of a trip, which has hired people in it already
}

// SeatPlan is a seat on a trip.
type SeatPlan struct {
	Seat       string    `json:"seat"`
	Role       string    `json:"role"`
	Member     *int64    `json:"member"`  // null for somebody who is hired
	Why        *string   `json:"why"`     // the own person of this seat cannot go: tired or coming
	ReadyAt    *int64    `json:"readyAt"` // and when that changes
	HoursMs    int64     `json:"hoursMs"` // of work, in real time
	Price      sim.Money `json:"price"`
	HiredPrice sim.Money `json:"hiredPrice"`
}

const (
	isTired  = "tired"
	isComing = "coming" // by train
)

// planCrew decides who goes along. That follows from the time of the departure, so a later one can have
// other people. How long a trip usually moves is in game time, without the habits of anybody.
func (g *Game) planCrew(ctx context.Context, q querier, l line, carrierID int64, departs time.Time, moves time.Duration, atAnchor bool) (*CrewPlan, error) {
	people, err := readCrew(ctx, q, `p.carrier_id = $1`, carrierID)
	if err != nil {
		return nil, err
	}
	rules, usual, at := l.kind.Crew(), g.rates().WagePerHour, g.clock.Game(departs)
	p := &CrewPlan{Seats: []SeatPlan{}, moves: moves, atAnchor: atAnchor}
	isNight := sim.IsNight(at)
	go_, own := map[string]sim.CrewPerson{}, time.Time{}
	canAll := true
	for _, s := range rules.Seats {
		role, _ := sim.CrewRoleByID(s.Role)
		usualPrice := role.Hired(rules.Hours(s, moves, false)) // that is in the price of every trip
		p.adds -= usualPrice
		if !s.Works(atAnchor) {
			continue
		}
		hours := rules.Hours(s, moves, atAnchor)
		v := SeatPlan{Seat: s.ID, Role: s.Role, HoursMs: g.clock.Real(hours).Milliseconds(), HiredPrice: role.Hired(hours)}
		v.Price = v.HiredPrice
		if i := slices.IndexFunc(people, func(x crewMember) bool { return *x.Seat == s.ID }); i >= 0 {
			x := people[i]
			var ready time.Time
			switch {
			case x.Ready.After(departs):
				v.Why, ready = new(isComing), x.Ready
			case !rules.CanWork(x.duty(g.clock), at, hours):
				v.Why, ready = new(isTired), x.FreeAt.Add(g.clock.Real(rules.Rest))
			default:
				v.Member, v.Price, go_[s.ID] = &x.ID, wholeEuros(x.rules().Pays(role, usual, hours, isNight)), x.rules()
			}
			if v.Why != nil {
				ready = ready.Add(time.Millisecond).Truncate(time.Millisecond)
				v.ReadyAt, canAll = milli(&ready), false
				if ready.After(own) {
					own = ready
				}
			}
		}
		p.adds += v.Price
		p.Seats = append(p.Seats, v)
	}
	if !canAll {
		p.OwnAt = milli(&own)
	}
	// Somebody who learns gets half of the wage, and does nothing that counts.
	if i := slices.IndexFunc(people, func(x crewMember) bool { return *x.Seat == sim.Pupil && !x.Ready.After(departs) }); i >= 0 {
		x := people[i]
		role, _ := sim.CrewRoleByID(x.Role)
		first := rules.Seats[slices.IndexFunc(rules.Seats, func(s sim.CrewSeat) bool { return s.Role == x.Role })]
		hours := rules.Hours(first, moves, atAnchor)
		v := SeatPlan{Seat: sim.Pupil, Role: x.Role, Member: &x.ID, HoursMs: g.clock.Real(hours).Milliseconds(), Price: wholeEuros(sim.CrewPerson{Wage: x.Wage}.Pays(role, usual, hours, false) / 2)}
		p.adds += v.Price
		p.Seats = append(p.Seats, v)
	}
	p.factors = rules.OfSeats(go_, atAnchor, isNight)
	return p, nil
}

func wholeEuros(m sim.Money) sim.Money { return (m + sim.Euro/2) / sim.Euro * sim.Euro }

// storeCrew notes who goes along on a trip that is planned now.
func (p *CrewPlan) store(ctx context.Context, tx pgx.Tx, tripID int64) error {
	for _, s := range p.Seats {
		if _, err := tx.Exec(ctx, `INSERT INTO carrier_trip_crew (trip_id, seat, member_id, price) VALUES ($1, $2, $3, $4)`, tripID, s.Seat, s.Member, int64(s.Price)); err != nil {
			return err
		}
	}
	return nil
}

// crewIsBack is for the own people on a trip that has ended, wherever that is. Their work counts with
// everything that has kept the trip on its way.
func (g *Game) crewIsBack(ctx context.Context, tx pgx.Tx, l line, t carrierTrip) error {
	rules := l.kind.Crew()
	people, err := readCrew(ctx, tx, `p.id IN (SELECT member_id FROM carrier_trip_crew WHERE trip_id = $1)`, t.id)
	if err != nil || len(people) == 0 {
		return err
	}
	moves := g.gameTime(t.arrives.Sub(t.departs) - t.unloads() - g.restsBetween(t, t.departs, t.arrives))
	var writes *crewMember
	kind := "arrived"
	for i, p := range people {
		worked := rules.At(p.duty(g.clock), g.clock.Game(t.departs))
		if s, ok := rules.Seat(*p.Seat); ok && rules.Most > 0 {
			worked += rules.Hours(s, moves, t.atAnchor)
		}
		lessons := p.Lessons
		if lessons != nil {
			role, _ := sim.CrewRoleByID(p.Role)
			if lessons = new(*lessons + 1); *lessons >= role.SchoolTrips {
				lessons, writes, kind = nil, &people[i], "licence"
			}
		}
		if _, err := tx.Exec(ctx, `UPDATE crew_member SET trips = trips + 1, worked_ms = $2, free_at = $3, lessons = $4, carrier_id = CASE WHEN $5 THEN NULL ELSE carrier_id END, seat = CASE WHEN $5 THEN NULL ELSE seat END,
				city_id = CASE WHEN $5 THEN $6 END WHERE id = $1`, p.ID, worked.Milliseconds(), t.arrives, lessons, p.Lessons != nil && lessons == nil, g.cityOfStop(l, t.ends())); err != nil {
			return err
		}
		if kind != "licence" && p.Trips == 0 && p.Lessons == nil {
			writes, kind = &people[i], "first"
		}
	}
	if writes == nil {
		if g.luck.IntN(arrivalsWritten) > 0 {
			return nil // not every time
		}
		writes = &people[g.luck.IntN(len(people))]
	}
	return g.writeFromLine(ctx, tx, t, *writes, kind, g.nearStop(l, t.ends()), t.arrives)
}

// factorsOnTrip is what the crew of a trip has changed on it.
func (g *Game) factorsOnTrip(ctx context.Context, q querier, l line, t carrierTrip) (sim.CrewFactors, error) {
	people, err := readCrew(ctx, q, `p.id IN (SELECT member_id FROM carrier_trip_crew WHERE trip_id = $1)`, t.id)
	if err != nil {
		return sim.CrewFactors{}, err
	}
	there := map[string]sim.CrewPerson{}
	for _, p := range people {
		there[*p.Seat] = p.rules()
	}
	return l.kind.Crew().OfSeats(there, t.atAnchor, sim.IsNight(g.clock.Game(t.departs))), nil
}

// arrivalsWritten: somebody writes about one of so many usual arrivals.
const arrivalsWritten = 4

// ends is the stop where a trip leads to, as far as anybody knows.
func (t carrierTrip) ends() string {
	if t.endsAt != nil {
		return *t.endsAt
	}
	return t.to
}

// cityOfStop is where people are who get out there. A small world can have an airport beside the line
// and not its city. Then they go on to the first stop.
func (g *Game) cityOfStop(l line, stop string) string {
	if l.alternate != nil && l.alternate.ID == stop {
		if g.atlas[l.alternate.City] != nil {
			return l.alternate.City
		}
		stop = l.stops[0]
	}
	return g.atlas.cityOf(stop)
}

func (g *Game) nearStop(l line, stop string) string {
	if t := g.atlas[g.cityOfStop(l, stop)]; t != nil {
		return t.name
	}
	return "the goal"
}

// SetCrew decides who sits in a seat of a carrier that stands still. The person comes by train, and
// leaves another carrier, where somebody is hired from then on. Null empties the seat. Asking for the
// person who is there already changes nothing.
func (g *Game) SetCrew(ctx context.Context, companyID, carrierID int64, seat string, member *int64, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "set crew", "carrier": carrierID, "seat": seat, "member": member}, func(tx pgx.Tx) (int64, error) {
		l, c, err := g.standingCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		s, ok := l.kind.Crew().Seat(seat)
		if !ok && seat != sim.Pupil {
			return 0, Invalid("this one has no such seat")
		}
		if member == nil {
			return 0, g.emptySeat(ctx, tx, l, c, seat)
		}
		p, err := oneOfCrew(ctx, tx, companyID, *member)
		if err != nil {
			return 0, err
		}
		switch {
		case p.Lessons != nil && seat != sim.Pupil:
			return 0, ErrPupil
		case p.Lessons == nil && seat == sim.Pupil:
			return 0, Invalid("this person has a licence already")
		case seat == sim.Pupil && !l.kind.Crew().Has(p.Role), seat != sim.Pupil && p.Role != s.Role:
			return 0, ErrNotForSeat
		case p.Carrier != nil && *p.Carrier == c.ID && *p.Seat == seat:
			return 0, nil
		}
		return 0, g.sitDown(ctx, tx, companyID, l, c, p, seat)
	})
	return err
}

// standingCarrier returns one whose crew can change. The caller has locked the lines.
func (g *Game) standingCarrier(ctx context.Context, tx pgx.Tx, companyID, id int64) (l line, c carrier, err error) {
	if c, err = readCarrier(ctx, tx, companyID, id); err != nil {
		return l, c, err
	}
	if l, err = g.lineFor(c.Line, c.Model); err != nil {
		return l, c, err
	}
	if _, err := openTripOf(ctx, tx, id); err == nil || c.Stop == nil {
		return l, c, ErrCrewOnTrip
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return l, c, err
	}
	return l, c, nil
}

func (g *Game) emptySeat(ctx context.Context, tx pgx.Tx, l line, c carrier, seat string) error {
	_, err := tx.Exec(ctx, `UPDATE crew_member SET carrier_id = NULL, seat = NULL, city_id = $3 WHERE carrier_id = $1 AND seat = $2`, c.ID, seat, g.cityOfStop(l, *c.Stop))
	return err
}

// sitDown brings somebody to a carrier. Whoever was in the seat waits in that city.
func (g *Game) sitDown(ctx context.Context, tx pgx.Tx, companyID int64, l line, c carrier, p crewMember, seat string) error {
	from := ""
	if p.Carrier != nil {
		other, x, err := g.standingCarrier(ctx, tx, companyID, *p.Carrier)
		if errors.Is(err, ErrCrewOnTrip) {
			return ErrCrewAway
		} else if err != nil {
			return err
		}
		from = g.cityOfStop(other, *x.Stop)
	} else if p.City != nil {
		from = *p.City
	}
	if err := g.emptySeat(ctx, tx, l, c, seat); err != nil {
		return err
	}
	ready := g.now()
	if p.Carrier == nil || *p.Carrier != c.ID { // otherwise it is only another seat
		ready = g.arrival(p.Ready, g.now(), from, g.cityOfStop(l, *c.Stop))
	} else if p.Ready.After(ready) {
		ready = p.Ready
	}
	_, err := tx.Exec(ctx, `UPDATE crew_member SET carrier_id = $2, seat = $3, city_id = NULL, ready_at = $4 WHERE id = $1`, p.ID, c.ID, seat, ready)
	return err
}

// writeFromLine lets somebody of the crew send a message.
func (g *Game) writeFromLine(ctx context.Context, tx pgx.Tx, t carrierTrip, p crewMember, kind, near string, at time.Time) error {
	words := kind
	switch kind {
	case "first", "licence":
		kind = "arrived"
	case lowWater:
		kind = "shallow"
	case string(sim.Fog), string(sim.Storm), sim.SnowClear, sim.BrokenPlane, sim.StaySeaStorm, sim.StayIcebreaker:
		kind = "hold"
	case "change", "night", "arrived":
	default:
		kind = "emergency"
	}
	_, err := tx.Exec(ctx, `INSERT INTO crew_message (company_id, carrier_id, trip_id, member_id, kind, at, text) VALUES ($1, $2, $3, $4, $5, $6, $7)`,
		t.companyID, t.carrierID, t.id, p.ID, kind, at, story.FromTheLine(g.luck, words, near))
	return err
}

// crewWrites is for something that happens on the way. Hired people do not write.
func (g *Game) crewWrites(ctx context.Context, tx pgx.Tx, l line, t carrierTrip, what string, at time.Time) error {
	people, err := readCrew(ctx, tx, `p.id IN (SELECT member_id FROM carrier_trip_crew WHERE trip_id = $1 AND seat <> $2)`, t.id, sim.Pupil)
	if err != nil {
		return err
	}
	// The one who is responsible. In the second half of its way, that is the other engine driver.
	order := []string{"captain", "skipper", "driver1", "firstOfficer", "skipper2", "driver2", "deckhand", "deckhand2", "master", "mate", "shipEngineer", "sailor", "sailor2"}
	way := l.behind(g.timeTable(l, t), t, at)
	if way >= 0.5 && l.kind.ID == sim.Train.ID {
		order = []string{"driver2", "driver1"}
	}
	if what == "change" {
		order = []string{"driver2"}
	}
	for _, seat := range order {
		if i := slices.IndexFunc(people, func(p crewMember) bool { return p.Seat != nil && *p.Seat == seat }); i >= 0 {
			place, _, _ := l.place(t, t.partAt(way))
			return g.writeFromLine(ctx, tx, t, people[i], what, g.townNear(place), at)
		}
	}
	return nil
}
