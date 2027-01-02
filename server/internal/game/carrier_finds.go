package game

import (
	"context"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Great finds: a steam locomotive, an old plane and a steam tug that no dealer has. Everything goes as for
// the old trucks from barns, see barn.go. They are restored at a stop of their line, by people who work
// there, so nobody needs a yard. What it is exactly stays a secret until the player has opened the shed.

const (
	nextCarrierFinds  = "line_finds" // looks which companies hear of something today
	hearOfCarrierFind = "line_find_heard"
	carrierFindReady  = "line_find_ready" // a step is finished
)

// CarrierFind is one as its company sees it.
type CarrierFind struct {
	ID        int64             `json:"id"`
	State     string            `json:"state"` // "heard", "coming" or "here"
	Type      string            `json:"type"`  // train, plane or boat
	Line      string            `json:"line"`
	Stop      string            `json:"stop"`
	City      string            `json:"city"`
	From      *ToldBy           `json:"from"` // always null, it is a letter
	Words     string            `json:"words"`
	Price     sim.Money         `json:"price"`
	Until     *int64            `json:"until"`     // somebody waits, null after the purchase
	WayHours  int               `json:"wayHours"`  // of the game
	ArrivesAt *int64            `json:"arrivesAt"` // only on its way
	Shape     string            `json:"shape"`     // long, wings or hull
	Known     *KnownCarrierFind `json:"known"`     // null until the blanket is gone
	Barn      BarnState         `json:"barn"`
	Steps     []OpenStep        `json:"steps"` // that are not done, none while it is covered
	Work      *WorkOnFind       `json:"work"`  // null for none
	Why       *string           `json:"why"`   // always null, work can always begin
	CarrierID *int64            `json:"carrierId"`
}

type KnownCarrierFind struct {
	Model string `json:"model"`
	Name  string `json:"name"`
	Sign  string `json:"sign"`
}

// carrierFind is a row of the database.
type carrierFind struct {
	ID        int64
	Line      string
	Stop      string
	Price     sim.Money
	Until     time.Time
	Arrives   *time.Time
	Uncovered *time.Time
	Sign      *string
	Done      []sim.BarnStep
	Paid      sim.Money
	Step      *sim.BarnStep
	From      *time.Time
	Ends      *time.Time
	Carrier   *int64
}

const carrierFindRow = `f.id, f.line, f.stop, f.price, f.until, f.arrives_at, f.uncovered_at, coalesce((SELECT c.sign FROM carrier c WHERE c.id = f.carrier_id), f.sign), f.done, f.paid, f.step, f.step_from, f.step_until, f.carrier_id`

var findShapes = map[string]string{"train": "long", "plane": "wings", "boat": "hull"}

func (g *Game) carrierFindView(f carrierFind) (v CarrierFind, err error) {
	l, err := g.line(f.Line)
	if err != nil {
		return v, err
	}
	now, kind := g.now(), l.kind.ID
	v = CarrierFind{ID: f.ID, State: "heard", Type: kind, Line: l.id, Stop: f.Stop, City: g.atlas.cityOf(f.Stop), Words: story.FindWords(kind), Price: f.Price, WayHours: int(sim.FindWay().Hours()), Shape: findShapes[kind],
		Barn: BarnState{IsCovered: f.Uncovered == nil, Done: listed(f.Done)}, Steps: []OpenStep{}, CarrierID: f.Carrier}
	switch {
	case f.Arrives == nil:
		v.Until = milli(&f.Until)
	case f.Arrives.After(now):
		v.State, v.ArrivesAt = "coming", milli(f.Arrives)
	default:
		v.State = "here"
	}
	if f.Uncovered == nil {
		return v, nil
	}
	old := l.kind.Old()
	v.Known = &KnownCarrierFind{old.ID, story.FindNames[old.ID], *f.Sign}
	for _, s := range sim.FindSteps[kind] {
		if !slices.Contains(f.Done, s.Step) {
			v.Steps = append(v.Steps, OpenStep{s.Step, s.Price, s.Takes.Hours()})
		}
	}
	if f.Step != nil {
		v.Work = &WorkOnFind{*f.Step, f.From.UnixMilli(), f.Ends.UnixMilli()}
	}
	return v, nil
}

// CarrierFinds returns what a company has heard of, or is restoring.
func (g *Game) CarrierFinds(ctx context.Context, companyID int64) ([]CarrierFind, error) {
	if !g.HasLines() {
		return nil, ErrNotFound
	}
	now := g.now()
	rows, err := g.db.Query(ctx, `SELECT `+carrierFindRow+` FROM carrier_find f WHERE f.company_id = $1 AND f.line = ANY ($4) AND (f.bought_at IS NULL AND f.until > $2 OR f.bought_at IS NOT NULL AND (f.finished_at IS NULL OR f.finished_at > $3)) ORDER BY f.id DESC`,
		companyID, now, now.Add(-findStays), g.lineIDs())
	if err != nil {
		return nil, err
	}
	finds, err := pgx.CollectRows(rows, pgx.RowToStructByPos[carrierFind])
	if err != nil {
		return nil, err
	}
	list := []CarrierFind{}
	for _, f := range finds {
		v, err := g.carrierFindView(f)
		if err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, nil
}

func readCarrierFind(ctx context.Context, q querier, companyID, id int64) (f carrierFind, err error) {
	rows, err := q.Query(ctx, `SELECT `+carrierFindRow+` FROM carrier_find f WHERE f.id = $1 AND f.company_id = $2`, id, companyID)
	if err != nil {
		return f, err
	}
	f, err = pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[carrierFind])
	return f, missing("carrier find", err)
}

func (g *Game) seeCarrierFind(ctx context.Context, companyID, id int64) (v CarrierFind, err error) {
	f, err := readCarrierFind(ctx, g.db, companyID, id)
	if err != nil {
		return v, err
	}
	return g.carrierFindView(f)
}

// inShed carries out a command about a find.
func (g *Game) inShed(ctx context.Context, companyID, id int64, key string, request map[string]any, command func(tx pgx.Tx, l line, f carrierFind) error) (v CarrierFind, err error) {
	request["find"] = id
	if _, err := g.onLines(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		f, err := readCarrierFind(ctx, tx, companyID, id)
		if err != nil {
			return 0, err
		}
		l, err := g.line(f.Line)
		if err != nil {
			return 0, err
		}
		return 0, command(tx, l, f)
	}); err != nil {
		return v, err
	}
	return g.seeCarrierFind(ctx, companyID, id)
}

// BuyCarrierFind buys what is in the shed. It goes to the stop.
func (g *Game) BuyCarrierFind(ctx context.Context, companyID, id int64, price sim.Money, key string) (CarrierFind, error) {
	return g.inShed(ctx, companyID, id, key, map[string]any{"do": "buy carrier find", "price": price}, func(tx pgx.Tx, l line, f carrierFind) error {
		now := g.now()
		if f.Arrives != nil || !f.Until.After(now) {
			return ErrFindGone
		}
		if price != f.Price {
			return ErrOtherPrice
		}
		if err := g.spendOn(ctx, tx, companyID, "barn", about{what: "Something in an old shed"}, entry{"lines", -price}); err != nil {
			return err
		}
		_, err := tx.Exec(ctx, `UPDATE carrier_find SET bought_at = $2, arrives_at = $3, paid = $4 WHERE id = $1`, id, now, g.inGameTime(sim.FindWay()), int64(price))
		return err
	})
}

// UncoverCarrierFind shows what it is. Doing it again changes nothing, so it needs no key.
func (g *Game) UncoverCarrierFind(ctx context.Context, companyID, id int64) (v CarrierFind, err error) {
	if !g.HasLines() {
		return v, ErrNotFound
	}
	if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		if err := lockLines(ctx, tx, companyID); err != nil {
			return err
		}
		f, err := readCarrierFind(ctx, tx, companyID, id)
		switch {
		case err != nil || f.Uncovered != nil:
			return err
		case f.Arrives == nil:
			return ErrFindGone
		case f.Arrives.After(g.now()):
			return ErrNotHere
		}
		l, err := g.line(f.Line)
		if err != nil {
			return err
		}
		if err := lockSigns(ctx, tx); err != nil {
			return err
		}
		sign, err := g.freeSign(ctx, tx, l, f.Stop, g.lineLuck("sign of a find", f.ID))
		if err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE carrier_find SET uncovered_at = $2, sign = $3 WHERE id = $1`, id, g.now(), sign)
		return err
	}); err != nil {
		return v, err
	}
	return g.seeCarrierFind(ctx, companyID, id)
}

// RestoreCarrierFind begins with one step. The people there can do only one at a time.
func (g *Game) RestoreCarrierFind(ctx context.Context, companyID, id int64, step sim.BarnStep, price sim.Money, key string) (CarrierFind, error) {
	return g.inShed(ctx, companyID, id, key, map[string]any{"do": "restore carrier", "step": step, "price": price}, func(tx pgx.Tx, l line, f carrierFind) error {
		steps := sim.FindSteps[l.kind.ID]
		i := slices.IndexFunc(steps, func(s sim.BarnWork) bool { return s.Step == step })
		switch {
		case i < 0:
			return Invalid("choose a step from the list")
		case f.Uncovered == nil:
			return ErrCovered
		case slices.Contains(f.Done, step) || f.Step != nil && *f.Step == step:
			return ErrStepDone
		case f.Step != nil:
			return ErrMechanics
		case price != steps[i].Price:
			return ErrOtherPrice
		}
		name := strings.ToUpper(string(step[:1])) + string(step[1:])
		if err := g.spendOn(ctx, tx, companyID, "barn", about{what: story.FindNames[l.kind.Old().ID] + ": " + name}, entry{"lines", -price}); err != nil {
			return err
		}
		ends := g.inGameTime(steps[i].Takes)
		if _, err := tx.Exec(ctx, `UPDATE carrier_find SET step = $2, step_from = $3, step_until = $4, paid = paid + $5 WHERE id = $1`, id, step, g.now(), ends, int64(price)); err != nil {
			return err
		}
		return schedule(ctx, tx, ends, carrierFindReady, barnPayload{id, ends.UnixMilli()})
	})
}

// finishCarrierStep ends a step. After the last one, the find is a carrier of the company. It returns the
// company, or 0 if nothing has changed.
func (g *Game) finishCarrierStep(ctx context.Context, tx pgx.Tx, p barnPayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil // it goes on with the lines, see openLines
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM carrier_find WHERE id = $1`, p.FindID).Scan(&companyID); err != nil {
		return 0, err
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	f, err := readCarrierFind(ctx, tx, companyID, p.FindID)
	if err != nil || f.Step == nil || f.Ends.UnixMilli() != p.At {
		return 0, err
	}
	l, err := g.line(f.Line)
	if err != nil {
		return 0, nil
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier_find SET done = done || step, step = NULL, step_from = NULL, step_until = NULL WHERE id = $1`, f.ID); err != nil {
		return 0, err
	}
	if len(f.Done)+1 < len(sim.FindSteps[l.kind.ID]) {
		return companyID, nil
	}
	old := l.kind.Old()
	id, err := g.receiveCarrier(ctx, tx, companyID, l, old, f.Stop, new(story.FindNames[old.ID]), f.Paid, f.Sign)
	if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE carrier SET look = $2 WHERE id = $1`, id, l.kind.OldLook()); err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `UPDATE carrier_find SET carrier_id = $2, finished_at = $3 WHERE id = $1`, f.ID, id, g.now())
	return companyID, err
}

// startCarrierFinds begins with the days on which somebody can hear of something, and goes on with the work
// on those that wait, when the server starts.
func (g *Game) startCarrierFinds(ctx context.Context, tx pgx.Tx) error {
	if _, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $1, $2, '{}' WHERE NOT EXISTS (SELECT FROM game_event WHERE done_at IS NULL AND kind = $2)`, g.inGameTime(24*time.Hour), nextCarrierFinds); err != nil {
		return err
	}
	rows, err := tx.Query(ctx, `SELECT id, step_until FROM carrier_find WHERE step IS NOT NULL ORDER BY id`)
	if err != nil {
		return err
	}
	type work struct {
		ID   int64
		Ends time.Time
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[work])
	if err != nil {
		return err
	}
	for _, w := range list { // those that are planned already come twice then, and count once
		if err := schedule(ctx, tx, w.Ends, carrierFindReady, barnPayload{w.ID, w.Ends.UnixMilli()}); err != nil {
			return err
		}
	}
	return nil
}

// lookForCarrierFinds decides for every company that is active whether it hears of something today.
func (g *Game) lookForCarrierFinds(ctx context.Context, tx pgx.Tx) error {
	if !g.HasLines() {
		return nil
	}
	if err := schedule(ctx, tx, g.inGameTime(24*time.Hour), nextCarrierFinds, struct{}{}); err != nil || !g.chances {
		return err
	}
	now := g.now()
	rows, err := tx.Query(ctx, `SELECT c.id FROM company c
		WHERE EXISTS (SELECT FROM carrier_trip t JOIN carrier k ON k.id = t.carrier_id WHERE k.company_id = c.id AND t.departs_at > $1 AND t.state IN ('underway', 'done'))
			AND NOT EXISTS (SELECT FROM carrier_find f WHERE f.company_id = c.id AND (f.heard_at > $2 OR f.bought_at IS NOT NULL AND f.finished_at IS NULL)) ORDER BY c.id`, now.Add(-isActive), now.Add(-g.clock.Real(sim.BarnRests)))
	if err != nil {
		return err
	}
	companies, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range companies {
		if sim.BarnHeard(g.lineLuck("finds", now.UnixMilli(), id).Float64()) {
			if err := schedule(ctx, tx, now, hearOfCarrierFind, hearPayload{id}); err != nil {
				return err
			}
		}
	}
	return nil
}

// hearOfCarrierFind lets somebody write to a company about something near one of its lines. Each kind comes
// only once to those who buy it.
func (g *Game) hearOfCarrierFind(ctx context.Context, tx pgx.Tx, companyID int64) (int64, error) {
	if !g.HasLines() {
		return 0, nil
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	rows, err := tx.Query(ctx, `SELECT k.line FROM carrier_trip t JOIN carrier k ON k.id = t.carrier_id WHERE k.company_id = $1 AND t.state = 'done' AND k.line = ANY ($2)
		GROUP BY k.line HAVING count(*) >= $3 ORDER BY k.line`, companyID, g.lineIDs(), sim.FindTrips)
	if err != nil {
		return 0, err
	}
	lines, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	now := g.now()
	if rows, err = tx.Query(ctx, `SELECT line FROM carrier_find WHERE company_id = $1 AND (bought_at IS NOT NULL OR until > $2)`, companyID, now); err != nil {
		return 0, err
	}
	had, err := pgx.CollectRows(rows, pgx.RowTo[string])
	if err != nil {
		return 0, err
	}
	lines = slices.DeleteFunc(lines, func(id string) bool {
		l, err := g.line(id)
		return err != nil || l.kind.Old().ID == "" || slices.ContainsFunc(had, func(x string) bool { return slices.Contains(l.sameKind(), x) })
	})
	if len(lines) == 0 {
		return 0, nil
	}
	rng := g.lineLuck("find", now.UnixMilli(), companyID)
	l, err := g.line(lines[rng.IntN(len(lines))])
	if err != nil {
		return 0, err
	}
	_, err = tx.Exec(ctx, `INSERT INTO carrier_find (company_id, line, stop, price, heard_at, until) VALUES ($1, $2, $3, $4, $5, $6)`, companyID, l.id, l.stops[rng.IntN(len(l.stops))], int64(sim.FindPrice), now, g.inGameTime(sim.BarnWaits))
	return companyID, err
}
