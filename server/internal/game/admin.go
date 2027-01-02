package game

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The commands of the admin panel. Package admin decides who may use them. Each
// one runs an also function in the same transaction, which writes the log.

// ErrLastOffer protects the rule that nobody can get stuck in a city.
var ErrLastOffer = errors.New("this is the last load in the city, and there is no road for another one yet")

func missing(what string, err error) error {
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("%s: %w", what, ErrNotFound)
	}
	return err
}

func lockCompany(ctx context.Context, tx pgx.Tx, id int64) (c Company, trucks []int64, err error) {
	err = tx.QueryRow(ctx, `SELECT id, name, home_city, ARRAY(SELECT k.id FROM truck k WHERE k.company_id = c.id AND k.gone_at IS NULL ORDER BY k.id)
		FROM company c WHERE id = $1 FOR NO KEY UPDATE`, id).Scan(&c.ID, &c.Name, &c.HomeCity, &trucks)
	return c, trucks, missing("company", err)
}

// MaxCorrection is the most that one correction can give or take.
const MaxCorrection = 1_000_000 * sim.Euro

// Correct gives money to a company, or takes some if the amount is negative.
// The player reads the reason in the bank statement.
func (g *Game) Correct(ctx context.Context, companyID int64, amount sim.Money, reason string,
	also func(tx pgx.Tx, c Company, before, after sim.Money) error) error {
	if amount == 0 || amount > MaxCorrection || amount < -MaxCorrection {
		return Invalid(fmt.Sprintf("the amount must be from 0.01 to %d EUR, to give or to take", MaxCorrection/sim.Euro))
	}
	reason, err := CleanText(reason, "reason", 3, 200)
	if err != nil {
		return err
	}
	var trucks []int64
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var c Company
		var err error
		if c, trucks, err = lockCompany(ctx, tx, companyID); err != nil {
			return err
		}
		before, err := balance(ctx, tx, companyID)
		if err != nil {
			return err
		}
		if err := bookFor(ctx, tx, companyID, g.now(), "correction", nil, &reason, entry{"correction", amount}); err != nil {
			return err
		}
		return also(tx, c, before, before+amount)
	})
	if err == nil {
		for _, id := range trucks { // the balance comes with every message about trucks
			g.OnNextChange(companyID, id)
		}
	}
	return err
}

// Rename gives a company another name.
func (g *Game) Rename(ctx context.Context, companyID int64, name string, also func(tx pgx.Tx, before, after Company) error) error {
	name, err := companyName(name)
	if err != nil {
		return err
	}
	var trucks []int64
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		var before Company
		var err error
		if before, trucks, err = lockCompany(ctx, tx, companyID); err != nil || before.Name == name {
			return err
		}
		_, err = tx.Exec(ctx, `UPDATE company SET name = $2 WHERE id = $1`, companyID, name)
		if pg, ok := errors.AsType[*pgconn.PgError](err); ok && pg.ConstraintName == "company_name" {
			return ErrCompanyNameTaken
		} else if err != nil {
			return err
		}
		after := before
		after.Name = name
		return also(tx, before, after)
	})
	if err == nil {
		for _, id := range trucks {
			g.OnTruckChange(id)
		}
	}
	return err
}

// TruckMove says what a truck was doing when an admin moved it.
type TruckMove struct {
	TruckID int64      `json:"truckId"`
	Company Company    `json:"-"`
	Number  int        `json:"-"`
	Type    string     `json:"-"`
	Name    string     `json:"-"`
	City    *string    `json:"city"` // where it stood
	Place   *string    `json:"place"`
	Stop    *StopRef   `json:"stop"` // or on the road
	Trip    *EndedTrip `json:"trip"` // or what it was on
	Next    *EndedLoad `json:"next"`

	AfterNext *EndedLoad `json:"afterNext"`
	Last      *EndedLoad `json:"last,omitempty"` // the third one
}

type EndedTrip struct {
	ID        int64      `json:"id"`
	To        string     `json:"to"`
	ToPlace   string     `json:"toPlace"`
	ArrivesAt int64      `json:"arrivesAt"`
	Costs     sim.Money  `json:"costs"` // that nobody has to pay now
	Load      *EndedLoad `json:"load"`  // null when empty
}

type EndedLoad struct {
	FreightID int64     `json:"freightId"`
	From      string    `json:"from"`
	To        string    `json:"to"`
	Cargo     string    `json:"cargo"`
	Reward    sim.Money `json:"reward"` // that nobody gets now
}

var errMovedOn = errors.New("the vehicle has just started another trip")

// MoveTruck puts a truck at a place in a city, whatever it was doing. Without a
// place, it is the main one. It is as if the trip of the truck had never
// started: nothing is paid, nothing is charged, the driver has worked no hours,
// and the notebook gets no page. The load of the trip is gone. The next load,
// which nobody has touched yet, returns to the market if it is still open.
func (g *Game) MoveTruck(ctx context.Context, truckID int64, city, place string, also func(tx pgx.Tx, was TruckMove, place string) error) error {
	t := g.atlas[city]
	if t == nil || len(t.places) == 0 {
		return Invalid("choose a city from the list")
	}
	if g.isBehind(city) {
		return ErrBorder
	}
	to := place
	if to == "" {
		to = t.places[0].ID
	} else if g.atlas.cityOf(to) != city {
		return Invalid("choose a place in this city")
	}
	for try := 1; ; try++ {
		err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
			was, err := g.pullOut(ctx, tx, truckID)
			if err != nil {
				return err
			}
			if was.City != nil && *was.City == city && (place == "" || *was.Place == place) {
				return ErrSameCity
			}
			if err := g.leaveMuseum(ctx, tx, was.Company.ID, truckID); err != nil {
				return err
			}
			if err := park(ctx, tx, truckID, city, to); err != nil {
				return err
			}
			if err := sendBack(ctx, tx, truckID, g.now()); err != nil {
				return err
			}
			// If it is a van, a load has to wait where it stands now.
			if err := lockMarket(ctx, tx, city); err != nil {
				return err
			}
			if err := g.offerErrands(ctx, tx, city, g.now(), 0); err != nil {
				return err
			}
			return also(tx, was, to)
		})
		if errors.Is(err, errMovedOn) && try < 5 {
			continue // once more, with the new trip
		}
		if err == nil {
			g.OnTruckChange(truckID)
			g.wakeWorker()
		}
		return err
	}
}

// leaveMuseum takes a vehicle away from its stand, if it has one. What visitors have paid until
// now stays in the books.
func (g *Game) leaveMuseum(ctx context.Context, tx pgx.Tx, companyID, truckID int64) error {
	var isShown bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM museum_stand WHERE truck_id = $1)`, truckID).Scan(&isShown); err != nil || !isShown {
		return err
	}
	if err := lockYards(ctx, tx, companyID); err != nil {
		return err
	}
	yards, err := yardsOf(ctx, tx, companyID)
	if err != nil {
		return err
	}
	if err := g.countYards(ctx, tx, companyID, yards, g.now()); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM museum_stand WHERE truck_id = $1`, truckID)
	return err
}

func park(ctx context.Context, tx pgx.Tx, truckID int64, city, place string) error {
	_, err := tx.Exec(ctx, `UPDATE truck SET city_id = $2, place_id = $3, at_stop = NULL WHERE id = $1`, truckID, city, place)
	return err
}

// pullOut ends the trip and the booking of a truck and locks it. The events of
// the trip find out by themselves that there is nothing left to do.
func (g *Game) pullOut(ctx context.Context, tx pgx.Tx, truckID int64) (TruckMove, error) {
	was := TruckMove{TruckID: truckID}
	// The trip first and then the truck, like when a trip ends. The other way
	// round, both could wait for each other.
	active := func(lock string) (id int64, err error) {
		err = tx.QueryRow(ctx, `SELECT id FROM trip WHERE truck_id = $1 AND state IN ('active', 'paused') `+lock, truckID).Scan(&id)
		if errors.Is(err, pgx.ErrNoRows) {
			return 0, nil
		}
		return id, err
	}
	tripID, err := active(`FOR UPDATE`)
	if err != nil {
		return was, err
	}
	if err := tx.QueryRow(ctx, `SELECT k.number, k.type, k.name, c.id, c.name, c.home_city FROM truck k JOIN company c ON c.id = k.company_id
		WHERE k.id = $1 AND k.gone_at IS NULL`, truckID).Scan(&was.Number, &was.Type, &was.Name, &was.Company.ID, &was.Company.Name, &was.Company.HomeCity); err != nil {
		return was, missing("truck", err)
	}
	w, err := locate(ctx, tx, was.Company.ID, truckID)
	lost := errors.Is(err, pgx.ErrNoRows) // neither in a city nor on a trip, which must never happen
	if err != nil && !lost {
		return was, err
	}
	if again, err := active(``); err != nil {
		return was, err
	} else if again != tripID {
		return was, errMovedOn
	}
	if w.stop != nil {
		was.Stop = &w.stop.StopRef
	} else if !w.onTrip || w.waits {
		was.City, was.Place = &w.city, &w.place
	}
	if w.paused {
		if err := tx.QueryRow(ctx, `SELECT to_city, to_place, arrives_at FROM trip WHERE id = $1`, tripID).Scan(&w.city, &w.place, &w.since); err != nil {
			return was, err
		}
	}
	if tripID != 0 {
		was.Trip = &EndedTrip{ID: tripID, To: w.city, ToPlace: w.place, ArrivesAt: w.since.UnixMilli()}
		var freightID *int64
		var costs int64
		if err := tx.QueryRow(ctx, `UPDATE trip SET state = 'cancelled', plan = NULL, cover = NULL WHERE id = $1 RETURNING freight_id, fuel + tolls + wages + upkeep + dispatcher + service + fines`,
			tripID).Scan(&freightID, &costs); err != nil {
			return was, err
		}
		// Nobody pays for the parts of a trip that ends like this, so they are the old ones.
		if _, err := tx.Exec(ctx, `UPDATE truck SET defect = p.defect FROM part_work p WHERE p.trip_id = $1 AND p.defect IS NOT NULL AND truck.id = p.truck_id`, tripID); err != nil {
			return was, err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM part_work WHERE trip_id = $1`, tripID); err != nil {
			return was, err
		}
		help, err := payNeighbours(ctx, tx, was.Company.ID, tripID, g.now())
		if err != nil {
			return was, err
		}
		was.Trip.Costs = sim.Money(costs) - help
		if freightID != nil {
			if was.Trip.Load, err = endedLoad(ctx, tx, *freightID); err != nil {
				return was, err
			}
		}
	}
	loads, err := waiting(ctx, tx, truckID)
	if err != nil {
		return was, err
	}
	loads = slices.DeleteFunc(loads, booked.isEmpty)
	for i, load := range []**EndedLoad{&was.Next, &was.AfterNext, &was.Last} {
		if i < len(loads) {
			if *load, err = endedLoad(ctx, tx, loads[i].ID); err != nil {
				return was, err
			}
		}
	}
	return was, dropNext(ctx, tx, truckID, 0, g.now())
}

// payNeighbours books what a trip owes to other companies whose service trucks have helped it
// or are on their way. They get their money whatever happens to the trip, so somebody has
// to pay it, also if nobody pays for the rest of the trip.
func payNeighbours(ctx context.Context, tx pgx.Tx, companyID, tripID int64, at time.Time) (sum sim.Money, err error) {
	if err := tx.QueryRow(ctx, `SELECT coalesce(sum(j.pays), 0)::bigint FROM service_job j JOIN incident i ON i.id = j.incident_id WHERE i.trip_id = $1 AND j.kind = 'neighbour'`, tripID).Scan(&sum); err != nil || sum == 0 {
		return 0, err
	}
	return sum, book(ctx, tx, companyID, at, "trip_costs", &tripID, entry{"service", -sum})
}

func endedLoad(ctx context.Context, tx pgx.Tx, freightID int64) (*EndedLoad, error) {
	l := EndedLoad{FreightID: freightID}
	var reward int64
	err := tx.QueryRow(ctx, `SELECT from_city, to_city, cargo, reward FROM freight WHERE id = $1`, freightID).Scan(&l.From, &l.To, &l.Cargo, &reward)
	l.Reward = sim.Money(reward)
	return &l, err
}

// MarketOffer is an open offer as an admin sees it. How many there are in a
// city, and how well they pay, tells something about its secret character.
type MarketOffer struct {
	ID        int64     `json:"id"`
	Vehicle   string    `json:"vehicle"` // the type that can take it
	From      string    `json:"from"`    // city
	To        string    `json:"to"`
	FromPlace string    `json:"fromPlace"`
	ToPlace   string    `json:"toPlace"`
	Cargo     string    `json:"cargo"`
	Tonnes    float64   `json:"tonnes"`
	Reward    sim.Money `json:"reward"`
	Meters    int64     `json:"meters"`
	ExpiresAt int64     `json:"expiresAt"`
	DueAt     int64     `json:"dueAt"`

	Trailer  *sim.TrailerKind `json:"trailer"`  // that it needs, null for a van
	TooHeavy float64          `json:"tooHeavy"` // tonnes above the limit, 0 for most
}

const marketOffer = `id, vehicle, from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, CASE WHEN vehicle = 'truck' THEN trailer END`

func scanOffer(row pgx.CollectableRow) (o MarketOffer, err error) {
	var expires, due time.Time
	var reward int64
	err = row.Scan(&o.ID, &o.Vehicle, &o.From, &o.To, &o.FromPlace, &o.ToPlace, &o.Cargo, &o.Tonnes, &reward, &o.Meters, &expires, &due, &o.Trailer)
	o.TooHeavy = sim.TooHeavy(o.Tonnes)
	o.Reward, o.ExpiresAt, o.DueAt = sim.Money(reward), expires.UnixMilli(), due.UnixMilli()
	return o, err
}

// MarketOf returns the open offers of one city. Training trips are no offers for
// everybody, so admins neither see nor remove them.
func (g *Game) MarketOf(ctx context.Context, city string) ([]MarketOffer, error) {
	var known bool
	if err := g.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM city WHERE id = $1)`, city).Scan(&known); err != nil {
		return nil, err
	} else if !known {
		return nil, fmt.Errorf("city: %w", ErrNotFound)
	}
	rows, err := g.db.Query(ctx, `SELECT `+marketOffer+` FROM freight
		WHERE from_city = $1 AND company_id IS NULL AND training_for IS NULL AND own_for IS NULL AND expires_at > $2 ORDER BY id`, city, g.now())
	if err != nil {
		return nil, err
	}
	return pgx.CollectRows(rows, scanOffer)
}

// NewFreight is an offer that an admin invents. What is 0 or empty is chosen as
// usual.
type NewFreight struct {
	From      string    `json:"from"` // city
	To        string    `json:"to"`
	FromPlace string    `json:"fromPlace"`
	ToPlace   string    `json:"toPlace"`
	Cargo     string    `json:"cargo"`
	Tonnes    float64   `json:"tonnes"`
	Reward    sim.Money `json:"reward"`
	OpenHours int       `json:"openHours"` // game hours on the market
}

const (
	maxReward    = 100_000 * sim.Euro
	maxOpenHours = 14 * 24
)

// roadFor finds a road for a load between two places where its cargo suits. If
// the admin chose none, the main ones come first.
func (g *Game) roadFor(ctx context.Context, in NewFreight) (leg, error) {
	choose := func(city, place string) ([]Place, error) {
		if g.atlas[city] == nil {
			return nil, Invalid("choose two cities from the list")
		}
		if g.isBehind(city) {
			return nil, ErrBorder
		}
		list := g.atlas.suitable(city, in.Cargo)
		if place != "" {
			list = slices.DeleteFunc(list, func(p Place) bool { return p.ID != place })
		}
		if len(list) == 0 {
			return nil, Invalid("this cargo cannot be loaded or unloaded there, choose another place")
		}
		return list, nil
	}
	from, err := choose(in.From, in.FromPlace)
	if err != nil {
		return leg{}, err
	}
	to, err := choose(in.To, in.ToPlace)
	if err != nil {
		return leg{}, err
	}
	carries := false
	for _, a := range from {
		for _, b := range to {
			if !sim.CargoByID(in.Cargo).Carries(a.rules(), b.rules()) {
				continue
			}
			carries = true
			if l, err := g.road(ctx, way{a.ID, b.ID, roadClass[sim.Truck.ID]}); !errors.Is(err, routing.ErrNoRoute) {
				l.Loaded = true
				return l, err
			}
		}
	}
	if !carries {
		return leg{}, Invalid("this cargo cannot go between these places: fish starts at a port, and sea goods start or end at one")
	}
	return leg{}, routing.ErrNoRoute
}

// AddOffer puts an offer for a truck on the market.
func (g *Game) AddOffer(ctx context.Context, in NewFreight, also func(tx pgx.Tx, o MarketOffer) error) error {
	i := slices.IndexFunc(sim.Truck.Cargoes, func(c sim.Cargo) bool { return c.ID == in.Cargo })
	if i < 0 {
		return Invalid(fmt.Sprintf("there is no cargo with the name %.40q", in.Cargo))
	}
	date, _ := g.today()
	cargo := date.Season.Price(sim.Truck.Cargoes[i])
	most := cargo.MaxTonnes
	if sim.CanBeTooHeavy(cargo.ID) {
		most = sim.MostTonnes
	}
	switch {
	case in.From == in.To:
		return Invalid("a load needs two different cities")
	case in.Tonnes != 0 && (in.Tonnes < cargo.MinTonnes || in.Tonnes > most):
		return Invalid(fmt.Sprintf("a load of this cargo has %g to %g tonnes", cargo.MinTonnes, most))
	case in.Reward < 0 || in.Reward > maxReward:
		return Invalid(fmt.Sprintf("the pay must be from 0.01 to %d EUR", maxReward/sim.Euro))
	case in.OpenHours < 0 || in.OpenHours > maxOpenHours:
		return Invalid(fmt.Sprintf("a load is on the market for 1 to %d game hours", maxOpenHours))
	}
	road, err := g.roadFor(ctx, in) // before the transaction, because the routing engine can take seconds
	if err != nil {
		return err
	}
	// The usual pay is that between two ordinary cities. The one that fits these
	// two would tell their characters.
	o := sim.NewOffer(g.rng, sim.EURules, cargo, g.freightPay()*sim.PayFactor(sim.Ordinary, sim.Ordinary), road.Meters, road.work(&freightOrder{handling: sim.Truck.Handling}))
	o = g.onRoad(o, in.From, in.To, road.Meters)
	if in.Tonnes != 0 {
		o = o.With(in.Tonnes)
	}
	if in.Reward != 0 {
		o.Reward = in.Reward
	}
	if in.OpenHours != 0 {
		open := time.Duration(in.OpenHours) * time.Hour
		o.OpenFor, o.DueIn = open, o.DueIn-o.OpenFor+open
	}
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if err := lockMarket(ctx, tx, in.From); err != nil {
			return err
		}
		if err := g.publish(ctx, tx, in.From, g.now(), []invention{{o, in.To, road, sim.Truck.ID, sim.Truck.Handling, nil, cargo.Trailer, nil}}); err != nil {
			return err
		}
		// With the market locked, the newest offer is the one from above.
		rows, err := tx.Query(ctx, `SELECT `+marketOffer+` FROM freight WHERE from_city = $1 AND training_for IS NULL AND own_for IS NULL ORDER BY id DESC LIMIT 1`, in.From)
		if err != nil {
			return err
		}
		added, err := pgx.CollectExactlyOneRow(rows, scanOffer)
		if err != nil {
			return err
		}
		return also(tx, added)
	})
}

// RemoveOffer takes an open offer off the market. If it was the last one in its
// city, a new one takes its place at once.
func (g *Game) RemoveOffer(ctx context.Context, id int64, also func(tx pgx.Tx, o MarketOffer) error) error {
	return pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		now := g.now()
		var city string
		err := tx.QueryRow(ctx, `SELECT from_city FROM freight WHERE id = $1`, id).Scan(&city)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrFreightGone
		} else if err != nil {
			return err
		}
		if err := lockMarket(ctx, tx, city); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `DELETE FROM freight WHERE id = $1 AND company_id IS NULL AND training_for IS NULL AND own_for IS NULL AND expires_at > $2 RETURNING `+marketOffer, id, now)
		if err != nil {
			return err
		}
		removed, err := pgx.CollectOneRow(rows, scanOffer)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrFreightGone
		} else if err != nil {
			return err
		}
		if removed.Vehicle == sim.Van.ID {
			// Vans that stand where it was find another one there.
			if err := g.offerErrands(ctx, tx, city, now, 0); err != nil {
				return err
			}
			return also(tx, removed)
		}
		if err := g.keepOneOpen(ctx, tx, city, now); err != nil {
			return err
		}
		if left, err := openOffers(ctx, tx, city, now.Add(g.clock.Real(alwaysOpen))); err != nil {
			return err
		} else if left == 0 {
			return ErrLastOffer
		}
		return also(tx, removed)
	})
}
