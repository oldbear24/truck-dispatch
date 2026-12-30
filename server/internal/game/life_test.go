package game

import (
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) life(company, truck int64) Life {
	w.t.Helper()
	v, err := w.Life(w.t.Context(), company, truck)
	must(w.t, err)
	return v
}

// wantDiaries compares what is stored of every vehicle with what its trips say.
func (w *world) wantDiaries() {
	w.t.Helper()
	rows, err := w.db.Query(w.t.Context(), `SELECT id, company_id, badge_at, countries FROM truck ORDER BY id`)
	must(w.t, err)
	type stored struct {
		id, company int64
		badge       *time.Time
		countries   []string
	}
	var list []stored
	for rows.Next() {
		var s stored
		must(w.t, rows.Scan(&s.id, &s.company, &s.badge, &s.countries))
		list = append(list, s)
	}
	must(w.t, rows.Err())
	for _, s := range list {
		v := w.life(s.company, s.id)
		var driven, onRoad int64 // those that the player has stopped can have been in no city
		w.scan(&onRoad, `SELECT count(*) FROM trip WHERE truck_id = $1 AND stopped IS NOT NULL`, s.id)
		w.scan(&driven, lifeTrips+`SELECT coalesce(max(so_far), 0) FROM t`, s.id)
		var countries []string
		trips := 0
		for _, c := range v.Countries {
			countries = append(countries, c.Where)
		}
		for _, c := range v.Cities {
			trips += c.Trips
		}
		if v.Meters != driven || !slices.Equal(s.countries, countries) || trips < v.Trips-int(onRoad) || trips > 2*v.Trips {
			w.t.Errorf("vehicle %d has driven %d m, and its trips %d. Countries: %v and %v. %d trips, and %d in its cities", s.id, v.Meters, driven, s.countries, countries, v.Trips, trips)
		}
		if n := len(v.Badges); (n > 0) != (s.badge != nil) || n > 0 && (v.Badges[n-1].At != s.badge.UnixMilli() || v.Badges[n-1].Km != sim.BadgeFor(v.Meters)) || n == 0 && sim.BadgeFor(v.Meters) != 0 {
			w.t.Errorf("vehicle %d with %d m has the badges %+v, and the last one at %v", s.id, v.Meters, v.Badges, s.badge)
		}
	}
}

func TestDiary(t *testing.T) {
	w := newWorld(t)
	w.earn(100_000 * sim.Euro)
	began := w.clock.now().UnixMilli()
	if v := w.life(w.ours, 1); v.Trips != 0 || v.First != nil || v.Longest != nil || v.BestMonth != nil || len(v.Countries)+len(v.Cities)+len(v.Badges) != 0 || v.Countries == nil || v.Badges == nil ||
		*v.NextBadge != (NextBadge{10_000, 10_000}) || v.Name != "Božena" || v.Plate == nil || v.GoneAt != nil || !v.IsInherited {
		t.Errorf("before the first trip = %+v", v)
	}
	w.visit("berlin")
	first := w.finished()[0]
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer("berlin", "kiel", 1_500*sim.Euro, day, 10*day)}, key(1)))
	w.breakDownNow(2*time.Hour, "belt")
	for w.truck().Trip != nil {
		w.arrive()
	}
	w.visit("prague")
	trips := w.finished()
	v := w.life(w.ours, 1)
	var income, profit sim.Money
	var meters int64
	for _, r := range trips {
		income, profit, meters = income+r.Income, profit+r.Profit, meters+r.Meters
	}
	if v.Trips != 3 || v.Meters != meters || v.Income != income || v.Income == 0 || v.Profit != profit || v.Since != began || v.Breakdowns != 1 {
		t.Errorf("diary = %+v, want %d m, %d and %d cents, 1 breakdown", v, meters, income, profit)
	}
	if f := v.First; f.ID != first.ID || f.From != "prague" || f.To != "berlin" || f.Cargo != nil || f.Meters != first.Meters || f.ArrivedAt != first.ArrivedAt {
		t.Errorf("first trip = %+v", f)
	}
	if l := v.Longest; l.Meters != slices.MaxFunc(trips, func(a, b TripSummary) int { return int(a.Meters - b.Meters) }).Meters {
		t.Errorf("longest trip = %+v", l)
	}
	if m := v.BestMonth; m.Day != 0 || m.Profit != profit || m.Trips != 3 {
		t.Errorf("best month = %+v", m)
	}
	where := func(list []Visits) (names []string, trips []int) {
		for _, x := range list {
			names, trips = append(names, x.Where), append(trips, x.Trips)
		}
		return names, trips
	}
	if names, n := where(v.Countries); !slices.Equal(names, []string{"CZ", "DE"}) || !slices.Equal(n, []int{2, 3}) {
		t.Errorf("countries = %v %v", names, n)
	}
	if names, n := where(v.Cities); !slices.Equal(names, []string{"prague", "berlin", "kiel"}) || !slices.Equal(n, []int{2, 2, 2}) {
		t.Errorf("cities = %v %v", names, n)
	}
	for name, err := range map[string]error{
		"diary": func() error { _, err := w.Life(t.Context(), w.rival, 1); return err }(),
		"flags": w.ShowFlags(t.Context(), w.rival, 1, true),
	} {
		if !errors.Is(err, ErrNotFound) {
			t.Errorf("the %s of somebody else: %v", name, err)
		}
	}

	// A badge comes with the trip that reaches it, and everybody can see it. The flags
	// are only there if the player wants them.
	if k := w.asRival(); k.Badge != nil || k.Flags == nil || len(k.Flags) != 0 {
		t.Errorf("a rival sees the badge %+v and the flags %v", k.Badge, k.Flags)
	}
	w.wantDiaries()
	must(t, w.ShowFlags(t.Context(), w.ours, 1, true))
	for w.life(w.ours, 1).Meters < 10_000_000 {
		w.visit([]string{"prague", "berlin"}[w.life(w.ours, 1).Trips%2]) // it stands in Prague after three trips
	}
	last := w.finished()[0]
	if k := w.asRival(); k.Badge == nil || *k.Badge != (Badge{10_000, last.ArrivedAt}) || !slices.Equal(k.Flags, []string{"CZ", "DE"}) || k.Own != nil {
		t.Errorf("a rival sees the badge %+v and the flags %v", k.Badge, k.Flags)
	}
	if v := w.life(w.ours, 1); len(v.Badges) != 1 || v.Badges[0] != (Badge{10_000, last.ArrivedAt}) || v.NextBadge.Km != 50_000 || v.NextBadge.KmLeft != 50_000-v.Meters/1000 || !v.ShowsFlags {
		t.Errorf("diary = %+v", v)
	}
	w.wantDiaries()
	must(t, w.ShowFlags(t.Context(), w.ours, 1, false))
	if k := w.asRival(); len(k.Flags) != 0 {
		t.Errorf("flags = %v after the player has taken them away", k.Flags)
	}
}

func TestVehiclesThatYouHad(t *testing.T) {
	w := newWorld(t)
	w.earn(200_000 * sim.Euro)
	if list, err := w.OldVehicles(t.Context(), w.ours); err != nil || list == nil || len(list) != 0 {
		t.Fatalf("old vehicles = %v, %v", list, err)
	}
	leased, bought := w.acquire("lease", "regional", 1), w.acquire("buy", "regional", 2)
	plate := w.view(bought).Plate.Text
	must(t, w.Return(t.Context(), w.ours, leased, key(3)))
	w.clock.advance(time.Hour)
	before := w.cash()
	must(t, w.Sell(t.Context(), w.ours, bought, key(4)))
	list, err := w.OldVehicles(t.Context(), w.ours)
	if must(t, err); len(list) != 2 || list[0].ID != bought || *list[0].SoldFor != w.cash()-before || *list[0].GoneAt != w.clock.now().UnixMilli() || list[0].Plate.Text != plate || list[1].ID != leased || list[1].SoldFor != nil {
		t.Errorf("old vehicles = %+v", list)
	}
	if v := w.life(w.ours, bought); v.OldVehicle.Name != list[0].Name || *v.GoneAt != *list[0].GoneAt || *v.SoldFor != *list[0].SoldFor {
		t.Errorf("diary = %+v", v)
	}
	if err := w.ShowFlags(t.Context(), w.ours, bought, true); !errors.Is(err, ErrNotFound) {
		t.Errorf("flags on a vehicle that is sold: %v", err)
	}
	if list, err := w.OldVehicles(t.Context(), w.rival); err != nil || len(list) != 0 {
		t.Errorf("a rival sees %+v, %v", list, err)
	}
}
