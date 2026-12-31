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

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// This file plays the same game in two versions of the server, see
// TestAClosedBorderChangesNothing. It also has to work with the code of version 0.20.1.

// sameLuck gives the server the same luck in both versions, whatever it has used at its start. Like
// in the real game, and unlike in most tests, vehicles break down, and there are jams, checks,
// closed stops, used trucks and finds.
func (w *world) sameLuck() {
	w.t.Helper()
	w.rng, w.own, w.worn = rand.New(rand.NewPCG(35, 1)), rand.New(rand.NewPCG(35, 2)), rand.New(rand.NewPCG(35, 3))
	w.used, w.lookout = rand.New(rand.NewPCG(35, 4)), rand.New(rand.NewPCG(35, 5))
	w.exec(`CREATE SEQUENCE IF NOT EXISTS luck`)
	// The server finds this one first in a database of testdb.Plain.
	w.exec(`CREATE OR REPLACE FUNCTION public.random() RETURNS float8 LANGUAGE sql VOLATILE AS $$ SELECT (hashtext('luck' || nextval('public.luck')) & 1048575)::float8 / 1048576 $$`)
	w.chances = true
	must(w.t, w.startTrouble(w.t.Context()))
}

// allRoads stores every road between some cities that the game uses, in the same order. They pass
// some stops, so few that many trucks come by where something happens. One in four of them is nearer
// to a new city than to all old ones.
func (w *world) allRoads(cities []string) {
	w.t.Helper()
	var ids []string
	near := []string{"w860400448", "n3521112761", "n3661005706", "n3668366967", "w391538420", "w501773479", "w661928777"}
	for _, s := range stops.All() {
		if n := len(ids); n%4 == 1 && n/4 < len(near) {
			ids = append(ids, near[n/4])
		}
		if s.Trucks && s.Fuel && s.Lon < 12 && len(ids) < 32 {
			ids = append(ids, s.ID)
		}
	}
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points, has_looked, map_level)
		SELECT a.city_id, b.city_id, a.id, b.id, c.class, CASE WHEN a.city_id = b.city_id THEN 14000 ELSE 350000 + (hashtext(a.id || b.id) % 90000) END,
			CASE WHEN a.city_id = b.city_id THEN 1800000 ELSE 18000000 + (hashtext(b.id || a.id) % 3600000) END, format('[[%s,%s,0],[%s,%s,18000000]]', a.lon, a.lat, b.lon, b.lat)::jsonb, true, 4
		FROM place a, place b, (VALUES ('artic40'), ('van35')) c (class)
		WHERE a.id <> b.id AND a.city_id = ANY ($1) AND b.city_id = ANY ($1) AND (a.city_id = b.city_id OR c.class = 'artic40' AND a.kind NOT IN ('town', 'customer', 'special') AND b.kind NOT IN ('town', 'customer', 'special'))
		ORDER BY a.id, b.id, c.class ON CONFLICT DO NOTHING`, cities)
	w.exec(`UPDATE route_cache SET stops = '[]', stop_ids = '{}' WHERE stops IS NULL AND from_city = to_city`)
	w.exec(`UPDATE route_cache r SET stop_ids = x.ids, stops = (SELECT jsonb_agg(jsonb_build_object('id', id, 'at', r.drive_ms * n / 4) ORDER BY n) FROM unnest(x.ids) WITH ORDINALITY s (id, n))
		FROM (SELECT id, ($1::text[])[n + 1:n + 3] ids FROM route_cache, LATERAL (SELECT (hashtext(from_place || to_place) & 1023) % 30 n) y) x WHERE x.id = r.id AND r.stops IS NULL`, ids)
	w.exec(`UPDATE route_cache SET public_id = md5(id::text)::uuid`)
}

const (
	onlyLooked   = "only looked, and sees the next loads later, minutes: " // in what plays returns
	idsForBorder = 1_000_000                                               // the first id of a load for a border, see TestAClosedBorderChangesNothing
)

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
	stop := func(company, truck int64) error {
		q, err := w.StopQuote(ctx, company, truck)
		if err != nil || !q.CanStop {
			return err
		}
		if q.LooksLater != nil {
			log = append(log, fmt.Sprint(onlyLooked, q.LooksLater.Minutes))
		}
		c := q.Choices[0]
		s := StopOrder{Choice: c.ID, Price: c.Price}
		if q.Stop != nil {
			s.Stop = q.Stop.ID
		} else {
			s.City = *q.City
		}
		return w.StopTrip(ctx, company, truck, s, next())
	}
	w.exec(`UPDATE driver SET can_leave = true WHERE NOT is_owner`)
	for step := range steps {
		w.clock.advance(15 * time.Minute)
		if _, err := w.ProcessDue(ctx); err != nil {
			w.t.Fatal(err)
		}
		if step == steps/6 && seed > 1 { // these two are rare
			note("a drought", w.StartDrought(ctx, nil, false, func(pgx.Tx, EventForAdmin) error { return nil }))
			note("somebody hears of an old truck", pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { _, err := w.hearOfFind(ctx, tx, w.ours); return err }))
		}
		for _, company := range []int64{w.ours, w.rival} {
			switch step % 10 {
			case 2: // makes room for somebody new
				p, err := w.People(ctx, company)
				must(w.t, err)
				for _, d := range p.Drivers {
					if d.VehicleID == nil && !d.IsOwner {
						note(fmt.Sprint(step, " driver ", d.ID, " leaves"), w.Dismiss(ctx, company, d.ID, next()))
						break
					}
				}
			case 3:
				note(fmt.Sprint(step, " company ", company, " looks for drivers"), w.Advertise(ctx, company, next()))
			case 5:
				p, err := w.People(ctx, company)
				must(w.t, err)
				for _, a := range p.Applicants {
					log = append(log, fmt.Sprint(a.Name, " from ", a.HomeCity))
				}
				if len(p.Applicants) > 0 {
					_, err := w.Hire(ctx, company, p.Applicants[0].ID, next())
					note(fmt.Sprint(step, " company ", company, " hires the first"), err)
				}
			}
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
				case r.IntN(3) == 0: // it waits at a stop
					o.To = []string{"munich", "nuremberg", "erfurt"}[r.IntN(3)]
					note(fmt.Sprint(step, " ", k.ID, " goes on to ", o.To), w.Dispatch(ctx, company, o, next()))
					continue
				default:
					continue
				}
				offers := slices.DeleteFunc(slices.Clone(market), func(f Freight) bool { return f.From != from || f.Vehicle != k.Type || f.ID >= idsForBorder })
				switch n := r.IntN(20); {
				case n < 6 && !o.Next:
					o.To = []string{"katowice", "opole", "ostrava", "zilina"}[r.IntN(4)]
					err = w.Dispatch(ctx, company, o, next())
					note(fmt.Sprint(step, " ", k.ID, " drives to ", o.To), err)
					if err == nil && r.IntN(3) > 0 {
						note(fmt.Sprint(step, " ", k.ID, " stops at once"), stop(company, k.ID))
					}
				case n < 16 && len(offers) > 0:
					o.FreightID = offers[r.IntN(len(offers))].ID
					if o.Next && w.count(fmt.Sprintf(`SELECT count(*) FROM booking WHERE truck_id = %d AND state = 'waiting'`, k.ID)) >= 2 {
						// Since the plan for the day, there is room for a third one. These players do not know that.
						if _, err = w.Quote(ctx, company, o); !errors.Is(err, ErrStopsSoon) && !errors.Is(err, ErrPaused) { // those came first
							err = errors.New("the vehicle already has two next loads, cancel one first")
						}
						next()
						note(fmt.Sprint(step, " ", k.ID, " takes ", o.FreightID), err)
						continue
					}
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
				case n == 17:
					way := []sim.Care{sim.CareRules, sim.CareSelf}[r.IntN(2)]
					note(fmt.Sprint(step, " ", k.ID, " care ", way), w.SetCare(ctx, company, k.ID, way, 0, next()))
				case n == 18 && k.Next != nil:
					note(fmt.Sprint(step, " ", k.ID, " gives back"), w.Cancel(ctx, company, k.ID, k.Next.FreightID, k.Next.CancelFee))
				case n == 19 && o.Next:
					note(fmt.Sprint(step, " ", k.ID, " stops"), stop(company, k.ID))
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

// inZones are times that are stored as a text in the zone of the computer. The moment counts.
var inZones = regexp.MustCompile(`"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?(Z|[+-]\d\d:\d\d)"`)

func inUTC(text string) string {
	at, err := time.Parse(`"`+time.RFC3339Nano+`"`, text)
	if err != nil {
		return text
	}
	return at.UTC().Format(`"` + time.RFC3339Nano + `"`)
}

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
			w.scan(&x.Columns, `SELECT array_agg(column_name::text ORDER BY column_name) FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name NOT IN ('is_on_map', 'is_on_grid', 'map_level') AND (table_name, column_name) NOT IN (('route_cache', 'public_id'), ('radio', 'public_id'))`, name)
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
			x.lines = append(x.lines, inZones.ReplaceAllStringFunc(routeIDs.ReplaceAllString(line, `"routeId": ""`), inUTC))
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
