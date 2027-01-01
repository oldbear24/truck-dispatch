package game

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

// The small jobs of the owner with his own car. Three of them wait where the car stands, and follow from the time and the
// place, so nobody makes them while nobody is there. Somebody can also look at a used truck himself, which tells what the
// mechanic would tell, or at a place for a yard.

var (
	ErrCarJobGone = errors.New("this job is gone, look at the list again")
	ErrHasCarJob  = errors.New("you have a small job already, finish it or give it up")
)

const (
	carPapers = "papers"
	carPart   = "part"
	carDriver = "driver" // a new one of a customer, who waits at the station
	carTruck  = "truck"
	carLand   = "land"

	jobToStart = "toStart"
	jobToGoal  = "toGoal"
	jobDone    = "done"
	jobGone    = "gone" // somebody has bought the truck before the owner was there

	carAdFar   = 300_000 // metres to a used truck that is worth a look
	landDays   = 30      // game days that count for what a site tells
	landTellKm = 50
)

// CarJob is one that waits, or that somebody has taken.
type CarJob struct {
	ID    string    `json:"id"`
	Kind  string    `json:"kind"`
	State string    `json:"state"` // "open", "toStart", "toGoal", "done" or "gone"
	From  *CarPlace `json:"from"`  // null if it has only a goal
	To    CarPlace  `json:"to"`
	Pays  sim.Money `json:"pays"`
	Until *int64    `json:"until"` // somebody can take it, and a used truck can be looked at. Null if nothing ends.
	Ad    *int64    `json:"ad"`    // the used truck. What the owner has seen stands there.
	Site  *string   `json:"site"`  // for a yard
	Tells []string  `json:"tells"` // about a site, afterwards
}

// carJobs are those that wait for a car that stands at a place.
func (g *Game) carJobs(ctx context.Context, q querier, companyID int64, at CarPlace) ([]CarJob, error) {
	list := []CarJob{}
	city, err := g.carCity(at.position())
	if errors.Is(err, ErrBorder) || errors.Is(err, errOffTheMap) {
		return list, nil
	} else if err != nil {
		return nil, err
	}
	now := g.now()
	day := g.clock.Day(now)
	stay := g.clock.Real(sim.CarJobsStay)
	part := int64(now.Sub(g.clock.DayStart(day)) / stay)
	until := g.clock.DayStart(day).Add(time.Duration(part+1) * stay).UnixMilli()
	round := int64(day)*100 + part
	for n, kind := range []string{carPapers, carPart, carDriver} {
		if j := g.paidJob(companyID, round, int64(n), kind, city); j != nil {
			j.Until = &until
			list = append(list, *j)
		}
	}
	land, err := g.landJob(ctx, q, companyID, int64(day), at)
	if err != nil {
		return nil, err
	}
	if land != nil {
		land.Until = new(g.clock.DayStart(day + 1).UnixMilli())
		list = append(list, *land)
	}
	rows, err := q.Query(ctx, `SELECT a.id, a.city_id, a.ends_at FROM used_ad a WHERE a.truck_id IS NULL AND a.starts_at <= $2 AND a.ends_at > $2
		AND NOT EXISTS (SELECT FROM used_talk t WHERE t.ad_id = a.id AND t.company_id = $1 AND (t.checked_at IS NOT NULL OR t.state = 'over')) ORDER BY a.id DESC`, companyID, now)
	if err != nil {
		return nil, err
	}
	var ad int64
	var where string
	var ends time.Time
	if _, err := pgx.ForEachRow(rows, []any{&ad, &where, &ends}, func() error {
		t := g.atlas[where]
		if t == nil || len(t.places) == 0 || g.isBehind(where) {
			return nil
		}
		p := t.places[g.carLuck(ad).IntN(len(t.places))]
		if asTheCrowFlies(at.position(), p.position()) <= carAdFar {
			list = append(list, CarJob{ID: fmt.Sprintf("%s-%d", carTruck, ad), Kind: carTruck, To: carPlaceOf(p), Until: new(ends.UnixMilli()), Ad: new(ad)})
		}
		return nil
	}); err != nil {
		return nil, err
	}
	rows, err = q.Query(ctx, `SELECT offer FROM car_job WHERE company_id = $1`, companyID)
	if err != nil {
		return nil, err
	}
	taken, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	list = slices.DeleteFunc(list, func(j CarJob) bool { return slices.Contains(taken, j.ID) })
	for i := range list {
		list[i].State = "open"
	}
	return list, nil
}

func carPlaceOf(p Place) CarPlace { return CarPlace{p.Lon, p.Lat, p.Name} }

// paidJob leads from a place in a city to one in the land around it. It is nil if there is none.
func (g *Game) paidJob(companyID, round, n int64, kind, city string) *CarJob {
	suits := func(p Place, kinds ...sim.PlaceKind) bool { return slices.Contains(kinds, p.Kind) }
	starts := slices.DeleteFunc(slices.Clone(g.atlas[city].places), func(p Place) bool {
		switch kind {
		case carDriver:
			return !suits(p, sim.Rail)
		case carPart:
			return !suits(p, sim.Industrial, sim.Warehouse)
		}
		return !suits(p, sim.Port, sim.Rail, sim.Industrial, sim.Warehouse, sim.Market)
	})
	if len(starts) == 0 {
		return nil
	}
	luck := int64(slices.Index(slices.Sorted(maps.Keys(g.atlas)), city))
	rng := g.carLuck(companyID, round, n, luck)
	from := starts[rng.IntN(len(starts))]
	var goals []Place
	for _, other := range slices.Sorted(maps.Keys(g.atlas)) {
		if g.isBehind(other) {
			continue
		}
		for _, p := range g.atlas[other].places {
			if far := asTheCrowFlies(from.position(), p.position()); far >= sim.CarJobNear && far <= sim.CarJobFar && suits(p, sim.Port, sim.Industrial, sim.Warehouse, sim.Market, sim.Town) {
				goals = append(goals, p)
			}
		}
	}
	if len(goals) == 0 {
		return nil
	}
	to := goals[rng.IntN(len(goals))]
	return &CarJob{ID: fmt.Sprintf("%s-%d-%s", kind, round, city), Kind: kind, From: new(carPlaceOf(from)), To: carPlaceOf(to), Pays: sim.CarJobPay(rng, asTheCrowFlies(from.position(), to.position()))}
}

// landJob is a free place for a yard in a city not far away in which the company has none, another one every day.
func (g *Game) landJob(ctx context.Context, q querier, companyID, day int64, at CarPlace) (*CarJob, error) {
	rows, err := q.Query(ctx, `SELECT DISTINCT city_id FROM yard WHERE company_id = $1 AND left_at IS NULL`, companyID)
	if err != nil {
		return nil, err
	}
	own, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	rows, err = q.Query(ctx, `SELECT site_id FROM yard WHERE left_at IS NULL AND site_id IS NOT NULL`)
	if err != nil {
		return nil, err
	}
	taken, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return nil, err
	}
	list := slices.DeleteFunc(sites.All(), func(s sites.Site) bool {
		far := asTheCrowFlies(at.position(), routing.LonLat{Lon: s.Lon, Lat: s.Lat})
		return g.atlas[s.City] == nil || g.isBehind(s.City) || far < sim.CarSees || far > sim.CarJobFar || slices.Contains(own, s.City) || slices.Contains(taken, s.ID)
	})
	if len(list) == 0 {
		return nil, nil
	}
	s := list[g.carLuck(companyID, day, -1).IntN(len(list))]
	return &CarJob{ID: fmt.Sprintf("%s-%d-%s", carLand, day, s.ID), Kind: carLand, To: CarPlace{s.Lon, s.Lat, s.Name}, Site: &s.ID}, nil
}

const carJobColumns = `j.offer, j.kind, j.state, j.from_at, j.to_at, j.pays, CASE WHEN j.ended_at IS NULL THEN a.ends_at END, j.ad_id, j.site, j.tells`

func scanCarJob(row pgx.CollectableRow) (*CarJob, error) {
	var j CarJob
	var until *time.Time
	err := row.Scan(&j.ID, &j.Kind, &j.State, &j.From, &j.To, &j.Pays, &until, &j.Ad, &j.Site, &j.Tells)
	if until != nil {
		j.Until = new(until.UnixMilli())
	}
	return &j, err
}

// carJobNow returns the job that somebody has taken, and the last one that has ended.
func (g *Game) carJobNow(ctx context.Context, companyID int64) (now, last *CarJob, err error) {
	for _, x := range []struct {
		where string
		to    **CarJob
	}{{`j.ended_at IS NULL`, &now}, {`j.ended_at > $2`, &last}} {
		rows, err := g.db.Query(ctx, `SELECT `+carJobColumns+` FROM car_job j LEFT JOIN used_ad a ON a.id = j.ad_id WHERE j.company_id = $1 AND $2::timestamptz IS NOT NULL AND `+x.where+` ORDER BY j.ended_at DESC, j.id DESC LIMIT 1`,
			companyID, g.now().Add(-g.clock.Real(24*time.Hour)))
		if err != nil {
			return nil, nil, err
		}
		if *x.to, err = pgx.CollectExactlyOneRow(rows, scanCarJob); errors.Is(err, pgx.ErrNoRows) {
			*x.to = nil
		} else if err != nil {
			return nil, nil, err
		}
	}
	return now, last, nil
}

// TakeCarJob takes one that waits where the car stands.
func (g *Game) TakeCarJob(ctx context.Context, companyID int64, id, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "take car job", "job": id}, func(tx pgx.Tx) (int64, error) {
		c, err := g.readCar(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		if c.At == nil {
			return 0, ErrCarDrives
		}
		var isBusy bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM car_job WHERE company_id = $1 AND ended_at IS NULL)`, companyID).Scan(&isBusy); err != nil {
			return 0, err
		}
		if isBusy {
			return 0, ErrHasCarJob
		}
		list, err := g.carJobs(ctx, tx, companyID, *c.At)
		if err != nil {
			return 0, err
		}
		i := slices.IndexFunc(list, func(j CarJob) bool { return j.ID == id })
		if i < 0 {
			return 0, ErrCarJobGone
		}
		j, now := list[i], g.now()
		j.State = jobToGoal
		if j.From != nil {
			j.State = jobToStart
		}
		var row int64
		if err := tx.QueryRow(ctx, `INSERT INTO car_job (company_id, car_id, offer, kind, state, from_at, to_at, pays, ad_id, site, taken_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
			companyID, c.ID, j.ID, j.Kind, j.State, j.From, j.To, int64(j.Pays), j.Ad, j.Site, now).Scan(&row); err != nil {
			return 0, err
		}
		return row, g.carJobGoesOn(ctx, tx, companyID, *c.At, now)
	})
	return g.carChanged(companyID, err)
}

// LeaveCarJob gives one up. That costs nothing, and it waits in the list again if its time is not over.
func (g *Game) LeaveCarJob(ctx context.Context, companyID int64, id, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "leave car job", "job": id}, func(tx pgx.Tx) (int64, error) {
		tag, err := tx.Exec(ctx, `DELETE FROM car_job WHERE company_id = $1 AND offer = $2 AND ended_at IS NULL`, companyID, id)
		if err == nil && tag.RowsAffected() == 0 {
			err = ErrCarJobGone
		}
		return 0, err
	})
	return g.carChanged(companyID, err)
}

// carJobGoesOn is for a car that stands at a place now: it takes along what waits there, or brings it. The caller holds
// the lock of the fleet.
func (g *Game) carJobGoesOn(ctx context.Context, tx pgx.Tx, companyID int64, at CarPlace, now time.Time) error {
	rows, err := tx.Query(ctx, `SELECT `+carJobColumns+` FROM car_job j LEFT JOIN used_ad a ON a.id = j.ad_id WHERE j.company_id = $1 AND j.ended_at IS NULL`, companyID)
	if err != nil {
		return err
	}
	j, err := pgx.CollectExactlyOneRow(rows, scanCarJob)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	isAt := func(p CarPlace) bool { return asTheCrowFlies(at.position(), p.position()) <= sim.CarSees }
	if j.State == jobToStart && isAt(*j.From) {
		j.State = jobToGoal
	}
	isOver := j.State == jobToGoal && isAt(j.To)
	if isOver {
		j.State = jobDone
		switch j.Kind {
		case carTruck:
			if j.State, err = g.lookAtTruck(ctx, tx, companyID, j.Ad, now); err != nil {
				return err
			}
		case carLand:
			if j.Tells, err = g.lookAtLand(ctx, tx, companyID, *j.Site, now); err != nil {
				return err
			}
		}
		if j.Pays > 0 {
			if err := bookAll(ctx, tx, companyID, now, "small_work", about{what: "Small car"}, nil, entry{"freight", j.Pays}); err != nil {
				return err
			}
		}
	}
	_, err = tx.Exec(ctx, `UPDATE car_job SET state = $3, tells = $4, ended_at = CASE WHEN $5 THEN $6::timestamptz END WHERE company_id = $1 AND offer = $2`, companyID, j.ID, j.State, j.Tells, isOver, now)
	return err
}

// lookAtTruck finds what the mechanic would find, for nothing. It never tells how low the price can go.
func (g *Game) lookAtTruck(ctx context.Context, tx pgx.Tx, companyID int64, ad *int64, now time.Time) (state string, err error) {
	if ad == nil {
		return jobGone, nil
	}
	if err := g.lockAd(ctx, tx, truckAds, *ad, "FOR SHARE"); errors.Is(err, ErrAdGone) {
		return jobGone, nil
	} else if err != nil {
		return "", err
	}
	_, err = tx.Exec(ctx, `INSERT INTO used_talk (ad_id, company_id, checked_at) VALUES ($1, $2, $3)
		ON CONFLICT (ad_id, company_id) DO UPDATE SET checked_at = $3 WHERE used_talk.checked_at IS NULL`, *ad, companyID, now)
	return jobDone, err
}

// lookAtLand tells what somebody sees there, and what the company knows from its own trips. It says nothing about what a
// city sends or needs.
func (g *Game) lookAtLand(ctx context.Context, tx pgx.Tx, companyID int64, site string, now time.Time) ([]string, error) {
	s, ok := sites.ByID(site)
	if !ok {
		return []string{}, nil
	}
	tells := []string{fmt.Sprintf("A truck needs %s to the next motorway.", several(s.MotorwayMinutes, "minute"))}
	if count, err := yardsOn(ctx, tx, s.City); err != nil {
		return nil, err
	} else if count[site] > 0 {
		tells = append(tells, "Somebody else has a yard here by now.")
	} else {
		tells = append(tells, "The place is still free.")
	}
	var near []string
	for _, t := range g.atlas {
		for _, p := range t.places {
			if asTheCrowFlies(routing.LonLat{Lon: s.Lon, Lat: s.Lat}, p.position()) <= landTellKm*1000 {
				near = append(near, p.ID)
			}
		}
	}
	var trips int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.company_id = $1 AND t.arrives_at <= $2 AND t.arrives_at > $3 AND t.to_place = ANY($4)`,
		companyID, now, now.Add(-g.clock.Real(landDays*24*time.Hour)), near).Scan(&trips); err != nil {
		return nil, err
	}
	return append(tells, fmt.Sprintf("In the last %d days, %s of your vehicles ended within %d km.", landDays, several(trips, "trip"), landTellKm)), nil
}

func several(n int, what string) string {
	if n == 1 {
		return "1 " + what
	}
	return strings.TrimSpace(fmt.Sprintf("%d %ss", n, what))
}
