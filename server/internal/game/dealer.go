package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

var (
	ErrTooExpensive = errors.New("there is not enough money in the bank for this")
	ErrInherited    = errors.New("this vehicle belongs to the family, so nobody can sell it")
	ErrLeased       = errors.New("this vehicle is leased, so it can only go back to the dealer")
	ErrNotLeased    = errors.New("this vehicle is not leased, so it cannot go back")
	ErrLeaves       = errors.New("two payments were missed, so this vehicle goes back to the dealer after its trip")
)

const (
	leaseDue  = "lease_due"
	fleetLock = 7_283_003 // any constant, together with the id of a company
)

// lockFleet lets only one transaction at a time change what vehicles and people
// a company has, and who drives what. So two purchases never count on the same
// money, and nobody is hired twice. It always comes first, before the lock of
// any vehicle, and trips never take it. So nobody waits for each other.
func lockFleet(ctx context.Context, tx pgx.Tx, companyID int64) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, $2)`, int32(fleetLock), int32(companyID%math.MaxInt32))
	return err
}

// once carries out a command of a player about vehicles or people. Repeating it
// with the same key changes nothing and gives the same result.
func (g *Game) once(ctx context.Context, companyID int64, key string, request map[string]any, command func(tx pgx.Tx) (int64, error)) (result int64, err error) {
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		done, err := repeated(tx.QueryRow(ctx, `SELECT company_id = $2 AND request = $3 FROM fleet_command WHERE key = $1`, key, companyID, request))
		if err != nil {
			return err
		}
		if done {
			return tx.QueryRow(ctx, `SELECT result FROM fleet_command WHERE key = $1`, key).Scan(&result)
		}
		if result, err = command(tx); err != nil {
			return err
		}
		tag, err := tx.Exec(ctx, `INSERT INTO fleet_command (key, company_id, request, result) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`,
			key, companyID, request, result)
		if err == nil && tag.RowsAffected() == 0 {
			return ErrKeyUsed // by another company, at the same moment
		}
		return err
	})
	return result, err
}

// spend books what a company pays for something that it does not need. That
// never takes it below zero. The caller holds the lock of the fleet.
func (g *Game) spend(ctx context.Context, tx pgx.Tx, companyID int64, kind string, truckID *int64, entries ...entry) error {
	return g.spendOn(ctx, tx, companyID, kind, about{truck: truckID}, entries...)
}

func (g *Game) spendOn(ctx context.Context, tx pgx.Tx, companyID int64, kind string, a about, entries ...entry) error {
	cash, err := balance(ctx, tx, companyID)
	if err != nil {
		return err
	}
	for _, e := range entries {
		cash += e.gain
	}
	if cash < 0 {
		return ErrTooExpensive
	}
	return bookAll(ctx, tx, companyID, g.now(), kind, a, nil, entries...)
}

// ModelOffer is a vehicle at the dealer.
type ModelOffer struct {
	ID             string     `json:"id"`
	Type           string     `json:"type"`
	Price          sim.Money  `json:"price"`
	ValueAfterYear sim.Money  `json:"valueAfterYear"` // what selling pays after one game year of normal use
	IsUsed         bool       `json:"isUsed"`
	Lease          *LeaseView `json:"lease"` // null if it cannot be leased
	LitresPer100Km float64    `json:"litresPer100Km"`
	UpkeepPerKm    float64    `json:"upkeepPerKm"` // cents
}

type LeaseView struct {
	Deposit   sim.Money `json:"deposit"`
	Payment   sim.Money `json:"payment"` // the first one is due at once
	EveryDays int       `json:"everyDays"`
}

// Dealer is what a company can buy.
type Dealer struct {
	Models []ModelOffer         `json:"models"`
	Parts  map[string]sim.Money `json:"parts"`
	Paint  sim.Money            `json:"paint"`

	Trailers []TrailerOffer `json:"trailers"`

	Plate sim.Money `json:"plate"` // an own text on the number plate of any vehicle
}

// normalUse is what a truck of an average player drives in a game year, from the
// simulation. The dealer only uses it to say what a vehicle will be worth.
const normalUse = 60_000_000 // metres

// Dealer returns all vehicles and parts with their prices.
func (g *Game) Dealer() Dealer {
	d := Dealer{Parts: partPrices, Paint: paintPrice, Trailers: g.trailerOffers(), Plate: PlatePrice}
	for _, m := range sim.Models {
		if m.Price == 0 {
			continue
		}
		o := ModelOffer{ID: m.ID, Type: m.Type.ID, Price: m.Price, ValueAfterYear: m.Value(m.Price, sim.GameYear, normalUse), IsUsed: m.IsUsed}
		o.LitresPer100Km, o.UpkeepPerKm = m.Consumption(*g.rates())
		if m.Terms != nil {
			o.Lease = &LeaseView{m.Terms.Deposit, m.Terms.Payment, m.Terms.Days}
		}
		d.Models = append(d.Models, o)
	}
	return d
}

// Purchase is a new vehicle for a company.
type Purchase struct {
	Model string `json:"model"`
	How   string `json:"how"` // "buy" or "lease"
	Name  string `json:"name"`
}

// Acquire buys or leases a vehicle and returns its id. It stands in the home
// city at once, and still needs a driver.
func (g *Game) Acquire(ctx context.Context, companyID int64, in Purchase, key string) (int64, error) {
	name, err := vehicleName(in.Name)
	if err != nil {
		return 0, err
	}
	var model *sim.Model
	for _, m := range sim.Models {
		if m.ID == in.Model && m.Price > 0 {
			model = &m
		}
	}
	switch {
	case model == nil:
		return 0, Invalid("choose a vehicle from the list")
	case in.How != "buy" && in.How != "lease":
		return 0, Invalid("choose to buy or to lease the vehicle")
	case in.How == "lease" && model.Terms == nil:
		return 0, Invalid("this vehicle can only be bought")
	}
	isLease := in.How == "lease"
	id, err := g.once(ctx, companyID, key, map[string]any{"do": in.How, "model": in.Model, "name": name}, func(tx pgx.Tx) (id int64, err error) {
		var home string
		if err := tx.QueryRow(ctx, `SELECT home_city FROM company WHERE id = $1`, companyID).Scan(&home); err != nil {
			return 0, missing("company", err)
		}
		now := g.now()
		var paid *sim.Money
		if !isLease {
			paid = &model.Price
		}
		if id, err = g.receive(ctx, tx, companyID, *model, name, home, paid); err != nil {
			return 0, err
		}
		if err := g.givePlates(ctx, tx, companyID); err != nil {
			return 0, err
		}
		if isLease {
			t := *model.Terms
			if err := g.spend(ctx, tx, companyID, "deposit", &id, entry{"deposits", -t.Deposit}); err != nil {
				return 0, err
			}
			if err := g.spend(ctx, tx, companyID, "lease", &id, entry{"lease", -t.Payment}); err != nil {
				return 0, err
			}
			next := g.nextPayment(now, t.Days)
			if _, err := tx.Exec(ctx, `INSERT INTO lease (truck_id, deposit, payment, days, next_at) VALUES ($1, $2, $3, $4, $5)`,
				id, int64(t.Deposit), int64(t.Payment), t.Days, next); err != nil {
				return 0, err
			}
			if err := schedule(ctx, tx, next, leaseDue, leaseDuePayload{TruckID: id, At: next.UnixMilli()}); err != nil {
				return 0, err
			}
		} else if err := g.spend(ctx, tx, companyID, "vehicle", &id, entry{"vehicles", -model.Price}); err != nil {
			return 0, err
		}
		return id, g.offerWork(ctx, tx, *model, home)
	})
	if err == nil {
		g.OnTruckChange(id)
		g.wakeWorker()
	}
	return id, err
}

// receive puts a vehicle into a city that a company gets there, with a full tank, and a truck
// with a normal trailer. It has no driver and no number plate yet. Without a price, it is
// leased.
func (g *Game) receive(ctx context.Context, tx pgx.Tx, companyID int64, m sim.Model, name, city string, paid *sim.Money) (id int64, err error) {
	now, tank := g.now(), m.Type.FullTank(g.rates().FuelPerLitre)
	if err := tx.QueryRow(ctx, `INSERT INTO truck (company_id, number, type, model, name, city_id, place_id, is_inherited, paid, since, tank_ml, tank_value)
		VALUES ($1, (SELECT coalesce(max(number), 0) + 1 FROM truck WHERE company_id = $1), $2, $3, $4, $5, $6, false, $7, $8, $9, $10) RETURNING id`,
		companyID, m.Type.ID, m.ID, name, city, g.atlas[city].places[0].ID, (*int64)(paid), now, tank.Ml, int64(tank.Value)).Scan(&id); err != nil || m.Type.ID != sim.Truck.ID {
		return id, err
	}
	if err := giveTrailer(ctx, tx, companyID, id, false, now); err != nil {
		return 0, err
	}
	var trucks int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM truck WHERE company_id = $1 AND type = $2 AND gone_at IS NULL`, companyID, sim.Truck.ID).Scan(&trucks); err != nil || trucks < 2 {
		return id, err
	}
	return id, send(ctx, tx, companyID, story.SecondTruck, now)
}

// offerWork makes work wait for a vehicle that has just come to a company, like for one that
// has just arrived.
func (g *Game) offerWork(ctx context.Context, tx pgx.Tx, m sim.Model, city string) error {
	if err := lockMarket(ctx, tx, city); err != nil {
		return err
	}
	if m.Type.ID == sim.Van.ID {
		return g.offerErrands(ctx, tx, city, g.now(), 0)
	}
	return g.keepOneOpen(ctx, tx, city, g.now())
}

func (g *Game) nextPayment(from time.Time, days int) time.Time {
	return from.Add(g.clock.Real(time.Duration(days) * 24 * time.Hour)).Truncate(time.Millisecond)
}

// property is how a company has a vehicle.
type property struct {
	model       sim.Model
	name        string
	isInherited bool
	paid        *int64
	since       time.Time
	meters      int64
	lease       *agreement
	wear        *wearing // nil if the maintenance is paid with every kilometre
	isNeglected bool     // somebody has replaced a part too late
	isUsed      bool     // from an ad
}

// agreement is a lease as it stands now.
type agreement struct {
	deposit, payment sim.Money
	days             int
	nextAt           time.Time
	missed           int
}

var propertyColumns = `k.model, k.name, k.is_inherited, k.paid, k.since, k.meters, ` + wearOf + `, ` + wasNeglected + `, k.before_meters > 0, l.deposit, l.payment, l.days, l.next_at, l.missed`

func (p *property) scan(row pgx.Row) error { return p.scanLast(row) }

// scanLast reads a row that has other columns before those of the property.
func (p *property) scanLast(row pgx.Row, others ...any) error {
	var model string
	var deposit, payment *int64
	var days, missed *int
	var next *time.Time
	if err := row.Scan(append(others, &model, &p.name, &p.isInherited, &p.paid, &p.since, &p.meters, &p.wear, &p.isNeglected, &p.isUsed, &deposit, &payment, &days, &next, &missed)...); err != nil {
		return err
	}
	p.model = sim.ModelByID(model)
	if deposit != nil {
		p.lease = &agreement{sim.Money(*deposit), sim.Money(*payment), *days, *next, *missed}
	}
	return nil
}

// value returns what selling a vehicle pays now, or nil if it cannot be sold.
func (g *Game) value(p property) *sim.Money {
	if p.isInherited || p.lease != nil || p.paid == nil {
		return nil
	}
	age := g.clock.Game(g.now()).Sub(g.clock.Game(p.since))
	usual := p.model.Value(sim.Money(*p.paid), age, p.meters)
	if p.isUsed {
		usual = p.model.ValueUsed(sim.Money(*p.paid), age, p.meters)
	}
	if p.wear != nil {
		return new(sim.ValueWith(usual, owedCare(p.wear, p.model, *g.rates()), p.hasCompleteBook()))
	}
	return &usual
}

// hasCompleteBook reports whether somebody has looked after the vehicle for a while, always in
// time, and does so now.
func (p property) hasCompleteBook() bool {
	return p.wear != nil && !p.isNeglected && slices.Min(p.wear.conditions(p.model)) >= sim.WornAt && p.wear.since(p.model) >= sim.BookMoreAfter
}

// standing locks a vehicle that has to stand still, without a next load.
func (g *Game) standing(ctx context.Context, tx pgx.Tx, companyID, truckID int64) (p property, w whereabouts, err error) {
	if w, err = locate(ctx, tx, companyID, truckID); err != nil {
		return p, w, err
	}
	if w.paused {
		return p, w, ErrPaused
	} else if w.onTrip {
		return p, w, ErrBusy
	} else if w.isShown {
		return p, w, ErrInMuseum
	}
	return p, w, p.scan(tx.QueryRow(ctx, `SELECT `+propertyColumns+` FROM truck k LEFT JOIN lease l ON l.truck_id = k.id WHERE k.id = $1`, truckID))
}

// Sell gives a vehicle that the company has bought to the dealer.
func (g *Game) Sell(ctx context.Context, companyID, truckID int64, key string) error {
	return g.giveAway(ctx, companyID, truckID, key, "sell", func(tx pgx.Tx, p property, w whereabouts) error {
		value := g.value(p)
		switch {
		case p.isInherited:
			return ErrInherited
		case value == nil:
			return ErrLeased
		}
		if err := bookVehicle(ctx, tx, companyID, g.now(), "sale", &truckID, nil, entry{"vehicles", *value}); err != nil {
			return err
		}
		return letGo(ctx, tx, companyID, truckID, w, g.now(), false)
	})
}

// Return gives a leased vehicle back before the lease ends by itself.
func (g *Game) Return(ctx context.Context, companyID, truckID int64, key string) error {
	return g.giveAway(ctx, companyID, truckID, key, "return", func(tx pgx.Tx, p property, w whereabouts) error {
		switch {
		case p.isInherited:
			return ErrInherited
		case p.lease == nil:
			return ErrNotLeased
		}
		return g.endLease(ctx, tx, companyID, truckID, *p.lease, w, g.now(), nil, false)
	})
}

func (g *Game) giveAway(ctx context.Context, companyID, truckID int64, key, how string, away func(pgx.Tx, property, whereabouts) error) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": how, "vehicle": truckID}, func(tx pgx.Tx) (int64, error) {
		p, w, err := g.standing(ctx, tx, companyID, truckID)
		if err != nil {
			return 0, err
		}
		return 0, away(tx, p, w)
	})
	if err == nil {
		g.OnTruckChange(truckID)
	}
	return err
}

// letGo takes a vehicle that stands in a city away from its company. The driver
// stays in that city, and a normal trailer goes along with a truck.
func letGo(ctx context.Context, tx pgx.Tx, companyID, truckID int64, w whereabouts, at time.Time, hasToGo bool) error {
	if err := takeBack(ctx, tx, companyID, truckID, hasToGo, at); err != nil {
		return err
	}
	if err := getOut(ctx, tx, truckID, w); err != nil {
		return err
	}
	if err := dogStays(ctx, tx, truckID); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE truck SET city_id = NULL, place_id = NULL, at_stop = NULL, gone_at = $2 WHERE id = $1`, truckID, at)
	return err
}

// endLease gives a leased vehicle back. The deposit pays what the company still
// owes, and the company gets the rest.
func (g *Game) endLease(ctx context.Context, tx pgx.Tx, companyID, truckID int64, l agreement, w whereabouts, at time.Time, reason *string, hasToGo bool) error {
	entries := []entry{{"deposits", l.deposit}}
	if owed := l.owed(); owed > 0 {
		entries = append(entries, entry{"lease", -owed})
	}
	// The dealer wants it back as it is with the usual care, but never more than the deposit.
	if care := min(owedCare(w.wear, w.crew.Model, *g.rates()), l.deposit-l.owed()); care > 0 {
		entries = append(entries, entry{"upkeep", -care})
	}
	if err := bookVehicle(ctx, tx, companyID, at, "deposit", &truckID, reason, entries...); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM lease WHERE truck_id = $1`, truckID); err != nil {
		return err
	}
	return letGo(ctx, tx, companyID, truckID, w, at, hasToGo)
}

// pay takes a payment that is due, together with those that were missed before, as
// far as the company has the money. It returns how many that are.
func (l *agreement) pay(cash sim.Money) (paid int) {
	due := l.missed + 1
	for paid < due && cash-sim.Money(paid+1)*l.payment >= -sim.Overdraft {
		paid++
	}
	l.missed = due - paid
	return paid
}

// owed is what missed payments cost when the vehicle goes back. The deposit is
// always enough for the few that can be missed.
func (l agreement) owed() sim.Money { return min(sim.Money(l.missed)*l.payment, l.deposit) }

// leaseDuePayload names a payment by its time. 0 is no payment, but a vehicle
// that should go back.
type leaseDuePayload struct {
	TruckID int64 `json:"truckId"`
	At      int64 `json:"at"`

	TrailerID int64 `json:"trailerId,omitempty"` // for one that is leased alone, and then there is no truck
}

// sendBack gives a vehicle back that has arrived somewhere after two missed
// payments, unless it is on its next trip already. The same goes for its trailer.
func sendBack(ctx context.Context, tx pgx.Tx, truckID int64, at time.Time) error {
	if err := sendTrailersBack(ctx, tx, truckID, at); err != nil {
		return err
	}
	var isOver bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM lease l JOIN truck k ON k.id = l.truck_id
		WHERE k.id = $1 AND NOT EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting') AND (k.city_id IS NOT NULL OR k.at_stop IS NOT NULL AND NOT EXISTS (SELECT FROM trip t WHERE t.truck_id = k.id AND t.state = 'paused')) AND l.missed >= $2)`, truckID, sim.MissedPayments).Scan(&isOver); err != nil || !isOver {
		return err
	}
	// The end of a lease needs the lock of the fleet, which comes before that of
	// the vehicle. So it is an event of its own.
	return schedule(ctx, tx, at, leaseDue, leaseDuePayload{TruckID: truckID})
}

// payLease takes a payment that is due, together with those that were missed
// before, as far as the company has the money. A payment that would take it too
// far below zero is missed. After two in a row, the vehicle goes back as soon as
// it stands still. So somebody who is away for months does not owe more and more.
//
// If only the owner may know what has changed, it returns the owner, too.
func (g *Game) payLease(ctx context.Context, tx pgx.Tx, e leaseDuePayload) (changed, owner int64, err error) {
	if err := tx.QueryRow(ctx, `SELECT company_id FROM truck WHERE id = $1`, e.TruckID).Scan(&owner); err != nil {
		return 0, 0, fmt.Errorf("truck %d: %w", e.TruckID, err)
	}
	if err := lockFleet(ctx, tx, owner); err != nil {
		return 0, 0, err
	}
	w, err := locate(ctx, tx, owner, e.TruckID)
	if errors.Is(err, ErrNotFound) {
		return 0, 0, nil // it has gone back already
	} else if err != nil {
		return 0, 0, err
	}
	var p property
	if err := p.scan(tx.QueryRow(ctx, `SELECT `+propertyColumns+` FROM truck k LEFT JOIN lease l ON l.truck_id = k.id WHERE k.id = $1`, e.TruckID)); err != nil {
		return 0, 0, err
	}
	l := p.lease
	if l == nil {
		return 0, 0, nil
	}
	at := g.now()
	switch {
	case e.At == 0:
	case e.At != l.nextAt.UnixMilli():
		return 0, 0, nil // this payment is over
	default:
		at = l.nextAt
		cash, err := balance(ctx, tx, owner)
		if err != nil {
			return 0, 0, err
		}
		paid := l.pay(cash)
		if paid > 0 {
			if err := bookVehicle(ctx, tx, owner, at, "lease", &e.TruckID, nil, entry{"lease", -sim.Money(paid) * l.payment}); err != nil {
				return 0, 0, err
			}
		}
		l.nextAt = g.nextPayment(at, l.days)
		if _, err := tx.Exec(ctx, `UPDATE lease SET missed = $2, next_at = $3 WHERE truck_id = $1`, e.TruckID, l.missed, l.nextAt); err != nil {
			return 0, 0, err
		}
	}
	if l.missed >= sim.MissedPayments && !w.onTrip {
		reason := fmt.Sprintf("%d payments in a row were missed, so the vehicle went back. The deposit paid for them.", l.missed)
		if err := g.endLease(ctx, tx, owner, e.TruckID, *l, w, at, &reason, true); err != nil {
			return 0, 0, err
		}
		text := fmt.Sprintf("%s (%s) went back to the dealer, because %d payments in a row were missed. The deposit paid the missed %s, and %s of it came back to you.",
			p.name, catalogue.ModelByID(p.model.ID).Name, l.missed, euros(l.owed()), euros(l.deposit-l.owed()))
		return e.TruckID, 0, g.Tell(ctx, tx, owner, text)
	}
	if e.At == 0 {
		return 0, 0, nil
	}
	return e.TruckID, owner, schedule(ctx, tx, l.nextAt, leaseDue, leaseDuePayload{TruckID: e.TruckID, At: l.nextAt.UnixMilli()})
}

// euros writes an amount for a sentence, such as "1,200 EUR".
func euros(m sim.Money) string {
	text := fmt.Sprintf("%d", m/sim.Euro)
	for i := len(text) - 3; i > 0; i -= 3 {
		text = text[:i] + "," + text[i:]
	}
	return text + " EUR"
}
