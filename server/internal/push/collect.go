package push

import (
	"context"
	"maps"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
)

const (
	collectLock = 7_283_002 // any constant, shared by all servers on one database

	// A server that is further behind than this is catching up after downtime. The
	// player gets one message about all of it, once that is done.
	behind = time.Minute

	// Nobody wants to hear in the afternoon that a truck arrived in the morning,
	// because the phone was off.
	life = 6 * time.Hour
)

// arrival is a finished trip, as things stand now.
type arrival struct {
	trip    int64
	at      time.Time
	truck   int64
	name    string // such as Božena
	to      string
	stands  string // city id, where the truck waits now. Empty if it does not.
	where   string // the name of that city
	goesTo  string // the city of the trip that it is on now. Empty if it stays in this one.
	isGone  bool   // the company does not have it any more, for example because a lease has ended
	late    bool
	hasLoss bool // for a trip with freight. Empty ones always cost something, and the player knew.
}

func (a arrival) isWaiting() bool { return a.stands != "" }
func (a arrival) isMoving() bool  { return a.stands == "" && !a.isGone }
func (a arrival) isTrouble() bool { return a.late || a.hasLoss }

// wants reports whether a player wants to hear about an arrival.
func (o Settings) wants(a arrival) bool {
	return a.isWaiting() && o.Waiting || a.isMoving() && o.Moving || a.isTrouble() && o.Trouble
}

// report is what is new for one player.
type report struct {
	arrivals []arrival
	news     []notice
}

type notice struct {
	id         int64
	at         time.Time
	isPersonal bool
}

func (r report) isEmpty() bool { return len(r.arrivals)+len(r.news) == 0 }

// reader is a player with at least one device.
type reader struct {
	account int64
	Settings
	seen time.Time // when the player last had the game open
}

// collect looks once at every finished trip and at all news, and writes the
// messages for those who want to know. In quiet hours it only notes them down.
// All of it happens in one transaction, so that a crash can neither lose a trip
// nor report it twice.
func (s *Service) collect(ctx context.Context) error {
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.now()
		var isFree, isBehind bool
		if err := tx.QueryRow(ctx, `SELECT pg_try_advisory_xact_lock($1)`, collectLock).Scan(&isFree); err != nil || !isFree {
			return err // another server is at it
		}
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM game_event WHERE done_at IS NULL AND attempts = 0 AND run_at <= $1)`,
			now.Add(-behind)).Scan(&isBehind); err != nil || isBehind {
			return err
		}
		if err := s.ask(ctx, tx, now); err != nil {
			return err
		}
		fresh, err := s.fresh(ctx, tx, now)
		if err != nil {
			return err
		}
		waiting, err := ids(ctx, tx, `SELECT DISTINCT account_id FROM push_held`)
		if err != nil {
			return err
		}
		if len(fresh)+len(waiting) == 0 {
			return nil
		}
		readers, err := readers(ctx, tx, now, slices.AppendSeq(slices.Clone(waiting), maps.Keys(fresh)))
		if err != nil {
			return err
		}
		var awake []int64
		for _, p := range readers {
			if slices.Contains(waiting, p.account) && !p.isQuiet(now) {
				awake = append(awake, p.account)
			}
		}
		held, err := heldReports(ctx, tx, awake)
		if err != nil {
			return err
		}
		for _, p := range readers {
			if err := write(ctx, tx, p, fresh[p.account], held[p.account], now); err != nil {
				return err
			}
		}
		// What was held for players without a device interests nobody any more.
		_, err = tx.Exec(ctx, `DELETE FROM push_held h WHERE NOT EXISTS (SELECT FROM push_device d JOIN session s ON s.token_hash = d.session_hash
			WHERE s.account_id = h.account_id)`)
		return err
	})
}

// ask tells players that a driver waits for an answer. It is a message of its own
// and never waits for the morning, because the driver decides alone before that.
func (s *Service) ask(ctx context.Context, tx pgx.Tx, now time.Time) error {
	// Whether there is another road around a trouble is known a moment later. A
	// message that is just changing has its turn next time.
	rows, err := tx.Query(ctx, `WITH ready AS (SELECT m.id FROM driver_message m JOIN incident i ON i.id = m.incident_id
			WHERE NOT m.told AND (i.kind IN ('breakdown', 'too_heavy') OR i.around IS NOT NULL OR m.until <= $1) FOR UPDATE OF m SKIP LOCKED),
		fresh AS (UPDATE driver_message m SET told = true FROM incident i
			WHERE i.id = m.incident_id AND m.id IN (SELECT id FROM ready)
			RETURNING m.company_id, m.truck_id, m.near, m.until, m.answer, i.kind, coalesce(i.around->>'road', '0') <> '0' AS has_way)
		SELECT a.id, k.id, k.name, f.near, f.until, f.kind FROM fresh f JOIN truck k ON k.id = f.truck_id JOIN account a ON a.company_id = f.company_id
		WHERE f.answer IS NULL AND f.until > $1 AND (f.kind IN ('breakdown', 'too_heavy') OR f.has_way) ORDER BY f.until`, now)
	if err != nil {
		return err
	}
	type question struct {
		Account, Truck int64
		Name, Near     string
		Until          time.Time
		Kind           string
	}
	questions, err := pgx.CollectRows(rows, pgx.RowToStructByPos[question])
	if err != nil || len(questions) == 0 {
		return err
	}
	var accounts []int64
	for _, q := range questions {
		accounts = append(accounts, q.Account)
	}
	list, err := readers(ctx, tx, now, accounts)
	if err != nil {
		return err
	}
	for _, p := range list {
		if !p.Trouble || p.isQuiet(now) {
			continue
		}
		for _, q := range questions {
			if q.Account != p.account {
				continue
			}
			if err := send(ctx, tx, p.account, aboutQuestion(q.Kind, q.Truck, q.Name, q.Near), q.Kind != "trouble", q.Until, now); err != nil {
				return err
			}
		}
	}
	return nil
}

func send(ctx context.Context, tx pgx.Tx, account int64, m message, urgent bool, expires, now time.Time) error {
	_, err := tx.Exec(ctx, `INSERT INTO push_message (device_id, content, urgent, expires_at, try_at)
		SELECT d.id, $2, $3, $4, $5 FROM push_device d JOIN session s ON s.token_hash = d.session_hash WHERE s.account_id = $1 AND s.expires_at > $5`,
		account, m.json(), urgent, expires, now)
	return err
}

// write decides about one player: a message now, a note for the morning, or
// nothing.
func write(ctx context.Context, tx pgx.Tx, p reader, fresh, held report, now time.Time) error {
	fresh = fresh.only(func(a arrival) bool { return p.wants(a) }, func(notice) bool { return p.News })
	if p.isQuiet(now) {
		if !p.Morning {
			return nil
		}
		for _, a := range fresh.arrivals {
			if _, err := tx.Exec(ctx, `INSERT INTO push_held (account_id, at, trip_id) VALUES ($1, $2, $3)`, p.account, a.at, a.trip); err != nil {
				return err
			}
		}
		for _, n := range fresh.news {
			if _, err := tx.Exec(ctx, `INSERT INTO push_held (account_id, at, news_id) VALUES ($1, $2, $3)`, p.account, n.at, n.id); err != nil {
				return err
			}
		}
		return nil
	}
	if !held.isEmpty() {
		if _, err := tx.Exec(ctx, `DELETE FROM push_held WHERE account_id = $1`, p.account); err != nil {
			return err
		}
		if p.Morning {
			// Not what the player saw by staying up late, or has settled since.
			held = held.only(func(a arrival) bool { return p.wants(a) && a.at.After(p.seen) }, func(n notice) bool { return p.News && n.at.After(p.seen) })
			fresh = report{append(held.arrivals, fresh.arrivals...), append(held.news, fresh.news...)}
		}
	}
	if fresh.isEmpty() {
		return nil
	}
	m, urgent := compose(p.Settings, fresh)
	expires := now.Add(life)
	if p.Quiet {
		if next := p.quietHours().next(now); next.Before(expires) {
			expires = next // a phone that was off must not ring at night
		}
	}
	return send(ctx, tx, p.account, m, urgent, expires, now)
}

func (r report) only(arrivals func(arrival) bool, news func(notice) bool) report {
	drop := func(a arrival) bool { return !arrivals(a) }
	dropNews := func(n notice) bool { return !news(n) }
	return report{slices.DeleteFunc(slices.Clone(r.arrivals), drop), slices.DeleteFunc(slices.Clone(r.news), dropNews)}
}

// fresh marks the trips and news that nobody has looked at, and returns them by
// account.
func (s *Service) fresh(ctx context.Context, tx pgx.Tx, now time.Time) (map[int64]report, error) {
	all := map[int64]report{}
	trips, err := ids(ctx, tx, `UPDATE trip SET told = true WHERE state = 'done' AND NOT told RETURNING id`)
	if err != nil {
		return nil, err
	}
	if len(trips) > 0 {
		if err := addArrivals(ctx, tx, all, `SELECT a.id, t.id FROM trip t JOIN truck k ON k.id = t.truck_id JOIN account a ON a.company_id = k.company_id
			WHERE t.id = ANY ($1)`, trips); err != nil {
			return nil, err
		}
	}
	news, err := ids(ctx, tx, `UPDATE news SET told = true WHERE NOT told AND starts_at <= $1 RETURNING id`, now)
	if err != nil || len(news) == 0 {
		return all, err
	}
	return all, addNews(ctx, tx, all, `SELECT a.id, n.id, n.starts_at, n.company_id IS NOT NULL
		FROM news n JOIN account a ON n.company_id IS NULL OR n.company_id = a.company_id
		JOIN push_setting p ON p.account_id = a.id
		WHERE n.id = ANY ($1) AND (n.ends_at IS NULL OR n.ends_at > $2) ORDER BY n.starts_at, n.id`, news, now)
}

// heldReports returns what has waited for the morning, by account.
func heldReports(ctx context.Context, tx pgx.Tx, accounts []int64) (map[int64]report, error) {
	all := map[int64]report{}
	if len(accounts) == 0 {
		return all, nil
	}
	if err := addArrivals(ctx, tx, all, `SELECT account_id, trip_id FROM push_held WHERE trip_id IS NOT NULL AND account_id = ANY ($1)`, accounts); err != nil {
		return nil, err
	}
	return all, addNews(ctx, tx, all, `SELECT h.account_id, n.id, h.at, n.company_id IS NOT NULL
		FROM push_held h JOIN news n ON n.id = h.news_id WHERE h.account_id = ANY ($1) ORDER BY h.at, n.id`, accounts)
}

// addArrivals reads the trips that a query lists as pairs of account and trip.
// A vehicle that has finished several trips waits only after the last one.
func addArrivals(ctx context.Context, tx pgx.Tx, all map[int64]report, which string, args ...any) error {
	rows, err := tx.Query(ctx, `WITH chosen (account, trip) AS (`+which+`)
		SELECT x.account, t.id, t.arrives_at, k.id, k.name, c.name, coalesce(h.id, ''), coalesce(h.name, ''),
			coalesce((SELECT g.name FROM trip n JOIN city g ON g.id = n.to_city WHERE n.truck_id = k.id AND n.state = 'active' AND n.to_city <> t.to_city),
				(SELECT g.name FROM booking b LEFT JOIN freight f ON f.id = b.freight_id JOIN city g ON g.id = coalesce(f.to_city, b.goal) WHERE b.truck_id = k.id AND k.city_id IS NOT NULL AND b.state = 'waiting' AND b.seq = 1 AND g.id <> t.to_city), ''),
			k.gone_at IS NOT NULL,
			coalesce(t.arrives_at > f.due_at, false),
			f.id IS NOT NULL AND (SELECT coalesce(sum(e.amount), 0) < 0 FROM money_transaction m
				JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.trip_id = t.id)
		FROM chosen x JOIN trip t ON t.id = x.trip JOIN truck k ON k.id = t.truck_id JOIN city c ON c.id = t.to_city
			LEFT JOIN city h ON h.id = k.city_id
				AND NOT EXISTS (SELECT FROM trip n WHERE n.truck_id = k.id AND n.id > t.id AND n.state <> 'cancelled')
				AND NOT EXISTS (SELECT FROM booking b WHERE b.truck_id = k.id AND b.state = 'waiting')
			LEFT JOIN freight f ON f.id = t.freight_id
		ORDER BY t.arrives_at, t.id`, args...)
	if err != nil {
		return err
	}
	var account int64
	var a arrival
	_, err = pgx.ForEachRow(rows, []any{&account, &a.trip, &a.at, &a.truck, &a.name, &a.to, &a.stands, &a.where, &a.goesTo, &a.isGone, &a.late, &a.hasLoss}, func() error {
		r := all[account]
		r.arrivals = append(r.arrivals, a)
		all[account] = r
		return nil
	})
	return err
}

func addNews(ctx context.Context, tx pgx.Tx, all map[int64]report, query string, args ...any) error {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return err
	}
	var account int64
	var n notice
	_, err = pgx.ForEachRow(rows, []any{&account, &n.id, &n.at, &n.isPersonal}, func() error {
		r := all[account]
		r.news = append(r.news, n)
		all[account] = r
		return nil
	})
	return err
}

func ids(ctx context.Context, tx pgx.Tx, query string, args ...any) ([]int64, error) {
	rows, err := tx.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, pgx.RowTo[int64])
}

// readers returns those of the accounts that have a device.
func readers(ctx context.Context, tx pgx.Tx, now time.Time, accounts []int64) ([]reader, error) {
	rows, err := tx.Query(ctx, `SELECT p.account_id, v.seen_at, `+settingColumns+`
		FROM push_setting p LEFT JOIN presence v ON v.account_id = p.account_id
		WHERE p.account_id = ANY ($2) AND EXISTS (SELECT FROM push_device d
			JOIN session s ON s.token_hash = d.session_hash WHERE s.account_id = p.account_id AND s.expires_at > $1)
		ORDER BY p.account_id`, now, accounts)
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (p reader, err error) {
		var seen *time.Time
		err = row.Scan(append([]any{&p.account, &seen}, p.fields()...)...)
		if seen != nil {
			p.seen = *seen
		}
		return p, err
	})
}
