package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A trailer is behind a truck or stands in a city, where it has no place of its
// own. A trip that needs another one begins with changing it. Nobody has to order
// that: the plan takes a free trailer of the right kind in the city where the truck
// is then, and leaves the old one there.
//
// A trailer that waits for a next load is in its booking, so nobody else can take
// it, and it is free again as soon as the booking is cancelled.

var (
	ErrTrailerLeaves = errors.New("two payments for this trailer were missed, so it goes back to the dealer after its trip")
	ErrWrongTrailer  = errors.New("a truck goes back with a normal trailer, so change the trailer first")
)

// trailerLock lets only one transaction at a time decide which trailers of a
// company go where. Two trucks that want the same one wait for each other here. It
// comes after the locks of a trip and of a truck, and before that of a market.
const trailerLock = 7_283_004 // any constant, together with the id of a company

func lockTrailers(ctx context.Context, tx pgx.Tx, companyID int64) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, $2)`, int32(trailerLock), int32(companyID%math.MaxInt32))
	return err
}

// Towed is a trailer behind a truck.
type Towed struct {
	ID     int64           `json:"id"`
	Number int             `json:"number"` // within the company
	Kind   sim.TrailerKind `json:"kind"`
}

// Hitched is the trailer of a trip.
type Hitched struct {
	Towed
	Takes  bool   `json:"takes"`  // the truck changes to it at the start
	Leaves *int64 `json:"leaves"` // the one that stays there instead. Null without a change, or if there was none.
}

// Weighed says what can happen because of the weight.
type Weighed struct {
	Chance int       `json:"chance"` // of a check, in percent
	Fine   sim.Money `json:"fine"`
	Help   HelpPrice `json:"help"` // and this comes on top of the fine

	Heard *HeardNear `json:"heard"` // a check on this road, from the radio. Null for most.
}

// HelpPrice is what the other truck costs that takes what is too heavy.
type HelpPrice struct {
	Quick sim.Money `json:"quick"`
	Cheap sim.Money `json:"cheap"`
}

// Behind is what a trip has behind the truck. It is part of several views.
type Behind struct {
	Trailer  *Hitched `json:"trailer"`  // null without one, for a van and for other companies
	TooHeavy float64  `json:"tooHeavy"` // tonnes above the limit that are still on it, 0 for other companies
	Check    *Weighed `json:"check"`    // null if it is not too heavy

	Fetches *fetching `json:"fetches"` // the one that it takes on the way, null for most and for other companies
}

func (p plan) behind() (b Behind) {
	if p.trailer != nil {
		b.Trailer = &Hitched{Towed: *p.trailer, Takes: p.takes != nil}
		if p.takes != nil && p.left != nil {
			b.Trailer.Leaves = &p.left.ID
		}
	}
	b.Fetches = p.fetch
	if p.freight != nil && p.vehicle.ID == sim.Truck.ID {
		b.weigh(p.freight.tonnes, p.legs[len(p.legs)-1].Meters)
	}
	return b
}

// weigh says what the police would do on a road with a load.
func (b *Behind) weigh(tonnes float64, meters int64) {
	if b.TooHeavy = sim.TooHeavy(tonnes); b.TooHeavy > 0 {
		chance := int(math.Round(100 * sim.CheckChance(meters)))
		b.Check = &Weighed{Chance: min(max(chance, 1), 99), Fine: sim.Fine(tonnes), Help: HelpPrice{sim.QuickHelp.Price, sim.CheapHelp.Price}}
	}
}

// trailerNames are for sentences.
var trailerNames = map[sim.TrailerKind]string{sim.Curtain: "normal trailer", sim.Reefer: "cooling trailer", sim.Tipper: "tipper", sim.Container: "container trailer"}

// NoTrailer means that a trip needs a trailer that does not stand free where the
// truck is.
type NoTrailer struct {
	Kind sim.TrailerKind `json:"kind"`
	City *string         `json:"city"` // where the nearest free one stands, or null
	ID   *int64          `json:"id"`   // of that one, so that the truck can fetch it

	text string
}

func (e NoTrailer) Error() string { return e.text }

// noTrailer says where the nearest one is.
func (g *Game) noTrailer(ctx context.Context, tx pgx.Tx, companyID int64, kind sim.TrailerKind, w whereabouts) error {
	rows, err := tx.Query(ctx, `SELECT r.city_id, r.id FROM trailer r WHERE r.company_id = $1 AND r.kind = $2 AND `+freeTrailer+` ORDER BY r.number DESC`, companyID, kind)
	if err != nil {
		return err
	}
	var city string
	var id int64
	first := map[string]int64{} // of each city
	if _, err := pgx.ForEachRow(rows, []any{&city, &id}, func() error { first[city] = id; return nil }); err != nil {
		return err
	}
	e := NoTrailer{Kind: kind, text: fmt.Sprintf("This needs a %s, and no free one stands in %s.", trailerNames[kind], g.atlas[w.city].name)}
	near := g.othersOf(w.city) // the nearest first
	if w.stop != nil {
		e.text = fmt.Sprintf("This needs a %s, and there is none on the road.", trailerNames[kind])
		near = g.nearestCities(w.stop.StopRef)
	}
	for _, city := range near {
		if id, ok := first[city]; ok {
			e.City, e.ID = &city, &id
			e.text += fmt.Sprintf(" The nearest one is in %s.", g.atlas[city].name)
			break
		}
	}
	return e
}

// freeTrailer is a condition for trailer r that any truck in its city can take.
var freeTrailer = fmt.Sprintf(`r.city_id IS NOT NULL AND NOT EXISTS (SELECT FROM booking b WHERE b.trailer_id = r.id AND b.state = 'waiting')
	AND NOT EXISTS (SELECT FROM trip f WHERE f.fetches = r.id AND f.state = 'active')
	AND NOT EXISTS (SELECT FROM lease l WHERE l.trailer_id = r.id AND l.missed >= %d)`, sim.MissedPayments)

// hitch returns the trailer that a truck has to take for its next trip, or nil if
// it goes with the one that it has. An empty kind means that any will do, also none.
// With an id, it has to be this one. The caller has locked the truck.
func (g *Game) hitch(ctx context.Context, tx pgx.Tx, companyID int64, w whereabouts, kind sim.TrailerKind, id int64) (*Towed, error) {
	return g.hitchOther(ctx, tx, companyID, w, kind, id, nil)
}

// hitchOther leaves some trailers out, which the steps before this one take.
func (g *Game) hitchOther(ctx context.Context, tx pgx.Tx, companyID int64, w whereabouts, kind sim.TrailerKind, id int64, taken []int64) (*Towed, error) {
	if w.vehicle.ID != sim.Truck.ID {
		return nil, nil
	}
	if kind == "" || w.trailer != nil && w.trailer.Kind == kind && id == 0 {
		if w.trailer == nil {
			return nil, nil
		}
		var leaves bool
		err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM lease WHERE trailer_id = $1 AND missed >= $2)`, w.trailer.ID, sim.MissedPayments).Scan(&leaves)
		if err == nil && leaves {
			err = ErrTrailerLeaves
		}
		return nil, err
	}
	if err := lockTrailers(ctx, tx, companyID); err != nil {
		return nil, err
	}
	if w.stop != nil {
		return nil, g.noTrailer(ctx, tx, companyID, kind, w)
	}
	var t Towed
	err := tx.QueryRow(ctx, `SELECT r.id, r.number, r.kind FROM trailer r WHERE r.company_id = $1 AND r.kind = $2 AND r.city_id = $3 AND $4::bigint IN (0, r.id) AND r.id <> ALL (coalesce($5::bigint[], '{}')) AND `+freeTrailer+`
		ORDER BY r.number LIMIT 1`, companyID, kind, w.city, id, taken).Scan(&t.ID, &t.Number, &t.Kind)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, g.noTrailer(ctx, tx, companyID, kind, w)
	}
	return &t, err
}

// swap changes the trailers when a trip begins. The truck still stands in the city,
// and the caller has locked the trailers.
func swap(ctx context.Context, tx pgx.Tx, truckID int64, p plan) error {
	if p.takes == nil {
		return nil
	}
	if err := leaveTrailer(ctx, tx, truckID); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE trailer SET truck_id = $1, city_id = NULL WHERE id = $2 AND city_id = (SELECT city_id FROM truck WHERE id = $1)`, truckID, p.takes.ID)
	if err == nil && tag.RowsAffected() == 0 {
		return fmt.Errorf("trailer %d is not where truck %d wants to take it", p.takes.ID, truckID)
	}
	return err
}

// leaveTrailer puts the trailer of a truck into the city where that one stands, or into the
// nearest one if it stands on the road.
func leaveTrailer(ctx context.Context, tx pgx.Tx, truckID int64) error {
	_, err := tx.Exec(ctx, `UPDATE trailer SET city_id = (SELECT coalesce(city_id, at_stop->>'city') FROM truck WHERE id = $1), truck_id = NULL WHERE truck_id = $1`, truckID)
	return err
}

// behindTruck is a subquery for the trailer behind truck k, or null.
const behindTruck = `(SELECT json_build_object('id', r.id, 'number', r.number, 'kind', r.kind) FROM trailer r WHERE r.truck_id = k.id)`

// trailerAfter is the same for truck k on trip t, at its end.
const trailerAfter = `(SELECT json_build_object('id', r.id, 'number', r.number, 'kind', r.kind) FROM trailer r WHERE r.id = coalesce(t.fetches, (SELECT b.id FROM trailer b WHERE b.truck_id = k.id)))`

// isWayOut reports whether an empty trip leads a truck that cannot have a normal
// trailer where it is to a free one. Such a trip is always possible, also without
// money, because only a normal trailer finds a load in every city. Every truck has
// come with one, so there always is one for each of them, and nobody can get stuck.
// From there it goes on with a load, so nobody drives without money again and again.
func (g *Game) isWayOut(ctx context.Context, tx pgx.Tx, companyID int64, p plan) (is bool, err error) {
	if p.fromStop != nil && p.to == p.fromStop.City {
		return true, nil // from a stop on the road, there is no other way to earn something
	}
	has := p.trailer // before the trip
	if p.takes != nil {
		has = p.left
	}
	if p.vehicle.ID != sim.Truck.ID || has != nil && has.Kind == sim.Curtain {
		return false, nil
	}
	const free = `EXISTS (SELECT FROM trailer r WHERE r.company_id = $1 AND r.kind = $2 AND r.city_id = `
	err = tx.QueryRow(ctx, `SELECT `+free+`$3 AND `+freeTrailer+`) AND NOT `+free+`$4 AND `+freeTrailer+`)`, companyID, sim.Curtain, p.to, p.from).Scan(&is)
	return is, err
}

// giveTrailer adds the normal trailer that comes with a truck. The caller holds the
// lock of the fleet, or nobody else knows the company yet.
func giveTrailer(ctx context.Context, tx pgx.Tx, companyID, truckID int64, isInherited bool, now time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO trailer (company_id, number, kind, truck_id, comes_with, is_inherited, since) VALUES ($1, `+nextTrailer+`, $2, $3, $3, $4, $5)`,
		companyID, sim.Curtain, truckID, isInherited, now)
	return err
}

// nextTrailer is the number of a new trailer of the company in $1.
const nextTrailer = `(SELECT coalesce(max(number), 0) + 1 FROM trailer WHERE company_id = $1)`

// takeBack lets the normal trailer of a truck leave the company together with it.
// The truck stands in a city and is locked. All normal trailers are alike, so it is
// the one that is behind the truck, and if that has come with another one, the two
// change their papers. A truck that has to go cannot wait until somebody has
// changed its trailer. Then the dealer fetches a normal one that stands free
// anywhere, or the company keeps it.
func takeBack(ctx context.Context, tx pgx.Tx, companyID, truckID int64, hasToGo bool, at time.Time) error {
	if err := lockTrailers(ctx, tx, companyID); err != nil {
		return err
	}
	var own *int64
	if err := tx.QueryRow(ctx, `SELECT (SELECT id FROM trailer WHERE comes_with = $1 AND gone_at IS NULL)`, truckID).Scan(&own); err != nil || own == nil {
		return errors.Join(err, leaveTrailer(ctx, tx, truckID)) // a van, or nobody knows
	}
	var goes int64
	err := tx.QueryRow(ctx, `SELECT id FROM trailer WHERE truck_id = $1 AND kind = $2`, truckID, sim.Curtain).Scan(&goes)
	if errors.Is(err, pgx.ErrNoRows) {
		if !hasToGo {
			return ErrWrongTrailer
		}
		if err := leaveTrailer(ctx, tx, truckID); err != nil {
			return err
		}
		err = tx.QueryRow(ctx, `SELECT r.id FROM trailer r WHERE r.company_id = $1 AND r.kind = $2 AND `+freeTrailer+` ORDER BY r.id = $3 DESC, r.number LIMIT 1`,
			companyID, sim.Curtain, *own).Scan(&goes)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		_, err = tx.Exec(ctx, `UPDATE trailer SET comes_with = NULL WHERE id = $1`, *own)
		return err
	} else if err != nil {
		return err
	}
	if err := changePapers(ctx, tx, goes, *own, at); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE trailer SET truck_id = NULL, city_id = NULL, gone_at = $2 WHERE id = $1`, goes, at)
	return err
}

// changePapers lets two trailers change everything except where they are.
func changePapers(ctx context.Context, tx pgx.Tx, a, b int64, at time.Time) error {
	if a == b {
		return nil
	}
	type papers struct {
		ComesWith   *int64
		IsInherited bool
		Paid        *int64
		Since       time.Time
	}
	read := func(id int64) (p papers, err error) {
		err = tx.QueryRow(ctx, `SELECT comes_with, is_inherited, paid, since FROM trailer WHERE id = $1`, id).Scan(&p.ComesWith, &p.IsInherited, &p.Paid, &p.Since)
		return p, err
	}
	of := map[int64]papers{}
	for _, id := range []int64{a, b} {
		p, err := read(id)
		if err != nil {
			return err
		}
		of[id] = p
	}
	// No two may have the same truck, not even for a moment.
	if _, err := tx.Exec(ctx, `UPDATE trailer SET comes_with = NULL WHERE id IN ($1, $2)`, a, b); err != nil {
		return err
	}
	for id, p := range map[int64]papers{a: of[b], b: of[a]} {
		if _, err := tx.Exec(ctx, `UPDATE trailer SET comes_with = $2, is_inherited = $3, paid = $4, since = $5 WHERE id = $1`, id, p.ComesWith, p.IsInherited, p.Paid, p.Since); err != nil {
			return err
		}
	}
	// At most one of the two is leased alone, see the callers. The next payment is an
	// event about a trailer, so it needs another one. So does the end of the lease, if
	// that waits only until somebody has time for it.
	for _, id := range []int64{a, b} {
		var next time.Time
		var missed int
		other := a + b - id
		err := tx.QueryRow(ctx, `UPDATE lease SET trailer_id = $2 WHERE trailer_id = $1 RETURNING next_at, missed`, id, other).Scan(&next, &missed)
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		} else if err != nil {
			return err
		}
		if missed >= sim.MissedPayments {
			if err := schedule(ctx, tx, at, leaseDue, leaseDuePayload{TrailerID: other}); err != nil {
				return err
			}
		}
		return schedule(ctx, tx, next, leaseDue, leaseDuePayload{TrailerID: other, At: next.UnixMilli()})
	}
	return nil
}

// TrailerView is a trailer as its own company sees it. Nobody else does.
type TrailerView struct {
	Towed
	City        *string    `json:"cityId"`     // where it stands, null behind a truck
	Truck       *int64     `json:"truckId"`    // that pulls it
	ReservedBy  *int64     `json:"reservedBy"` // the truck that will take it with a next load
	IsInherited bool       `json:"isInherited"`
	ComesWith   *int64     `json:"comesWith"` // the truck with which it goes back, null for one that was bought or leased alone
	Value       *sim.Money `json:"value"`     // what selling pays now, null if it cannot be sold alone
	Lease       *LeaseNow  `json:"lease"`     // null if it is not leased alone
	Plate       *Plate     `json:"plate"`
}

// Trailers returns all trailers of a company.
func (g *Game) Trailers(ctx context.Context, companyID int64) ([]TrailerView, error) {
	return g.trailers(ctx, g.db, companyID)
}

// BalanceAndTrailers reads both at the same moment. Otherwise, somebody who has just
// bought a trailer could see it for a moment with the money from before, or the other
// way round.
func (g *Game) BalanceAndTrailers(ctx context.Context, companyID int64) (money sim.Money, list []TrailerView, err error) {
	err = pgx.BeginTxFunc(ctx, g.db, pgx.TxOptions{IsoLevel: pgx.RepeatableRead, AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		if money, err = balance(ctx, tx, companyID); err != nil {
			return err
		}
		list, err = g.trailers(ctx, tx, companyID)
		return err
	})
	return money, list, err
}

func (g *Game) trailers(ctx context.Context, q querier, companyID int64) ([]TrailerView, error) {
	rows, err := q.Query(ctx, `SELECT r.id, r.number, r.kind, r.city_id, r.truck_id, coalesce((SELECT b.truck_id FROM booking b WHERE b.trailer_id = r.id AND b.state = 'waiting'),
				(SELECT t.truck_id FROM trip t WHERE t.fetches = r.id AND t.state = 'active' AND r.city_id IS NOT NULL)),
			r.is_inherited, r.comes_with, r.paid, r.since, l.payment, l.days, l.next_at, l.deposit, l.missed, `+plateFor(PlateOfTrailer, "r.id")+`
		FROM trailer r LEFT JOIN lease l ON l.trailer_id = r.id WHERE r.company_id = $1 AND r.gone_at IS NULL ORDER BY r.number`, companyID)
	if err != nil {
		return nil, err
	}
	list, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (v TrailerView, err error) {
		var paid, payment, deposit *int64
		var since time.Time
		var days, missed *int
		var next *time.Time
		if err := row.Scan(&v.ID, &v.Number, &v.Kind, &v.City, &v.Truck, &v.ReservedBy, &v.IsInherited, &v.ComesWith, &paid, &since, &payment, &days, &next, &deposit, &missed, &v.Plate); err != nil {
			return v, err
		}
		if paid != nil {
			v.Value = new(g.trailerValue(v.Kind, *paid, since))
		}
		if payment != nil {
			v.Lease = &LeaseNow{sim.Money(*payment), *days, next.UnixMilli(), sim.Money(*deposit), *missed}
		}
		return v, nil
	})
	if list == nil {
		list = []TrailerView{}
	}
	return list, err
}

func (g *Game) trailerValue(kind sim.TrailerKind, paid int64, since time.Time) sim.Money {
	return sim.TrailerOf(kind).Value(sim.Money(paid), g.clock.Game(g.now()).Sub(g.clock.Game(since)))
}
