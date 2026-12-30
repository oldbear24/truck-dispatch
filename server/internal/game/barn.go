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

// Old trucks from barns, see the package sim. Until one is restored, it is no vehicle: it has
// no driver, no trailer and no diary. What is under the blanket stays a secret of the server
// until the player has pulled it away in the own yard. Before that, he sees only its shape.

var (
	ErrFindGone   = errors.New("the farmer has not waited, or somebody has fetched it already")
	ErrNotHere    = errors.New("it is still on its way")
	ErrCovered    = errors.New("nobody knows what to repair before the blanket is gone")
	ErrStepDone   = errors.New("this is finished already, or somebody works on it")
	ErrMechanics  = errors.New("your mechanics still work on something else here")
	ErrNoWorkshop = errors.New("you need a workshop in your yard for this")
)

// whyNoWork is the same on the page.
const whyNoWork = "You need a workshop in your yard for this."

const (
	nextFinds  = "next_finds" // looks which companies hear of something today
	hearOfFind = "hear_of_find"
	barnReady  = "barn_ready" // a step is finished

	plateOfFind PlateOf = "barn_find"

	// findStays is how long the page still shows one that drives again.
	findStays = 24 * time.Hour
	// isActive is how long ago a company has sent somebody away at most, to hear of anything.
	isActive = 3 * 24 * time.Hour
)

type hearPayload struct {
	CompanyID int64 `json:"companyId"`
}

type barnPayload struct {
	FindID int64 `json:"findId"`
	At     int64 `json:"at"` // when the step ends, so that an event counts only once
}

// FindView is one as its company sees it.
type FindView struct {
	ID        int64       `json:"id"`
	State     string      `json:"state"` // "heard", "coming" or "here"
	From      *ToldBy     `json:"from"`  // null for a letter
	Words     string      `json:"words"`
	City      string      `json:"city"`
	Price     sim.Money   `json:"price"`
	Until     *int64      `json:"until"`     // the farmer waits, null after the purchase
	WayHours  int         `json:"wayHours"`  // of the game
	ArrivesAt *int64      `json:"arrivesAt"` // only on its way
	Yard      *int64      `json:"yard"`      // own one where it goes and stays until it drives. Null before the purchase.
	Shape     string      `json:"shape"`     // of the blanket: "long" or "round"
	Known     *KnownFind  `json:"known"`     // null until the blanket is gone
	Barn      BarnState   `json:"barn"`
	Steps     []OpenStep  `json:"steps"`   // that are not done, none while it is covered
	Work      *WorkOnFind `json:"work"`    // null for none
	Why       *string     `json:"why"`     // why no work can begin, null if it can
	TruckID   *int64      `json:"truckId"` // when it drives again
}

type ToldBy struct {
	Name string `json:"name"`
	Age  int    `json:"age"`
	Face int    `json:"face"`
}

type KnownFind struct {
	Model string `json:"model"`
	Name  string `json:"name"`
	Plate *Plate `json:"plate"`
}

type BarnState struct {
	IsCovered bool           `json:"isCovered"`
	Done      []sim.BarnStep `json:"done"`
}

type OpenStep struct {
	Step  sim.BarnStep `json:"step"`
	Price sim.Money    `json:"price"`
	Hours float64      `json:"hours"` // of the game
}

type WorkOnFind struct {
	Step      sim.BarnStep `json:"step"`
	StartedAt int64        `json:"startedAt"`
	EndsAt    int64        `json:"endsAt"`
}

// find is a row of the database.
type find struct {
	id, company   int64
	model, toldBy string
	city          string
	price, paid   sim.Money
	way           time.Duration // game time
	until         time.Time
	yard          *int64
	arrives       *time.Time
	uncovered     *time.Time
	done          []sim.BarnStep
	step          *sim.BarnStep
	from, ends    *time.Time
	truck         *int64
	teller        *ToldBy
	plate         *Plate
	hasWorkshop   bool
}

var findColumns = `f.id, f.company_id, f.model, f.told_by, f.city_id, f.price, f.paid, f.way_ms, f.until,
	-- Whoever gives up that yard has it at home.
	(SELECT CASE WHEN y.left_at IS NULL THEN y.id ELSE (SELECT h.id FROM yard h WHERE h.company_id = y.company_id AND h.is_home) END FROM yard y WHERE y.id = f.yard_id), f.arrives_at, f.uncovered_at, f.done, f.step, f.step_from, f.step_until, f.truck_id,
	(SELECT json_build_object('name', d.name, 'age', d.age, 'face', d.face) FROM driver d WHERE d.id = f.driver_id),
	CASE WHEN f.truck_id IS NULL THEN ` + plateFor(plateOfFind, "f.id") + ` ELSE ` + plateFor(PlateOfTruck, "f.truck_id") + ` END,
	EXISTS (SELECT FROM yard y JOIN building b ON b.yard_id = y.id WHERE y.company_id = f.company_id AND y.left_at IS NULL AND b.kind = 'workshop' AND b.level > 0)`

func scanFind(row pgx.Row) (f find, err error) {
	var way int64
	err = row.Scan(&f.id, &f.company, &f.model, &f.toldBy, &f.city, &f.price, &f.paid, &way, &f.until, &f.yard, &f.arrives, &f.uncovered, &f.done, &f.step, &f.from, &f.ends, &f.truck, &f.teller, &f.plate, &f.hasWorkshop)
	f.way = ms(way)
	return f, err
}

func (f find) view(now time.Time) FindView {
	v := FindView{ID: f.id, State: "heard", From: f.teller, Words: story.BarnWords(f.toldBy), City: f.city, Price: f.price, Yard: f.yard, WayHours: int(f.way.Hours()), Shape: "long",
		Barn: BarnState{IsCovered: f.uncovered == nil, Done: listed(f.done)}, Steps: []OpenStep{}, TruckID: f.truck}
	if f.model == "pelikan" {
		v.Shape = "round"
	}
	switch {
	case f.arrives == nil:
		v.Until = milli(&f.until)
	case f.arrives.After(now):
		v.State, v.ArrivesAt = "coming", milli(f.arrives)
	default:
		v.State = "here"
	}
	if f.uncovered == nil {
		return v
	}
	v.Known = &KnownFind{f.model, story.BarnNames[f.model], f.plate}
	for _, s := range sim.BarnSteps {
		if !slices.Contains(f.done, s.Step) {
			v.Steps = append(v.Steps, OpenStep{s.Step, s.Price, s.Takes.Hours()})
		}
	}
	if f.step != nil {
		v.Work = &WorkOnFind{*f.step, f.from.UnixMilli(), f.ends.UnixMilli()}
	}
	if !f.hasWorkshop && len(v.Steps) > 0 {
		v.Why = new(whyNoWork)
	}
	return v
}

// Finds returns what a company has heard of, or is restoring.
func (g *Game) Finds(ctx context.Context, companyID int64) ([]FindView, error) {
	now := g.now()
	rows, err := g.db.Query(ctx, `SELECT `+findColumns+` FROM barn_find f WHERE f.company_id = $1 AND (f.bought_at IS NULL AND f.until > $2 OR f.bought_at IS NOT NULL AND (f.finished_at IS NULL OR f.finished_at > $3)) ORDER BY f.id DESC`, companyID, now, now.Add(-findStays))
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (FindView, error) {
		f, err := scanFind(row)
		return f.view(now), err
	})
	return listed(list), err
}

func (g *Game) readFind(ctx context.Context, q querier, companyID, id int64) (f find, err error) {
	f, err = scanFind(q.QueryRow(ctx, `SELECT `+findColumns+` FROM barn_find f WHERE f.id = $1 AND f.company_id = $2`, id, companyID))
	return f, missing("barn find", err)
}

// inBarn carries out a command about a find. The lock of the fleet is enough, because nothing
// changes one without it.
func (g *Game) inBarn(ctx context.Context, companyID, id int64, key string, request map[string]any, command func(tx pgx.Tx, f find) error) (FindView, error) {
	request["find"] = id
	_, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		f, err := g.readFind(ctx, tx, companyID, id)
		if err != nil {
			return 0, err
		}
		return 0, command(tx, f)
	})
	if err != nil {
		return FindView{}, err
	}
	g.OnNextChange(companyID, 0)
	g.wakeWorker()
	f, err := g.readFind(ctx, g.db, companyID, id)
	return f.view(g.now()), err
}

// TakeHome buys what is under the blanket. It goes to the yard with the best workshop, or to
// the one at home.
func (g *Game) TakeHome(ctx context.Context, companyID, id int64, price sim.Money, key string) (FindView, error) {
	return g.inBarn(ctx, companyID, id, key, map[string]any{"do": "take home", "price": price}, func(tx pgx.Tx, f find) error {
		now := g.now()
		if f.yard != nil || !f.until.After(now) {
			return ErrFindGone
		}
		if price != f.price {
			return ErrOtherPrice
		}
		var yard int64
		if err := tx.QueryRow(ctx, `SELECT y.id FROM yard y LEFT JOIN building b ON b.yard_id = y.id AND b.kind = 'workshop' WHERE y.company_id = $1 AND y.left_at IS NULL
			ORDER BY coalesce(b.level, 0) DESC, y.is_home DESC, y.id LIMIT 1`, companyID).Scan(&yard); err != nil {
			return err
		}
		if err := g.spendOn(ctx, tx, companyID, "barn", about{yard: &yard, what: "Something under a blanket"}, entry{"vehicles", -price}); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE barn_find SET yard_id = $2, bought_at = $3, arrives_at = $4, paid = $5 WHERE id = $1`, id, yard, now, g.inGameTime(f.way), int64(price))
		return err
	})
}

// Uncover pulls the blanket away. Doing it again changes nothing, so it needs no key.
func (g *Game) Uncover(ctx context.Context, companyID, id int64) (FindView, error) {
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		f, err := g.readFind(ctx, tx, companyID, id)
		switch {
		case err != nil || f.uncovered != nil:
			return err
		case f.arrives == nil:
			return ErrFindGone
		case f.arrives.After(g.now()):
			return ErrNotHere
		}
		if _, err := tx.Exec(ctx, `UPDATE barn_find SET uncovered_at = $2 WHERE id = $1`, id, g.now()); err != nil {
			return err
		}
		return g.givePlate(ctx, tx, plateOfFind, id, f.city) // of the city where it was found
	})
	if err != nil {
		return FindView{}, err
	}
	f, err := g.readFind(ctx, g.db, companyID, id)
	return f.view(g.now()), err
}

var stepNames = map[sim.BarnStep]string{"body": "Body", "paint": "Paint", "engine": "Engine", "cab": "Cab", "wheels": "Wheels"}

// Restore begins with one step. The mechanics can do only one at a time.
func (g *Game) Restore(ctx context.Context, companyID, id int64, step sim.BarnStep, price sim.Money, key string) (FindView, error) {
	i := slices.IndexFunc(sim.BarnSteps, func(s sim.BarnWork) bool { return s.Step == step })
	if i < 0 {
		return FindView{}, Invalid("choose a step from the list")
	}
	return g.inBarn(ctx, companyID, id, key, map[string]any{"do": "restore", "step": step, "price": price}, func(tx pgx.Tx, f find) error {
		work := sim.BarnSteps[i]
		switch {
		case f.uncovered == nil:
			return ErrCovered
		case slices.Contains(f.done, step) || f.step != nil && *f.step == step:
			return ErrStepDone
		case f.step != nil:
			return ErrMechanics
		case !f.hasWorkshop:
			return ErrNoWorkshop
		case price != work.Price:
			return ErrOtherPrice
		}
		if err := g.spendOn(ctx, tx, companyID, "barn", about{yard: f.yard, what: story.BarnNames[f.model] + ": " + stepNames[step]}, entry{"vehicles", -price}); err != nil {
			return err
		}
		ends := g.inGameTime(work.Takes)
		if _, err := tx.Exec(ctx, `UPDATE barn_find SET step = $2, step_from = $3, step_until = $4, paid = paid + $5 WHERE id = $1`, id, step, g.now(), ends, int64(price)); err != nil {
			return err
		}
		return schedule(ctx, tx, ends, barnReady, barnPayload{id, ends.UnixMilli()})
	})
}

// finishStep ends a step. After the last one, the find is a truck of the company, and it
// returns that, too.
func (g *Game) finishStep(ctx context.Context, tx pgx.Tx, p barnPayload) (truckID, owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM barn_find WHERE id = $1`, p.FindID).Scan(&companyID); err != nil {
		return 0, 0, err
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, 0, err
	}
	f, err := g.readFind(ctx, tx, companyID, p.FindID)
	if err != nil || f.step == nil || f.ends.UnixMilli() != p.At {
		return 0, 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE barn_find SET done = done || step, step = NULL, step_from = NULL, step_until = NULL WHERE id = $1`, f.id); err != nil {
		return 0, 0, err
	}
	if len(f.done)+1 < len(sim.BarnSteps) {
		return 0, companyID, nil
	}
	var city string
	if err := tx.QueryRow(ctx, `SELECT city_id FROM yard WHERE id = $1`, *f.yard).Scan(&city); err != nil {
		return 0, 0, err
	}
	m := sim.ModelByID(f.model)
	if truckID, err = g.receive(ctx, tx, companyID, m, story.BarnNames[f.model], city, &f.paid); err != nil {
		return 0, 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE barn_find SET truck_id = $2, finished_at = $3 WHERE id = $1`, f.id, truckID, g.now()); err != nil {
		return 0, 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE plate SET truck_id = $2, barn_find_id = NULL WHERE barn_find_id = $1`, f.id, truckID); err != nil {
		return 0, 0, err
	}
	if err := g.givePlates(ctx, tx, companyID); err != nil { // its trailer
		return 0, 0, err
	}
	return truckID, companyID, g.offerWork(ctx, tx, m, city)
}

// startFinds begins with the days on which somebody can hear of something.
func (g *Game) startFinds(ctx context.Context, tx pgx.Tx) error {
	return schedule(ctx, tx, g.inGameTime(24*time.Hour), nextFinds, struct{}{})
}

// lookForFinds decides for every company that is active whether it hears of something today.
func (g *Game) lookForFinds(ctx context.Context, tx pgx.Tx) error {
	if err := g.startFinds(ctx, tx); err != nil || !g.chances {
		return err
	}
	now := g.now()
	rows, err := tx.Query(ctx, `SELECT c.id FROM company c
		WHERE (SELECT count(*) FROM (SELECT FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.company_id = c.id AND t.state = 'done' LIMIT $1) x) = $1
			AND EXISTS (SELECT FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.company_id = c.id AND t.departed_at > $2)
			AND NOT EXISTS (SELECT FROM barn_find f WHERE f.company_id = c.id AND (f.heard_at > $3 OR f.bought_at IS NOT NULL AND f.finished_at IS NULL)) ORDER BY c.id`,
		sim.BarnTrips, now.Add(-isActive), now.Add(-g.clock.Real(sim.BarnRests)))
	if err != nil {
		return err
	}
	companies, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range companies {
		if sim.BarnHeard(g.used.Float64()) {
			if err := schedule(ctx, tx, now, hearOfFind, hearPayload{id}); err != nil {
				return err
			}
		}
	}
	return nil
}

// hearOfFind lets somebody tell a company of something near a city where it has been. A driver
// has seen it on one of the last trips, or the farmer writes a letter.
func (g *Game) hearOfFind(ctx context.Context, tx pgx.Tx, companyID int64) (owner int64, err error) {
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	rows, err := tx.Query(ctx, `SELECT x.to_city, x.driver_id FROM (SELECT t.id, t.to_city, (SELECT d.id FROM driver d WHERE d.id = t.driver_id AND d.left_at IS NULL AND NOT d.is_owner) AS driver_id
			FROM trip t JOIN truck k ON k.id = t.truck_id WHERE k.company_id = $1 AND t.state = 'done' AND `+hasArrived+` ORDER BY t.arrives_at DESC, t.id DESC LIMIT 20) x ORDER BY x.id`, companyID)
	if err != nil {
		return 0, err
	}
	type visit struct {
		City   string
		Driver *int64
	}
	visits, err := pgx.CollectRows(rows, pgx.RowToStructByPos[visit])
	if err != nil || len(visits) == 0 {
		return 0, err
	}
	at := visits[g.used.IntN(len(visits))]
	told := story.BarnLetter
	if n := g.used.IntN(3); at.Driver != nil && n < 2 {
		told = []string{story.BarnDriver, story.BarnOther}[n]
	} else {
		at.Driver = nil
	}
	// First each of them once.
	rows, err = tx.Query(ctx, `SELECT DISTINCT model FROM barn_find WHERE company_id = $1 AND bought_at IS NOT NULL`, companyID)
	if err != nil {
		return 0, err
	}
	had, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	models := slices.DeleteFunc(slices.Clone(sim.BarnModels), func(m string) bool { return slices.Contains(had, m) })
	if len(models) == 0 {
		models = sim.BarnModels
	}
	var home string
	if err := tx.QueryRow(ctx, `SELECT home_city FROM company WHERE id = $1`, companyID).Scan(&home); err != nil {
		return 0, err
	}
	now := g.now()
	_, err = tx.Exec(ctx, `INSERT INTO barn_find (company_id, model, told_by, driver_id, city_id, price, way_ms, heard_at, until) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
		companyID, models[g.used.IntN(len(models))], told, at.Driver, at.City, int64(sim.BarnPrice), sim.BarnWay(g.metersBetween(at.City, home)).Milliseconds(), now, g.inGameTime(sim.BarnWaits))
	return companyID, err
}
