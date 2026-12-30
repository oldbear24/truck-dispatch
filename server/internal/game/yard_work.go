package game

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What the buildings do for the vehicles of their company. A trip that begins in the city
// of a yard can begin with a service in the workshop there, fill up at the own station, and
// go through the wash. As with everything else, that is decided when the trip begins, and is
// a part of its facts from then on. A plan for later counts with the yards of now.
//
// Whoever has nothing built gets nothing from here, not even a question to the source of
// chance. And whatever needs chance here has a source of its own, so nobody else in the
// world has other luck because somebody builds.

// base is a yard with everything that works for the vehicles that leave from its city.
type base struct {
	YardID int64                    `json:"id"`
	City   string                   `json:"city"`
	Tank   sim.Tank                 `json:"tank"` // of the fuel station
	Levels map[sim.BuildingKind]int `json:"levels"`
}

func (b *base) level(k sim.BuildingKind) sim.BuildingLevel {
	if b == nil {
		return sim.BuildingLevel{}
	}
	return k.Level(b.Levels[k])
}

type bases []base

func (list bases) in(city string) *base {
	for i := range list {
		if list[i].City == city {
			return &list[i]
		}
	}
	return nil
}

// perLoad is what a dispatcher of the company gets for a load that he books now.
func (list bases) perLoad() sim.Money {
	least := sim.DispatcherPerLoad
	for i := range list {
		if m := list[i].level(sim.Office).PerLoad; m > 0 {
			least = min(least, m)
		}
	}
	return least
}

// basesOf is a subquery for the yards of the company of truck k in which something is
// built, or null. While the buildings sleep, there are none.
const basesOf = `(SELECT json_agg(json_build_object('id', y.id, 'city', y.city_id, 'tank', json_build_object('ml', y.tank_ml, 'value', y.tank_value),
		'levels', (SELECT coalesce(json_object_agg(x.kind, x.level), '{}') FROM (SELECT b.kind, max(b.level) AS level FROM building b WHERE b.yard_id = y.id AND b.level > 0 GROUP BY b.kind) x)) ORDER BY y.id)
	FROM yard_books w JOIN yard y ON y.company_id = w.company_id AND y.left_at IS NULL WHERE w.company_id = k.company_id AND NOT w.is_asleep)`

// servicing is what the last service of a vehicle still means.
type servicing struct {
	IsOn  bool   `json:"isOn"`  // the player wants it to get one when it is due
	Since *int64 `json:"since"` // metres since the last one, null if there was none
	Level int    `json:"level"` // of the workshop then
}

// serviceOf is a subquery for that of truck k that stands still, and serviceAfter for one
// on trip t, at its end.
const (
	serviceOf    = `json_build_object('isOn', k.service_on, 'since', k.meters - k.serviced_meters, 'level', coalesce(k.service_level, 0))`
	serviceAfter = `json_build_object('isOn', k.service_on, 'since', k.meters - k.serviced_meters + t.extra_meters
		+ (SELECT coalesce(sum(r.meters), 0)::bigint FROM trip_leg l JOIN route_cache r ON r.id = l.route_id WHERE l.trip_id = t.id), 'level', coalesce(k.service_level, 0))`
)

func (s servicing) isDue() bool { return s.Since == nil || *s.Since >= sim.ServiceEvery }

// kmLeft is how far the vehicle can drive until the next one is due.
func (s servicing) kmLeft() int64 {
	if s.isDue() {
		return 0
	}
	return (sim.ServiceEvery - *s.Since + 999) / 1000
}

// after says what is left of it after a trip that began with one or not.
func (s servicing) after(p plan) servicing {
	if p.service > 0 {
		s.Since, s.Level = new(int64(0)), p.protection
	}
	if s.Since != nil {
		s.Since = new(*s.Since + p.meters())
	}
	return s
}

// withService works out a trip, with a service at its beginning if one is due and there is a
// workshop. The plan leaves it out if the load is late only because of it, unless the player
// has asked for it. The vehicle gets it before another trip then.
func (g *Game) withService(p plan, w whereabouts) plan {
	p.service, p.protection, p.leftOut = 0, 0, 0
	if !w.service.isDue() {
		p.protection = w.service.Level
	}
	here := w.bases.in(w.city).level(sim.Workshop)
	isWanted := w.service.IsOn
	if p.wantsService != nil {
		isWanted = *p.wantsService
	}
	if here.Service == 0 || !w.service.isDue() || p.freight != nil && p.freight.isTraining {
		return g.refuel(p)
	}
	if !isWanted {
		p.leftOut = here.Service
		return g.refuel(p)
	}
	with := p
	with.service, with.protection = here.Service, w.bases.in(w.city).Levels[sim.Workshop]
	with = g.refuel(with)
	if g.isLate(with) && p.wantsService == nil {
		p.leftOut = here.Service
		if p = g.refuel(p); !g.isLate(p) {
			return p
		}
	}
	return with
}

// lockTank reads the tank at home again with a lock, for a truck that may leave now. Two
// trucks cannot get the same fuel then. It comes after the lock of the trailers.
func lockTank(ctx context.Context, tx pgx.Tx, w *whereabouts) error {
	b := w.bases.in(w.city)
	if w.onTrip || b.level(sim.FuelStation).Tank == 0 {
		return nil
	}
	return tx.QueryRow(ctx, `SELECT tank_ml, tank_value FROM yard WHERE id = $1 FOR NO KEY UPDATE`, b.YardID).Scan(&b.Tank.Ml, &b.Tank.Value)
}

// leaveYard does everything in the own yard that belongs to a trip that begins now. The
// caller has locked the truck, and also the tank if the trip takes something from it.
func (g *Game) leaveYard(ctx context.Context, tx pgx.Tx, truckID int64, p plan) error {
	if p.service > 0 {
		if _, err := tx.Exec(ctx, `UPDATE truck SET serviced_meters = meters, service_level = $2 WHERE id = $1`, truckID, p.protection); err != nil {
			return err
		}
	}
	if p.base.level(sim.Wash).Price > 0 {
		until := p.departs.Add(g.clock.Real(sim.ShinesFor * 24 * time.Hour)).Truncate(time.Millisecond)
		if _, err := tx.Exec(ctx, `UPDATE truck SET shines_until = $2 WHERE id = $1`, truckID, until); err != nil {
			return err
		}
	}
	if s := p.filled; s != nil && s.At == inTheYard {
		tag, err := tx.Exec(ctx, `UPDATE yard SET tank_ml = tank_ml - $2, tank_value = tank_value - $3 WHERE id = $1 AND tank_ml >= $2 AND tank_value >= $3 AND (tank_ml > $2 OR tank_value = $3)`,
			p.base.YardID, s.Ml, int64(s.Value))
		if err != nil {
			return err
		}
		if tag.RowsAffected() == 0 {
			return ErrNewPlan // somebody was quicker
		}
		return schedule(ctx, tx, g.now(), fuelTaken, fuelTakenPayload{p.base.YardID})
	}
	return nil
}

// fuelTaken comes when a truck has left with fuel of the own station. The next loads of the
// others may have counted with it.
const fuelTaken = "fuel_taken"

type fuelTakenPayload struct {
	YardID int64 `json:"yardId"`
}

// officeSees is a query for the cities whose loads the company in $1 always sees: those
// with an office, and around a large one also the nearest others. Which ones those are
// follows only from the map. A smaller office does not look at any other city, because
// that means looking for a road from each of them.
var officeSees = func() string {
	var around []string
	for _, l := range sim.Office.Levels() {
		around = append(around, fmt.Sprint(l.Cities))
	}
	others := `(ARRAY[` + strings.Join(around, ", ") + `])[b.level]`
	return `SELECT c.id FROM yard_books w JOIN yard y ON y.company_id = w.company_id AND y.left_at IS NULL JOIN building b ON b.yard_id = y.id AND b.kind = 'office' AND b.level > 0
			JOIN city h ON h.id = y.city_id
			CROSS JOIN LATERAL (SELECT h.id UNION ALL (SELECT o.id FROM city o WHERE ` + others + ` > 0 AND o.id <> h.id AND EXISTS (SELECT FROM route_cache r WHERE r.from_city = o.id)
				ORDER BY power((o.lon - h.lon) * cos(radians(h.lat)), 2) + power(o.lat - h.lat, 2), o.id LIMIT ` + others + `)) c
		WHERE w.company_id = $1 AND NOT w.is_asleep`
}()

// SetService decides whether a vehicle gets a service when one is due.
func (g *Game) SetService(ctx context.Context, companyID, truckID int64, isOn bool) error {
	tag, err := g.db.Exec(ctx, `UPDATE truck SET service_on = $3 WHERE id = $1 AND company_id = $2 AND gone_at IS NULL`, truckID, companyID, isOn)
	if err == nil && tag.RowsAffected() == 0 {
		return fmt.Errorf("truck: %w", ErrNotFound)
	}
	if err == nil {
		g.OnNextChange(companyID, truckID)
	}
	return err
}

// ServiceView is the service of a vehicle as its company sees it.
type ServiceView struct {
	IsOn   bool  `json:"isOn"`
	KmLeft int64 `json:"kmLeft"` // until the next one. At 0, it gets one when it leaves from a yard with a workshop.
}

// ServiceQuote is about a service that is due at the beginning of a trip.
type ServiceQuote struct {
	Minutes int  `json:"minutes"` // of the game
	IsIn    bool `json:"isIn"`    // false if the player does not want it, or if the load would be late
}

func (p plan) serviceQuote() *ServiceQuote {
	if takes := max(p.service, p.leftOut); takes > 0 {
		return &ServiceQuote{int(takes.Minutes()), p.service > 0}
	}
	return nil
}

// The fuel station.

var (
	ErrNoStation = errors.New("there is no fuel station in this yard that works now")
	ErrFuelComes = errors.New("the last order is still on its way")
)

const (
	yardFuel       = "yard_fuel" // an order arrives
	leastFuelOrder = 100         // litres
)

type yardFuelPayload struct {
	YardID int64 `json:"yardId"`
	At     int64 `json:"at"` // when it is due, so that an event counts only for this order
}

// stationPrice is what an order costs today, for a litre. The price of the city is no
// secret, and the discount is that of the station.
func (g *Game) stationPrice(city string, l sim.BuildingLevel) sim.Money {
	usual := g.pricesOn(g.clock.Day(g.now())).in(city)
	return (usual*sim.Money(100-l.PercentOff) + 50) / 100
}

func (y *yard) best(k sim.BuildingKind) sim.BuildingLevel {
	most := 0
	for _, b := range y.buildings {
		if b.Kind == k {
			most = max(most, b.Level)
		}
	}
	return k.Level(most)
}

// room is how many whole litres can still be ordered.
func (y *yard) room() int64 {
	return max(y.best(sim.FuelStation).Tank-y.tank.Ml-y.ordered.Ml, 0) / 1000
}

// OrderFuel buys fuel for the tank of the own station. The player has to know the price,
// or nothing happens. As with the tank of a vehicle, no money leaves now: the trips pay
// for what they burn.
func (g *Game) OrderFuel(ctx context.Context, companyID, yardID, litres int64, price sim.Money, key string) error {
	_, err := g.inYard(ctx, companyID, yardID, key, map[string]any{"do": "order fuel", "litres": litres, "price": price}, func(tx pgx.Tx, y *yard) (int64, error) {
		l := y.best(sim.FuelStation)
		books, err := readBooks(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		room := y.room()
		switch {
		case l.Tank == 0 || books == nil || books.isAsleep:
			return 0, ErrNoStation
		case y.fuelComes != nil:
			return 0, ErrFuelComes
		case litres < leastFuelOrder:
			return 0, Invalid(fmt.Sprintf("the tank truck brings %d litres or more", leastFuelOrder))
		case litres > room:
			return 0, Invalid(fmt.Sprintf("the tank has room for %d litres now", room))
		case price != g.stationPrice(y.city, l):
			return 0, ErrOtherPrice
		}
		at := g.inGameTime(sim.FuelComes)
		order := sim.Tank{}.Fill(litres*1000, price)
		if _, err := tx.Exec(ctx, `UPDATE yard SET ordered_ml = $2, ordered_value = $3, fuel_comes_at = $4 WHERE id = $1`, y.id, order.Ml, int64(order.Value), at); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, at, yardFuel, yardFuelPayload{y.id, at.UnixMilli()})
	})
	return err
}

// fillStation puts an order into the tank of a station. It returns the company if there
// was one.
func (g *Game) fillStation(ctx context.Context, tx pgx.Tx, p yardFuelPayload) (owner int64, err error) {
	err = tx.QueryRow(ctx, `UPDATE yard SET tank_ml = tank_ml + ordered_ml, tank_value = tank_value + ordered_value, ordered_ml = NULL, ordered_value = NULL, fuel_comes_at = NULL
		WHERE id = $1 AND fuel_comes_at = $2 RETURNING company_id`, p.YardID, time.UnixMilli(p.At)).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil // the station has gone
	}
	return owner, err
}

// YardFuel is the tank of a fuel station. Nobody but its company sees it.
type YardFuel struct {
	Litres  int64      `json:"litres"`
	Tank    int64      `json:"tank"`
	Price   sim.Money  `json:"price"`   // average one of a litre in it
	Room    int64      `json:"room"`    // for an order. The numbers above are rounded, so nobody else can say that.
	Ordered *FuelOrder `json:"ordered"` // null for none
	Offer   FuelOffer  `json:"offer"`   // for an order
}

type FuelOrder struct {
	Litres    int64     `json:"litres"`
	Price     sim.Money `json:"price"`
	ArrivesAt int64     `json:"arrivesAt"`
}

type FuelOffer struct {
	Price sim.Money `json:"price"`
	Until int64     `json:"until"` // midnight of the game
}

func (g *Game) fuelIn(y *yard) *YardFuel {
	l := y.best(sim.FuelStation)
	if l.Tank == 0 {
		return nil
	}
	v := &YardFuel{Litres: litres(y.tank.Ml), Tank: litres(l.Tank), Price: y.tank.Price(), Room: y.room(), Offer: FuelOffer{g.stationPrice(y.city, l), g.clock.DayStart(g.clock.Day(g.now()) + 1).UnixMilli()}}
	if y.fuelComes != nil {
		v.Ordered = &FuelOrder{litres(y.ordered.Ml), y.ordered.Price(), y.fuelComes.UnixMilli()}
	}
	return v
}
