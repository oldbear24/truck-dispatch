package game

import (
	"context"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// LineView is a line as one company sees it. All metres count from its first stop.
type LineView struct {
	ID         string          `json:"id"`
	Kind       string          `json:"kind"`
	Stops      []LineStop      `json:"stops"`
	Meters     int64           `json:"meters"`
	Points     [][2]float64    `json:"points"`
	Models     []LineModel     `json:"models"`
	Departures []int64         `json:"departures"`
	ClosesMs   int64           `json:"closesMs"`
	Carriers   []CarrierView   `json:"carriers"`
	Offers     []LineOrderView `json:"offers"`
	Orders     []LineOrderView `json:"orders"`
}

type LineStop struct {
	ID    string     `json:"id"`
	Place string     `json:"place"`
	City  string     `json:"city"`
	Name  string     `json:"name"`
	At    [2]float64 `json:"at"`
}

type LineModel struct {
	ID          string    `json:"id"`
	Name        string    `json:"name"`
	Price       sim.Money `json:"price"`
	MaxLoads    int       `json:"maxLoads"`
	MaxTonnes   float64   `json:"maxTonnes"`
	EmptyTonnes float64   `json:"emptyTonnes"`
	FastKmh     int       `json:"fastKmh"`
	SlowKmh     int       `json:"slowKmh"`
}

type CarrierView struct {
	ID     int64            `json:"id"`
	Number int              `json:"number"`
	Model  string           `json:"model"`
	Stop   *string          `json:"stop"` // null on the way
	Trip   *CarrierTripView `json:"trip"`
}

type CarrierTripView struct {
	ID        int64          `json:"id"`
	From      string         `json:"from"`
	To        string         `json:"to"`
	State     string         `json:"state"`
	DepartsAt int64          `json:"departsAt"`
	ArrivesAt int64          `json:"arrivesAt"`
	Loads     []int64        `json:"loads"`
	Tonnes    float64        `json:"tonnes"`
	Cost      sim.Money      `json:"cost"`
	Parts     []LinePart     `json:"parts"`
	Emergency *EmergencyView `json:"emergency"`
}

// LinePart says where a carrier is at which time. While it stands, both places are the same.
type LinePart struct {
	StartsAt   int64 `json:"startsAt"`
	EndsAt     int64 `json:"endsAt"`
	FromMeters int64 `json:"fromMeters"`
	ToMeters   int64 `json:"toMeters"`
}

type EmergencyView struct {
	Kind        string       `json:"kind"`
	At          int64        `json:"at"`
	DecideUntil int64        `json:"decideUntil"`
	Meters      int64        `json:"meters"`
	Choices     []ChoiceView `json:"choices"`
	Safe        string       `json:"safe"`
	Chosen      *string      `json:"chosen"`
	GoesOnAt    *int64       `json:"goesOnAt"`
}

type ChoiceView struct {
	ID    string    `json:"id"`
	Price sim.Money `json:"price"`
	Lasts int64     `json:"lasts"`
}

type LineOrderView struct {
	ID          int64          `json:"id"`
	From        string         `json:"from"`
	To          string         `json:"to"`
	FromPlace   string         `json:"fromPlace"`
	ToPlace     string         `json:"toPlace"`
	Cargo       string         `json:"cargo"`
	Loads       int            `json:"loads"`
	Tonnes      float64        `json:"tonnes"`
	Pay         sim.Money      `json:"pay"`
	ExpiresAt   int64          `json:"expiresAt"`
	DueMs       int64          `json:"dueMs"`
	DueAt       *int64         `json:"dueAt"`
	State       string         `json:"state"`
	Hire        HireViews      `json:"hire"`
	GiveBackFee sim.Money      `json:"giveBackFee"`
	Items       []LineLoadView `json:"items"`
	Paid        *sim.Money     `json:"paid"`
	Penalty     *sim.Money     `json:"penalty"`
}

// HireViews are the prices of hired trucks for one load, to the stop and away from the other one.
type HireViews struct {
	First HireView `json:"first"`
	Last  HireView `json:"last"`
}

type HireView struct {
	Price  sim.Money `json:"price"`
	Meters int64     `json:"meters"`
	Lasts  int64     `json:"lasts"`
}

type LineLoadView struct {
	ID        int64   `json:"id"`
	State     string  `json:"state"`
	By        *string `json:"by"`
	FreightID *int64  `json:"freightId"`
	Carrier   *int64  `json:"carrier"`
	ArrivesAt *int64  `json:"arrivesAt"`
}

const lineOrdersShown = 10 // of those that are over

// Lines returns all lines, with the carriers and orders of one company and the offers for everybody.
func (g *Game) Lines(ctx context.Context, companyID int64) (list []LineView, err error) {
	if !g.HasLines() {
		return nil, ErrNotFound
	}
	list = []LineView{}
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		for _, l := range g.lines {
			v := LineView{ID: l.id, Kind: l.kind.ID, Meters: l.way.Meters, Points: l.way.Points, Departures: []int64{}, ClosesMs: g.clock.Real(l.kind.Closes).Milliseconds()}
			for _, id := range l.stops {
				p := g.placeOf(id)
				v.Stops = append(v.Stops, LineStop{ID: id, Place: id, City: g.atlas.cityOf(id), Name: p.Name, At: [2]float64{p.Lon, p.Lat}})
			}
			for _, m := range l.kind.Models {
				v.Models = append(v.Models, LineModel{m.ID, m.Name, m.Price, m.MaxLoads, m.MaxTonnes, m.Empty, m.Fast, m.Slow})
			}
			for _, t := range g.departures(l.kind, lineDepartures) {
				v.Departures = append(v.Departures, t.UnixMilli())
			}
			var err error
			if v.Carriers, err = g.carrierViews(ctx, tx, l, companyID); err != nil {
				return err
			}
			if v.Offers, err = g.lineOrderViews(ctx, tx, `o.line = $1 AND o.state = 'open' AND o.expires_at > $2`, `o.is_easy DESC, o.id`, l.id, g.now()); err != nil {
				return err
			}
			if v.Orders, err = g.lineOrderViews(ctx, tx, `o.line = $1 AND o.company_id = $2 AND (o.state = 'taken' OR o.id IN (SELECT x.id FROM line_order x WHERE x.line = $1 AND x.company_id = $2 AND x.state IN ('done', 'given_back') ORDER BY x.ended_at DESC, x.id DESC LIMIT $3))`,
				`o.state <> 'taken', o.due_at, o.id`, l.id, companyID, lineOrdersShown); err != nil {
				return err
			}
			list = append(list, v)
		}
		return nil
	})
	return list, err
}

func (g *Game) carrierViews(ctx context.Context, q querier, l line, companyID int64) ([]CarrierView, error) {
	rows, err := q.Query(ctx, `SELECT `+carrierRow+` FROM carrier c WHERE c.company_id = $1 AND c.line = $2 ORDER BY c.number`, companyID, l.id)
	if err != nil {
		return nil, err
	}
	stored, err := pgx.CollectRows(rows, pgx.RowToStructByPos[carrier])
	if err != nil {
		return nil, err
	}
	list := []CarrierView{}
	for _, c := range stored {
		v := CarrierView{ID: c.ID, Number: c.Number, Model: c.Model, Stop: c.Stop}
		t, err := openTripOf(ctx, q, c.ID)
		if err == nil {
			if v.Trip, err = g.carrierTripView(ctx, q, l, t); err != nil {
				return nil, err
			}
		} else if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		list = append(list, v)
	}
	return list, nil
}

func (g *Game) carrierTripView(ctx context.Context, q querier, l line, t carrierTrip) (*CarrierTripView, error) {
	v := &CarrierTripView{ID: t.id, From: t.from, To: t.to, State: t.state, DepartsAt: t.departs.UnixMilli(), ArrivesAt: t.arrives.UnixMilli(), Tonnes: t.tonnes, Cost: t.cost}
	if err := q.QueryRow(ctx, `SELECT coalesce(array_agg(id ORDER BY place), '{}') FROM line_load WHERE trip_id = $1`, t.id).Scan(&v.Loads); err != nil {
		return nil, err
	}
	// Where it is after some way, from the first stop of the line.
	at := func(gone int64) int64 {
		if t.from == l.stops[0] {
			return gone
		}
		return l.way.Meters - gone
	}
	add := func(starts, ends time.Time, from, to int64) {
		v.Parts = append(v.Parts, LinePart{starts.UnixMilli(), ends.UnixMilli(), at(from), at(to)})
	}
	unloads := t.arrives.Add(-t.unload)
	if t.asked == nil {
		add(t.departs, unloads, 0, l.way.Meters)
	} else {
		gone := int64(float64(l.way.Meters) * float64(t.asked.Sub(t.departs)) / float64(t.drive))
		e, goesOn := l.kind.Emergency, t.goesOn
		if goesOn == nil {
			safe, _ := e.Choice(e.Safe)
			goesOn = new(t.until.Add(g.clock.Real(safe.Takes)).Truncate(time.Millisecond))
		}
		add(t.departs, *t.asked, 0, gone)
		add(*t.asked, *goesOn, gone, gone)
		add(*goesOn, unloads, gone, l.way.Meters)
		v.Emergency = &EmergencyView{Kind: e.Kind, At: t.asked.UnixMilli(), DecideUntil: t.until.UnixMilli(), Meters: at(gone), Safe: e.Safe, Chosen: t.choice, GoesOnAt: milli(t.goesOn)}
		for _, c := range e.Choices {
			v.Emergency.Choices = append(v.Emergency.Choices, ChoiceView{c.ID, c.Price, g.clock.Real(c.Takes).Milliseconds()})
		}
	}
	add(unloads, t.arrives, l.way.Meters, l.way.Meters)
	return v, nil
}

func (g *Game) lineOrderViews(ctx context.Context, q querier, where, order string, args ...any) ([]LineOrderView, error) {
	rows, err := q.Query(ctx, `SELECT o.id, o.from_stop, o.to_stop, o.from_place, o.to_place, o.cargo, o.loads, o.tonnes, o.pay, o.expires_at, o.due_ms, o.due_at, o.state, o.paid, o.first_meters, o.first_ms, o.last_meters, o.last_ms
		FROM line_order o WHERE `+where+` ORDER BY `+order, args...)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v LineOrderView, err error) {
		var pay int64
		var paid *int64
		var expires time.Time
		var due *time.Time
		var o lineOrder
		if err := row.Scan(&v.ID, &v.From, &v.To, &v.FromPlace, &v.ToPlace, &v.Cargo, &v.Loads, &v.Tonnes, &pay, &expires, &v.DueMs, &due, &v.State, &paid, &o.FirstMeters, &o.FirstMs, &o.LastMeters, &o.LastMs); err != nil {
			return v, err
		}
		v.Pay, v.ExpiresAt, v.DueAt, v.Items = sim.Money(pay), expires.UnixMilli(), milli(due), []LineLoadView{}
		if v.State == "given_back" {
			v.State = "givenBack"
		}
		if v.GiveBackFee = sim.LineGiveBackFee(v.Pay); paid != nil {
			v.Paid, v.Penalty = new(sim.Money(*paid)), new(v.Pay-sim.Money(*paid))
		}
		price, takes := g.hire(o, false)
		v.Hire.First = HireView{price, o.FirstMeters, takes.Milliseconds()}
		price, takes = g.hire(o, true)
		v.Hire.Last = HireView{price, o.LastMeters, takes.Milliseconds()}
		return v, nil
	})
	if err != nil {
		return nil, err
	}
	if list == nil {
		list = []LineOrderView{}
	}
	return list, g.addLineLoads(ctx, q, list)
}

var lineLoadStates = map[string]struct{ waits, moves string }{
	"customer": {"atCustomer", "toStop"}, "hired": {"", "toStop"}, "stored": {"inStore", ""}, "aboard": {"onCarrier", ""},
	"far": {"inFarStore", "toCustomer"}, "far_hired": {"", "toCustomer"}, "delivered": {"delivered", ""},
}

// addLineLoads fills in where each load is.
func (g *Game) addLineLoads(ctx context.Context, q querier, orders []LineOrderView) error {
	ids := []int64{}
	for _, o := range orders {
		ids = append(ids, o.ID)
	}
	rows, err := q.Query(ctx, `SELECT l.id, l.order_id, l.state, l.arrives_at, l.freight_id, coalesce(f.company_id IS NOT NULL, false), t.arrives_at, c.carrier_id
		FROM line_load l LEFT JOIN freight f ON f.id = l.freight_id LEFT JOIN trip t ON t.freight_id = f.id AND t.state = 'active' LEFT JOIN carrier_trip c ON c.id = l.trip_id
		WHERE l.order_id = ANY ($1) ORDER BY l.id`, ids)
	if err != nil {
		return err
	}
	var id, order int64
	var state string
	var hired, driven *time.Time
	var freight, on *int64
	var isTaken bool
	_, err = pgx.ForEachRow(rows, []any{&id, &order, &state, &hired, &freight, &isTaken, &driven, &on}, func() error {
		l := LineLoadView{ID: id, State: lineLoadStates[state].waits}
		switch {
		case state == "aboard":
		case state == "hired" || state == "far_hired":
			l.State, l.By, l.ArrivesAt = lineLoadStates[state].moves, new("hired"), milli(hired)
		case state != "customer" && state != "far":
		case isTaken:
			l.State, l.By, l.ArrivesAt = lineLoadStates[state].moves, new("own"), milli(driven)
		default:
			l.FreightID = new(*freight)
		}
		if state != "far" && state != "far_hired" && state != "delivered" {
			l.Carrier = on // also for a load that still comes and has its place
		}
		i := slices.IndexFunc(orders, func(o LineOrderView) bool { return o.ID == order })
		orders[i].Items = append(orders[i].Items, l)
		return nil
	})
	return err
}
