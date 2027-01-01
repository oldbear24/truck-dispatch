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
// Nobody gets into trouble because of a wage while he is away: it only lies ready with each bill, and the money moves
// when he looks in. So a company that is alone has the same money as one without a wage. Then the company still keeps
// enough for everything that it has to pay soon, and what it cannot spare is not owed.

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
	ready         sim.Money  // wages that wait for a look
	seen          *time.Time // when the player was there the last time, nil without a wage
	private, cash sim.Money
}

// readHome reads that of a company, with both kinds of money.
func readHome(ctx context.Context, q querier, companyID int64) (*home, error) {
	var h home
	var wage, private, ready int64
	err := q.QueryRow(ctx, `SELECT d.kind, d.city_id, d.house_id, d.look, d.owned, d.wage, d.next_at, d.waits, CASE WHEN d.chosen_at IS NOT NULL THEN greatest(d.chosen_at, `+lastSeen+`) END,
			(SELECT coalesce(sum(e.amount), 0)::bigint FROM money_transaction t JOIN ledger_entry e ON e.transaction_id = t.id AND e.account = 'private' WHERE t.company_id = d.company_id),
			(SELECT coalesce(sum(w.amount), 0)::bigint FROM home_wage w WHERE w.company_id = d.company_id)
		FROM home d WHERE d.company_id = $1`, companyID).
		Scan(&h.kind, &h.city, &h.house, &h.look, &h.owned, &wage, &h.next, &h.waits, &h.seen, &private, &ready)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("home: %w", ErrNotFound)
	} else if err != nil {
		return nil, err
	}
	h.wage, h.private, h.ready = sim.Money(wage), sim.Money(private), sim.Money(ready)
	h.cash, err = balance(ctx, q, companyID)
	return &h, err
}

// HomeDue is everything that a company has to pay within some time, if it goes on as now.
type HomeDue struct {
	Leases    sim.Money `json:"leases"`
	People    sim.Money `json:"people"`
	Buildings sim.Money `json:"buildings"`
	Debts     sim.Money `json:"debts"`
	Trips     sim.Money `json:"trips"` // that are planned or on the way, and hired trucks at their goal, without what all of that will earn
}

func (d HomeDue) sum() sim.Money { return d.Leases + d.People + d.Buildings + d.Debts + d.Trips }

// dueFrom counts all payments of the next sim.WageKeeps days, and those that were missed. What the buildings earn only
// counts for what they cost. Nobody pays for a carrier while there are no lines.
func (g *Game) dueFrom(ctx context.Context, q querier, companyID int64, now time.Time) (d HomeDue, err error) {
	until := now.Add(g.clock.Real(sim.WageKeeps * 24 * time.Hour))
	payments := func(next time.Time, days int) int {
		if next.After(until) {
			return 0
		}
		return int(until.Sub(next)/g.clock.Real(time.Duration(days)*24*time.Hour)) + 1
	}
	rows, err := q.Query(ctx, `SELECT l.payment, l.days, l.next_at, l.missed FROM lease l LEFT JOIN truck k ON k.id = l.truck_id LEFT JOIN trailer r ON r.id = l.trailer_id WHERE coalesce(k.company_id, r.company_id) = $1
		UNION ALL SELECT l.payment, l.days, l.next_at, l.missed FROM carrier_lease l JOIN carrier c ON c.id = l.carrier_id WHERE c.company_id = $1 AND $2`, companyID, g.HasLines())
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
	rows, err = q.Query(ctx, `SELECT b.later, b.fee, b.payment, b.left_over, b.missed, b.next_at FROM carrier_debt b JOIN carrier c ON c.id = b.carrier_id WHERE c.company_id = $1 AND $2 AND b.ended_at IS NULL`, companyID, g.HasLines())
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
	if err := g.onTheWay(ctx, q, companyID, func(costs, _ sim.Money) { d.Trips += costs }); err != nil {
		return d, err
	}
	hired, err := g.toBringOn(ctx, q, companyID)
	if err != nil {
		return d, err
	}
	d.Trips += hired
	b, err := readBooks(ctx, q, companyID)
	if err != nil || b == nil {
		return d, err
	}
	prices, err := readPrices(ctx, q, g.usualPrices())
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
		sum = sum.after(y.books, 1).after(rate(y, prices.yards), bills)
	}
	for _, l := range lands {
		sum = sum.after(l.books, 1).after(l.rate(prices.yards), bills)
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

// layWage lays a wage ready with its bill. No money moves here. If nobody has looked in for too long, there is none. It
// returns the company if the page has something new to show.
func (g *Game) layWage(ctx context.Context, tx pgx.Tx, p homeWagePayload) (owner int64, err error) {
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
	if !at.After(h.seen.Add(sim.DispatcherWaits)) {
		if _, err := tx.Exec(ctx, `INSERT INTO home_wage (company_id, at, amount) VALUES ($1, $2, $3)`, p.CompanyID, at, int64(h.wage)); err != nil {
			return 0, err
		}
		if h.waits != nil && *h.waits == "away" {
			h.waits = nil // that is over, and payWages says what happens to this one
		}
	} else {
		h.waits = new("away")
	}
	next := g.nextPayment(at, sim.YardBillDays)
	if _, err := tx.Exec(ctx, `UPDATE home SET waits = $2, next_at = $3 WHERE company_id = $1`, p.CompanyID, h.waits, next); err != nil {
		return 0, err
	}
	return p.CompanyID, schedule(ctx, tx, next, homeWage, homeWagePayload{p.CompanyID, next.UnixMilli()})
}

// payWages pays all wages that lie ready, the oldest first, because the player looks in now. One that the company cannot
// spare is gone, and nobody owes it.
func (g *Game) payWages(ctx context.Context, companyID int64) error {
	// The page tells once a minute that somebody is there, so there is nearly never anything to do.
	var has bool
	if err := g.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM home_wage WHERE company_id = $1)`, companyID).Scan(&has); err != nil || !has {
		return err
	}
	if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockFleet(ctx, tx, companyID); err != nil {
			return err
		}
		// Only who takes them away may pay them. Another device can have been quicker.
		rows, err := tx.Query(ctx, `WITH w AS (DELETE FROM home_wage WHERE company_id = $1 RETURNING at, amount) SELECT amount FROM w ORDER BY at`, companyID)
		if err != nil {
			return err
		}
		wages, err := pgx.CollectRows(rows, pgx.RowTo[int64])
		if err != nil || len(wages) == 0 {
			return err
		}
		h, err := readHome(ctx, tx, companyID)
		if err != nil {
			return err
		}
		now := g.now()
		due, err := g.dueFrom(ctx, tx, companyID, now)
		if err != nil {
			return err
		}
		waited := h.waits
		for _, amount := range wages {
			wage := sim.Money(amount)
			if waited = nil; sim.WageWaits(h.cash, wage, due.sum()) {
				waited = new("money")
				continue
			}
			if err := bookAll(ctx, tx, companyID, now, "own_wage", about{}, nil, entry{"private", -wage}); err != nil {
				return err
			}
			h.cash -= wage
		}
		if h.waits != nil && *h.waits == "away" {
			return nil // there was one more bill after these
		}
		if waited != nil && h.waits == nil {
			if err := g.Tell(ctx, tx, companyID, "There was no own wage for you with the last bill. The company keeps its money for what it has to pay soon. The next one comes with the next bill, if there is enough then."); err != nil {
				return err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE home SET waits = $2 WHERE company_id = $1`, companyID, waited)
		return err
	}); err != nil {
		return err
	}
	g.OnNextChange(companyID, 0) // the balance
	return nil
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
