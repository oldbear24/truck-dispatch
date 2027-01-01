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
	// two orders among those that lockKind does not name. Two such transactions cannot wait for each
	// other if both have taken the same lock before, so it also notes which ones they had.
	tables map[*pgx.Conn][]changedTable
	pairs  map[[2]string]map[string]*pairUse
	alone  map[string]map[string]*pairUse // each table, by the locks before its first change
}

type changedTable struct {
	name string
	had  []string // kinds of locks, when the table was changed the first time
}

// pairUse is how often two tables are changed in one order with the same locks before both.
type pairUse struct {
	times int
	where string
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

var locks = &lockWatch{held: map[*pgx.Conn][]heldLock{}, wrong: map[string]*wrongOrder{}, tables: map[*pgx.Conn][]changedTable{}, pairs: map[[2]string]map[string]*pairUse{}, alone: map[string]map[string]*pairUse{}}

var seesPairs = os.Getenv("LOCK_PAIRS") != ""

// A new row also waits for another transaction, if that one is about to write the same.
var changesTable = regexp.MustCompile(`(?:^|\) )(?:UPDATE|DELETE FROM) (\w+)|FROM (\w+) .*FOR (?:NO KEY )?(?:UPDATE|SHARE)(?: OF \w+)?(?: SKIP LOCKED)?$|INSERT INTO (\w+) .*ON CONFLICT`)

func (w *lockWatch) notePair(conn *pgx.Conn, table string) {
	where := whoLocks()
	w.mu.Lock()
	defer w.mu.Unlock()
	if slices.ContainsFunc(w.tables[conn], func(c changedTable) bool { return c.name == table }) {
		return
	}
	for _, before := range w.tables[conn] {
		pair, had := [2]string{before.name, table}, strings.Join(before.had, "+")
		if w.pairs[pair] == nil {
			w.pairs[pair] = map[string]*pairUse{}
		}
		if w.pairs[pair][had] == nil {
			w.pairs[pair][had] = &pairUse{where: where}
		}
		w.pairs[pair][had].times++
	}
	var had []string
	for _, h := range w.held[conn] {
		if !slices.Contains(had, h.kind.String()) {
			had = append(had, h.kind.String())
		}
	}
	slices.Sort(had)
	w.tables[conn] = append(w.tables[conn], changedTable{table, had})
	all := strings.Join(had, "+")
	if w.alone[table] == nil {
		w.alone[table] = map[string]*pairUse{}
	}
	if w.alone[table][all] == nil {
		w.alone[table][all] = &pairUse{}
	}
	use := w.alone[table][all]
	use.times++
	if place, _, _ := strings.Cut(where, "<"); !strings.Contains(use.where, place) {
		use.where = strings.TrimSpace(use.where + " " + place)
	}
}

// alwaysHad returns the locks that were there before both tables in every case of one order.
func alwaysHad(uses map[string]*pairUse) (list []string) {
	first := true
	for had := range uses {
		kinds := strings.Split(had, "+")
		if first {
			list, first = kinds, false
			continue
		}
		list = slices.DeleteFunc(list, func(k string) bool { return !slices.Contains(kinds, k) })
	}
	return slices.DeleteFunc(list, func(k string) bool { return k == "" })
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
	{lockTrip, regexp.MustCompile(`FROM trip t JOIN truck k ON k\.id = t\.truck_id WHERE k\.id = \$1 .*FOR UPDATE`), -1}, // that of a truck
	{lockTrip, regexp.MustCompile(`FROM trip WHERE truck_id = \$1 .*FOR UPDATE`), -1},
	{lockTrip, regexp.MustCompile(`FROM trip .*FOR UPDATE`), 0},
	{lockTruck, regexp.MustCompile(`FROM truck WHERE company_id = \$1 .*FOR NO KEY UPDATE`), -1},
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

// statement is what is known about some SQL. The tests run some of them a million times, so
// each one is only read once.
type statement struct {
	ends       bool // a transaction, or begins one
	isAdvisory bool
	locks      int // in lockingStatements, -1 for nothing
	isImplied  bool
	changes    string // a table
}

var statements sync.Map

func statementOf(sql string) *statement {
	if s, ok := statements.Load(sql); ok {
		return s.(*statement)
	}
	text := strings.TrimSpace(spaces.ReplaceAllString(sql, " "))
	first, _, _ := strings.Cut(strings.ToLower(text), " ")
	s := &statement{ends: first == "begin" || first == "commit" || first == "rollback", isAdvisory: strings.HasPrefix(text, "SELECT pg_advisory_xact_lock($1, $2)"), locks: -1, isImplied: strings.HasPrefix(text, "UPDATE")}
	for i, x := range lockingStatements {
		if s.locks < 0 && x.sql.MatchString(text) {
			s.locks = i
		}
	}
	if m := changesTable.FindStringSubmatch(text); m != nil {
		s.changes = m[1] + m[2] + m[3]
	}
	statements.Store(sql, s)
	return s
}

func (w *lockWatch) TraceQueryStart(ctx context.Context, conn *pgx.Conn, q pgx.TraceQueryStartData) context.Context {
	s := statementOf(q.SQL)
	if s.ends {
		w.mu.Lock()
		delete(w.held, conn)
		delete(w.tables, conn)
		w.mu.Unlock()
		return ctx
	}
	if !s.isAdvisory && s.locks < 0 && (!seesPairs || s.changes == "") || conn.PgConn().TxStatus() != 'T' {
		return ctx // one statement alone cannot take two in a wrong order
	}
	if seesPairs && s.changes != "" {
		w.notePair(conn, s.changes)
	}
	var l heldLock
	switch {
	case s.isAdvisory && len(q.Args) == 2 && q.Args[0] == int32(fleetLock):
		l = heldLock{kind: lockFleetOf, key: fmt.Sprint(q.Args[1])}
	case s.isAdvisory && len(q.Args) == 2 && q.Args[0] == int32(trailerLock):
		l = heldLock{kind: lockTrailersOf, key: fmt.Sprint(q.Args[1])}
	case s.isAdvisory && len(q.Args) == 2 && q.Args[0] == int32(linesLock):
		l = heldLock{kind: lockLinesOf, key: fmt.Sprint(q.Args[1])}
	case s.isAdvisory && len(q.Args) == 2 && q.Args[0] == int32(signsLock):
		l = heldLock{kind: lockSignsOf, key: fmt.Sprint(q.Args[1])}
	case s.isAdvisory && len(q.Args) == 2 && q.Args[0] == int32(trafficLock):
		l = heldLock{kind: lockTrafficOn, key: fmt.Sprint(q.Args[1])}
	case s.locks >= 0:
		l.kind, l.isImplied = lockingStatements[s.locks].kind, s.isImplied
		if n := lockingStatements[s.locks].arg; n >= 0 && n < len(q.Args) {
			l.key = fmt.Sprint(q.Args[n])
		}
	default:
		return ctx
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
	inPairs := map[string]bool{}
	pairs := slices.SortedFunc(maps.Keys(w.pairs), func(a, b [2]string) int { return slices.Compare(a[:], b[:]) })
	for _, pair := range pairs {
		back := [2]string{pair[1], pair[0]}
		if w.pairs[back] == nil || pair[0] > pair[1] {
			continue
		}
		inPairs[pair[0]], inPairs[pair[1]] = true, true
		both := slices.DeleteFunc(alwaysHad(w.pairs[pair]), func(k string) bool { return !slices.Contains(alwaysHad(w.pairs[back]), k) })
		fmt.Fprintf(os.Stderr, "both orders: %s and %s, always after: %s\n", pair[0], pair[1], strings.Join(both, ", "))
		if len(both) > 0 {
			continue
		}
		for _, p := range [][2]string{pair, back} {
			for _, had := range slices.Sorted(maps.Keys(w.pairs[p])) {
				fmt.Fprintf(os.Stderr, "    %s, then %s: %d times after [%s], such as %s\n", p[0], p[1], w.pairs[p][had].times, had, w.pairs[p][had].where)
			}
		}
	}
	// If a table only ever changes after the lock that its rows belong to, nobody waits for them.
	for _, name := range slices.Sorted(maps.Keys(inPairs)) {
		fmt.Fprintf(os.Stderr, "changes of %s, always after: %s\n", name, strings.Join(alwaysHad(w.alone[name]), ", "))
		for _, had := range slices.Sorted(maps.Keys(w.alone[name])) {
			fmt.Fprintf(os.Stderr, "    %s: %d times after [%s], such as %s\n", name, w.alone[name][had].times, had, w.alone[name][had].where)
		}
	}
	for _, what := range slices.Sorted(maps.Keys(w.wrong)) {
		if regexp.MustCompile(` at [a-z_0-9]+_test\.go`).MatchString(what) {
			continue // a test may do that
		}
		if strings.Contains(what, "then truck at") && strings.Contains(what, "company.go") {
			continue // nobody else knows the truck of a new company yet
		}
		isWrong = true
		fmt.Fprintf(os.Stderr, "locks in the wrong order, %d times: %s (such as %s)\n", w.wrong[what].times, what, w.wrong[what].example)
	}
	return isWrong
}
