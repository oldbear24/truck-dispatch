package game

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// The small car of the owner of a company. It drives to any place on the map, stays there, and looks at things. It is
// no vehicle like the others, so it has tables of its own: nothing that counts, plans or shows vehicles knows about it,
// and it never shows a market to anybody.
//
// All commands hold the lock of the fleet of the company.

var (
	ErrHasCar      = errors.New("you have a small car already, sell it first")
	ErrNoCar       = errors.New("you have no small car")
	ErrCarDrives   = errors.New("the car is on its way, so wait until it is there or turn it around")
	ErrCarStands   = errors.New("the car is not on its way")
	ErrCarTurned   = errors.New("the car is on its way back already")
	ErrCarAtSea    = errors.New("there is the sea behind the car, so let it get there first and then ask for the way home")
	ErrCarQuotes   = errors.New("that was a lot of questions, ask again in a minute")
	ErrCarQuoteOld = errors.New("this answer is too old, ask for the way again")
	ErrCarGone     = errors.New("somebody else has bought this car by now")
	errWhichCar    = Invalid("choose a car from the list")
	errOffTheMap   = Invalid("choose a place on the map")
)

const (
	carArrives = "car_arrives"
	onCarRoad  = "car" // what detour_to says for a road of a small car

	carFar    = 150_000 // metres from the next city of the game, more is off the map
	carNear   = 1_500   // metres, closer than that the name of a place is enough
	carThere  = 100     // metres, closer than that it is there already
	carInCity = 10_000  // metres from a place where trucks load or from a place for a yard, that is still in the city

	usedCars     = 3
	usedCarsStay = 2 // game days
)

type carArrivesPayload struct {
	TripID int64 `json:"tripId"`
	At     int64 `json:"at"` // when it is due, so that it counts only once
}

// CarPlace is any place on the map.
type CarPlace struct {
	Lon  float64 `json:"lon"`
	Lat  float64 `json:"lat"`
	Name string  `json:"name"`
}

func (p CarPlace) position() routing.LonLat { return routing.LonLat{Lon: p.Lon, Lat: p.Lat} }

// CarColours is the look of one.
type CarColours struct {
	Main   string `json:"main"`
	Second string `json:"second"`
}

type Car struct {
	ID     int64      `json:"id"`
	Model  string     `json:"model"`
	Name   string     `json:"name"`
	Plate  Plate      `json:"plate"`
	Look   CarColours `json:"look"`
	Meters int64      `json:"meters"` // with its life before
	Since  int64      `json:"since"`
	Value  sim.Money  `json:"value"` // what the dealer pays now
	At     *CarPlace  `json:"at"`    // null while it drives
	Trip   *CarTrip   `json:"trip"`

	paid                   sim.Money
	beforeMeters           int64
	beforeYears, companyID int64
	hours                  sim.DriverHours
	hoursAt                time.Time
	home                   *ownHome
}

// CarTrip has the legs and segments of any trip. After turning around, it has the same road, and its segments lead back
// along it: their driving time goes down.
type CarTrip struct {
	ID         int64         `json:"id"`
	From       CarPlace      `json:"from"`
	To         CarPlace      `json:"to"`
	Legs       []LegView     `json:"legs"`
	Segments   []SegmentView `json:"segments"`
	Meters     int64         `json:"meters"`
	DepartedAt int64         `json:"departedAt"`
	ArrivesAt  int64         `json:"arrivesAt"`
	Cost       sim.Money     `json:"cost"`
	IsBack     bool          `json:"isBack"`

	Ferries []FerryTrip `json:"ferries,omitempty"`
}

type CarForSale struct {
	Model  string    `json:"model"`
	Price  sim.Money `json:"price"`
	Litres float64   `json:"litresPer100Km"`
}

type UsedCarForSale struct {
	ID    string    `json:"id"`
	Model string    `json:"model"`
	Price sim.Money `json:"price"`
	Km    int64     `json:"km"`
	Years int       `json:"years"`
	Until int64     `json:"until"`
}

type CarOffers struct {
	New  []CarForSale     `json:"new"`
	Used []UsedCarForSale `json:"used"`
}

// OwnerCarView is everything about it for its company.
type OwnerCarView struct {
	Car       *Car       `json:"car"`
	Offers    *CarOffers `json:"offers"`    // only without a car
	LookPrice sim.Money  `json:"lookPrice"` // for other colours
	Jobs      []CarJob   `json:"jobs"`      // that somebody can take now
	Job       *CarJob    `json:"job"`       // that he has taken
	LastJob   *CarJob    `json:"lastJob"`   // that has ended, for a day of the game
	Cities    []string   `json:"cities"`    // where the owner has been with a car, so that he can buy a yard there
}

type CarCost struct {
	Fuel sim.Money `json:"fuel"`
	Wear sim.Money `json:"wear"`
	Sum  sim.Money `json:"sum"`

	Ferry sim.Money `json:"ferry,omitempty"`
}

// CarQuote is the answer to where the car could go.
type CarQuote struct {
	ID        string        `json:"id"`
	To        CarPlace      `json:"to"`
	Meters    int64         `json:"meters"`
	ArrivesAt int64         `json:"arrivesAt"` // if it leaves now
	Legs      []LegView     `json:"legs"`
	Segments  []SegmentView `json:"segments"`
	Cost      CarCost       `json:"cost"`
	Litres    float64       `json:"litres"`
	Seen      []Sighting    `json:"seen"` // what one would see there for the first time
	Why       *string       `json:"why"`  // it cannot go there, null if it can
	Until     int64         `json:"until"`
	Ferries   []FerryTrip   `json:"ferries,omitempty"`
}

// Sighting is something to see.
type Sighting struct {
	ID   string  `json:"id"`
	Name string  `json:"name"`
	Kind string  `json:"kind"`
	Lon  float64 `json:"lon"`
	Lat  float64 `json:"lat"`
	At   *int64  `json:"at"` // when the owner was there, null before that

	isSpecial bool // it is one of the beautiful places for vans
}

// carNamed gives a place the name of the nearest one that the game knows, also of something to see. Customers of the
// training trip are not among them: several cities have one with the same name, and nobody knows where that is.
func (g *Game) carNamed(at routing.LonLat) CarPlace {
	best, far := "", math.Inf(1)
	is := func(name string, p routing.LonLat) {
		if d := asTheCrowFlies(at, p); d < far || d == far && name < best {
			best, far = name, d
		}
	}
	for _, t := range g.atlas {
		for _, p := range t.places {
			if p.Kind != sim.Customer {
				is(p.Name, p.position())
			}
		}
	}
	for _, s := range places.AllToSee() {
		is(s.Name, routing.LonLat{Lon: s.Lon, Lat: s.Lat})
	}
	if far > carNear {
		best = "near " + best
	}
	return CarPlace{at.Lon, at.Lat, best}
}

// carCity is the nearest city of a place, or why the car cannot go there.
func (g *Game) carCity(at routing.LonLat) (string, error) {
	if math.IsNaN(at.Lon+at.Lat) || math.Abs(at.Lon) > 180 || math.Abs(at.Lat) > 90 {
		return "", errOffTheMap
	}
	best, far := "", math.Inf(1)
	for id, t := range g.atlas {
		for _, p := range t.places {
			if d := asTheCrowFlies(at, p.position()); d < far || d == far && id < best {
				best, far = id, d
			}
		}
	}
	if far > carFar {
		return "", errOffTheMap
	}
	if g.isBehind(best) {
		return "", ErrBorder
	}
	return best, nil
}

var carColumns = `c.id, c.company_id, c.model, c.name, ` + plateFor(PlateOfCar, "c.id") + `, c.look, c.paid, c.since, c.before_meters, c.before_years, c.meters, c.at, c.hours, c.hours_at, ` + strings.ReplaceAll(homeOf, "k.company_id", "c.company_id")

func scanCar(row pgx.CollectableRow) (*Car, error) {
	var c Car
	var since time.Time
	err := row.Scan(&c.ID, &c.companyID, &c.Model, &c.Name, &c.Plate, &c.Look, &c.paid, &since, &c.beforeMeters, &c.beforeYears, &c.Meters, &c.At, &c.hours, &c.hoursAt, &c.home)
	c.Since, c.Meters = since.UnixMilli(), c.Meters+c.beforeMeters
	return &c, err
}

// readCar returns the one of a company, or ErrNoCar.
func (g *Game) readCar(ctx context.Context, q querier, companyID int64) (*Car, error) {
	rows, err := q.Query(ctx, `SELECT `+carColumns+` FROM owner_car c WHERE c.company_id = $1 AND c.gone_at IS NULL`, companyID)
	if err != nil {
		return nil, err
	}
	c, err := pgx.CollectExactlyOneRow(rows, scanCar)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNoCar
	} else if err != nil {
		return nil, err
	}
	if m, ok := sim.CarByID(c.Model); ok {
		age := float64(g.ageOf(time.UnixMilli(c.Since))) / float64(sim.GameYear)
		c.Value = m.Value(c.paid, int(c.beforeYears), age, c.Meters)
	}
	if c.At == nil {
		if c.Trip, err = readCarTrip(ctx, q, c.ID); err == nil {
			if list := g.ferriesOn(c.Trip.Legs, c.Trip.Segments); len(list) > 0 {
				c.Trip.Ferries = g.ownFerries(list, carFare(carRoad{leg: leg{LegView: c.Trip.Legs[0]}}), nil)
			}
		}
	}
	return c, err
}

func readCarTrip(ctx context.Context, q querier, carID int64) (*CarTrip, error) {
	var t CarTrip
	var departed, arrives time.Time
	var turned *time.Time
	var l LegView
	err := q.QueryRow(ctx, `SELECT t.id, t.from_at, t.to_at, t.segments, t.meters, t.departed_at, t.arrives_at, t.cost, t.turned_at, r.public_id::text, r.meters, r.sea
		FROM car_trip t JOIN route_cache r ON r.id = t.route_id WHERE t.car_id = $1 AND t.state = 'active'`, carID).
		Scan(&t.ID, &t.From, &t.To, &t.Segments, &t.Meters, &departed, &arrives, &t.Cost, &turned, &l.RouteID, &l.Meters, &l.Sea)
	t.DepartedAt, t.ArrivesAt, t.IsBack, t.Legs = departed.UnixMilli(), arrives.UnixMilli(), turned != nil, []LegView{l}
	return &t, err
}

// OwnerCar returns the car of a company, or what it could buy.
func (g *Game) OwnerCar(ctx context.Context, companyID int64) (v OwnerCarView, err error) {
	v.LookPrice, v.Jobs = sim.CarLook, []CarJob{}
	if v.Cities, err = g.carCities(ctx, g.db, companyID); err != nil {
		return v, err
	}
	if v.Car, err = g.readCar(ctx, g.db, companyID); errors.Is(err, ErrNoCar) {
		offers, err := g.carOffers(ctx, companyID)
		v.Offers = &offers
		return v, err
	} else if err != nil {
		return v, err
	}
	if v.Job, v.LastJob, err = g.carJobNow(ctx, companyID); err != nil || v.Job != nil || v.Car.At == nil {
		return v, err
	}
	v.Jobs, err = g.carJobs(ctx, g.db, companyID, *v.Car.At)
	return v, err
}

// carOffers are the same for somebody until the used ones change. Who buys one only takes it from his own list, so
// nobody has to be quicker than others.
func (g *Game) carOffers(ctx context.Context, companyID int64) (o CarOffers, err error) {
	o.Used = []UsedCarForSale{}
	for _, m := range sim.CarModels {
		o.New = append(o.New, CarForSale{m.ID, m.Price, m.Litres})
	}
	round := int64(g.clock.Day(g.now()) / usedCarsStay)
	until := g.clock.DayStart(int(round+1) * usedCarsStay).UnixMilli()
	for n := range int64(usedCars) {
		id := fmt.Sprintf("%d-%d", round, n)
		c := sim.NewUsedCar(g.carLuck(companyID, round, n))
		var isGone bool
		if err := g.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM fleet_command WHERE company_id = $1 AND request->>'do' = 'buy car' AND request->>'used' = $2)`, companyID, id).Scan(&isGone); err != nil {
			return o, err
		}
		if !isGone {
			o.Used = append(o.Used, UsedCarForSale{id, c.Model.ID, c.Price, c.Meters / 1000, c.Years, until})
		}
	}
	return o, nil
}

func (g *Game) carLuck(facts ...int64) *rand.Rand { return g.lineLuck("small car", facts...) }

// colours checks the look of a car.
func (c CarColours) check() error {
	for _, x := range []string{c.Main, c.Second} {
		if len(x) != 7 || x[0] != '#' {
			return Invalid("choose two colours")
		}
		for _, r := range x[1:] {
			if !(r >= '0' && r <= '9' || r >= 'a' && r <= 'f') {
				return Invalid("choose two colours")
			}
		}
	}
	return nil
}

// BuyCar buys a new one by its model, or a used one by its id. It stands in the home city then.
func (g *Game) BuyCar(ctx context.Context, companyID int64, model, used, name string, look CarColours, price sim.Money, key string) (int64, error) {
	name, err := vehicleName(name)
	if err != nil {
		return 0, err
	}
	if err := look.check(); err != nil {
		return 0, err
	}
	request := map[string]any{"do": "buy car", "model": model, "used": used, "name": name, "look": look, "price": price} // as it was sent: the second time, a used one is gone
	offers, err := g.carOffers(ctx, companyID)
	if err != nil {
		return 0, err
	}
	var costs sim.Money
	var meters int64
	var years int
	if used != "" {
		i := slices.IndexFunc(offers.Used, func(x UsedCarForSale) bool { return x.ID == used })
		if i >= 0 {
			x := offers.Used[i]
			model, costs, meters, years = x.Model, x.Price, x.Km*1000, x.Years
		}
	} else if m, ok := sim.CarByID(model); ok {
		costs = m.Price
	} else {
		return 0, errWhichCar
	}
	id, err := g.once(ctx, companyID, key, request, func(tx pgx.Tx) (id int64, err error) {
		if _, err := g.readCar(ctx, tx, companyID); err == nil {
			return 0, ErrHasCar
		} else if !errors.Is(err, ErrNoCar) {
			return 0, err
		}
		if costs == 0 {
			return 0, ErrCarGone
		}
		if price != costs {
			return 0, ErrOtherPrice
		}
		var home string
		if err := tx.QueryRow(ctx, `SELECT home_city FROM company WHERE id = $1`, companyID).Scan(&home); err != nil {
			return 0, err
		}
		at := g.atlas[home].places[0]
		if err := tx.QueryRow(ctx, `INSERT INTO owner_car (company_id, model, name, look, paid, since, before_meters, before_years, at, hours, hours_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $6) RETURNING id`,
			companyID, model, name, look, int64(price), g.now(), meters, years, CarPlace{at.Lon, at.Lat, at.Name}, sim.DriverHours{ExtensionsLeft: sim.EURules.WeeklyExtensions}).Scan(&id); err != nil {
			return 0, err
		}
		if err := g.givePlate(ctx, tx, PlateOfCar, id, home); err != nil {
			return 0, err
		}
		return id, g.spendOn(ctx, tx, companyID, "vehicle", about{what: "Small car"}, entry{"vehicles", -price})
	})
	return id, g.carChanged(companyID, err)
}

// carChanged tells the pages of a company after a command that worked.
func (g *Game) carChanged(companyID int64, err error) error {
	if err == nil {
		g.tellCar(companyID)
		g.wakeWorker()
	}
	return err
}

func (g *Game) tellCar(companyID int64) {
	n, _ := g.carNews.LoadOrStore(companyID, new(int64))
	g.carNewsLock.Lock()
	*n.(*int64)++
	g.carNewsLock.Unlock()
	g.OnNextChange(companyID, 0)
}

// CarNews changes with the small car of a company.
func (g *Game) CarNews(companyID int64) int64 {
	n, ok := g.carNews.Load(companyID)
	if !ok {
		return 0
	}
	g.carNewsLock.Lock()
	defer g.carNewsLock.Unlock()
	return *n.(*int64)
}

// SellCar gives it to the dealer, while it stands.
func (g *Game) SellCar(ctx context.Context, companyID int64, price sim.Money, key string) (sim.Money, error) {
	sum, err := g.once(ctx, companyID, key, map[string]any{"do": "sell car", "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := g.readCar(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		if c.At == nil {
			return 0, ErrCarDrives
		}
		if price != c.Value {
			return 0, ErrOtherPrice
		}
		if _, err := tx.Exec(ctx, `DELETE FROM car_job WHERE company_id = $1 AND ended_at IS NULL`, companyID); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE owner_car SET gone_at = $2 WHERE id = $1`, c.ID, g.now()); err != nil {
			return 0, err
		}
		return int64(c.Value), bookAll(ctx, tx, companyID, g.now(), "sale", about{what: "Small car"}, nil, entry{"vehicles", c.Value})
	})
	return sim.Money(sum), g.carChanged(companyID, err)
}

// SetCarPlate puts an own text on its plate, as for any other vehicle.
func (g *Game) SetCarPlate(ctx context.Context, companyID int64, text string, price sim.Money, key string) error {
	c, err := g.readCar(ctx, g.db, companyID)
	if err != nil {
		return err
	}
	return g.SetPlate(ctx, companyID, PlateOfCar, c.ID, text, price, key)
}

// PaintCar changes its name for free, and its colours for money.
func (g *Game) PaintCar(ctx context.Context, companyID int64, name string, look CarColours, price sim.Money, key string) error {
	name, err := vehicleName(name)
	if err != nil {
		return err
	}
	if err := look.check(); err != nil {
		return err
	}
	_, err = g.once(ctx, companyID, key, map[string]any{"do": "paint car", "name": name, "look": look, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := g.readCar(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		costs := sim.Money(0)
		if look != c.Look {
			costs = sim.CarLook
		}
		if price != costs {
			return 0, ErrOtherPrice
		}
		if costs > 0 {
			if err := g.spendOn(ctx, tx, companyID, "decoration", about{what: "Small car"}, entry{"decoration", -costs}); err != nil {
				return 0, err
			}
		}
		_, err = tx.Exec(ctx, `UPDATE owner_car SET name = $2, look = $3 WHERE id = $1`, c.ID, name, look)
		return 0, err
	})
	return g.carChanged(companyID, err)
}

// carRoad is a stored road of a small car.
type carRoad struct {
	leg
	points []routing.Point
}

func readCarRoad(ctx context.Context, q querier, id int64) (r carRoad, err error) {
	r.RoadID = id
	err = q.QueryRow(ctx, `SELECT public_id::text, meters, drive_ms, coalesce(stops, '[]'), points, sea FROM route_cache WHERE id = $1`, id).Scan(&r.RouteID, &r.Meters, &r.DriveMs, &r.Stops, &r.points, &r.Sea)
	return r, err
}

// carPlan is a drive along a road that begins at some moment, as for any other driver: with breaks and rests, at the
// stops beside the road if there are any.
func (g *Game) carPlan(r carRoad, hours sim.DriverHours, departs time.Time) plan {
	p := plan{departs: departs.Truncate(time.Millisecond), legs: []leg{r.leg}}
	p.segments, p.hoursAfter = sim.PlanTrip(sim.EURules, hours, g.carWork(r, p.departs))
	p.detourOf = slices.Repeat([]int{-1}, len(p.segments))
	return p
}

func (g *Game) carWork(r carRoad, departs time.Time) sim.Leg {
	w := r.work(nil)
	w.Sea = g.crossing(r.leg, departs, sim.CarLength)
	return w
}

// carFare is what the ferry of a road costs, 0 on land.
func carFare(r carRoad) sim.Money {
	if r.Sea == nil {
		return 0
	}
	f, _ := sim.FerryByID(r.Sea.Ferry)
	return f.Fare(sim.CarLength)
}

func (p plan) ends() time.Duration {
	if len(p.segments) == 0 {
		return 0
	}
	return p.segments[len(p.segments)-1].End
}

// QuoteCar asks for the way from where the car stands to any place on the map.
func (g *Game) QuoteCar(ctx context.Context, companyID int64, lon, lat float64) (v CarQuote, err error) {
	c, err := g.readCar(ctx, g.db, companyID)
	if err != nil {
		return v, err
	}
	if c.At == nil {
		return v, ErrCarDrives
	}
	now, to := g.now(), routing.LonLat{Lon: lon, Lat: lat}
	if _, err := g.carCity(to); err != nil {
		return v, err
	}
	// The question counts before somebody asks the route planner, so that it never gets too many.
	tag, err := g.db.Exec(ctx, `INSERT INTO car_quote (company_id, car_id, at, from_at, to_at) SELECT $1, $2, $3, $4, $5 WHERE (SELECT count(*) FROM car_quote WHERE company_id = $1 AND at > $6) < $7`,
		companyID, c.ID, now, *c.At, CarPlace{lon, lat, ""}, now.Add(-time.Minute), sim.CarQuotes)
	if err != nil {
		return v, err
	}
	if tag.RowsAffected() == 0 {
		return v, ErrCarQuotes
	}
	if _, err := g.db.Exec(ctx, `DELETE FROM car_quote WHERE company_id = $1 AND at < $2`, companyID, now.Add(-2*sim.QuoteLast)); err != nil {
		return v, err
	}
	v = CarQuote{To: g.carNamed(to), Seen: []Sighting{}, Legs: []LegView{}, Segments: []SegmentView{}, Until: now.Add(sim.QuoteLast).UnixMilli()}
	no := func(text string) (CarQuote, error) { v.Why = &text; return v, nil }
	if asTheCrowFlies(c.At.position(), to) < carThere {
		return no("the car stands there already")
	}
	for _, s := range g.sightsAt(to) {
		if until := g.closedUntil(s.ID, now); s.isSpecial && until != nil {
			return no("this place is closed in this season")
		}
	}
	var found routing.Route
	if a, b := g.landAt(c.At.position()), g.landAt(to); a != b {
		found, err = g.overSea(ctx, c.At.position(), to, a, b, routing.Van35)
	} else {
		found, err = g.router.Route(ctx, c.At.position(), to, routing.Van35)
	}
	if errors.Is(err, routing.ErrNoRoute) {
		return no("there is no road near this place")
	} else if err != nil {
		return v, err
	}
	// The road ends where the car can really stand.
	if n := len(found.Points); n > 0 {
		v.To = g.carNamed(found.Points[n-1].LonLat)
	}
	r, err := g.storeCarRoad(ctx, c.At.position(), v.To.position(), found)
	if err != nil {
		return v, err
	}
	m, _ := sim.CarByID(c.Model)
	city, err := g.carCity(c.At.position())
	if err != nil {
		return v, err
	}
	v.Cost.Fuel, v.Cost.Wear = m.Costs(r.Meters, g.pricesOn(g.clock.Day(now)).in(city))
	v.Cost.Ferry = carFare(r)
	v.Cost.Sum, v.Litres = v.Cost.Fuel+v.Cost.Wear+v.Cost.Ferry, math.Round(float64(r.Meters)/100_000*m.Litres*10)/10
	if err := g.db.QueryRow(ctx, `INSERT INTO car_quote (company_id, car_id, at, route_id, from_at, to_at, fuel, wear, ferry) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id::text`,
		companyID, c.ID, now.Add(-time.Minute), r.RoadID, *c.At, v.To, int64(v.Cost.Fuel), int64(v.Cost.Wear), int64(v.Cost.Ferry)).Scan(&v.ID); err != nil {
		return v, err
	}
	p := g.carPlan(r, g.carHours(c), now)
	v.Meters, v.Legs, v.Segments, v.ArrivesAt = r.Meters, []LegView{r.LegView}, g.views(p), p.departs.Add(g.clock.Real(p.ends())).UnixMilli()
	v.Ferries = g.ownFerries(g.ferriesOn(v.Legs, v.Segments), v.Cost.Ferry, nil)
	all, err := g.CarSeen(ctx, companyID)
	if err != nil {
		return v, err
	}
	for _, s := range all {
		if s.At == nil && asTheCrowFlies(v.To.position(), routing.LonLat{Lon: s.Lon, Lat: s.Lat}) <= sim.CarSees {
			v.Seen = append(v.Seen, s)
		}
	}
	return v, nil
}

// carHours are those of the owner after the car has stood for some time.
func (g *Game) carHours(c *Car) sim.DriverHours {
	rules := sim.EURules
	if c.At != nil && c.home != nil && g.isInCity(c.At.position(), c.home.City) {
		rules = c.home.helpIn(c.home.City).Rested(rules)
	}
	return c.hours.AfterIdle(rules, g.clock.Game(c.hoursAt), g.clock.Game(g.now()))
}

func (g *Game) storeCarRoad(ctx context.Context, from, to routing.LonLat, found routing.Route) (r carRoad, err error) {
	a, err := g.carCity(from)
	if err != nil {
		return r, err
	}
	b, err := g.carCity(to)
	if err != nil {
		return r, err
	}
	list, _ := stopsAtRoad(found.Points, routing.Van35)
	var id int64
	// No stop_ids: what happens at a stop because of a load is not for this car, and nobody else gets a road from here.
	if err := g.db.QueryRow(ctx, `INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points, stops, has_looked, detour_to, sea) VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9) RETURNING id`,
		a, b, routing.Van35, found.Meters, found.Drive.Milliseconds(), found.Points, list, onCarRoad, found.Sea).Scan(&id); err != nil {
		return r, err
	}
	return readCarRoad(ctx, g.db, id)
}

// DriveCar lets the car leave on a way that somebody has just asked for.
func (g *Game) DriveCar(ctx context.Context, companyID int64, quote string, price sim.Money, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "drive car", "quote": quote, "price": price}, func(tx pgx.Tx) (int64, error) {
		c, err := g.readCar(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		if c.At == nil {
			return 0, ErrCarDrives
		}
		var road int64
		var from, to CarPlace
		var fuel, wear, ferry sim.Money
		now := g.now().Truncate(time.Millisecond)
		err = tx.QueryRow(ctx, `SELECT route_id, from_at, to_at, fuel, wear, ferry FROM car_quote WHERE id::text = $1 AND company_id = $2 AND car_id = $3 AND route_id IS NOT NULL AND at > $4`,
			quote, companyID, c.ID, now.Add(-time.Minute-sim.QuoteLast)).Scan(&road, &from, &to, &fuel, &wear, &ferry)
		if errors.Is(err, pgx.ErrNoRows) || err == nil && from != *c.At {
			return 0, ErrCarQuoteOld
		} else if err != nil {
			return 0, err
		}
		if price != fuel+wear+ferry {
			return 0, ErrOtherPrice
		}
		r, err := readCarRoad(ctx, tx, road)
		if err != nil {
			return 0, err
		}
		hours := g.carHours(c)
		p := g.carPlan(r, hours, now)
		arrives := now.Add(g.clock.Real(p.ends())).Truncate(time.Millisecond)
		costs := []entry{{"fuel", -fuel}, {"upkeep", -wear}}
		if ferry > 0 {
			costs = append(costs, entry{"ferry", -ferry})
		}
		if err := g.spendOn(ctx, tx, companyID, "trip_costs", about{what: "Small car"}, costs...); err != nil {
			return 0, err
		}
		var id int64
		if err := tx.QueryRow(ctx, `INSERT INTO car_trip (car_id, route_id, from_at, to_at, departed_at, arrives_at, meters, cost, segments, hours_after) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
			c.ID, road, from, to, now, arrives, r.Meters, int64(price), g.views(p), p.hoursAfter).Scan(&id); err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE owner_car SET at = NULL, hours = $2, hours_at = $3 WHERE id = $1`, c.ID, hours, now); err != nil {
			return 0, err
		}
		return id, schedule(ctx, tx, arrives, carArrives, carArrivesPayload{id, arrives.UnixMilli()})
	})
	return g.carChanged(companyID, err)
}

// TurnCar lets it drive back on the same road, from where it is. The way costs what it really drives, so somebody gets
// something back if it was not half of the way yet.
func (g *Game) TurnCar(ctx context.Context, companyID int64, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "turn car"}, func(tx pgx.Tx) (int64, error) {
		c, err := g.readCar(ctx, tx, companyID)
		if err != nil {
			return 0, err
		}
		if c.Trip == nil {
			return 0, ErrCarStands
		}
		if c.Trip.IsBack {
			return 0, ErrCarTurned
		}
		now := g.now().Truncate(time.Millisecond)
		departed := time.UnixMilli(c.Trip.DepartedAt)
		if !now.Before(time.UnixMilli(c.Trip.ArrivesAt)) {
			return 0, ErrCarStands // it is just arriving
		}
		var road int64
		if err := tx.QueryRow(ctx, `SELECT route_id FROM car_trip WHERE id = $1`, c.Trip.ID).Scan(&road); err != nil {
			return 0, err
		}
		r, err := readCarRoad(ctx, tx, road)
		if err != nil {
			return 0, err
		}
		// What was until now stays as it was.
		driven, hours := time.Duration(0), c.hours
		past, before, _ := sim.PlanTripUntil(sim.EURules, c.hours, g.gameTime(now.Sub(departed)), g.carWork(r, departed))
		if slices.ContainsFunc(past, func(s sim.Segment) bool { return s.Kind == sim.AtSea }) {
			return 0, ErrCarAtSea
		}
		if n := len(past); n > 0 {
			last := past[n-1]
			driven, hours = last.DriveTo, before
			if last.DriveTo > last.DriveFrom { // in the middle of driving
				driven = min(last.DriveFrom+(last.End-last.Start), last.DriveTo)
				past[n-1].DriveTo = driven
				_, hours = sim.PlanTrip(sim.EURules, before, sim.Leg{Drive: driven - last.DriveFrom})
			}
		}
		there := plan{departs: departed, legs: []leg{r.leg}, segments: past, detourOf: slices.Repeat([]int{-1}, len(past))}
		back := r
		back.Stops, back.Sea = nil, nil
		for _, s := range slices.Backward(r.Stops) {
			if s.In == 0 && ms(s.At) < driven {
				s.At = (driven - ms(s.At)).Milliseconds()
				back.Stops = append(back.Stops, s)
			}
		}
		back.DriveMs = driven.Milliseconds()
		p := g.carPlan(back, hours, now)
		list := g.views(there)
		for _, v := range g.views(p) {
			v.DriveFrom, v.DriveTo = driven.Milliseconds()-v.DriveFrom, driven.Milliseconds()-v.DriveTo
			list = append(list, v)
		}
		arrives := now.Add(g.clock.Real(p.ends())).Truncate(time.Millisecond)
		half := stops.NewLine(r.points, r.Meters).Meters(0, driven)
		// The same price for each metre as at the start.
		cost := sim.Money(0)
		if r.Meters > 0 {
			cost = sim.Money(math.Round(float64(c.Trip.Cost-carFare(r)) * 2 * float64(half) / float64(r.Meters))) // and no ferry
		}
		if more, fare := cost-c.Trip.Cost, carFare(r); more != 0 {
			// Nobody gets stuck because of this: it goes below zero as with any trip.
			entries := []entry{{"fuel", -more - fare}}
			if fare > 0 {
				entries = append(entries, entry{"ferry", fare})
			}
			err = bookAll(ctx, tx, companyID, now, "trip_costs", about{what: "Small car"}, nil, entries...)
		}
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `UPDATE car_trip SET turned_at = $2, arrives_at = $3, meters = $4, cost = $5, segments = $6, hours_after = $7, to_at = from_at WHERE id = $1`,
			c.Trip.ID, now, arrives, 2*half, int64(cost), list, p.hoursAfter); err != nil {
			return 0, err
		}
		return 0, schedule(ctx, tx, arrives, carArrives, carArrivesPayload{c.Trip.ID, arrives.UnixMilli()})
	})
	return g.carChanged(companyID, err)
}

// endCarTrip lets it stand where it wanted to go, and sees what there is to see. It returns the company, or 0 if there
// is nothing to do any more.
func (g *Game) endCarTrip(ctx context.Context, tx pgx.Tx, p carArrivesPayload) (int64, error) {
	var companyID int64
	if err := tx.QueryRow(ctx, `SELECT c.company_id FROM car_trip t JOIN owner_car c ON c.id = t.car_id WHERE t.id = $1`, p.TripID).Scan(&companyID); err != nil {
		return 0, err
	}
	if err := lockFleet(ctx, tx, companyID); err != nil {
		return 0, err
	}
	at := time.UnixMilli(p.At)
	var car, meters int64
	var to CarPlace
	var hours json.RawMessage
	err := tx.QueryRow(ctx, `UPDATE car_trip SET state = 'done' WHERE id = $1 AND state = 'active' AND arrives_at = $2 RETURNING car_id, to_at, meters, hours_after`, p.TripID, at).Scan(&car, &to, &meters, &hours)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, nil // it has turned around
	} else if err != nil {
		return 0, err
	}
	if _, err := tx.Exec(ctx, `UPDATE owner_car SET at = $2, meters = meters + $3, hours = $4, hours_at = $5 WHERE id = $1`, car, to, meters, hours, at); err != nil {
		return 0, err
	}
	for _, s := range g.sightsAt(to.position()) {
		if _, err := tx.Exec(ctx, `INSERT INTO car_seen (company_id, sight, at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING`, companyID, s.ID, at); err != nil {
			return 0, err
		}
		// A beautiful place gets its card on the wall, as after the first delivery of a van there.
		if !s.isSpecial {
			continue
		}
		if _, err := tx.Exec(ctx, `INSERT INTO postcard (company_id, place_id, car_trip_id, at, driver_name, driver_face, model, look, plate)
				SELECT $1, p.id, $3, $4, 'You', 0, c.model, c.look, `+plateFor(PlateOfCar, "c.id")+` FROM owner_car c, place p WHERE c.id = $5 AND p.id = $2 ON CONFLICT DO NOTHING`, companyID, s.ID, p.TripID, at, car); err != nil {
			return 0, err
		}
	}
	g.tellRoadMap()
	return companyID, g.carJobGoesOn(ctx, tx, companyID, to, at)
}

// StickFromCar puts a sticker into the album that somebody has found on a ride with the small car.
func (g *Game) StickFromCar(ctx context.Context, companyID int64, sticker string) (isNew bool, err error) {
	if !slices.Contains(Stickers, sticker) {
		return false, Invalid("there is no such sticker")
	}
	c, err := g.readCar(ctx, g.db, companyID)
	if err != nil {
		return false, err
	}
	if c.Trip == nil {
		return false, ErrCarStands
	}
	now, here := g.now(), c.Trip.From.position()
	var points []routing.Point
	if err := g.db.QueryRow(ctx, `SELECT points FROM route_cache WHERE public_id::text = $1`, c.Trip.Legs[0].RouteID).Scan(&points); err != nil {
		return false, err
	}
	for _, s := range c.Trip.Segments {
		if s.StartsAt <= now.UnixMilli() && len(points) > 0 {
			share := min(1, float64(now.UnixMilli()-s.StartsAt)/float64(max(s.EndsAt-s.StartsAt, 1)))
			here = pointAt(points, ms(s.DriveFrom+int64(share*float64(s.DriveTo-s.DriveFrom))))
		}
	}
	city, err := g.carCity(here)
	if err != nil {
		return false, err
	}
	tag, err := g.db.Exec(ctx, `INSERT INTO sticker (company_id, sticker, at, city_id, car_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT DO NOTHING`, companyID, sticker, now, city, c.ID)
	return tag.RowsAffected() > 0, err
}

// sightings are all that there is to see in the countries that are open.
func (g *Game) sightings() []Sighting {
	list := []Sighting{}
	for _, s := range places.AllToSee() {
		if _, err := g.carCity(routing.LonLat{Lon: s.Lon, Lat: s.Lat}); err == nil {
			list = append(list, Sighting{ID: s.ID, Name: s.Name, Kind: s.Kind, Lon: s.Lon, Lat: s.Lat, isSpecial: s.IsSpecial})
		}
	}
	return list
}

// sightsAt are those that somebody sees who stands at a place.
func (g *Game) sightsAt(at routing.LonLat) []Sighting {
	return slices.DeleteFunc(g.sightings(), func(s Sighting) bool { return asTheCrowFlies(at, routing.LonLat{Lon: s.Lon, Lat: s.Lat}) > sim.CarSees })
}

// carCities are those in which the owner has ended a trip with a small car, also with one that is sold. It only counts
// for buying a yard, and shows nothing of a market.
func (g *Game) carCities(ctx context.Context, q querier, companyID int64) ([]string, error) {
	rows, err := q.Query(ctx, `SELECT DISTINCT (t.to_at->>'lon')::float8, (t.to_at->>'lat')::float8 FROM car_trip t JOIN owner_car c ON c.id = t.car_id WHERE c.company_id = $1 AND t.state = 'done'`, companyID)
	if err != nil {
		return nil, err
	}
	been, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (at routing.LonLat, err error) {
		return at, row.Scan(&at.Lon, &at.Lat)
	})
	if err != nil {
		return nil, err
	}
	list := []string{}
	for id := range g.atlas {
		if slices.ContainsFunc(been, func(at routing.LonLat) bool { return g.isInCity(at, id) }) {
			list = append(list, id)
		}
	}
	slices.Sort(list)
	return list, nil
}

// isInCity reports whether somewhere is still in a city: not far from a place where trucks load, or from one for a yard.
func (g *Game) isInCity(at routing.LonLat, city string) bool {
	t := g.atlas[city]
	if t == nil {
		return false
	}
	near := func(p routing.LonLat) bool { return asTheCrowFlies(at, p) <= carInCity }
	return slices.ContainsFunc(t.places, func(p Place) bool { return p.Kind != sim.Sight && p.Kind != sim.Town && near(p.position()) }) || // those can be far away
		slices.ContainsFunc(sites.In(city), func(s sites.Site) bool { return near(routing.LonLat{Lon: s.Lon, Lat: s.Lat}) })
}

// CarSeen returns all of them, with when the owner of a company was there.
func (g *Game) CarSeen(ctx context.Context, companyID int64) ([]Sighting, error) {
	rows, err := g.db.Query(ctx, `SELECT sight, at FROM car_seen WHERE company_id = $1`, companyID)
	if err != nil {
		return nil, err
	}
	seen := map[string]int64{}
	var id string
	var at time.Time
	if _, err := pgx.ForEachRow(rows, []any{&id, &at}, func() error { seen[id] = at.UnixMilli(); return nil }); err != nil {
		return nil, err
	}
	list := g.sightings()
	for i, s := range list {
		if at, ok := seen[s.ID]; ok {
			list[i].At = &at
		}
	}
	if list == nil {
		list = []Sighting{}
	}
	return list, nil
}
