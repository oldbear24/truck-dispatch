package game

import (
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Do two versions of the code play the same? That is for a change that must not change anything for the players.
// With LINE_SAME, the player of the year on the lines plays, and everything goes into that file: what the pages show,
// all others on the lines, and each row of the database in the end. If there is a file from before, both must be equal.
//
//	LINE_SAME=before.txt LINE_YEAR=middle LINE_LOOKS=100 go test -run TestLinesPlayTheSame     with the old code
//	the same again                                                                            with the new code
func TestLinesPlayTheSame(t *testing.T) {
	file := os.Getenv("LINE_SAME")
	if file == "" {
		t.Skip("only if somebody asks for it: LINE_SAME=before.txt")
	}
	var log []string
	yearOnTheLines(t, 7, func(w *world, step int) {
		if step < 0 {
			log = append(log, w.allRows()...)
		} else {
			log = append(log, w.seenOnLines(step)...)
		}
	})
	if t.Failed() {
		return
	}
	old, err := os.ReadFile(file)
	if os.IsNotExist(err) {
		must(t, os.WriteFile(file, []byte(strings.Join(log, "\n")), 0o644))
		t.Logf("%d lines are in %s now", len(log), file)
		return
	}
	must(t, err)
	before := strings.Split(string(old), "\n")
	different := 0
	for i := range max(len(before), len(log)) {
		a, b := "nothing", "nothing"
		if i < len(before) {
			a = before[i]
		}
		if i < len(log) {
			b = log[i]
		}
		if a != b {
			if different++; different <= 8 {
				n := 0
				for n < min(len(a), len(b)) && a[n] == b[n] {
					n++
				}
				from := max(0, n-60)
				t.Errorf("line %d, %.40s: %.160s instead of %.160s", i, a, b[min(from, len(b)):], a[min(from, len(a)):])
			}
		}
	}
	t.Logf("%d of %d lines are different", different, len(before))
}

// seenOnLines is what the pages show of all lines, and everybody who is on them.
func (w *world) seenOnLines(step int) (log []string) {
	w.t.Helper()
	ctx := w.t.Context()
	for _, company := range []int64{w.ours, w.rival} {
		list, err := w.Lines(ctx, company)
		w.ok(err)
		for _, v := range list {
			log = append(log, fmt.Sprintf("look %d, %d, %s: %s", step, company, v.ID, asJSON(v)))
		}
	}
	for _, l := range w.Game.lines {
		now := w.clock.now()
		v, err := w.Traffic(ctx, w.ours, l.id, now, now.Add(w.Game.clock.Real(trafficFor)))
		w.ok(err)
		log = append(log, fmt.Sprintf("movements %d, %s: %s", step, l.id, asJSON(v)))
	}
	if step > 0 {
		return log
	}
	for _, l := range w.Game.lines {
		for day := range 60 {
			switch {
			case l.kind.Every > 0:
				log = append(log, fmt.Sprintf("trains on %d: %s, works %s", day, asJSON(w.trainsAround(l, day)), asJSON(w.worksOn(l, day))))
			case l.kind.Air != nil:
				for h := range int64(24) {
					for _, a := range append(slices.Clone(l.stops[:]), l.alternate.ID) {
						log = append(log, fmt.Sprintf("planes at %s, %d, %d: %s", a, day, h, asJSON(w.planesIn(l, a, int64(day)*24+h))))
					}
				}
			default:
				w.onRiver(l, func(r *sim.River) { log = append(log, fmt.Sprintf("boats on %d: %s", day, asJSON(r.On(day)))) })
			}
		}
	}
	return log
}

// Each server has its own luck for these: the ids of roads, and the plates of trucks.
var uuids = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)

// allRows has each row of all tables.
func (w *world) allRows() (log []string) {
	w.t.Helper()
	ctx := w.t.Context()
	rows, err := w.db.Query(ctx, `SELECT table_name::text FROM information_schema.tables WHERE table_schema = current_schema() AND table_type = 'BASE TABLE' ORDER BY 1`)
	w.ok(err)
	tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
	w.ok(err)
	for _, name := range tables {
		rows, err := w.db.Query(ctx, `SELECT x::text FROM `+pgx.Identifier{name}.Sanitize()+` x ORDER BY 1`)
		w.ok(err)
		list, err := pgx.CollectRows(rows, pgx.RowTo[string])
		w.ok(err)
		log = append(log, fmt.Sprintf("table %s has %d rows", name, len(list)))
		if name == "plate" {
			continue
		}
		for _, r := range list {
			log = append(log, name+": "+uuids.ReplaceAllString(r, "by chance"))
		}
	}
	return log
}
