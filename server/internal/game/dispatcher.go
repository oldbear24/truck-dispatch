package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

var (
	ErrHasDispatcher = errors.New("you already have a dispatcher")
	ErrNoDispatcher  = errors.New("nobody works as your dispatcher")
	ErrNoDesk        = errors.New("a second dispatcher needs an office of level 2")
)

const (
	dispatcherLooks = "dispatcher_looks" // at all trucks, in every game hour
	planTruck       = "plan_truck"
	dispatcherWage  = "dispatcher_wage"

	lookInterval = time.Hour // game time
	askAgain     = 24 * time.Hour

	noLoad = "noLoad" // see OwnView.PlanNote
)

// dispatcherPayload names a dispatcher by the time of hiring, so that nothing
// goes on for somebody who has left, also if there is a new one already. The time
// when it is due makes sure that an event counts only once.
type dispatcherPayload struct {
	CompanyID int64 `json:"companyId"`
	Desk      int   `json:"desk"` // 0 for the first one, as in events from before there were two
	HiredAt   int64 `json:"hiredAt"`
	At        int64 `json:"at"`
}

func (p dispatcherPayload) next(at time.Time) dispatcherPayload {
	p.At = at.UnixMilli()
	return p
}

type planTruckPayload struct {
	TruckID int64 `json:"truckId"`
}

// lastSeen is a subquery for when the player of company d.company_id had the game
// open, or null.
const lastSeen = `(SELECT max(p.seen_at) FROM presence p JOIN account a ON a.id = p.account_id WHERE a.company_id = d.company_id)`

// A company can have two dispatchers, each with rules and trucks of their own. The second
// one needs a desk in an office. While the buildings sleep, he waits.
const secondDesk = 2

// hasDesk is a condition for a dispatcher d who has a place to work.
const hasDesk = `(d.desk = 1 OR EXISTS (SELECT FROM yard_books w JOIN yard y ON y.company_id = w.company_id AND y.left_at IS NULL JOIN building b ON b.yard_id = y.id
	WHERE w.company_id = d.company_id AND NOT w.is_asleep AND b.kind = 'office' AND b.level >= 2))`

// works is a condition for a dispatcher d who plans trucks now. $1 is the time
// since when somebody must have seen the player.
const works = `d.left_at IS NULL AND NOT d.is_unpaid AND greatest(d.hired_at, ` + lastSeen + `) > $1 AND ` + hasDesk

// desks is how many dispatchers can work for a company.
func desks(ctx context.Context, q querier, companyID int64) (n int, err error) {
	err = q.QueryRow(ctx, `SELECT CASE WHEN EXISTS (SELECT FROM yard y JOIN building b ON b.yard_id = y.id WHERE y.company_id = $1 AND b.kind = 'office' AND b.level >= 2) THEN 2 ELSE 1 END`, companyID).Scan(&n)
	return n, err
}

// checkDesk returns the number of a desk as it is stored. Without one, it is the first.
func checkDesk(desk int) (int, error) {
	if desk < 0 || desk > secondDesk {
		return 0, Invalid("there are only two desks")
	}
	return max(desk, 1), nil
}

func (g *Game) seenSince() time.Time { return g.now().Add(-sim.DispatcherWaits) }

// DispatcherView is all about the dispatcher of a company, or about hiring one.
type DispatcherView struct {
	Person  *DispatcherPerson  `json:"person"` // null if there is none
	Rules   sim.DispatchRules  `json:"rules"`  // also those that the next one will get
	Limits  map[string][]int64 `json:"limits"`
	Terms   DispatcherTerms    `json:"terms"`
	CanHire bool               `json:"canHire"`
	Why     *string            `json:"why"`   // null if it is possible
	Desks   int                `json:"desks"` // how many dispatchers can work for the company
}

type DispatcherPerson struct {
	Name      string `json:"name"`
	Age       int    `json:"age"`
	Face      int    `json:"face"`
	HiredAt   int64  `json:"hiredAt"`
	NextPayAt int64  `json:"nextPayAt"`
	State     string `json:"state"` // "works", "unpaid" or "waits" for the player, who was away for long
}

type DispatcherTerms struct {
	Wage      sim.Money `json:"wage"`
	EveryDays int       `json:"everyDays"` // game days
	PerLoad   sim.Money `json:"perLoad"`
}

// Dispatcher returns who plans the trucks of a company at a desk, and by which rules.
func (g *Game) Dispatcher(ctx context.Context, companyID int64, desk int) (DispatcherView, error) {
	desk, err := checkDesk(desk)
	if err != nil {
		return DispatcherView{}, err
	}
	v := DispatcherView{
		Rules:  sim.UsualRules,
		Limits: map[string][]int64{"minPerKm": {0, int64(sim.HighestMinPerKm)}, "maxEmptyKm": {0, sim.HighestMaxEmptyKm}},
		Terms:  DispatcherTerms{sim.DispatcherWage, sim.DispatcherWageDays, sim.DispatcherPerLoad},
	}
	if v.Desks, err = desks(ctx, g.db, companyID); err != nil {
		return v, err
	}
	var have bases
	if err := g.db.QueryRow(ctx, `SELECT `+basesOf+` FROM (SELECT $1::bigint AS company_id) k`, companyID).Scan(&have); err != nil {
		return v, err
	}
	v.Terms.PerLoad = have.perLoad()
	var p DispatcherPerson
	var hired, next time.Time
	var isHere bool
	err = g.db.QueryRow(ctx, `SELECT d.name, d.age, d.face, d.hired_at, d.next_at, d.left_at IS NULL, d.min_per_km, d.max_empty_km, d.over_sea,
			CASE WHEN `+works+` THEN 'works' WHEN d.is_unpaid THEN 'unpaid' ELSE 'waits' END
		FROM dispatcher d WHERE d.company_id = $2 AND d.desk = $3`, g.seenSince(), companyID, desk).
		Scan(&p.Name, &p.Age, &p.Face, &hired, &next, &isHere, &v.Rules.MinPerKm, &v.Rules.MaxEmptyKm, &v.Rules.OverSea, &p.State)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return v, err
	}
	if isHere {
		p.HiredAt, p.NextPayAt = hired.UnixMilli(), next.UnixMilli()
		v.Person, v.Why = &p, new(ErrHasDispatcher.Error())
		return v, nil
	}
	cash, err := g.Balance(ctx, companyID)
	switch {
	case desk > v.Desks:
		v.Why = new(ErrNoDesk.Error())
	case cash < sim.DispatcherWage:
		v.Why = new(ErrTooExpensive.Error())
	default:
		v.CanHire = true
	}
	return v, err
}

// HireDispatcher finds somebody who starts at once and gets the first wage. The
// player says which trucks to plan.
func (g *Game) HireDispatcher(ctx context.Context, companyID int64, desk int, key string) error {
	desk, err := checkDesk(desk)
	if err != nil {
		return err
	}
	_, err = g.once(ctx, companyID, key, aboutDesk("hire dispatcher", desk), func(tx pgx.Tx) (int64, error) {
		var isHere bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM dispatcher WHERE company_id = $1 AND desk = $2 AND left_at IS NULL)`, companyID, desk).Scan(&isHere); err != nil {
			return 0, err
		}
		if isHere {
			return 0, ErrHasDispatcher
		}
		if n, err := desks(ctx, tx, companyID); err != nil {
			return 0, err
		} else if desk > n {
			return 0, ErrNoDesk
		}
		if err := g.spend(ctx, tx, companyID, "dispatcher", nil, entry{"dispatcher", -sim.DispatcherWage}); err != nil {
			return 0, err
		}
		rows, err := tx.Query(ctx, `SELECT name FROM driver WHERE company_id = $1 AND left_at IS NULL UNION SELECT name FROM dispatcher WHERE company_id = $1`, companyID)
		if err != nil {
			return 0, err
		}
		taken, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			return 0, err
		}
		name, face := story.NewPerson(g.rng, taken)
		now := g.now()
		next := g.nextPayment(now, sim.DispatcherWageDays)
		if _, err := tx.Exec(ctx, `INSERT INTO dispatcher (company_id, name, age, face, hired_at, look_at, next_at, min_per_km, max_empty_km, desk)
			VALUES ($1, $2, $3, $4, $5, $5, $6, $7, $8, $9)
			ON CONFLICT (company_id, desk) DO UPDATE SET name = excluded.name, age = excluded.age, face = excluded.face, hired_at = excluded.hired_at,
				look_at = excluded.look_at, next_at = excluded.next_at, left_at = NULL, is_unpaid = false`,
			companyID, name, 25+g.rng.IntN(35), face, now, next, int64(sim.UsualRules.MinPerKm), sim.UsualRules.MaxEmptyKm, desk); err != nil {
			return 0, err
		}
		p := dispatcherPayload{CompanyID: companyID, Desk: desk, HiredAt: now.UnixMilli()}
		if err := schedule(ctx, tx, next, dispatcherWage, p.next(next)); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, now, dispatcherLooks, p.next(now))
	})
	if err == nil {
		g.OnNextChange(companyID, 0) // the balance
		g.wakeWorker()
	}
	return err
}

// aboutDesk is what a command says about itself. For the first desk, that is the same as
// before there were two, so that a retry from an old page still works.
func aboutDesk(do string, desk int) map[string]any {
	about := map[string]any{"do": do}
	if desk > 1 {
		about["desk"] = desk
	}
	return about
}

// DismissDispatcher ends the work of the dispatcher at a desk. What is booked stays.
func (g *Game) DismissDispatcher(ctx context.Context, companyID int64, desk int, key string) error {
	desk, err := checkDesk(desk)
	if err != nil {
		return err
	}
	var changed []int64
	_, err = g.once(ctx, companyID, key, aboutDesk("dismiss dispatcher", desk), func(tx pgx.Tx) (int64, error) {
		var isHere bool
		isHere, changed, err = g.clearDesk(ctx, tx, companyID, desk)
		if err == nil && !isHere {
			err = ErrNoDispatcher
		}
		return 0, err
	})
	if err == nil {
		for _, id := range changed {
			g.OnNextChange(companyID, id)
		}
	}
	return err
}

// clearDesk sends a dispatcher home. It returns whether there was one, and the trucks that
// nobody plans any more.
func (g *Game) clearDesk(ctx context.Context, tx pgx.Tx, companyID int64, desk int) (wasHere bool, trucks []int64, err error) {
	tag, err := tx.Exec(ctx, `UPDATE dispatcher SET left_at = $2 WHERE company_id = $1 AND desk = $3 AND left_at IS NULL`, companyID, g.now(), desk)
	if err != nil || tag.RowsAffected() == 0 {
		return false, nil, err
	}
	rows, err := tx.Query(ctx, `UPDATE truck SET is_planned = false, desk = 1, hands_off_until = NULL, plan_note = NULL WHERE company_id = $1 AND desk = $2 AND is_planned RETURNING id`, companyID, desk)
	if err != nil {
		return true, nil, err
	}
	trucks, err = pgx.CollectRows(rows, pgx.RowTo[int64])
	return true, trucks, err
}

// SetDispatchRules changes how the dispatcher at a desk chooses. What is booked stays.
func (g *Game) SetDispatchRules(ctx context.Context, companyID int64, desk int, r sim.DispatchRules) error {
	desk, err := checkDesk(desk)
	switch {
	case err != nil:
		return err
	case r.MinPerKm < 0 || r.MinPerKm > sim.HighestMinPerKm:
		return Invalid(fmt.Sprintf("the lowest pay per km goes from 0 to %d.%02d EUR", sim.HighestMinPerKm/sim.Euro, sim.HighestMinPerKm%sim.Euro))
	case r.MaxEmptyKm < 0 || r.MaxEmptyKm > sim.HighestMaxEmptyKm:
		return Invalid(fmt.Sprintf("the longest empty drive goes from 0 to %d km", sim.HighestMaxEmptyKm))
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `UPDATE dispatcher SET min_per_km = $2, max_empty_km = $3, over_sea = $5 WHERE company_id = $1 AND desk = $4 AND left_at IS NULL`, companyID, int64(r.MinPerKm), r.MaxEmptyKm, desk, r.OverSea)
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrNoDispatcher
		}
		return g.askAboutTrucks(ctx, tx, companyID)
	})
	if err == nil {
		g.wakeWorker()
	}
	return err
}

// SetPlanned decides whether a dispatcher plans a truck, and which one. Saying so again
// changes nothing, except that a pause ends.
func (g *Game) SetPlanned(ctx context.Context, companyID, truckID int64, isPlanned bool, desk int) error {
	desk, err := checkDesk(desk)
	if err != nil {
		return err
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		w, err := locate(ctx, tx, companyID, truckID)
		if err != nil {
			return err
		}
		if isPlanned && w.vehicle.ID != sim.Truck.ID {
			return Invalid("the dispatcher plans only trucks, no vans")
		}
		var isHere bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM dispatcher WHERE company_id = $1 AND desk = $2 AND left_at IS NULL)`, companyID, desk).Scan(&isHere); err != nil {
			return err
		}
		if isPlanned && !isHere {
			return ErrNoDispatcher
		}
		if _, err := tx.Exec(ctx, `UPDATE truck SET is_planned = $2, desk = $3, hands_off_until = NULL, plan_note = NULL WHERE id = $1`, truckID, isPlanned, desk); err != nil {
			return err
		}
		return g.askDispatcher(ctx, tx, companyID, truckID)
	})
	if err == nil {
		g.OnNextChange(companyID, truckID)
		g.wakeWorker()
	}
	return err
}

// askDispatcher lets the dispatcher look at a truck soon, if it is one of theirs.
func (g *Game) askDispatcher(ctx context.Context, tx pgx.Tx, companyID, truckID int64) error {
	return g.askAbout(ctx, tx, companyID, &truckID)
}

func (g *Game) askAboutTrucks(ctx context.Context, tx pgx.Tx, companyID int64) error {
	return g.askAbout(ctx, tx, companyID, nil)
}

// askAbout makes an event for each truck that needs a next load, so that each
// one has a transaction of its own. One that waits already is enough.
func (g *Game) askAbout(ctx context.Context, tx pgx.Tx, companyID int64, only *int64) error {
	now := g.now()
	rows, err := tx.Query(ctx, `SELECT k.id FROM truck k JOIN dispatcher d ON d.company_id = k.company_id AND d.desk = k.desk
		WHERE `+works+` AND k.company_id = $2 AND ($3::bigint IS NULL OR k.id = $3) AND k.is_planned AND k.gone_at IS NULL AND k.driver_id IS NOT NULL
			AND (k.hands_off_until IS NULL OR k.hands_off_until <= $4)
			AND NOT EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting')
			AND NOT EXISTS (SELECT FROM game_event e WHERE e.done_at IS NULL AND e.kind = $5 AND (e.payload->>'truckId')::bigint = k.id)
		ORDER BY k.id`, g.seenSince(), companyID, only, now, planTruck)
	if err != nil {
		return err
	}
	trucks, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range trucks {
		if err := schedule(ctx, tx, now, planTruck, planTruckPayload{id}); err != nil {
			return err
		}
	}
	return nil
}

// isStill reports whether the dispatcher of an event works for the company, and
// whether that event is the one that is due, by a column with that time. It locks
// the row.
func isStill(ctx context.Context, tx pgx.Tx, p dispatcherPayload, due string) (bool, error) {
	var id int64
	err := tx.QueryRow(ctx, `SELECT company_id FROM dispatcher WHERE company_id = $1 AND hired_at = $2 AND `+due+` = $3 AND desk = $4 AND left_at IS NULL FOR UPDATE`,
		p.CompanyID, time.UnixMilli(p.HiredAt), time.UnixMilli(p.At), max(p.Desk, 1)).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	return err == nil, err
}

// lookAtTrucks finds trucks without a next load in every game hour, because new
// offers may fit the rules by now.
func (g *Game) lookAtTrucks(ctx context.Context, tx pgx.Tx, p dispatcherPayload) error {
	if is, err := isStill(ctx, tx, p, "look_at"); err != nil || !is {
		return err
	}
	if err := g.askAboutTrucks(ctx, tx, p.CompanyID); err != nil {
		return err
	}
	next := g.now().Add(g.clock.Real(lookInterval)).Truncate(time.Millisecond)
	if _, err := tx.Exec(ctx, `UPDATE dispatcher SET look_at = $2 WHERE company_id = $1 AND desk = $3`, p.CompanyID, next, max(p.Desk, 1)); err != nil {
		return err
	}
	return schedule(ctx, tx, next, dispatcherLooks, p.next(next))
}

// payDispatcher pays the wage. If the company does not have the money, the
// dispatcher stops working and asks again every game day, so there are no debts.
// It costs nothing while they wait for a player who is away.
func (g *Game) payDispatcher(ctx context.Context, tx pgx.Tx, p dispatcherPayload) (owner int64, err error) {
	if err := lockFleet(ctx, tx, p.CompanyID); err != nil {
		return 0, err
	}
	if is, err := isStill(ctx, tx, p, "next_at"); err != nil || !is {
		return 0, err
	}
	var at time.Time
	var isWaiting, wasUnpaid bool
	if err := tx.QueryRow(ctx, `SELECT d.next_at, NOT (greatest(d.hired_at, `+lastSeen+`) > $1 AND `+hasDesk+`), d.is_unpaid FROM dispatcher d WHERE d.company_id = $2 AND d.desk = $3`,
		g.seenSince(), p.CompanyID, max(p.Desk, 1)).Scan(&at, &isWaiting, &wasUnpaid); err != nil {
		return 0, err
	}
	cash, err := balance(ctx, tx, p.CompanyID)
	if err != nil {
		return 0, err
	}
	isUnpaid := cash-sim.DispatcherWage < -sim.Overdraft
	if isWaiting {
		isUnpaid = wasUnpaid // nothing changes until the player is back
	}
	next := g.nextPayment(at, sim.DispatcherWageDays)
	switch {
	case isWaiting:
		next = at.Add(g.clock.Real(askAgain)).Truncate(time.Millisecond)
	case isUnpaid:
		next = at.Add(g.clock.Real(askAgain)).Truncate(time.Millisecond)
		if !wasUnpaid {
			if err := g.Tell(ctx, tx, p.CompanyID, "Your dispatcher did not get the wage of "+euros(sim.DispatcherWage)+", because the account is too far below zero. Until it can be paid, you plan all trucks yourself."); err != nil {
				return 0, err
			}
		}
	default:
		if err := bookVehicle(ctx, tx, p.CompanyID, at, "dispatcher", nil, nil, entry{"dispatcher", -sim.DispatcherWage}); err != nil {
			return 0, err
		}
	}
	if _, err := tx.Exec(ctx, `UPDATE dispatcher SET is_unpaid = $2, next_at = $3 WHERE company_id = $1 AND desk = $4`, p.CompanyID, isUnpaid, next, max(p.Desk, 1)); err != nil {
		return 0, err
	}
	return p.CompanyID, schedule(ctx, tx, next, dispatcherWage, p.next(next))
}

// planTruck books a next load for a truck, by the rules of the player. Like all
// timed events it never asks the routing engine, so it only knows roads that are
// stored. It returns the truck if something has changed, and also the owner if
// nobody else may know.
func (g *Game) planTruck(ctx context.Context, tx pgx.Tx, truckID int64) (changed, owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM truck WHERE id = $1`, truckID).Scan(&companyID); err != nil {
		return 0, 0, fmt.Errorf("truck %d: %w", truckID, err)
	}
	w, err := g.available(ctx, tx, companyID, Order{TruckID: truckID, Next: true})
	switch {
	case errors.Is(err, ErrNotFound), errors.Is(err, ErrNextBooked), errors.Is(err, ErrManySteps), errors.Is(err, ErrLeaves), errors.Is(err, ErrNoDriver), errors.Is(err, ErrPaused), errors.Is(err, ErrStopsSoon), errors.Is(err, ErrInMuseum):
		return 0, 0, nil // it needs nothing from the dispatcher
	case err != nil:
		return 0, 0, err
	case w.stop != nil:
		return 0, 0, nil // the player has stopped it, and says what it does next
	case w.booked > 0:
		return 0, 0, nil // the player was quicker
	}
	if w.trailer != nil {
		if _, err := g.hitch(ctx, tx, companyID, w, w.trailer.Kind, 0); errors.Is(err, ErrTrailerLeaves) {
			return 0, 0, nil // it has to stand still first
		} else if err != nil {
			return 0, 0, err
		}
	}
	if err := lockTank(ctx, tx, &w); err != nil {
		return 0, 0, err
	}
	// Only now, with the truck locked, nobody changes its settings any more.
	var rules sim.DispatchRules
	var before *string
	now := g.now()
	err = tx.QueryRow(ctx, `SELECT d.min_per_km, d.max_empty_km, d.over_sea, k.plan_note FROM truck k JOIN dispatcher d ON d.company_id = k.company_id AND d.desk = k.desk
		WHERE `+works+` AND k.id = $2 AND k.is_planned AND (k.hands_off_until IS NULL OR k.hands_off_until <= $3)`, g.seenSince(), truckID, now).
		Scan(&rules.MinPerKm, &rules.MaxEmptyKm, &rules.OverSea, &before)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, 0, nil
	} else if err != nil {
		return 0, 0, err
	}
	plans, err := g.possible(ctx, tx, companyID, w, rules)
	if err != nil {
		return 0, 0, err
	}
	trips := make([]sim.Candidate, len(plans))
	for i, p := range plans {
		trips[i] = sim.Candidate{Income: p.income(g.clock), Costs: p.costs.Total() - p.careCosts(), Meters: p.meters()}
		if g.isAway(p) {
			trips[i].Empty = p.legs[0].Meters
		}
		trips[i].Hours, trips[i].SeaPays = p.segments[len(p.segments)-1].End.Hours(), min(seaPays(p.legs), trips[i].Income)
	}
	best := rules.Choose(trips)
	if best < 0 {
		if before != nil {
			return 0, 0, nil
		}
		_, err := tx.Exec(ctx, `UPDATE truck SET plan_note = $2 WHERE id = $1`, truckID, noLoad)
		return truckID, companyID, err
	}
	p := plans[best]
	if err := g.take(ctx, tx, companyID, p); errors.Is(err, ErrFreightGone) {
		// Somebody took it a moment ago. The next look is an event of its own, so
		// that this one never holds two markets.
		return 0, 0, g.askDispatcher(ctx, tx, companyID, truckID)
	} else if err != nil {
		return 0, 0, err
	}
	if err := g.promise(ctx, tx, companyID, truckID, p, nil); err != nil {
		return 0, 0, err
	}
	if p.onTrip {
		return truckID, companyID, nil
	}
	return truckID, 0, nil // everybody sees it leave
}

// possible works out a trip with every load that a truck can take, as far as the
// company can see the load and the roads are known. The dispatcher never changes a
// trailer and never takes a load that is too heavy. The training trip is for the
// player.
func (g *Game) possible(ctx context.Context, tx pgx.Tx, companyID int64, w whereabouts, r sim.DispatchRules) ([]plan, error) {
	if w.trailer == nil {
		return nil, nil
	}
	now := g.now()
	perLoad := w.bases.perLoad()
	if perLoad == sim.DispatcherPerLoad {
		perLoad = 0
	}
	rows, err := tx.Query(ctx, `SELECT f.id, f.vehicle, f.handling_ms, f.from_city, f.to_city, f.from_place, f.to_place, f.reward, f.due_at, f.tonnes, f.trailer,
			(SELECT json_agg(`+planLegJSON+`r.id = main.id) ORDER BY r.id = main.id) FROM route_cache r WHERE r.id IN (approach.id, main.id))
		FROM (SELECT * FROM freight WHERE `+inSight+` AND company_id IS NULL AND expires_at > $2 AND vehicle = $3 AND training_for IS NULL AND line_load IS NULL AND trailer = $8 AND tonnes <= $9) f
		JOIN route_cache main ON main.id = coalesce(f.road_id, (SELECT c.id FROM route_cache c
			WHERE c.from_place = f.from_place AND c.to_place = f.to_place AND c.vehicle_class = $4 AND NOT c.is_replaced))
		LEFT JOIN route_cache approach ON approach.from_place = $5 AND approach.to_place = f.from_place AND approach.vehicle_class = $4 AND NOT approach.is_replaced AND approach.sea IS NULL
		WHERE (main.sea IS NULL OR $10) AND (f.from_place = $5 OR f.from_city = $6 AND approach.id IS NOT NULL OR approach.meters <= $7) ORDER BY f.id`,
		companyID, now, w.vehicle.ID, roadClass[w.vehicle.ID], w.place, w.city, r.MaxEmptyKm*1000, w.trailer.Kind, sim.MaxTonnes, r.OverSea)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (plan, error) {
		var f freightOrder
		var reward, handling int64
		var legs []leg
		if err := row.Scan(&f.id, &f.vehicle, &handling, &f.from, &f.to, &f.fromPlace, &f.toPlace, &reward, &f.dueAt, &f.tonnes, &f.trailer, &legs); err != nil {
			return plan{}, err
		}
		f.reward, f.handling = sim.Money(reward), time.Duration(handling)*time.Millisecond
		return g.workOut(plan{from: f.from, to: f.to, start: w.place, legs: legs, freight: &f, byDispatcher: true, perLoad: perLoad}, w, now), nil
	})
}
