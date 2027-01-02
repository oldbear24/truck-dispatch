package game

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// Own trains, planes and boats. A line is a way with two stops, and a carrier is what a
// company owns on it. Customers near one stop have orders for customers near the other one. Trucks
// bring the loads to the stop, a carrier takes them along, and trucks bring them on from there. The
// customer pays once, when the last load has arrived.
//
// All lines go the same way through this code. What is different is in sim.LineKind for all of a kind, and in sim.Route,
// in allLines and in lines.Places for one of them. So nothing else may know a line or a stop by its name.
//
// There is a switch, see Config.Lines. If it is off, nothing here plans an event or answers, and
// what has begun stands still.

// LinesMode is whether companies can have trains.
type LinesMode string

const (
	LinesOff  LinesMode = ""
	LinesOn   LinesMode = "true"
	LinesTest LinesMode = "test" // the first trip of each company always has an emergency, and boats are quicker
)

type line struct {
	id    string
	kind  sim.LineKind
	stops [2]string // places. The way leads from the first one to the second.
	way   lines.Way

	sheltered lines.Way // the other way of a ship, behind the islands
	isBehind  bool      // it is on that one, see behindIslands

	own       []places.Place // stops that are no places of the usual game
	alternate *places.Place  // beside the line, where a carrier can end, too. It is only a point.
	nightStop string         // where a take-off or a landing costs more at night
	hasLuck   bool           // of its own for orders. The first three share one with the crews and the emergencies, and so they stay as they are.

	// For one trip: where it lands if it cannot land at its goal, empty for the alternate. And the second runways that it
	// uses, empty for the usual ones.
	elsewhere string
	out, in   string
}

var allLines = []line{
	{id: "rail", kind: sim.Train.On(sim.PragueHamburg), stops: [2]string{"prague-uhrineves", "hamburg-billwerder"}, way: lines.WayOf("rail")},
	{id: "air", kind: sim.Plane.On(sim.PragueVienna), stops: [2]string{"prague-airport", "vienna-airport"}, way: lines.WayOf("air"), own: []places.Place{
		{ID: "prague-airport", City: "prague", Kind: string(sim.Airport), Name: "Prague Airport", Lon: 14.27207, Lat: 50.10778},
		{ID: "vienna-airport", City: "vienna", Kind: string(sim.Airport), Name: "Vienna Airport", Lon: 16.5605, Lat: 48.1206},
	}, alternate: &places.Place{ID: "brno-airport", City: "brno", Name: "Brno Airport", Lon: 16.6944, Lat: 49.1513}, nightStop: "vienna-airport"},
	{id: "river", kind: sim.Boat.On(sim.DresdenMagdeburg), stops: [2]string{"dresden-alberthafen", "magdeburg-hansehafen"}, way: lines.WayOf("river")},

	// New ones come to the end, because the lock for the traffic of a line is its number here.
	{id: "rail-2", kind: sim.Train.On(sim.NurembergVienna), stops: [2]string{"nuremberg-hafen", "vienna-rothneusiedl"}, way: lines.WayOf("rail-2"), hasLuck: true},
	{id: "air-2", kind: sim.Plane.On(sim.BerlinMunich), stops: [2]string{"berlin-airport", "munich-airport"}, way: lines.WayOf("air-2"), own: []places.Place{
		{ID: "berlin-airport", City: "berlin", Kind: string(sim.Airport), Name: "Berlin Airport", Lon: 13.51443, Lat: 52.3864},
		{ID: "munich-airport", City: "munich", Kind: string(sim.Airport), Name: "Munich Airport", Lon: 11.77, Lat: 48.35198},
	}, alternate: &places.Place{ID: "leipzig-airport", City: "leipzig", Name: "Leipzig Airport", Lon: 12.23045, Lat: 51.41282}, nightStop: "berlin-airport", hasLuck: true},
	{id: "river-2", kind: sim.Boat.On(sim.LinzBratislava), stops: [2]string{"linz-stadthafen", "bratislava-palenisko"}, way: lines.WayOf("river-2"), hasLuck: true},
	{id: "rail-3", kind: sim.Train.On(sim.RostockBrno), stops: [2]string{"rostock-seehafen", "brno-horni-herspice"}, way: lines.WayOf("rail-3"), hasLuck: true},
	{id: "air-3", kind: sim.Plane.On(sim.LeipzigBratislava), stops: [2]string{"leipzig-airport", "bratislava-airport"}, way: lines.WayOf("air-3"), own: []places.Place{
		{ID: "leipzig-airport", City: "leipzig", Kind: string(sim.Airport), Name: "Leipzig Airport", Lon: 12.2423, Lat: 51.4086},
		{ID: "bratislava-airport", City: "bratislava", Kind: string(sim.Airport), Name: "Bratislava Airport", Lon: 17.1942, Lat: 48.1649},
	}, alternate: &places.Place{ID: "prague-airport", City: "prague", Name: "Prague Airport", Lon: 14.2424, Lat: 50.10665}, hasLuck: true},
	{id: "river-3", kind: sim.Boat.On(sim.MagdeburgHamburg), stops: [2]string{"magdeburg-hansehafen", "hamburg-altenwerder"}, way: lines.WayOf("river-3"), hasLuck: true},
	{id: "sea-1", kind: sim.Ship.On(sim.LuebeckHelsinki), stops: [2]string{"luebeck-skandinavienkai", "helsinki-vuosaari"}, way: lines.WayOf("sea-1"), sheltered: lines.WayOf("sea-1-behind"), hasLuck: true},
	{id: "rail-4", kind: sim.Train.On(sim.HelsinkiOulu), stops: [2]string{"helsinki-vuosaari", "oulu-oritkari"}, way: lines.WayOf("rail-4"), hasLuck: true},
	{id: "air-4", kind: sim.Plane.On(sim.HelsinkiRovaniemi), stops: [2]string{"helsinki-airport", "rovaniemi-airport"}, way: lines.WayOf("air-4"), own: []places.Place{
		{ID: "helsinki-airport", City: "helsinki", Kind: string(sim.Airport), Name: "Helsinki Airport", Lon: 24.9351, Lat: 60.3106},
		{ID: "rovaniemi-airport", City: "rovaniemi", Kind: string(sim.Airport), Name: "Rovaniemi Airport", Lon: 25.8419, Lat: 66.5708},
	}, alternate: &places.Place{ID: "oulu-airport", City: "oulu", Name: "Oulu Airport", Lon: 25.33063, Lat: 64.93618}, hasLuck: true},
}

// sameKind are the ids of all lines of the same kind, with this one.
func (l line) sameKind() (ids []string) {
	for _, x := range allLines {
		if x.kind.ID == l.kind.ID {
			ids = append(ids, x.id)
		}
	}
	return ids
}

// orderLuck is the luck for orders at a stop. A line with its own one gets it from the facts, so no other line notices it.
func (g *Game) orderLuck(l line, stop string, facts ...int64) *rand.Rand {
	if !l.hasLuck {
		return g.luck
	}
	return g.lineLuck("orders "+l.id+" "+stop, facts...)
}

// hasStop reports whether a carrier can stand somewhere.
func (l line) hasStop(id string) bool {
	return slices.Contains(l.stops[:], id) || l.alternate != nil && l.alternate.ID == id
}

func (l line) other(stop string) string {
	if stop == l.stops[0] {
		return l.stops[1]
	}
	return l.stops[0]
}

var (
	ErrOrderGone   = errors.New("somebody else has taken this order, or it waits no longer")
	ErrOrderOver   = errors.New("this order is not yours any more")
	ErrLoadsMove   = errors.New("one of the loads is on its way, so wait until it has arrived")
	ErrLoadNotHere = errors.New("one of the loads is not there any more")
	ErrCarrierBusy = errors.New("this one has a trip already")
	ErrDeparted    = errors.New("it is too late for this departure, choose another one")
	ErrNoQuestion  = errors.New("there is nothing to decide, or somebody has decided already")
)

const (
	lineOffers = "line_offers" // new orders at a stop
	lineStep   = "line_step"   // something is due on the trip of a carrier
	lineTruck  = "line_truck"  // a hired truck arrives

	linesLock = 7_283_005 // any constant, together with the id of a company
	signsLock = 7_283_006 // the same for all companies
)

// lockLines lets only one transaction at a time change the carriers, orders and stored loads of a
// company. It comes after the locks of a trip and of a truck, and before those of the trailers, the
// yards and the markets.
func lockLines(ctx context.Context, tx pgx.Tx, companyID int64) error {
	_, err := tx.Exec(ctx, `SELECT pg_advisory_xact_lock($1, $2)`, int32(linesLock), int32(companyID%math.MaxInt32))
	return err
}

// HasLines reports whether companies can have trains here.
func (g *Game) HasLines() bool { return len(g.openNow()) > 0 }

func (g *Game) line(id string) (line, error) {
	i := slices.IndexFunc(g.lines, func(l line) bool { return l.id == id })
	if i < 0 || !g.isLineOpen(g.lines[i]) {
		return line{}, fmt.Errorf("line: %w", ErrNotFound)
	}
	return g.lines[i], nil
}

// lineFor is a line as it is for one model of its trains, planes or boats.
func (g *Game) lineFor(id, model string) (line, error) {
	l, err := g.line(id)
	if err == nil {
		l.kind = l.kind.With(model)
	}
	return l, err
}

// lineOn is the line of a trip, as it was when the trip was planned.
func (g *Game) lineOn(t carrierTrip) (line, error) {
	l, err := g.lineFor(t.line, t.model)
	return l.on(t), err
}

// on is a line as a trip knows it. A new map can make the way shorter, and a new rule can ask for more water below the
// keel. A trip that was planned before keeps what it had, so that nothing about it changes.
func (l line) on(t carrierTrip) line {
	if t.way != nil && *t.way == shelteredWay {
		l = l.behindIslands()
	}
	if t.trouble != nil {
		l.kind.Emergency = l.kind.EmergencyOf(*t.trouble)
	}
	if t.wayMeters != 0 {
		l.way = l.way.Before(t.wayMeters)
	}
	if t.elsewhere != nil {
		l.elsewhere = *t.elsewhere
	}
	if w := l.kind.Water; w != nil && w.KeelCm != t.keelCm {
		old := *w
		old.KeelCm = t.keelCm
		l.kind.Water = &old
	}
	return l
}

// keelCm is how much water has to stay free below a boat, 0 for all others.
func (l line) keelCm() int {
	if l.kind.Water == nil {
		return 0
	}
	return l.kind.Water.KeelCm
}

// today turns the parts of a time table into the metres of the way of today. A part that goes over the place from where
// on the two differ becomes two parts.
func (l line) today(parts []LinePart) []LinePart {
	kink := l.way.Kink()
	if kink == 0 {
		return parts
	}
	list := make([]LinePart, 0, len(parts)+1)
	for _, p := range parts {
		if a, b := p.FromMeters, p.ToMeters; min(a, b) < kink && kink < max(a, b) {
			first := p
			first.FromMeters, first.ToMeters, p.FromMeters = l.way.Today(a), kink, kink
			first.EndsAt = p.StartsAt + int64(math.Round(float64(p.EndsAt-p.StartsAt)*float64(kink-a)/float64(b-a)))
			p.StartsAt = first.EndsAt
			list = append(list, first)
		}
		p.FromMeters, p.ToMeters = l.way.Today(p.FromMeters), l.way.Today(p.ToMeters)
		list = append(list, p)
	}
	return list
}

// anyLine also finds one while the switch is off. Trucks bring the loads that they have anyway.
func (g *Game) anyLine(id string) (line, error) {
	i := slices.IndexFunc(allLines, func(l line) bool { return l.id == id })
	if i < 0 {
		return line{}, fmt.Errorf("line: %w", ErrNotFound)
	}
	return allLines[i], nil
}

// hasBothEnds reports whether the cities of both stops are on the map of this world.
func (g *Game) hasBothEnds(l line) bool {
	for _, stop := range l.stops {
		city := g.atlas.cityOf(stop)
		if i := slices.IndexFunc(l.own, func(p places.Place) bool { return p.ID == stop }); i >= 0 && g.atlas[l.own[i].City] != nil {
			city = l.own[i].City
		}
		if city == "" {
			return false
		}
	}
	return true
}

// ready gives the rules of a line its places on the map.
func (g *Game) ready(l line) line {
	if l = l.withPlaces(); g.isLineTest && (l.kind.Water != nil || l.kind.Sea != nil) {
		l.kind.Way.Quick = quickTestBoats // like the own boats
	}
	return l
}

// openLines finds the lines whose two stops are on the map of this world, and lets everything go on
// that has waited. Steps that are planned already come twice then, and count once. A line with an end behind a closed
// border is known, but nothing happens there until that opens.
func (g *Game) openLines(ctx context.Context, mode LinesMode, only ...string) error {
	switch mode {
	case LinesOff:
		return nil
	case LinesOn, LinesTest:
	default:
		return fmt.Errorf("OWN_LINES must be true, test or empty, got %q", mode)
	}
	g.isLineTest = mode == LinesTest
	for _, l := range allLines {
		if len(only) > 0 && !slices.Contains(only, l.id) {
			continue
		}
		if !g.hasBothEnds(l) {
			continue
		}
		for _, p := range l.own {
			if slices.ContainsFunc(g.atlas[p.City].places, func(x Place) bool { return x.ID == p.ID }) {
				continue // it is there already
			}
			if _, err := g.db.Exec(ctx, `INSERT INTO place (id, city_id, kind, name, lon, lat) VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (id) DO NOTHING`, p.ID, p.City, p.Kind, p.Name, p.Lon, p.Lat); err != nil {
				return err
			}
			g.atlas[p.City].places = append(g.atlas[p.City].places, Place{ID: p.ID, Name: p.Name, Kind: sim.PlaceKind(p.Kind), Lon: p.Lon, Lat: p.Lat})
		}
		g.lines = append(g.lines, g.ready(l))
	}
	g.lineNews.Store(g.now().UnixMilli())
	for _, l := range g.openNow() {
		if err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error { return g.placesFromBefore(ctx, tx, l) }); err != nil {
			return err
		}
	}
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		now := g.now()
		if err := g.completeCarriers(ctx, tx); err != nil {
			return err
		}
		if err := goOnWithLeases(ctx, tx); err != nil {
			return err
		}
		if err := goOnWithDebts(ctx, tx); err != nil {
			return err
		}
		if err := g.goOnWithWaiting(ctx, tx); err != nil {
			return err
		}
		if err := startCarrierAds(ctx, tx, now); err != nil {
			return err
		}
		if err := g.startCarrierFinds(ctx, tx); err != nil {
			return err
		}
		if err := g.beginOffers(ctx, tx); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `SELECT `+carrierTripRow+` FROM carrier_trip t JOIN carrier c ON c.id = t.carrier_id WHERE t.state IN ('planned', 'underway')`)
		if err != nil {
			return err
		}
		trips, err := pgx.CollectRows(rows, scanCarrierTrip)
		if err != nil {
			return err
		}
		for _, t := range trips {
			l, err := g.lineOn(t)
			if err != nil {
				continue
			}
			if err := g.nextLineStep(ctx, tx, l, t); err != nil {
				return err
			}
		}
		rows, err = tx.Query(ctx, `SELECT id, arrives_at FROM line_load WHERE arrives_at IS NOT NULL`)
		if err != nil {
			return err
		}
		type hired struct {
			ID int64
			At time.Time
		}
		coming, err := pgx.CollectRows(rows, pgx.RowToStructByPos[hired])
		if err != nil {
			return err
		}
		for _, h := range coming {
			if err := schedule(ctx, tx, h.At, lineTruck, lineTruckPayload{h.ID, h.At.UnixMilli()}); err != nil {
				return err
			}
		}
		return nil
	})
}

// beginOffers lets customers come to all lines that are open, if they do not come already.
func (g *Game) beginOffers(ctx context.Context, tx pgx.Tx) error {
	for _, l := range g.openNow() {
		for _, stop := range l.stops {
			if _, err := tx.Exec(ctx, `INSERT INTO game_event (run_at, kind, payload) SELECT $1, $2, $3::jsonb
				WHERE NOT EXISTS (SELECT FROM game_event WHERE done_at IS NULL AND kind = $2 AND payload = $3::jsonb)`, g.now(), lineOffers, lineOffersPayload{l.id, stop}); err != nil {
				return err
			}
		}
	}
	return nil
}

// LineNews is another number than before when something has changed on the lines that the company
// can see. Without lines, it is nil.
func (g *Game) LineNews(companyID int64) *int64 {
	if !g.HasLines() {
		return nil
	}
	n := g.lineNewsAll.Load()
	if own, ok := g.lineNewsOf.Load(companyID); ok {
		n = max(n, own.(int64))
	}
	return &n
}

// tellLines lets a company read its lines again, or everybody if that is 0.
func (g *Game) tellLines(companyID int64) {
	n := g.lineNews.Add(1)
	if companyID == 0 {
		g.lineNewsAll.Store(n)
		g.OnTruckChange(0)
		return
	}
	g.lineNewsOf.Store(companyID, n)
	g.OnNextChange(companyID, 0)
}

// trucksOnLines is for a change of a truck that may have a load of a line.
func (g *Game) trucksOnLines(companyID int64) {
	if g.HasLines() {
		g.tellLines(companyID)
	}
}

// onLines carries out a command of a player. Repeating it with the same key changes nothing and
// gives the same result.
func (g *Game) onLines(ctx context.Context, companyID int64, key string, request map[string]any, command func(tx pgx.Tx) (int64, error)) (int64, error) {
	if !g.HasLines() {
		return 0, ErrNotFound
	}
	result, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (int64, error) {
		if err := lockLines(ctx, tx, companyID); err != nil {
			return 0, err
		}
		return command(tx)
	})
	if err == nil {
		g.tellLines(companyID)
		g.wakeWorker()
	}
	return result, err
}

// BuyCarrier buys a train, which stands at one of the two stops then. It returns its id.
func (g *Game) BuyCarrier(ctx context.Context, companyID int64, lineID, model, stop string, price sim.Money, key string) (int64, error) {
	l, err := g.line(lineID)
	if err != nil {
		return 0, err
	}
	m, ok := l.kind.Sold(model)
	if !ok || !slices.Contains(l.stops[:], stop) {
		return 0, Invalid("choose a model and one of the two stops from the list")
	}
	return g.onLines(ctx, companyID, key, map[string]any{"do": "buy carrier", "line": lineID, "model": model, "stop": stop, "price": price}, func(tx pgx.Tx) (id int64, err error) {
		if price != m.Price {
			return 0, ErrOtherPrice
		}
		if id, err = g.receiveCarrier(ctx, tx, companyID, l, m, stop, nil, price, nil); err != nil {
			return 0, err
		}
		return id, g.spendOn(ctx, tx, companyID, "carrier", about{carrier: &id, what: m.Name}, entry{"lines", -price})
	})
}

// learnLineRoads asks for the roads between the stops and the customers near them, so that orders
// can use them. It runs in the background.
func (g *Game) learnLineRoads(ctx context.Context) {
	ctx = inBackground(ctx)
	known := map[string]bool{}
	for ctx.Err() == nil {
		for _, l := range g.openNow() {
			if !known[l.id] {
				known[l.id] = true
				g.learnRoadsOf(ctx, l)
			}
		}
		if len(known) == len(g.lines) {
			return
		}
		wait(ctx, lookAgain) // a border can still open, also because of another server
	}
}

func (g *Game) learnRoadsOf(ctx context.Context, l line) {
	class := roadClass[l.kind.Vehicle.ID]
	for _, stop := range l.stops {
		for _, p := range g.customersNear(l, stop) {
			for _, w := range []way{{p.ID, stop, class}, {stop, p.ID, class}} {
				for ctx.Err() == nil {
					if _, err := g.road(ctx, w); err == nil || !errors.Is(err, routing.ErrUnavailable) {
						break // it is known now, or there is none
					}
					wait(ctx, retryDelay)
				}
			}
		}
	}
	g.wakeWorker()
}

// customersNear are the places that can send something along a line, without the stop itself.
func (g *Game) customersNear(l line, stop string) (list []Place) {
	at, home := g.placeOf(stop), g.atlas.cityOf(stop)
	for city, t := range g.atlas {
		if g.isBehind(city) {
			continue
		}
		for _, p := range t.placesFor(l.kind.Vehicle) {
			if km := math.Hypot((p.Lon-at.Lon)*math.Cos(at.Lat*math.Pi/180), p.Lat-at.Lat) * 111.2; p.ID != stop && (city == home || km <= l.kind.Orders.Within) {
				list = append(list, p)
			}
		}
	}
	slices.SortFunc(list, func(a, b Place) int { return cmp.Compare(a.ID, b.ID) })
	return list
}

func (g *Game) placeOf(id string) Place {
	if t := g.atlas[g.atlas.cityOf(id)]; t != nil {
		if i := slices.IndexFunc(t.places, func(p Place) bool { return p.ID == id }); i >= 0 {
			return t.places[i]
		}
	}
	return Place{}
}
