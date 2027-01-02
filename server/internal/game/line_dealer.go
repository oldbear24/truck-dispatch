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

// The dealer of trains, planes and boats. Everything goes as at that of the trucks, see dealer.go: one can
// buy or lease a new one, sell it or give it back, and a lease ends after two missed payments.

var (
	ErrCarrierLeased    = errors.New("this one is leased, so it can only go back to the dealer")
	ErrCarrierNotLeased = errors.New("this one is not leased, so it cannot go back")
)

const lineLease = "line_lease" // a payment is due

// CarrierDealer is what a company can buy for its lines.
type CarrierDealer struct {
	Models []CarrierOffer `json:"models"`
	Plate  sim.Money      `json:"plate"` // an own sign
}

type CarrierOffer struct {
	ID             string     `json:"id"`
	Type           string     `json:"type"` // train, plane or boat
	Price          sim.Money  `json:"price"`
	ValueAfterYear sim.Money  `json:"valueAfterYear"`
	IsUsed         bool       `json:"isUsed"`
	Lease          *LeaseView `json:"lease"` // null if it cannot be leased
	UpkeepPerKm    float64    `json:"upkeepPerKm"`

	Half   HalfView    `json:"half"`   // half now, and the rest later
	Advice *AdviceView `json:"advice"` // null for most
	Dear   *DearView   `json:"dear"`   // it does not fit to this line, null for most

	Line           string       `json:"line"`
	Name           string       `json:"name"`
	EnergyPer100Km EnergyAmount `json:"energyPer100Km"`
	MaxLoads       int          `json:"maxLoads"`
	MaxTonnes      float64      `json:"maxTonnes"` // of freight, for a plane together with its fuel
	SlowKmh        int          `json:"slowKmh"`
	FastKmh        int          `json:"fastKmh"`
	Tank           *int         `json:"tank"`                // null without one
	LeastCm        *int         `json:"leastCm"`             // the water that a boat needs without any freight, null for all others
	MostWaves      *float64     `json:"mostWaves,omitempty"` // metres. Higher ones are a storm for a ship. Not there for all others.
	IceCm          *int         `json:"iceCm,omitempty"`     // from so much on, a ship waits for the icebreaker. The same.
	Stops          []string     `json:"stops"`               // where one can get it

	Usual  sim.CarrierLook `json:"usual"`
	Extras []sim.LookExtra `json:"extras"`
	Paint  sim.Money       `json:"paint"`
}

// DearView warns about a plane that earns little on a line, because its loads cost much more than those of the best one
// there.
type DearView struct {
	Loads int `json:"loads"` // about so many fit into it, together with the fuel for this way
	More  int `json:"more"`  // percent that each of them costs more
}

// tooDear is how much more a load may cost than in the best plane of the line before the dealer warns.
const tooDear = 1.25

// dearOn is that warning for all planes at the dealer, by their model. It counts a full flight without any wind, in the
// middle of both directions.
func (l line) dearOn() map[string]*DearView {
	if l.kind.Air == nil {
		return nil
	}
	type full struct{ loads, each float64 }
	all, best := map[string]full{}, math.Inf(1)
	for _, m := range l.kind.Models {
		var x full
		for _, stop := range l.stops {
			loads, each := l.kind.With(m.ID).FullFlight(l.way.Meters, straight(l.position(stop), l.position(l.alternate.ID)))
			x.loads, x.each = x.loads+loads/2, x.each+float64(each)/2
		}
		all[m.ID], best = x, min(best, x.each)
	}
	list := map[string]*DearView{}
	for id, x := range all {
		if x.each > tooDear*best {
			list[id] = &DearView{int(math.Round(x.loads)), int(math.Round(100 * (x.each/best - 1)))}
		}
	}
	return list
}

type EnergyAmount struct {
	Amount int    `json:"amount"`
	Unit   string `json:"unit"`
}

// CarrierDealer returns all models of all lines that this world has.
func (g *Game) CarrierDealer() (CarrierDealer, error) {
	d := CarrierDealer{Models: []CarrierOffer{}, Plate: PlatePrice}
	if !g.HasLines() {
		return d, ErrNotFound
	}
	for _, l := range g.openNow() {
		dear := l.dearOn()
		for _, m := range l.kind.Models {
			k := l.kind.With(m.ID)
			o := CarrierOffer{ID: m.ID, Type: k.ID, Price: m.Price, ValueAfterYear: m.Value(m.Price, sim.GameYear, k.YearOfUse()), UpkeepPerKm: math.Round(10*float64(k.Machine.PerKm)/line{way: l.way, kind: k}.kmForWear()) / 10, Half: halfView(m), Dear: dear[m.ID],
				Line: l.id, Name: m.Name, EnergyPer100Km: EnergyAmount{k.EnergyPer100Km(), k.Machine.Energy.Unit}, MaxLoads: m.MaxLoads, MaxTonnes: k.Carries(), SlowKmh: m.Slow, FastKmh: m.Fast, Stops: l.stops[:],
				Usual: k.Look.Usual, Extras: k.Look.Extras, Paint: k.Look.Paint}
			if t := m.Terms; t != nil {
				o.Lease = &LeaseView{t.Deposit, t.Payment, t.Days}
			}
			if k.Machine.Energy.Tank > 0 {
				o.Tank = &k.Machine.Energy.Tank
			}
			if k.Sea != nil {
				o.MostWaves, o.IceCm = &k.Sea.MostWaves, new(int(k.Sea.MostIce))
			}
			if k.Water != nil {
				o.LeastCm = new(k.Water.Needs(0))
			}
			d.Models = append(d.Models, o)
		}
	}
	return d, nil
}

// CarrierPurchase is a new train, plane or boat for a company.
type CarrierPurchase struct {
	Model string `json:"model"`
	How   string `json:"how"`  // buy, lease or half
	Name  string `json:"name"` // empty for none
	Stop  string `json:"stop"`
	Line  string `json:"line"` // only for a stop that two lines share. Empty for the first of them.
}

// AcquireCarrier buys or leases one, which stands at a stop of its line then. The price is what is due at
// once: for a lease, that is the deposit and the first payment. It returns the id.
func (g *Game) AcquireCarrier(ctx context.Context, companyID int64, in CarrierPurchase, price sim.Money, key string) (int64, error) {
	var name *string
	if in.Name != "" {
		clean, err := vehicleName(in.Name)
		if err != nil {
			return 0, err
		}
		name = &clean
	}
	var l line
	var model *sim.CarrierModel
	for _, x := range g.openNow() {
		isIt := slices.Contains(x.stops[:], in.Stop) && (in.Line == "" || x.id == in.Line) // the stop says for which line
		if m, ok := x.kind.Sold(in.Model); ok && (model == nil || isIt) {
			if model, l = &m, x; isIt {
				break
			}
		}
	}
	isLease, isHalf := in.How == "lease", in.How == "half"
	switch {
	case !g.HasLines():
		return 0, ErrNotFound
	case model == nil || in.Stop != l.stops[0] && in.Stop != l.stops[1] || in.Line != "" && in.Line != l.id:
		return 0, Invalid("choose a model and one of the two stops from the list")
	case in.How != "buy" && !isLease && !isHalf:
		return 0, Invalid("choose to buy or to lease it, or to pay half of it now")
	case isLease && model.Terms == nil:
		return 0, Invalid("this one can only be bought")
	}
	asked := map[string]any{"do": in.How + " carrier", "model": in.Model, "name": in.Name, "stop": in.Stop, "price": price}
	if in.Line != "" {
		asked["line"] = in.Line
	}
	return g.onLines(ctx, companyID, key, asked, func(tx pgx.Tx) (id int64, err error) {
		due := model.Price
		if isLease {
			due = model.Terms.Deposit + model.Terms.Payment
		} else if isHalf {
			due = model.Half().Now
		}
		if price != due {
			return 0, ErrOtherPrice
		}
		paid := model.Price
		if isLease {
			paid = 0
		}
		if id, err = g.receiveCarrier(ctx, tx, companyID, l, *model, in.Stop, name, paid, nil); err != nil {
			return 0, err
		}
		a := about{carrier: &id, what: model.Name}
		if isHalf {
			if err := g.beginDebt(ctx, tx, id, model.Half()); err != nil {
				return 0, err
			}
		}
		if !isLease {
			return id, g.spendOn(ctx, tx, companyID, "carrier", a, entry{"lines", -price})
		}
		t := *model.Terms
		if err := g.spendOn(ctx, tx, companyID, "deposit", a, entry{"deposits", -t.Deposit}); err != nil {
			return 0, err
		}
		if err := g.spendOn(ctx, tx, companyID, "lease", a, entry{"lease", -t.Payment}); err != nil {
			return 0, err
		}
		next := g.nextPayment(g.now(), t.Days)
		if _, err := tx.Exec(ctx, `INSERT INTO carrier_lease (carrier_id, deposit, payment, days, next_at) VALUES ($1, $2, $3, $4, $5)`, id, int64(t.Deposit), int64(t.Payment), t.Days, next); err != nil {
			return 0, err
		}
		return id, schedule(ctx, tx, next, lineLease, lineLeasePayload{id, next.UnixMilli()})
	})
}

// receiveCarrier puts one at a stop that a company gets there, with a sign and something in its tank. The
// price is 0 for a leased one. One from an ad has its sign already.
func (g *Game) receiveCarrier(ctx context.Context, tx pgx.Tx, companyID int64, l line, m sim.CarrierModel, stop string, name *string, price sim.Money, sign *string) (id int64, err error) {
	c := l.kind.With(m.ID).Machine
	if err := tx.QueryRow(ctx, `INSERT INTO carrier (company_id, line, number, model, name, stop, home, bought_at, price, meters, tank, care_up_to, goes_on)
		VALUES ($1, $2, (SELECT coalesce(max(number), 0) + 1 FROM carrier WHERE company_id = $1 AND line = ANY ($10)), $3, $4, $5, $5, $6, $7, 0, nullif($8, 0), $9, true) RETURNING id`, companyID, l.id, m.ID, name, stop, g.now(), int64(price), c.Energy.New, int64(c.UpTo), l.sameKind()).Scan(&id); err != nil {
		return 0, err
	}
	if err := lockSigns(ctx, tx); err != nil {
		return 0, err
	}
	if sign != nil {
		_, err := tx.Exec(ctx, `UPDATE carrier SET sign = $2 WHERE id = $1`, id, *sign)
		return id, err
	}
	return id, g.giveSign(ctx, tx, l, id, stop)
}

// leaseOfCarrier returns the lease of one, or nil.
func leaseOfCarrier(ctx context.Context, q querier, id int64) (*agreement, error) {
	var l agreement
	var deposit, payment int64
	err := q.QueryRow(ctx, `SELECT deposit, payment, days, next_at, missed FROM carrier_lease WHERE carrier_id = $1`, id).Scan(&deposit, &payment, &l.days, &l.nextAt, &l.missed)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	l.deposit, l.payment = sim.Money(deposit), sim.Money(payment)
	return &l, err
}

// owedCare is what it costs to bring all parts to the condition in which somebody else would have left
// them.
func (x condition) owedCare() (sum sim.Money) {
	for i, p := range x.machine.Parts {
		if x.defect.is(p.ID) {
			sum += x.defect.Price
			continue
		}
		sum += x.machine.ToKept(p, x.list[i])
	}
	return sum
}

// carrierValue is what selling one pays now, or nil for a leased one.
func (g *Game) carrierValue(l line, c carrier, now condition, lease *agreement) *sim.Money {
	if lease != nil || c.Price == 0 {
		return nil
	}
	age := g.clock.Game(g.now()).Sub(g.clock.Game(c.Bought))
	value := l.kind.Usual().Value
	if c.BeforeMeters > 0 {
		value = l.kind.Usual().ValueUsed
	}
	return new(sim.ValueWith(value(c.Price, age, c.Meters), now.owedCare(), false))
}

// back is what of the deposit comes back today, and what the dealer keeps for payments and for care.
func (l agreement) back(care sim.Money) (rest, owed, kept sim.Money) {
	owed = l.owed()
	kept = max(min(care, l.deposit-owed), 0)
	return l.deposit - owed - kept, owed, kept
}

// CarrierLeaseNow is a lease that is running.
type CarrierLeaseNow struct {
	LeaseNow
	Back sim.Money `json:"back"` // of the deposit, if it goes back now
}

// leaveCarrier is for one that stands still and goes away. Whoever sat in it stays in that city.
func (g *Game) leaveCarrier(ctx context.Context, companyID, carrierID int64, key, how string, away func(tx pgx.Tx, l line, c carrier, now condition, lease *agreement) error) error {
	_, err := g.onLines(ctx, companyID, key, map[string]any{"do": how + " carrier", "carrier": carrierID}, func(tx pgx.Tx) (int64, error) {
		l, c, err := g.stillCarrier(ctx, tx, companyID, carrierID)
		if err != nil {
			return 0, err
		}
		now, err := conditionOf(ctx, tx, l.kind, c)
		if err != nil {
			return 0, err
		}
		lease, err := leaseOfCarrier(ctx, tx, c.ID)
		if err != nil {
			return 0, err
		}
		return 0, away(tx, l, c, now, lease)
	})
	return err
}

// stillCarrier returns one that stands somewhere without a plan.
func (g *Game) stillCarrier(ctx context.Context, tx pgx.Tx, companyID, id int64) (l line, c carrier, err error) {
	if c, err = readCarrier(ctx, tx, companyID, id); err != nil {
		return l, c, err
	}
	if l, err = g.lineFor(c.Line, c.Model); err != nil {
		return l, c, err
	}
	if _, err := openTripOf(ctx, tx, id); err == nil || c.Stop == nil {
		return l, c, ErrCarrierBusy
	} else if !errors.Is(err, pgx.ErrNoRows) {
		return l, c, err
	}
	return l, c, nil
}

// SellCarrier gives one that the company has bought to the dealer.
func (g *Game) SellCarrier(ctx context.Context, companyID, carrierID int64, key string) error {
	return g.leaveCarrier(ctx, companyID, carrierID, key, "sell", func(tx pgx.Tx, l line, c carrier, now condition, lease *agreement) error {
		value := g.carrierValue(l, c, now, lease)
		if value == nil {
			return ErrCarrierLeased
		}
		if err := bookAll(ctx, tx, companyID, g.now(), "sale", about{carrier: &c.ID, what: l.kind.Usual().Name}, nil, entry{"lines", *value}); err != nil {
			return err
		}
		if err := g.settleDebt(ctx, tx, l, c, *value); err != nil {
			return err
		}
		return g.letCarrierGo(ctx, tx, l, c, g.now())
	})
}

// ReturnCarrier gives a leased one back before the lease ends by itself.
func (g *Game) ReturnCarrier(ctx context.Context, companyID, carrierID int64, key string) error {
	return g.leaveCarrier(ctx, companyID, carrierID, key, "return", func(tx pgx.Tx, l line, c carrier, now condition, lease *agreement) error {
		if lease == nil {
			return ErrCarrierNotLeased
		}
		return g.endCarrierLease(ctx, tx, l, c, *lease, now.owedCare(), g.now(), nil)
	})
}

func (g *Game) letCarrierGo(ctx context.Context, tx pgx.Tx, l line, c carrier, at time.Time) error {
	for _, s := range l.kind.Crew().Seats {
		if err := g.emptySeat(ctx, tx, l, c, s.ID); err != nil {
			return err
		}
	}
	if err := g.emptySeat(ctx, tx, l, c, sim.Pupil); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE carrier SET stop = NULL, busy_until = NULL, gone_at = $2 WHERE id = $1`, c.ID, at)
	return err
}

// endCarrierLease gives a leased one back. The deposit pays what the company still owes, and the company
// gets the rest.
func (g *Game) endCarrierLease(ctx context.Context, tx pgx.Tx, l line, c carrier, a agreement, care sim.Money, at time.Time, reason *string) error {
	_, owed, kept := a.back(care)
	entries := []entry{{"deposits", a.deposit}}
	if owed > 0 {
		entries = append(entries, entry{"lease", -owed})
	}
	if kept > 0 {
		entries = append(entries, entry{"upkeep", -kept})
	}
	if err := bookAll(ctx, tx, c.CompanyID, at, "deposit", about{carrier: &c.ID, what: l.kind.Usual().Name}, reason, entries...); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM carrier_lease WHERE carrier_id = $1`, c.ID); err != nil {
		return err
	}
	return g.letCarrierGo(ctx, tx, l, c, at)
}

// lineLeasePayload names a payment by its time. 0 is no payment, but one that should go back.
type lineLeasePayload struct {
	CarrierID int64 `json:"carrierId"`
	At        int64 `json:"at"`
}

// payCarrierLease takes a payment that is due, together with those that were missed before, as far as the
// company has the money. After two in a row, the carrier goes back as soon as it stands still. It returns
// the company, or 0 if nothing has changed.
func (g *Game) payCarrierLease(ctx context.Context, tx pgx.Tx, e lineLeasePayload) (int64, error) {
	if !g.HasLines() {
		return 0, nil // it goes on with the lines, see openLines
	}
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM carrier WHERE id = $1`, e.CarrierID).Scan(&companyID); err != nil {
		return 0, fmt.Errorf("carrier %d: %w", e.CarrierID, err)
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	a, err := leaseOfCarrier(ctx, tx, e.CarrierID)
	if err != nil || a == nil {
		return 0, err // it has gone back already
	}
	c, err := readCarrier(ctx, tx, companyID, e.CarrierID)
	if err != nil {
		return 0, err
	}
	l, err := g.lineFor(c.Line, c.Model)
	if err != nil {
		return 0, nil
	}
	at := g.now()
	if e.At != 0 {
		if e.At != a.nextAt.UnixMilli() {
			return 0, nil // this payment is over
		}
		at = a.nextAt
		cash, err := balance(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		if paid := a.pay(cash); paid > 0 {
			if err := bookAll(ctx, tx, companyID, at, "lease", about{carrier: &c.ID, what: l.kind.Usual().Name}, nil, entry{"lease", -sim.Money(paid) * a.payment}); err != nil {
				return 0, err
			}
		}
		a.nextAt = g.nextPayment(at, a.days)
		if _, err := tx.Exec(ctx, `UPDATE carrier_lease SET missed = $2, next_at = $3 WHERE carrier_id = $1`, c.ID, a.missed, a.nextAt); err != nil {
			return 0, err
		}
	}
	if a.missed >= sim.MissedPayments {
		_, err := openTripOf(ctx, tx, c.ID)
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return 0, err
		}
		if c.Stop != nil && err != nil {
			now, err := conditionOf(ctx, tx, l.kind, c)
			if err != nil {
				return 0, err
			}
			reason := fmt.Sprintf("%d payments in a row were missed, so it went back. The deposit paid for them.", a.missed)
			if err := g.endCarrierLease(ctx, tx, l, c, *a, now.owedCare(), at, &reason); err != nil {
				return 0, err
			}
			rest, owed, _ := a.back(now.owedCare())
			return companyID, g.Tell(ctx, tx, companyID, fmt.Sprintf("%s went back to the dealer, because %d payments in a row were missed. The deposit paid the missed %s, and %s of it came back to you.", l.nameOf(c), a.missed, euros(owed), euros(rest)))
		}
	}
	if e.At == 0 {
		return 0, nil
	}
	return companyID, schedule(ctx, tx, a.nextAt, lineLease, lineLeasePayload{c.ID, a.nextAt.UnixMilli()})
}

// nameOf is how people call a carrier, such as "Klara" or "Train 1".
func (l line) nameOf(c carrier) string {
	if c.Name != nil {
		return *c.Name
	}
	return fmt.Sprintf("%s %d", map[string]string{"train": "Train", "plane": "Plane", "boat": "Boat", "ship": "Ship"}[l.kind.ID], c.Number)
}

// sendCarrierBack lets a leased one go that has arrived somewhere after two missed payments.
func sendCarrierBack(ctx context.Context, tx pgx.Tx, carrierID int64, at time.Time) error {
	a, err := leaseOfCarrier(ctx, tx, carrierID)
	if err != nil || a == nil || a.missed < sim.MissedPayments {
		return err
	}
	return schedule(ctx, tx, at, lineLease, lineLeasePayload{carrierID, 0})
}

// goOnWithLeases plans the payments again when the server starts. Those that are planned already come
// twice then, and count once.
func goOnWithLeases(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `SELECT carrier_id, next_at FROM carrier_lease ORDER BY carrier_id`)
	if err != nil {
		return err
	}
	type due struct {
		ID int64
		At time.Time
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[due])
	if err != nil {
		return err
	}
	for _, d := range list {
		if err := schedule(ctx, tx, d.At, lineLease, lineLeasePayload{d.ID, d.At.UnixMilli()}); err != nil {
			return err
		}
	}
	return nil
}
