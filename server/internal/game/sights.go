package game

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Sights are beautiful places near a city. A van gets there only with a special load, which
// comes now and then on top of the small loads of the city and counts nowhere there. All luck
// about them has a source of its own, so the usual market does not notice them.

// ErrSightClosed is for a load that would arrive while no road leads to its goal.
var ErrSightClosed = errors.New("this place is closed in winter, and the van would not be there in time")

// ErrSightForVans is for an empty trip to a sight that this vehicle cannot make.
var ErrSightForVans = errors.New("only a van in the city beside it can drive there")

// SpecialPlace is a sight, as everybody may know it.
type SpecialPlace struct {
	ID       string   `json:"id"`
	Name     string   `json:"name"`
	City     string   `json:"city"` // that it belongs to
	Country  string   `json:"country"`
	Lon      float64  `json:"lon"`
	Lat      float64  `json:"lat"`
	Load     string   `json:"load"`     // what somebody needs there
	ClosedIn []string `json:"closedIn"` // seasons
}

// sights lists those of the cities in this world.
func (g *Game) sights() (list []SpecialPlace) {
	for _, s := range places.Sights() {
		if t := g.atlas[s.City]; t != nil {
			list = append(list, SpecialPlace{s.ID, s.Name, s.City, t.country, s.Lon, s.Lat, story.SightByID(s.ID).Load, append([]string{}, s.ClosedIn...)})
		}
	}
	return list
}

func isSight(place string) bool {
	return slices.ContainsFunc(places.Sights(), func(s places.Sight) bool { return s.ID == place })
}

// closedUntil returns when a sight opens again, or nil if it is open at some moment. Other
// places are always open.
func (g *Game) closedUntil(place string, at time.Time) *time.Time {
	i := slices.IndexFunc(places.Sights(), func(s places.Sight) bool { return s.ID == place })
	if i < 0 {
		return nil
	}
	isClosed := func(day int) bool {
		return slices.Contains(places.Sights()[i].ClosedIn, string(sim.DateOf(day).Season))
	}
	day := g.clock.Day(at)
	if !isClosed(day) {
		return nil
	}
	for isClosed(day) {
		day++
	}
	return new(g.clock.DayStart(day))
}

// sightWays lists the roads to the sights of a city, and back. Loads for them start at the
// main place, where new vans stand.
func (g *Game) sightWays(city string) (ways []way) {
	for _, s := range g.sights() {
		if s.City == city {
			main := g.atlas[city].places[0].ID
			ways = append(ways, way{main, s.ID, routing.Van35}, way{s.ID, main, routing.Van35})
		}
	}
	return ways
}

// toSight plans an empty trip to a sight, just to see it. That works only for a van in the
// city that it belongs to, because the roads between the cities are not known for vans.
func (g *Game) toSight(ctx context.Context, w whereabouts, p plan) (plan, error) {
	sight := p.to
	all := places.Sights()
	p.to = all[slices.IndexFunc(all, func(s places.Sight) bool { return s.ID == sight })].City
	switch {
	case w.vehicle.ID != sim.Van.ID || w.city != p.to:
		return plan{}, ErrSightForVans
	case w.place == sight && w.stop == nil:
		return plan{}, ErrSameCity
	}
	var road leg
	var err error
	if w.stop != nil {
		road, err = g.roadFromStop(ctx, w.stop.StopRef, sight, roadClass[w.vehicle.ID])
	} else {
		road, err = g.road(ctx, way{w.place, sight, roadClass[w.vehicle.ID]})
	}
	p.legs = []leg{road}
	return p, g.whyNoRoad(err, p.from, p.to)
}

// offerSightLoads puts a load for each sight of a city on the market, if it is time for one.
// The caller has locked the market.
func (g *Game) offerSightLoads(ctx context.Context, tx pgx.Tx, city string, now time.Time) error {
	for _, s := range g.sights() {
		if s.City != city {
			continue
		}
		road, err := knownRoad(ctx, tx, way{g.atlas[city].places[0].ID, s.ID, routing.Van35})
		if errors.Is(err, pgx.ErrNoRows) {
			continue
		} else if err != nil {
			return err
		}
		var next time.Time
		var isOpen bool
		err = tx.QueryRow(ctx, `SELECT next_at, EXISTS (SELECT FROM freight WHERE from_city = $3 AND to_place = $1 AND company_id IS NULL AND expires_at > $2) FROM sight WHERE place_id = $1`, s.ID, now, city).Scan(&next, &isOpen)
		if errors.Is(err, pgx.ErrNoRows) {
			next = now.Add(g.clock.Real(sim.NextSightLoad(g.lookout, true)))
			if _, err := tx.Exec(ctx, `INSERT INTO sight (place_id, next_at) VALUES ($1, $2)`, s.ID, next); err != nil {
				return err
			}
		} else if err != nil {
			return err
		}
		if isOpen || next.After(now) {
			continue
		}
		road.Loaded = true
		o := sim.NewSightOffer(g.lookout, sim.EURules, g.freightPay(), road.Meters, road.work(&freightOrder{handling: sim.Van.Handling}))
		// No load that would arrive while the place is closed. It comes when that is over.
		if g.closedUntil(s.ID, now) != nil || g.closedUntil(s.ID, now.Add(g.clock.Real(o.DueIn))) != nil {
			continue
		}
		if err := g.publish(ctx, tx, city, now, []invention{{Offer: o, to: city, road: road, vehicle: sim.Van.ID, handling: sim.Van.Handling}}); err != nil {
			return err
		}
		if err := g.restSight(ctx, tx, s.ID, now.Add(g.clock.Real(o.OpenFor))); err != nil {
			return err
		}
	}
	return nil
}

// restSight decides when the next load for a sight comes, after the last one was taken or has
// ended.
func (g *Game) restSight(ctx context.Context, tx pgx.Tx, place string, since time.Time) error {
	_, err := tx.Exec(ctx, `UPDATE sight SET next_at = $2 WHERE place_id = $1`, place, since.Add(g.clock.Real(sim.NextSightLoad(g.lookout, false))))
	return err
}

// writePostcard keeps the first delivery of a company at a sight, and lets the driver write
// about it. It does nothing after any other trip.
func (g *Game) writePostcard(ctx context.Context, tx pgx.Tx, tripID int64) error {
	var place, name string
	var company, truck, driver int64
	var at time.Time
	err := tx.QueryRow(ctx, `INSERT INTO postcard (company_id, place_id, trip_id, at, driver_name, driver_face, model, look, plate)
		SELECT k.company_id, p.id, t.id, t.arrives_at, d.name, d.face, k.model, k.look, `+plateFor(PlateOfTruck, "k.id")+`
		FROM trip t JOIN freight f ON f.id = t.freight_id JOIN place p ON p.id = f.to_place AND p.kind = 'special' JOIN truck k ON k.id = t.truck_id JOIN driver d ON d.id = t.driver_id
		WHERE t.id = $1 AND t.to_place = f.to_place
		ON CONFLICT DO NOTHING RETURNING place_id, company_id, at`, tripID).Scan(&place, &company, &at)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	} else if err != nil {
		return err
	}
	if err := tx.QueryRow(ctx, `SELECT t.truck_id, t.driver_id, p.name FROM trip t, place p WHERE t.id = $1 AND p.id = $2`, tripID, place).Scan(&truck, &driver, &name); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `INSERT INTO driver_message (company_id, postcard, truck_id, driver_id, at, until, near, text, told) VALUES ($1, $2, $3, $4, $5, $5, $6, $7, true)`,
		company, place, truck, driver, at, name, story.SightByID(place).Words)
	return err
}

// Postcards are what the wall in the notebook shows.
type Postcards struct {
	Cards  []Postcard   `json:"cards"`  // the newest first
	Open   []SightUntil `json:"open"`   // loads that the company can see now
	Closed []SightUntil `json:"closed"` // places that nobody can reach now
}

type Postcard struct {
	Place  string         `json:"place"`
	At     int64          `json:"at"`
	Words  string         `json:"words"`
	Driver PostcardDriver `json:"driver"` // as they were then, like the van
	Van    PostcardVan    `json:"van"`
}

type PostcardDriver struct {
	Name string `json:"name"`
	Face int    `json:"face"`
}

type PostcardVan struct {
	Model string `json:"model"`
	Look  any    `json:"look"`  // a catalogue.Look, or the CarColours of a small car
	Plate *Plate `json:"plate"` // every vehicle has one
}

type SightUntil struct {
	Place string `json:"place"`
	Until int64  `json:"until"`
}

// Postcards returns those of a company. Nobody else ever sees them.
func (g *Game) Postcards(ctx context.Context, companyID int64) (p Postcards, err error) {
	p = Postcards{Cards: []Postcard{}, Open: []SightUntil{}, Closed: []SightUntil{}}
	now := g.now()
	rows, err := g.db.Query(ctx, `SELECT place_id, at, driver_name, driver_face, model, look, plate, car_trip_id IS NOT NULL FROM postcard WHERE company_id = $1 ORDER BY at DESC, place_id`, companyID)
	if err != nil {
		return p, err
	}
	var c Postcard
	var at time.Time
	if p.Cards, err = pgx.AppendRows(p.Cards, rows, func(row pgx.CollectableRow) (Postcard, error) {
		c = Postcard{}
		var look json.RawMessage
		var isCar bool
		if err := row.Scan(&c.Place, &at, &c.Driver.Name, &c.Driver.Face, &c.Van.Model, &look, &c.Van.Plate, &isCar); err != nil {
			return c, err
		}
		c.At, c.Words = at.UnixMilli(), story.SightByID(c.Place).Words
		if isCar {
			var colours CarColours
			err := json.Unmarshal(look, &colours)
			c.Van.Look = colours
			return c, err
		}
		var van catalogue.Look
		err := json.Unmarshal(look, &van)
		c.Van.Look = van.Whole()
		return c, err
	}); err != nil {
		return p, err
	}
	rows, err = g.db.Query(ctx, `SELECT to_place, expires_at FROM freight WHERE `+inSight+` AND cargo = $3 AND company_id IS NULL AND expires_at > $2 ORDER BY to_place`, companyID, now, sim.SightLoad.ID)
	if err != nil {
		return p, err
	}
	if p.Open, err = pgx.AppendRows(p.Open, rows, func(row pgx.CollectableRow) (s SightUntil, err error) {
		err = row.Scan(&s.Place, &at)
		s.Until = at.UnixMilli()
		return s, err
	}); err != nil {
		return p, err
	}
	for _, s := range g.sights() {
		if until := g.closedUntil(s.ID, now); until != nil {
			p.Closed = append(p.Closed, SightUntil{s.ID, until.UnixMilli()})
		}
	}
	return p, nil
}
