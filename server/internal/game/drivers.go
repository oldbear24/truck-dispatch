package game

import (
	"context"
	"errors"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

var (
	ErrNoDriver     = errors.New("nobody drives this vehicle, choose a driver first")
	ErrDriverBusy   = errors.New("this driver is on the road with another vehicle")
	ErrDriverStays  = errors.New("this driver belongs to the company and always stays")
	ErrManyDrivers  = errors.New("you have more drivers than vehicles already, so get another vehicle first")
	ErrStillWaiting = errors.New("people are already waiting in the yard, talk to them first")
	ErrApplicant    = errors.New("this person is not here any more")
)

// driverRules are the columns of driver d that the rules need. They have the
// secret, so nothing may ever show them to anybody.
const driverRules = `d.wage, array_remove(d.traits || d.hidden, NULL)`

const playerAge = 30 // nobody asks, and the page does not show it

// firstDriver adds one of the two people that every company has from the start:
// the player, or a helper. They cost the usual wage, and have no special habits.
func (g *Game) firstDriver(ctx context.Context, tx pgx.Tx, companyID int64, home string, isOwner bool) (int64, error) {
	name, face := story.NewPerson(g.rng, nil)
	age := 25 + g.rng.IntN(35)
	if isOwner {
		name, age = "You", playerAge
	}
	return g.addDriver(ctx, tx, companyID, person{name: name, age: age, face: face, home: home, wage: sim.Usual.Wage, traits: []string{}}, nil, isOwner, false)
}

// person is somebody who drives for a company, or would like to.
type person struct {
	name   string
	age    int
	face   int
	home   string // city
	wage   int    // see sim.Driver
	traits []string
	hidden *string // secret
}

// addDriver adds a rested driver, who waits in a city or gets into a vehicle at
// once.
func (g *Game) addDriver(ctx context.Context, tx pgx.Tx, companyID int64, p person, city *string, isOwner, canLeave bool) (id int64, err error) {
	rested := sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}
	err = tx.QueryRow(ctx, `INSERT INTO driver (company_id, name, age, face, home_city, city_id, wage, traits, hidden, is_owner, can_leave, hours, hours_at, ready_at)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $13) RETURNING id`,
		companyID, p.name, p.age, p.face, p.home, city, p.wage, p.traits, p.hidden, isOwner, canLeave, rested, g.now()).Scan(&id)
	return id, err
}

// getOut takes the driver out of a vehicle that is locked and stands in a city.
func getOut(ctx context.Context, tx pgx.Tx, truckID int64, w whereabouts) error {
	if w.driverID == nil {
		return nil
	}
	if _, err := tx.Exec(ctx, `UPDATE driver SET city_id = $2 WHERE id = $1`, *w.driverID, w.city); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE truck SET driver_id = NULL WHERE id = $1`, truckID)
	return err
}

// SetDriver decides who drives a vehicle that stands still. The driver comes by
// train from where they are, and leaves another vehicle without a driver if they
// were with one. Null takes the driver out. Asking for the driver who is there
// already changes nothing.
func (g *Game) SetDriver(ctx context.Context, companyID, truckID int64, driverID *int64) error {
	var changed []int64
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		if driverID == nil {
			w, err := g.changeable(ctx, tx, companyID, truckID)
			if err != nil || w.driverID == nil {
				return err
			}
			changed = append(changed, truckID)
			return getOut(ctx, tx, truckID, w)
		}
		// With the fleet locked, nobody else can change who drives what.
		var city string
		var ready time.Time
		var before *int64
		if err := tx.QueryRow(ctx, `SELECT coalesce(d.city_id, d.home_city), d.ready_at, (SELECT k.id FROM truck k WHERE k.driver_id = d.id)
			FROM driver d WHERE d.id = $1 AND d.company_id = $2 AND d.left_at IS NULL`, *driverID, companyID).Scan(&city, &ready, &before); err != nil {
			return missing("driver", err)
		}
		// Always in the same order, so that nobody waits for each other.
		vehicles := []int64{truckID}
		if before != nil && *before != truckID {
			vehicles = append(vehicles, *before)
		}
		slices.Sort(vehicles)
		at := map[int64]whereabouts{}
		for _, id := range vehicles {
			w, err := g.changeable(ctx, tx, companyID, id)
			if errors.Is(err, ErrBusy) && id != truckID {
				return ErrDriverBusy
			} else if err != nil {
				return err
			}
			at[id] = w
		}
		if before != nil && *before == truckID {
			return nil
		}
		for _, id := range vehicles {
			if err := getOut(ctx, tx, id, at[id]); err != nil {
				return err
			}
		}
		if before != nil {
			city = at[*before].city
		}
		changed = vehicles
		to := at[truckID].city
		ready = g.arrival(ready, g.now(), city, to)
		if _, err := tx.Exec(ctx, `UPDATE driver SET city_id = NULL, ready_at = $2 WHERE id = $1`, *driverID, ready); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE truck SET driver_id = $2 WHERE id = $1`, truckID, *driverID)
		return err
	})
	if err == nil {
		for _, id := range changed {
			g.OnNextChange(companyID, id)
		}
	}
	return err
}

// changeable locks a vehicle whose driver can be changed.
func (g *Game) changeable(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (whereabouts, error) {
	w, err := locate(ctx, tx, companyID, truckID)
	switch {
	case err != nil:
		return w, err
	case w.paused:
		return w, ErrPaused
	case w.onTrip:
		return w, ErrBusy
	case w.isShown:
		return w, ErrInMuseum
	}
	return w, nil
}

// arrival returns when a driver is in a city. Somebody who still sits in a train
// has to get off first, so changing again and again is never quicker.
func (g *Game) arrival(busyUntil, now time.Time, from, to string) time.Time {
	ride := g.clock.Real(sim.TrainRide(g.metersBetween(from, to)))
	if from != to && busyUntil.After(now) {
		return busyUntil.Add(ride).Truncate(time.Millisecond)
	}
	if ready := now.Add(ride).Truncate(time.Millisecond); ready.After(busyUntil) {
		return ready
	}
	return busyUntil
}

// metersBetween is the way between two cities as the crow flies, the same in both
// directions.
func (g *Game) metersBetween(a, b string) float64 {
	one, other := g.atlas[a], g.atlas[b]
	return (one.distance(other) + other.distance(one)) / 2 * 111_200
}

// Dismiss ends the work of a driver, who leaves a vehicle that stands still.
func (g *Game) Dismiss(ctx context.Context, companyID, driverID int64, key string) error {
	var vehicle *int64
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "dismiss", "driver": driverID}, func(tx pgx.Tx) (int64, error) {
		var canLeave bool
		if err := tx.QueryRow(ctx, `SELECT d.can_leave, (SELECT k.id FROM truck k WHERE k.driver_id = d.id)
			FROM driver d WHERE d.id = $1 AND d.company_id = $2 AND d.left_at IS NULL`, driverID, companyID).Scan(&canLeave, &vehicle); err != nil {
			return 0, missing("driver", err)
		}
		if !canLeave {
			return 0, ErrDriverStays
		}
		if vehicle != nil {
			w, err := g.changeable(ctx, tx, companyID, *vehicle)
			if errors.Is(err, ErrBusy) {
				return 0, ErrDriverBusy
			} else if err != nil {
				return 0, err
			}
			if err := getOut(ctx, tx, *vehicle, w); err != nil {
				return 0, err
			}
		}
		_, err := tx.Exec(ctx, `UPDATE driver SET left_at = $2 WHERE id = $1`, driverID, g.now())
		return 0, err
	})
	if err == nil && vehicle != nil {
		g.OnNextChange(companyID, *vehicle)
	}
	return err
}

// DriverView is somebody who drives for the company.
type DriverView struct {
	ID          int64       `json:"id"`
	Name        string      `json:"name"`
	Age         int         `json:"age"`
	Face        int         `json:"face"`
	HomeCity    string      `json:"homeCity"`
	IsOwner     bool        `json:"isOwner"`
	CanLeave    bool        `json:"canLeave"`
	WagePerHour sim.Money   `json:"wagePerHour"`
	VehicleID   *int64      `json:"vehicleId"`
	City        *string     `json:"city"`    // where somebody without a vehicle is, otherwise null
	ReadyAt     *int64      `json:"readyAt"` // when the driver is at the vehicle, null without one
	Trips       int         `json:"trips"`   // finished
	Traits      []TraitView `json:"traits"`  // that the company knows about
}

// TraitView is a habit of a driver.
type TraitView struct {
	ID   string `json:"id"`
	Text string `json:"text"`
}

// AdvertView says what a job advert costs, and why it is not possible now.
type AdvertView struct {
	Price    sim.Money `json:"price"`
	CanPlace bool      `json:"canPlace"`
	Why      *string   `json:"why"` // null if it is possible
}

// ApplicantView is somebody who answered a job advert. That everybody hides
// something is all that a player may know about it, so nothing here says so.
type ApplicantView struct {
	ID          int64     `json:"id"`
	Name        string    `json:"name"`
	Age         int       `json:"age"`
	Face        int       `json:"face"`
	HomeCity    string    `json:"homeCity"`
	WagePerHour sim.Money `json:"wagePerHour"`
	Words       string    `json:"words"`
}

// People are the drivers of a company, and those who would like to be one.
type People struct {
	Drivers         []DriverView    `json:"drivers"`
	Advert          AdvertView      `json:"advert"`
	Applicants      []ApplicantView `json:"applicants"`
	ApplicantsUntil *int64          `json:"applicantsUntil"` // when they go home, null if nobody waits
}

// People returns everybody who works for a company or waits for an answer.
func (g *Game) People(ctx context.Context, companyID int64) (People, error) {
	p := People{Applicants: []ApplicantView{}, Advert: AdvertView{Price: sim.AdvertPrice}}
	usual := g.rates().WagePerHour
	err := pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		// The hidden trait does not even leave the database before its time.
		rows, err := tx.Query(ctx, `SELECT d.id, d.name, d.age, d.face, d.home_city, d.is_owner, d.can_leave, d.wage, k.id, CASE WHEN k.id IS NULL THEN coalesce(d.city_id, d.home_city) END, d.ready_at, d.trips,
				CASE WHEN d.trips >= $2 THEN array_remove(d.traits || d.hidden, NULL) ELSE d.traits END
			FROM driver d LEFT JOIN truck k ON k.driver_id = d.id
			WHERE d.company_id = $1 AND d.left_at IS NULL ORDER BY d.is_owner DESC, d.id`, companyID, sim.NoticedAfter)
		if err != nil {
			return err
		}
		if p.Drivers, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (d DriverView, err error) {
			var wage int
			var ready time.Time
			var traits []string
			err = row.Scan(&d.ID, &d.Name, &d.Age, &d.Face, &d.HomeCity, &d.IsOwner, &d.CanLeave, &wage, &d.VehicleID, &d.City, &ready, &d.Trips, &traits)
			d.WagePerHour, d.Traits = sim.Driver{Wage: wage}.WagePerHour(usual), []TraitView{}
			if d.VehicleID != nil {
				d.ReadyAt = new(ready.UnixMilli())
			}
			for _, id := range traits {
				d.Traits = append(d.Traits, TraitView{id, sim.TraitByID(id).Text})
			}
			return d, err
		}); err != nil {
			return err
		}
		rows, err = tx.Query(ctx, `SELECT id, name, age, face, home_city, wage, words, until FROM applicant WHERE company_id = $1 AND until > $2 ORDER BY id`,
			companyID, g.now())
		if err != nil {
			return err
		}
		if p.Applicants, err = pgx.AppendRows(p.Applicants, rows, func(row pgx.CollectableRow) (a ApplicantView, err error) {
			var wage int
			var until time.Time
			err = row.Scan(&a.ID, &a.Name, &a.Age, &a.Face, &a.HomeCity, &wage, &a.Words, &until)
			a.WagePerHour = sim.Driver{Wage: wage}.WagePerHour(usual)
			p.ApplicantsUntil = new(until.UnixMilli())
			return a, err
		}); err != nil {
			return err
		}
		why := g.mayAdvertise(ctx, tx, companyID)
		if p.Advert.CanPlace = why == nil; why == nil {
			return nil
		}
		if !isAnswer(why) {
			return why
		}
		p.Advert.Why = new(why.Error())
		return nil
	})
	return p, err
}

func isAnswer(err error) bool {
	return errors.Is(err, ErrManyDrivers) || errors.Is(err, ErrStillWaiting) || errors.Is(err, ErrTooExpensive)
}

// mayAdvertise returns why a company cannot place a job advert now, or nothing.
func (g *Game) mayAdvertise(ctx context.Context, tx pgx.Tx, companyID int64) error {
	var waiting bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM applicant WHERE company_id = $1 AND until > $2)`, companyID, g.now()).Scan(&waiting); err != nil {
		return err
	}
	if waiting {
		return ErrStillWaiting
	}
	if err := hasSeat(ctx, tx, companyID); err != nil {
		return err
	}
	cash, err := balance(ctx, tx, companyID)
	if err == nil && cash < sim.AdvertPrice {
		return ErrTooExpensive
	}
	return err
}

// hasSeat reports whether a company may have one more driver. The limit counts
// only when somebody is hired. If a vehicle goes later, nobody has to go with it.
func hasSeat(ctx context.Context, tx pgx.Tx, companyID int64) error {
	var drivers, vehicles int
	if err := tx.QueryRow(ctx, `SELECT (SELECT count(*) FROM driver WHERE company_id = $1 AND left_at IS NULL),
		(SELECT count(*) FROM truck WHERE company_id = $1 AND gone_at IS NULL)`, companyID).Scan(&drivers, &vehicles); err != nil {
		return err
	}
	if drivers >= vehicles+sim.SpareDrivers {
		return ErrManyDrivers
	}
	return nil
}

// Advertise places a job advert. Some people come at once and wait for a while.
func (g *Game) Advertise(ctx context.Context, companyID int64, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "advert"}, func(tx pgx.Tx) (int64, error) {
		if err := g.mayAdvertise(ctx, tx, companyID); err != nil {
			return 0, err
		}
		if err := g.spend(ctx, tx, companyID, "advert", nil, entry{"adverts", -sim.AdvertPrice}); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM applicant WHERE company_id = $1`, companyID); err != nil { // who has gone home
			return 0, err
		}
		people, err := g.inviteApplicants(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		until := g.now().Add(g.clock.Real(sim.PatienceOfApplicants)).Truncate(time.Millisecond)
		for _, p := range people {
			if _, err := tx.Exec(ctx, `INSERT INTO applicant (company_id, name, age, face, home_city, wage, words, traits, hidden, until)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, companyID, p.name, p.age, p.face, p.home, p.wage, p.words, p.traits, p.hidden, until); err != nil {
				return 0, err
			}
		}
		return 0, nil
	})
	if err == nil {
		g.OnNextChange(companyID, 0) // the balance
	}
	return err
}

type applicant struct {
	person
	words string
}

// inviteApplicants invents the people who answer an advert. Their names are new
// in the company.
func (g *Game) inviteApplicants(ctx context.Context, tx pgx.Tx, companyID int64) ([]applicant, error) {
	rows, err := tx.Query(ctx, `SELECT name FROM driver WHERE company_id = $1 AND left_at IS NULL`, companyID)
	if err != nil {
		return nil, err
	}
	taken, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	var home string
	if err := tx.QueryRow(ctx, `SELECT home_city FROM company WHERE id = $1`, companyID).Scan(&home); err != nil {
		return nil, err
	}
	names := map[string]string{}
	rows, err = tx.Query(ctx, `SELECT id, name FROM city`)
	if err != nil {
		return nil, err
	}
	var id, name string
	if _, err := pgx.ForEachRow(rows, []any{&id, &name}, func() error { names[id] = name; return nil }); err != nil {
		return nil, err
	}
	var list []applicant
	var speakers []story.Speaker
	var homes []string
	for _, a := range sim.Interview(g.rng) {
		p := applicant{person: person{age: a.Age, wage: a.Wage, traits: a.Traits, hidden: &a.Hidden, home: g.homeOf(home, homes)}}
		homes = append(homes, p.home)
		p.name, p.face = story.NewPerson(g.rng, taken)
		taken = append(taken, p.name)
		list = append(list, p)
		speakers = append(speakers, story.Speaker{Tells: a.Traits, Age: a.Age, Home: names[p.home]})
	}
	for i, words := range story.Answers(g.rng, speakers) {
		list[i].words = words
	}
	return list, nil
}

// homeOf chooses where an applicant lives: often in or near the city of the
// company, and never where another one comes from.
func (g *Game) homeOf(company string, taken []string) string {
	near := append([]string{company}, g.atlas[company].others...)
	near = slices.DeleteFunc(near, func(city string) bool { return slices.Contains(taken, city) })
	return near[int(math.Pow(g.rng.Float64(), 2)*float64(len(near)))]
}

// Hire makes a driver of somebody who waits for an answer, and returns the id.
func (g *Game) Hire(ctx context.Context, companyID, applicantID int64, key string) (int64, error) {
	return g.once(ctx, companyID, key, map[string]any{"do": "hire", "applicant": applicantID}, func(tx pgx.Tx) (int64, error) {
		if err := hasSeat(ctx, tx, companyID); err != nil {
			return 0, err
		}
		var p person
		err := tx.QueryRow(ctx, `DELETE FROM applicant WHERE id = $1 AND company_id = $2 AND until > $3
			RETURNING name, age, face, home_city, wage, traits, hidden`, applicantID, companyID, g.now()).
			Scan(&p.name, &p.age, &p.face, &p.home, &p.wage, &p.traits, &p.hidden)
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, ErrApplicant
		} else if err != nil {
			return 0, err
		}
		return g.addDriver(ctx, tx, companyID, p, &p.home, false, true)
	})
}
