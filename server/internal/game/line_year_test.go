package game

import (
	"cmp"
	"fmt"
	"math/rand/v2"
	"os"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// A whole year of the game with a boat, a train and a plane, in the real game: with its weather, its water
// and its seasons, also in winter. Somebody looks in five times a day. It takes long, and runs if somebody
// asks for it with LINE_YEAR. There are three players:
//   - naive: takes the orders as they stand in the list, and always leaves, also with nothing
//   - middle: fills it with the best orders, and leaves as soon as it is half full
//   - wagons: as the sensible one, and with 60 wagons of his own
//   - sensible: the same, but only leaves if the trip earns something, or after a whole day of the game
func TestAYearOnTheLines(t *testing.T) {
	if os.Getenv("LINE_YEAR") == "" {
		t.Skip("only if somebody asks for it: LINE_YEAR=sensible")
	}
	worlds, _ := strconv.Atoi(os.Getenv("LINE_WORLDS"))
	first, _ := strconv.ParseUint(os.Getenv("LINE_SEED"), 10, 64) // 0 is new luck each time
	for i := range uint64(max(worlds, 1)) {                       // one world is very different from the next one
		t.Run("world", func(t *testing.T) {
			if first == 0 {
				yearOnTheLines(t, 0)
				return
			}
			yearOnTheLines(t, first+i)
		})
	}
}

// yearLuck is the luck of a world with a seed. It begins again at each step of the year, so two versions of
// the rules get the same weather and nearly the same orders, whatever else has happened before.
type yearLuck struct {
	locked
	seed, which uint64
}

func (l *yearLuck) at(step int) {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.src = rand.NewPCG(l.seed*100+l.which, uint64(step))
}

type yearLucks []*yearLuck

func (list yearLucks) at(step int) {
	for _, l := range list {
		l.at(step)
	}
}

// worldWithSeed is newWholeWorld with the lines, and with luck that is the same for each seed.
func worldWithSeed(t *testing.T, seed uint64) (*world, yearLucks) {
	t.Helper()
	t.Parallel()
	w := &world{t: t, clock: &fakeClock{t: time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)}}
	var lucks yearLucks
	for i := range uint64(6) {
		lucks = append(lucks, &yearLuck{seed: seed, which: i})
	}
	lucks.at(0)
	with := func(i int) *rand.Rand { return rand.New(lucks[i]) }
	open := func(db *pgxpool.Pool, mode LinesMode) {
		g, err := New(t.Context(), db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Lines: mode, Rand: with(0), Own: with(1), Worn: with(2), Used: with(3), Gates: with(4), Luck: with(5)})
		if err != nil {
			t.Fatal(err)
		}
		w.Game = g
	}
	db := testdb.New(t)
	// The database has its luck from the seed, too. The server finds this function before the one of PostgreSQL.
	for _, sql := range []string{`CREATE SEQUENCE luck`, `CREATE FUNCTION public.random() RETURNS float8 LANGUAGE sql VOLATILE AS $$ SELECT (hashtext('luck' || nextval('public.luck')) & 1048575)::float8 / 1048576 $$`,
		fmt.Sprintf(`SELECT setval('luck', %d)`, 1+seed*1_000_000), `DO $$ BEGIN EXECUTE format('ALTER DATABASE %I SET search_path = public, pg_catalog', current_database()); END $$`} {
		_, err := db.Exec(t.Context(), sql)
		must(t, err)
	}
	db.Reset() // only new connections have that
	open(db, LinesOff)
	withCompanies(w)
	w.exec(`UPDATE world SET fuel_secret = $1`, fmt.Sprintf("00000000-0000-4000-8000-%012d", seed))
	lucks.at(1)
	open(w.db, LinesOn)
	return w, lucks
}

// seen is called before each look, and with -1 in the end.
func yearOnTheLines(t *testing.T, seed uint64, seen ...func(w *world, step int)) {
	who, size, _ := strings.Cut(os.Getenv("LINE_YEAR"), "-") // with -0 or -2 for the small or the large models
	size = cmp.Or(size, "1")[:1]                             // what follows is only the name of a job
	thinks := who != "naive"
	var w *world
	var lucks yearLucks
	if seed > 0 {
		w, lucks = worldWithSeed(t, seed)
	} else {
		w = newWholeWorld(t)
		w.again(LinesOn)
	}
	w.real()
	w.vanRoads()
	w.realRoads()
	ctx := t.Context()
	w.gift(w.ours, 1_500_000*sim.Euro)
	w.exec(`DELETE FROM line_order`) // from before the real roads
	w.exec(`UPDATE game_event SET run_at = $1 WHERE kind = 'line_offers' AND done_at IS NULL`, w.clock.now())
	w.events()
	k := 10_000
	next := func() string { k++; return key(k) }
	for _, in := range []CarrierPurchase{{"river_" + size, "buy", "", dresden}, {"rail_" + size, "buy", "", "prague-uhrineves"}, {"air_" + size, "buy", "", "prague-airport"}} {
		if !strings.HasPrefix(in.Model, os.Getenv("LINE_ONLY")) { // such as river, for a question about one of them
			continue
		}
		_, err := w.AcquireCarrier(ctx, w.ours, in, w.offerOf(in.Model).Price, next())
		w.ok(err)
	}
	if who == "wagons" {
		for kind, n := range map[sim.WagonKind]int{sim.ClosedWagon: 12, sim.OpenWagon: 10, sim.ContainerWagon: 4, sim.CooledWagon: 4} {
			rule, _ := sim.WagonByKind(kind)
			for _, stop := range w.rail(w.ours).Stops {
				w.ok(w.BuyWagons(ctx, w.ours, "rail", kind, stop.ID, n, rule.Price*sim.Money(n), next()))
			}
		}
	}
	used, rented := map[sim.WagonKind]int{}, map[sim.WagonKind]int{}
	type season struct {
		trips, stayed, held, emergencies, lowest, highest, tooHigh, slower int
		brings                                                             sim.Money
	}
	of := map[sim.Season]*season{}
	for _, s := range sim.Seasons {
		of[s] = &season{lowest: 1_000}
	}
	refused := map[string]int{}
	last, since := map[int64]int64{}, map[int64]time.Time{} // it has waited since then
	type sums struct {
		trips, loads, empty, waited int
		most                        float64 // tonnes that it could take, together
	}
	by := map[string]*sums{"rail": {}, "air": {}, "river": {}}
	for _, l := range w.Game.lines {
		for i, stop := range l.stops {
			var n int
			var km, least, most float64
			w.ok(w.db.QueryRow(ctx, `SELECT count(*), avg(meters) / 1000, min(meters) / 1000.0, max(meters) / 1000.0 FROM route_cache WHERE to_place = $1 AND from_place = ANY ($2) AND vehicle_class = $3`, stop, w.customerIDs(l, stop), roadClass[l.kind.Vehicle.ID]).Scan(&n, &km, &least, &most))
			t.Logf("%s, stop %d: %d customers, %.0f km away on average, from %.0f to %.0f", l.id, i, n, km, least, most)
		}
	}
	// At 7:00, 12:30, 17:00, 20:00 and 22:30.
	looks := []time.Duration{330 * time.Minute, 270 * time.Minute, 180 * time.Minute, 150 * time.Minute, 510 * time.Minute}
	w.clock.advance(time.Duration(31-w.clock.now().UTC().Hour()) % 24 * time.Hour)
	w.events()
	steps := int(sim.GameYear/(sim.DefaultSpeed*24*time.Hour)) * len(looks)
	if n, _ := strconv.Atoi(os.Getenv("LINE_LOOKS")); n > 0 { // only the beginning of the year, to try something
		steps = n
	}
	for step := range steps {
		for _, see := range seen {
			see(w, step)
		}
		look := looks[step%len(looks)]
		date := sim.DateOf(w.Game.clock.Day(w.clock.now()))
		s := of[date.Season]
		list, err := w.Lines(ctx, w.ours)
		w.ok(err)
		for _, v := range list {
			if v.Water != nil {
				s.lowest, s.highest = min(s.lowest, v.Water.Today.Cm), max(s.highest, v.Water.Today.Cm)
			}
			for _, o := range v.Orders {
				if far := ids(o, "inFarStore"); len(far) > 0 {
					w.ok(w.HireTrucks(ctx, w.ours, far, sim.Money(len(far))*o.Hire.Last.Price, next()))
				}
				var brno []int64
				for _, l := range o.Items {
					if l.State == "inStore" && l.Stop != nil {
						brno = append(brno, l.ID)
					}
				}
				if len(brno) > 0 {
					w.ok(w.HireTrucks(ctx, w.ours, brno, sim.Money(len(brno))*o.Hire.Beside.Price, next()))
				}
			}
			for _, c := range v.Carriers {
				if x := c.Last; x != nil && last[c.ID] != x.At {
					last[c.ID] = x.At
					if x.Why != nil {
						s.stayed++
					}
				}
				if c.Trip != nil || c.Stop == nil {
					if c.Trip != nil && c.Trip.Hold != nil {
						s.held++
					}
					continue
				}
				m := v.Models[slices.IndexFunc(v.Models, func(m LineModel) bool { return m.ID == c.Model })]
				var loads []int64
				tonnes, most := 0.0, m.MaxTonnes
				if v.Water != nil {
					most = min(v.Water.Today.Most[c.Model], v.Water.Next[0].Most[c.Model])
				}
				if m.Air != nil {
					way, reserve := sim.Plane.With(c.Model).Air.Fuel(float64(v.Meters), 124_000, 1)
					most = m.MaxTonnes - m.Air.EmptyTonnes - float64(way+reserve)/1000*1.05
				}
				// What a load leaves after both of its trucks.
				net := func(o LineOrderView) sim.Money {
					return o.Pay/sim.Money(o.Loads) - o.Hire.First.Price - o.Hire.Last.Price
				}
				offers := slices.DeleteFunc(slices.Clone(v.Offers), func(o LineOrderView) bool { return o.From != *c.Stop })
				if thinks {
					slices.SortStableFunc(offers, func(a, b LineOrderView) int { return int(net(b) - net(a)) })
					var brings sim.Money
					n, heavy := 0, 0.0
					for _, o := range append(slices.Clone(offers), v.Orders...) {
						count := o.Loads
						if o.State == "taken" {
							count = len(ids(o, "inStore"))
						}
						more := float64(count) * (o.Tonnes + m.EmptyTonnes)
						if o.From != *c.Stop || n+count > m.MaxLoads || heavy+more > most {
							continue
						}
						n, heavy, brings = n+count, heavy+more, brings+net(o)*sim.Money(count)
					}
					var ask CarrierOrder
					if len(v.Departures) > 0 {
						ask.DepartsAt = &v.Departures[0]
					}
					if v.Alternate != nil && *c.Stop == v.Alternate.ID {
						ask.To = v.Stops[1].ID
					}
					empty, err := w.QuoteCarrier(ctx, w.ours, c.ID, ask)
					w.ok(err)
					kind := w.Game.lines[slices.IndexFunc(w.Game.lines, func(l line) bool { return l.id == v.ID })].kind
					costs := empty.Cost + kind.Cost(v.Meters, n) - kind.Cost(v.Meters, 0)
					if since[c.ID].IsZero() {
						since[c.ID] = w.clock.now()
					}
					waits := brings < costs && w.clock.now().Sub(since[c.ID]) < w.Game.clock.Real(24*time.Hour)
					if who == "middle" {
						waits = n*2 < m.MaxLoads && heavy*2 < most
					}
					if v.Alternate != nil && *c.Stop == v.Alternate.ID {
						waits = false // no orders ever come there
					}
					if waits {
						by[v.ID].waited++
						continue
					}
				}
				for _, o := range offers {
					more := float64(o.Loads) * (o.Tonnes + m.EmptyTonnes)
					if o.From != *c.Stop || len(loads)+o.Loads > m.MaxLoads || tonnes+more > most {
						continue
					}
					w.ok(w.TakeLineOrder(ctx, w.ours, o.ID, next()))
					mine := w.lineOf(v.ID, w.ours).Orders
					x := mine[slices.IndexFunc(mine, func(x LineOrderView) bool { return x.ID == o.ID })]
					got := ids(x, "atCustomer")
					w.ok(w.HireTrucks(ctx, w.ours, got, sim.Money(len(got))*x.Hire.First.Price, next()))
					loads, tonnes = append(loads, got...), tonnes+more
				}
				// Loads that could not leave the last time go first.
				for _, o := range v.Orders {
					if waiting := ids(o, "inStore"); o.From == *c.Stop && len(loads)+len(waiting) <= m.MaxLoads && tonnes+float64(len(waiting))*(o.Tonnes+m.EmptyTonnes) <= most {
						loads, tonnes = append(loads, waiting...), tonnes+float64(len(waiting))*(o.Tonnes+m.EmptyTonnes)
					}
				}
				order := CarrierOrder{Loads: loads}
				if v.Alternate != nil && *c.Stop == v.Alternate.ID {
					order.To = v.Stops[1].ID
				}
				var p CarrierPlan
				for _, at := range append(slices.Clone(v.Departures), 0) {
					if order.DepartsAt = nil; at > 0 {
						order.DepartsAt = &at
					} else if v.ID == "rail" {
						break
					}
					if p, err = w.QuoteCarrier(ctx, w.ours, c.ID, order); err != nil || p.Why == nil {
						break
					}
				}
				w.ok(err)
				if p.Why != nil {
					refused[*p.Why]++
					if len(refused) > 60 {
						t.Fatalf("too many reasons: %v", refused)
					}
					continue
				}
				if p.Way.Slower != nil {
					s.slower++
				}
				if p.Water != nil && p.Water.Start.Cm > sim.DresdenMagdeburg.Stream.FloodCm { // on the day when it leaves
					t.Errorf("it leaves in a flood with %d cm", p.Water.Start.Cm)
				}
				_, err := w.PlanCarrierTrip(ctx, w.ours, c.ID, order, p.Cost, next())
				w.ok(err)
				s.trips++
				for _, x := range p.Wagons {
					used[x.Kind], rented[x.Kind] = used[x.Kind]+x.Own, rented[x.Kind]+x.Rented
				}
				delete(since, c.ID)
				by[v.ID].trips++
				by[v.ID].most += most
				if by[v.ID].loads += len(loads); len(loads) == 0 {
					by[v.ID].empty++
				}
			}
		}
		before := w.cash()
		// In steps, so that everything happens near its time.
		for i := range 10 {
			lucks.at(100 + step*10 + i)
			w.clock.advance(look / 10)
			w.events()
		}
		s.brings += w.cash() - before
		if step%40 == 0 {
			w.wantLinesFit(ctx)
			w.wantCrewFits(ctx)
			if t.Failed() {
				t.Fatalf("on %+v", date)
			}
		}
	}
	for _, see := range seen {
		see(w, -1)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
	for _, s := range sim.Seasons {
		x := of[s]
		t.Logf("%s: %d trips, %d never left or ended elsewhere, %d looks at one that waits, %d planned slower by fog or ice. The water was between %d and %d cm", s, x.trips, x.stayed, x.held, x.slower, x.lowest, x.highest)
		if x.trips < 40 && !thinks && os.Getenv("LINE_LOOKS")+os.Getenv("LINE_ONLY") == "" {
			t.Errorf("only %d trips in %s", x.trips, s)
		}
	}
	days := float64(sim.GameYear) / float64(sim.DefaultSpeed*24*time.Hour)
	for _, id := range []string{"rail", "air", "river"} {
		rows, err := w.db.Query(ctx, `SELECT m.kind || ' ' || (sum(e.amount) / 100)::bigint AS text, sum(e.amount)::bigint FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' LEFT JOIN carrier c ON c.id = m.carrier_id LEFT JOIN line_order o ON o.id = m.line_order
			WHERE m.company_id = $1 AND coalesce(c.line, o.line) = $2 AND m.kind <> 'carrier' GROUP BY m.kind ORDER BY m.kind`, w.ours, id)
		w.ok(err)
		var text string
		var one, all int64
		var texts []string
		_, err = pgx.ForEachRow(rows, []any{&text, &one}, func() error { texts, all = append(texts, text), all+one; return nil })
		w.ok(err)
		var late, done int
		w.scan(&late, `SELECT count(*) FROM line_order WHERE company_id = $1 AND line = $2 AND state = 'done' AND paid < pay`, w.ours, id)
		w.scan(&done, `SELECT count(*) FROM line_order WHERE company_id = $1 AND line = $2 AND state = 'done'`, w.ours, id)
		x := by[id]
		var each, tonnes, first, last float64
		w.ok(w.db.QueryRow(ctx, `SELECT coalesce(avg(pay / loads), 0) / 100, coalesce(avg(tonnes), 0), coalesce(avg(first_meters), 0) / 1000, coalesce(avg(last_meters), 0) / 1000 FROM line_order WHERE company_id = $1 AND line = $2`, w.ours, id).Scan(&each, &tonnes, &first, &last))
		t.Logf("%s %s: EUR %.0f in a real day, %.1f trips a day with %.1f loads, %d of them empty, %d looks without leaving, %d of %d orders late, a load pays %.0f and has %.2f t, %.0f and %.0f km by truck, and it can take %.0f t. In EUR: %s",
			who+" "+size, id, float64(all)/100/days, float64(x.trips)/days, float64(x.loads)/float64(max(x.trips, 1)), x.empty, x.waited, late, done, each, tonnes, first, last, x.most/float64(max(x.trips, 1)), strings.Join(texts, ", "))
	}
	t.Logf("%s wagons: own ones have made %v trips, and rented ones %v", who, used, rented)
	t.Logf("why a trip was not possible: %v", refused)
	t.Logf("in the end, the company has EUR %.2f, and the seed was %d", float64(w.cash())/100, seed)
}

func (w *world) customerIDs(l line, stop string) (list []string) {
	for _, p := range w.customersNear(l, stop) {
		list = append(list, p.ID)
	}
	return list
}

// realRoads gives all roads between the stops and their customers about the length that they really have:
// a quarter more than a straight line. The usual test world has only two lengths, 14 km and 650 km.
func (w *world) realRoads() {
	w.t.Helper()
	for _, l := range w.Game.lines {
		class := roadClass[l.kind.Vehicle.ID]
		for _, stop := range l.stops {
			at := w.placeOf(stop)
			for _, p := range w.customersNear(l, stop) {
				meters := 2_000 + int64(1.25*straight([2]float64{at.Lon, at.Lat}, [2]float64{p.Lon, p.Lat}))
				lasts := (time.Duration(float64(meters) / 60_000 * float64(time.Hour))).Milliseconds()
				for _, x := range [][2]string{{p.ID, stop}, {stop, p.ID}} {
					w.exec(`WITH u AS (UPDATE route_cache SET meters = $5, drive_ms = $6 WHERE from_place = $3 AND to_place = $4 AND vehicle_class = $7 RETURNING 1)
						INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points) SELECT $1, $2, $3, $4, $7, $5, $6, '[]' WHERE NOT EXISTS (SELECT FROM u)`,
						w.atlas.cityOf(x[0]), w.atlas.cityOf(x[1]), x[0], x[1], meters, lasts, class)
				}
			}
		}
	}
}
