package game

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"math/rand/v2"
	"os"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// This file plays the same game in two versions of the server, see
// TestAClosedBorderChangesNothing. It also has to work with the code of version 0.20.1.

// sameLuck gives the server the same luck in both versions, whatever it has used at its start.
func (w *world) sameLuck() {
	w.rng, w.own, w.worn = rand.New(rand.NewPCG(35, 1)), rand.New(rand.NewPCG(35, 2)), rand.New(rand.NewPCG(35, 3))
	w.used, w.lookout = rand.New(rand.NewPCG(35, 4)), rand.New(rand.NewPCG(35, 5))
}

// allRoads stores every road between some cities that the game uses, in the same order.
func (w *world) allRoads(cities []string) {
	w.t.Helper()
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points, stops, has_looked, map_level)
		SELECT a.city_id, b.city_id, a.id, b.id, c.class, CASE WHEN a.city_id = b.city_id THEN 14000 ELSE 350000 + (hashtext(a.id || b.id) % 90000) END,
			CASE WHEN a.city_id = b.city_id THEN 1800000 ELSE 18000000 + (hashtext(b.id || a.id) % 3600000) END, format('[[%s,%s,0],[%s,%s,18000000]]', a.lon, a.lat, b.lon, b.lat)::jsonb, '[]', true, 4
		FROM place a, place b, (VALUES ('artic40'), ('van35')) c (class)
		WHERE a.id <> b.id AND a.city_id = ANY ($1) AND b.city_id = ANY ($1) AND (a.city_id = b.city_id OR c.class = 'artic40' AND a.kind NOT IN ('town', 'customer', 'special') AND b.kind NOT IN ('town', 'customer', 'special'))
		ORDER BY a.id, b.id, c.class ON CONFLICT DO NOTHING`, cities)
	w.exec(`UPDATE route_cache SET public_id = md5(id::text)::uuid`)
}

// plays lets two companies play for a while. All that they do follows from the seed and from
// what they see. It returns what has happened.
func (w *world) plays(steps int, seed uint64) (log []string) {
	w.t.Helper()
	ctx, r := w.t.Context(), rand.New(rand.NewPCG(seed, 9))
	keys := int(seed) * 100_000
	next := func() string { keys++; return key(keys) }
	note := func(what string, err error) {
		text := "ok"
		if err != nil {
			text = err.Error()
		}
		log = append(log, what+": "+text)
	}
	for step := range steps {
		w.clock.advance(15 * time.Minute)
		if _, err := w.ProcessDue(ctx); err != nil {
			w.t.Fatal(err)
		}
		for _, company := range []int64{w.ours, w.rival} {
			list, err := w.Trucks(ctx, company)
			must(w.t, err)
			list = slices.DeleteFunc(list, func(k TruckView) bool { return k.CompanyID != company })
			market, err := w.Market(ctx, company)
			must(w.t, err)
			for range 4 {
				k := list[r.IntN(len(list))]
				o := Order{TruckID: k.ID}
				from := ""
				switch {
				case k.CityID != nil:
					from = *k.CityID
				case k.Trip != nil:
					from, o.Next = k.Trip.To, true
				default:
					continue
				}
				offers := slices.DeleteFunc(slices.Clone(market), func(f Freight) bool { return f.From != from || f.Vehicle != k.Type || f.Event != nil })
				switch n := r.IntN(20); {
				case n < 16 && len(offers) > 0:
					o.FreightID = offers[r.IntN(len(offers))].ID
					if o.Next {
						err = w.BookAsSeen(ctx, company, o, next())
					} else {
						err = w.Dispatch(ctx, company, o, next())
					}
					var none NoTrailer
					if errors.As(err, &none) {
						err = errors.New("no trailer")
					}
					note(fmt.Sprint(step, " ", k.ID, " takes ", o.FreightID), err)
				case n == 16 && !o.Next:
					o.To = []string{"katowice", "opole", "ostrava", "zilina"}[r.IntN(4)]
					note(fmt.Sprint(step, " ", k.ID, " drives to ", o.To), w.Dispatch(ctx, company, o, next()))
				case n == 17:
					way := []sim.Care{sim.CareRules, sim.CareSelf}[r.IntN(2)]
					note(fmt.Sprint(step, " ", k.ID, " care ", way), w.SetCare(ctx, company, k.ID, way, 0, next()))
				case n == 18 && k.Next != nil:
					note(fmt.Sprint(step, " ", k.ID, " gives back"), w.Cancel(ctx, company, k.ID, k.Next.FreightID, k.Next.CancelFee))
				case n == 19 && o.Next:
					q, err := w.StopQuote(ctx, company, k.ID)
					if err == nil && q.CanStop {
						c := q.Choices[0]
						s := StopOrder{Choice: c.ID, Price: c.Price}
						if q.Stop != nil {
							s.Stop = q.Stop.ID
						} else {
							s.City = *q.City
						}
						err = w.StopTrip(ctx, company, k.ID, s, next())
					}
					note(fmt.Sprint(step, " ", k.ID, " stops"), err)
				}
			}
		}
	}
	return log
}

// oldTable is what is in a table of an old version, only in the columns that it had.
type oldTable struct {
	Columns []string `json:"columns"`
	Rows    int      `json:"rows"`
	Hash    string   `json:"hash"`

	lines []string
}

// routeIDs are the names of roads for the page, which are pure chance.
var routeIDs = regexp.MustCompile(`"routeId": "[0-9a-f-]{36}"`)

// inTables reads all tables of a version, or the given ones. What the server works out in the
// background for everybody does not count. A condition can leave out what is new.
func (w *world) inTables(only map[string]oldTable, where map[string]string) map[string]oldTable {
	w.t.Helper()
	ctx := context.WithoutCancel(w.t.Context())
	list := map[string]oldTable{}
	var names []string
	w.scan(&names, `SELECT array_agg(table_name::text ORDER BY table_name) FROM information_schema.tables WHERE table_schema = 'public' AND table_name NOT IN ('schema_migration', 'road_square', 'driven_road')`)
	for _, name := range names {
		var x oldTable
		if only != nil {
			old, ok := only[name]
			if !ok {
				continue // a new one
			}
			x.Columns = old.Columns
		} else {
			w.scan(&x.Columns, `SELECT array_agg(column_name::text ORDER BY column_name) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name NOT IN ('is_on_map', 'is_on_grid', 'map_level') AND (table_name, column_name) <> ('route_cache', 'public_id')`, name)
		}
		condition := where[name]
		if condition == "" {
			condition = "true"
		}
		rows, err := w.db.Query(ctx, `SELECT to_jsonb(q)::text FROM (SELECT "`+strings.Join(x.Columns, `", "`)+`" FROM "`+name+`" WHERE `+condition+`) q `)
		must(w.t, err)
		var line string
		for rows.Next() {
			must(w.t, rows.Scan(&line))
			x.lines = append(x.lines, routeIDs.ReplaceAllString(line, `"routeId": ""`))
		}
		must(w.t, rows.Err())
		slices.Sort(x.lines)
		h := sha256.New()
		for _, line := range x.lines {
			h.Write([]byte(line + "\n"))
		}
		x.Rows, x.Hash = len(x.lines), hex.EncodeToString(h.Sum(nil))[:16]
		list[name] = x
	}
	return list
}

// savesLines writes all rows into a file, to look for a difference.
func (w *world) savesLines(tables map[string]oldTable) {
	file := os.Getenv("LINES")
	if file == "" {
		return
	}
	lines := map[string][]string{}
	for name, x := range tables {
		lines[name] = x.lines
	}
	must(w.t, os.WriteFile(file, []byte(asJSON(lines)), 0o644))
}

func asJSON(v any) string { data, _ := json.Marshal(v); return string(data) }
