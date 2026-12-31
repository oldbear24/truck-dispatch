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

// A drought is the first event for all companies: the rivers are too low for
// ships, so the river ports send their goods by truck. The server decides once
// every summer whether there is one, and keeps that to itself until the warning.
// Everything after the warning follows from the times of the event, so nothing
// has to happen when one state becomes the next.

const drought = "drought"

// RiverPorts are cities whose ships cannot sail during a drought. An event keeps the
// cities that it was planned with, whatever a later version has here.
var RiverPorts = []string{"berlin", "bratislava", "bydgoszcz", "dresden", "linz", "magdeburg", "regensburg", "vienna", "warsaw", "wroclaw"}

// riverPorts leaves out those behind a closed border.
func (g *Game) riverPorts() []string { return slices.DeleteFunc(slices.Clone(RiverPorts), g.isBehind) }

var (
	ErrEventRuns  = errors.New("there is a drought already, stop it first")
	ErrEventEnded = errors.New("this event has ended already")
)

// eventState is what players may know about an event after the warning.
type eventState string

const (
	eventWarning  eventState = "warning"
	eventActive   eventState = "active"
	eventRecovery eventState = "recovery"
	eventOver     eventState = "over"
)

// worldEvent is a row of the database with a number, so it is no secret. Only
// the end of an active event is one.
type worldEvent struct {
	id                        int64
	number                    int64
	kind                      string
	cities                    []string
	warns, starts, ends, over time.Time
	goal                      float64
	isEndKnown                bool
}

// publicEvent is a condition for event e, which really came or will come.
const publicEvent = `e.number IS NOT NULL AND e.starts_at < e.ends_at`

const eventRow = `e.id, coalesce(e.number, 0), e.kind, e.cities, e.warns_at, e.starts_at, e.ends_at, e.over_at, e.goal, e.is_end_known`

func scanEvent(row pgx.CollectableRow) (e worldEvent, err error) {
	err = row.Scan(&e.id, &e.number, &e.kind, &e.cities, &e.warns, &e.starts, &e.ends, &e.over, &e.goal, &e.isEndKnown)
	return e, err
}

func (e worldEvent) state(now time.Time) eventState {
	switch {
	case now.Before(e.starts):
		return eventWarning
	case now.Before(e.ends):
		return eventActive
	case now.Before(e.over):
		return eventRecovery
	}
	return eventOver
}

// planDrought decides in secret whether this summer has a drought, if nobody has
// decided it yet. It stores every decision, so there is only one.
func (g *Game) planDrought(ctx context.Context, tx pgx.Tx, today int) error {
	date, season := sim.DateOf(today), today/sim.DaysInSeason
	if date.Season != sim.Summer {
		return nil
	}
	firstDay := season * sim.DaysInSeason
	var decided, hadOne bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM world_event WHERE kind = $1 AND season = $2),
		EXISTS (SELECT FROM world_event e WHERE kind = $1 AND `+publicEvent+` AND over_at > $3)`, drought, season, g.clock.DayStart(firstDay)).
		Scan(&decided, &hadOne); err != nil || decided {
		return err
	}
	var warns, starts, ends, over *time.Time
	if first, days, ok := sim.PlanDrought(g.rng, date.Day); ok && !hadOne { // an admin may have started one
		at := func(day int) *time.Time { return new(g.clock.DayStart(firstDay + day - 1)) }
		warns, starts, ends = at(first-sim.DroughtWarning), at(first), at(first+days)
		over = new(ends.Add(g.clock.Real(sim.Recovery)))
	}
	_, err := tx.Exec(ctx, `INSERT INTO world_event (kind, season, cities, warns_at, starts_at, ends_at, over_at) VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (kind, season) DO NOTHING`, drought, season, g.riverPorts(), warns, starts, ends, over)
	return err
}

// forgetDrought drops one drought that is planned and still a secret, or with 0
// all of them. What stays is the decision that this summer has none.
func forgetDrought(ctx context.Context, tx pgx.Tx, id int64) error {
	_, err := tx.Exec(ctx, `UPDATE world_event SET warns_at = NULL, starts_at = NULL, ends_at = NULL, over_at = NULL
		WHERE kind = $1 AND number IS NULL AND warns_at IS NOT NULL AND ($2::bigint = 0 OR id = $2)`, drought, id)
	return err
}

// onTime is how late a warning may come, in game time. After a longer downtime
// the drought begins later, so that everybody still has a day to prepare.
const onTime = time.Hour

// warnOfDrought makes a planned drought public when its time has come. If too
// little is left of the summer after downtime, there is none.
func (g *Game) warnOfDrought(ctx context.Context, tx pgx.Tx, today int) error {
	now := g.now()
	var id int64
	var season int
	var warns, starts, ends time.Time
	err := tx.QueryRow(ctx, `SELECT id, season, warns_at, starts_at, ends_at FROM world_event
		WHERE kind = $1 AND number IS NULL AND warns_at <= $2 ORDER BY season DESC LIMIT 1 FOR NO KEY UPDATE`, drought, now).Scan(&id, &season, &warns, &starts, &ends)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	if late := g.clock.Game(now).Sub(g.clock.Game(warns)); late > onTime {
		first, days := today+1+sim.DroughtWarning, g.clock.Day(ends)-g.clock.Day(starts)
		if first/sim.DaysInSeason != season {
			return forgetDrought(ctx, tx, id)
		}
		if days = sim.FitDrought(sim.DateOf(first).Day, days); days == 0 {
			return forgetDrought(ctx, tx, id)
		}
		warns, starts, ends = now, g.clock.DayStart(first), g.clock.DayStart(first+days)
	}
	return g.announce(ctx, tx, id, warns, starts, ends)
}

// announce gives an event its number, and a goal that fits those who can help.
func (g *Game) announce(ctx context.Context, tx pgx.Tx, id int64, warns, starts, ends time.Time) error {
	var active int
	if err := tx.QueryRow(ctx, `SELECT count(DISTINCT k.company_id) FROM trip t JOIN truck k ON k.id = t.truck_id
		WHERE t.state <> 'cancelled' AND t.departed_at > $1`, g.gameDays(g.now(), -sim.DaysInSeason)).Scan(&active); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE world_event SET number = (SELECT coalesce(max(number), 0) + 1 FROM world_event), goal = $2,
		warns_at = $3, starts_at = $4, ends_at = $5, over_at = $6 WHERE id = $1`,
		id, sim.DroughtGoal(active), warns, starts, ends, ends.Add(g.clock.Real(sim.Recovery)))
	return err
}

// dryCities returns where the rivers have or will soon have no water, as far as
// players know it. The weather must not tell more than the warning.
func (g *Game) dryCities(ctx context.Context, tx pgx.Tx) ([]string, error) {
	rows, err := tx.Query(ctx, `SELECT unnest(cities) FROM world_event e WHERE kind = $1 AND `+publicEvent+` AND ends_at > $2`, drought, g.now())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[string])
}

// offerAid puts loads that help on the market of a city, as long as an event
// needs them: about as many as the city usually has, on top of those. The caller
// has locked the market.
func (g *Game) offerAid(ctx context.Context, tx pgx.Tx, city string, now time.Time) error {
	var event int64
	err := tx.QueryRow(ctx, `SELECT id FROM world_event e WHERE kind = $1 AND `+publicEvent+` AND starts_at <= $2 AND ends_at > $2 AND $3 = ANY (cities)`,
		drought, now, city).Scan(&event)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	character, err := characterOf(ctx, tx, city)
	if err != nil {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE event_id = $1 AND from_city = $2 AND company_id IS NULL AND expires_at > $3`,
		event, city, now).Scan(&open); err != nil {
		return err
	}
	l, err := g.lanesFrom(ctx, tx, city)
	if err != nil {
		return err
	}
	l.from, l.goods = sim.AidSender, sim.AidGoods
	usable := sim.AidRoads(l.roads)
	roads, legs := make([]sim.Road, len(usable)), make([]leg, len(usable))
	for i, n := range usable {
		roads[i], legs[i] = l.roads[n], l.legs[n]
	}
	l.roads, l.legs = roads, legs
	var offers []invention
	for range sim.Restock(g.rng, character, open) {
		if o, ok := l.invent(g.rng, sim.NewOffer); ok {
			offers = append(offers, o)
		}
	}
	return g.publishFor(ctx, tx, &event, city, now, offers)
}

// countHelp ends a drought, or opens a border, when the load of a finished trip was the last one
// that was missing. The tonnes themselves are never stored: they are the sum of
// the loads that have arrived, so none can count twice.
func (g *Game) countHelp(ctx context.Context, tx pgx.Tx, tripID int64) error {
	var event int64
	var arrived, starts, ends time.Time
	var goal float64
	var kind string
	err := tx.QueryRow(ctx, `SELECT e.id, e.kind, t.arrives_at, e.starts_at, e.ends_at, e.goal FROM trip t JOIN freight f ON f.id = t.freight_id
		JOIN world_event e ON e.id = f.event_id WHERE t.id = $1 FOR NO KEY UPDATE OF e`, tripID).Scan(&event, &kind, &arrived, &starts, &ends, &goal)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	if !arrived.Before(ends) || arrived.Before(starts) {
		return nil // it still counts for the company
	}
	// A new statement, which sees what others have delivered before the lock.
	help, err := helpIn(ctx, tx, event)
	if err != nil || help.total() < goal {
		return err
	}
	if kind == opening {
		return g.openSoon(ctx, tx, event, arrived)
	}
	_, err = tx.Exec(ctx, `UPDATE world_event SET ends_at = $2, over_at = $3 WHERE id = $1`, event, arrived, arrived.Add(g.clock.Real(sim.FastRecovery)))
	return err
}

// Helper is a company that has brought something.
type Helper struct {
	Company string `json:"company"`
	Tonnes  int    `json:"tonnes"`
}

type help struct {
	company int64
	name    string
	tonnes  float64
}

// helpList has the companies that helped in an event, the best first.
type helpList []help

func helpIn(ctx context.Context, q querier, event int64) (helpList, error) {
	rows, err := q.Query(ctx, `SELECT c.id, c.name, sum(f.tonnes) FROM freight f JOIN trip t ON t.freight_id = f.id AND t.state = 'done'
		JOIN company c ON c.id = f.company_id WHERE f.event_id = $1 GROUP BY c.id ORDER BY sum(f.tonnes) DESC, c.id`, event)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (h help, err error) {
		err = row.Scan(&h.company, &h.name, &h.tonnes)
		return h, err
	})
}

func (l helpList) total() (sum float64) {
	for _, h := range l {
		sum += h.tonnes
	}
	return sum
}

func (l helpList) of(company int64) float64 {
	for _, h := range l {
		if h.company == company {
			return h.tonnes
		}
	}
	return 0
}

const bestHelpers = 5

func (l helpList) best() []Helper {
	list := []Helper{}
	for _, h := range l[:min(len(l), bestHelpers)] {
		list = append(list, Helper{h.name, whole(h.tonnes)})
	}
	return list
}

func whole(tonnes float64) int { return int(math.Round(tonnes)) }

// WorldEvent is an event as players see it, from the warning on.
type WorldEvent struct {
	ID         int64      `json:"id"`
	Kind       string     `json:"kind"`
	State      eventState `json:"state"`
	Cities     []string   `json:"cities"`
	StartsAt   int64      `json:"startsAt"`
	EndsAt     *int64     `json:"endsAt"` // when the region has recovered. Nobody knows it before the drought itself has ended.
	GoalTonnes int        `json:"goalTonnes"`
	Tonnes     int        `json:"tonnes"`    // that have arrived, of all companies
	OwnTonnes  int        `json:"ownTonnes"` // of this company
	Helpers    []Helper   `json:"helpers"`   // the best ones
}

// worldEvents returns the droughts that are announced or not over yet. The latest
// one that is over stays until another one begins.
func (g *Game) worldEvents(ctx context.Context, companyID int64, now time.Time) ([]WorldEvent, error) {
	rows, err := g.db.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE e.kind = 'drought' AND `+publicEvent+` AND (e.over_at > $1 OR NOT EXISTS (
			SELECT FROM world_event n WHERE n.kind = 'drought' AND n.number IS NOT NULL AND n.starts_at < n.ends_at AND n.starts_at <= $1 AND (n.starts_at, n.id) > (e.starts_at, e.id)))
		ORDER BY e.starts_at, e.id`, now)
	if err != nil {
		return nil, err
	}
	events, err := pgx.CollectRows(rows, scanEvent)
	if err != nil {
		return nil, err
	}
	list := []WorldEvent{}
	for _, e := range events {
		help, err := helpIn(ctx, g.db, e.id)
		if err != nil {
			return nil, err
		}
		v := WorldEvent{ID: e.number, Kind: e.kind, State: e.state(now), Cities: e.cities, StartsAt: e.starts.UnixMilli(),
			GoalTonnes: whole(e.goal), Tonnes: whole(help.total()), OwnTonnes: whole(help.of(companyID)), Helpers: help.best()}
		if v.State == eventRecovery || v.State == eventOver {
			v.EndsAt = new(e.over.UnixMilli())
		}
		list = append(list, v)
	}
	return list, nil
}

// EventForAdmin is an event as the admin panel shows it. The owner plays too, so
// it says neither that something is planned nor when the server will end a
// drought.
type EventForAdmin struct {
	ID         int64      `json:"id"`
	Kind       string     `json:"kind"`
	State      eventState `json:"state"`
	Cities     []string   `json:"cities"`
	StartsAt   int64      `json:"startsAt"`
	EndsAt     *int64     `json:"endsAt"` // of the drought itself. Null while only the server knows it.
	OverAt     *int64     `json:"overAt"` // when the region has recovered, the same
	GoalTonnes int        `json:"goalTonnes"`
	Tonnes     int        `json:"tonnes"`
	Helpers    []Helper   `json:"helpers"`
}

func (g *Game) eventForAdmin(ctx context.Context, q querier, e worldEvent, now time.Time) (EventForAdmin, error) {
	help, err := helpIn(ctx, q, e.id)
	v := EventForAdmin{ID: e.number, Kind: e.kind, State: e.state(now), Cities: e.cities, StartsAt: e.starts.UnixMilli(),
		GoalTonnes: whole(e.goal), Tonnes: whole(help.total()), Helpers: help.best()}
	if e.isEndKnown || !now.Before(e.ends) {
		v.EndsAt, v.OverAt = new(e.ends.UnixMilli()), new(e.over.UnixMilli())
	}
	return v, err
}

const eventListLength = 20

// Events returns the latest events that are no secret, the newest first.
func (g *Game) Events(ctx context.Context) ([]EventForAdmin, error) {
	rows, err := g.db.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE e.kind = 'drought' AND `+publicEvent+` ORDER BY e.number DESC LIMIT $1`, eventListLength)
	if err != nil {
		return nil, err
	}
	events, err := pgx.CollectRows(rows, scanEvent)
	if err != nil {
		return nil, err
	}
	list, now := []EventForAdmin{}, g.now()
	for _, e := range events {
		v, err := g.eventForAdmin(ctx, g.db, e, now)
		if err != nil {
			return nil, err
		}
		list = append(list, v)
	}
	return list, nil
}

const longestByAdmin = sim.DaysInSeason // game days

// StartDrought starts a drought at any time of the year, now or one game day
// after a warning. Without a number of days, only the server knows how long it
// lasts. If the server has planned one for this summer, that one is dropped, and
// nobody gets to know.
func (g *Game) StartDrought(ctx context.Context, days *int, hasWarning bool, also func(tx pgx.Tx, e EventForAdmin) error) error {
	if days != nil && (*days < 1 || *days > longestByAdmin) {
		return Invalid(fmt.Sprintf("a drought lasts 1 to %d game days", longestByAdmin))
	}
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `SELECT FROM world FOR NO KEY UPDATE`); err != nil { // like beginDay
			return err
		}
		now := g.now()
		var runs bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM world_event e WHERE kind = $1 AND `+publicEvent+` AND over_at > $2)`, drought, now).Scan(&runs); err != nil {
			return err
		} else if runs {
			return ErrEventRuns
		}
		if err := forgetDrought(ctx, tx, 0); err != nil {
			return err
		}
		length := sim.DroughtDays(g.rng)
		if days != nil {
			length = *days
		}
		starts := now
		if hasWarning {
			starts = g.gameDays(now, sim.DroughtWarning)
		}
		ends := g.gameDays(starts, length)
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO world_event (kind, cities, warns_at, starts_at, ends_at, over_at, is_end_known) VALUES ($1, $2, $3, $4, $5, $5, $6) RETURNING id`,
			drought, g.riverPorts(), now, starts, ends, days != nil).Scan(&id); err != nil {
			return err
		}
		if err := g.announce(ctx, tx, id, now, starts, ends); err != nil {
			return err
		}
		for _, city := range g.riverPorts() { // nobody has to wait for the next hour of the markets
			if err := lockMarket(ctx, tx, city); err != nil {
				return err
			}
			if err := g.offerAid(ctx, tx, city, now); err != nil {
				return err
			}
		}
		return g.tellEvent(ctx, tx, id, now, also)
	})
}

func (g *Game) tellEvent(ctx context.Context, tx pgx.Tx, id int64, now time.Time, also func(tx pgx.Tx, e EventForAdmin) error) error {
	rows, err := tx.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE id = $1`, id)
	if err != nil {
		return err
	}
	e, err := pgx.CollectExactlyOneRow(rows, scanEvent)
	if err != nil {
		return err
	}
	v, err := g.eventForAdmin(ctx, tx, e, now)
	if err != nil {
		return err
	}
	return also(tx, v)
}

// changeEvent changes an event that is no secret and not over, and tells how it
// was before and is now.
func (g *Game) changeEvent(ctx context.Context, number int64, change func(tx pgx.Tx, e worldEvent, now time.Time) error,
	also func(tx pgx.Tx, before, after EventForAdmin) error) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		now := g.now()
		rows, err := tx.Query(ctx, `SELECT `+eventRow+` FROM world_event e WHERE e.kind = 'drought' AND e.number = $1 FOR NO KEY UPDATE`, number)
		if err != nil {
			return err
		}
		e, err := pgx.CollectOneRow(rows, scanEvent)
		if err != nil {
			return missing("event", err)
		}
		before, err := g.eventForAdmin(ctx, tx, e, now)
		if err != nil {
			return err
		}
		if err := change(tx, e, now); err != nil {
			return err
		}
		return g.tellEvent(ctx, tx, e.id, now, func(tx pgx.Tx, after EventForAdmin) error { return also(tx, before, after) })
	})
}

// EndEvent decides when a drought ends that has not ended yet. The region then
// needs the usual time to recover.
func (g *Game) EndEvent(ctx context.Context, number int64, at time.Time, also func(tx pgx.Tx, before, after EventForAdmin) error) error {
	return g.changeEvent(ctx, number, func(tx pgx.Tx, e worldEvent, now time.Time) error {
		switch {
		case !now.Before(e.ends):
			return ErrEventEnded
		case !at.After(now) || !at.After(e.starts):
			return Invalid("the end must be after now and after the start")
		case at.After(g.gameDays(now, longestByAdmin)):
			return Invalid(fmt.Sprintf("the end must be within the next %d game days", longestByAdmin))
		}
		_, err := tx.Exec(ctx, `UPDATE world_event SET ends_at = $2, over_at = $3, is_end_known = true WHERE id = $1`, e.id, at, at.Add(g.clock.Real(sim.Recovery)))
		return err
	}, also)
}

// StopEvent ends an event at once, without the days in which the region
// recovers. If there was only a warning, the event never came.
func (g *Game) StopEvent(ctx context.Context, number int64, also func(tx pgx.Tx, before, after EventForAdmin) error) error {
	return g.changeEvent(ctx, number, func(tx pgx.Tx, e worldEvent, now time.Time) error {
		if !now.Before(e.over) {
			return ErrEventEnded
		}
		_, err := tx.Exec(ctx, `UPDATE world_event SET starts_at = least(starts_at, $2), ends_at = least(ends_at, $2), over_at = $2 WHERE id = $1`, e.id, now)
		return err
	}, also)
}
