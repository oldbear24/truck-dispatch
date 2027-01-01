package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What a company can do with trailers at the dealer in its home city. Those that came
// with a truck go back with it, see takeBack.

var (
	ErrTrailerBusy    = errors.New("this trailer is behind a truck, or a truck will take it with its next load")
	ErrTrailerAway    = errors.New("the dealer takes trailers only in your home city")
	ErrTrailerOfTruck = errors.New("this trailer belongs to a truck, so it goes back together with it")
)

// TrailerOffer is a kind of trailer at the dealer.
type TrailerOffer struct {
	Kind             sim.TrailerKind `json:"kind"`
	Price            sim.Money       `json:"price"`
	ValueAfterYear   sim.Money       `json:"valueAfterYear"` // what selling pays after one game year
	Lease            LeaseView       `json:"lease"`
	ExtraFuelPercent int             `json:"extraFuelPercent"` // that the truck needs with it
	Cargo            []CargoFrom     `json:"cargo"`            // empty for the normal one, which every city has something for
}

// CargoFrom says where a cargo comes from. Everybody may know that. How much of it a
// city sends and how well it pays is something that only driving there tells.
type CargoFrom struct {
	ID     string      `json:"id"`
	Season *sim.Season `json:"season"` // the only one in which there is some, null for the whole year
	Cities []string    `json:"cities"`
}

func (g *Game) trailerOffers() (list []TrailerOffer) {
	for _, x := range sim.Trailers {
		o := TrailerOffer{Kind: x.Kind, Price: x.Price, ValueAfterYear: x.Value(x.Price, sim.GameYear), Lease: LeaseView{x.Terms.Deposit, x.Terms.Payment, x.Terms.Days},
			ExtraFuelPercent: int(100*x.ExtraFuel + 0.5), Cargo: []CargoFrom{}}
		from := func(c sim.Cargo, season *sim.Season, sends func(*town) []string) {
			if c.Trailer != x.Kind || x.Kind == sim.Curtain {
				return
			}
			f := CargoFrom{ID: c.ID, Season: season, Cities: []string{}}
			for id, t := range g.atlas {
				if slices.Contains(sends(t), c.ID) && !g.isBehind(id) {
					f.Cities = append(f.Cities, id)
				}
			}
			slices.Sort(f.Cities)
			o.Cargo = append(o.Cargo, f)
		}
		for _, c := range sim.SpecialCargoes {
			from(c, nil, func(t *town) []string { return slices.Concat(t.sends, t.more) })
		}
		for _, c := range sim.SeasonalCargoes {
			for _, s := range sim.Seasons {
				if slices.Contains(s.Wanted(), c.ID) {
					from(c, &s, func(t *town) []string { return t.seasonal })
				}
			}
		}
		list = append(list, o)
	}
	return list
}

// TrailerPurchase is a new trailer for a company.
type TrailerPurchase struct {
	Kind sim.TrailerKind `json:"kind"`
	How  string          `json:"how"` // "buy" or "lease"
}

// AcquireTrailer buys or leases a trailer and returns its id. It stands in the home
// city at once.
func (g *Game) AcquireTrailer(ctx context.Context, companyID int64, in TrailerPurchase, key string) (int64, error) {
	switch {
	case trailerNames[in.Kind] == "":
		return 0, Invalid("choose a trailer from the list")
	case in.How != "buy" && in.How != "lease":
		return 0, Invalid("choose to buy or to lease the trailer")
	}
	x := sim.TrailerOf(in.Kind)
	id, err := g.once(ctx, companyID, key, map[string]any{"do": in.How, "trailer": in.Kind}, func(tx pgx.Tx) (id int64, err error) {
		now := g.now()
		var paid *int64
		if in.How == "buy" {
			paid = new(int64(x.Price))
		}
		if err := tx.QueryRow(ctx, `INSERT INTO trailer (company_id, number, kind, city_id, is_inherited, paid, since)
			SELECT id, `+nextTrailer+`, $2, home_city, false, $3, $4 FROM company WHERE id = $1 RETURNING id`, companyID, in.Kind, paid, now).Scan(&id); err != nil {
			return 0, missing("company", err)
		}
		if err := g.givePlates(ctx, tx, companyID); err != nil {
			return 0, err
		}
		a := about{trailer: &id}
		if in.How == "buy" {
			return id, g.spendOn(ctx, tx, companyID, "vehicle", a, entry{"vehicles", -x.Price})
		}
		if err := g.spendOn(ctx, tx, companyID, "deposit", a, entry{"deposits", -x.Terms.Deposit}); err != nil {
			return 0, err
		}
		if err := g.spendOn(ctx, tx, companyID, "lease", a, entry{"lease", -x.Terms.Payment}); err != nil {
			return 0, err
		}
		next := g.nextPayment(now, x.Terms.Days)
		if _, err := tx.Exec(ctx, `INSERT INTO lease (trailer_id, deposit, payment, days, next_at) VALUES ($1, $2, $3, $4, $5)`,
			id, int64(x.Terms.Deposit), int64(x.Terms.Payment), x.Terms.Days, next); err != nil {
			return 0, err
		}
		return id, schedule(ctx, tx, next, leaseDue, leaseDuePayload{TrailerID: id, At: next.UnixMilli()})
	})
	if err == nil {
		g.OnNextChange(companyID, 0) // only the owner sees it
		g.wakeWorker()
	}
	return id, err
}

// ownedTrailer is one that a company wants to give away, or has to.
type ownedTrailer struct {
	kind       sim.TrailerKind
	number     int
	city       *string
	truck      *int64
	isReserved bool
	comesWith  *int64
	paid       *int64
	since      time.Time
	lease      *agreement
	isAtHome   bool
}

func readTrailer(ctx context.Context, tx pgx.Tx, companyID, id int64) (r ownedTrailer, err error) {
	var deposit, payment *int64
	var days, missed *int
	var next *time.Time
	err = tx.QueryRow(ctx, `SELECT r.kind, r.number, r.city_id, r.truck_id, EXISTS (SELECT FROM booking b WHERE b.trailer_id = r.id AND b.state = 'waiting') OR EXISTS (SELECT FROM trip t WHERE t.fetches = r.id AND t.state = 'active'), r.comes_with, r.paid, r.since,
			coalesce(r.city_id = c.home_city, false), l.deposit, l.payment, l.days, l.next_at, l.missed
		FROM trailer r JOIN company c ON c.id = r.company_id LEFT JOIN lease l ON l.trailer_id = r.id WHERE r.id = $1 AND r.company_id = $2 AND r.gone_at IS NULL`, id, companyID).
		Scan(&r.kind, &r.number, &r.city, &r.truck, &r.isReserved, &r.comesWith, &r.paid, &r.since, &r.isAtHome, &deposit, &payment, &days, &next, &missed)
	if err != nil {
		return r, missing("trailer", err)
	}
	if deposit != nil {
		r.lease = &agreement{sim.Money(*deposit), sim.Money(*payment), *days, *next, *missed}
	}
	return r, nil
}

// SellTrailer gives a trailer that the company has bought to the dealer.
func (g *Game) SellTrailer(ctx context.Context, companyID, id int64, key string) error {
	return g.giveTrailerAway(ctx, companyID, id, key, "sell", func(tx pgx.Tx, id int64, r ownedTrailer) error {
		if r.lease != nil {
			return ErrLeased
		}
		now := g.now()
		if err := bookAll(ctx, tx, companyID, now, "sale", about{trailer: &id}, nil, entry{"vehicles", g.trailerValue(r.kind, *r.paid, r.since)}); err != nil {
			return err
		}
		return trailerGoes(ctx, tx, id, now)
	})
}

// ReturnTrailer gives a leased trailer back before the lease ends by itself.
func (g *Game) ReturnTrailer(ctx context.Context, companyID, id int64, key string) error {
	return g.giveTrailerAway(ctx, companyID, id, key, "return", func(tx pgx.Tx, id int64, r ownedTrailer) error {
		if r.lease == nil {
			return ErrNotLeased
		}
		return endTrailerLease(ctx, tx, companyID, id, *r.lease, g.now(), nil)
	})
}

// giveTrailerAway lets a trailer go that stands free at home. All normal ones are
// alike, so instead of one that is somewhere else, another one goes that stands there.
// The two change their papers first, so the money is that of the one that was chosen.
func (g *Game) giveTrailerAway(ctx context.Context, companyID, id int64, key, how string, away func(tx pgx.Tx, id int64, r ownedTrailer) error) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": how, "trailer": id}, func(tx pgx.Tx) (int64, error) {
		if err := lockTrailers(ctx, tx, companyID); err != nil {
			return 0, err
		}
		r, err := readTrailer(ctx, tx, companyID, id)
		switch {
		case err != nil:
			return 0, err
		case r.paid == nil && r.lease == nil:
			return 0, ErrTrailerOfTruck
		}
		goes, refused := id, error(nil)
		if r.truck != nil || r.isReserved {
			refused = ErrTrailerBusy
		} else if !r.isAtHome {
			refused = ErrTrailerAway
		}
		if refused != nil {
			if r.kind != sim.Curtain {
				return 0, refused
			}
			// Not one that is leased itself. That one can go without this.
			err := tx.QueryRow(ctx, `SELECT r.id FROM trailer r JOIN company c ON c.id = r.company_id WHERE c.id = $1 AND r.kind = $2 AND r.city_id = c.home_city AND `+freeTrailer+`
				AND NOT EXISTS (SELECT FROM lease l WHERE l.trailer_id = r.id) ORDER BY r.number LIMIT 1`, companyID, sim.Curtain).Scan(&goes)
			if errors.Is(err, pgx.ErrNoRows) {
				return 0, refused
			} else if err != nil {
				return 0, err
			}
			if err := changePapers(ctx, tx, id, goes, g.now()); err != nil {
				return 0, err
			}
		}
		return 0, away(tx, goes, r)
	})
	if err == nil {
		g.OnNextChange(companyID, 0)
	}
	return err
}

// trailerGoes takes a trailer away from its company, wherever it is.
func trailerGoes(ctx context.Context, tx pgx.Tx, id int64, at time.Time) error {
	_, err := tx.Exec(ctx, `UPDATE trailer SET truck_id = NULL, city_id = NULL, gone_at = $2 WHERE id = $1`, id, at)
	return err
}

func endTrailerLease(ctx context.Context, tx pgx.Tx, companyID, id int64, l agreement, at time.Time, reason *string) error {
	entries := []entry{{"deposits", l.deposit}}
	if owed := l.owed(); owed > 0 {
		entries = append(entries, entry{"lease", -owed})
	}
	if err := bookAll(ctx, tx, companyID, at, "deposit", about{trailer: &id}, reason, entries...); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM lease WHERE trailer_id = $1`, id); err != nil {
		return err
	}
	return trailerGoes(ctx, tx, id, at)
}

// sendTrailersBack makes an event for each trailer of the company of a truck that has
// to go back after two missed payments and that nobody needs now: it stands free, or
// its truck stands still.
func sendTrailersBack(ctx context.Context, tx pgx.Tx, truckID int64, at time.Time) error {
	rows, err := tx.Query(ctx, `SELECT r.id FROM lease l JOIN trailer r ON r.id = l.trailer_id LEFT JOIN truck k ON k.id = r.truck_id
		WHERE l.missed >= $2 AND r.company_id = (SELECT company_id FROM truck WHERE id = $1) AND (r.city_id IS NOT NULL OR k.city_id IS NOT NULL AND NOT EXISTS (SELECT FROM booking n WHERE n.truck_id = k.id AND n.state = 'waiting') OR k.at_stop IS NOT NULL AND NOT EXISTS (SELECT FROM trip p WHERE p.truck_id = k.id AND p.state = 'paused'))
			AND NOT EXISTS (SELECT FROM booking b WHERE b.trailer_id = r.id AND b.state = 'waiting')
			AND NOT EXISTS (SELECT FROM trip t WHERE t.fetches = r.id AND t.state = 'active' AND r.city_id IS NOT NULL) ORDER BY r.id`, truckID, sim.MissedPayments)
	if err != nil {
		return err
	}
	list, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range list {
		if err := schedule(ctx, tx, at, leaseDue, leaseDuePayload{TrailerID: id}); err != nil {
			return err
		}
	}
	return nil
}

// payForTrailer does for a trailer what payLease does for a vehicle. After two missed
// payments, it goes back as soon as nobody needs it, and its truck then has none.
func (g *Game) payForTrailer(ctx context.Context, tx pgx.Tx, e leaseDuePayload) (changed, owner int64, err error) {
	if err := tx.QueryRow(ctx, `SELECT company_id FROM trailer WHERE id = $1`, e.TrailerID).Scan(&owner); err != nil {
		return 0, 0, fmt.Errorf("trailer %d: %w", e.TrailerID, err)
	}
	if err := lockFleet(ctx, tx, owner); err != nil {
		return 0, 0, err
	}
	// The truck before the trailers, like everywhere. It may have changed its trailer
	// until both are locked.
	var truck *int64
	if err := tx.QueryRow(ctx, `SELECT truck_id FROM trailer WHERE id = $1`, e.TrailerID).Scan(&truck); err != nil {
		return 0, 0, err
	}
	isBusy := false
	if truck != nil {
		w, err := locate(ctx, tx, owner, *truck)
		if err != nil {
			return 0, 0, err
		}
		isBusy = w.onTrip
	}
	if err := lockTrailers(ctx, tx, owner); err != nil {
		return 0, 0, err
	}
	r, err := readTrailer(ctx, tx, owner, e.TrailerID)
	if errors.Is(err, ErrNotFound) {
		return 0, 0, nil // it has gone back already
	} else if err != nil {
		return 0, 0, err
	}
	l := r.lease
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
		if paid := l.pay(cash); paid > 0 {
			if err := bookAll(ctx, tx, owner, at, "lease", about{trailer: &e.TrailerID}, nil, entry{"lease", -sim.Money(paid) * l.payment}); err != nil {
				return 0, 0, err
			}
		}
		l.nextAt = g.nextPayment(at, l.days)
		if _, err := tx.Exec(ctx, `UPDATE lease SET missed = $2, next_at = $3 WHERE trailer_id = $1`, e.TrailerID, l.missed, l.nextAt); err != nil {
			return 0, 0, err
		}
		if err := schedule(ctx, tx, l.nextAt, leaseDue, leaseDuePayload{TrailerID: e.TrailerID, At: l.nextAt.UnixMilli()}); err != nil {
			return 0, 0, err
		}
	}
	if l.missed < sim.MissedPayments || isBusy || r.isReserved {
		return 0, owner, nil
	}
	if (truck == nil) != (r.truck == nil) || truck != nil && *truck != *r.truck {
		return 0, owner, schedule(ctx, tx, g.now(), leaseDue, leaseDuePayload{TrailerID: e.TrailerID}) // somebody was quicker, so look again
	}
	reason := fmt.Sprintf("%d payments in a row were missed, so the trailer went back. The deposit paid for them.", l.missed)
	if err := endTrailerLease(ctx, tx, owner, e.TrailerID, *l, at, &reason); err != nil {
		return 0, 0, err
	}
	text := fmt.Sprintf("Your %s number %d went back to the dealer, because %d payments in a row were missed. The deposit paid the missed %s, and %s of it came back to you.",
		trailerNames[r.kind], r.number, l.missed, euros(l.owed()), euros(l.deposit-l.owed()))
	if truck != nil {
		// Everybody sees what is behind a truck.
		return *truck, 0, g.Tell(ctx, tx, owner, text+" The truck that had it needs another one now.")
	}
	return 0, owner, g.Tell(ctx, tx, owner, text)
}
