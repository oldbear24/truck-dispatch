package game

import (
	"context"
	"fmt"
	"math"
	"slices"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What only ships have: wind and waves, and what they do in a storm. Nothing here is a secret. Until the midnight on
// which a day begins, only its forecast counts, as everybody can read it. At midnight, each ship on the sea looks at the
// real weather and works out the rest of its way again. That never costs any money: its fuel stays as it was planned.

// SeaDay is the sea on a day of the game.
type SeaDay struct {
	Day      int         `json:"day"` // of the season
	StartsAt int64       `json:"startsAt"`
	Sure     string      `json:"sure"`  // now, tomorrow or later, as for the weather
	IceCm    int         `json:"iceCm"` // where the sea can freeze
	Waters   []WaterView `json:"waters"`
}

type WaterView struct {
	ID       string  `json:"id"`
	Sky      sim.Sky `json:"sky"`
	WindKmh  int     `json:"windKmh"`
	WindFrom int     `json:"windFrom"` // in degrees from north
	Waves    float64 `json:"waves"`    // metres from below to above
}

// LineSea is what everybody sees of the sea of a line.
type LineSea struct {
	Today     SeaDay    `json:"today"`
	Next      []SeaDay  `json:"next"`
	Waters    []SeaPart `json:"waters"`
	Sheltered WayPoints `json:"sheltered"` // the way behind the islands
}

type SeaPart struct {
	ID   string `json:"id"`
	From int64  `json:"from"` // metres of the way
	To   int64  `json:"to"`
}

type WayPoints struct {
	Meters int64        `json:"meters"`
	Points [][2]float64 `json:"points"`
	Waters []SeaPart    `json:"waters"` // in metres of this way
}

// SeaPlan is what the sea does to a trip.
type SeaPlan struct {
	Days    []SeaDay      `json:"days"`    // of this trip, as far as somebody knows something about them
	IsStorm bool          `json:"isStorm"` // there is one on the usual way, so the player can choose
	Storm   string        `json:"storm"`   // wait, behind or slow
	Options []StormOption `json:"options"` // all three, empty without a storm
	Way     string        `json:"way"`     // usual or sheltered
	Meters  int64         `json:"meters"`
	Waves   float64       `json:"waves"` // the highest ones that it meets, in metres
	Most    float64       `json:"most"`  // from here on, it is a storm for this ship
	Pilot   sim.Money     `json:"pilot"` // behind the islands, a part of the cost
	Ice     *SeaIce       `json:"ice"`   // null for none on its way
}

// SeaIce is the ice on a trip.
type SeaIce struct {
	Cm              int   `json:"cm"`              // the thickest
	IsBehindBreaker bool  `json:"isBehindBreaker"` // it cannot go through that alone
	WaitMs          int64 `json:"waitMs"`          // for the icebreaker, real time
}

// StormOption is the same trip with one of the three choices.
type StormOption struct {
	ID        string    `json:"id"`
	DepartsAt int64     `json:"departsAt"`
	ArrivesAt int64     `json:"arrivesAt"`
	Cost      sim.Money `json:"cost"`
	Why       *string   `json:"why"` // it is not possible, null if it is

	// A storm that nobody has foretold, as in the risks of that trip.
	Chance      int       `json:"chance"`
	CostsAtMost sim.Money `json:"costsAtMost"`
	LateAtMost  int64     `json:"lateAtMost"`
}

const (
	usualWay     = "usual"
	shelteredWay = "sheltered"

	unexpectedStorm = "unexpectedStorm" // nobody has foretold it

	// Smaller changes of the weather than that do not change the time table, in game time.
	seaNoChange = 10 * time.Minute

	seaAhead = 12 // days after today, more than any trip takes
)

// behindIslands is a line on its other way. All metres count along that one then.
func (l line) behindIslands() line {
	if l.isBehind || l.sheltered.Meters == 0 {
		return l
	}
	usual := l.way.Meters
	l.way, l.isBehind = l.sheltered, true
	l.kind.Way.Spots = slices.Clone(l.kind.Way.Spots)
	for i := range l.kind.Way.Spots {
		if s := &l.kind.Way.Spots[i]; s.Meters > usual/2 { // near the other end, both ways are the same
			s.Meters += l.way.Meters - usual
		}
	}
	return l
}

// sea is what people know about a line on some day. Later days have their forecast.
type sea struct {
	g      *Game
	waters []sim.SeaWater
	today  int
	skies  map[string]map[int]sim.Sky // by region and day
	ice    map[int]float64            // cm, for each day from today on, where the sea freezes

	// The worst that can come, from a day on: storm and fog everywhere, and the coldest weather. 0 for never.
	worst, coldest int
}

func (g *Game) seaOn(ctx context.Context, q querier, l line, today int) (s sea, err error) {
	s = sea{g: g, waters: l.kind.Way.Waters, today: today, skies: map[string]map[int]sim.Sky{}, ice: map[int]float64{}}
	var regions []string
	for _, w := range s.waters {
		regions = append(regions, w.Regions...)
	}
	rows, err := q.Query(ctx, `SELECT region, day, CASE day - $2::int WHEN 1 THEN late_kind WHEN 2 THEN early_kind ELSE kind END, CASE day - $2::int WHEN 1 THEN late_temperature WHEN 2 THEN early_temperature ELSE temperature END
		FROM weather WHERE region = ANY ($1) AND day BETWEEN $2::int - $4::int AND $2::int + $3::int`, regions, today, forecastDays, sim.IceRemembers)
	if err != nil {
		return s, err
	}
	var region string
	var day int
	var sky sim.Sky
	var degrees float64
	known := map[string]map[int]float64{}
	_, err = pgx.ForEachRow(rows, []any{&region, &day, &sky, &degrees}, func() error {
		if known[region] == nil {
			s.skies[region], known[region] = map[int]sim.Sky{}, map[int]float64{}
		}
		if known[region][day] = degrees; day >= today {
			s.skies[region][day] = sky
		}
		return nil
	})
	for _, w := range s.waters {
		if !w.Freezes {
			continue
		}
		r, list := w.Regions[0], []float64{}
		for day := today - sim.IceRemembers; day <= today+seaAhead; day++ {
			t, ok := known[r][day]
			if day < 0 {
				continue // a world begins without any ice
			}
			if !ok { // nobody has written it down, or nobody knows it yet
				t = climateOf(r).UsualDegrees(sim.DateOf(day))
			}
			if list = append(list, t); day >= today {
				s.ice[day] = sim.IceAfter(list)
			}
		}
	}
	return s, err
}

// sky is that of a region. Nobody knows anything about a day after the forecasts, so it counts as a usual one.
func (s sea) sky(region string, day int) sim.Sky {
	if s.worst != 0 && day >= s.worst {
		return sim.Storm
	}
	if sky, ok := s.skies[region][max(day, s.today)]; ok {
		return sky
	}
	return sim.Clouds
}

func (s sea) on(day int) (list []sim.SeaNow) {
	luck := s.g.airLuck(max(day, 0))
	for _, w := range s.waters {
		var skies []sim.Sky
		for _, r := range w.Regions {
			skies = append(skies, s.sky(r, day))
		}
		n := w.On(skies, luck)
		if n.IsFog = s.worst != 0 && day >= s.worst; w.Freezes {
			n.Ice = s.iceOn(day, climateOf(w.Regions[0]))
		}
		list = append(list, n)
	}
	return list
}

// iceOn is how thick the ice is on a day.
func (s sea) iceOn(day int, c sim.Climate) float64 {
	day = max(s.today, min(day, s.today+seaAhead))
	if s.coldest == 0 || day < s.coldest {
		return s.ice[day]
	}
	cm := s.ice[max(s.coldest-1, s.today)]
	for d := s.coldest; d <= day; d++ {
		cm = sim.WorstIce(cm, c, sim.DateOf(max(d, 0)))
	}
	return cm
}

func (s sea) view(day int) SeaDay {
	v := SeaDay{Day: sim.DateOf(max(day, 0)).Day, StartsAt: s.g.clock.DayStart(day).UnixMilli(), Sure: []string{"now", "tomorrow", "later"}[max(0, min(day-s.today, 2))], Waters: []WaterView{}}
	for i, n := range s.on(day) {
		v.IceCm = max(v.IceCm, int(math.Round(n.Ice)))
		v.Waters = append(v.Waters, WaterView{s.waters[i].ID, n.Sky, int(math.Round(n.Wind.Kmh)), int(math.Round(n.Wind.From)) % 360, math.Round(10*n.Waves) / 10})
	}
	return v
}

// lineSea is null for all lines but those over the sea.
func (g *Game) lineSea(ctx context.Context, q querier, l line) (*LineSea, error) {
	if l.kind.Sea == nil {
		return nil, nil
	}
	today := g.clock.Day(g.now())
	s, err := g.seaOn(ctx, q, l, today)
	if err != nil {
		return nil, err
	}
	parts := func(way int) (list []SeaPart) {
		from := int64(0)
		for _, w := range s.waters {
			list, from = append(list, SeaPart{w.ID, from, w.Until[way]}), w.Until[way]
		}
		return list
	}
	v := &LineSea{Today: s.view(today), Waters: parts(0), Sheltered: WayPoints{l.sheltered.Meters, l.sheltered.Points, parts(1)}}
	for i := range forecastDays {
		v.Next = append(v.Next, s.view(today+1+i))
	}
	return v, nil
}

// ClosedLine is a line that begins when a border opens.
type ClosedLine struct {
	ID        string     `json:"id"`
	Kind      string     `json:"kind"`
	Stops     []LineStop `json:"stops"`
	OpensWith string     `json:"opensWith"` // the part of the map
}

// ClosedLines returns those of which one end is still behind a closed border.
func (g *Game) ClosedLines() []ClosedLine {
	list := []ClosedLine{}
	for _, l := range g.lines {
		if g.isLineOpen(l) {
			continue
		}
		v := ClosedLine{ID: l.id, Kind: l.kind.ID}
		for _, id := range l.stops {
			p, city := g.placeOf(id), g.atlas.cityOf(id)
			v.Stops = append(v.Stops, LineStop{ID: id, Place: id, City: city, Name: p.Name, At: [2]float64{p.Lon, p.Lat}})
			if b := g.behind.Load(); b != nil && b.cities[city] != "" {
				v.OpensWith = b.cities[city]
			}
		}
		list = append(list, v)
	}
	return list
}

var coursesKnown sync.Map // by the metres of a way, which tell the two of a line apart

// courses are where the way of a ship leads. They are always the same, and it takes long to work them out.
func (l line) courses() []float64 {
	key := fmt.Sprint(l.id, l.way.Meters)
	if x, ok := coursesKnown.Load(key); ok {
		return x.([]float64)
	}
	x, _ := coursesKnown.LoadOrStore(key, sim.CoursesOf(l.way.Meters, func(m int64) [2]float64 { return l.way.At(float64(m)) }))
	return x.([]float64)
}

// voyage is the way of a ship, without the weather.
func (l line) voyage(from string, starts sim.Moment, kmh float64, storm string, s sea) sim.Voyage {
	v := sim.Voyage{Starts: starts, Meters: l.way.Meters, IsBack: from == l.stops[1], Course: l.courses(), Kmh: kmh, Rules: *l.kind.Sea, Waters: s.waters, IsBehind: l.isBehind, Storm: storm, On: s.on}
	v.TimesFast = l.kind.Way.Quick
	return v
}

// planStorm decides when a ship leaves and which way it takes, before anybody asks for its loads. Somebody who waits
// leaves as soon as no storm is on the way that people know of.
func (g *Game) planStorm(ctx context.Context, q querier, p *CarrierPlan, order CarrierOrder, kmh float64) error {
	storm := order.Storm
	if storm == "" {
		storm = sim.Storms[0]
	}
	if !slices.Contains(sim.Storms, storm) {
		return Invalid("choose what to do in a storm from the list")
	}
	var err error
	if p.sea, err = g.seaOn(ctx, q, p.line, g.clock.Day(g.now())); err != nil {
		return err
	}
	meets := func(at time.Time) bool {
		return len(p.line.voyage(p.from, g.clock.Moment(at), kmh, sim.StormSlow, p.sea).Sail().Storms) > 0
	}
	p.Sea = &SeaPlan{Storm: storm, Options: []StormOption{}, Most: p.line.kind.Sea.MostWaves, IsStorm: meets(p.departs)}
	if !p.Sea.IsStorm {
		return nil
	}
	switch storm {
	case sim.StormBehind:
		p.line = p.line.behindIslands()
		p.Sea.Pilot = p.line.kind.Sea.BehindPilot
		p.Cost += p.Sea.Pilot
	case sim.StormWait:
		last := g.now().Add(g.clock.Real(lineAhead)).Truncate(time.Millisecond)
		for at := p.departs; meets(at); {
			if at = g.clock.DayStart(g.clock.Day(at) + 1); at.After(last) {
				break
			}
			p.departs = at
		}
	}
	return nil
}

// planSea works out how long a ship moves with its loads, in game time.
func (g *Game) planSea(p *CarrierPlan, kmh float64) time.Duration {
	s := p.line.voyage(p.from, g.clock.Moment(p.departs), kmh, p.Sea.Storm, p.sea).Sail()
	p.kmh, p.pace, p.storms = kmh, s.Pace, s.Stands
	p.Sea.Way, p.Sea.Meters, p.Sea.Waves = usualWay, p.line.way.Meters, math.Round(10*s.Meets)/10
	if p.line.isBehind {
		p.Sea.Way = shelteredWay
	}
	if s.Ice > 0 {
		p.Sea.Ice = &SeaIce{Cm: int(math.Round(s.Ice)), IsBehindBreaker: s.Convoy}
		for _, x := range s.Stands {
			if x.Kind == sim.StayIcebreaker {
				p.Sea.Ice.WaitMs += g.clock.Real(x.Takes).Milliseconds()
			}
		}
	}
	return s.Moves
}

// shipKmh is how fast a ship is in a calm sea with this crew.
func (p *CarrierPlan) shipKmh() float64 {
	if p.Sea == nil {
		return 0
	}
	return p.kmh / p.Crew.factors.Time
}

// addSeaRisks tells everything that can happen on a trip over the sea.
func (g *Game) addSeaRisks(p *CarrierPlan) {
	starts, kmh := g.clock.Moment(p.departs), p.shipKmh()
	plan := func(s sea) sim.Sailed { return p.line.voyage(p.from, starts, kmh, p.Sea.Storm, s).Sail() }
	now := plan(p.sea)
	last := now.Visits[len(now.Visits)-1].Day
	for day := starts.Day(); day <= max(last, starts.Day()); day++ {
		if day <= p.sea.today+forecastDays {
			p.Sea.Days = append(p.Sea.Days, p.sea.view(day))
		}
	}
	if p.Sea.Days == nil {
		p.Sea.Days = []SeaDay{}
	}
	// The worst is a storm that comes on some day after today and stays, and the coldest weather with it or without it.
	worst := now.Takes()
	for day := p.sea.today + 1; day <= last+2; day++ {
		for _, how := range [][2]int{{day, 0}, {day, day}, {0, day}, {day, p.sea.today + 1}} {
			s := p.sea
			s.worst, s.coldest = how[0], how[1]
			worst = max(worst, plan(s).Takes())
		}
	}
	r := Risk{Kind: unexpectedStorm, Chance: p.sea.chance(p.line, now)}
	if d := worst - now.Takes(); d > 0 {
		r.LateAtMost = g.later(p, g.clock.Real(d)).Milliseconds()
	} else {
		r.Chance = 0
	}
	loose, unknown := 0.0, 0.25*float64(r.Chance)/100
	if len(p.loads) > 0 {
		if loose = now.LooseChance(p.line.isBehind); p.line.isBehind {
			unknown = 0
		}
		loose = max(loose, unknown)
	}
	p.Risks = []Risk{r, g.standingRisk(p), g.riskOf(p, p.line.kind.EmergencyOf(sim.LooseLoad), loose), g.riskOf(p, p.line.kind.EmergencyOf(sim.IllPerson), sim.IllChance())}
}

// chance is how likely a ship meets a storm that nobody has foretold, of 100.
func (s sea) chance(l line, trip sim.Sailed) int {
	none, most := 1.0, l.kind.Sea.MostWaves
	if l.isBehind {
		most /= l.kind.Sea.BehindWaves
	}
	for _, v := range trip.Visits {
		if v.Day <= s.today || s.on(v.Day)[v.Water].Waves > most {
			continue // that is certain, or in the forecast
		}
		w, luck, season := s.waters[v.Water], s.g.airLuck(v.Day), sim.DateOf(max(v.Day, 0)).Season
		comes := 0.0
		for set := 1; set < 1<<len(w.Regions); set++ { // all regions in which there could be one
			chance, skies := 1.0, []sim.Sky{}
			for i, r := range w.Regions {
				sky := s.sky(r, v.Day)
				x := float64(sim.SkyChance(sim.Storm, sky, v.Day-s.today, season)) / 100
				if set&(1<<i) != 0 {
					sky = sim.Storm
				} else {
					x = 1 - x
				}
				chance, skies = chance*x, append(skies, sky)
			}
			if w.On(skies, luck).Waves > most {
				comes += chance
			}
		}
		none *= 1 - comes
	}
	if none == 1 {
		return 0
	}
	return max(1, min(int(math.Round(100*(1-none))), 99))
}

// isWeather reports whether a ship stands because of the weather, and not because of others.
func isWeather(stay string) bool { return stay == sim.StaySeaStorm || stay == sim.StayIcebreaker }

// nextLook is when a ship looks at the weather again: as soon as it really leaves, and at each midnight after that. ok is
// false if it is nearly there.
func (g *Game) nextLook(l line, t carrierTrip, r legRun) (at time.Time, ok bool) {
	before := time.Duration(0) // it stands at its start until then
	for _, s := range r.Stays {
		if s.Part < nearly && !isWeather(s.Kind) {
			before += ms(s.Ms)
		}
	}
	sails := r.when(before)
	at = sails
	if t.near != nil {
		if at = g.clock.DayStart(g.clock.Day(*t.near) + 1); at.Before(sails) {
			at = sails
		}
	}
	// Somebody who waits for others goes on waiting.
	done := time.Duration(0)
	for _, s := range r.Stays {
		from := r.when(time.Duration(float64(r.moves())*s.Part) + done)
		done += ms(s.Ms)
		until := r.when(time.Duration(float64(r.moves())*s.Part) + done)
		if !isWeather(s.Kind) && !at.Before(from) && at.Before(until) {
			at = until
		}
	}
	return at, r.movedAt(at) < r.moves()-g.clock.Real(time.Hour)
}

// lookAtSea is the moment in which a ship sees the weather of a new day. If that is another one than it has expected, the
// rest of its way takes another time.
func (g *Game) lookAtSea(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip, at time.Time) error {
	l = l.on(*t)
	t.near = &at
	last := t.legs[len(t.legs)-1]
	r := g.runs(*t, last)
	moved := r.movedAt(at)
	part := float64(moved) / float64(max(r.moves(), 1))
	_, meters := last.at(l, part)
	s, err := g.sailsOn(ctx, tx, l, *t, last, at, g.clock.Day(at), meters)
	if err != nil {
		return err
	}
	if s.Moves == 0 {
		return g.saveLineTrip(ctx, tx, l, t)
	}
	// What was planned for the same rest, without any wait for others
	was := r.moves() - moved
	for _, x := range last.Stays {
		until := r.when(r.after(x.Part))
		if from := until.Add(-ms(x.Ms)); isWeather(x.Kind) && until.After(at) {
			if from.Before(at) {
				from = at
			}
			was += until.Sub(from)
		}
	}
	if d := g.gameTime(was) - s.Takes(); d < seaNoChange && d > -seaNoChange {
		return g.saveLineTrip(ctx, tx, l, t)
	}
	strikes := int64(-1)
	if t.strikes != nil && t.asked == nil && t.strikes.After(at) {
		_, strikes = last.at(l, float64(r.movedAt(*t.strikes))/float64(max(r.moves(), 1)))
	}
	g.cut(l, t, at)
	if err := g.freeSlots(ctx, tx, *t, at); err != nil {
		return err
	}
	hadStorm := slices.ContainsFunc(last.Pace.Rest(part), func(x sim.PaceStep) bool { return x.Phase == sim.PhaseSlowInStorm })
	if err := g.nextLeg(ctx, tx, l, t, func(last tripLeg, taken sim.Taken) (tripLeg, []sim.Slot) {
		return g.sailsFrom(l, *t, last, at, s, newWeather, taken)
	}); err != nil {
		return err
	}
	if !hadStorm && t.strikes == nil { // a storm that is new can still loosen something
		if err := g.mayLoosen(ctx, tx, l, t); err != nil {
			return err
		}
	}
	if strikes >= 0 { // that is still to come, at the same place as before
		next := t.legs[len(t.legs)-1]
		r := g.runs(*t, next)
		gone := math.Abs(float64(strikes-next.From)) / math.Max(math.Abs(float64(next.To-next.From)), 1)
		t.strikes = new(r.when(r.after(next.Pace.TimeAt(min(gone, 1)))))
	}
	if err := g.saveLineTrip(ctx, tx, l, t); err != nil {
		return err
	}
	if len(s.Stands) == 0 || s.Stands[0].Meters != meters {
		return nil
	}
	return g.crewWrites(ctx, tx, l, *t, s.Stands[0].Kind, at)
}

// newWeather is why a leg of a ship has ended, if nothing else has happened.
const newWeather = "weather"

// sailsOn works out the rest of a trip from a place and a moment on, with the weather as people know it on some day.
func (g *Game) sailsOn(ctx context.Context, q querier, l line, t carrierTrip, last tripLeg, at time.Time, known int, meters int64) (sim.Sailed, error) {
	sea, err := g.seaOn(ctx, q, l, known)
	if err != nil {
		return sim.Sailed{}, err
	}
	v := l.voyage(t.from, g.clock.Moment(at), last.Kmh, t.stormRule(), sea)
	if v.Behind = meters; v.IsBack {
		v.Behind = l.way.Meters - meters
	}
	if v.Behind >= v.Meters {
		return sim.Sailed{}, nil
	}
	// Behind the icebreaker, it stays there.
	part := 0.0
	if last.Cut != nil {
		part = last.Cut.Part
	} else {
		r := g.runs(t, last)
		part = float64(r.movedAt(at)) / float64(max(r.moves(), 1))
	}
	v.InConvoy = last.Pace.PhaseAt(part) == sim.PhaseInConvoy
	now := at.UnixMilli()
	for _, x := range t.legs {
		for _, s := range x.Stays {
			if s.Kind != sim.StaySeaStorm {
				continue
			}
			r := g.runs(t, x)
			if r.when(r.after(s.Part)-ms(s.Ms)).UnixMilli() < now { // it has stood there, or stands now
				v.HasStood = true
			}
		}
	}
	return v.Sail(), nil
}

// sailsFrom is the leg to the goal after another one was cut, through the weather of now.
func (g *Game) sailsFrom(l line, t carrierTrip, last tripLeg, at time.Time, s sim.Sailed, why string, taken sim.Taken) (x tripLeg, slots []sim.Slot) {
	return g.goesOnWith(l, t, last, at, g.clock.Real(s.Moves).Truncate(time.Millisecond), s.Pace, s.Stands, why, taken)
}

func (t carrierTrip) stormRule() string {
	if t.storm == nil {
		return sim.Storms[0]
	}
	return *t.storm
}

// mayLoosen decides whether a load comes loose in a storm on the leg that a ship is on now, and when.
func (g *Game) mayLoosen(ctx context.Context, tx pgx.Tx, l line, t *carrierTrip) error {
	leg := t.legs[len(t.legs)-1]
	chance := sim.Sailed{Pace: leg.Pace}.LooseChance(l.on(*t).isBehind)
	if chance == 0 {
		return nil
	}
	var loads int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM line_load WHERE trip_id = $1 AND state = 'aboard'`, t.id).Scan(&loads); err != nil {
		return err
	}
	if loads == 0 || g.luck.Float64() >= chance {
		return nil
	}
	part, ok := leg.Pace.Within(sim.PhaseSlowInStorm, 0.1+0.8*g.luck.Float64())
	if !ok {
		part = 0.2 + 0.6*g.luck.Float64()
	}
	r := g.runs(*t, leg)
	t.trouble, t.strikes = new(sim.LooseLoad), new(r.when(r.after(part)))
	return nil
}

// mayFallIll is the same for somebody on board, at any time of a trip.
func (g *Game) mayFallIll(t *carrierTrip) {
	if g.luck.Float64() < sim.IllChance() {
		r := g.runs(*t, t.legs[0])
		t.trouble, t.strikes = new(sim.IllPerson), new(r.when(r.after(0.1+0.8*g.luck.Float64())))
	}
}

// wayID and stormID are what is stored with a trip, empty for all but ships.
func (p *CarrierPlan) wayID() string {
	if !p.line.isBehind {
		return ""
	}
	return shelteredWay
}

func (p *CarrierPlan) stormID() string {
	if p.Sea == nil {
		return ""
	}
	return p.Sea.Storm
}

// seaMark is a name near a place on the way of a ship.
func (l line) seaMark(meters int64) (name string) {
	at, least := l.way.At(float64(meters)), math.Inf(1)
	for _, m := range l.kind.Way.Marks {
		if d := straight(at, m.At); d < least {
			name, least = m.Name, d
		}
	}
	return name
}

// isLineOpen reports whether a company can use a line, and not only see that it will come.
func (g *Game) isLineOpen(l line) bool {
	return !slices.ContainsFunc(l.stops[:], func(stop string) bool { return g.isBehind(g.atlas.cityOf(stop)) })
}

// noticesOpening is for what is due on a line. If this server believes that the line is still closed, it asks once more,
// because another one may have opened the land a moment ago. Otherwise it would leave out something that nobody does later.
func (g *Game) noticesOpening(ctx context.Context, id string) error {
	if !slices.ContainsFunc(g.lines, func(l line) bool { return l.id == id && !g.isLineOpen(l) }) {
		return nil
	}
	_, err := g.closedRegions(ctx)
	return err
}

// openNow are the lines that are open now. One with an end behind a closed border begins when that opens.
func (g *Game) openNow() []line {
	if !slices.ContainsFunc(g.lines, func(l line) bool { return !g.isLineOpen(l) }) {
		return g.lines
	}
	return slices.DeleteFunc(slices.Clone(g.lines), func(l line) bool { return !g.isLineOpen(l) })
}
