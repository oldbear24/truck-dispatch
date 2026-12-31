package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type carrier struct {
	ID        int64
	CompanyID int64
	Line      string
	Number    int
	Model     string
	Stop      *string // nil on the way
}

const carrierRow = `c.id, c.company_id, c.line, c.number, c.model, c.stop`

// carrierTrip is one trip of a carrier, with what only the server knows.
type carrierTrip struct {
	id        int64
	carrierID int64
	companyID int64
	line      string
	from, to  string // stops
	state     string
	departs   time.Time
	drive     time.Duration // real time for the whole way
	unload    time.Duration
	arrives   time.Time
	tonnes    float64
	cost      sim.Money

	strikes *time.Time // secret until asked is there
	asked   *time.Time
	until   *time.Time
	choice  *string
	goesOn  *time.Time
}

const carrierTripRow = `t.id, t.carrier_id, c.company_id, c.line, t.from_stop, t.to_stop, t.state, t.departs_at, t.drive_ms, t.unload_ms, t.arrives_at, t.tonnes, t.cost, t.strikes_at, t.asked_at, t.decide_until, t.choice, t.goes_on_at`

func scanCarrierTrip(row pgx.CollectableRow) (t carrierTrip, err error) {
	var drive, unload, cost int64
	err = row.Scan(&t.id, &t.carrierID, &t.companyID, &t.line, &t.from, &t.to, &t.state, &t.departs, &drive, &unload, &t.arrives, &t.tonnes, &cost, &t.strikes, &t.asked, &t.until, &t.choice, &t.goesOn)
	t.drive, t.unload, t.cost = ms(drive), ms(unload), sim.Money(cost)
	return t, err
}

// openTripOf returns the trip that a carrier has planned or is on. The caller has locked the lines
// of its company.
func openTripOf(ctx context.Context, q querier, carrierID int64) (carrierTrip, error) {
	return oneCarrierTrip(ctx, q, `t.carrier_id = $1 AND t.state IN ('planned', 'underway')`, carrierID)
}

func oneCarrierTrip(ctx context.Context, q querier, where string, id int64) (carrierTrip, error) {
	rows, err := q.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE `+where, id)
	if err != nil {
		return carrierTrip{}, err
	}
	return pgx.CollectExactlyOneRow(rows, scanCarrierTrip)
}

func readCarrier(ctx context.Context, q querier, companyID, id int64) (carrier, error) {
	rows, err := q.Query(ctx, `SELECT `+carrierRow+` FROM carrier c WHERE c.id = $1 AND c.company_id = $2`, id, companyID)
	if err != nil {
		return carrier{}, err
	}
	c, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[carrier])
	if errors.Is(err, pgx.ErrNoRows) {
		return c, fmt.Errorf("carrier: %w", ErrNotFound)
	}
	return c, err
}

// departures are the next ones that somebody can still plan. None for a line that leaves at any time.
func (g *Game) departures(k sim.LineKind, n int) (list []time.Time) {
	if k.Every == 0 {
		return nil
	}
	earliest := g.clock.Game(g.now()).Add(k.Closes)
	for at := earliest.UTC().Truncate(k.Every); len(list) < n; at = at.Add(k.Every) {
		if !at.Before(earliest) {
			list = append(list, g.clock.Epoch.Add(g.clock.Real(at.Sub(g.clock.Epoch))).Truncate(time.Millisecond))
		}
	}
	return list
}

const lineDepartures = 8 // that one can choose from

// CarrierPlan is a trip as it would be. If it is not possible, it has the numbers that can be worked
// out anyway, and the first reason.
type CarrierPlan struct {
	Tonnes    float64    `json:"tonnes"` // of the loads and of what comes along for them
	Kmh       int        `json:"kmh"`
	Cost      sim.Money  `json:"cost"`
	PerLoad   *sim.Money `json:"perLoad"` // the cost for each load, null without one
	DepartsAt int64      `json:"departsAt"`
	ArrivesAt int64      `json:"arrivesAt"` // the loads are in the store then, if nothing happens
	Late      []int64    `json:"late"`      // orders that cannot be in time any more
	Why       *string    `json:"why"`       // it is not possible, null if it is

	problem error
	line    line
	from    string
	drive   time.Duration
	unload  time.Duration
	loads   []lineLoad // in the order of the player
	departs time.Time
	arrives time.Time
}

// planCarrier works a trip out and changes nothing. An error is only for a question without any
// sense. Everything else that is in the way is in the plan.
func (g *Game) planCarrier(ctx context.Context, q querier, companyID, carrierID int64, ids []int64, departs int64) (p CarrierPlan, err error) {
	if err := checkLoads(ids); err != nil {
		return p, err
	}
	if ids == nil {
		ids = []int64{}
	}
	c, err := readCarrier(ctx, q, companyID, carrierID)
	if err != nil {
		return p, err
	}
	if p.line, err = g.line(c.Line); err != nil {
		return p, err
	}
	hinder := func(why error) {
		if p.problem == nil {
			p.problem = why
		}
	}
	if _, err := openTripOf(ctx, q, c.ID); err == nil || c.Stop == nil {
		hinder(ErrCarrierBusy)
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return p, err
	}
	if c.Stop != nil {
		p.from = *c.Stop
	}
	if p.departs = time.UnixMilli(departs); p.line.kind.Every == 0 {
		p.departs = g.now()
	} else if !slices.ContainsFunc(g.departures(p.line.kind, lineDepartures), func(t time.Time) bool { return t.UnixMilli() == departs }) {
		hinder(ErrDeparted)
	}
	// Loads of others count as if they did not exist. A load that will be in the store in time can have
	// its place already, see departCarrier.
	closes := p.departs.Add(-g.clock.Real(p.line.kind.Closes))
	rows, err := q.Query(ctx, `SELECT `+lineOrderRow+`, x.loads, x.waiting, x.coming, x.gone
		FROM line_order o CROSS JOIN LATERAL (SELECT array_agg(l.id) AS loads,
				count(*) FILTER (WHERE l.trip_id IS NULL AND l.state = 'customer' AND f.company_id IS NULL) AS waiting,
				count(*) FILTER (WHERE l.trip_id IS NULL AND (l.state = 'hired' AND l.arrives_at > $4 OR l.state = 'customer' AND f.company_id IS NOT NULL AND (t.arrives_at IS NULL OR t.arrives_at > $4))) AS coming,
				count(*) FILTER (WHERE l.trip_id IS NOT NULL OR l.state NOT IN ('customer', 'hired', 'stored')) AS gone
			FROM line_load l LEFT JOIN freight f ON f.id = l.freight_id LEFT JOIN trip t ON t.freight_id = f.id AND t.state = 'active' WHERE l.order_id = o.id AND l.id = ANY ($1)) x
		WHERE o.company_id = $2 AND o.line = $3 AND o.id IN (SELECT order_id FROM line_load WHERE id = ANY ($1)) ORDER BY o.id`, ids, companyID, c.Line, closes)
	if err != nil {
		return p, err
	}
	type part struct {
		lineOrder
		Loads   []int64
		Waiting int // at the customer, without a truck
		Coming  int // on a truck, but too late
		Gone    int
	}
	parts, err := pgx.CollectRows(rows, pgx.RowToStructByPos[part])
	if err != nil {
		return p, err
	}
	var tonnes []float64
	var known []int64
	waiting, coming, gone := 0, 0, 0
	for _, o := range parts {
		known = append(known, o.Loads...)
		for range o.Loads {
			tonnes = append(tonnes, o.Tonnes)
		}
		if o.State != "taken" || o.FromStop != p.from {
			gone += len(o.Loads)
			continue
		}
		waiting, coming, gone = waiting+o.Waiting, coming+o.Coming, gone+o.Gone
	}
	gone += len(ids) - len(known)
	count := func(n int, one, many string) {
		if n == 1 {
			hinder(Invalid("one of these loads " + one))
		} else if n > 1 {
			hinder(Invalid(fmt.Sprintf("%d of these loads %s", n, many)))
		}
	}
	count(gone, "is gone", "are gone")
	count(waiting, "still waits at the customer, so send a truck first", "still wait at the customer, so send a truck first")
	count(coming, "is still on its way and comes too late for this departure", "are still on their way and come too late for this departure")
	if p.loads, err = readLineLoads(ctx, q, `l.id = ANY ($1)`, known); err != nil {
		return p, err
	}
	slices.SortFunc(p.loads, func(a, b lineLoad) int { return slices.Index(ids, a.ID) - slices.Index(ids, b.ID) })
	m, _ := p.line.kind.Model(c.Model)
	if len(ids) > m.MaxLoads {
		hinder(Invalid(fmt.Sprintf("this one takes at most %d loads", m.MaxLoads)))
	}
	if p.Tonnes = m.Weight(tonnes); p.Tonnes > m.MaxTonnes {
		hinder(Invalid(fmt.Sprintf("this is %.0f tonnes, and it can take %.0f", p.Tonnes, m.MaxTonnes)))
	}
	speed := m.Speed(p.Tonnes)
	p.drive = max(g.clock.Real(time.Duration(float64(p.line.way.Meters)/1000/speed*float64(time.Hour))).Truncate(time.Millisecond), time.Millisecond)
	p.unload = g.clock.Real(p.line.kind.Unload).Truncate(time.Millisecond)
	p.arrives = p.departs.Add(p.drive + p.unload)
	p.Kmh, p.Cost = int(math.Round(speed)), p.line.kind.Cost(p.line.way.Meters, len(known))
	if n := sim.Money(len(known)); n > 0 {
		p.PerLoad = new((p.Cost + n/2) / n)
	}
	p.DepartsAt, p.ArrivesAt, p.Late = p.departs.UnixMilli(), p.arrives.UnixMilli(), []int64{}
	for _, o := range parts {
		if _, takes := g.hire(o.lineOrder, true); p.arrives.Add(takes).After(o.DueAt) {
			p.Late = append(p.Late, o.ID)
		}
	}
	if cash, err := balance(ctx, q, companyID); err != nil {
		return p, err
	} else if cash < p.Cost {
		hinder(ErrTooExpensive)
	}
	if p.problem != nil {
		p.Why = new(p.problem.Error())
	}
	return p, nil
}

// QuoteCarrier previews a trip.
func (g *Game) QuoteCarrier(ctx context.Context, companyID, carrierID int64, loads []int64, departs int64) (p CarrierPlan, err error) {
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) (err error) {
		p, err = g.planCarrier(ctx, tx, companyID, carrierID, loads, departs)
		return err
	})
	return p, err
}

// PlanCarrierTrip puts loads from the store on a carrier, which leaves with them at a departure. The
// trip is paid now. It returns its id.
func (g *Game) PlanCarrierTrip(ctx context.Context, companyID, carrierID int64, loads []int64, departs int64, price sim.Money, key string) (int64, error) {
	return g.onLines(ctx, companyID, key, map[string]any{"do": "plan carrier", "carrier": carrierID, "loads": loads, "departs": departs, "price": price}, func(tx pgx.Tx) (id int64, err error) {
		p, err := g.planCarrier(ctx, tx, companyID, carrierID, loads, departs)
		if err != nil {
			return 0, err
		}
		if p.problem != nil {
			return 0, p.problem
		}
		if p.Cost != price {
			return 0, ErrOtherPrice
		}
		if err := tx.QueryRow(ctx, `INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`, carrierID, p.from, p.line.other(p.from), p.departs, p.drive.Milliseconds(), p.unload.Milliseconds(), p.arrives, p.Tonnes, int64(p.Cost)).Scan(&id); err != nil {
			return 0, err
		}
		for i, l := range p.loads {
			// Those that are still on their way only get their place.
			if _, err := tx.Exec(ctx, `UPDATE line_load SET state = CASE WHEN state = 'stored' THEN 'aboard' ELSE state END, trip_id = $2, place = $3 WHERE id = $1`, l.ID, id, i); err != nil {
				return 0, err
			}
		}
		if err := schedule(ctx, tx, p.departs, lineStep, lineStepPayload{id, stepDeparts, p.departs.UnixMilli()}); err != nil {
			return 0, err
		}
		return id, g.spendOn(ctx, tx, companyID, "line_trip", about{carrier: &carrierID, what: fmt.Sprintf("%d loads", len(loads))}, entry{"lines", -p.Cost})
	})
}

// CancelCarrierTrip takes the plan of a trip back before it has left, and all of its money.
func (g *Game) CancelCarrierTrip(ctx context.Context, companyID, carrierID int64, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "cancel carrier", "carrier": carrierID}, func(tx pgx.Tx) (int64, error) {
		if _, err := readCarrier(ctx, tx, companyID, carrierID); err != nil {
			return 0, err
		}
		t, err := openTripOf(ctx, tx, carrierID)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && (t.state != "planned" || !g.now().Before(t.departs)) {
			return 0, ErrDeparted
		} else if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET state = 'cancelled' WHERE id = $1`, t.id); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE line_load SET state = CASE WHEN state = 'aboard' THEN 'stored' ELSE state END, trip_id = NULL, place = NULL WHERE trip_id = $1`, t.id); err != nil {
			return 0, err
		}
		return 0, bookAll(ctx, tx, companyID, g.now(), "line_trip_back", about{carrier: &carrierID}, nil, entry{"lines", t.cost})
	})
	return err
}

type lineStepPayload struct {
	TripID int64  `json:"tripId"`
	What   string `json:"what"`
	At     int64  `json:"at"` // when it is due, so that an event counts only once
}

const (
	stepDeparts = "departs"
	stepStrikes = "strikes" // the emergency
	stepDecides = "decides" // nobody has chosen in time
	stepArrives = "arrives"
)

// nextLineStep plans what is due next on a trip.
func (g *Game) nextLineStep(ctx context.Context, tx pgx.Tx, t carrierTrip) error {
	what, at := stepArrives, t.arrives
	switch {
	case t.state == "planned":
		what, at = stepDeparts, t.departs
	case t.strikes != nil && t.asked == nil:
		what, at = stepStrikes, *t.strikes
	case t.asked != nil && t.choice == nil:
		what, at = stepDecides, *t.until
	}
	return schedule(ctx, tx, at, lineStep, lineStepPayload{t.id, what, at.UnixMilli()})
}

// stepOnLine does what is due on a trip. It counts from the moment that was planned, and not from
// when the server got to it. It returns the company, or 0 if the step has counted already.
func (g *Game) stepOnLine(ctx context.Context, tx pgx.Tx, p lineStepPayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT c.company_id FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE t.id = $1`, p.TripID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("trip %d of a carrier: %w", p.TripID, err)
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	t, err := oneCarrierTrip(ctx, tx, `t.id = $1`, p.TripID)
	if err != nil {
		return 0, err
	}
	l, err := g.line(t.line)
	if err != nil {
		return 0, nil // it goes on when the line is there again, see openLines
	}
	is := func(at *time.Time) bool { return at != nil && at.UnixMilli() == p.At }
	switch {
	case p.What == stepDeparts && t.state == "planned" && is(&t.departs):
		err = g.departCarrier(ctx, tx, l, &t)
	case p.What == stepStrikes && t.state == "underway" && t.asked == nil && is(t.strikes):
		err = g.askCarrier(ctx, tx, l, &t)
	case p.What == stepDecides && t.state == "underway" && t.choice == nil && is(t.until):
		err = g.decideCarrier(ctx, tx, l, &t, l.kind.Emergency.Safe, *t.until)
	case p.What == stepArrives && t.state == "underway" && is(&t.arrives) && (t.asked == nil) == (t.choice == nil):
		return companyID, g.arriveCarrier(ctx, tx, t)
	default:
		return 0, nil
	}
	if err != nil {
		return 0, err
	}
	return companyID, g.nextLineStep(ctx, tx, t)
}

// departCarrier leaves with the loads that are there. Those that are still on their way stay behind and
// can go with another trip. The trip costs the same and goes as it was planned.
func (g *Game) departCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	isFirst := false
	if g.isLineTest {
		if err := tx.QueryRow(ctx, `SELECT NOT EXISTS (SELECT FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE c.company_id = $1 AND t.state IN ('underway', 'done'))`, t.companyID).Scan(&isFirst); err != nil {
			return err
		}
	}
	if part, does := l.kind.Emergency.Strikes(g.luck, isFirst); does {
		t.strikes = new(t.departs.Add(time.Duration(part * float64(t.drive))).Truncate(time.Millisecond))
	}
	if _, err := tx.Exec(ctx, `UPDATE line_load SET trip_id = NULL, place = NULL WHERE trip_id = $1 AND state <> 'aboard'`, t.id); err != nil {
		return err
	}
	t.state = "underway"
	if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET state = 'underway', strikes_at = $2 WHERE id = $1`, t.id, t.strikes); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE carrier SET stop = NULL WHERE id = $1`, t.carrierID)
	return err
}

// askCarrier begins the emergency. As long as nobody has chosen, the arrival counts with the safe
// choice at the last moment.
func (g *Game) askCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	safe, _ := l.kind.Emergency.Choice(l.kind.Emergency.Safe)
	t.asked = t.strikes
	t.until = new(t.asked.Add(min(g.decideWithin, g.clock.Real(sim.LineEmergencyWaits))).Truncate(time.Millisecond))
	t.arrives = t.arrivesAfter(t.until.Add(g.clock.Real(safe.Takes)).Truncate(time.Millisecond))
	_, err := tx.Exec(ctx, `UPDATE carrier_trip SET asked_at = $2, decide_until = $3, arrives_at = $4 WHERE id = $1`, t.id, t.asked, t.until, t.arrives)
	return err
}

// arrivesAfter is the arrival if it goes on at some time after an emergency.
func (t *carrierTrip) arrivesAfter(goesOn time.Time) time.Time {
	return goesOn.Add(t.drive - t.asked.Sub(t.departs) + t.unload)
}

func (g *Game) decideCarrier(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, choice string, at time.Time) error {
	c, ok := l.kind.Emergency.Choice(choice)
	if !ok {
		return Invalid("choose what to do from the list")
	}
	t.choice, t.goesOn = &choice, new(at.Add(g.clock.Real(c.Takes)).Truncate(time.Millisecond))
	t.arrives = t.arrivesAfter(*t.goesOn)
	if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET choice = $2, goes_on_at = $3, arrives_at = $4 WHERE id = $1`, t.id, choice, t.goesOn, t.arrives); err != nil {
		return err
	}
	return bookAll(ctx, tx, t.companyID, at, "line_emergency", about{carrier: &t.carrierID, what: choice}, nil, entry{"lines", -c.Price})
}

// ChooseForCarrier answers the question of an emergency. The safe choice also works without enough
// money, as if nobody had chosen.
func (g *Game) ChooseForCarrier(ctx context.Context, companyID, carrierID int64, choice string, price sim.Money, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "choose for carrier", "carrier": carrierID, "choice": choice, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := readCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		l, err := g.line(c.Line)
		if err != nil {
			return 0, err
		}
		t, err := openTripOf(ctx, tx, carrierID)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && (t.asked == nil || t.choice != nil || !g.now().Before(*t.until)) {
			return 0, ErrNoQuestion
		} else if err != nil {
			return 0, err
		}
		x, ok := l.kind.Emergency.Choice(choice)
		if !ok {
			return 0, Invalid("choose what to do from the list")
		}
		if x.Price != price {
			return 0, ErrOtherPrice
		}
		if cash, err := balance(ctx, tx, companyID); err != nil {
			return 0, err
		} else if cash < x.Price && choice != l.kind.Emergency.Safe {
			return 0, ErrTooExpensive
		}
		if err := g.decideCarrier(ctx, tx, l, &t, choice, g.now()); err != nil {
			return 0, err
		}
		return 0, g.nextLineStep(ctx, tx, t)
	})
	return err
}

// arriveCarrier puts the loads into the store at the other end, where trucks can fetch them.
func (g *Game) arriveCarrier(ctx context.Context, tx pgx.Tx, t carrierTrip) error {
	if _, err := tx.Exec(ctx, `UPDATE carrier_trip SET state = 'done' WHERE id = $1`, t.id); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier SET stop = $2 WHERE id = $1`, t.carrierID, t.to); err != nil {
		return err
	}
	loads, err := readLineLoads(ctx, tx, `l.trip_id = $1 AND l.state = 'aboard'`, t.id)
	if err != nil {
		return err
	}
	for _, l := range loads {
		o, err := readLineOrder(ctx, tx, t.companyID, l.OrderID)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE line_load SET state = 'far' WHERE id = $1`, l.ID); err != nil {
			return err
		}
		if err := g.offerLineLoad(ctx, tx, t.companyID, o, l.ID, true, t.arrives); err != nil {
			return err
		}
	}
	return nil
}
