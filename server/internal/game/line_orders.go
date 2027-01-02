package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type lineOffersPayload struct {
	Line string `json:"line"`
	Stop string `json:"stop"`
}

// lineRoad is the way of a truck between a customer and a stop.
type lineRoad struct {
	place  sim.Place
	city   string
	id     int64
	meters int64
	ms     int64
}

// lineRoads returns the known roads between a stop and the customers near it. There can be others, on which
// a truck has come from a stop at the motorway.
func (g *Game) lineRoads(ctx context.Context, q querier, l line, stop string, toStop bool) (list []lineRoad, err error) {
	near := map[string]Place{}
	for _, p := range g.customersNear(l, stop) {
		near[p.ID] = p
	}
	rows, err := q.Query(ctx, `SELECT CASE WHEN $2 THEN from_place ELSE to_place END AS customer, id, meters, drive_ms FROM route_cache
		WHERE CASE WHEN $2 THEN to_place ELSE from_place END = $1 AND vehicle_class = $3 AND NOT is_replaced AND from_place IS NOT NULL AND to_place IS NOT NULL ORDER BY customer`, stop, toStop, roadClass[l.kind.Vehicle.ID])
	if err != nil {
		return nil, err
	}
	var id string
	var r lineRoad
	_, err = pgx.ForEachRow(rows, []any{&id, &r.id, &r.meters, &r.ms}, func() error {
		if p, ok := near[id]; ok {
			r.place, r.city = p.rules(), g.atlas.cityOf(id)
			list = append(list, r)
		}
		return nil
	})
	return list, err
}

// bringLineOffers fills the list of orders at a stop. One of them is always easy, so that everybody
// can try it.
func (g *Game) bringLineOffers(ctx context.Context, tx pgx.Tx, p lineOffersPayload) (hasNew bool, err error) {
	if err := g.noticesOpening(ctx, p.Line); err != nil {
		return false, err
	}
	l, err := g.line(p.Line)
	if err != nil {
		return false, nil // it begins again with the lines, see openLines
	}
	now := g.now()
	// One that somebody takes right now is his. Waiting for it could never end, if he wants another one of these, too.
	tag, err := tx.Exec(ctx, `DELETE FROM line_order WHERE id IN (SELECT id FROM line_order WHERE state = 'open' AND line = $1 AND from_stop = $2 AND expires_at <= $3 FOR UPDATE SKIP LOCKED)`, l.id, p.Stop, now)
	if err != nil {
		return false, err
	}
	hasNew = tag.RowsAffected() > 0
	var open int
	var hasEasy bool
	if err := tx.QueryRow(ctx, `SELECT count(*), coalesce(bool_or(is_easy), false) FROM line_order WHERE state = 'open' AND line = $1 AND from_stop = $2 AND own_for IS NULL`, l.id, p.Stop).Scan(&open, &hasEasy); err != nil {
		return false, err
	}
	first, err := g.lineRoads(ctx, tx, l, p.Stop, true)
	if err != nil {
		return false, err
	}
	last, err := g.lineRoads(ctx, tx, l, l.other(p.Stop), false)
	if err != nil {
		return false, err
	}
	next := g.inGameTime(l.kind.Orders.NewAfter)
	luck := g.orderLuck(l, p.Stop, now.UnixMilli())
	for ; open < l.kind.Orders.Open; open++ {
		a, b := first, last
		if l.kind.Way.TakeTurns {
			if a, b, err = g.inTurn(ctx, tx, l, p.Stop, first, last); err != nil {
				return false, err
			}
		}
		o, from, to, ok := g.inventLineOrder(luck, l, p.Stop, a, b, !hasEasy)
		if !ok { // those whose turn it is have nothing for each other
			o, from, to, ok = g.inventLineOrder(luck, l, p.Stop, first, last, !hasEasy)
		}
		if !ok {
			next = now.Add(retryDelay) // the roads are not known yet
			break
		}
		if err := g.addLineOffer(ctx, tx, l, p.Stop, o, from, to, !hasEasy, nil, now); err != nil {
			return false, err
		}
		hasEasy, hasNew = true, true
	}
	return hasNew, schedule(ctx, tx, next, lineOffers, p)
}

// inTurn leaves only those customers at both ends who had the fewest of the last orders. Otherwise, one of three would
// have four of six at the same time on every third day.
func (g *Game) inTurn(ctx context.Context, q querier, l line, stop string, first, last []lineRoad) (a, b []lineRoad, err error) {
	rows, err := q.Query(ctx, `SELECT from_place, to_place FROM line_order WHERE line = $1 AND from_stop = $2 AND own_for IS NULL ORDER BY id DESC LIMIT $3`, l.id, stop, l.kind.Orders.Open)
	if err != nil {
		return nil, nil, err
	}
	had := map[string]int{}
	var from, to string
	if _, err := pgx.ForEachRow(rows, []any{&from, &to}, func() error { had[from]++; had[to]++; return nil }); err != nil {
		return nil, nil, err
	}
	fewest := func(list []lineRoad) []lineRoad {
		least := math.MaxInt
		for _, r := range list {
			least = min(least, had[r.place.ID])
		}
		return slices.DeleteFunc(slices.Clone(list), func(r lineRoad) bool { return had[r.place.ID] > least })
	}
	return fewest(first), fewest(last), nil
}

// addLineOffer puts an order into the list at a stop: for everybody, or for one company only.
func (g *Game) addLineOffer(ctx context.Context, tx pgx.Tx, l line, stop string, o sim.LineOrder, from, to lineRoad, isEasy bool, ownFor *int64, now time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO line_order (line, from_stop, to_stop, from_place, to_place, first_road, first_meters, first_ms, last_road, last_meters, last_ms, cargo, loads, tonnes, pay, is_easy, expires_at, due_ms, own_for)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19)`, l.id, stop, l.other(stop), from.place.ID, to.place.ID, from.id, from.meters, from.ms, to.id, to.meters, to.ms,
		o.Cargo.ID, o.Loads, o.Tonnes, int64(o.Pay), isEasy, now.Add(g.clock.Real(o.OpenFor)).Truncate(time.Millisecond), g.clock.Real(o.DueIn).Milliseconds(), ownFor)
	return err
}

// inventLineOrder picks two customers and a cargo that suits both. Those of an easy order are in the
// cities of the two stops.
func (g *Game) inventLineOrder(luck *rand.Rand, l line, stop string, first, last []lineRoad, isEasy bool) (o sim.LineOrder, from, to lineRoad, ok bool) {
	if isEasy {
		in := func(list []lineRoad, city string) (some []lineRoad) {
			for _, r := range list {
				if r.city == city {
					some = append(some, r)
				}
			}
			return some
		}
		first, last = in(first, g.atlas.cityOf(stop)), in(last, g.atlas.cityOf(l.other(stop)))
	}
	if len(first) == 0 || len(last) == 0 {
		return o, from, to, false
	}
	for range 100 { // most pairs have something for each other
		from, to = first[luck.IntN(len(first))], last[luck.IntN(len(last))]
		var goods []sim.Cargo
		for _, c := range l.kind.Orders.Goods {
			if l.kind.Orders.Carries(c, from.place, to.place) && (!isEasy || l.kind.Orders.IsEasy(c)) {
				if goods = append(goods, c); stop == l.stops[1] && slices.Contains(l.kind.Orders.Back, c.ID) {
					goods = append(goods, c)
				}
			}
		}
		if len(goods) > 0 {
			return l.kind.Orders.New(luck, goods[luck.IntN(len(goods))], l.way.Meters, from.meters+to.meters, isEasy), from, to, true
		}
	}
	return o, from, to, false
}

// lineOrder is an order that a company has.
type lineOrder struct {
	ID          int64
	Line        string
	FromStop    string
	ToStop      string
	FromPlace   string
	ToPlace     string
	FirstRoad   *int64
	FirstMeters int64
	FirstMs     int64
	LastRoad    *int64
	LastMeters  int64
	LastMs      int64
	Cargo       string
	Loads       int
	Tonnes      float64
	Pay         sim.Money
	DueAt       time.Time
	State       string
}

const lineOrderRow = `o.id, o.line, o.from_stop, o.to_stop, o.from_place, o.to_place, o.first_road, o.first_meters, o.first_ms, o.last_road, o.last_meters, o.last_ms, o.cargo, o.loads, o.tonnes, o.pay, o.due_at, o.state`

// readLineOrder reads an order of a company. The caller has locked its lines.
func readLineOrder(ctx context.Context, q querier, companyID, id int64) (lineOrder, error) {
	rows, err := q.Query(ctx, `SELECT `+lineOrderRow+` FROM line_order o WHERE o.id = $1 AND o.company_id = $2`, id, companyID)
	if err != nil {
		return lineOrder{}, err
	}
	o, err := pgx.CollectExactlyOneRow(rows, pgx.RowToStructByPos[lineOrder])
	if errors.Is(err, pgx.ErrNoRows) {
		return o, ErrOrderOver
	}
	return o, err
}

func (o lineOrder) name() string { return fmt.Sprintf("%d x %s", o.Loads, o.Cargo) }

// TakeLineOrder takes an order for one company only. Its loads wait at the customer then.
func (g *Game) TakeLineOrder(ctx context.Context, companyID, orderID int64, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "take line order", "order": orderID}, func(tx pgx.Tx) (int64, error) {
		return 0, g.takeLineOrder(ctx, tx, companyID, orderID, false, g.now())
	})
	if err == nil {
		g.tellLines(0) // it is gone for all others
	}
	return err
}

// takeLineOrder gives an order to a company, with loads that wait at the customer.
func (g *Game) takeLineOrder(ctx context.Context, tx pgx.Tx, companyID, orderID int64, hires bool, now time.Time) error {
	tag, err := tx.Exec(ctx, `UPDATE line_order SET state = 'taken', company_id = $2, due_at = $3::timestamptz + due_ms * interval '1 millisecond', is_hired = $4 WHERE id = $1 AND state = 'open' AND expires_at > $3 AND (own_for IS NULL OR own_for = $2)`, orderID, companyID, now, hires)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrOrderGone
	}
	o, err := readLineOrder(ctx, tx, companyID, orderID)
	if err != nil {
		return err
	}
	for range o.Loads {
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO line_load (order_id) VALUES ($1) RETURNING id`, o.ID).Scan(&id); err != nil {
			return err
		}
		if err := g.offerLineLoad(ctx, tx, companyID, o, id, false, now); err != nil {
			return err
		}
	}
	return nil
}

// An order with more loads than a few would fill the market for the own trucks. So they see some of them,
// and the next one when somebody has taken one.
const smallLineOrder, lineLoadsShown = 8, 3

const lineLoadOpenFor = 10 * 365 * 24 * time.Hour // it waits until somebody comes

// offerLineLoad lets the own trucks bring a load to the stop, or away from the other one. Only its
// company sees it, and it counts nowhere in the market of the city.
func (g *Game) offerLineLoad(ctx context.Context, tx pgx.Tx, companyID int64, o lineOrder, loadID int64, isFar bool, now time.Time) error {
	from, to, road, meters := o.FromPlace, o.FromStop, o.FirstRoad, o.FirstMeters
	if isFar {
		from, to, road, meters = o.ToStop, o.ToPlace, o.LastRoad, o.LastMeters
	}
	l, err := g.anyLine(o.Line)
	if err != nil {
		return err
	}
	cargo, vehicle := sim.CargoByID(o.Cargo), l.kind.Vehicle
	_, err = tx.Exec(ctx, `WITH f AS (
			INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, vehicle, handling_ms, road_id, trailer, own_for, line_load)
			VALUES ($1, $2, $3, $4, $5, $6, 0, $7, $8, $9, $10, $11, $12, $13, $14, $15) RETURNING id)
		UPDATE line_load SET freight_id = f.id FROM f WHERE line_load.id = $15`,
		g.atlas.cityOf(from), g.atlas.cityOf(to), from, to, o.Cargo, o.Tonnes, meters, now.Add(lineLoadOpenFor), o.DueAt, vehicle.ID, vehicle.Handling.Milliseconds(), road, cargo.Trailer, companyID, loadID)
	return err
}

// lineLoad is one load of an order, as it is stored.
type lineLoad struct {
	ID      int64
	OrderID int64
	State   string
	Freight *int64
	TripID  *int64
	IsTaken bool // an own truck has it, or will fetch it
	Stop    *string
}

const lineLoadRow = `l.id, l.order_id, l.state, l.freight_id, l.trip_id, EXISTS (SELECT FROM freight f WHERE f.id = l.freight_id AND f.company_id IS NOT NULL), l.stop`

// waits is for a load that the own trucks could fetch, and that nobody has fetched.
func (l lineLoad) waits() bool { return (l.State == "customer" || l.State == "far") && !l.IsTaken }

// isElsewhere is for a load in the store of an airport beside the line. Own vans do not drive there.
func (l lineLoad) isElsewhere() bool { return l.State == "stored" && l.Stop != nil && l.TripID == nil }

func readLineLoads(ctx context.Context, q querier, where string, args ...any) ([]lineLoad, error) {
	rows, err := q.Query(ctx, `SELECT `+lineLoadRow+` FROM line_load l WHERE `+where+` ORDER BY l.id`, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowToStructByPos[lineLoad])
}

// keepFromTrucks takes loads that wait away from the own trucks, all or none.
func keepFromTrucks(ctx context.Context, tx pgx.Tx, companyID int64, loads []lineLoad) error {
	var ids []int64
	for _, l := range loads {
		if l.waits() {
			ids = append(ids, *l.Freight)
		}
	}
	var cities []string
	if err := tx.QueryRow(ctx, `SELECT array_agg(DISTINCT from_city ORDER BY from_city) FROM freight WHERE id = ANY ($1)`, ids).Scan(&cities); err != nil {
		return err
	}
	for _, city := range cities {
		if err := lockMarket(ctx, tx, city); err != nil {
			return err
		}
	}
	tag, err := tx.Exec(ctx, `UPDATE freight SET company_id = $2 WHERE id = ANY ($1) AND company_id IS NULL`, ids, companyID)
	if err == nil && tag.RowsAffected() != int64(len(ids)) {
		return ErrLoadNotHere // a truck was quicker
	}
	return err
}

// legOf is a part of the way of a load that a truck or van does.
type legOf int

const (
	firstLeg legOf = iota // to the stop
	lastLeg               // from the other one to the customer
	elseLeg               // the same from the airport beside the line
)

// hire is what somebody else takes for a load of this order, and how long it lasts in real time.
func (g *Game) hire(o lineOrder, on legOf) (sim.Money, time.Duration, int64) {
	l, err := g.anyLine(o.Line)
	if err != nil {
		return 0, 0, 0
	}
	meters, drive := o.FirstMeters, ms(o.FirstMs)
	switch on {
	case lastLeg:
		meters, drive = o.LastMeters, ms(o.LastMs)
	case elseLeg:
		// Nobody has asked for this road, so it is an estimate, always the same one.
		at, to := l.alternate, g.placeOf(o.ToPlace)
		km := 1.3 * asTheCrowFlies(routing.LonLat{Lon: at.Lon, Lat: at.Lat}, to.position()) / 1000
		meters, drive = int64(km*1000), time.Duration(km/80*float64(time.Hour))
	}
	price, takes := l.kind.Hire.For(meters, drive)
	return price, g.clock.Real(takes), meters
}

// mostLineLoads is how many there can be in one command: as many as the largest of all models takes. Until
// 1 January 2027, it was 100, and nobody could fill the large boat with its 110 places.
var mostLineLoads = func() (most int) {
	for _, l := range allLines {
		for _, m := range l.kind.Models {
			most = max(most, m.MaxLoads)
		}
	}
	return max(most, 100)
}()

func checkLoads(ids []int64) error {
	sorted := slices.Sorted(slices.Values(ids))
	if len(ids) > mostLineLoads || len(slices.Compact(sorted)) != len(ids) {
		return Invalid(fmt.Sprintf("choose each load only once, and at most %d", mostLineLoads))
	}
	return nil
}

// HireTrucks lets somebody else bring some loads to the stop, or away from the other one. The price
// is that for all of them.
func (g *Game) HireTrucks(ctx context.Context, companyID int64, ids []int64, price sim.Money, key string) error {
	if err := checkLoads(ids); err != nil {
		return err
	} else if len(ids) == 0 {
		return Invalid("choose the loads first")
	}
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "hire trucks", "loads": ids, "price": price}, func(tx pgx.Tx) (int64, error) {
		loads, err := readLineLoads(ctx, tx, `l.id = ANY ($1)`, ids)
		if err != nil {
			return 0, err
		}
		if len(loads) != len(ids) {
			return 0, ErrLoadNotHere
		}
		sum, err := g.hireLoads(ctx, tx, companyID, loads, g.now())
		if err != nil {
			return 0, err
		}
		if sum != price {
			return 0, ErrOtherPrice
		}
		return 0, g.spendOn(ctx, tx, companyID, "hired_truck", hiredFor(loads), entry{"lines", -sum})
	})
	return err
}

type lineTruckPayload struct {
	LoadID int64 `json:"loadId"`
	At     int64 `json:"at"` // when it is due, so that an event counts only once
}

// arriveHired is the arrival of a hired truck. It returns the company, or 0 if that has counted
// already.
func (g *Game) arriveHired(ctx context.Context, tx pgx.Tx, p lineTruckPayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT o.company_id FROM line_load l JOIN line_order o ON o.id = l.order_id WHERE l.id = $1`, p.LoadID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("load %d: %w", p.LoadID, err)
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	var at *time.Time
	if err := tx.QueryRow(ctx, `SELECT arrives_at FROM line_load WHERE id = $1`, p.LoadID).Scan(&at); err != nil || at == nil || at.UnixMilli() != p.At {
		return 0, err
	}
	return companyID, g.arriveLineLoad(ctx, tx, companyID, p.LoadID, *at)
}

// oldModels are those that nobody sells.
func oldModels() []string {
	return []string{sim.Train.Old().ID, sim.Plane.Old().ID, sim.Boat.Old().ID}
}

// arriveLineLoad puts a load that a truck has brought into the store of the stop, or hands it over
// to the customer. The caller has locked the lines of the company.
func (g *Game) arriveLineLoad(ctx context.Context, tx pgx.Tx, companyID, loadID int64, at time.Time) error {
	var state string
	var orderID int64
	if err := tx.QueryRow(ctx, `UPDATE line_load SET state = CASE WHEN state NOT IN ('customer', 'hired') THEN 'delivered' WHEN trip_id IS NULL THEN 'stored' ELSE 'aboard' END, -- it can have a place already
			delivered_at = CASE WHEN state IN ('far', 'far_hired') THEN $2::timestamptz END, arrives_at = NULL, waits_for = NULL
		WHERE id = $1 AND state IN ('customer', 'hired', 'far', 'far_hired') RETURNING state, order_id`, loadID, at).Scan(&state, &orderID); errors.Is(err, pgx.ErrNoRows) {
		return nil // it is there already
	} else if err != nil {
		return err
	}
	if state != "delivered" {
		return nil
	}
	var left int
	var last time.Time
	if err := tx.QueryRow(ctx, `SELECT count(*) FILTER (WHERE state <> 'delivered'), max(delivered_at) FROM line_load WHERE order_id = $1`, orderID).Scan(&left, &last); err != nil || left > 0 {
		return err
	}
	o, err := readLineOrder(ctx, tx, companyID, orderID)
	if err != nil || o.State != "taken" {
		return err
	}
	paid := sim.Payment(o.Pay, lateness(g.clock, last, o.DueAt))
	var old int // of the loads, that came with an old carrier
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM line_load l JOIN carrier_trip t ON t.id = l.trip_id JOIN carrier c ON c.id = t.carrier_id WHERE l.order_id = $1 AND c.model = ANY ($2)`, orderID, oldModels()).Scan(&old); err != nil {
		return err
	}
	paid += sim.OldBonus(paid, o.Loads, old)
	if _, err := tx.Exec(ctx, `UPDATE line_order SET state = 'done', paid = $2, ended_at = $3 WHERE id = $1`, o.ID, int64(paid), last); err != nil {
		return err
	}
	return bookAll(ctx, tx, companyID, last, "line_order", about{order: &o.ID, what: o.name()}, nil, entry{"freight", paid})
}

// lineLoadOf is the load of a line that a trip of a truck has on board, or 0.
func lineLoadOf(ctx context.Context, tx pgx.Tx, tripID int64) (id int64, err error) {
	err = tx.QueryRow(ctx, `SELECT coalesce(f.line_load, 0) FROM trip t LEFT JOIN freight f ON f.id = t.freight_id WHERE t.id = $1`, tripID).Scan(&id)
	return id, err
}

// lineOwnerOf is the company of a trip that has or had such a load, and 0 for all other trips.
func lineOwnerOf(ctx context.Context, tx pgx.Tx, tripID int64) (id int64, err error) {
	err = tx.QueryRow(ctx, `SELECT CASE WHEN f.line_load IS NOT NULL THEN k.company_id ELSE 0 END FROM trip t JOIN truck k ON k.id = t.truck_id LEFT JOIN freight f ON f.id = coalesce(t.freight_id, t.gave_up) WHERE t.id = $1`, tripID).Scan(&id)
	return id, err
}

// bringLineLoad is the arrival of an own truck. Most trips have no such load, and do not ask for the
// lock: some of them hold others already that come after it.
func (g *Game) bringLineLoad(ctx context.Context, tx pgx.Tx, companyID, tripID int64, arrived time.Time) error {
	id, err := lineLoadOf(ctx, tx, tripID)
	if err != nil || id == 0 {
		return err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return err
	}
	return g.arriveLineLoad(ctx, tx, companyID, id, arrived)
}

// loseLineLoad is for a truck that gives a load up on the way. Such a load is never lost: it is where
// the truck has fetched it again, and somebody else can bring it.
func (g *Game) loseLineLoad(ctx context.Context, tx pgx.Tx, companyID, freightID int64) error {
	var id *int64
	if err := tx.QueryRow(ctx, `SELECT line_load FROM freight WHERE id = $1`, freightID).Scan(&id); err != nil || id == nil {
		return err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return err
	}
	var order int64
	var state string
	if err := tx.QueryRow(ctx, `SELECT order_id, state FROM line_load WHERE id = $1`, *id).Scan(&order, &state); err != nil {
		return err
	}
	o, err := readLineOrder(ctx, tx, companyID, order)
	if err != nil {
		return err
	}
	return g.offerLineLoad(ctx, tx, companyID, o, *id, state == "far", g.now())
}

// GiveLineOrderBack ends an order without any pay. That is only possible while none of its loads is
// on the way. As a last way out, it also works without enough money.
func (g *Game) GiveLineOrderBack(ctx context.Context, companyID, orderID int64, price sim.Money, key string) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": "give line order back", "order": orderID, "price": price}, func(tx pgx.Tx) (int64, error) {
		o, err := readLineOrder(ctx, tx, companyID, orderID)
		if err != nil {
			return 0, err
		}
		if o.State != "taken" {
			return 0, ErrOrderOver
		}
		loads, err := readLineLoads(ctx, tx, `l.order_id = $1`, o.ID)
		if err != nil {
			return 0, err
		}
		for _, l := range loads {
			if !l.waits() && l.State != "stored" && l.State != "delivered" {
				return 0, ErrLoadsMove
			}
		}
		fee := sim.LineGiveBackFee(o.Pay)
		if fee != price {
			return 0, ErrOtherPrice
		}
		if err := keepFromTrucks(ctx, tx, companyID, loads); errors.Is(err, ErrLoadNotHere) {
			return 0, ErrLoadsMove
		} else if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE line_order SET state = 'given_back', ended_at = $2 WHERE id = $1`, o.ID, g.now()); err != nil {
			return 0, err
		}
		return 0, bookAll(ctx, tx, companyID, g.now(), "line_fee", about{order: &o.ID, what: o.name()}, nil, entry{"lines", -fee})
	})
	return err
}
