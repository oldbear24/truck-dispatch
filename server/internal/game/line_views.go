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
	ID        string     `json:"id"`
	Kind      string     `json:"kind"`
	Vehicle   string     `json:"vehicle"`           // for the first and the last kilometres
	GaugeMm   *int       `json:"gaugeMm,omitempty"` // between the rails, if it is another one than usual. Trains never leave such a line.
	Stops     []LineStop `json:"stops"`
	Alternate *LineStop  `json:"alternate"` // where one can land beside the line, null on the ground

	ClosedRunways []ClosedRunway `json:"closedRunways"` // that people know of, now or later

	Meters     int64         `json:"meters"`
	Points     [][2]float64  `json:"points"`
	Models     []LineModel   `json:"models"`
	Looks      LookView      `json:"looks"`
	Energy     EnergyView    `json:"energy"`
	Works      []LineWorks   `json:"works"` // on the railway today and on the next days, empty for most
	Departures []int64       `json:"departures"`
	ClosesMs   int64         `json:"closesMs"`
	Water      *LineWater    `json:"water"` // null away from rivers
	Sea        *LineSea      `json:"sea"`   // null away from the sea
	Carriers   []CarrierView `json:"carriers"`

	Wagons []WagonView `json:"wagons"`         // own ones, null for planes and boats
	Lands  []LandView  `json:"lands,omitzero"` // own ones at its stops. Not there where nobody can have any.

	Trips map[string]TripTimes `json:"trips"` // from each stop, for an order that goes in two trips, with the slowest own carrier

	HiresAtStart bool `json:"hiresAtStart"` // hired trucks left at once with the order that this company took last

	Offers []LineOrderView `json:"offers"`
	Orders []LineOrderView `json:"orders"`
}

type LineStop struct {
	ID    string     `json:"id"`
	Place string     `json:"place"`
	City  string     `json:"city"`
	Name  string     `json:"name"`
	At    [2]float64 `json:"at"`
}

type LineModel struct {
	ID          string      `json:"id"`
	Name        string      `json:"name"`
	Price       sim.Money   `json:"price"`
	MaxLoads    int         `json:"maxLoads"`
	MaxTonnes   float64     `json:"maxTonnes"`
	EmptyTonnes float64     `json:"emptyTonnes"`
	FastKmh     int         `json:"fastKmh"`
	SlowKmh     int         `json:"slowKmh"`
	Air         *AirModel   `json:"air"`   // null on the ground
	Water       *WaterModel `json:"water"` // null for all but boats
	Sea         *SeaModel   `json:"sea"`   // null for all but ships
	IsOld       bool        `json:"isOld"` // nobody sells it, and it is only here if the company has one
}

type AirModel struct {
	EmptyTonnes float64 `json:"emptyTonnes"`
	TankKg      int     `json:"tankKg"`
	KgPerMinute float64 `json:"kgPerMinute"` // of real time
}

// SeaModel is what a ship can stand.
type SeaModel struct {
	MostWaves float64 `json:"mostWaves"` // metres. Higher ones are a storm for it.
	IceCm     int     `json:"iceCm"`     // from here on, it waits for the icebreaker
}

type CarrierView struct {
	ID     int64            `json:"id"`
	Number int              `json:"number"`
	Model  string           `json:"model"`
	Stop   *string          `json:"stop"` // null on the way
	Trip   *CarrierTripView `json:"trip"`

	Crew []SeatView `json:"crew"`

	Name      *string         `json:"name"` // null until the player has given it one
	Sign      string          `json:"sign"`
	IsOwnSign bool            `json:"isOwnSign"`
	Home      string          `json:"home"` // the stop where it was bought
	Look      sim.CarrierLook `json:"look"`

	Parts map[string]int `json:"parts"` // the condition of each, from 0 to 100
	Due   []string       `json:"due"`   // parts that wait for the player, the worst first, and check
	Dirt  int            `json:"dirt"`  // from 0 to 100
	Tank  *TankNow       `json:"tank"`  // null without one

	GoOn bool `json:"goOn"` // hired trucks went on by themselves at the goal of the last trip

	Value *sim.Money       `json:"value"` // what selling pays now, null for a leased one
	Lease *CarrierLeaseNow `json:"lease"` // null if it is not leased
	Debt  *CarrierDebt     `json:"debt"`  // what is still to pay for it, null for nothing

	BusyUntil *int64    `json:"busyUntil"`          // it is being repaired
	InWorks   bool      `json:"inWorks"`            // in the own ones at its stop
	ClosesMs  *int64    `json:"closesMs,omitempty"` // with an own crane where it stands, otherwise it is that of the line
	Last      *LastTrip `json:"last"`               // null before the first one has ended
	Stand     *string   `json:"stand"`              // the taxiway from where a plane stands, null for all others and without a free stand
}

// TankNow is what is in a tank, in the unit of the line.
type TankNow struct {
	Amount int `json:"amount"`
	Size   int `json:"size"`
}

// LastTrip is how the trip before has ended.
type LastTrip struct {
	From   string  `json:"from"`
	To     string  `json:"to"`
	EndsAt string  `json:"endsAt"` // where it has landed, or from where it never left
	Why    *string `json:"why"`    // it has not come to its goal: fog, storm, snow, broken, engineFire, stormAtStart or lowWaterAtStart
	At     int64   `json:"at"`
}

type CarrierTripView struct {
	ID        int64          `json:"id"`
	From      string         `json:"from"`
	To        string         `json:"to"`
	State     string         `json:"state"`
	Mode      string         `json:"mode"`
	GoOn      bool           `json:"goOn"`
	DepartsAt int64          `json:"departsAt"`
	ArrivesAt int64          `json:"arrivesAt"`
	Loads     []int64        `json:"loads"`
	Tonnes    float64        `json:"tonnes"`
	Cost      sim.Money      `json:"cost"`
	Parts     []LinePart     `json:"parts"`
	Emergency *EmergencyView `json:"emergency"`

	Crew   []TripSeatView `json:"crew"`
	EndsAt string         `json:"endsAt"` // the stop where it lands, as far as anybody knows
	FuelKg *int           `json:"fuelKg"`

	Elsewhere *string `json:"elsewhere"` // the stop where it lands if it cannot land at its goal. Null for all but planes.

	Way   *string `json:"way"`   // usual or sheltered, for a ship. All metres of its parts count along that one. Null for all others.
	Storm *string `json:"storm"` // what a ship does in a storm, null for all others

	Hold *HoldView `json:"hold"` // nobody can land at the goal, or a second boat comes

	Wagons []WagonPlan `json:"wagons"` // that go along, null for planes and boats

	OwnCrane *OwnCrane `json:"ownCrane"` // as in its plan

	High *int `json:"high"` // metres, the height that somebody has chosen for a flight. Null for all but planes.
}

// HoldView is a plane that waits over its goal. Nobody knows when the weather gets better, only when the
// fuel for waiting is used up. Or a boat at the shallow place, where the end is certain.
type HoldView struct {
	Kind  string `json:"kind"`
	Since int64  `json:"since"`
	Until int64  `json:"until"`
}

// PartStay is a stop that was known before, such as another train that passes.
type PartStay struct {
	Kind  string  `json:"kind"`
	Where string  `json:"where"`
	By    *StayBy `json:"by"` // for whom it waits. Null for nobody, and for a trip from before.
}

// LinePart says where a carrier is at which time. While it stands, both places are the same.
type LinePart struct {
	StartsAt   int64 `json:"startsAt"`
	EndsAt     int64 `json:"endsAt"`
	FromMeters int64 `json:"fromMeters"`
	ToMeters   int64 `json:"toMeters"`

	Off *OffLine `json:"off"` // it is not on the line, but goes straight between two points. Null for most.

	Stay *PartStay `json:"stay"` // why it stands. Null while it moves, in an emergency and at the goal.

	Phase  string      `json:"phase"`            // what it does. Empty for a trip from before.
	Before *int        `json:"before,omitempty"` // in the queue for the runway: how many are in front of it
	Ground *PartGround `json:"ground,omitempty"` // beside the line, on the way with that name
}

type OffLine struct {
	From [2]float64 `json:"from"`
	To   [2]float64 `json:"to"`

	Runway string `json:"runway,omitempty"` // it flies between the line and this runway, which is not the usual one
}

type EmergencyView struct {
	Kind        string       `json:"kind"`
	Part        string       `json:"part"` // that has failed, empty for a trip from before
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

	EndsAt    string `json:"endsAt"`    // the stop where the trip leads then
	ArrivesAt int64  `json:"arrivesAt"` // as that of the trip, if the player chooses now
}

type LineOrderView struct {
	ID          int64          `json:"id"`
	IsOwn       bool           `json:"isOwn"` // from the customers of the own goods shed, so nobody else sees it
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

	Wagon   *sim.WagonKind   `json:"wagon"`   // that each load needs on a train, null for all others
	Trailer *sim.TrailerKind `json:"trailer"` // that an own truck needs for the first and last kilometres, null for vans
}

// HireViews are the prices of hired trucks for one load, to the stop and away from the other one.
type HireViews struct {
	First HireView `json:"first"`
	Last  HireView `json:"last"`

	Beside *HireView `json:"beside,omitempty"` // from the airport beside the line to the customer. Not there on the ground.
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
	Stop      *string `json:"stop"` // it is in the store of the airport beside the line, otherwise null

	WaitsFor *string `json:"waitsFor"` // money: the hired truck would have come, and comes as soon as there is enough. Otherwise null.
}

const lineOrdersShown = 10 // of those that are over

// Lines returns all lines, with the carriers and orders of one company and the offers for everybody.
func (g *Game) Lines(ctx context.Context, companyID int64) (list []LineView, err error) {
	if !g.HasLines() {
		return nil, ErrNotFound
	}
	list = []LineView{}
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{AccessMode: pgx.ReadOnly, IsoLevel: pgx.RepeatableRead}, func(tx pgx.Tx) error {
		for _, l := range g.openNow() {
			v := LineView{ID: l.id, Kind: l.kind.ID, Vehicle: l.kind.Vehicle.ID, Meters: l.way.Meters, Points: l.way.Points, Looks: lookView(l.kind), Energy: g.energyView(l), Works: g.lineWorks(l), Departures: []int64{}, ClosesMs: g.clock.Real(l.kind.Closes).Milliseconds()}
			for _, id := range l.stops {
				p := g.placeOf(id)
				v.Stops = append(v.Stops, LineStop{ID: id, Place: id, City: g.atlas.cityOf(id), Name: p.Name, At: [2]float64{p.Lon, p.Lat}})
			}
			if a := l.alternate; a != nil {
				v.Alternate = &LineStop{a.ID, a.ID, a.City, a.Name, [2]float64{a.Lon, a.Lat}}
			}
			if mm := l.kind.Way.GaugeMm; mm != 0 {
				v.GaugeMm = &mm
			}
			v.ClosedRunways = []ClosedRunway{}
			if l.kind.Air != nil {
				closed, err := g.readRunways(ctx, tx)
				if err != nil {
					return err
				}
				v.ClosedRunways = closed.view(l, func(x closedRunway) bool { return l.hasStop(x.Stop) && x.to.After(g.now()) })
			}
			models := l.kind.Models
			var hasOld bool
			if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM carrier WHERE company_id = $1 AND line = $2 AND model = $3 AND gone_at IS NULL)`, companyID, l.id, l.kind.Old().ID).Scan(&hasOld); err != nil {
				return err
			} else if hasOld {
				models = append(slices.Clone(models), l.kind.Old())
			}
			for _, m := range models {
				x := LineModel{m.ID, m.Name, m.Price, m.MaxLoads, m.MaxTonnes, m.Empty, m.Fast, m.Slow, nil, nil, nil, m.IsOld}
				k := l.kind.With(m.ID)
				if a := k.Air; a != nil {
					x.Air = &AirModel{a.EmptyTonnes, a.TankKg, a.KgPerMinute * g.clock.Speed}
				}
				if w := k.Water; w != nil {
					x.Water = &WaterModel{w.Needs(0), w.TonnesPerCm}
				}
				if s := k.Sea; s != nil {
					x.Sea = &SeaModel{s.MostWaves, int(s.MostIce)}
				}
				v.Models = append(v.Models, x)
			}
			// An own crane still reaches some that the others cannot any more.
			cranes, err := g.cranesOf(ctx, tx, companyID, l.id, l.stops[0], l.stops[1])
			if err != nil {
				return err
			}
			soon := l.kind
			soon.Closes = soon.Sooner(soon.Closes, max(cranes[0], cranes[1]))
			for _, t := range g.departures(soon, lineDepartures) {
				v.Departures = append(v.Departures, t.UnixMilli())
			}
			if v.Water, err = g.lineWater(ctx, tx, l); err != nil {
				return err
			}
			if v.Sea, err = g.lineSea(ctx, tx, l); err != nil {
				return err
			}
			if err := tx.QueryRow(ctx, `SELECT coalesce((SELECT is_hired FROM line_order WHERE line = $1 AND company_id = $2 ORDER BY due_at - due_ms * interval '1 millisecond' DESC, id DESC LIMIT 1), true)`, l.id, companyID).Scan(&v.HiresAtStart); err != nil {
				return err
			}
			if v.Wagons, err = g.wagonViews(ctx, tx, companyID, l); err != nil {
				return err
			}
			if l.kind.Sea == nil {
				if v.Lands, err = g.landViews(ctx, tx, companyID, l.id); err != nil {
					return err
				}
			}
			if v.Carriers, err = g.carrierViews(ctx, tx, l, companyID); err != nil {
				return err
			}
			v.Trips = g.tripTimes(l, v.Water, v.Carriers)
			if v.Offers, err = g.lineOrderViews(ctx, tx, companyID, `o.line = $1 AND o.state = 'open' AND o.expires_at > $2 AND (o.own_for IS NULL OR o.own_for = $3)`, `o.is_easy DESC, o.id`, l.id, g.now(), companyID); err != nil {
				return err
			}
			if v.Orders, err = g.lineOrderViews(ctx, tx, companyID, `o.line = $1 AND o.company_id = $2 AND (o.state = 'taken' OR o.id IN (SELECT x.id FROM line_order x WHERE x.line = $1 AND x.company_id = $2 AND x.state IN ('done', 'given_back') ORDER BY x.ended_at DESC, x.id DESC LIMIT $3))`,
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
	rows, err := q.Query(ctx, `SELECT `+carrierRow+` FROM carrier c WHERE c.company_id = $1 AND c.line = $2 AND c.gone_at IS NULL ORDER BY c.number`, companyID, l.id)
	if err != nil {
		return nil, err
	}
	stored, err := pgx.CollectRows(rows, pgx.RowToStructByPos[carrier])
	if err != nil {
		return nil, err
	}
	var stands map[int64]int
	if l.kind.Air != nil {
		if stands, err = standsOf(ctx, q, companyID, l); err != nil {
			return nil, err
		}
	}
	list := []CarrierView{}
	for _, c := range stored {
		l := l
		l.kind = l.kind.With(c.Model)
		v := CarrierView{ID: c.ID, Number: c.Number, Model: c.Model, Stop: c.Stop, Name: c.Name, IsOwnSign: c.IsOwnSign, Home: c.Home, Look: carrierLook(l.kind.Look, c.Look)}
		if c.Sign != nil {
			v.Sign = *c.Sign
		}
		if n := stands[c.ID]; n > 0 && c.Stop != nil {
			if way, ok := l.ground("out", *c.Stop, n); ok {
				v.Stand = &way.ID
			}
		}
		if c.Stop != nil {
			crane, err := g.worksAt(ctx, q, companyID, c.Line, *c.Stop, sim.Crane)
			if err != nil {
				return nil, err
			}
			if crane > 0 {
				v.ClosesMs = new(g.clock.Real(l.kind.Sooner(l.kind.Closes, crane)).Milliseconds())
			}
		}
		if c.Busy != nil && c.Busy.After(g.now()) {
			v.BusyUntil, v.InWorks = milli(c.Busy), c.InWorks
		}
		now, err := conditionOf(ctx, q, l.kind, c)
		if err != nil {
			return nil, err
		}
		v.GoOn = c.GoesOn
		v.Parts, v.Due, v.Dirt = now.percent(), now.due(c), dirtOf(l.kind.Machine, c)
		if c.Tank != nil {
			v.Tank = &TankNow{*c.Tank, l.kind.Machine.Energy.Tank}
		}
		lease, err := leaseOfCarrier(ctx, q, c.ID)
		if err != nil {
			return nil, err
		}
		owes, err := debtOf(ctx, q, c.ID)
		if err != nil {
			return nil, err
		}
		if v.Value = g.carrierValue(l, c, now, lease); owes != nil {
			v.Debt = owes.view(v.Value)
		}
		if lease != nil {
			rest, _, _ := lease.back(now.owedCare())
			v.Lease = &CarrierLeaseNow{LeaseNow{lease.payment, lease.days, lease.nextAt.UnixMilli(), lease.deposit, lease.missed}, rest}
		}
		if v.Last, err = lastTripOf(ctx, q, c.ID); err != nil {
			return nil, err
		}
		if v.Crew, err = g.seatsOf(ctx, q, l, c.ID); err != nil {
			return nil, err
		}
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
	v := &CarrierTripView{ID: t.id, From: t.from, To: t.to, State: t.state, Mode: t.mode, GoOn: t.bringsOn, DepartsAt: t.departs.UnixMilli(), ArrivesAt: t.arrives.UnixMilli(), Tonnes: t.tonnes, Cost: t.cost, OwnCrane: ownCrane(t.cranes)}
	if err := q.QueryRow(ctx, `SELECT coalesce(array_agg(id ORDER BY place), '{}') FROM line_load WHERE trip_id = $1`, t.id).Scan(&v.Loads); err != nil {
		return nil, err
	}
	if l.kind.Air != nil {
		m, _ := l.kind.Way.Mode(t.mode)
		v.High = new(int(m.High))
	}
	var err error
	if v.Crew, err = g.crewOnTrip(ctx, q, l, t); err != nil {
		return nil, err
	}
	if v.Wagons, err = wagonsOn(ctx, q, l, t); err != nil {
		return nil, err
	}
	l = l.on(t)
	x := g.timeTable(l, t)
	if err := g.seenNow(ctx, q, l, t, x.parts); err != nil {
		return nil, err
	}
	v.Parts, v.FuelKg, v.EndsAt = l.today(x.parts), t.fuel, t.to
	if t.endsAt != nil {
		v.EndsAt = *t.endsAt
	}
	if l.kind.Sea != nil {
		if v.Way, v.Storm = new(usualWay), new(t.stormRule()); t.way != nil {
			v.Way = t.way
		}
	}
	if l.alternate != nil {
		v.Elsewhere = new(l.fallback())
	}
	if t.asked != nil {
		e := l.kind.Emergency
		_, meters := l.struckAt(t)
		v.Emergency = &EmergencyView{Kind: e.Kind, At: t.asked.UnixMilli(), DecideUntil: t.until.UnixMilli(), Meters: l.way.Today(meters), Safe: l.safe(t).ID, Chosen: t.choice, GoesOnAt: milli(t.goesOn)}
		if t.part != nil {
			v.Emergency.Part = *t.part
		}
		var taken sim.Taken // as long as there is something to choose, it counts with the others
		if t.legs != nil && t.asks() {
			if taken, err = g.takenOn(ctx, q, l, t.id); err != nil {
				return nil, err
			}
		}
		for _, c := range l.choices(t) {
			v.Emergency.Choices = append(v.Emergency.Choices, ChoiceView{c.ID, c.Price, g.clock.Real(c.Takes).Milliseconds(), l.end(t, c.Ends), g.arrivesWith(l, t, c, taken)})
		}
	}
	if t.holds() {
		v.Hold = &HoldView{*t.hold, t.near.UnixMilli(), x.until.UnixMilli()}
	}
	return v, nil
}

// arrivesWith is when the loads of a trip are in a store, if the player makes a choice now.
func (g *Game) arrivesWith(l line, t carrierTrip, c sim.LineChoice, taken sim.Taken) int64 {
	at := g.now()
	if t.choice != nil { // it is the past, so all choices count from the moment of that one
		made, _ := l.kind.Emergency.Choice(*t.choice)
		at = t.goesOn.Add(-g.clock.Real(made.Takes))
	}
	t.choice, t.goesOn = &c.ID, new(at.Add(g.clock.Real(c.Takes)).Truncate(time.Millisecond))
	if t.legs != nil { // the one that was cut, and then as it would go on
		i := slices.IndexFunc(t.legs, func(x tripLeg) bool { return x.Cut != nil && x.Cut.At == t.asked.UnixMilli() })
		if i < 0 {
			return t.arrives.UnixMilli()
		}
		x, _ := g.legAfterChoice(l, t, t.legs[i], c, *t.goesOn, taken)
		t.legs, t.hold = append(slices.Clone(t.legs[:i+1]), x), nil
	}
	return g.timeTable(l, t).arrives.UnixMilli()
}

func lastTripOf(ctx context.Context, q querier, carrierID int64) (*LastTrip, error) {
	var v LastTrip
	var at time.Time
	err := q.QueryRow(ctx, `SELECT from_stop, to_stop, CASE state WHEN 'done' THEN coalesce(ends_at, to_stop) ELSE from_stop END, why, CASE state WHEN 'done' THEN arrives_at ELSE departs_at END
		FROM carrier_trip WHERE carrier_id = $1 AND (state = 'done' OR state = 'cancelled' AND why IS NOT NULL) ORDER BY id DESC LIMIT 1`, carrierID).Scan(&v.From, &v.To, &v.EndsAt, &v.Why, &at)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	v.At = at.UnixMilli()
	return &v, err
}

func (g *Game) lineOrderViews(ctx context.Context, q querier, companyID int64, where, order string, args ...any) ([]LineOrderView, error) {
	own, err := g.officesOf(ctx, q, companyID)
	if err != nil {
		return nil, err
	}
	rows, err := q.Query(ctx, `SELECT o.id, o.from_stop, o.to_stop, o.from_place, o.to_place, o.cargo, o.loads, o.tonnes, o.pay, o.expires_at, o.due_ms, o.due_at, o.state, o.paid, o.first_meters, o.first_ms, o.last_meters, o.last_ms, o.line, o.own_for IS NOT NULL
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
		if err := row.Scan(&v.ID, &v.From, &v.To, &v.FromPlace, &v.ToPlace, &v.Cargo, &v.Loads, &v.Tonnes, &pay, &expires, &v.DueMs, &due, &v.State, &paid, &o.FirstMeters, &o.FirstMs, &o.LastMeters, &o.LastMs, &o.Line, &v.IsOwn); err != nil {
			return v, err
		}
		v.Pay, v.ExpiresAt, v.DueAt, v.Items = sim.Money(pay), expires.UnixMilli(), milli(due), []LineLoadView{}
		if v.State == "given_back" {
			v.State = "givenBack"
		}
		if v.GiveBackFee = sim.LineGiveBackFee(v.Pay); paid != nil {
			v.Paid, v.Penalty = new(sim.Money(*paid)), new(v.Pay-sim.Money(*paid))
		}
		o.ToPlace, o.FromStop, o.ToStop = v.ToPlace, v.From, v.To
		offer := func(on legOf) HireView {
			price, takes, meters, _ := g.hireFor(own, o, on)
			return HireView{price, meters, takes.Milliseconds()}
		}
		v.Hire = HireViews{First: offer(firstLeg), Last: offer(lastLeg)}
		if l, err := g.anyLine(o.Line); err == nil {
			cargo := sim.CargoByID(v.Cargo)
			if l.alternate != nil {
				v.Hire.Beside = new(offer(elseLeg))
			}
			if l.kind.ID == sim.Train.ID {
				v.Wagon = new(sim.WagonFor(cargo))
			}
			if l.kind.Vehicle.ID == sim.Truck.ID {
				v.Trailer = &cargo.Trailer
			}
		}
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
	rows, err := q.Query(ctx, `SELECT l.id, l.order_id, l.state, l.arrives_at, l.freight_id, coalesce(f.company_id IS NOT NULL, false), t.arrives_at, c.carrier_id, l.stop, l.waits_for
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
	var stop, waits *string
	_, err = pgx.ForEachRow(rows, []any{&id, &order, &state, &hired, &freight, &isTaken, &driven, &on, &stop, &waits}, func() error {
		l := LineLoadView{ID: id, State: lineLoadStates[state].waits, Stop: stop}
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
		if l.State == "inFarStore" || l.State == "inStore" && stop != nil && on == nil {
			l.WaitsFor = waits
		}
		i := slices.IndexFunc(orders, func(o LineOrderView) bool { return o.ID == order })
		orders[i].Items = append(orders[i].Items, l)
		return nil
	})
	return err
}
