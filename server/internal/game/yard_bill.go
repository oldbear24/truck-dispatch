package game

import (
	"context"
	"errors"
	"log/slog"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// All buildings of a company are billed together every few game days: what they have
// cost, and what others have paid there. Each building counts from the millisecond in
// which it is finished until it is torn down, so nobody wins anything by the day on which
// he builds.
//
// If the money does not reach for a bill, the buildings sleep until it does. They do
// nothing then, and cost nothing. The bill stays open, and nothing is ever taken away. A
// player who is away for long finds everything as it was: after some time without him,
// the buildings neither earn nor cost anything.

const (
	yardBill = "yard_bill"

	// askForMoney is how often sleeping buildings look whether there is enough money now,
	// in game time.
	askForMoney = time.Hour
)

type yardBillPayload struct {
	CompanyID int64 `json:"companyId"`
	At        int64 `json:"at"` // when it is due, so that an event counts only once
}

// sums are what the buildings of a yard have earned and cost since the last bill. They
// are cents for the whole time between two bills, times milliseconds. So they are exact,
// and only a bill rounds them.
type sums struct{ earns, costs int64 }

// between is the real time between two bills, in milliseconds.
func (g *Game) between() int64 {
	return g.clock.Real(sim.YardBillDays * 24 * time.Hour).Milliseconds()
}

// money returns what a bill says for some sums.
func (g *Game) money(s sums) (earns, costs sim.Money) {
	round := func(v int64) sim.Money { return sim.Money((v + g.between()/2) / g.between()) }
	return round(s.earns), round(s.costs)
}

// rate is what the buildings of a yard earn and cost now, for a whole time between two
// bills.
func rate(y *yard, percent yardLevels) (r sums) {
	for _, b := range y.buildings {
		t := percent.of(b.Kind, b.Level)
		r.earns += int64(t.Earns+b.tickets()) * percent.earnings / 100
		r.costs += int64(t.Costs) * percent.costs / 100
	}
	return r
}

func (s sums) after(r sums, ms int64) sums { return sums{s.earns + r.earns*ms, s.costs + r.costs*ms} }

// books are those of all yards of a company.
type books struct {
	counted  time.Time // until when everything is in the yards
	next     time.Time // the next bill, or the next try to pay the last one
	seen     time.Time // when the player was there the last time
	isAsleep bool
}

// readBooks returns nil if nothing is built.
func readBooks(ctx context.Context, q querier, companyID int64) (*books, error) {
	var b books
	err := q.QueryRow(ctx, `SELECT d.counted_at, d.next_at, greatest(d.active_at, `+lastSeen+`), d.is_asleep FROM yard_books d WHERE d.company_id = $1`, companyID).
		Scan(&b.counted, &b.next, &b.seen, &b.isAsleep)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	return &b, err
}

// lockedBooks reads them after waiting for whoever changes them.
func lockedBooks(ctx context.Context, tx pgx.Tx, companyID int64) (*books, error) {
	if _, err := tx.Exec(ctx, `SELECT FROM yard_books WHERE company_id = $1 FOR UPDATE`, companyID); err != nil {
		return nil, err
	}
	return readBooks(ctx, tx, companyID)
}

// worked returns for how long the buildings have worked between the last count and some
// moment, in milliseconds. They stop when nobody has seen the player for too long.
func (b *books) worked(until time.Time) int64 {
	if last := b.seen.Add(sim.DispatcherWaits); until.After(last) {
		until = last
	}
	if b.isAsleep {
		return 0
	}
	return max(until.Sub(b.counted).Milliseconds(), 0)
}

// countYards adds what the buildings have earned and cost until some moment. It has to run
// before anything changes in a yard. The caller has locked the yards.
func (g *Game) countYards(ctx context.Context, tx pgx.Tx, companyID int64, yards []*yard, until time.Time) error {
	b, err := lockedBooks(ctx, tx, companyID)
	if err != nil || b == nil {
		return err
	}
	// From the database, because an admin can have changed them on another server.
	now, err := readPrices(ctx, tx, g.usualPrices())
	if err != nil {
		return err
	}
	ms := b.worked(until)
	for _, y := range yards {
		next := y.books.after(rate(y, now.yards), ms)
		if next == y.books {
			continue
		}
		y.books = next
		if _, err := tx.Exec(ctx, `UPDATE yard SET earns = $2, costs = $3 WHERE id = $1`, y.id, next.earns, next.costs); err != nil {
			return err
		}
	}
	if err := g.countLands(ctx, tx, companyID, now.yards, ms); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `UPDATE yard_books SET counted_at = greatest(counted_at, $2) WHERE company_id = $1`, companyID, until)
	return err
}

// countAllYards does that for all companies, before an admin changes what buildings cost
// and earn. So the new numbers count from now on and never backwards.
func (g *Game) countAllYards(ctx context.Context, tx pgx.Tx) error {
	rows, err := tx.Query(ctx, `SELECT company_id FROM yard_books ORDER BY company_id`)
	if err != nil {
		return err
	}
	companies, err := pgx.CollectRows(rows, pgx.RowTo[int64])
	if err != nil {
		return err
	}
	for _, id := range companies {
		if err := lockYards(ctx, tx, id); err != nil {
			return err
		}
		yards, err := yardsOf(ctx, tx, id)
		if err != nil {
			return err
		}
		if err := g.countYards(ctx, tx, id, yards, g.now()); err != nil {
			return err
		}
	}
	return nil
}

// openBooks begins with the bills when the first building of a company is finished.
func (g *Game) openBooks(ctx context.Context, tx pgx.Tx, companyID int64, at, active time.Time) error {
	next := g.nextPayment(at, sim.YardBillDays)
	tag, err := tx.Exec(ctx, `INSERT INTO yard_books (company_id, counted_at, next_at, active_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING`, companyID, at, next, active)
	if err != nil || tag.RowsAffected() == 0 {
		return err
	}
	return schedule(ctx, tx, next, yardBill, yardBillPayload{companyID, next.UnixMilli()})
}

// billYards books everything since the last bill, or lets the buildings sleep. It returns
// the company if something has changed.
func (g *Game) billYards(ctx context.Context, tx pgx.Tx, p yardBillPayload) (owner int64, err error) {
	if err := lockFleet(ctx, tx, p.CompanyID); err != nil {
		return 0, err
	}
	if err := lockYards(ctx, tx, p.CompanyID); err != nil {
		return 0, err
	}
	at := time.UnixMilli(p.At)
	b, err := lockedBooks(ctx, tx, p.CompanyID)
	if err != nil || b == nil || !b.next.Equal(at) {
		return 0, err
	}
	// Also those that were given up since the last bill.
	rows, err := tx.Query(ctx, `SELECT `+yardColumns+` FROM yard y WHERE y.company_id = $1 AND (y.left_at IS NULL OR y.earns > 0 OR y.costs > 0) ORDER BY y.id`, p.CompanyID)
	if err != nil {
		return 0, err
	}
	yards, err := pgx.CollectRows(rows, scanYard)
	if err != nil {
		return 0, err
	}
	if err := g.countYards(ctx, tx, p.CompanyID, yards, at); err != nil {
		return 0, err
	}
	var earns, costs sim.Money
	for _, y := range yards {
		e, c := g.money(y.books)
		earns, costs = earns+e, costs+c
	}
	lands, err := g.billedLands(ctx, tx, p.CompanyID)
	if err != nil {
		return 0, err
	}
	for _, l := range lands {
		e, c := g.money(l.books)
		earns, costs = earns+e, costs+c
	}
	cash, err := balance(ctx, tx, p.CompanyID)
	if err != nil {
		return 0, err
	}
	if costs > earns && cash+earns-costs < -sim.Overdraft {
		if !b.isAsleep {
			if err := g.Tell(ctx, tx, p.CompanyID, "There was not enough money for your buildings, which cost "+euros(costs-earns)+
				" more than they brought. They sleep now: they do nothing, and cost nothing. As soon as you have enough money, they go on by themselves."); err != nil {
				return 0, err
			}
		}
		wait := askForMoney
		if at.After(b.seen.Add(sim.DispatcherWaits)) {
			wait = askAgain
		}
		next := at.Add(g.clock.Real(wait)).Truncate(time.Millisecond)
		if _, err := tx.Exec(ctx, `UPDATE yard_books SET is_asleep = true, next_at = $2 WHERE company_id = $1`, p.CompanyID, next); err != nil {
			return 0, err
		}
		if !b.isAsleep {
			owner = p.CompanyID
		}
		return owner, schedule(ctx, tx, next, yardBill, p.on(next))
	}
	var entries []entry
	if earns > 0 {
		entries = append(entries, entry{"yard_income", earns})
	}
	if costs > 0 {
		entries = append(entries, entry{"yard", -costs})
	}
	if len(entries) > 0 {
		if err := bookAll(ctx, tx, p.CompanyID, at, "yard", about{}, nil, entries...); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE yard SET earns = 0, costs = 0 WHERE company_id = $1 AND (earns > 0 OR costs > 0)`, p.CompanyID); err != nil {
			return 0, err
		}
		for _, l := range lands {
			if _, err := tx.Exec(ctx, `UPDATE line_land SET earns = 0, costs = 0 WHERE id = $1`, l.id); err != nil {
				return 0, err
			}
		}
	}
	hasLand, err := hasLandBuildings(ctx, tx, p.CompanyID)
	if err != nil {
		return 0, err
	}
	if !hasLand && !slices.ContainsFunc(yards, (*yard).isBuilt) {
		_, err := tx.Exec(ctx, `DELETE FROM yard_books WHERE company_id = $1`, p.CompanyID)
		return p.CompanyID, err
	}
	next := g.nextPayment(at, sim.YardBillDays)
	if _, err := tx.Exec(ctx, `UPDATE yard_books SET is_asleep = false, next_at = $2 WHERE company_id = $1`, p.CompanyID, next); err != nil {
		return 0, err
	}
	if b.isAsleep {
		if err := g.wakeYards(ctx, tx, p.CompanyID); err != nil {
			return 0, err
		}
	}
	return p.CompanyID, schedule(ctx, tx, next, yardBill, p.on(next))
}

func (p yardBillPayload) on(at time.Time) yardBillPayload {
	p.At = at.UnixMilli()
	return p
}

// restYard notes that nobody brings anything to a yard any more, because the player has been
// away for long or the buildings sleep. Then it only looks from time to time.
func restYard(ctx context.Context, tx pgx.Tx, yardID int64) error {
	_, err := tx.Exec(ctx, `UPDATE yard SET is_resting = true WHERE id = $1`, yardID)
	return err
}

// wakeYards lets customers and strangers come at once to the yards of a company that rest.
// The caller has locked them.
func (g *Game) wakeYards(ctx context.Context, tx pgx.Tx, companyID int64) error {
	rows, err := tx.Query(ctx, `UPDATE yard SET is_resting = false WHERE company_id = $1 AND is_resting RETURNING id, loads_at IS NOT NULL, calls_at IS NOT NULL`, companyID)
	if err != nil {
		return err
	}
	type sleeper struct {
		ID                 int64
		HasLoads, HasCalls bool
	}
	list, err := pgx.CollectRows(rows, pgx.RowToStructByPos[sleeper])
	if err != nil {
		return err
	}
	now := g.now().Truncate(time.Millisecond)
	for _, s := range list {
		if s.HasLoads {
			if err := g.nextOwnLoads(ctx, tx, s.ID, now); err != nil {
				return err
			}
		}
		if s.HasCalls {
			if err := g.nextCalls(ctx, tx, s.ID, now); err != nil {
				return err
			}
		}
	}
	return nil
}

// PlayerIsHere wakes the yards of a player who was away for long. If their buildings sleep,
// they look at once whether there is enough money now, and wake up with the bill. The page
// tells once a minute that somebody is there, so for nearly everybody there is nothing to do.
// Wages that lie ready are paid now, too.
func (g *Game) PlayerIsHere(ctx context.Context, companyID int64) error {
	if err := g.payWages(ctx, companyID); err != nil {
		slog.Error("the own wage has to wait", "company", companyID, "error", err) // everything else goes on
	}
	now := g.now().Truncate(time.Millisecond)
	const state = `SELECT w.is_asleep, w.is_asleep AND w.next_at > $2, EXISTS (SELECT FROM yard y WHERE y.company_id = w.company_id AND y.is_resting) FROM yard_books w WHERE w.company_id = $1`
	soon := now.Add(g.clock.Real(askForMoney))
	var isAsleep, waitsLong, rests bool
	err := g.db.QueryRow(ctx, state, companyID, soon).Scan(&isAsleep, &waitsLong, &rests)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil || !waitsLong && (isAsleep || !rests) {
		return err
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockYards(ctx, tx, companyID); err != nil {
			return err
		}
		// Another device can have been quicker, or they have just fallen asleep.
		err := tx.QueryRow(ctx, state+` FOR UPDATE`, companyID, soon).Scan(&isAsleep, &waitsLong, &rests)
		switch {
		case errors.Is(err, pgx.ErrNoRows):
			return nil
		case err != nil:
			return err
		case waitsLong:
			if _, err := tx.Exec(ctx, `UPDATE yard_books SET next_at = $2 WHERE company_id = $1`, companyID, now); err != nil {
				return err
			}
			return schedule(ctx, tx, now, yardBill, yardBillPayload{companyID, now.UnixMilli()})
		case !isAsleep && rests:
			return g.wakeYards(ctx, tx, companyID)
		}
		return nil
	})
	if err == nil {
		g.wakeWorker()
	}
	return err
}

// BooksView is what the buildings of a yard bring and cost with the next bill, as it looks
// now.
type BooksView struct {
	Earns  sim.Money `json:"earns"`
	Costs  sim.Money `json:"costs"`
	NextAt int64     `json:"nextAt"` // 0 if there is none
}

func (g *Game) booksOf(y *yard, b *books) (v BooksView) {
	if b == nil {
		return v
	}
	v.Earns, v.Costs = g.money(y.books.after(rate(y, g.yardPrices()), b.worked(b.next)))
	v.NextAt = b.next.UnixMilli()
	return v
}
