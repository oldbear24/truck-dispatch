package game

import (
	"context"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/jackc/pgx/v5"
)

// lockWatch sees every statement of all tests in this package. It notes the locks of each
// transaction and complains about the wrong order, see lockKind. A deadlock itself is rare,
// but the wrong order shows every time.
type lockWatch struct {
	mu    sync.Mutex
	held  map[*pgx.Conn][]heldLock
	wrong map[string]*wrongOrder

	// With LOCK_PAIRS=1, it also notes in which order all tables are changed, to look for
	// two orders among those that lockKind does not name.
	tables map[*pgx.Conn][]string
	pairs  map[[2]string]string
}

type heldLock struct {
	kind  lockKind
	key   string // empty for all of a company, or if the statement does not say it
	where string // file and line of the caller

	isImplied bool // by a change of the row, and not asked for
}

type wrongOrder struct {
	times   int
	example string
}

var locks = &lockWatch{held: map[*pgx.Conn][]heldLock{}, wrong: map[string]*wrongOrder{}, tables: map[*pgx.Conn][]string{}, pairs: map[[2]string]string{}}

var seesPairs = os.Getenv("LOCK_PAIRS") != ""

var changesTable = regexp.MustCompile(`(?:^|\) )(?:UPDATE|DELETE FROM) (\w+)|FROM (\w+) .*FOR (?:NO KEY )?(?:UPDATE|SHARE)(?: OF \w+)?$`)

func (w *lockWatch) notePair(conn *pgx.Conn, sql string) {
	m := changesTable.FindStringSubmatch(sql)
	if m == nil {
		return
	}
	table, where := m[1]+m[2], whoLocks()
	w.mu.Lock()
	defer w.mu.Unlock()
	if slices.Contains(w.tables[conn], table) {
		return
	}
	for _, before := range w.tables[conn] {
		if pair := [2]string{before, table}; w.pairs[pair] == "" {
			w.pairs[pair] = where
		}
	}
	w.tables[conn] = append(w.tables[conn], table)
}

var spaces = regexp.MustCompile(`\s+`)

// lockingStatements find the locks in SQL. The first one that fits counts.
var lockingStatements = []struct {
	kind lockKind
	sql  *regexp.Regexp
	arg  int // that has the key, -1 for one that is not known
}{
	{lockWorld, regexp.MustCompile(`FROM world FOR|^UPDATE world SET`), -1},
	{lockCharacters, regexp.MustCompile(`FROM city_character .*FOR UPDATE`), -1},
	{lockTrip, regexp.MustCompile(`FROM trip .*FOR UPDATE`), 0},
	{lockTruck, regexp.MustCompile(`FROM truck (WHERE id = \$1 |k (JOIN company c ON c\.id = k\.company_id )?WHERE k\.id = \$1 ).*FOR (NO KEY )?UPDATE`), 0},
	{lockYard, regexp.MustCompile(`FROM yard WHERE company_id = \$1 ORDER BY id FOR NO KEY UPDATE`), -1},
	{lockYard, regexp.MustCompile(`FROM yard WHERE id = \$1 FOR NO KEY UPDATE`), 0},
	{lockBooks, regexp.MustCompile(`FROM yard_books .*FOR UPDATE`), 0},
	{lockCity, regexp.MustCompile(`FROM city WHERE id = \$1 FOR NO KEY UPDATE`), 0},
	{lockMoney, regexp.MustCompile(`FROM company (c )?WHERE id = \$1 FOR (NO KEY )?UPDATE`), 0},
	{lockTruck, regexp.MustCompile(`^UPDATE truck `), -1},
	{lockYard, regexp.MustCompile(`^UPDATE yard `), -1},
	{lockMoney, regexp.MustCompile(`^UPDATE company `), -1},
}

func (w *lockWatch) TraceQueryStart(ctx context.Context, conn *pgx.Conn, q pgx.TraceQueryStartData) context.Context {
	sql := strings.TrimSpace(spaces.ReplaceAllString(q.SQL, " "))
	if first, _, _ := strings.Cut(strings.ToLower(sql), " "); first == "begin" || first == "commit" || first == "rollback" {
		w.mu.Lock()
		delete(w.held, conn)
		delete(w.tables, conn)
		w.mu.Unlock()
		return ctx
	}
	if conn.PgConn().TxStatus() != 'T' {
		return ctx // one statement alone cannot take two in a wrong order
	}
	if seesPairs {
		w.notePair(conn, sql)
	}
	var l heldLock
	if strings.HasPrefix(sql, "SELECT pg_advisory_xact_lock($1, $2)") && len(q.Args) == 2 {
		switch q.Args[0] {
		case int32(fleetLock):
			l = heldLock{kind: lockFleetOf}
		case int32(trailerLock):
			l = heldLock{kind: lockTrailersOf}
		default:
			return ctx
		}
		l.key = fmt.Sprint(q.Args[1])
	} else {
		i := slices.IndexFunc(lockingStatements, func(s struct {
			kind lockKind
			sql  *regexp.Regexp
			arg  int
		}) bool {
			return s.sql.MatchString(sql)
		})
		if i < 0 {
			return ctx
		}
		l.kind, l.isImplied = lockingStatements[i].kind, strings.HasPrefix(sql, "UPDATE")
		if n := lockingStatements[i].arg; n >= 0 && n < len(q.Args) {
			l.key = fmt.Sprint(q.Args[n])
		}
	}
	l.where = whoLocks()
	w.mu.Lock()
	defer w.mu.Unlock()
	held := w.held[conn]
	if slices.ContainsFunc(held, func(h heldLock) bool { return h.kind == l.kind && (h.key == l.key || h.key == "" || l.isImplied) }) {
		return ctx // it has it already
	}
	for _, h := range held {
		if h.kind > l.kind || h.kind == l.kind && (l.key == "" || isAfter(h.key, l.key)) {
			what := fmt.Sprintf("%v at %s, and then %v at %s", h.kind, h.where, l.kind, l.where)
			if w.wrong[what] == nil {
				w.wrong[what] = &wrongOrder{example: h.key + " and " + l.key}
			}
			w.wrong[what].times++
		}
	}
	w.held[conn] = append(w.held[conn], l)
	return ctx
}

// isAfter compares two ids, which are numbers for most kinds.
func isAfter(a, b string) bool {
	x, errX := strconv.Atoi(a)
	y, errY := strconv.Atoi(b)
	if errX == nil && errY == nil {
		return x > y
	}
	return a > b
}

func (*lockWatch) TraceQueryEnd(context.Context, *pgx.Conn, pgx.TraceQueryEndData) {}

// whoLocks names the first functions of the game above a statement.
func whoLocks() string {
	pcs := make([]uintptr, 40)
	frames := runtime.CallersFrames(pcs[:runtime.Callers(3, pcs)])
	var list []string
	for len(list) < 4 {
		f, more := frames.Next()
		if strings.Contains(f.Function, "internal/game.") && !strings.Contains(f.File, "lock_order_test") {
			list = append(list, fmt.Sprintf("%s:%d", filepath.Base(f.File), f.Line))
		}
		if !more {
			break
		}
	}
	return strings.Join(list, "<")
}

// report is the end of all tests of this package.
func (w *lockWatch) report() (isWrong bool) {
	w.mu.Lock()
	defer w.mu.Unlock()
	for pair, where := range w.pairs {
		if other := w.pairs[[2]string{pair[1], pair[0]}]; other != "" && pair[0] < pair[1] {
			fmt.Fprintf(os.Stderr, "both orders: %s and then %s (%s), and the other way round (%s)\n", pair[0], pair[1], where, other)
		}
	}
	for _, what := range slices.Sorted(maps.Keys(w.wrong)) {
		if regexp.MustCompile(` at [a-z_0-9]+_test\.go`).MatchString(what) {
			continue // a test may do that
		}
		if strings.Contains(what, "then truck at market.go") && strings.Contains(what, "company.go") {
			continue // nobody else knows the truck of a new company yet
		}
		isWrong = true
		fmt.Fprintf(os.Stderr, "locks in the wrong order, %d times: %s (such as %s)\n", w.wrong[what].times, what, w.wrong[what].example)
	}
	return isWrong
}
