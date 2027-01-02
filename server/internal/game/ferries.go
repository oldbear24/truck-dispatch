package game

import (
	"cmp"
	"context"
	"errors"
	"log/slog"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// A ferry is a part of a road: the road to one port, the sea, and the road from the other port, all in one leg. So
// everything that looks at a road, a stop or a driving time works as on land. The timetable comes from sim.Ferries, and
// the plan of a trip looks for the ferry that it really gets.

// PortKind is the kind of a stop where a ferry leaves. Nothing else ever happens there.
const PortKind = "port"

// stopByID also knows the ports of the ferries, which are on no list of stops.
func stopByID(id string) (stops.Stop, bool) {
	if s, ok := stops.ByID(id); ok {
		return s, true
	}
	for _, f := range sim.Ferries {
		for _, p := range f.Ports {
			if p.ID == id {
				return stops.Stop{ID: p.ID, Kind: PortKind, Name: p.Name, Near: p.Near, Trucks: true, Lon: p.Lon, Lat: p.Lat, Country: p.Country}, true
			}
		}
	}
	return stops.Stop{}, false
}

// portsBeside returns both ports of the sea that ends at a point of a road, as stops of that road.
func portsBeside(landed routing.Point) []roadStop {
	least, list := math.Inf(1), []roadStop{}
	at := landed.Drive.Milliseconds()
	for _, f := range sim.Ferries {
		for i, p := range f.Ports {
			if d := routing.Distance(portAt(p), landed.LonLat); d < least {
				least, list = d, []roadStop{{ID: f.Ports[1-i].ID, At: at - sim.Landed.Milliseconds()}, {ID: p.ID, At: at}}
			}
		}
	}
	return list
}

func portAt(p sim.FerryPort) routing.LonLat { return routing.LonLat{Lon: p.Lon, Lat: p.Lat} }

const atThePort = 3_000 // metres

// landAt returns the land of the port that is right there, or that of the nearest city.
func (g *Game) landAt(at routing.LonLat) (land string) {
	for _, f := range sim.Ferries {
		for _, p := range f.Ports {
			if routing.Distance(at, portAt(p)) < atThePort {
				return p.Land
			}
		}
	}
	least := math.Inf(1)
	for _, t := range g.atlas {
		if d := routing.Distance(at, routing.LonLat{Lon: t.lon, Lat: t.lat}); d < least {
			land, least = t.land, d
		}
	}
	return land
}

// half is a road to or from a port. Very many ways over the sea share them.
type half struct {
	from, to routing.LonLat
	class    string
}

const (
	inThePort  = 100.0            // metres. Nobody asks for a road there.
	besidePort = 300.0            // Here, both can be at the same point of a road, which is no road for the route planner.
	onTheQuay  = 24 * time.Second // that it takes to drive on board from there, or off
	quayMeters = 100
)

// onQuay is the way of a vehicle that stands in the port already, or stays there.
func (h half) onQuay() routing.Route {
	return routing.Route{Meters: quayMeters, Drive: onTheQuay, Points: []routing.Point{{LonLat: h.from}, {LonLat: h.to, Drive: onTheQuay}}}
}

// toPort asks for such a road only once. Nobody needs it again after all roads are known, and the next server asks again.
func (g *Game) toPort(ctx context.Context, h half) (routing.Route, error) {
	far := routing.Distance(h.from, h.to)
	if far < inThePort {
		return h.onQuay(), nil
	}
	if r, ok := g.halves.Load(h); ok {
		return r.(routing.Route), nil
	}
	r, err := g.ask(ctx, h.from, h.to, h.class)
	if err == nil && (len(r.Points) < 2 || r.Drive <= 0) {
		err = routing.ErrNoRoute
	}
	if errors.Is(err, routing.ErrNoRoute) && far < besidePort {
		return h.onQuay(), nil
	}
	if err == nil && r.HasFerry { // a real ship, over the sea and back, because no road leads away from this point
		slog.Warn("no road leads to or from a port, so nobody can use its ferry", "from", h.from, "to", h.to, "vehicle", h.class, "km", r.Meters/1000)
		err = routing.ErrNoRoute
	}
	if err == nil {
		g.halves.Store(h, r)
	}
	return r, err
}

// overSea returns the quickest way from one land to another, with the sea in the middle.
func (g *Game) overSea(ctx context.Context, a, b routing.LonLat, from, to, class string) (best routing.Route, err error) {
	least := time.Duration(math.MaxInt64)
	failure := error(routing.ErrNoRoute)
	ferries, sides := sim.FerriesBetween(from, to)
	for i, f := range ferries {
		if !g.sails(f) {
			continue
		}
		side := sides[i]
		first, err := g.toPort(ctx, half{a, portAt(f.Ports[side]), class})
		if err == nil {
			var last routing.Route
			if last, err = g.toPort(ctx, half{portAt(f.Ports[1-side]), b, class}); err == nil {
				if r := joinedBySea(f, side, first, last); r.Drive+f.Sails[side].Takes < least {
					best, least = r, r.Drive+f.Sails[side].Takes
				}
				continue
			}
		}
		if !errors.Is(err, routing.ErrNoRoute) {
			failure = err
		}
	}
	if least == math.MaxInt64 {
		return best, failure
	}
	return best, nil
}

// joinedBySea makes one road out of two. All points of the sea have the driving time of the port, and only the other
// port has a little more, see sim.Landed.
func joinedBySea(f sim.Ferry, side int, first, last routing.Route) routing.Route {
	r := routing.Route{Meters: first.Meters + last.Meters, Drive: first.Drive + sim.Landed + last.Drive, Points: slices.Clone(first.Points), Sea: &routing.Sea{Ferry: f.ID, From: side, AtMs: first.Drive.Milliseconds()}}
	// In whole milliseconds, as it is stored.
	at := time.Duration(r.Sea.AtMs) * time.Millisecond
	r.Points[len(r.Points)-1].Drive = at
	way := slices.Clone(f.Way)
	if side == 1 {
		slices.Reverse(way)
	}
	for _, p := range way {
		r.Points = append(r.Points, routing.Point{LonLat: routing.LonLat{Lon: p[0], Lat: p[1]}, Drive: at})
	}
	for _, p := range last.Points {
		p.Drive += at + sim.Landed
		r.Points = append(r.Points, p)
	}
	return r
}

// nextTo returns the open cities nearest to a port, on its side of the sea.
func (g *Game) nextTo(p sim.FerryPort, n int) (list []string) {
	for id, t := range g.atlas {
		if t.land == p.Land && len(t.places) > 0 && g.isOpen(id) {
			list = append(list, id)
		}
	}
	far := func(id string) float64 {
		return routing.Distance(portAt(p), routing.LonLat{Lon: g.atlas[id].lon, Lat: g.atlas[id].lat})
	}
	slices.SortFunc(list, func(x, y string) int { return cmp.Or(cmp.Compare(far(x), far(y)), cmp.Compare(x, y)) })
	return list[:min(n, len(list))]
}

// overSeaFrom returns the cities to which a city sends loads over the sea, and how many wait there at most. The nearest
// ones to the port come first, then a few far away. All others send none, or there would be very many roads.
func (g *Game) overSeaFrom(city string) (others []string, loads int) {
	t := g.atlas[city]
	if t == nil || !g.isOpen(city) {
		return nil, 0
	}
	for _, f := range sim.Ferries {
		if !g.sails(f) {
			continue
		}
		for i, p := range f.Ports {
			switch {
			case p.Land != t.land:
				continue
			case slices.Contains(g.nextTo(p, f.Near[i]), city):
				loads = max(loads, sim.SeaLoads)
			case slices.Contains(f.Far[i], city):
				loads = max(loads, sim.FarSeaLoads)
			default:
				continue
			}
			for _, id := range slices.Concat(g.nextTo(f.Ports[1-i], f.Near[1-i]), f.Far[1-i]) {
				if o := g.atlas[id]; o != nil && o.land == f.Ports[1-i].Land && g.isOpen(id) && !slices.Contains(others, id) {
					others = append(others, id)
				}
			}
		}
	}
	return others, loads
}

// offerOverSea puts loads over the sea on the market of a city, on top of all others. They have luck of their own, so
// the usual market does not notice them. The caller has locked the market.
func (g *Game) offerOverSea(ctx context.Context, tx pgx.Tx, city string, now time.Time) error {
	_, most := g.overSeaFrom(city)
	if most == 0 {
		return nil
	}
	l, err := g.lanesOver(ctx, tx, city, true)
	if err != nil || len(l.roads) == 0 {
		return err
	}
	var open int
	if err := tx.QueryRow(ctx, `SELECT count(*) FROM freight WHERE over_sea AND trailer = $3 AND from_city = $1 AND company_id IS NULL AND expires_at > $2`, city, now, sim.Curtain).Scan(&open); err != nil {
		return err
	}
	var offers []invention
	for range sim.RestockSea(g.seas, open, most) {
		if o, ok := l.invent(g.seas, sim.NewOffer); ok { // never too heavy
			offers = append(offers, o)
		}
	}
	near := g.besidePorts(city)
	for _, t := range sim.Trailers {
		if len(near) == 0 || t.Kind == sim.Curtain {
			continue
		}
		x := l
		x.cities, x.goods = l.buyers, slices.DeleteFunc(slices.Clone(l.special), func(c sim.Good) bool { return c.Trailer != t.Kind })
		var has bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM freight WHERE over_sea AND trailer = $3 AND from_city = ANY ($1) AND company_id IS NULL AND expires_at > $2)`, near, now, t.Kind).Scan(&has); err != nil {
			return err
		}
		if has || g.seas.Float64() >= sim.SpecialSeaChance {
			continue
		}
		if o, ok := x.invent(g.seas, sim.NewOffer); ok {
			offers = append(offers, o)
		}
	}
	return g.publish(ctx, tx, city, now, offers)
}

// besidePorts returns all cities next to the same ports as this one. Together, they have a load for each special trailer.
func (g *Game) besidePorts(city string) (list []string) {
	for _, f := range sim.Ferries {
		for i, p := range f.Ports {
			if near := g.nextTo(p, f.Near[i]); g.sails(f) && slices.Contains(near, city) {
				list = append(list, near...)
			}
		}
	}
	return list
}

// seaGoods are what a city can send over the sea. Only those next to a port have some for special trailers.
func (g *Game) seaGoods(city string) []goods {
	t := g.atlas[city]
	if len(g.besidePorts(city)) == 0 {
		return usualGoods(t.sends)
	}
	return usualGoods(slices.Concat(t.sends, t.more))
}

// crossing is the sea of a leg for a vehicle that departs at some moment, or nil for a leg on land.
func (g *Game) crossing(l leg, departs time.Time, length float64) *sim.Crossing {
	if l.Sea == nil {
		return nil
	}
	f, ok := sim.FerryByID(l.Sea.Ferry)
	if !ok {
		return nil
	}
	game := g.clock.Game(departs)
	c := f.Crossing(l.Sea.From, ms(l.Sea.AtMs), game.Sub(game.Truncate(24*time.Hour)), length)
	c.Stop = slices.IndexFunc(l.Stops, func(s roadStop) bool { return s.ID == f.Ports[l.Sea.From].ID }) + 1
	return c
}

// seaFacts is what a trip has promised about the sea of one leg when it departed.
type seaFacts struct {
	Leg    int       `json:"leg"`
	Fare   sim.Money `json:"fare"`
	Leaves int64     `json:"leaves"` // milliseconds
}

// setSail tells the planner about the sea on the legs of a trip.
func (g *Game) setSail(p plan, work []sim.Leg) {
	for i, l := range p.legs {
		// Another trailer that it fetches on the way is behind it from then on.
		c := g.crossing(l, p.departs, p.vehicle.Length(p.trailer != nil || p.crew.Trailer.Kind != "" || p.fetch != nil && i > p.fetch.After))
		if c == nil {
			continue
		}
		if n := slices.IndexFunc(p.sea, func(s seaFacts) bool { return s.Leg == i }); n >= 0 {
			c.Fare = p.sea[n].Fare
		}
		c.Closes += p.comesLater[i]
		work[i].Sea = c
	}
}

// fares is what the ferries cost on which the vehicle really goes.
func fares(segments []sim.Segment, work []sim.Leg) (sum sim.Money) {
	for _, s := range segments {
		if s.Kind == sim.AtSea && s.Leg < len(work) && work[s.Leg].Sea != nil {
			sum += work[s.Leg].Sea.Fare
		}
	}
	return sum
}

// seaPays is what customers usually pay for the ferries on some legs.
func seaPays(legs []leg) (sum sim.Money) {
	for _, l := range legs {
		if l.Sea != nil {
			f, _ := sim.FerryByID(l.Sea.Ferry)
			sum += f.Pays
		}
	}
	return sum
}

// FerryTrip is a way over the sea on a trip.
type FerryTrip struct {
	Ferry    string       `json:"ferry"`
	From     int          `json:"from"` // the port, 0 or 1
	Leg      int          `json:"leg"`
	InPortAt int64        `json:"inPortAt"`
	LeavesAt int64        `json:"leavesAt"`
	LandsAt  int64        `json:"landsAt"`
	Price    *sim.Money   `json:"price"`    // null for other companies, like all below
	InHandMs *int64       `json:"inHandMs"` // real time from its arrival until the port closes
	Planned  *int64       `json:"planned"`  // when the ferry left that it has missed, null for most
	Missed   *MissedFerry `json:"missed"`   // only in a quote
}

// MissedFerry is what happens if a vehicle comes too late for the ferry of its plan.
type MissedFerry struct {
	LeavesAt  int64     `json:"leavesAt"`
	ArrivesAt int64     `json:"arrivesAt"`
	Income    sim.Money `json:"income"`
	Profit    sim.Money `json:"profit"`
}

// ferriesOn lists the ferries of a trip from its stages, as everybody may see them.
func (g *Game) ferriesOn(legs []LegView, segments []SegmentView) []FerryTrip {
	var list []FerryTrip
	for i, s := range segments {
		if s.Kind != string(sim.AtSea) || s.Leg >= len(legs) || legs[s.Leg].Sea == nil {
			continue
		}
		t := FerryTrip{Ferry: legs[s.Leg].Sea.Ferry, From: legs[s.Leg].Sea.From, Leg: s.Leg, InPortAt: s.StartsAt, LeavesAt: s.StartsAt, LandsAt: s.EndsAt}
		if i > 0 && segments[i-1].Kind == string(sim.Harbour) && segments[i-1].Leg == s.Leg {
			t.InPortAt = segments[i-1].StartsAt
		}
		list = append(list, t)
	}
	return list
}

// ownFerries adds what only the company may know. All prices together are that of the trip.
func (g *Game) ownFerries(list []FerryTrip, paid sim.Money, promised []seaFacts) []FerryTrip {
	for i := range list {
		t := &list[i]
		if f, ok := sim.FerryByID(t.Ferry); ok {
			t.InHandMs = new(t.LeavesAt - g.clock.Real(f.Closes).Milliseconds() - t.InPortAt)
		}
		t.Price = new(paid / sim.Money(len(list)))
		if n := slices.IndexFunc(promised, func(s seaFacts) bool { return s.Leg == t.Leg }); n >= 0 {
			t.Price = &promised[n].Fare
			if promised[n].Leaves > 0 && promised[n].Leaves < t.LeavesAt {
				t.Planned = &promised[n].Leaves
			}
		}
	}
	return list
}

// ferriesOfPlan lists those of a plan that its company asks about, with what happens if it misses one.
func (g *Game) ferriesOfPlan(p plan) []FerryTrip {
	var legs []LegView
	for _, l := range p.legs {
		legs = append(legs, l.LegView)
	}
	list := g.ownFerries(g.ferriesOn(legs, g.views(p)), p.costs.Ferry, p.promisesOfSea(g))
	for i := range list {
		list[i].Planned = nil
		x := p
		x.comesLater = map[int]time.Duration{list[i].Leg: g.gameTime(time.Duration(*list[i].InHandMs)*time.Millisecond) + time.Minute}
		x = g.calculate(x)
		if late := g.ferriesOn(legs, g.views(x)); i < len(late) {
			list[i].Missed = &MissedFerry{late[i].LeavesAt, x.arrives(g.clock).UnixMilli(), x.income(g.clock), x.profit(g.clock)}
		}
	}
	return list
}

// promisesOfSea is what a plan says about its ferries now.
func (p plan) promisesOfSea(g *Game) (list []seaFacts) {
	if p.sea != nil {
		return p.sea
	}
	for _, s := range p.segments {
		if s.Kind != sim.AtSea {
			continue
		}
		c := g.crossing(p.legs[s.Leg], p.departs, p.vehicle.Length(p.trailer != nil || p.crew.Trailer.Kind != "" || p.fetch != nil && s.Leg > p.fetch.After))
		list = append(list, seaFacts{s.Leg, c.Fare, p.departs.Add(g.clock.Real(s.Start)).UnixMilli()})
	}
	return list
}

// nextFerry is when the next ferry of a trip leaves that it will take, or nil.
func (g *Game) nextFerry(p plan) *int64 {
	for _, s := range p.segments {
		if at := p.departs.Add(g.clock.Real(s.Start)); s.Kind == sim.AtSea && at.After(g.now()) {
			return new(at.UnixMilli())
		}
	}
	return nil
}

// LifeFerry is a ferry in the diary of a vehicle.
type LifeFerry struct {
	Ferry   string `json:"ferry"`
	Trips   int    `json:"trips"`
	FirstAt int64  `json:"firstAt"`
}

func lifeFerries(ctx context.Context, tx pgx.Tx, truckID int64) ([]LifeFerry, error) {
	rows, err := tx.Query(ctx, `SELECT r.sea->>'ferry', count(*), min(s.starts_at) AS first_at FROM trip t JOIN trip_segment s ON s.trip_id = t.id AND s.kind = $2
			JOIN trip_leg l ON l.trip_id = t.id AND l.seq = s.leg JOIN route_cache r ON r.id = l.route_id AND r.sea IS NOT NULL
		WHERE t.truck_id = $1 AND t.state = 'done' GROUP BY 1 ORDER BY first_at`, truckID, string(sim.AtSea))
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, func(row pgx.CollectableRow) (f LifeFerry, err error) {
		var at time.Time
		err = row.Scan(&f.Ferry, &f.Trips, &at)
		f.FirstAt = at.UnixMilli()
		return f, err
	})
}

// FerryView is a ferry as everybody knows it.
type FerryView struct {
	ID     string       `json:"id"`
	Name   string       `json:"name"`
	Ports  [2]PortView  `json:"ports"`
	Sails  [2]SailView  `json:"sails"`
	Way    [][2]float64 `json:"way"`
	Meters int64        `json:"meters"`
}

type PortView struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	City string  `json:"city"`
	Lon  float64 `json:"lon"`
	Lat  float64 `json:"lat"`
}

// SailView has minutes of the game.
type SailView struct {
	LeavesAt int `json:"leavesAt"` // after midnight
	Takes    int `json:"takes"`
	Closes   int `json:"closes"` // before the departure
}

// sails reports whether there is an open city on both sides.
func (g *Game) sails(f sim.Ferry) bool {
	for _, p := range f.Ports {
		isThere := false
		for id, t := range g.atlas {
			isThere = isThere || t.land == p.Land && len(t.places) > 0 && g.isOpen(id)
		}
		if !isThere {
			return false
		}
	}
	return true
}

// Ferries returns those that connect two lands with open cities.
func (g *Game) Ferries() []FerryView {
	list := []FerryView{}
	for _, f := range sim.Ferries {
		if !g.sails(f) {
			continue
		}
		v := FerryView{ID: f.ID, Name: f.Name}
		v.Way = append(v.Way, [2]float64{f.Ports[0].Lon, f.Ports[0].Lat})
		v.Way = append(append(v.Way, f.Way...), [2]float64{f.Ports[1].Lon, f.Ports[1].Lat})
		for i := 1; i < len(v.Way); i++ {
			a, b := v.Way[i-1], v.Way[i]
			v.Meters += int64(routing.Distance(routing.LonLat{Lon: a[0], Lat: a[1]}, routing.LonLat{Lon: b[0], Lat: b[1]}))
		}
		for i, p := range f.Ports {
			v.Ports[i] = PortView{p.ID, p.Name, p.City, p.Lon, p.Lat}
			v.Sails[i] = SailView{int(f.Sails[i].LeavesAt.Minutes()), int(f.Sails[i].Takes.Minutes()), int(f.Closes.Minutes())}
		}
		list = append(list, v)
	}
	return list
}
