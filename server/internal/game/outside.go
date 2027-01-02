package game

import (
	"context"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The time of the year, the weather and the events that concern everybody. The
// date follows from the game clock. What is stored about later days is secret:
// the real weather, whether a forecast is right, and events without a warning.
// It must not get into an answer, an error or the log.

// Region is a part of the map with its own weather.
type Region struct {
	ID     string   `json:"id"`
	Name   string   `json:"name"`
	Cities []string `json:"cities"`

	climate sim.Climate
}

// Regions are all of them. An id is stored with the weather.
var Regions = []Region{
	{"coast", "Baltic and North Sea coast", []string{"bremen", "gdansk", "hamburg", "kiel", "luebeck", "rostock", "stralsund", "szczecin"}, sim.Climate{Warmth: 0, Swing: 0.85, Wind: 1.7}},
	{"plain", "North German Plain", []string{"berlin", "braunschweig", "cottbus", "frankfurtoder", "goettingen", "hanover", "magdeburg"}, sim.Climate{Warmth: 0.5, Swing: 1, Wind: 1}},
	{"saxony", "Saxony", []string{"chemnitz", "dresden", "leipzig"}, sim.Climate{Warmth: 0, Swing: 1.05, Wind: 1}},
	{"bohemia", "Bohemia", []string{"budejovice", "hradec", "liberec", "plzen", "prague", "usti"}, sim.Climate{Warmth: 0, Swing: 1.1, Wind: 0.7}},
	{"moravia", "Moravia", []string{"brno", "jihlava", "olomouc", "ostrava"}, sim.Climate{Warmth: 0.5, Swing: 1.15, Wind: 0.7}},
	{"silesia", "Silesia", []string{"katowice", "opole", "wroclaw", "zielonagora"}, sim.Climate{Warmth: 1, Swing: 1.1, Wind: 0.8}},
	{"thuringia", "Thuringia", []string{"erfurt", "gera", "jena"}, sim.Climate{Warmth: -0.5, Swing: 1.05, Wind: 0.9}},
	{"danube", "Danube Lowland", []string{"bratislava", "vienna"}, sim.Climate{Warmth: 1.5, Swing: 1.15, Wind: 1.2}},
	{"carpathians", "Slovak Carpathians", []string{"banskabystrica", "kosice", "poprad", "zilina"}, sim.Climate{Warmth: -1, Swing: 1.2, Wind: 0.8}},
	{"franconia", "Franconia", []string{"nuremberg", "wuerzburg"}, sim.Climate{Warmth: 0.5, Swing: 1.05, Wind: 0.8}},
	{"bavaria", "Southern Bavaria", []string{"augsburg", "munich"}, sim.Climate{Warmth: -0.5, Swing: 1.05, Wind: 1}},
	{"upperdanube", "Upper Danube", []string{"linz", "passau", "regensburg"}, sim.Climate{Warmth: 0, Swing: 1.1, Wind: 0.8}},
	{"alps", "Northern Alps", []string{"innsbruck", "salzburg"}, sim.Climate{Warmth: -1, Swing: 1.05, Wind: 1}},
	{"southalps", "Styria and Carinthia", []string{"graz", "klagenfurt"}, sim.Climate{Warmth: 0.5, Swing: 1.2, Wind: 0.6}},
	{"greaterpoland", "Greater Poland and Kuyavia", []string{"bydgoszcz", "poznan", "torun"}, sim.Climate{Warmth: 0.5, Swing: 1.05, Wind: 1}},
	{"mazovia", "Mazovia and Łódź", []string{"lodz", "warsaw"}, sim.Climate{Warmth: 0, Swing: 1.15, Wind: 0.9}},
	{"masuria", "Masuria and Podlachia", []string{"bialystok", "olsztyn"}, sim.Climate{Warmth: -1, Swing: 1.2, Wind: 0.9}},
	{"southeast", "South-eastern Poland", []string{"krakow", "lublin", "rzeszow"}, sim.Climate{Warmth: 0, Swing: 1.2, Wind: 0.7}},
	{"southfinland", "Southern Finland", []string{"helsinki", "lahti", "turku"}, sim.Climate{Warmth: -3, Swing: 1, Wind: 1.3}},
	{"lakeland", "Finnish Lakeland", []string{"jyvaskyla", "kuopio", "tampere"}, sim.Climate{Warmth: -4, Swing: 1.1, Wind: 0.8}},
	{"ostrobothnia", "Ostrobothnia", []string{"oulu", "vaasa"}, sim.Climate{Warmth: -4.5, Swing: 1.05, Wind: 1.3}},
	{"lapland", "Lapland", []string{"rovaniemi"}, sim.Climate{Warmth: -6.5, Swing: 1.15, Wind: 0.8}},
}

const (
	newDay = "new_day"

	// forecastDays are what players see after today. One day more is always
	// ready, so that nothing is missing if the server is late.
	forecastDays = 2
	daysAhead    = forecastDays + 1
	// longGap is after how many days without weather nobody remembers the last
	// one. The server then works out only the days before today that matter.
	longGap = 14
)

// today returns the date of now, and the game day counted from 0.
func (g *Game) today() (sim.Date, int) {
	day := g.clock.Day(g.now())
	return sim.DateOf(day), day
}

// seasonal returns the cargo that a city sends only in some seasons.
func seasonal(city string) []string {
	for _, c := range StartCities {
		if c.ID == city {
			return c.Seasonal
		}
	}
	return nil
}

// moreOf returns what a city sends and needs besides, for special trailers.
func moreOf(city string) sim.Flavour {
	for _, c := range StartCities {
		if c.ID == city {
			return c.More
		}
	}
	return sim.Flavour{}
}

// beginDay does everything that comes with a new game day: it deals the weather
// of the next days, plans the events of the season and warns of those that are
// near. It looks only at what is missing now. So doing it twice changes nothing,
// and after downtime once is enough. The next one is always scheduled for the
// next midnight, whatever is planned: admins see which timed events are waiting.
func (g *Game) beginDay(ctx context.Context, tx pgx.Tx) error {
	// Only one at a time, also when two servers run for a moment.
	if _, err := tx.Exec(ctx, `SELECT FROM world FOR NO KEY UPDATE`); err != nil {
		return err
	}
	_, today := g.today()
	if err := g.planDrought(ctx, tx, today); err != nil {
		return err
	}
	if err := g.warnOfDrought(ctx, tx, today); err != nil {
		return err
	}
	if err := g.dealWeather(ctx, tx, today); err != nil {
		return err
	}
	if err := g.planRunways(ctx, tx, today); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $1, $2, '{}'
		WHERE NOT EXISTS (SELECT FROM game_event WHERE kind = $2 AND done_at IS NULL AND run_at > $3)`, g.clock.DayStart(today+1), newDay, g.now())
	return err
}

// startDays makes sure that today has its weather, also in a world from before
// there was any, and that the days go on.
func (g *Game) startDays(ctx context.Context) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.beginDay(ctx, tx) })
}

// regionsNow are those with cities that one can reach. One behind a closed border has no weather yet.
func (g *Game) regionsNow() (list []Region) {
	for _, r := range Regions {
		if r.Cities = slices.DeleteFunc(slices.Clone(r.Cities), g.isBehind); len(r.Cities) > 0 {
			list = append(list, r)
		}
	}
	return list
}

// dealWeather invents the weather of every region up to some days ahead, with
// the forecasts.
func (g *Game) dealWeather(ctx context.Context, tx pgx.Tx, today int) error {
	dry, err := g.dryCities(ctx, tx)
	if err != nil {
		return err
	}
	for _, r := range g.regionsNow() {
		first := today - longGap
		last := r.climate.Typical(sim.DateOf(max(first-1, 0)))
		rows, err := tx.Query(ctx, `SELECT day, `+realWeather+` FROM weather WHERE region = $1 AND day >= $2 ORDER BY day DESC LIMIT 1`, r.ID, first)
		if err != nil {
			return err
		}
		known, err := pgx.CollectRows(rows, scanWeather)
		if err != nil {
			return err
		}
		if len(known) > 0 {
			first, last = known[0].day+1, known[0].Weather
		}
		isDry := slices.ContainsFunc(r.Cities, func(c string) bool { return slices.Contains(dry, c) })
		for day := max(first, 0); day <= today+daysAhead; day++ {
			date, before := sim.DateOf(day), last
			last = r.climate.Next(g.rng, date, before, isDry)
			if day < today {
				continue // nobody can look at it any more
			}
			early, late := r.climate.Foretell(g.rng, date, before, last, isDry)
			if _, err := tx.Exec(ctx, `INSERT INTO weather (region, day, `+realWeather+`, early_kind, early_temperature, late_kind, late_temperature)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) ON CONFLICT DO NOTHING`, r.ID, day, last.Sky, last.Temperature, last.Snow, last.Snowfall, last.Rain, last.Fog,
				early.Sky, early.Temperature, late.Sky, late.Temperature); err != nil {
				return err
			}
		}
	}
	return nil
}

const realWeather = `kind, temperature, snow, snowfall, rain, fog`

type dayWeather struct {
	day int
	sim.Weather
}

func scanWeather(row pgx.CollectableRow) (w dayWeather, err error) {
	err = row.Scan(&w.day, &w.Sky, &w.Temperature, &w.Snow, &w.Snowfall, &w.Rain, &w.Fog)
	return w, err
}

// Outside is what everybody can see or read in the newspaper: the date, the
// weather with its forecast, and events. Only the own help in an event is
// different for each company.
type Outside struct {
	Year         int             `json:"year"`
	Season       sim.Season      `json:"season"`
	Day          int             `json:"day"` // of the season, from 1
	DaysInSeason int             `json:"daysInSeason"`
	NextDayAt    int64           `json:"nextDayAt"`
	NextSeasonAt int64           `json:"nextSeasonAt"`
	IsChristmas  bool            `json:"isChristmas"`
	Wanted       []string        `json:"wanted"` // cargo of which there is more in this season
	Regions      []RegionWeather `json:"regions"`
	Events       []WorldEvent    `json:"events"`

	// AirLuck are the two numbers of the wind for today, tomorrow and the day after it, see sim.AirDay. They are the
	// same everywhere, and say nothing about the weather of a day.
	AirLuck []sim.AirLuck `json:"airLuck"`
}

type RegionWeather struct {
	Region
	Today    sim.Weather `json:"today"`
	Forecast []Forecast  `json:"forecast"` // tomorrow and the day after it
}

// Forecast is what people expect. A sure one is right on most days, the other
// ones less often. Nobody can see which.
type Forecast struct {
	Day         int        `json:"day"` // of the season
	Season      sim.Season `json:"season"`
	Kind        sim.Sky    `json:"kind"`
	Temperature int        `json:"temperature"`
	IsSure      bool       `json:"isSure"`
}

// Outside returns what a company knows about the world around it.
func (g *Game) Outside(ctx context.Context, companyID int64) (Outside, error) {
	now := g.now()
	day := g.clock.Day(now)
	date := sim.DateOf(day)
	o := Outside{
		Year: date.Year, Season: date.Season, Day: date.Day, DaysInSeason: sim.DaysInSeason,
		NextDayAt: g.clock.DayStart(day + 1).UnixMilli(), NextSeasonAt: g.clock.DayStart(day + sim.DaysInSeason - date.Day + 1).UnixMilli(),
		IsChristmas: date.IsChristmas(), Wanted: date.Season.Wanted(),
	}
	var err error
	if o.Regions, err = g.weather(ctx, day); err != nil {
		return o, err
	}
	if slices.ContainsFunc(o.Regions, func(r RegionWeather) bool { return r.Today.Sky == "" || len(r.Forecast) < forecastDays }) {
		// The server is more than a day late, for example because the computer has
		// slept.
		if err := g.startDays(ctx); err != nil {
			return o, err
		}
		if o.Regions, err = g.weather(ctx, day); err != nil {
			return o, err
		}
	}
	for d := range 1 + forecastDays {
		o.AirLuck = append(o.AirLuck, g.airLuck(day+d))
	}
	o.Events, err = g.worldEvents(ctx, companyID, now)
	return o, err
}

// airLuck is that of the winds on a day, for planes, ships and every picture of the sky. It follows from the day alone,
// and from a secret number, so nobody can work out a later one.
func (g *Game) airLuck(day int) sim.AirLuck {
	const fine = 10_000
	rng := g.lineLuck("air", int64(day))
	return sim.AirLuck{float64(rng.IntN(fine)) / fine, float64(rng.IntN(fine)) / fine}
}

// weather reads the real weather of one day and only the forecasts of the next
// ones.
func (g *Game) weather(ctx context.Context, today int) ([]RegionWeather, error) {
	regions := g.regionsNow()
	list := make([]RegionWeather, len(regions))
	for i, r := range regions {
		list[i] = RegionWeather{Region: r, Forecast: []Forecast{}}
	}
	at := func(region string) *RegionWeather {
		if i := slices.IndexFunc(regions, func(r Region) bool { return r.ID == region }); i >= 0 {
			return &list[i]
		}
		return new(RegionWeather) // from a later version, or behind a border
	}
	var region string
	var w sim.Weather
	rows, err := g.db.Query(ctx, `SELECT region, `+realWeather+` FROM weather WHERE day = $1`, today)
	if err != nil {
		return nil, err
	}
	if _, err := pgx.ForEachRow(rows, []any{&region, &w.Sky, &w.Temperature, &w.Snow, &w.Snowfall, &w.Rain, &w.Fog}, func() error {
		at(region).Today = w
		return nil
	}); err != nil {
		return nil, err
	}
	var day int
	var f Forecast
	rows, err = g.db.Query(ctx, `SELECT region, day, CASE day WHEN $1 + 1 THEN late_kind ELSE early_kind END, CASE day WHEN $1 + 1 THEN late_temperature ELSE early_temperature END
		FROM weather WHERE day > $1 AND day <= $1 + $2 ORDER BY day`, today, forecastDays)
	if err != nil {
		return nil, err
	}
	_, err = pgx.ForEachRow(rows, []any{&region, &day, &f.Kind, &f.Temperature}, func() error {
		date := sim.DateOf(day)
		f.Day, f.Season, f.IsSure = date.Day, date.Season, day == today+1
		r := at(region)
		r.Forecast = append(r.Forecast, f)
		return nil
	})
	return list, err
}

// gameDays returns the real moment some game days after another one.
func (g *Game) gameDays(from time.Time, days int) time.Time {
	return from.Add(g.clock.Real(time.Duration(days) * 24 * time.Hour)).Truncate(time.Millisecond)
}
