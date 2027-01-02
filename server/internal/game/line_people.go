package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// How a company finds its crews: adverts, and truck drivers who learn another job.

// lineOf returns the first line on which a job exists. The people work on all lines of that kind.
func (g *Game) lineOf(role string) (line, error) {
	for _, l := range g.openNow() {
		if l.kind.Crew().Has(role) {
			return l, nil
		}
	}
	return line{}, Invalid("nobody needs such a job here")
}

// mayGrow returns why a company cannot have one more person for a job, or nothing. As for trucks, one
// more than seats is fine, and the limit counts only when somebody comes.
func mayGrow(ctx context.Context, q querier, l line, companyID int64, role string) error {
	var people int
	var models []string
	if err := q.QueryRow(ctx, `SELECT (SELECT count(*) FROM crew_member WHERE company_id = $1 AND role = $2 AND left_at IS NULL), (SELECT coalesce(array_agg(model), '{}') FROM carrier WHERE company_id = $1 AND line = ANY ($3) AND gone_at IS NULL)`, companyID, role, l.sameKind()).Scan(&people, &models); err != nil {
		return err
	}
	seats := 0
	for _, m := range models {
		for _, s := range l.kind.With(m).Crew().Seats {
			if s.Role == role {
				seats++
			}
		}
	}
	if people >= seats+sim.SpareDrivers {
		return ErrManyCrew
	}
	return nil
}

func (g *Game) mayAdvertiseCrew(ctx context.Context, q querier, l line, companyID int64, role sim.CrewRole) error {
	var waiting bool
	if err := q.QueryRow(ctx, `SELECT EXISTS (SELECT FROM crew_applicant WHERE company_id = $1 AND role = $2 AND until > $3)`, companyID, role.ID, g.now()).Scan(&waiting); err != nil {
		return err
	}
	if waiting {
		return ErrCrewWaiting
	}
	if err := mayGrow(ctx, q, l, companyID, role.ID); err != nil {
		return err
	}
	cash, err := balance(ctx, q, companyID)
	if err == nil && cash < role.Advert {
		return ErrTooExpensive
	}
	return err
}

// AdvertiseCrew places an advert for a job. Some people come at once and wait for a while.
func (g *Game) AdvertiseCrew(ctx context.Context, companyID int64, role string, price sim.Money, key string) error {
	r, ok := sim.CrewRoleByID(role)
	if !ok {
		return Invalid("choose a job from the list")
	}
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "crew advert", "role": role, "price": price}, func(tx pgx.Tx) (int64, error) {
		l, err := g.lineOf(role)
		if err != nil {
			return 0, err
		}
		if price != r.Advert {
			return 0, ErrOtherPrice
		}
		if err := g.mayAdvertiseCrew(ctx, tx, l, companyID, r); err != nil {
			return 0, err
		}
		if err := g.spend(ctx, tx, companyID, "advert", nil, entry{"adverts", -price}); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM crew_applicant WHERE company_id = $1 AND (role = $2 OR until <= $3)`, companyID, role, g.now()); err != nil { // who has gone home
			return 0, err
		}
		return 0, g.inviteCrew(ctx, tx, l, companyID, r)
	})
	return err
}

// crewThing is what people call their place of work.
var crewThing = map[string]string{"train": "train", "plane": "plane", "boat": "boat", "ship": "ship"}

func (g *Game) inviteCrew(ctx context.Context, tx pgx.Tx, l line, companyID int64, r sim.CrewRole) error {
	rows, err := tx.Query(ctx, `SELECT name FROM crew_member WHERE company_id = $1 AND left_at IS NULL UNION SELECT name FROM crew_applicant WHERE company_id = $1 UNION SELECT name FROM driver WHERE company_id = $1 AND left_at IS NULL ORDER BY name`, companyID)
	if err != nil {
		return err
	}
	taken, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	until := g.now().Add(g.clock.Real(sim.PatienceOfApplicants)).Truncate(time.Millisecond)
	// They live near one of the ends of a line where the company has a carrier, or of the first one.
	if rows, err = tx.Query(ctx, `SELECT DISTINCT line FROM carrier WHERE company_id = $1 AND line = ANY ($2) AND gone_at IS NULL`, companyID, l.sameKind()); err != nil {
		return err
	}
	has, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return err
	}
	var near []string
	for _, x := range g.openNow() {
		if x.id != l.id && len(has) == 0 || len(has) > 0 && !slices.Contains(has, x.id) {
			continue
		}
		for _, stop := range x.stops {
			city := g.atlas.cityOf(stop)
			near = append(near, city)
			near = append(near, g.othersOf(city)[:min(len(g.othersOf(city)), 3)]...)
		}
	}
	slices.Sort(near)
	near = slices.Compact(near)
	list := sim.CrewInterview(g.luck, r)
	people, speakers := make([]person, len(list)), make([]story.Speaker, len(list))
	for i, a := range list {
		p := person{age: a.Age, wage: a.Wage, traits: a.Traits, hidden: &a.Hidden}
		k := g.luck.IntN(len(near))
		if p.home = near[k]; len(near) > 1 {
			near = slices.Delete(near, k, k+1)
		}
		p.name, p.face = story.NewPerson(g.luck, taken)
		taken = append(taken, p.name)
		people[i], speakers[i] = p, story.Speaker{Tells: a.Traits, Age: a.Age, Home: g.atlas[p.home].name}
	}
	for i, words := range story.CrewAnswers(g.luck, speakers, crewThing[l.kind.ID]) {
		p := people[i]
		if _, err := tx.Exec(ctx, `INSERT INTO crew_applicant (company_id, role, name, age, face, home_city, wage, words, traits, hidden, until) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
			companyID, r.ID, p.name, p.age, p.face, p.home, p.wage, words, p.traits, p.hidden, until); err != nil {
			return err
		}
	}
	return nil
}

// HireCrew gives a job to somebody who waits for an answer, and returns the id.
func (g *Game) HireCrew(ctx context.Context, companyID, applicantID int64, key string) (int64, error) {
	return g.onLines(ctx, companyID, key, map[string]any{"do": "hire crew", "applicant": applicantID}, func(tx pgx.Tx) (id int64, err error) {
		var role string
		if err := tx.QueryRow(ctx, `SELECT role FROM crew_applicant WHERE id = $1 AND company_id = $2 AND until > $3`, applicantID, companyID, g.now()).Scan(&role); errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrApplicant
		} else if err != nil {
			return 0, err
		}
		l, err := g.lineOf(role)
		if err != nil {
			return 0, err
		}
		if err := mayGrow(ctx, tx, l, companyID, role); err != nil {
			return 0, err
		}
		err = tx.QueryRow(ctx, `WITH a AS (DELETE FROM crew_applicant WHERE id = $1 RETURNING *)
			INSERT INTO crew_member (company_id, role, name, age, face, home_city, wage, traits, hidden, city_id, ready_at)
			SELECT company_id, role, name, age, face, home_city, wage, traits, hidden, home_city, $2 FROM a RETURNING id`, applicantID, g.now()).Scan(&id)
		return id, err
	})
}

// DismissCrew ends the work of somebody whose carrier stands still. Somebody who was a truck driver goes
// back to the trucks, and keeps the licence.
func (g *Game) DismissCrew(ctx context.Context, companyID, memberID int64, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "dismiss crew", "member": memberID}, func(tx pgx.Tx) (int64, error) {
		p, err := oneOfCrew(ctx, tx, companyID, memberID)
		if err != nil {
			return 0, err
		}
		var city string
		if p.City != nil {
			city = *p.City
		}
		if p.Carrier != nil {
			l, c, err := g.standingCarrier(ctx, tx, companyID, *p.Carrier)
			if errors.Is(err, ErrCrewOnTrip) {
				return 0, ErrCrewAway
			} else if err != nil {
				return 0, err
			}
			city = g.cityOfStop(l, *c.Stop)
		}
		if p.WasDriver != nil {
			if err := hasSeat(ctx, tx, companyID); err != nil {
				return 0, err
			}
			if _, err := tx.Exec(ctx, `UPDATE driver SET left_at = NULL, city_id = $2, ready_at = $3 WHERE id = $1`, *p.WasDriver, city, g.now()); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE crew_member SET left_at = $2, carrier_id = NULL, seat = NULL, city_id = $3 WHERE id = $1`, p.ID, g.now(), city)
		return 0, err
	})
	return err
}

// Learn sends a truck driver to school for a job on a carrier, where the lessons are the next trips.
// Somebody with the licence goes back to that job at once, and for nothing. It returns the new id.
func (g *Game) Learn(ctx context.Context, companyID, driverID int64, role string, carrierID int64, price sim.Money, key string) (id int64, err error) {
	if !g.HasLines() {
		return 0, ErrNotFound
	}
	r, ok := sim.CrewRoleByID(role)
	if !ok || r.SchoolTrips == 0 {
		return 0, Invalid("a truck driver cannot learn this job")
	}
	var vehicle *int64
	id, err = g.once(ctx, companyID, key, map[string]any{"do": "learn", "driver": driverID, "role": role, "carrier": carrierID, "price": price}, func(tx pgx.Tx) (id int64, err error) {
		// Everything about the truck first, because of the order of the locks.
		var canLeave bool
		var p person
		var city string
		if err := tx.QueryRow(ctx, `SELECT d.can_leave, d.name, d.age, d.face, d.home_city, d.wage, d.traits, CASE WHEN d.hidden IS NULL THEN NULL ELSE d.hidden END, coalesce(d.city_id, d.home_city), (SELECT k.id FROM truck k WHERE k.driver_id = d.id)
			FROM driver d WHERE d.id = $1 AND d.company_id = $2 AND d.left_at IS NULL`, driverID, companyID).Scan(&canLeave, &p.name, &p.age, &p.face, &p.home, &p.wage, &p.traits, &p.hidden, &city, &vehicle); err != nil {
			return 0, missing("driver", err)
		}
		if !canLeave {
			return 0, ErrStaysTruck
		}
		if vehicle != nil {
			w, err := g.changeable(ctx, tx, companyID, *vehicle)
			if errors.Is(err, ErrBusy) {
				return 0, ErrDriverBusy
			} else if err != nil {
				return 0, err
			}
			city = w.city
			if err := getOut(ctx, tx, *vehicle, w); err != nil {
				return 0, err
			}
		}
		if err := lockLines(ctx, tx, companyID); err != nil {
			return 0, err
		}
		l, err := g.lineOf(role)
		if err != nil {
			return 0, err
		}
		if err := mayGrow(ctx, tx, l, companyID, role); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE driver SET left_at = $2 WHERE id = $1`, driverID, g.now()); err != nil {
			return 0, err
		}
		var lessons *int
		err = tx.QueryRow(ctx, `UPDATE crew_member SET left_at = NULL, city_id = $3, ready_at = $4, free_at = NULL, worked_ms = 0 WHERE was_driver = $1 AND role = $2 RETURNING id, lessons`, driverID, role, city, g.now()).Scan(&id, &lessons)
		fee := r.School
		if err == nil {
			fee = 0 // also for somebody who has stopped in the middle
		} else if errors.Is(err, pgx.ErrNoRows) {
			lessons = new(0)
			traits, hidden := sim.Driver{Traits: p.traits}.Learns(p.hidden)
			err = tx.QueryRow(ctx, `INSERT INTO crew_member (company_id, role, name, age, face, home_city, wage, traits, hidden, city_id, ready_at, lessons, was_driver)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 0, $12) RETURNING id`, companyID, role, p.name, p.age, p.face, p.home, p.wage, traits, hidden, city, g.now(), driverID).Scan(&id)
		}
		if err != nil {
			return 0, err
		}
		if price != fee {
			return 0, ErrOtherPrice
		}
		if fee > 0 {
			if err := g.spendOn(ctx, tx, companyID, "school", about{what: fmt.Sprintf("%s: %s", p.name, role)}, entry{"lines", -fee}); err != nil {
				return 0, err
			}
		}
		if lessons == nil {
			return id, nil
		}
		at, c, err := g.standingCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		if at.id != l.id {
			return 0, ErrNotForSeat
		}
		pupil, err := oneOfCrew(ctx, tx, companyID, id)
		if err != nil {
			return 0, err
		}
		return id, g.sitDown(ctx, tx, companyID, l, c, pupil, sim.Pupil)
	})
	if err == nil {
		if vehicle != nil {
			g.OnNextChange(companyID, *vehicle)
		}
		g.tellLines(companyID)
	}
	return id, err
}

// ReadCrewMessages notes that the player has seen all messages up to one.
func (g *Game) ReadCrewMessages(ctx context.Context, companyID, upTo int64) error {
	if !g.HasLines() {
		return ErrNotFound
	}
	tag, err := g.db.Exec(ctx, `UPDATE crew_message SET read_at = $3 WHERE company_id = $1 AND id <= $2 AND read_at IS NULL`, companyID, upTo, g.now())
	if err == nil && tag.RowsAffected() > 0 {
		g.tellLines(companyID)
	}
	return err
}

// CrewView is everybody who works on the lines for a company, or would like to.
type CrewView struct {
	Members    []CrewMemberView    `json:"members"`
	Applicants []CrewApplicantView `json:"applicants"`
	Messages   []CrewMessageView   `json:"messages"`
	Adverts    []CrewAdvertView    `json:"adverts"`
	School     []SchoolView        `json:"school"`
}

type CrewMemberView struct {
	ID          int64       `json:"id"`
	Name        string      `json:"name"`
	Age         int         `json:"age"`
	Face        int         `json:"face"`
	HomeCity    string      `json:"homeCity"`
	Role        string      `json:"role"`
	WagePerHour sim.Money   `json:"wagePerHour"`
	Carrier     *int64      `json:"carrier"`
	Seat        *string     `json:"seat"`
	City        *string     `json:"city"`
	ReadyAt     *int64      `json:"readyAt"`
	RestedAt    *int64      `json:"restedAt"`
	Trips       int         `json:"trips"`
	Knows       int         `json:"knows"`
	Traits      []TraitView `json:"traits"`
	Lessons     *Lessons    `json:"lessons"`
	WasDriver   *int64      `json:"wasDriver"`
}

type Lessons struct {
	Done int `json:"done"`
	Of   int `json:"of"`
}

type CrewApplicantView struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	Age         int       `json:"age"`
	Face        int       `json:"face"`
	HomeCity    string    `json:"homeCity"`
	Role        string    `json:"role"`
	WagePerHour sim.Money `json:"wagePerHour"`
	Words       string    `json:"words"`
	Until       int64     `json:"until"`
}

type CrewMessageView struct {
	ID      int64  `json:"id"`
	At      int64  `json:"at"`
	Carrier int64  `json:"carrier"`
	Member  int64  `json:"member"`
	Name    string `json:"name"`
	Face    int    `json:"face"`
	Age     int    `json:"age"`
	Role    string `json:"role"`
	Kind    string `json:"kind"`
	Text    string `json:"text"`
	IsRead  bool   `json:"isRead"`
}

type CrewAdvertView struct {
	Role     string    `json:"role"`
	Line     string    `json:"line"`
	Price    sim.Money `json:"price"`
	CanPlace bool      `json:"canPlace"`
	Why      *string   `json:"why"`
}

// SchoolView is a job that truck drivers can learn.
type SchoolView struct {
	Role     string    `json:"role"`
	Line     string    `json:"line"`
	Price    sim.Money `json:"price"`
	Trips    int       `json:"trips"`
	Why      *string   `json:"why"`
	Licensed []int64   `json:"licensed"` // truck drivers who have begun or finished it already. They pay nothing.
}

const crewMessagesShown = 50

// Crew returns all of them. The hidden trait stays here until its time.
func (g *Game) Crew(ctx context.Context, companyID int64) (v CrewView, err error) {
	if !g.HasLines() {
		return v, ErrNotFound
	}
	v = CrewView{Members: []CrewMemberView{}, Applicants: []CrewApplicantView{}, Messages: []CrewMessageView{}, Adverts: []CrewAdvertView{}, School: []SchoolView{}}
	usual := g.rates().WagePerHour
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		people, err := readCrew(ctx, tx, `p.company_id = $1 AND p.left_at IS NULL`, companyID)
		if err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT id, line FROM carrier WHERE company_id = $1 AND gone_at IS NULL`, companyID)
		if err != nil {
			return err
		}
		lineOfCarrier := map[int64]string{}
		var id int64
		var on string
		if _, err := pgx.ForEachRow(rows, []any{&id, &on}, func() error { lineOfCarrier[id] = on; return nil }); err != nil {
			return err
		}
		now := g.now()
		for _, p := range people {
			r, _ := sim.CrewRoleByID(p.Role)
			m := CrewMemberView{ID: p.ID, Name: p.Name, Age: p.Age, Face: p.Face, HomeCity: p.Home, Role: p.Role, WagePerHour: r.WagePerHour(usual, p.Wage), Carrier: p.Carrier, Seat: p.Seat, City: p.City,
				Trips: p.Trips, Knows: p.Knows, Traits: p.known(), WasDriver: p.WasDriver}
			if p.Ready.After(now) {
				m.ReadyAt = milli(&p.Ready)
			}
			if l, err := g.lineOf(p.Role); err == nil {
				if p.Carrier != nil {
					if x, err := g.line(lineOfCarrier[*p.Carrier]); err == nil {
						l = x
					}
				}
				// Too tired for a usual trip.
				rules := l.kind.Crew()
				if hours := g.usualHours(l, p.Role); rules.Most > 0 && !rules.CanWork(p.duty(g.clock), g.clock.Game(now), hours) {
					m.RestedAt = new(p.FreeAt.Add(g.clock.Real(rules.Rest)).UnixMilli())
				}
			}
			if p.Lessons != nil {
				m.Lessons = &Lessons{*p.Lessons, r.SchoolTrips}
			}
			v.Members = append(v.Members, m)
		}
		rows, err = tx.Query(ctx, `SELECT id, name, age, face, home_city, role, wage, words, until FROM crew_applicant WHERE company_id = $1 AND until > $2 ORDER BY id`, companyID, now)
		if err != nil {
			return err
		}
		if v.Applicants, err = pgx.AppendRows(v.Applicants, rows, func(row pgx.CollectableRow) (a CrewApplicantView, err error) {
			var wage int
			var until time.Time
			err = row.Scan(&a.ID, &a.Name, &a.Age, &a.Face, &a.HomeCity, &a.Role, &wage, &a.Words, &until)
			r, _ := sim.CrewRoleByID(a.Role)
			a.WagePerHour, a.Until = r.WagePerHour(usual, wage), until.UnixMilli()
			return a, err
		}); err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `SELECT m.id, m.at, m.carrier_id, p.id, p.name, p.face, p.age, p.role, m.kind, m.text, m.read_at IS NOT NULL
			FROM crew_message m JOIN crew_member p ON p.id = m.member_id WHERE m.company_id = $1 ORDER BY m.id DESC LIMIT $2`, companyID, crewMessagesShown)
		if err != nil {
			return err
		}
		if v.Messages, err = pgx.AppendRows(v.Messages, rows, func(row pgx.CollectableRow) (m CrewMessageView, err error) {
			var at time.Time
			err = row.Scan(&m.ID, &at, &m.Carrier, &m.Member, &m.Name, &m.Face, &m.Age, &m.Role, &m.Kind, &m.Text, &m.IsRead)
			m.At = at.UnixMilli()
			return m, err
		}); err != nil {
			return err
		}
		for _, r := range sim.CrewRoles {
			l, err := g.lineOf(r.ID)
			if err != nil {
				continue // this world has no such line
			}
			a := CrewAdvertView{Role: r.ID, Line: l.id, Price: r.Advert}
			why := g.mayAdvertiseCrew(ctx, tx, l, companyID, r)
			if a.CanPlace = why == nil; why != nil {
				if !errors.Is(why, ErrCrewWaiting) && !errors.Is(why, ErrManyCrew) && !errors.Is(why, ErrTooExpensive) {
					return why
				}
				a.Why = new(why.Error())
			}
			v.Adverts = append(v.Adverts, a)
			if r.SchoolTrips == 0 {
				continue
			}
			s := SchoolView{Role: r.ID, Line: l.id, Price: r.School, Trips: r.SchoolTrips}
			if why := mayGrow(ctx, tx, l, companyID, r.ID); errors.Is(why, ErrManyCrew) {
				s.Why = new(why.Error())
			} else if why != nil {
				return why
			}
			if err := tx.QueryRow(ctx, `SELECT coalesce(array_agg(was_driver ORDER BY was_driver), '{}') FROM crew_member WHERE company_id = $1 AND role = $2 AND was_driver IS NOT NULL AND left_at IS NOT NULL`, companyID, r.ID).Scan(&s.Licensed); err != nil {
				return err
			}
			v.School = append(v.School, s)
		}
		return nil
	})
	return v, err
}

// usualHours is about how long somebody works on a trip.
func (g *Game) usualHours(l line, role string) time.Duration {
	rules, m := l.kind.Crew(), l.kind.Usual()
	moves := time.Duration(float64(l.way.Meters) / 1000 / float64(m.Fast+m.Slow) * 2 * float64(time.Hour))
	if l.kind.Air != nil {
		moves = l.kind.Air.Flight(float64(l.way.Meters))
	}
	for _, s := range rules.Seats {
		if s.Role == role {
			return rules.Hours(s, moves, false)
		}
	}
	return 0
}

// SeatView is a seat on a carrier.
type SeatView struct {
	Seat   string `json:"seat"`
	Role   string `json:"role"`
	Member *int64 `json:"member"` // null for hired people
}

func (g *Game) seatsOf(ctx context.Context, q querier, l line, carrierID int64) ([]SeatView, error) {
	people, err := readCrew(ctx, q, `p.carrier_id = $1`, carrierID)
	if err != nil {
		return nil, err
	}
	list := []SeatView{}
	for _, s := range l.kind.Crew().Seats {
		v := SeatView{Seat: s.ID, Role: s.Role}
		if i := slices.IndexFunc(people, func(p crewMember) bool { return *p.Seat == s.ID }); i >= 0 {
			v.Member = &people[i].ID
		}
		list = append(list, v)
	}
	if i := slices.IndexFunc(people, func(p crewMember) bool { return *p.Seat == sim.Pupil }); i >= 0 {
		list = append(list, SeatView{sim.Pupil, people[i].Role, &people[i].ID})
	}
	return list, nil
}

// TripSeatView is somebody on a trip.
type TripSeatView struct {
	Seat   string  `json:"seat"`
	Role   string  `json:"role"`
	Member *int64  `json:"member"`
	Name   *string `json:"name"` // null for hired people, as everything after it
	Face   *int    `json:"face"`
	Age    *int    `json:"age"`
}

// crewOnTrip has one entry for each seat. Trips from before have hired people only.
func (g *Game) crewOnTrip(ctx context.Context, q querier, l line, t carrierTrip) ([]TripSeatView, error) {
	rows, err := q.Query(ctx, `SELECT x.seat, coalesce(p.role, ''), p.id, p.name, p.face, p.age FROM carrier_trip_crew x LEFT JOIN crew_member p ON p.id = x.member_id WHERE x.trip_id = $1`, t.id)
	if err != nil {
		return nil, err
	}
	stored, err := pgx.CollectRows(rows, pgx.RowToStructByPos[TripSeatView])
	if err != nil {
		return nil, err
	}
	list := []TripSeatView{}
	for _, s := range append(slices.Clone(l.kind.Crew().Seats), sim.CrewSeat{ID: sim.Pupil}) {
		i := slices.IndexFunc(stored, func(v TripSeatView) bool { return v.Seat == s.ID })
		switch {
		case i >= 0 && stored[i].Member != nil:
			list = append(list, stored[i])
		case s.ID != sim.Pupil && s.Works(t.atAnchor):
			list = append(list, TripSeatView{Seat: s.ID, Role: s.Role})
		}
	}
	return list, nil
}
