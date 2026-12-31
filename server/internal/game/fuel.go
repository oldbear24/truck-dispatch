package game

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// Every vehicle has a tank. The driver fills it up at the station of the city where a
// trip begins, or at a real fuel station right at the road. The rules are in sim. What
// a trip does is decided when it begins, and is a part of its facts from then on: what
// is in the tank, where the driver fills up, how much, and at which price. So it stays
// the same whatever happens later.
//
// Three things are secret: the number of the world, from which all prices follow, the
// prices of other days, and everything about the tanks of other companies. So a plan
// for tomorrow counts with the prices of today, and gets the real ones only when the
// trip begins.

const (
	inTheCity = "city" // the station of the city where a trip begins
	whereItIs = "here" // that of the stop on the road where it begins
	inTheYard = "yard" // the own one there
	nowhere   = "none"

	fillUp     = "full"
	onlyNeeded = "needed" // what the trip burns, and the reserve
)

// NewPlan is an ErrNewPlan that says more about what has changed.
type NewPlan string

func (e NewPlan) Error() string { return string(e) }

func (e NewPlan) Is(target error) bool { return target == ErrNewPlan }

const (
	ErrNoPump  NewPlan = "the vehicle cannot fill up at this place on this trip, choose another one"
	ErrClosed  NewPlan = "this fuel station is closed when the vehicle gets there, choose another one"
	ErrLowTank NewPlan = "the fuel in the tank is not enough for this trip, choose where to fill up"

	errNoWish Invalid = "choose where to fill up from the list, and how much"
	errNoTank Invalid = "this load was booked before there were tanks, so there is nothing to choose"
)

// ErrNoBooking means that a next load has gone, or has become a trip.
var ErrNoBooking = errors.New("this load does not wait any more, the vehicle may have started it already")

// mostOptions is how many places a player can choose from for one trip.
const mostOptions = 12

// FuelChoice is what a player says about the fuel of a trip. Without one, the plan
// decides. In a booking, that is one with nothing in it.
type FuelChoice struct {
	At     string `json:"at"`     // "city", the id of a stop, or "none"
	Amount string `json:"amount"` // "full" or "needed"
}

// checked returns the choice of a player as it is stored.
func (c *FuelChoice) checked() (*FuelChoice, error) {
	switch {
	case c == nil:
		return nil, nil
	case c.At == nowhere:
		return &FuelChoice{nowhere, fillUp}, nil // the amount does not matter
	case c.At == "" || len(c.At) > 40 || c.Amount != "" && c.Amount != fillUp && c.Amount != onlyNeeded:
		return nil, errNoWish
	case c.Amount == "":
		return &FuelChoice{c.At, fillUp}, nil
	}
	return c, nil
}

// fuelFacts are what a trip knows about its fuel from the beginning.
type fuelFacts struct {
	Tank   sim.Tank  `json:"tank"`   // at the departure
	Usual  sim.Money `json:"usual"`  // price of a litre
	Stop   *fuelStop `json:"stop"`   // null for nowhere
	Chosen bool      `json:"chosen"` // by the player

	Moves []fuelMove `json:"moves,omitempty"` // because stations have closed on the way
}

// fuelMove is another station to which the driver wants to go from some moment on.
type fuelMove struct {
	From time.Time `json:"from"`
	Stop fuelStop  `json:"stop"`
}

// last is where the driver wants to fill up now, or has.
func (f *fuelFacts) last() *fuelStop {
	if n := len(f.Moves); n > 0 {
		return &f.Moves[n-1].Stop
	}
	return f.Stop
}

// fuelStop is where a driver fills up.
type fuelStop struct {
	At      string    `json:"at"`   // as in FuelChoice
	City    string    `json:"city"` // empty for a stop at the road
	Leg     int       `json:"leg"`
	Price   sim.Money `json:"price"` // of a litre
	Amount  string    `json:"amount"`
	Ml      int64     `json:"ml"`
	TakesMs int64     `json:"takesMs"` // game time

	Value sim.Money `json:"value,omitempty"` // of all of it, only from the own station, where the price is not a whole number of cents
}

// tankUse is what a trip does with the tank, as things are now. It is stored with the
// trip, also when that is over.
type tankUse struct {
	Before sim.Tank  `json:"before"`
	After  sim.Tank  `json:"after"`
	Size   int64     `json:"size"`
	Burns  int64     `json:"burns"` // ml
	Costs  sim.Money `json:"costs"`
	Price  sim.Money `json:"price"`
	Stop   *fuelStop `json:"stop"`  // null if the vehicle does not fill up, also if another road led around the station
	Extra  sim.Tank  `json:"extra"` // bought on the way
	Chosen bool      `json:"chosen"`
}

// FuelView is the fuel of a trip as its company sees it, in whole litres. Nobody else
// does. The litres always add up: end = start - burns + stop + extra.
type FuelView struct {
	Start  int64         `json:"start"`
	Burns  int64         `json:"burns"`
	End    int64         `json:"end"`
	Tank   int64         `json:"tank"`
	Price  sim.Money     `json:"price"` // average one of what the trip burns
	Stop   *FuelStopView `json:"stop"`
	Extra  *FuelExtra    `json:"extra"` // null for most
	Chosen bool          `json:"chosen"`
}

// FuelExtra is what the driver had to buy on the way, because the tank was not enough.
type FuelExtra struct {
	Litres int64     `json:"litres"`
	Price  sim.Money `json:"price"`
}

// FuelPlace is a place that sells fuel. Either the city or the stop is null.
type FuelPlace struct {
	At    string    `json:"at"`
	City  *string   `json:"city"`
	Stop  *StopRef  `json:"stop"`
	Price sim.Money `json:"price"`
}

type FuelStopView struct {
	FuelPlace
	Litres int64  `json:"litres"`
	Amount string `json:"amount"`
}

// FuelQuote also says what the player can choose.
type FuelQuote struct {
	FuelView
	Options   []FuelOption `json:"options"`
	CanSkip   bool         `json:"canSkip"`   // the tank is enough
	Suggested *string      `json:"suggested"` // what the plan would do, null for no stop
}

type FuelOption struct {
	FuelPlace
	ArrivesAt int64   `json:"arrivesAt"`
	IsLate    *bool   `json:"isLate"` // null for an empty trip, for which nobody waits
	Full      FuelBuy `json:"full"`
	Needed    FuelBuy `json:"needed"`
}

type FuelBuy struct {
	Litres int64     `json:"litres"`
	Saves  sim.Money `json:"saves"` // against the usual price, negative where fuel is expensive
}

// TankView is what is in the tank of a vehicle that stands. On a trip, it is what it
// had at the departure.
type TankView struct {
	Litres int64     `json:"litres"`
	Tank   int64     `json:"tank"`
	Price  sim.Money `json:"price"` // average one of a litre
}

func litres(ml int64) int64 { return (ml + 500) / 1000 }

func viewOfTank(t sim.Tank, v sim.VehicleType) *TankView {
	return &TankView{litres(t.Ml), litres(v.Tank), t.Price()}
}

func (s fuelStop) place() FuelPlace {
	p := FuelPlace{At: s.At, Price: s.Price}
	if s.City != "" {
		p.City = &s.City
	} else {
		p.Stop = stopRef(s.At)
	}
	return p
}

// view returns nil for a trip from before there were tanks.
func (u *tankUse) view() *FuelView {
	if u == nil {
		return nil
	}
	v := &FuelView{Start: litres(u.Before.Ml), End: litres(u.After.Ml), Tank: litres(u.Size), Price: u.Price, Chosen: u.Chosen}
	// The other numbers are also those of the tank before and after this trip, so
	// this one takes what rounding leaves.
	v.Burns = v.Start - v.End
	if s := u.Stop; s != nil {
		v.Stop = &FuelStopView{s.place(), litres(s.Ml), s.Amount}
		v.Burns += v.Stop.Litres
	}
	if n := litres(u.Extra.Ml); n > 0 {
		v.Extra = &FuelExtra{n, u.Extra.Price()}
		v.Burns += n
	}
	return v
}

// fuelPrices are those of the world. What they return for a later day than today is a
// secret.
func (g *Game) fuelPrices() sim.FuelPrices {
	now := g.prices.now.Load()
	return sim.FuelPrices{Secret: g.fuelSecret, Usual: now.rates.FuelPerLitre, Countries: now.fuel.byCountry()}
}

// dayPrices are those of one day. They remember what is the same in a whole country.
type dayPrices struct {
	*Game
	sim.FuelPrices
	day   int
	waves map[string]int64
}

func (g *Game) pricesOn(day int) dayPrices {
	return dayPrices{g, g.fuelPrices(), day, map[string]int64{}}
}

func (p dayPrices) of(id, kind, country string) sim.Money {
	wave, ok := p.waves[country]
	if !ok {
		wave = p.Wave(country, p.day)
		p.waves[country] = wave
	}
	return p.At(kind, country, p.Luck(kind, id), wave)
}

func (p dayPrices) at(s stops.Stop) sim.Money { return p.of(s.ID, s.Kind, s.Country) }

func (p dayPrices) in(city string) sim.Money {
	country := ""
	if t := p.atlas[city]; t != nil {
		country = t.country
	}
	return p.of(city, sim.CityStation, country)
}

func (g *Game) loadFuelSecret(ctx context.Context) error {
	return g.db.QueryRow(ctx, `SELECT fuel_secret::text::bytea FROM world`).Scan(&g.fuelSecret)
}

// pump is a place where a vehicle can fill up on a trip.
type pump struct {
	sim.Station
	at, city string // see fuelStop
}

// pumps lists them: first the station of the city, which is always there, and then
// those right at the road that the vehicle reaches with what is in the tank. Stops away
// from the road are only for breaks. The prices are those of the day when the trip
// begins, or of the moment when the driver looks for another one on the way. A next load
// has those of now, because nobody may learn the prices of tomorrow from it. Stations that
// will be closed when the vehicle gets there are left out.
func (g *Game) pumps(p plan, at time.Time) []pump {
	prices, city := g.pricesOn(g.clock.Day(at)), g.atlas.cityOf(p.start)
	list := []pump{{sim.Station{Price: prices.in(city)}, inTheCity, city}}
	if p.fromStop != nil {
		list = nil
		if x, ok := stops.ByID(p.fromStop.ID); ok && x.Fuel && !g.hasNoFuel(x.ID, p.departs) {
			list = []pump{{sim.Station{Price: prices.at(x)}, whereItIs, ""}}
		}
	}
	if own := p.base.level(sim.FuelStation); own.Tank > 0 && p.base.Tank.Ml >= 1000 {
		list = append(list, pump{sim.Station{Price: p.base.Tank.Price(), Most: p.base.Tank.Ml}, inTheYard, city})
	}
	before := int64(0) // metres
	for i, l := range p.legs {
		for n, s := range l.Stops {
			x, ok := stops.ByID(s.ID)
			if !ok || !x.Fuel || s.In != 0 || s.At <= 0 || s.At >= l.DriveMs || slices.ContainsFunc(list, func(p pump) bool { return p.at == s.ID }) {
				continue
			}
			burned := p.towing().Burns(*p.rates, before+l.metersTo(s.At))
			if !p.use().Reaches(burned) {
				return list
			}
			if len(p.shut) > 0 {
				if there, ok := g.leaves(p, i, ms(s.At)); ok && p.isShut(s.ID, there) {
					continue
				}
			}
			list = append(list, pump{sim.Station{Leg: i, Stop: n + 1, At: ms(s.At), Before: burned, Price: prices.at(x)}, x.ID, ""})
		}
		before += l.Meters
	}
	return list
}

// hasNoFuel reports whether a stop is closed at some moment, as far as anybody knows.
func (g *Game) hasNoFuel(stop string, at time.Time) bool {
	g.shut.mu.RLock()
	defer g.shut.mu.RUnlock()
	return slices.ContainsFunc(g.shut.byStop[stop], func(x shut) bool { return x.isAt(at) })
}

// metersTo is how far a vehicle is on a leg after some driving time. The fuel counts
// evenly.
func (l leg) metersTo(at int64) int64 {
	return int64(float64(l.Meters) * float64(at) / float64(max(l.DriveMs, 1)))
}

// use is what the rules need to know about the fuel of a trip that has been worked out.
func (p plan) use() sim.Fuel {
	return sim.Fuel{Tank: p.fuel.Tank, Size: p.vehicle.Tank, Burns: p.burns, Usual: p.fuel.Usual}
}

// refuel decides where the driver fills up on a new trip, and works it out. If the
// player has a wish that is not possible, the plan decides, and lost says why.
func (g *Game) refuel(p plan) plan {
	dry := g.calculate(p) // without a stop
	w := p.wish
	if w != nil && w.At == nowhere && dry.use().IsEnough() {
		dry.fuel = &fuelFacts{Tank: dry.fuel.Tank, Usual: dry.fuel.Usual, Chosen: true}
		return dry
	}
	if w == nil && dry.use().HasReserve(dry.vehicle.Reserve) {
		return dry // as most trips
	}
	list := g.pumps(dry, g.priceDay(dry))
	if w != nil && w.At == nowhere {
		dry.lost = ErrLowTank
	} else if w != nil {
		if i := slices.IndexFunc(list, func(x pump) bool { return x.at == w.At }); i >= 0 {
			if p := g.fillingUp(dry, list[i], w.Amount, true); p.isPossible() {
				return p
			}
		}
		dry.lost = ErrNoPump
		if slices.ContainsFunc(dry.shut, func(x shut) bool { return x.Stop == w.At }) {
			dry.lost = ErrClosed
		}
	}
	if i := g.suggest(dry, list); i >= 0 {
		return g.fillingUp(dry, list[i], fillUp, false)
	}
	return dry
}

// priceDay is a moment on the day whose prices count for a new trip.
func (g *Game) priceDay(p plan) time.Time {
	if now := g.now(); now.Before(p.departs) {
		return now
	}
	return p.departs
}

// isPossible reports whether the driver of a new trip gets the fuel that he wants. He
// does not if he comes to the station a little later than planned without that stop, and
// it has closed by then.
func (p plan) isPossible() bool { return p.fuel.Stop == nil || p.filled != nil }

// amountAt is how much the driver buys at a pump.
func (p plan) amountAt(x pump, amount string) int64 {
	if amount == onlyNeeded {
		return x.Needed(p.use(), p.vehicle.Reserve)
	}
	return x.Room(p.use())
}

// fillingUp works out a trip with a stop at a pump. If hardly anything fits into the
// tank there, or the trip needs nothing more, the driver does not stop.
func (g *Game) fillingUp(dry plan, x pump, amount string, isChosen bool) plan {
	ml := dry.amountAt(x, amount)
	f := fuelFacts{Tank: dry.fuel.Tank, Usual: dry.fuel.Usual, Chosen: isChosen}
	if ml > 0 {
		f.Stop = &fuelStop{At: x.at, City: x.city, Leg: x.Leg, Price: x.Price, Amount: amount, Ml: ml, TakesMs: dry.vehicle.Refuel.Milliseconds()}
		if x.at == inTheYard {
			_, f.Stop.Value = dry.base.Tank.Burn(ml)
		}
	}
	dry.fuel = &f
	return g.calculate(dry)
}

// suggest returns the pump that the plan takes, or -1 for none. It gets a trip that was
// worked out without a stop.
func (g *Game) suggest(dry plan, list []pump) int {
	stations := make([]sim.Station, len(list))
	for i, x := range list {
		stations[i] = x.Station
	}
	best := dry.use().Choose(dry.vehicle.Reserve, stations, func(i int) (sim.Money, bool) {
		p := g.fillingUp(dry, list[i], fillUp, false)
		if !p.isPossible() {
			return math.MaxInt32, true
		}
		return p.costs.Total() - p.costs.Fuel - p.income(g.clock), g.isLate(p)
	})
	if best >= 0 && len(dry.shut) > 0 && !g.fillingUp(dry, list[best], fillUp, false).isPossible() {
		return -1
	}
	return best
}

func (g *Game) isLate(p plan) bool {
	return p.freight != nil && p.arrives(g.clock).After(p.freight.dueAt)
}

// wanted is a stop for fuel, and the time in which the driver of a trip wants to go
// there, in game time from the departure. The end is 0 if nothing has changed that.
type wanted struct {
	*fuelStop
	from, until time.Duration
}

func (g *Game) wantedStops(p plan) []wanted {
	if p.fuel == nil || p.fuel.Stop == nil {
		return nil
	}
	list := []wanted{{fuelStop: p.fuel.Stop}}
	for i := range p.fuel.Moves {
		m := &p.fuel.Moves[i]
		from := max(g.clock.Game(m.From).Sub(g.clock.Game(p.departs)), 1)
		list[i].until = from
		list = append(list, wanted{&m.Stop, from, 0})
	}
	return list
}

// goToPump puts the stop for fuel into the legs of a trip.
func (g *Game) goToPump(p plan, work []sim.Leg) {
	for _, s := range g.wantedStops(p) {
		if s.At == inTheCity || s.At == inTheYard || s.At == whereItIs {
			work[0].Refuel = ms(s.TakesMs)
			continue
		}
		if i := slices.IndexFunc(p.legs[s.Leg].Stops, func(x roadStop) bool { return x.ID == s.At && x.In == 0 }); i >= 0 {
			work[s.Leg].Pumps = append(work[s.Leg].Pumps, sim.Pump{Stop: i + 1, For: ms(s.TakesMs), From: s.from, Until: s.until})
		}
	}
}

// filledAt returns where a trip that has been worked out really stops for fuel, and what
// the driver buys there. That is nil without such a stop. A way around a trouble can lead
// around the station, too.
func (g *Game) filledAt(p plan) (*fuelStop, *sim.Fill) {
	i := slices.IndexFunc(p.segments, func(s sim.Segment) bool { return s.Kind == sim.Refuel })
	if i < 0 {
		return nil, nil
	}
	s := p.segments[i]
	if s.Stop == 0 {
		x := p.fuel.Stop
		return x, &sim.Fill{Ml: x.Ml, Price: x.Price, Value: x.Value}
	}
	stop, before := p.legs[s.Leg].Stops[s.Stop-1], int64(0)
	for _, l := range p.legs[:s.Leg] {
		before += l.Meters
	}
	for _, x := range g.wantedStops(p) {
		if x.At == stop.ID && x.Leg == s.Leg && s.Start >= x.from && (x.until == 0 || s.Start < x.until) {
			return x.fuelStop, &sim.Fill{Before: p.towing().Burns(*p.rates, before+p.legs[s.Leg].metersTo(stop.At)), Ml: x.Ml, Price: x.Price}
		}
	}
	return nil, nil
}

// tankUse is nil for a trip from before there were tanks.
func (p plan) tankUse() *tankUse {
	if p.fuel == nil {
		return nil
	}
	u := &tankUse{Before: p.fuel.Tank, After: p.tankAfter, Size: p.vehicle.Tank, Burns: p.burns, Costs: p.costs.Fuel, Price: p.used.Price, Extra: p.used.Extra, Chosen: p.fuel.Chosen}
	u.Stop = p.filled
	return u
}

// tankAfter is what truck k has in its tank after trip t. A trip from before there
// were tanks changes nothing.
const tankAfter = `coalesce(t.tank->'after', jsonb_build_object('ml', k.tank_ml, 'value', k.tank_value))`

// fuelQuote says what the player can choose for a trip that has been worked out.
func (g *Game) fuelQuote(p plan) *FuelQuote {
	dry := p
	dry.fuel = &fuelFacts{Tank: p.fuel.Tank, Usual: p.fuel.Usual}
	dry = g.calculate(dry)
	q := &FuelQuote{FuelView: *p.tankUse().view(), Options: []FuelOption{}, CanSkip: dry.use().IsEnough()}
	list := g.pumps(dry, g.priceDay(dry))
	if i := g.suggest(dry, list); i >= 0 {
		q.Suggested = &list[i].at
	}
	for _, x := range fewer(list, func(x pump) bool {
		return x.at == inTheCity || x.at == inTheYard || x.at == whereItIs || q.Suggested != nil && x.at == *q.Suggested || p.fuel.Stop != nil && x.at == p.fuel.Stop.At
	}) {
		there := g.fillingUp(dry, x, fillUp, true)
		if !there.isPossible() {
			continue
		}
		buys := func(ml int64) FuelBuy {
			return FuelBuy{litres(ml), sim.Money(litres(ml)) * (p.fuel.Usual - x.Price)}
		}
		o := FuelOption{FuelPlace: fuelStop{At: x.at, City: x.city, Price: x.Price}.place(), ArrivesAt: there.arrives(g.clock).UnixMilli(),
			Full: buys(dry.amountAt(x, fillUp)), Needed: buys(dry.amountAt(x, onlyNeeded))}
		if p.freight != nil {
			o.IsLate = new(g.isLate(there))
		}
		q.Options = append(q.Options, o)
	}
	return q
}

// fewer leaves out the most expensive pumps if there are too many. The others stay in
// their order.
func fewer(list []pump, isImportant func(pump) bool) []pump {
	if len(list) <= mostOptions {
		return list
	}
	byPrice := slices.Clone(list)
	slices.SortStableFunc(byPrice, func(a, b pump) int {
		switch x, y := isImportant(a), isImportant(b); {
		case x && !y:
			return -1
		case y && !x:
			return 1
		}
		return cmp.Compare(a.Price, b.Price)
	})
	return slices.DeleteFunc(slices.Clone(list), func(x pump) bool {
		return !slices.ContainsFunc(byPrice[:mostOptions], func(y pump) bool { return x.at == y.at })
	})
}

// FuelOf says what a player can choose for a next load that is booked already, as it
// looks now.
func (g *Game) FuelOf(ctx context.Context, companyID, truckID, freightID int64) (q *FuelQuote, err error) {
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		w, err := g.beforeNext(ctx, tx, companyID, truckID)
		if err != nil {
			return err
		}
		loads, err := waiting(ctx, tx, truckID)
		if err != nil {
			return err
		}
		i := slices.IndexFunc(loads, func(l booked) bool { return l.ID == freightID })
		if i < 0 {
			return fmt.Errorf("next load: %w", ErrNotFound)
		}
		if p := g.follow(w, loads)[i]; p.fuel != nil {
			q = g.fuelQuote(p)
		}
		return nil
	})
	return q, err
}

// SetFuel changes where the player wants to fill up on a next load. Nil lets the plan
// decide. Repeating a call with the same key changes nothing.
func (g *Game) SetFuel(ctx context.Context, companyID, truckID, freightID int64, choice *FuelChoice, key string) error {
	wish, err := choice.checked()
	if err != nil {
		return err
	}
	_, err = g.once(ctx, companyID, key, map[string]any{"do": "fuel", "vehicle": truckID, "load": freightID, "fuel": wish}, func(tx pgx.Tx) (int64, error) {
		w, err := g.beforeNext(ctx, tx, companyID, truckID)
		if err != nil {
			return 0, err
		}
		loads, err := waiting(ctx, tx, truckID)
		if err != nil {
			return 0, err
		}
		i := slices.IndexFunc(loads, func(l booked) bool { return l.ID == freightID })
		// On the planned departure the trip has begun, even if the server is behind.
		if i < 0 || !g.follow(w, loads)[i].departs.After(g.now()) {
			return 0, ErrNoBooking
		}
		if loads[i].Fuel == nil {
			return 0, errNoTank
		}
		loads[i].Fuel = cmp.Or(wish, &FuelChoice{})
		if err := g.follow(w, loads)[i].lost; err != nil {
			return 0, err
		}
		_, err = tx.Exec(ctx, `UPDATE booking SET fuel = $3 WHERE truck_id = $1 AND freight_id = $2 AND state = 'waiting'`, truckID, freightID, loads[i].Fuel)
		return 0, err
	})
	if err == nil {
		g.OnNextChange(companyID, truckID)
	}
	return err
}

// FuelToday has all prices of a game day. Everybody may know them.
type FuelToday struct {
	Day      int                  `json:"day"`
	Until    int64                `json:"until"` // midnight of the game, when others follow
	Usual    sim.Money            `json:"usual"`
	Cities   map[string]CityFuel  `json:"cities"`
	Stations map[string]sim.Money `json:"stations"` // at the roads, those for trucks
}

type CityFuel struct {
	Price  sim.Money `json:"price"`
	Before sim.Money `json:"before"` // on the day before
}

// FuelToday returns what fuel costs now.
func (g *Game) FuelToday() FuelToday {
	day := g.clock.Day(g.now())
	prices, before := g.pricesOn(day), g.pricesOn(day-1)
	f := FuelToday{Day: day, Until: g.clock.DayStart(day + 1).UnixMilli(), Usual: prices.Usual, Cities: map[string]CityFuel{}, Stations: map[string]sim.Money{}}
	for id := range g.atlas {
		if g.isBehind(id) {
			continue
		}
		f.Cities[id] = CityFuel{prices.in(id), before.in(id)}
	}
	for _, s := range stops.All() {
		if s.Trucks && s.Fuel && !g.isStopBehind(s.ID) {
			f.Stations[s.ID] = prices.at(s)
		}
	}
	return f
}
