package game

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrAnswered = errors.New("you have answered this message already")
	ErrTooLate  = errors.New("it is too late for this answer, the driver has gone on")
)

const messageListLength = 50

// Message is what a driver has written from the road.
type Message struct {
	ID        int64    `json:"id"`
	At        int64    `json:"at"`
	TruckID   int64    `json:"truckId"`
	TruckName string   `json:"truckName"`
	Driver    Writer   `json:"driver"`
	Kind      string   `json:"kind"` // breakdown, trouble, too_heavy, radio, or closed and postcard, which are never a question
	Cause     string   `json:"cause"`
	Text      string   `json:"text"`
	Near      string   `json:"near"`
	IsOpen    bool     `json:"isOpen"` // an answer still changes something
	Until     int64    `json:"until"`
	Options   []Choice `json:"options"` // empty if it is not open
	HasWay    bool     `json:"hasWay"`  // around the trouble, so that there is something to decide
	Answer    *string  `json:"answer"`
	IsRead    bool     `json:"isRead"`

	Fine  *sim.Money `json:"fine"`  // that the police wants, null for everything else
	Place *string    `json:"place"` // from which a postcard comes, null for everything else

	trip, incident int64
}

type Writer struct {
	ID   int64  `json:"id"`
	Name string `json:"name"`
	Face int    `json:"face"`
	Age  int    `json:"age"`
}

// Choice is a possible answer, and what the trip will be like with it.
type Choice struct {
	ID        string    `json:"id"`
	Price     sim.Money `json:"price"`
	ArrivesAt int64     `json:"arrivesAt"`
	IsLate    *bool     `json:"isLate"` // null for an empty trip, for which nobody waits
	Profit    sim.Money `json:"profit"`

	ServiceTruck *HelperView `json:"serviceTruck"` // that somebody sends from a yard, null for all others

	FerryAt *int64 `json:"ferryAt,omitempty"` // when the next ferry of the trip leaves with this choice
}

// openMessage is a condition for message m about incident i of trip t.
const openMessage = `(m.answer IS NULL AND m.until > $2 AND t.state = 'active' AND t.plan IS NOT NULL AND (i.kind IN ('breakdown', 'too_heavy') OR coalesce(i.around->>'road', '0') <> '0'))`

// Messages returns what the drivers of a company have written, the newest first.
func (g *Game) Messages(ctx context.Context, companyID int64) ([]Message, error) {
	list := []Message{}
	err := pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		rows, err := tx.Query(ctx, `SELECT m.id, m.at, m.truck_id, k.name, d.id, d.name, d.face, d.age, coalesce(i.kind, 'postcard'), coalesce(i.cause, ''), m.text, m.near, coalesce(`+openMessage+`, false), m.until, m.answer, m.read_at IS NOT NULL, coalesce(i.around->>'road', '0') <> '0', coalesce(i.trip_id, 0), coalesce(i.id, 0),
				CASE WHEN i.kind = 'too_heavy' THEN i.fine END, m.postcard
			FROM driver_message m LEFT JOIN incident i ON i.id = m.incident_id LEFT JOIN trip t ON t.id = i.trip_id JOIN truck k ON k.id = m.truck_id JOIN driver d ON d.id = m.driver_id
			WHERE m.company_id = $1 ORDER BY m.id DESC LIMIT $3`, companyID, g.now(), messageListLength)
		if err != nil {
			return err
		}
		list, err = pgx.AppendRows(list, rows, func(row pgx.CollectableRow) (m Message, err error) {
			var at, until time.Time
			err = row.Scan(&m.ID, &at, &m.TruckID, &m.TruckName, &m.Driver.ID, &m.Driver.Name, &m.Driver.Face, &m.Driver.Age, &m.Kind, &m.Cause, &m.Text, &m.Near, &m.IsOpen,
				&until, &m.Answer, &m.IsRead, &m.HasWay, &m.trip, &m.incident, &m.Fine, &m.Place)
			m.At, m.Until, m.Options = at.UnixMilli(), until.UnixMilli(), []Choice{}
			return m, err
		})
		if err != nil {
			return err
		}
		for i := range list {
			m := &list[i]
			if !m.IsOpen {
				continue
			}
			r, err := g.readTrip(ctx, tx, m.trip, "active")
			if errors.Is(err, errNotRunning) {
				m.IsOpen = false
				continue
			} else if err != nil {
				return err
			}
			if m.Kind == breakdown {
				if r.helpers, err = g.helpers(ctx, tx, m.incident, companyID); err != nil {
					return err
				}
			}
			for _, id := range choicesOf(m.Kind) {
				if p, price, err := g.withChoice(r, m.incident, id); err == nil {
					c := Choice{ID: id, Price: price, ArrivesAt: p.arrives(g.clock).UnixMilli(), Profit: p.profit(g.clock), FerryAt: g.nextFerry(p)}
					if x := pickHelper(r.helpers, id, 0); x != nil && (id == ownHelp || id == neighbourHelp) {
						c.ServiceTruck = g.viewOfHelper(*x)
					}
					if p.freight != nil {
						c.IsLate = new(p.arrives(g.clock).After(p.freight.dueAt))
					}
					m.Options = append(m.Options, c)
				}
			}
		}
		return nil
	})
	return list, err
}

func choicesOf(kind string) []string {
	switch kind {
	case breakdown:
		return []string{sim.QuickService.ID, sim.CheapService.ID, ownHelp, neighbourHelp}
	case tooHeavy:
		return []string{sim.QuickHelp.ID, sim.CheapHelp.ID}
	}
	return []string{waitHere, goAround}
}

// choose changes a happening as the player has decided now. The helpers are those that could
// come to a breakdown.
func (g *Game) choose(p plan, h *happening, choice string, helpers []helper) error {
	h.choice = choice
	switch {
	case h.canGoAround() && choice == waitHere:
	case h.canGoAround() && choice == goAround && h.around != nil && h.around.RoadID != 0:
		way := *h.around
		way.AheadMs = g.leftTo(p, h.leg, ms(way.AtMs)).Milliseconds()
		h.around = &way
	case h.kind == breakdown && (choice == sim.QuickService.ID || choice == sim.CheapService.ID):
		service := sim.CheapService
		if choice == sim.QuickService.ID {
			service = sim.QuickService
		}
		takes := sim.Breakdowns[slices.IndexFunc(sim.Breakdowns, func(b sim.Breakdown) bool { return b.ID == h.cause })].Takes
		h.hold, h.price = g.gameTime(g.now().Sub(h.happened))+service.Comes+takes, service.Price
	case h.kind == breakdown && (choice == ownHelp || choice == neighbourHelp):
		x, b := pickHelper(helpers, choice, 0), sim.Breakdown{}
		if x == nil {
			return Invalid("no service truck near by is free now")
		}
		b, _ = sim.BreakdownByID(h.cause)
		h.hold, h.price = g.gameTime(g.now().Sub(h.happened))+x.comes()+b.Takes, x.price()
	case h.kind == tooHeavy && (choice == sim.QuickHelp.ID || choice == sim.CheapHelp.ID):
		help := sim.CheapHelp
		if choice == sim.QuickHelp.ID {
			help = sim.QuickHelp
		}
		// The police may still be at it.
		h.hold, h.price = g.gameTime(max(g.now().Sub(h.happened), 0))+help.Comes, help.Price
	default:
		return Invalid("this answer is not possible here")
	}
	return nil
}

// canGoAround reports whether the driver asks "wait, or go around?".
func (h happening) canGoAround() bool { return h.kind == trouble || h.kind == warned }

// withChoice works out what a trip will be like with an answer. For a check, that is
// without the police, because nobody knows whether it will be there.
func (g *Game) withChoice(r running, incident int64, choice string) (plan, sim.Money, error) {
	list := slices.Clone(r.plan.happenings)
	i := slices.IndexFunc(list, func(h happening) bool { return h.id == incident })
	if i < 0 {
		return plan{}, 0, ErrNotFound
	}
	if err := g.choose(r.plan, &list[i], choice, r.helpers); err != nil {
		return plan{}, 0, err
	}
	_, p := g.again(r, list, g.now())
	return p, list[i].price, nil
}

// Answer tells a driver what to do. The same answer again changes nothing.
func (g *Game) Answer(ctx context.Context, companyID, messageID int64, choice string) error {
	return g.AnswerWith(ctx, companyID, messageID, choice, 0)
}

// AnswerWith is the same for a player who has seen which service truck comes. If that one
// has got something else to do by now, nothing happens. With 0, it is the nearest one.
func (g *Game) AnswerWith(ctx context.Context, companyID, messageID int64, choice string, serviceTruck int64) error {
	var truck int64
	isSecret := false
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var trip, incident int64
		if err := tx.QueryRow(ctx, `SELECT i.trip_id, i.id FROM driver_message m JOIN incident i ON i.id = m.incident_id WHERE m.id = $1 AND m.company_id = $2`,
			messageID, companyID).Scan(&trip, &incident); err != nil {
			return missing("message", err)
		}
		r, locked := g.lockTrip(ctx, tx, trip)
		if locked != nil && !errors.Is(locked, errNotRunning) {
			return locked
		}
		// Only now, because somebody else may have answered while this one waited.
		var before *string
		var until time.Time
		if err := tx.QueryRow(ctx, `SELECT answer, until FROM driver_message WHERE id = $1`, messageID).Scan(&before, &until); err != nil {
			return err
		}
		now := g.now()
		switch {
		case before != nil && *before == choice:
			return nil
		case before != nil:
			return ErrAnswered
		case locked != nil || !until.After(now):
			return ErrTooLate
		}
		i := slices.IndexFunc(r.plan.happenings, func(h happening) bool { return h.id == incident })
		if i < 0 {
			return ErrTooLate
		}
		h := r.plan.happenings[i]
		if t := r.facts.Turn; choice == goAround && t != nil && h.around != nil && t.UntilMs >= 0 && h.leg == t.Leg && h.around.BackMs > t.UntilMs {
			return ErrTooLate // that road does not lead to where the vehicle stops
		}
		var sent *helper
		if h.kind == breakdown && (choice == ownHelp || choice == neighbourHelp) {
			list, err := g.lockHelpers(ctx, tx, incident, companyID)
			if err != nil {
				return err
			}
			if sent = pickHelper(list, choice, serviceTruck); sent == nil {
				return ErrServiceBusy
			}
			r.helpers = []helper{*sent}
		}
		if err := g.choose(r.plan, &h, choice, r.helpers); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE incident SET choice = $2, hold_ms = $3, price = $4, around = $5 WHERE id = $1`, incident, choice, h.hold.Milliseconds(), int64(h.price), h.around); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `UPDATE driver_message SET answer = $2, answered_at = $3, read_at = coalesce(read_at, $3) WHERE id = $1`, messageID, choice, now); err != nil {
			return err
		}
		truck = r.truckID
		if isSecret = h.kind == warned; isSecret && choice == waitHere {
			return nil // as planned
		}
		seen := r.track.coverUntilItStands(now)
		// One other road for a leg is enough, so a second question there has no
		// other answer any more.
		if choice == goAround {
			if _, err := tx.Exec(ctx, `UPDATE incident SET around = '{"road": 0}' WHERE trip_id = $1 AND leg = $2 AND id <> $3 AND kind IN ('trouble', 'radio') AND choice IS NULL`, r.id, h.leg, incident); err != nil {
				return err
			}
		}
		p, err := g.replan(ctx, tx, r, now)
		if errors.Is(err, errPast) {
			return ErrTooLate
		} else if err != nil {
			return err
		}
		if sent != nil {
			return g.sendHelper(ctx, tx, *sent, p, incident)
		}
		if !isSecret {
			return nil
		}
		return g.hide(ctx, tx, r.id, seen, now)
	})
	if err != nil || truck == 0 {
		return err
	}
	if isSecret { // that there is a check, and that somebody has heard of it
		g.OnNextChange(companyID, truck)
	} else {
		g.OnTruckChange(truck)
	}
	g.wakeWorker()
	return nil
}

// ReadMessages notes that the player has seen all messages up to one.
func (g *Game) ReadMessages(ctx context.Context, companyID, upTo int64) error {
	rows, err := g.db.Query(ctx, `SELECT id FROM driver_message WHERE company_id = $1 AND id <= $2 AND read_at IS NULL ORDER BY id`, companyID, upTo)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	// One by one, because an answer changes several messages of a trip, too. Two
	// that each hold what the other one wants would wait for ever.
	for _, id := range list {
		if _, err := g.db.Exec(ctx, `UPDATE driver_message SET read_at = $2 WHERE id = $1 AND read_at IS NULL`, id, g.now()); err != nil {
			return err
		}
	}
	if len(list) > 0 {
		g.OnNextChange(companyID, 0)
	}
	return nil
}

// MessageCount says how many messages wait for the player.
type MessageCount struct {
	Open   int `json:"open"` // an answer still changes something
	Unread int `json:"unread"`
}

func (g *Game) CountMessages(ctx context.Context, companyID int64) (c MessageCount, err error) {
	err = g.db.QueryRow(ctx, `SELECT count(*) FILTER (WHERE `+openMessage+`), count(*) FILTER (WHERE m.read_at IS NULL)
		FROM driver_message m LEFT JOIN incident i ON i.id = m.incident_id LEFT JOIN trip t ON t.id = i.trip_id WHERE m.company_id = $1 AND (m.read_at IS NULL OR m.until > $2)`, companyID, g.now()).
		Scan(&c.Open, &c.Unread)
	return c, err
}
