package game

import (
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Each stop has one host for a kind, and all lines from before are the host of their own ones. A port with trains and
// ships has two of them, because a track is no berth.
func TestHostsOfStops(t *testing.T) {
	type place struct{ kind, stop string }
	hosts := map[place]string{}
	for i, l := range allLines {
		for _, stop := range l.allStops() {
			here := place{l.kind.ID, stop}
			host := allLines[hostOf(l, stop)]
			if other, ok := hosts[here]; ok && other != host.id || host.kind.ID != l.kind.ID || hostOf(host, stop) > i {
				t.Errorf("%s has %s as its host on %s, and %s on another line", stop, host.id, l.id, other)
			}
			hosts[here] = host.id
			if i < 6 && host.id != l.id {
				t.Errorf("%s has another host than before", stop)
			}
			if l.kind.Air == nil {
				continue
			}
			ours, theirs := l.runways(stop), host.runways(stop)
			if len(ours) != len(theirs) || len(ours) == 0 {
				t.Errorf("%s has %d runways on %s, and %d on %s", stop, len(ours), l.id, len(theirs), host.id)
			}
			for k := range min(len(ours), len(theirs)) {
				if a, b := ours[k], theirs[k]; a.Name != b.Name || a.IsUsual != b.IsUsual {
					t.Errorf("%s: %s is %s on %s, and %s is %s on %s", stop, a.ID, a.Name, l.id, b.ID, b.Name, host.id)
				}
			}
		}
	}
	boat, plane, train, ship := sim.Boat.ID, sim.Plane.ID, sim.Train.ID, sim.Ship.ID
	if hosts[place{boat, "magdeburg-hansehafen"}] != "river" || hosts[place{plane, "leipzig-airport"}] != "air-2" || hosts[place{plane, "prague-airport"}] != "air" ||
		hosts[place{train, vuosaari}] != "rail-4" || hosts[place{ship, vuosaari}] != "sea-1" {
		t.Errorf("hosts = %v", hosts)
	}
}

func newLinesThatShare(t *testing.T) *world {
	t.Helper()
	w := withCompanies(begin(t, citiesOfAllLines))
	w.quiet()
	w.ok(w.openLines(t.Context(), LinesOn))
	w.vanRoads()
	w.gift(w.ours, 2_000_000*sim.Euro)
	w.fairSky()
	w.events()
	return w
}

func (w *world) theLine(id string) line {
	w.t.Helper()
	l, err := w.line(id)
	w.ok(err)
	return l
}

// Whoever looks at an airport from two lines sees the same other planes there, and a runway that is closed is closed
// for both.
func TestTwoLinesAtOneAirport(t *testing.T) {
	w := newLinesThatShare(t)
	ctx := t.Context()
	first := int64(w.Game.clock.Moment(w.clock.now())/sim.Moment(time.Hour)) + 1
	for _, x := range [][3]string{{"air-2", "air-3", "leipzig-airport"}, {"air", "air-3", "prague-airport"}} {
		host, other, planes := w.theLine(x[0]), w.theLine(x[1]), 0
		for hour := first; hour < first+24; hour++ {
			a, b := w.planesIn(host, x[2], hour), w.planesIn(other, x[2], hour)
			if planes += len(a); asJSON(a) != asJSON(b) {
				t.Fatalf("%s at %d: %s sees %s, and %s sees %s", x[2], hour, x[0], asJSON(a), x[1], asJSON(b))
			}
		}
		if planes == 0 {
			t.Errorf("nobody is at %s", x[2])
		}
	}

	// One closure for both.
	w.exec(`DELETE FROM runway_closure`)
	from := w.tomorrowAt(6)
	w.closes("leipzig-airport", runwaysAt("leipzig-airport")[0].ID, sim.Maintenance, w.clock.now(), from, 6*time.Hour)
	closed, err := w.readRunways(ctx, w.db)
	w.ok(err)
	for _, id := range []string{"air-2", "air-3"} {
		l := w.theLine(id)
		usual, second := l.runways("leipzig-airport")[0], l.runways("leipzig-airport")[1]
		if got, ok := closed.uses(l, "leipzig-airport", from.Add(time.Minute), from); !ok || got.ID != second.ID || got.Line != id {
			t.Errorf("%s uses %+v, want %s", id, got, second.ID)
		}
		if v := closed.view(l, func(closedRunway) bool { return true }); len(v) != 1 || v[0].Runway != usual.ID || !v[0].IsUsual || v[0].Name != usual.Name {
			t.Errorf("%s shows %+v", id, v)
		}
	}

	// Nobody closes a runway twice, and it is the same as in a world without the other line.
	plans := func() string {
		t.Helper()
		w.exec(`DELETE FROM runway_closure`)
		for day := range 40 {
			w.ok(pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error { return w.planRunways(ctx, tx, w.Game.clock.Day(w.clock.now())+day) }))
		}
		var list string
		w.scan(&list, `SELECT coalesce(string_agg(stop || ' ' || runway || ' ' || kind || ' ' || starts_at || ' ' || ends_at, ', ' ORDER BY starts_at, stop), '') FROM runway_closure WHERE stop NOT LIKE 'bratislava%'`)
		return list
	}
	with, all := plans(), w.Game.lines
	w.Game.lines = slices.DeleteFunc(slices.Clone(all), func(l line) bool { return l.id == "air-3" })
	without := plans()
	w.Game.lines = all
	if with != without || with == "" {
		t.Errorf("the runways are closed %s, and without the other line %s", with, without)
	}
}

// Two own carriers of two lines never have the same place, and each line knows what the other one has.
func TestTwoLinesShareTheirSlots(t *testing.T) {
	w := newLinesThatShare(t)
	ctx := t.Context()
	at := w.Game.clock.Moment(w.tomorrowAt(3))
	for _, tc := range []struct {
		host, other, model, stop string
		slots                    []sim.Slot
	}{
		{"air-2", "air-3", "air_1", "leipzig-airport", append(sim.Runway.Slots("leipzig-airport", 1, at, sim.Runway.Cell), sim.Stand.Slots("leipzig-airport", 2, at, time.Hour)...)},
		{"river", "river-3", "river_1", magdeburg, sim.Berth.Slots(magdeburg, 2, at, 4*time.Hour)},
	} {
		for i, pair := range [][2]string{{tc.host, tc.other}, {tc.other, tc.host}} {
			of, sees := w.theLine(pair[0]), w.theLine(pair[1])
			id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: tc.model, How: "buy", Stop: of.stops[1], Line: of.id}, w.offerOf(tc.model).Price, key(10*len(pair[0])+i+len(tc.stop)*100))
			w.ok(err)
			var trip int64
			w.scan(&trip, `INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, meters, moved_ms, needs)
				VALUES ($1, $2, $3, 'planned', $4, 1000, 1000, $4, 1, 1, 1000, 1000, 1) RETURNING id`, id, of.stops[1], of.stops[0], w.tomorrowAt(3))
			keep := func(l line) error {
				return pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
					if err := lockTraffic(ctx, tx, l); err != nil {
						return err
					}
					return keepSlots(ctx, tx, l, trip, of.stops[1], tc.slots)
				})
			}
			w.ok(keep(of))
			if keep(sees) == nil {
				t.Errorf("%s gives away what %s has", sees.id, of.id)
			}
			for _, l := range []line{of, sees} {
				x, err := w.slotsOn(ctx, w.db, l, 0)
				w.ok(err)
				for _, s := range tc.slots {
					if who := x.who(s); who == nil || who.ID != playerID(trip) {
						t.Errorf("%s has %+v, and %s sees %+v", of.id, s, l.id, who)
					}
				}
			}
			if n := w.count(`SELECT count(*) FROM line_slot WHERE line <> '` + tc.host + `'`); n != 0 {
				t.Errorf("%d slots at %s do not count on its host", n, tc.stop)
			}
			w.exec(`DELETE FROM line_slot`)
			w.exec(`DELETE FROM carrier_trip`)
		}
	}
}

// The others at a shared quay are those of its host, and the other line brings none of its own there.
func TestOneQuayForTwoRivers(t *testing.T) {
	w := newLinesThatShare(t)
	calls := func(id string) (n int) {
		w.onRiver(w.theLine(id), func(r *sim.River) {
			for day := range 30 {
				for _, o := range r.On(day) {
					for _, s := range o.Slots {
						if space, stop, _ := s.Space(); space == sim.Berth && stop == magdeburg {
							n++
						}
					}
				}
			}
		})
		return n
	}
	if a, b := calls("river"), calls("river-3"); a == 0 || b != 0 {
		t.Errorf("the others of the Elbe call %d times in Magdeburg, and those of the lower Elbe %d times", a, b)
	}
	var s sim.Slot
	w.onRiver(w.theLine("river"), func(r *sim.River) {
		for day := 31; day < 37 && s.Place == ""; day++ {
			for _, o := range r.On(day) {
				for _, x := range o.Slots {
					if space, stop, _ := x.Space(); space == sim.Berth && stop == magdeburg {
						s = x
					}
				}
			}
		}
	})
	if a, b := w.otherAt(w.theLine("river"), s), w.otherAt(w.theLine("river-3"), s); a == nil || b == nil || a.ID != b.ID {
		t.Errorf("at %+v, one line sees %+v and the other one %+v", s, a, b)
	}
}

// Whoever buys a boat in a port of two lines says for which one. Without that, it is the one that had the port first, as
// for every page from before.
func TestBuyAtASharedStop(t *testing.T) {
	w := newLinesThatShare(t)
	ctx, price := t.Context(), w.offerOf("river_1").Price
	for i, tc := range []struct{ line, want string }{{"", "river"}, {"river", "river"}, {"river-3", "river-3"}} {
		id, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "river_1", How: "buy", Stop: magdeburg, Line: tc.line}, price, key(20+i))
		w.ok(err)
		var line string
		w.scan(&line, `SELECT line FROM carrier WHERE id = $1`, id)
		if line != tc.want {
			t.Errorf("with the line %q, the boat is on %s", tc.line, line)
		}
	}
	for _, line := range []string{"rail", "river-2", "river-9"} {
		if _, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "river_1", How: "buy", Stop: magdeburg, Line: line}, price, key(30)); err == nil {
			t.Errorf("a boat in Magdeburg for the line %s", line)
		}
	}
	if a, err := w.LandCatalogue(ctx, w.ours, "river-3", magdeburg); err != nil || len(a.Buildings) == 0 {
		t.Errorf("the land for the other line: %v, %v", a, err)
	}
	if _, err := w.LandCatalogue(ctx, w.ours, "river-2", magdeburg); err == nil {
		t.Error("land in Magdeburg for a line that does not go there")
	}
	// Land belongs to one of them, and everybody sees to which.
	for i, line := range []string{"river-3", "river"} {
		_, err := w.BuyLand(ctx, w.ours, line, magdeburg, sim.LandPrice, key(40+i))
		w.ok(err)
	}
	if list, err := w.LandMap(ctx); err != nil || len(list) != 2 || list[0].Line != "river-3" || list[1].Line != "river" || list[0].Stop != magdeburg || list[1].Stop != magdeburg {
		t.Errorf("the land on the map = %+v, %v", list, err)
	}
}
