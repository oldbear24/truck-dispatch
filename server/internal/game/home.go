package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/houses"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

// The own home of the player. Everybody has a small flat as a present. What stands in it is bought with private money,
// and only a wage from the company brings that, as much as the player chooses. Private money never goes back.
//
// Nobody gets into trouble because of a wage while he is away: it waits if nobody has looked in for too long, and it
// waits if the company needs the money for everything that it has to pay until then. What was not paid is not owed.

// ErrPrivateMoney is for somebody who wants more than he has paid himself.
var ErrPrivateMoney = errors.New("there is not enough private money for this")

const (
	homeWage = "home_wage"

	housesNear = 6 // so many houses next to the yard are possible for a home
	homeList   = 50
)

type homeWagePayload struct {
	CompanyID int64 `json:"companyId"`
	At        int64 `json:"at"` // when it is due, so that an event counts only once
}

// giveHomes gives a flat to every company that has none, and a house to every flat that has no place on the map: those
// from before there were any, and those in a city that got its houses later.
func (g *Game) giveHomes(ctx context.Context) error {
	if _, err := g.db.Exec(ctx, `INSERT INTO home (company_id, city_id) SELECT id, home_city FROM company ON CONFLICT DO NOTHING`); err != nil {
		return err
	}
	rows, err := g.db.Query(ctx, `SELECT h.company_id, h.city_id, y.site_id FROM home h LEFT JOIN yard y ON y.company_id = h.company_id AND y.is_home WHERE h.house_id IS NULL ORDER BY h.company_id`)
	if err != nil {
		return err
	}
	type homeless struct {
		Company int64
		City    string
		Site    *string
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[homeless])
	if err != nil {
		return err
	}
	for _, h := range list {
		if house := g.houseFor(h.Company, h.City, h.Site); house != nil {
			// Another server can have done it a moment ago.
			if _, err := g.db.Exec(ctx, `UPDATE home SET house_id = $2 WHERE company_id = $1 AND house_id IS NULL`, h.Company, house); err != nil {
				return err
			}
		}
	}
	return nil
}

// houseFor chooses one of the houses next to a yard. It is always the same one for a company, and nil in a city without
// a list of houses.
func (g *Game) houseFor(companyID int64, city string, site *string) *string {
	at := routing.LonLat{}
	if t := g.atlas[city]; t != nil {
		at = routing.LonLat{Lon: t.lon, Lat: t.lat}
	}
	if site != nil {
		if s, ok := sites.ByID(*site); ok {
			at = routing.LonLat{Lon: s.Lon, Lat: s.Lat}
		}
	}
	list := houses.In(city)
	if len(list) == 0 {
		return nil
	}
	far := func(h houses.House) float64 { return routing.Distance(at, routing.LonLat{Lon: h.Lon, Lat: h.Lat}) }
	slices.SortStableFunc(list, func(a, b houses.House) int { return int(far(a) - far(b)) })
	return &list[companyID%int64(min(housesNear, len(list)))].ID
}

// ownHome is what the game knows about the home of a company when it works out a trip.
type ownHome struct {
	City string             `json:"city"`
	Look catalogue.HomeLook `json:"look"`
}

// homeOf is a subquery for that of the company of vehicle k.
const homeOf = `(SELECT json_build_object('city', h.city_id, 'look', h.look) FROM home h WHERE h.company_id = k.company_id)`

// helpIn returns what the home does for somebody in a city.
func (h *ownHome) helpIn(city string) sim.HomeHelp {
	if h == nil || h.City != city || len(h.Look) == 0 {
		return sim.HomeHelp{}
	}
	return h.Look.Help()
}

// home is the whole one, without what it remembers.
type home struct {
	kind, city    string
	house         *string
	look          catalogue.HomeLook
	owned         map[string]int
	wage          sim.Money
	next          *time.Time
	waits         *string
	seen          *time.Time // when the player was there the last time, nil without a wage
	private, cash sim.Money
}

// readHome reads that of a company, with both kinds of money.
func readHome(ctx context.Context, q querier, companyID int64) (*home, error) {
	var h home
	var wage, private int64
	err := q.QueryRow(ctx, `SELECT d.kind, d.city_id, d.house_id, d.look, d.owned, d.wage, d.next_at, d.waits, CASE WHEN d.chosen_at IS NOT NULL THEN greatest(d.chosen_at, `+lastSeen+`) END,
			(SELECT coalesce(sum(e.amount), 0)::bigint FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'private' WHERE t.company_id = d.company_id)
		FROM home d WHERE d.company_id = $1`, companyID).
		Scan(&h.kind, &h.city, &h.house, &h.look, &h.owned, &wage, &h.next, &h.waits, &h.seen, &private)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("home: %w", ErrNotFound)
	} else if err != nil {
		return nil, err
	}
	h.wage, h.private = sim.Money(wage), sim.Money(private)
	h.cash, err = balance(ctx, q, companyID)
	return &h, err
}

// HomeDue is everything that a company has to pay within some time, if it goes on as now.
type HomeDue struct {
	Leases    sim.Money `json:"leases"`
	People    sim.Money `json:"people"`
	Buildings sim.Money `json:"buildings"`
	Debts     sim.Money `json:"debts"`
}

func (d HomeDue) sum() sim.Money { return d.Leases + d.People + d.Buildings + d.Debts }

// dueUntil counts all payments that come until some moment, and those that were missed. What the buildings earn only
// counts for what they cost.
func (g *Game) dueUntil(ctx context.Context, q querier, companyID int64, until time.Time) (d HomeDue, err error) {
	payments := func(next time.Time, days int) int {
		if next.After(until) {
			return 0
		}
		return int(until.Sub(next)/g.clock.Real(time.Duration(days)*24*time.Hour)) + 1
	}
	rows, err := q.Query(ctx, `SELECT l.payment, l.days, l.next_at, l.missed FROM lease l LEFT JOIN truck k ON k.id = l.truck_id LEFT JOIN trailer r ON r.id = l.trailer_id WHERE coalesce(k.company_id, r.company_id) = $1
		UNION ALL SELECT l.payment, l.days, l.next_at, l.missed FROM carrier_lease l JOIN carrier c ON c.id = l.carrier_id WHERE c.company_id = $1`, companyID)
	if err != nil {
		return d, err
	}
	var payment int64
	var days, missed, left int
	var next time.Time
	if _, err := pgx.ForEachRow(rows, []any{&payment, &days, &next, &missed}, func() error {
		d.Leases += sim.Money(payment) * sim.Money(payments(next, days)+missed)
		return nil
	}); err != nil {
		return d, err
	}
	rows, err = q.Query(ctx, `SELECT next_at FROM dispatcher WHERE company_id = $1 AND left_at IS NULL`, companyID)
	if err != nil {
		return d, err
	}
	if _, err := pgx.ForEachRow(rows, []any{&next}, func() error {
		d.People += sim.DispatcherWage * sim.Money(payments(next, sim.DispatcherWageDays))
		return nil
	}); err != nil {
		return d, err
	}
	var later, fee int64
	rows, err = q.Query(ctx, `SELECT b.later, b.fee, b.payment, b.left_over, b.missed, b.next_at FROM carrier_debt b JOIN carrier c ON c.id = b.carrier_id WHERE c.company_id = $1 AND b.ended_at IS NULL`, companyID)
	if err != nil {
		return d, err
	}
	if _, err := pgx.ForEachRow(rows, []any{&later, &fee, &payment, &left, &missed, &next}, func() error {
		all := sim.Debt{Later: sim.Money(later), Fee: sim.Money(fee), Payment: sim.Money(payment), Left: left, Missed: missed}
		d.Debts += all.Next(payments(next, sim.HalfDays) + missed)
		return nil
	}); err != nil {
		return d, err
	}
	b, err := readBooks(ctx, q, companyID)
	if err != nil || b == nil {
		return d, err
	}
	now, err := readPrices(ctx, q, g.usualPrices())
	if err != nil {
		return d, err
	}
	yards, err := yardsOf(ctx, q, companyID)
	if err != nil {
		return d, err
	}
	lands, err := g.billedLands(ctx, q, companyID)
	if err != nil {
		return d, err
	}
	var sum sums
	bills := g.between() * int64(payments(b.next, sim.YardBillDays))
	for _, y := range yards {
		sum = sum.after(y.books, 1).after(rate(y, now.yards), bills)
	}
	for _, l := range lands {
		sum = sum.after(l.books, 1).after(l.rate(now.yards), bills)
	}
	earns, costs := g.money(sum)
	d.Buildings = max(costs-earns, 0)
	return d, nil
}

// SetWage chooses what the company pays the player with every bill, 0 for nothing.
func (g *Game) SetWage(ctx context.Context, companyID int64, amount sim.Money, key string) error {
	if amount < 0 || amount > sim.MostWage || amount%sim.WageStep != 0 {
		return Invalid(fmt.Sprintf("a wage is between 0 and %s, in steps of %s", euros(sim.MostWage), euros(sim.WageStep)))
	}
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "set own wage", "amount": amount}, func(tx pgx.Tx) (int64, error) {
		h, err := readHome(ctx, tx, companyID)
		if err != nil || amount == h.wage {
			return 0, err
		}
		if amount == 0 {
			_, err := tx.Exec(ctx, `UPDATE home SET wage = 0, chosen_at = NULL, next_at = NULL, waits = NULL WHERE company_id = $1`, companyID)
			return 0, err
		}
		now := g.now()
		if h.next != nil {
			_, err := tx.Exec(ctx, `UPDATE home SET wage = $2, chosen_at = $3 WHERE company_id = $1`, companyID, int64(amount), now)
			return 0, err
		}
		next := g.nextPayment(now, sim.YardBillDays)
		if b, err := readBooks(ctx, tx, companyID); err != nil {
			return 0, err
		} else if b != nil && !b.isAsleep && b.next.After(now) {
			next = b.next // together with the buildings
		}
		if _, err := tx.Exec(ctx, `UPDATE home SET wage = $2, chosen_at = $3, next_at = $4 WHERE company_id = $1`, companyID, int64(amount), now, next); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, next, homeWage, homeWagePayload{companyID, next.UnixMilli()})
	})
	return err
}

// payWage pays the player, or lets the wage wait and looks again every game day. It returns the company if something
// has changed.
func (g *Game) payWage(ctx context.Context, tx pgx.Tx, p homeWagePayload) (owner int64, err error) {
	if err := lockFleet(ctx, tx, p.CompanyID); err != nil {
		return 0, err
	}
	h, err := readHome(ctx, tx, p.CompanyID)
	if err != nil {
		return 0, err
	}
	at := time.UnixMilli(p.At)
	if h.next == nil || !h.next.Equal(at) {
		return 0, nil // the player has ended it, and maybe begun again
	}
	due, err := g.dueUntil(ctx, tx, p.CompanyID, at.Add(sim.DispatcherWaits))
	if err != nil {
		return 0, err
	}
	var waits *string
	next := g.nextPayment(at, sim.YardBillDays)
	switch {
	case !at.Before(h.seen.Add(sim.DispatcherWaits)):
		waits = new("away")
	case sim.WageWaits(h.cash, h.wage, due.sum()):
		waits = new("money")
		if h.waits == nil || *h.waits != *waits {
			if err := g.Tell(ctx, tx, p.CompanyID, "Your own wage of "+euros(h.wage)+" waits. The company keeps its money for what it has to pay soon. As soon as there is enough, the wage comes again by itself."); err != nil {
				return 0, err
			}
		}
	default:
		if err := bookAll(ctx, tx, p.CompanyID, at, "own_wage", about{}, nil, entry{"private", -h.wage}); err != nil {
			return 0, err
		}
	}
	if waits != nil {
		next = at.Add(g.clock.Real(askAgain)).Truncate(time.Millisecond)
	}
	if _, err := tx.Exec(ctx, `UPDATE home SET waits = $2, next_at = $3 WHERE company_id = $1`, p.CompanyID, waits, next); err != nil {
		return 0, err
	}
	return p.CompanyID, schedule(ctx, tx, next, homeWage, homeWagePayload{p.CompanyID, next.UnixMilli()})
}

// DressHome changes what stands in the home. The player has to know the price, or nothing happens. Whatever was bought
// once can be put away and taken out again for free.
func (g *Game) DressHome(ctx context.Context, companyID int64, look catalogue.HomeLook, price sim.Money, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "dress home", "look": look, "price": price}, func(tx pgx.Tx) (int64, error) {
		h, err := readHome(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		clean, err := catalogue.CleanHome(look)
		if err != nil {
			return 0, Invalid(err.Error())
		}
		costs, owned := clean.Buy(h.owned)
		if sim.Money(costs)*sim.Euro != price {
			return 0, ErrOtherPrice
		}
		if price > h.private {
			return 0, ErrPrivateMoney
		}
		if price > 0 {
			bought := map[string]int{}
			for id, n := range owned {
				if n > h.owned[id] {
					bought[id] = n - h.owned[id]
				}
			}
			if err := bookPrivate(ctx, tx, companyID, g.now(), price, bought); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE home SET look = $2, owned = $3 WHERE company_id = $1`, companyID, clean, owned)
		return 0, err
	})
	return err
}

// bookPrivate books what the home costs. The bank of the company has nothing to do with it, so there is no entry for
// its cash, and it never shows there.
func bookPrivate(ctx context.Context, tx pgx.Tx, companyID int64, at time.Time, price sim.Money, bought map[string]int) error {
	what, err := json.Marshal(bought)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `WITH t AS (INSERT INTO money_transaction (company_id, at, kind, what) VALUES ($1, $2, 'home', $3) RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, x.account, x.amount FROM t, (VALUES ('private', -$4::bigint), ('home', $4)) x (account, amount)`, companyID, at, string(what), int64(price))
	return err
}
