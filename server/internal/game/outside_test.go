package game

import (
	"fmt"
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

const realDay = 6 * time.Hour // one game day

// due handles everything that is due, and no event may fail.
func (w *world) due() {
	w.t.Helper()
	if err := w.processDue(); err != nil {
		w.t.Fatal(err)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		w.t.Fatalf("%d events failed", n)
	}
}

// goTo waits for the first moment of a game day, counted from 0.
func (w *world) goTo(day int) {
	w.t.Helper()
	w.clock.advance(w.Game.clock.DayStart(day).Sub(w.clock.now()))
	w.due()
}

func (w *world) outside() Outside {
	w.t.Helper()
	o, err := w.Outside(w.t.Context(), w.ours)
	if err != nil {
		w.t.Fatal(err)
	}
	return o
}

// allWeather returns everything that is stored about the weather.
func (w *world) allWeather() (all []string) {
	w.t.Helper()
	rows, err := w.db.Query(w.t.Context(), `SELECT w::text FROM weather w ORDER BY region, day`)
	if err == nil {
		all, err = pgx.CollectRows(rows, pgx.RowTo[string])
	}
	if err != nil {
		w.t.Fatal(err)
	}
	return all
}

func TestEveryCityHasOneRegion(t *testing.T) {
	seen := map[string]int{}
	for _, r := range Regions {
		if !slices.IsSorted(r.Cities) || r.Name == "" || r.climate.Wind == 0 || r.climate.Swing == 0 {
			t.Errorf("region %+v", r)
		}
		for _, c := range r.Cities {
			seen[c]++
		}
	}
	for _, c := range StartCities {
		if seen[c.ID] != 1 {
			t.Errorf("%s is in %d regions, want 1", c.Name, seen[c.ID])
		}
		delete(seen, c.ID)
	}
	if len(seen) > 0 {
		t.Errorf("unknown cities: %v", seen)
	}
}

func TestOutsideShowsTheDateAndAForecast(t *testing.T) {
	w := newWholeWorld(t)
	epoch := w.clock.now() // at 12:00, so that the first day has only three real hours
	for _, tc := range []struct {
		day                       int
		date                      sim.Date
		nextSeason                int
		christmas                 bool
		tomorrow, later           sim.Season
		tomorrowsDate, latersDate int
	}{
		{0, sim.Date{Year: 1, Season: sim.Spring, Day: 1}, 28, false, sim.Spring, sim.Spring, 2, 3},
		{1, sim.Date{Year: 1, Season: sim.Spring, Day: 2}, 28, false, sim.Spring, sim.Spring, 3, 4},
		{26, sim.Date{Year: 1, Season: sim.Spring, Day: 27}, 28, false, sim.Spring, sim.Summer, 28, 1},
		{27, sim.Date{Year: 1, Season: sim.Spring, Day: 28}, 28, false, sim.Summer, sim.Summer, 1, 2},
		{86, sim.Date{Year: 1, Season: sim.Winter, Day: 3}, 112, true, sim.Winter, sim.Winter, 4, 5},
		{112, sim.Date{Year: 2, Season: sim.Spring, Day: 1}, 140, false, sim.Spring, sim.Spring, 2, 3},
	} {
		if tc.day > 0 {
			w.goTo(tc.day)
		}
		o := w.outside()
		midnight := epoch.Add(3 * time.Hour)
		if o.Year != tc.date.Year || o.Season != tc.date.Season || o.Day != tc.date.Day || o.DaysInSeason != 28 || o.IsChristmas != tc.christmas ||
			o.NextDayAt != midnight.Add(time.Duration(tc.day)*realDay).UnixMilli() || o.NextSeasonAt != midnight.Add(time.Duration(tc.nextSeason-1)*realDay).UnixMilli() ||
			!slices.Equal(o.Wanted, tc.date.Season.Wanted()) {
			t.Errorf("day %d: %+v", tc.day, o)
		}
		if len(o.Regions) != len(Regions) {
			t.Fatalf("%d regions", len(o.Regions))
		}
		for i, r := range o.Regions {
			if r.ID != Regions[i].ID || len(r.Forecast) != 2 {
				t.Fatalf("region = %+v", r)
			}
			// The forecast is what the server has written down as one, and never
			// the weather itself.
			var real sim.Weather
			tomorrow, later := Forecast{Day: tc.tomorrowsDate, Season: tc.tomorrow, IsSure: true}, Forecast{Day: tc.latersDate, Season: tc.later}
			for _, q := range []struct {
				sql  string
				day  int
				into []any
			}{
				{`SELECT kind, temperature, snow, snowfall, rain, fog FROM weather WHERE region = $1 AND day = $2`, tc.day, []any{&real.Sky, &real.Temperature, &real.Snow, &real.Snowfall, &real.Rain, &real.Fog}},
				{`SELECT late_kind, late_temperature FROM weather WHERE region = $1 AND day = $2`, tc.day + 1, []any{&tomorrow.Kind, &tomorrow.Temperature}},
				{`SELECT early_kind, early_temperature FROM weather WHERE region = $1 AND day = $2`, tc.day + 2, []any{&later.Kind, &later.Temperature}},
			} {
				if err := w.db.QueryRow(t.Context(), q.sql, r.ID, q.day).Scan(q.into...); err != nil {
					t.Fatal(err)
				}
			}
			if r.Today != real || r.Forecast[0] != tomorrow || r.Forecast[1] != later {
				t.Errorf("day %d in %s: %+v, want %+v and the forecasts %+v and %+v", tc.day, r.Name, r, real, tomorrow, later)
			}
		}
	}
}

func TestWeatherIsDealtOnce(t *testing.T) {
	w := newWholeWorld(t)
	if n := w.count(`SELECT count(*) FROM weather`); n != 4*len(Regions) {
		t.Errorf("%d rows for the first day, want today and the next three days", n)
	}
	before := w.allWeather()
	w.start(w.db) // a restart changes nothing, and neither does a day that begins twice
	for range 2 {
		if err := w.startDays(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	if after := w.allWeather(); !slices.Equal(after, before) {
		t.Errorf("weather = %v, want %v", after, before)
	}
	for day := 1; day <= 10; day++ {
		w.goTo(day)
		now := w.allWeather()
		for _, row := range before {
			if !slices.Contains(now, row) {
				t.Fatalf("on day %d, the weather has changed: %s is gone", day, row)
			}
		}
		before = now
		if n := w.count(`SELECT count(*) FROM game_event WHERE kind = 'new_day' AND done_at IS NULL`); n != 1 {
			t.Fatalf("%d times is the next day waiting, want once", n)
		}
	}
	if n := w.count(`SELECT count(*) FROM weather`); n != 14*len(Regions) {
		t.Errorf("%d rows after ten days", n)
	}
}

// The server was off for months. It does the work of one day, and the weather
// fits the season.
func TestDaysAfterALongDowntime(t *testing.T) {
	w := newWholeWorld(t)
	w.due()
	events := w.count(`SELECT count(*) FROM game_event`)
	w.clock.advance(w.Game.clock.DayStart(5*28 + 14).Add(time.Hour).Sub(w.clock.now())) // in summer of the second year
	w.start(w.db)
	w.due()
	if n := w.count(`SELECT count(*) FROM game_event`) - events; n > len(StartCities)+2 {
		t.Errorf("%d new timed events", n)
	}
	if n := w.count(`SELECT count(*) FROM weather`); n != 2*4*len(Regions) {
		t.Errorf("%d rows, want only those of the first and the last days", n)
	}
	if o := w.outside(); o.Year != 2 || o.Season != sim.Summer || o.Day != 15 || slices.ContainsFunc(o.Regions, func(r RegionWeather) bool { return r.Today.Temperature < 7 || r.Today.Snow > 0 }) {
		t.Errorf("outside = %+v", o)
	}
	if n := w.count(`SELECT count(*) FROM world_event`); n != 1 {
		t.Errorf("%d decisions about droughts, want one for this summer", n)
	}

	// The computer has slept, and a page asks before the server has noticed.
	w.clock.advance(100 * realDay)
	o := w.outside()
	for _, r := range o.Regions {
		if r.Today.Sky == "" || len(r.Forecast) != 2 {
			t.Errorf("region = %+v", r)
		}
	}
	if again := w.outside(); !reflect.DeepEqual(again, o) {
		t.Errorf("the page sees %+v and then %+v", o, again)
	}
	w.due()
	if again := w.outside(); !reflect.DeepEqual(again.Regions, o.Regions) {
		t.Errorf("the page sees %+v and then %+v", o.Regions, again.Regions)
	}
}

// Two servers begin the same day at the same time, for example during an update.
func TestTwoServersAgreeAboutTheWeather(t *testing.T) {
	w := newWholeWorld(t)
	w.clock.advance(20 * realDay)
	other, err := New(t.Context(), w.db, w.router, Config{Now: w.clock.now})
	if err != nil {
		t.Fatal(err)
	}
	failed := make(chan error, 8)
	for i := range cap(failed) {
		g := []*Game{w.Game, other}[i%2]
		go func() { failed <- g.startDays(t.Context()) }()
	}
	for range cap(failed) {
		if err := <-failed; err != nil {
			t.Error(err)
		}
	}
	if n := w.count(`SELECT count(*) FROM weather WHERE day >= 20`); n != 4*len(Regions) {
		t.Errorf("%d rows", n)
	}
}

func TestSeasonsBringTheirCargo(t *testing.T) {
	w := newWholeWorld(t)
	w.due()
	autumn := w.Game.clock.DayStart(56)
	w.clock.advance(autumn.Sub(w.clock.now()))
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	w.due()
	inSeason := func(season sim.Season) {
		t.Helper()
		for _, c := range sim.SeasonalCargoes {
			n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE cargo = '%s' AND company_id IS NULL AND expires_at > '%s'`, c.ID, w.clock.now().Format(time.RFC3339Nano)))
			if wanted := slices.Contains(season.Wanted(), c.ID); !wanted && n > 0 {
				t.Errorf("in %s, there are %d loads of %s", season, n, c.ID)
			}
		}
	}
	inSeason(sim.Autumn)

	// A load that was offered in one season can be taken in the next one.
	w.clock.advance(28*realDay - time.Hour)
	old := w.offer("prague", "hamburg", 1_000*sim.Euro, day, 5*day)
	w.exec(`UPDATE freight SET cargo = 'potatoes' WHERE id = $1`, old)
	w.clock.advance(2 * time.Hour)
	w.due()
	if o := w.outside(); o.Season != sim.Winter {
		t.Fatalf("outside = %+v", o)
	}
	if q := w.quote(Order{TruckID: 1, FreightID: old}); q.Income != 1_000*sim.Euro {
		t.Errorf("quote = %+v", q)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: old}, keyA); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	w.wantIn("hamburg")
	if done := w.finished(); len(done) != 1 || *done[0].Cargo != "potatoes" || done[0].Income != 1_000*sim.Euro {
		t.Errorf("trips = %+v", done)
	}

	// Later in winter, only the cargo of winter is left.
	w.clock.advance(5 * realDay)
	w.due()
	inSeason(sim.Winter)
	w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
	salt := 0
	for range 20 {
		w.clock.advance(realDay)
		w.exec(`DELETE FROM freight WHERE company_id IS NULL`)
		w.exec(`UPDATE game_event SET run_at = $1 WHERE kind = 'market_tick' AND done_at IS NULL`, w.clock.now())
		w.due()
		salt += w.count(`SELECT count(*) FROM freight WHERE cargo IN ('salt', 'heating_material')`)
		if w.outside().Season != sim.Winter {
			break
		}
	}
	if salt < 20 {
		t.Errorf("only %d loads of salt and heating material in the whole winter", salt)
	}
}

// The other tests do not depend on it, but a new world must be complete before
// the first event runs.
func TestANewWorldHasWeatherAtOnce(t *testing.T) {
	t.Parallel()
	w := &world{t: t, clock: &fakeClock{t: time.Date(2026, 12, 27, 23, 59, 59, 999e6, time.UTC)}}
	w.start(testdb.New(t))
	o := w.outside()
	if o.Day != 1 || o.NextDayAt != w.clock.now().Add(time.Millisecond).UnixMilli() || o.Regions[0].Today.Sky == "" || o.Events == nil || len(o.Events) != 0 {
		t.Errorf("outside = %+v", o)
	}
	w.clock.advance(time.Millisecond)
	if o := w.outside(); o.Day != 2 || len(o.Regions[0].Forecast) != 2 {
		t.Errorf("outside = %+v before the event of the new day has run", o)
	}
}

// The winds of a day follow from two numbers that are the same for everybody on the whole map. They are another thing
// than the weather, so they say nothing about it.
func TestLuckOfTheWind(t *testing.T) {
	w := newWorld(t)
	see := func(g *Game) []sim.AirLuck {
		t.Helper()
		o, err := g.Outside(t.Context(), w.ours)
		must(t, err)
		if len(o.AirLuck) != 1+forecastDays {
			t.Fatalf("luck for %d days", len(o.AirLuck))
		}
		return o.AirLuck
	}
	today := see(w.Game)
	w.exec(`UPDATE weather SET kind = 'storm', early_kind = 'storm', late_kind = 'storm'`)
	other, err := New(t.Context(), w.db, w.router, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	if again := see(other); !slices.Equal(again, today) {
		t.Errorf("another server, and another weather: %v, want %v", again, today)
	}
	w.clock.advance(w.Game.clock.Real(24 * time.Hour))
	w.events()
	if tomorrow := see(w.Game); !slices.Equal(tomorrow[:forecastDays], today[1:]) {
		t.Errorf("a day later: %v, and it was %v", tomorrow, today)
	}
	// They are anywhere between 0 and 1, and each day has its own.
	var sum [2]float64
	seen := map[sim.AirLuck]bool{}
	const days = 2_000
	for day := range days {
		l := w.airLuck(day)
		for i := range l {
			if sum[i] += l[i]; l[i] < 0 || l[i] >= 1 {
				t.Fatalf("day %d has %v", day, l)
			}
		}
		seen[l] = true
	}
	if a, b := sum[0]/days, sum[1]/days; a < 0.47 || a > 0.53 || b < 0.47 || b > 0.53 || len(seen) < days-3 {
		t.Errorf("on average %v and %v, and %d different days", a, b, len(seen))
	}
}
