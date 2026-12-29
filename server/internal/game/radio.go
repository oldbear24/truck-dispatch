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

// When a truck has come to a weight check, its driver warns the others on the radio. The
// own company always hears it, and so does every company with a truck whose way still
// leads past that check. They learn where the police was seen and when, and nothing else:
// not how long it stays, and not who was there. All others must not notice anything, see
// checks.go.

const (
	// Kind of an incident: a truck that is too heavy has heard of a check on its way. It
	// does not stop the truck, but it can take another road.
	warned = "radio"

	radioWarns = "radio_warns" // a trip may lead past a check of which somebody has warned
)

type warningPayload struct {
	TripID  int64 `json:"tripId"`
	CheckID int64 `json:"checkId"`
	At      int64 `json:"at"` // when the other truck was there
	By      int64 `json:"by"` // its company
}

// Heard is a weight check of which a company has heard.
type Heard struct {
	ID      int64   `json:"id"`
	Kind    string  `json:"kind"`
	Lon     float64 `json:"lon"`
	Lat     float64 `json:"lat"`
	Near    string  `json:"near"`
	HeardAt int64   `json:"heardAt"`
	Until   int64   `json:"until"` // always as long after it, so it tells nothing about the police
	ByOwn   bool    `json:"byOwn"`

	stop string
}

// HeardNear is what a quote says about it.
type HeardNear struct {
	Near    string `json:"near"`
	HeardAt int64  `json:"heardAt"`
}

// Radio returns what a company has heard lately, also if the police has gone by now.
func (g *Game) Radio(ctx context.Context, companyID int64) ([]Heard, error) {
	return g.heardBy(ctx, g.db, companyID)
}

func (g *Game) heardBy(ctx context.Context, q querier, companyID int64) ([]Heard, error) {
	lasts := g.clock.Real(sim.WarnedFor)
	rows, err := q.Query(ctx, `SELECT w.public_id, c.stop_id, c.lon, c.lat, w.heard_at, w.by_own FROM radio w JOIN trouble c ON c.id = w.check_id
		WHERE w.company_id = $1 AND w.heard_at > $2 ORDER BY w.heard_at, w.public_id`, companyID, g.now().Add(-lasts))
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (h Heard, err error) {
		var at time.Time
		err = row.Scan(&h.ID, &h.stop, &h.Lon, &h.Lat, &at, &h.ByOwn)
		h.Kind, h.Near, h.HeardAt, h.Until = WeightCheck, nearStop(h.stop), at.UnixMilli(), at.Add(lasts).UnixMilli()
		return h, err
	})
	if list == nil {
		list = []Heard{}
	}
	return list, err
}

// warn lets the driver of a truck at a check tell it on the radio.
func (g *Game) warn(ctx context.Context, tx pgx.Tx, r running, checkID int64, at time.Time) error {
	rows, err := tx.Query(ctx, `SELECT t.id FROM trip t WHERE t.state = 'active' AND t.plan IS NOT NULL AND t.id <> $2 AND `+passesCheck+` ORDER BY t.id`, checkID, r.id)
	if err != nil {
		return err
	}
	trips, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, trip := range trips {
		if err := schedule(ctx, tx, at, radioWarns, warningPayload{trip, checkID, at.UnixMilli(), r.companyID}); err != nil {
			return err
		}
	}
	_, err = hears(ctx, tx, r.companyID, checkID, at, true) // last, because others can wait for this row
	return err
}

// hears notes a warning, and reports whether it is newer than what the company knew.
func hears(ctx context.Context, tx pgx.Tx, companyID, checkID int64, at time.Time, byOwn bool) (bool, error) {
	tag, err := tx.Exec(ctx, `INSERT INTO radio (company_id, check_id, heard_at, by_own) VALUES ($1, $2, $3, $4)
		ON CONFLICT (company_id, check_id) DO UPDATE SET heard_at = excluded.heard_at, by_own = excluded.by_own WHERE radio.heard_at < excluded.heard_at`, companyID, checkID, at, byOwn)
	return err == nil && tag.RowsAffected() > 0, err
}

// hearWarning lets the driver of another truck hear a warning, if his way still leads
// past that place. If his truck is too heavy, he asks what to do. It returns his company
// if there is something new for it.
func (g *Game) hearWarning(ctx context.Context, tx pgx.Tx, e warningPayload) (owner int64, err error) {
	r, err := g.lockTrip(ctx, tx, e.TripID)
	if errors.Is(err, errNotRunning) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	at := time.UnixMilli(e.At)
	var stop string
	if err := tx.QueryRow(ctx, `SELECT stop_id FROM trouble WHERE id = $1`, e.CheckID).Scan(&stop); err != nil {
		return 0, err
	}
	if slices.ContainsFunc(r.plan.happenings, func(h happening) bool { return h.kind == check && h.trouble == e.CheckID }) {
		return 0, nil // it was there itself
	}
	legNo, point, passes := g.comesBy(r.plan, stop, at)
	if !passes || r.departed.After(at) {
		return 0, nil
	}
	isNew := false
	if r.isTooHeavy(legNo) {
		if isNew, err = g.askAboutCheck(ctx, tx, r, e.CheckID, stop, legNo, point, at); err != nil {
			return 0, err
		}
	}
	if r.companyID != e.By { // that one has heard its own driver
		isNews, err := hears(ctx, tx, r.companyID, e.CheckID, at, false)
		if err != nil {
			return 0, err
		}
		isNew = isNew || isNews
	}
	if !isNew {
		return 0, nil
	}
	return r.companyID, nil
}

// comesBy finds where a vehicle comes by a stop right at its road after some moment.
func (g *Game) comesBy(p plan, stop string, after time.Time) (legNo int, point time.Duration, ok bool) {
	for i, l := range p.legs {
		for _, s := range l.Stops {
			if s.In != 0 || s.ID != stop || s.At <= 0 {
				continue
			}
			if t, ok := g.leaves(p, i, ms(s.At)); ok && t.After(after) {
				return i, ms(s.At), true
			}
		}
	}
	return 0, 0, false
}

// askAboutCheck lets a driver ask whether he should go around a check. Without an answer,
// he drives on. That is all that happens as long as nobody answers, so the plan does not
// change.
func (g *Game) askAboutCheck(ctx context.Context, tx pgx.Tx, r running, checkID int64, stop string, legNo int, point time.Duration, at time.Time) (bool, error) {
	until, _, ok := g.when(r.plan, legNo, point)
	if !ok || !until.After(g.now()) {
		return false, nil // the server was away, and the truck has gone on
	}
	var id int64
	err := tx.QueryRow(ctx, `INSERT INTO incident (trip_id, kind, cause, trouble_id, leg, at_ms, happened_at, hold_ms) VALUES ($1, $2, $3, $4, $5, $6, $7, 0)
		ON CONFLICT (trip_id, trouble_id, kind) DO NOTHING RETURNING id`, r.id, warned, WeightCheck, checkID, legNo, point.Milliseconds(), at).Scan(&id)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil // one question about each check is enough
	} else if err != nil {
		return false, err
	}
	if err := g.write(ctx, tx, r, id, story.Warned, nearStop(stop), at, until); err != nil {
		return false, err
	}
	g.lookAround()
	return true, nil
}

// lookAround wakes up whoever looks for other roads.
func (g *Game) lookAround() {
	select {
	case g.look <- struct{}{}:
	default:
	}
}

// heardOn returns the first check on the road of a load of which the company has heard.
func heardOn(list []Heard, legs []leg) *HeardNear {
	for _, l := range legs {
		if !l.Loaded {
			continue // an empty truck is never too heavy
		}
		for _, s := range l.Stops {
			if s.In != 0 || s.At <= 0 {
				continue
			}
			if i := slices.IndexFunc(list, func(h Heard) bool { return h.stop == s.ID }); i >= 0 {
				return &HeardNear{list[i].Near, list[i].HeardAt}
			}
		}
	}
	return nil
}
