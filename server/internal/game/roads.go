package game

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// LegView is one drive of a trip, from place to place. The places are null for
// a trip or booking from before version 0.6.0, which goes from city to city.
type LegView struct {
	FromPlace *string `json:"fromPlace"`
	ToPlace   *string `json:"toPlace"`
	RouteID   string  `json:"routeId"`
	Meters    int64   `json:"meters"`
	Loaded    bool    `json:"loaded"` // carries freight

	Sea *routing.Sea `json:"sea,omitempty"` // missing for nearly all

	UntilMs *int64 `json:"untilMs,omitempty"` // the driving time where the trip has left it, null at its end
}

// leg is a stored road, and also a drive along it. Players do not learn the
// road id, because it counts up.
type leg struct {
	LegView
	RoadID  int64      `json:"roadId"`
	DriveMs int64      `json:"driveMs"`
	Stops   []roadStop `json:"stops"` // null as long as nobody has looked for them

	fromStop string // id, for a road that begins at a stop and not at a place
}

// work says what the driver does on this leg. Without freight, that is only to
// drive.
func (l leg) work(f *freightOrder) sim.Leg {
	w := sim.Leg{Drive: ms(l.DriveMs)}
	if l.Loaded {
		w.Load, w.Unload = f.handling, f.handling
	}
	for _, s := range l.Stops {
		stop := sim.Stop{At: ms(s.At), Back: ms(s.At)}
		if s.In != 0 {
			stop.Back, stop.In, stop.Out = ms(s.Back), ms(s.InMs), ms(s.OutMs)
		}
		w.Stops = append(w.Stops, stop)
	}
	if l.Sea != nil { // as for an offer, which fits every ferry. A trip knows more, see setSail.
		if f, ok := sim.FerryByID(l.Sea.Ferry); ok {
			w.Sea = f.Crossing(l.Sea.From, ms(l.Sea.AtMs), 0, sim.Truck.Length(true))
		}
	}
	return w
}

func ms(n int64) time.Duration { return time.Duration(n) * time.Millisecond }

// legJSON builds a leg from route_cache r. What it carries comes behind it.
// planLegJSON also has the stops, which only the plan of a trip needs.
const (
	legJSON     = `json_build_object(` + legColumns
	planLegJSON = `json_build_object('stops', r.stops, ` + legColumns
	legColumns  = `'fromPlace', r.from_place, 'toPlace', r.to_place, 'routeId', r.public_id, 'meters', r.meters,
	'roadId', r.id, 'driveMs', r.drive_ms, 'sea', r.sea, 'loaded', `
)

// way is a road that somebody may need, between two places and for one class of
// vehicle.
type way struct{ from, to, class string }

// roadClass says which roads a type of vehicle may use.
var roadClass = map[string]string{sim.Truck.ID: routing.Artic40, sim.Van.ID: routing.Van35}

// knownRoad reads a stored road. Without one, it returns pgx.ErrNoRows.
func knownRoad(ctx context.Context, q querier, w way) (leg, error) {
	l := leg{LegView: LegView{FromPlace: &w.from, ToPlace: &w.to}}
	err := q.QueryRow(ctx, `SELECT id, public_id::text, meters, drive_ms, stops, sea FROM route_cache
		WHERE from_place = $1 AND to_place = $2 AND vehicle_class = $3 AND NOT is_replaced`, w.from, w.to, w.class).
		Scan(&l.RoadID, &l.RouteID, &l.Meters, &l.DriveMs, &l.Stops, &l.Sea)
	return l, err
}

// offerRoad returns the road for which an offer was made. A better one may be
// there by now, but the reward and the time of the offer do not fit that.
func (g *Game) offerRoad(ctx context.Context, f *freightOrder, class string) (leg, error) {
	if f.road == nil {
		return g.road(ctx, way{f.fromPlace, f.toPlace, class})
	}
	l := leg{LegView: LegView{FromPlace: &f.fromPlace, ToPlace: &f.toPlace}}
	err := g.db.QueryRow(ctx, `SELECT id, public_id::text, meters, drive_ms, stops, sea FROM route_cache WHERE id = $1`, *f.road).
		Scan(&l.RoadID, &l.RouteID, &l.Meters, &l.DriveMs, &l.Stops, &l.Sea)
	return l, err
}

// road returns a stored road, asking the routing engine only the first time. It
// runs outside any transaction because that call can take seconds.
func (g *Game) road(ctx context.Context, w way) (leg, error) {
	return g.roadBy(ctx, w, nil)
}

// roadBy does the same, but takes the answer to a question that somebody has asked
// already, if there is one.
func (g *Game) roadBy(ctx context.Context, w way, asked *question) (leg, error) {
	if l, err := knownRoad(ctx, g.db, w); !errors.Is(err, pgx.ErrNoRows) {
		return l, err
	}
	if g.isClosed(w) {
		return leg{}, routing.ErrNoRoute
	}
	var a, b routing.LonLat
	err := g.db.QueryRow(ctx, `SELECT a.lon, a.lat, b.lon, b.lat FROM place a, place b WHERE a.id = $1 AND b.id = $2`, w.from, w.to).
		Scan(&a.Lon, &a.Lat, &b.Lon, &b.Lat)
	if err != nil {
		return leg{}, fmt.Errorf("road from %s to %s: %w", w.from, w.to, err)
	}
	var found routing.Route
	if asked != nil {
		found, err = asked.answer(ctx)
	} else {
		found, err = g.askWay(ctx, w, a, b)
	}
	if errors.Is(err, routing.ErrNoRoute) {
		g.closed.Store(w, true)
	}
	if err != nil {
		return leg{}, err
	}
	if err := g.storeRoad(ctx, g.db, w, found); err != nil {
		return leg{}, err
	}
	return knownRoad(ctx, g.db, w) // somebody else may have stored it first
}

// besideThePlace is how far from a place a road may end, in metres. All real ones
// end within a few hundred, at the next road for the vehicle.
const besideThePlace = 1_000

// ask asks the routing engine for a road between two places. The engine moves a
// point by many kilometres if its map ends before, and then the road leads to
// another town. Such a road is none.
func (g *Game) ask(ctx context.Context, a, b routing.LonLat, class string) (routing.Route, error) {
	found, err := g.planner.ask(ctx, func() (routing.Route, error) { return g.router.Route(ctx, a, b, class) })
	if n := len(found.Points); err == nil && n > 0 &&
		(routing.Distance(a, found.Points[0].LonLat) > besideThePlace || routing.Distance(b, found.Points[n-1].LonLat) > besideThePlace) {
		return routing.Route{}, routing.ErrNoRoute
	}
	return found, err
}

// askWay does the same for a way between places of cities. From one land to another, a ferry is a part of it, and
// there is none without one.
func (g *Game) askWay(ctx context.Context, w way, a, b routing.LonLat) (routing.Route, error) {
	if from, to := g.atlas[g.atlas.cityOf(w.from)], g.atlas[g.atlas.cityOf(w.to)]; from != nil && to != nil && from.land != to.land {
		return g.overSea(ctx, a, b, from.land, to.land, w.class)
	}
	return g.ask(ctx, a, b, w.class)
}

type executor interface {
	Exec(ctx context.Context, sql string, args ...any) (pgconn.CommandTag, error)
}

// storeRoad keeps a road from the routing engine with the stops along it, unless
// there is one already.
func (g *Game) storeRoad(ctx context.Context, q executor, w way, found routing.Route) error {
	list, ids := stopsAtRoad(found.Points, w.class)
	_, err := q.Exec(ctx, `INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points, stops, stop_ids, has_looked, map_level, sea)
		VALUES ((SELECT city_id FROM place WHERE id = $1), (SELECT city_id FROM place WHERE id = $2), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING`,
		w.from, w.to, w.class, found.Meters, found.Drive.Milliseconds(), found.Points, list, ids, !hasLongGap(found.Points, w.class, list), g.mapLevel.Load(), found.Sea)
	return err
}

// isClosed reports whether the routing engine said that there is no such road.
// That is forgotten when the map grows or the server stops, because the next map
// may have one.
func (g *Game) isClosed(w way) bool {
	if b := g.behind.Load(); b != nil && (b.places[w.from] || b.places[w.to]) {
		return true // the route planner may know it, but nobody may drive there yet
	}
	_, closed := g.closed.Load(w)
	return closed
}

// emptyRoad returns the road to a city for a vehicle without freight. It leads to
// the main place, because the next load is probably there. Everybody may know
// which one that is. A choice by the offers in that city would tell the player
// about a market that he cannot see. If there is no road to the main place, or
// the routing engine does not answer, the next best place has to do.
func (g *Game) emptyRoad(ctx context.Context, v sim.VehicleType, from, city string) (leg, error) {
	t := g.atlas[city]
	if t == nil || len(t.places) == 0 {
		return leg{}, fmt.Errorf("city: %w", ErrNotFound)
	}
	failure := routing.ErrNoRoute
	for _, to := range t.placesFor(v) {
		w := way{from, to.ID, roadClass[v.ID]}
		l, err := knownRoad(ctx, g.db, w)
		if errors.Is(err, pgx.ErrNoRows) && !errors.Is(failure, routing.ErrUnavailable) {
			l, err = g.road(ctx, w)
		}
		switch {
		case errors.Is(err, routing.ErrUnavailable):
			failure = err
		case errors.Is(err, routing.ErrNoRoute), errors.Is(err, pgx.ErrNoRows):
		default:
			return l, err
		}
	}
	return leg{}, failure
}

// firstWays lists the roads that the market of a city needs before the others:
// one for every cargo that it sends to every other city, the nearest first.
// Loads start at different places from city to city, so that all are in use. For
// each city the main place comes first, because new trucks stand there.
//
// It must not depend on anything secret. Otherwise players could learn it from
// what is known first, for example by how long an answer takes.
func (g *Game) firstWays(city string) []way { return g.waysToNearest(city, len(g.atlas)) }

// waysToNearest does the same for only so many other cities.
func (g *Game) waysToNearest(city string, cities int) (ways []way) {
	others := g.othersOf(city)
	for _, other := range others[:min(len(others), cities)] {
		ways = append(ways, g.waysTo(city, other, usualGoods(g.atlas[city].sends))...)
	}
	return ways
}

// goods are a cargo that needs a road.
type goods struct {
	sim.Cargo
	fromShips bool // it helps in a drought, so it starts at the port
}

func (c goods) carries(from, to Place) bool {
	return (!c.fromShips || from.Kind == sim.Port) && c.Carries(from.rules(), to.rules())
}

func usualGoods(cargo []string) (list []goods) {
	for _, id := range cargo {
		list = append(list, goods{Cargo: sim.CargoByID(id)})
	}
	return list
}

// allGoods returns everything that a city can ever send, first what it always
// sends.
func (t *town) allGoods() []goods {
	list := usualGoods(slices.Concat(t.sends, t.seasonal))
	if t.isPort {
		for _, aid := range sim.AidGoods {
			list = append(list, goods{aid.Cargo, true})
		}
	}
	// Last, so that old worlds keep the roads that they have for the others.
	return append(list, usualGoods(t.more)...)
}

// waysTo lists roads from one city to another, so that all the goods have one.
// Goods that come first in the list get the same roads whatever comes after them.
func (g *Game) waysTo(city, other string, list []goods) (ways []way) {
	a := g.atlas
	turn := turnOf(other)
	if others := g.othersOf(city); len(others) > 0 && other == others[0] {
		turn = 0 // the first truck of a new company goes there, and it stands at the main place
	}
	var served [][2]Place
	for _, c := range list {
		if slices.ContainsFunc(served, func(r [2]Place) bool { return c.carries(r[0], r[1]) }) {
			continue
		}
		from, to := a.suitable(city, c.ID), a.suitable(other, c.ID)
		for i := range len(from) * len(to) {
			x, y := from[(turn+i)%len(from)], to[(turn+i/len(from))%len(to)]
			if w := (way{x.ID, y.ID, routing.Artic40}); c.carries(x, y) && !g.isClosed(w) {
				ways, served = append(ways, w), append(served, [2]Place{x, y})
				break
			}
		}
	}
	main := a[city].places[0].ID
	slices.SortStableFunc(ways, func(x, y way) int {
		switch {
		case x.from == main && y.from != main:
			return -1
		case x.from != main && y.from == main:
			return 1
		}
		return 0
	})
	return ways
}

// turnOf says at which place the search for roads to a city begins, so that all
// places are in use. It must stay the same when the map grows, or old worlds
// would learn other roads between cities that have some already.
func turnOf(city string) int {
	return max(slices.IndexFunc(StartCities, func(c StartCity) bool { return c.ID == city }), 0)
}

// roadPlan learns the roads that freight can use, while the game goes on. That
// takes many minutes on a small server, so the most useful roads come first.
type roadPlan struct {
	g        *Game
	cities   []string // in the order in which their markets open
	known    map[way]bool
	open     map[string]bool // cities that have all offers
	starts   map[string]bool // places from which a road for vans is known
	stocked  map[string]bool // cities with enough small loads
	queue    []way
	failures map[way]int
	learned  int

	ahead  map[way]*question // asked already, and not needed yet
	atOnce int               // how many questions may be open at the same time
	good   int               // answers since the last trouble
}

const (
	setBack = 100 // places in the queue, after every failure

	// learnAtOnce is how many roads the plan asks for at the same time. The route
	// planner has two workers. After trouble it is only one, until there were some good
	// answers.
	learnAtOnce = 2
	goodAgain   = 20
	slowAnswer  = 10 * time.Second // counts as trouble: the server may have too little memory

	// enoughCities are how many others, the nearest ones, a market has to reach
	// before it gets all its offers. Waiting for every city would take longer with
	// each one that is added. Loads that come later go further.
	enoughCities = 5

	// nearCities are how many others, the nearest ones, get every road that freight
	// can use. To the rest, each cargo has only one. All roads to all cities would
	// be four times as many with every doubling of the map.
	nearCities = 8
)

func (g *Game) newRoadPlan(ctx context.Context) (*roadPlan, error) {
	rows, err := g.db.Query(ctx, `SELECT from_place, to_place, vehicle_class FROM route_cache WHERE from_place IS NOT NULL AND NOT is_replaced`)
	if err != nil {
		return nil, err
	}
	p := &roadPlan{g: g, known: map[way]bool{}, open: map[string]bool{}, starts: map[string]bool{}, stocked: map[string]bool{}, failures: map[way]int{}, ahead: map[way]*question{}, atOnce: learnAtOnce}
	var w way
	if _, err := pgx.ForEachRow(rows, []any{&w.from, &w.to, &w.class}, func() error {
		p.known[w] = true
		p.starts[w.from] = p.starts[w.from] || w.class == routing.Van35
		return nil
	}); err != nil {
		return nil, err
	}
	for city := range g.atlas {
		if g.isBehind(city) {
			continue
		}
		p.cities = append(p.cities, city)
		p.open[city] = p.isReady(city)
	}
	// A random order, because the numbers of the offers would tell how many
	// there are in the next city.
	slices.Sort(p.cities)
	g.rng.Shuffle(len(p.cities), func(i, j int) { p.cities[i], p.cities[j] = p.cities[j], p.cities[i] })
	return p, nil
}

func (p *roadPlan) isReady(city string) bool {
	return !slices.ContainsFunc(p.g.waysToNearest(city, enoughCities), func(w way) bool { return !p.known[w] })
}

// missing lists the roads to learn: first those that the markets need, one
// after the other for each city, until all are open and then to every other
// city. After them come the short ones within the cities, so that every load can
// be reached, then those for the vans, then those over the sea, and then the rest, which brings variety and
// the freight of the seasons and events. A van can work in every city soon after the first truck.
// The last ones are those to the sights, so that all others come as if there were none.
func (p *roadPlan) missing() (queue []way) {
	a, seen := p.g.atlas, map[way]bool{}
	add := func(w way) {
		if !p.known[w] && !seen[w] && !p.g.isClosed(w) {
			queue, seen[w] = append(queue, w), true
		}
	}
	for _, cities := range []int{enoughCities, len(a)} {
		first := map[string][]way{}
		longest := 0
		for _, city := range p.cities {
			first[city] = p.g.waysToNearest(city, cities)
			longest = max(longest, len(first[city]))
		}
		for i := range longest {
			for _, city := range p.cities {
				if i < len(first[city]) {
					add(first[city][i])
				}
			}
			if i == 0 {
				for _, city := range p.cities {
					if ways := p.g.vanWays(city); len(ways) > 0 {
						add(ways[0])
					}
				}
			}
		}
	}
	for _, city := range p.cities {
		there, back := p.g.trainingWays(city)
		for _, w := range slices.Concat(there, back) {
			add(w)
		}
		for _, from := range a[city].placesFor(sim.Truck) {
			for _, to := range a[city].places {
				if from.ID != to.ID && a.startsAt(city, to) {
					add(way{from.ID, to.ID, routing.Artic40})
				}
			}
		}
	}
	for _, city := range p.cities {
		for _, w := range p.g.vanWays(city) {
			add(w)
		}
	}
	over := map[string][]string{} // those over the sea, for most worlds none
	longest := 0
	for _, city := range p.cities {
		over[city], _ = p.g.overSeaFrom(city)
		longest = max(longest, len(over[city]))
	}
	for i := range longest {
		for _, city := range p.cities {
			if i < len(over[city]) {
				for _, w := range p.g.waysTo(city, over[city][i], usualGoods(a[city].sends)) {
					add(w)
				}
			}
		}
	}
	others := map[string][]string{}
	for _, city := range p.cities {
		others[city] = p.g.othersOf(city)
	}
	for i := range len(p.cities) - 1 {
		for _, city := range p.cities {
			if i >= len(others[city]) {
				continue // not every city has a road to all others, and a border can have closed since the plan began
			}
			if i >= nearCities {
				for _, w := range p.g.waysTo(city, others[city][i], a[city].allGoods()) {
					add(w)
				}
				continue
			}
			for _, from := range a[city].places {
				for _, to := range a[others[city][i]].places {
					if a.useful(city, from, to) {
						add(way{from.ID, to.ID, routing.Artic40})
					}
				}
			}
		}
	}
	for _, city := range p.cities {
		for _, w := range p.g.sightWays(city) {
			add(w)
		}
	}
	// One road that always fails must not hold up the others.
	at := make(map[way]int, len(queue))
	for i, w := range queue {
		at[w] = i + setBack*p.failures[w]
	}
	slices.SortStableFunc(queue, func(x, y way) int { return at[x] - at[y] })
	return queue
}

// onlyFailures reports whether the routing engine has failed for every road that
// is still missing.
func (p *roadPlan) onlyFailures() bool {
	return !slices.ContainsFunc(p.missing(), func(w way) bool { return p.failures[w] == 0 })
}

// question is one to the route planner, with the answer when it is there.
type question struct {
	done  chan struct{}
	found routing.Route
	took  time.Duration
	err   error
}

func (q *question) answer(ctx context.Context) (routing.Route, error) {
	select {
	case <-q.done:
		return q.found, q.err
	case <-ctx.Done():
		return routing.Route{}, ctx.Err()
	}
}

func (q *question) isOpen() bool {
	select {
	case <-q.done:
		return false
	default:
		return true
	}
}

// askFor returns the question for the first road of the queue. If nobody has asked it,
// it does so now, and the same for the roads after it, as many as may be open at the
// same time. The plan still takes the roads one after the other, so everything in the
// world happens in the same order, only sooner.
func (p *roadPlan) askFor(ctx context.Context) *question {
	open := 0
	for _, q := range p.ahead {
		if q.isOpen() {
			open++
		}
	}
	for i, w := range p.queue[:min(p.atOnce, len(p.queue))] {
		a, okA := p.g.atlas.place(w.from)
		b, okB := p.g.atlas.place(w.to)
		if p.ahead[w] != nil || i > 0 && open >= p.atOnce || !okA || !okB {
			continue
		}
		p.ahead[w] = p.begin(ctx, w, a.position(), b.position())
		open++
	}
	return p.ahead[p.queue[0]]
}

// begin asks without waiting for the answer.
func (p *roadPlan) begin(ctx context.Context, w way, a, b routing.LonLat) *question {
	q := &question{done: make(chan struct{})}
	go func() {
		defer close(q.done)
		began := time.Now()
		q.err = caught("a question for a road", func() (err error) {
			q.found, err = p.g.askWay(ctx, w, a, b)
			return err
		})
		q.took = time.Since(began)
	}()
	return q
}

// learnFrom decides from an answer how many questions may be open from now on. After an
// error it waits for all others, so that there really is only one.
func (p *roadPlan) learnFrom(ctx context.Context, q *question, err error) {
	isGood := err == nil || errors.Is(err, routing.ErrNoRoute)
	if isGood && (q == nil || q.isOpen() || q.took < slowAnswer) {
		if p.good++; p.good >= goodAgain {
			p.atOnce = learnAtOnce
		}
		return
	}
	p.good, p.atOnce = 0, 1
	if !isGood {
		for _, other := range p.ahead {
			other.answer(ctx)
		}
		clear(p.ahead)
	}
}

// step learns one road and puts the offers on the market that it makes possible.
// It returns false when there is nothing left to do.
func (p *roadPlan) step(ctx context.Context) (bool, error) {
	for _, city := range p.cities {
		if !p.open[city] && p.isReady(city) {
			if err := p.g.stock(ctx, city, true); err != nil {
				return true, err
			}
			p.open[city] = true
		}
	}
	if len(p.queue) == 0 {
		if p.queue = p.missing(); len(p.queue) == 0 {
			return false, nil
		}
	}
	w, asked := p.queue[0], p.askFor(ctx)
	p.queue = p.queue[1:]
	_, err := p.g.roadBy(ctx, w, asked)
	delete(p.ahead, w)
	p.learnFrom(ctx, asked, err)
	switch {
	case errors.Is(err, routing.ErrNoRoute):
		p.queue = nil // another road has to serve the same cargo
		return true, nil
	case err != nil:
		p.failures[w]++
		p.queue = nil
		return true, fmt.Errorf("road from %s to %s: %w", w.from, w.to, err)
	}
	p.known[w] = true
	p.learned++
	city := p.g.atlas.cityOf(w.from)
	if isSight(w.from) || isSight(w.to) {
		return true, nil // the market looks for them now and then, see offerSightLoads
	}
	if w.class == routing.Van35 {
		if p.starts[w.from] && p.stocked[city] {
			return true, nil // it only brings variety
		}
		p.starts[w.from] = true
		p.stocked[city], err = p.g.stockErrands(ctx, city)
		return true, err
	}
	if w.to == p.g.atlas[city].customer() {
		return true, p.g.offerTrainings(ctx)
	}
	if !p.open[city] {
		return true, p.g.stock(ctx, city, false)
	}
	return true, nil
}

// LearnRoads works through the plan until every road is known or ctx ends. Before
// that, it finds the stops at the roads of an older world.
func (g *Game) LearnRoads(ctx context.Context) {
	ctx = inBackground(ctx)
	if err := g.lookAtRoads(ctx); err != nil && ctx.Err() == nil {
		slog.Warn("look for stops", "error", err) // tried again after the roads
	}
	started := time.Now()
	var plan *roadPlan
	knowsMap := false
	for more := true; more && ctx.Err() == nil; {
		var err error
		if plan == nil {
			plan, err = g.newRoadPlan(ctx)
		}
		if err == nil && !knowsMap && len(plan.missing()) > 0 {
			// Otherwise the new roads would count as old, and somebody would ask for
			// them again.
			if _, err = g.lookAtMap(ctx); err == nil {
				err = g.leaveOut(ctx)
			}
			knowsMap = err == nil
		}
		if err == nil {
			more, err = plan.step(ctx)
		}
		if err != nil && ctx.Err() == nil {
			slog.Warn("plan roads", "error", err)
			wait(ctx, retryDelay)
			if plan != nil && plan.onlyFailures() {
				// Nobody knows how long that takes, so go on with the rest.
				soon, cancel := context.WithTimeout(ctx, restAfter)
				if err := g.renewRoads(soon); err != nil && soon.Err() == nil {
					slog.Warn("look for shorter roads", "error", err)
				}
				if err := g.lookForStops(soon); err != nil && soon.Err() == nil {
					slog.Warn("look for stops", "error", err)
				}
				cancel()
			}
		}
	}
	if ctx.Err() == nil && plan.learned > 0 {
		slog.Info("all roads are known", "new", plan.learned, "took", time.Since(started).Round(time.Second))
	}
}
