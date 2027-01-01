package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The energy store on the land of a company. It works as the own fuel station of a yard: an order costs nothing, and
// each trip from this stop pays for what it takes, at the average price of what is in the store. So it is worth it to
// order on a cheap day, and current at a cheap hour.

const (
	lineEnergy  = "line_energy" // an order is there
	energyComes = 4 * time.Hour // of the game
	leastEnergy = 100           // units of an order
)

var (
	ErrNoStore      = errors.New("there is no energy store that works on this land")
	ErrEnergyComes  = errors.New("an order is on its way already, so wait until it is there")
	errWholeBuckets = Invalid(fmt.Sprintf("order %d or more", leastEnergy))
)

type lineEnergyPayload struct {
	LandID int64 `json:"landId"`
	At     int64 `json:"at"` // when it is due, so that an event counts only for this order
}

// energyStore is what is in one. A value is cents for 100 units, times units.
type energyStore struct {
	landID        int64
	tank, value   int64
	ordered, paid int64 // for what comes, 0 without an order
	comes         *time.Time
	level         sim.LandLevel
	size          int64
}

func averageOf(units, value int64) sim.Money {
	if units == 0 {
		return 0
	}
	return sim.Money((value + units/2) / units)
}

func (s energyStore) room() int64 { return max(s.size-s.tank-s.ordered, 0) }

// storeAt returns the one of a company at a stop, or nothing. One that sleeps gives nothing, but it still has what is
// in it.
func (g *Game) storeAt(ctx context.Context, q querier, companyID int64, l line, stop string) (s energyStore, isAwake bool, err error) {
	var level int
	err = q.QueryRow(ctx, `SELECT a.id, a.tank, a.tank_value, coalesce(a.ordered, 0), coalesce(a.ordered_value, 0), a.comes_at, b.level, NOT EXISTS (SELECT FROM yard_books w WHERE w.company_id = a.company_id AND w.is_asleep)
		FROM line_land a JOIN line_building b ON b.land_id = a.id AND b.kind = 'tank' AND b.level > 0 WHERE a.company_id = $1 AND a.line = $2 AND a.stop = $3 AND a.left_at IS NULL`, companyID, l.id, stop).
		Scan(&s.landID, &s.tank, &s.value, &s.ordered, &s.paid, &s.comes, &level, &isAwake)
	if errors.Is(err, pgx.ErrNoRows) {
		return energyStore{}, false, nil
	}
	s.level = sim.EnergyStore.Level(level)
	s.size = int64(s.level.Fillings * l.kind.Filling())
	return s, isAwake, err
}

// offer is what an order costs now, for 100 units, and until when.
func (g *Game) energyOffer(l line, stop string, level sim.LandLevel) (sim.Money, time.Time) {
	now := g.now()
	price := (g.energyPrice(l, stop, now)*sim.Money(100-level.PercentOff) + 50) / 100
	if l.kind.Machine.Energy.Tank > 0 {
		return price, g.clock.DayStart(g.clock.Day(now) + 1)
	}
	at := g.clock.Game(now).UTC().Truncate(time.Hour)
	for hour := at.Hour(); sim.EnergyHours[at.Hour()] == sim.EnergyHours[hour]; {
		at = at.Add(time.Hour)
	}
	return price, g.clock.Epoch.Add(g.clock.Real(at.Sub(g.clock.Epoch)))
}

// fromStore lets a trip take what it can from the own store, if that is cheaper than today's price.
func (x *EnergyPlan) fromStore(e sim.Energy, s energyStore) {
	average := averageOf(s.tank, s.value)
	if s.tank == 0 || average >= x.Per100 {
		return
	}
	x.Own, x.OwnPer100 = int(min(int64(x.Buys), s.tank)), average
	x.Price = x.costs(e, x.Buys)
}

// costs is the price of some units, of which the first ones come from the own store.
func (x *EnergyPlan) costs(e sim.Energy, units int) sim.Money {
	own := min(units, x.Own)
	return e.Costs(own, x.OwnPer100) + e.Costs(units-own, x.Per100)
}

// takeEnergy takes what a new trip needs out of the store. The caller has locked the lines.
func (g *Game) takeEnergy(ctx context.Context, tx pgx.Tx, companyID, tripID int64, p CarrierPlan) error {
	own := int64(p.Energy.Own)
	if own == 0 {
		return nil
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return err
	}
	s, _, err := g.storeAt(ctx, tx, companyID, p.line, p.from)
	if err != nil {
		return err
	}
	if s.tank < own {
		return ErrNewPlan
	}
	value := s.value * own / s.tank
	if _, err := tx.Exec(ctx, `UPDATE line_land SET tank = tank - $2, tank_value = tank_value - $3 WHERE id = $1`, s.landID, own, value); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE carrier_trip SET own_energy = $2, own_value = $3 WHERE id = $1`, tripID, own, value)
	return err
}

// returnEnergy brings it back when somebody cancels the trip. If the store has gone, it is lost, and nobody has paid.
func (g *Game) returnEnergy(ctx context.Context, tx pgx.Tx, t carrierTrip) error {
	l, err := g.anyLine(t.line)
	if err != nil {
		return err
	}
	var own, value int64
	if err := tx.QueryRow(ctx, `SELECT own_energy, own_value FROM carrier_trip WHERE id = $1`, t.id).Scan(&own, &value); err != nil || own == 0 {
		return err
	}
	if err := lockYards(ctx, tx, t.companyID); err != nil {
		return err
	}
	s, _, err := g.storeAt(ctx, tx, t.companyID, l, t.from)
	if err != nil || s.landID == 0 {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE line_land SET tank = tank + $2, tank_value = tank_value + $3 WHERE id = $1`, s.landID, own, value)
	return err
}

// OrderEnergy orders some for the store. The price is that for 100 units, as the player has seen it.
func (g *Game) OrderEnergy(ctx context.Context, companyID, landID, amount int64, price sim.Money, key string) error {
	_, err := g.onLand(ctx, companyID, landID, key, map[string]any{"do": "order energy", "amount": amount, "price": price}, func(tx pgx.Tx, x *land) (int64, error) {
		l, err := g.line(x.line)
		if err != nil {
			return 0, err
		}
		s, isAwake, err := g.storeAt(ctx, tx, companyID, l, x.stop)
		if err != nil {
			return 0, err
		}
		if !isAwake {
			return 0, ErrNoStore
		}
		offer, _ := g.energyOffer(l, x.stop, s.level)
		switch {
		case s.comes != nil:
			return 0, ErrEnergyComes
		case amount < leastEnergy:
			return 0, errWholeBuckets
		case amount > s.room():
			return 0, Invalid(fmt.Sprintf("there is room for %d %s now", s.room(), l.kind.Machine.Energy.Unit))
		case price != offer:
			return 0, ErrOtherPrice
		}
		at := g.inGameTime(energyComes)
		if _, err := tx.Exec(ctx, `UPDATE line_land SET ordered = $2, ordered_value = $3, comes_at = $4 WHERE id = $1`, x.id, amount, amount*int64(price), at); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, at, lineEnergy, lineEnergyPayload{x.id, at.UnixMilli()})
	})
	return err
}

// fillStore puts an order into the store. It returns the company if there was one.
func (g *Game) fillStore(ctx context.Context, tx pgx.Tx, p lineEnergyPayload) (owner int64, err error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT company_id FROM line_land WHERE id = $1`, p.LandID).Scan(&companyID); err != nil {
		return 0, err
	}
	if err := lockLines(ctx, tx, companyID); err != nil {
		return 0, err
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return 0, err
	}
	tag, err := tx.Exec(ctx, `UPDATE line_land SET tank = tank + ordered, tank_value = tank_value + ordered_value, ordered = NULL, ordered_value = NULL, comes_at = NULL WHERE id = $1 AND comes_at = $2`, p.LandID, time.UnixMilli(p.At))
	if err != nil || tag.RowsAffected() == 0 {
		return 0, err // the store has gone
	}
	return companyID, nil
}

// emptyStore loses what is in a store that is torn down. Nobody has paid for it.
func emptyStore(ctx context.Context, tx pgx.Tx, landID int64) error {
	_, err := tx.Exec(ctx, `UPDATE line_land SET tank = 0, tank_value = 0, ordered = NULL, ordered_value = NULL, comes_at = NULL WHERE id = $1`, landID)
	return err
}

// LandTank is the store as its owner sees it. Prices are cents for 100 units.
type LandTank struct {
	Amount  int64        `json:"amount"`
	Size    int64        `json:"size"`
	Price   sim.Money    `json:"price"` // the average one of what is in it
	Room    int64        `json:"room"`  // for an order
	Ordered *EnergyOrder `json:"ordered"`
	Offer   FuelOffer    `json:"offer"`
}

type EnergyOrder struct {
	Amount    int64     `json:"amount"`
	Price     sim.Money `json:"price"`
	ArrivesAt int64     `json:"arrivesAt"`
}

// tankView returns nil without a store.
func (g *Game) tankView(ctx context.Context, q querier, companyID int64, l line, stop string) (*LandTank, error) {
	s, _, err := g.storeAt(ctx, q, companyID, l, stop)
	if err != nil || s.landID == 0 {
		return nil, err
	}
	price, until := g.energyOffer(l, stop, s.level)
	v := &LandTank{Amount: s.tank, Size: s.size, Price: averageOf(s.tank, s.value), Room: s.room(), Offer: FuelOffer{price, until.UnixMilli()}}
	if s.comes != nil {
		v.Ordered = &EnergyOrder{s.ordered, averageOf(s.ordered, s.paid), s.comes.UnixMilli()}
	}
	return v, nil
}
