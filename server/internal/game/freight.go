package game

import (
	"context"
	"errors"
	"math/rand/v2"
	"strconv"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

var (
	ErrFreightGone      = errors.New("this freight is no longer available")
	ErrFreightElsewhere = errors.New("this freight waits in another city, and vans cannot drive there empty first")
	ErrNoMoney          = errors.New("not enough money for an empty trip, take a paid one instead")
)

// globalSource is the random source of the running program. Unlike a seeded
// one, it may be used by several goroutines.
type globalSource struct{}

func (globalSource) Uint64() uint64 { return rand.Uint64() }

type freightOrder struct {
	id        int64
	vehicle   string        // type
	handling  time.Duration // to load it, and the same again to unload it
	from      string        // city
	to        string
	fromPlace string
	toPlace   string
	road      *int64 // the one for which the offer was made, nil if nobody has noted it
	reward    sim.Money
	dueAt     time.Time
	tonnes    float64
	trailer   sim.TrailerKind // that it needs. A van does not care.

	isTraining bool // the first trip of a company, on which nothing bad happens
}

// inSight is a condition for freight that the company in $1 may know about: a
// truck of its own stands in the city, is on its way there or will come with one
// of its first next loads. Giving a next load back costs a fee, so nobody books one
// only to look, see sim.CancelFee. An empty drive is free to give back, so it shows
// nothing before the truck leaves. Nobody sees the training trip of another
// company.
var inSight = `(CASE WHEN own_for IS NOT NULL THEN own_for = $1 ELSE (training_for IS NULL OR training_for = $1) AND from_city IN (
	SELECT k.city_id FROM truck k WHERE k.company_id = $1
	UNION ALL
	SELECT t.to_city FROM truck k JOIN trip t ON t.truck_id = k.id AND t.state = 'active' AND t.opens_market
	WHERE k.company_id = $1
	UNION ALL
	SELECT nf.to_city FROM truck k JOIN booking b ON b.truck_id = k.id AND b.state = 'waiting' JOIN freight nf ON nf.id = b.freight_id
	WHERE k.company_id = $1 AND (SELECT count(*) FROM booking x WHERE x.truck_id = b.truck_id AND x.state = 'waiting' AND x.freight_id IS NOT NULL AND x.seq <= b.seq) <= ` + strconv.Itoa(sim.MarketsAhead) + `
	UNION ALL
	` + officeSees + `) END)`

// openFreight reads an offer that can still be taken. One that the company
// cannot see counts as gone, so that nobody can find it by trying numbers.
func (g *Game) openFreight(ctx context.Context, q querier, companyID, id int64) (freightOrder, error) {
	f := freightOrder{id: id}
	var reward, handling int64
	err := q.QueryRow(ctx, `SELECT vehicle, handling_ms, from_city, to_city, from_place, to_place, road_id, reward, due_at, training_for IS NOT NULL, tonnes, trailer FROM freight
		WHERE `+inSight+` AND id = $2 AND company_id IS NULL AND expires_at > $3`, companyID, id, g.now()).
		Scan(&f.vehicle, &handling, &f.from, &f.to, &f.fromPlace, &f.toPlace, &f.road, &reward, &f.dueAt, &f.isTraining, &f.tonnes, &f.trailer)
	if errors.Is(err, pgx.ErrNoRows) {
		return f, ErrFreightGone
	}
	f.reward, f.handling = sim.Money(reward), time.Duration(handling)*time.Millisecond
	return f, err
}

// take removes the offer of a plan from the market, for one company only. If it
// was the last one in its city, a new one takes its place at once, and vans
// that stand where it was find another one there.
func (g *Game) take(ctx context.Context, tx pgx.Tx, companyID int64, p plan) error {
	if err := lockMarket(ctx, tx, p.freight.from); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE freight SET company_id = $2, old_fee = false WHERE id = $1 AND company_id IS NULL AND expires_at > $3`,
		p.freight.id, companyID, p.ordered)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrFreightGone
	}
	if isSight(p.freight.toPlace) {
		if err := g.restSight(ctx, tx, p.freight.toPlace, p.ordered); err != nil {
			return err
		}
	}
	if p.freight.vehicle == sim.Van.ID {
		return g.offerErrands(ctx, tx, p.freight.from, p.ordered, 0)
	}
	return g.keepOneOpen(ctx, tx, p.freight.from, p.ordered)
}

// Freight is an offer on the market.
type Freight struct {
	ID        int64     `json:"id"`
	Vehicle   string    `json:"vehicle"`  // the type that can take it, and no other
	Training  bool      `json:"training"` // the first trip of this company, which stays until another one is finished
	From      string    `json:"from"`     // city
	To        string    `json:"to"`
	FromPlace string    `json:"fromPlace"`
	ToPlace   string    `json:"toPlace"`
	Cargo     string    `json:"cargo"`
	Tonnes    float64   `json:"tonnes"`
	Reward    sim.Money `json:"reward"`
	Meters    int64     `json:"meters"`  // with the load, without a short drive to it
	RouteID   *string   `json:"routeId"` // null until the road is known, only for offers from an older version
	ExpiresAt int64     `json:"expiresAt"`
	DueAt     int64     `json:"dueAt"`
	Event     *string   `json:"event"` // the kind of event in which this load helps, or null

	Trailer  *sim.TrailerKind `json:"trailer"`  // that it needs, null for a van
	TooHeavy float64          `json:"tooHeavy"` // tonnes above the limit, 0 for most

	IsOwn bool `json:"isOwn"` // from the own warehouse, so nobody else can take it

	LineLoad *int64 `json:"lineLoad,omitempty"` // for an own train, or from it

	Ferry *string `json:"ferry,omitempty"` // that its road takes
}

// Market returns the open offers that a company may know about.
func (g *Game) Market(ctx context.Context, companyID int64) ([]Freight, error) {
	rows, err := g.db.Query(ctx, `SELECT id, vehicle, training_for IS NOT NULL, from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters,
			(SELECT r.public_id::text FROM route_cache r WHERE r.id = coalesce(freight.road_id, (SELECT c.id FROM route_cache c
				WHERE c.from_place = freight.from_place AND c.to_place = freight.to_place AND c.vehicle_class = $3::jsonb->>freight.vehicle AND NOT c.is_replaced))),
			expires_at, due_at, (SELECT e.kind FROM world_event e WHERE e.id = freight.event_id),
			CASE WHEN vehicle = 'truck' THEN trailer END, own_for IS NOT NULL, line_load, (SELECT r.sea->>'ferry' FROM route_cache r WHERE r.id = freight.road_id)
		FROM freight WHERE `+inSight+` AND company_id IS NULL AND expires_at > $2
			-- Of a whole boat of loads, only the next ones.
			AND (line_load IS NULL OR (SELECT o.loads <= $4 OR $5 > (SELECT count(*) FROM line_load b JOIN freight h ON h.id = b.freight_id AND h.company_id IS NULL WHERE b.order_id = l.order_id AND b.state = l.state AND b.id < l.id)
				FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.id = freight.line_load))
		ORDER BY from_city, reward DESC, id`,
		companyID, g.now(), roadClass, smallLineOrder, lineLoadsShown)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (f Freight, err error) {
		var expires, due time.Time
		var reward int64
		err = row.Scan(&f.ID, &f.Vehicle, &f.Training, &f.From, &f.To, &f.FromPlace, &f.ToPlace, &f.Cargo, &f.Tonnes, &reward, &f.Meters, &f.RouteID, &expires, &due, &f.Event, &f.Trailer, &f.IsOwn, &f.LineLoad, &f.Ferry)
		f.TooHeavy = sim.TooHeavy(f.Tonnes)
		f.Reward, f.ExpiresAt, f.DueAt = sim.Money(reward), expires.UnixMilli(), due.UnixMilli()
		return f, err
	})
}

// Transaction is one line of a company's bank statement.
type Transaction struct {
	ID      int64          `json:"id"`
	At      int64          `json:"at"`
	Kind    string         `json:"kind"`
	From    *string        `json:"from"` // of the trip, if there is one
	To      *string        `json:"to"`
	Amount  sim.Money      `json:"amount"`
	Balance sim.Money      `json:"balance"` // afterwards
	Parts   map[string]int `json:"parts"`   // by account, positive is a gain
	Reason  *string        `json:"reason"`  // of a correction by an admin, or why a lease has ended, otherwise null
	Vehicle *string        `json:"vehicle"` // name of the one that was bought, leased or decorated, otherwise null

	Trailer *sim.TrailerKind `json:"trailer"` // that was bought, leased or sold, otherwise null

	Yard *string `json:"yard"`           // city of the yard that it is about, otherwise null
	What *string `json:"what"`           // in that yard or on that land, such as "Workshop, level 2"
	Land *string `json:"land,omitempty"` // the stop of a line where the land is that it is about. Not there for all others.

	Line *string `json:"line,omitempty"` // of an own train, plane or boat, and of what belongs to it. Not there for all others.
}

type Finance struct {
	Balance      sim.Money     `json:"balance"`
	Transactions []Transaction `json:"transactions"` // newest first
}

const statementLength = 100

// Finance returns a company's balance and its latest transactions.
func (g *Game) Finance(ctx context.Context, companyID int64) (Finance, error) {
	rows, err := g.db.Query(ctx, `
		SELECT * FROM (
			SELECT t.id, t.at, t.kind, p.from_city, p.to_city, c.amount,
				(sum(c.amount) OVER (ORDER BY t.id))::bigint,
				(SELECT json_object_agg(e.account, -e.amount) FROM ledger_entry e WHERE e.transaction_id = t.id AND e.account <> 'cash'), k.name, t.reason,
				(SELECT r.kind FROM trailer r WHERE r.id = t.trailer_id), (SELECT y.city_id FROM yard y WHERE y.id = t.yard_id), t.what,
				coalesce((SELECT x.line FROM carrier x WHERE x.id = t.carrier_id), (SELECT x.line FROM line_order x WHERE x.id = t.line_order), (SELECT x.line FROM line_land x WHERE x.id = t.land_id)),
				(SELECT x.stop FROM line_land x WHERE x.id = t.land_id)
			FROM money_transaction t
			JOIN ledger_entry c ON c.transaction_id = t.id AND c.account = 'cash'
			LEFT JOIN trip p ON p.id = t.trip_id
			LEFT JOIN truck k ON k.id = t.truck_id
			WHERE t.company_id = $1
		) ORDER BY id DESC LIMIT $2`, companyID, statementLength)
	if err != nil {
		return Finance{}, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (t Transaction, err error) {
		var at time.Time
		var amount, after int64
		var stop *string
		err = row.Scan(&t.ID, &at, &t.Kind, &t.From, &t.To, &amount, &after, &t.Parts, &t.Vehicle, &t.Reason, &t.Trailer, &t.Yard, &t.What, &t.Line, &stop)
		if stop != nil {
			t.Land = new(g.placeOf(*stop).Name)
		}
		t.At, t.Amount, t.Balance = at.UnixMilli(), sim.Money(amount), sim.Money(after)
		return t, err
	})
	f := Finance{Transactions: list}
	if len(list) > 0 {
		f.Balance = list[0].Balance
	}
	return f, err
}
