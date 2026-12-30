package game

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// A truck can fetch a trailer that stands in another city. That is one more leg at the
// beginning of a trip: the truck drives there without a load, leaves its trailer and takes
// the other one. Then the trip ends, or goes on to a load that needs this trailer. Because
// it is one trip, either all of it happens or nothing.
//
// From the order on, nobody else can have the trailer.

var (
	ErrTrailerHere = errors.New("this trailer stands in the same city, so the truck can change to it at once")
	ErrNoTruck     = Invalid("only a truck can pull a trailer")
)

// fetching is a trailer that a truck takes on its way.
type fetching struct {
	Towed
	City  string `json:"city"`
	After int    `json:"after"` // the leg at whose end it changes
}

// goToTrailer adds the way to a free trailer to a plan. Without freight, that is all.
func (g *Game) goToTrailer(ctx context.Context, companyID int64, o Order, p plan, w whereabouts) (plan, error) {
	if w.vehicle.ID != sim.Truck.ID {
		return p, ErrNoTruck
	}
	if o.Trailer != "" {
		return p, Invalid("choose one trailer, and not a kind as well")
	}
	t, city, err := freeOne(ctx, g.db, companyID, o.Fetch)
	if err != nil {
		return p, err
	}
	if city == w.city && w.stop == nil {
		if o.FreightID == 0 {
			return p, ErrTrailerHere
		}
		return p, nil // it takes it at the start, see hitch
	}
	if o.FreightID == 0 {
		if o.To != "" && o.To != city {
			return p, Invalid("this trailer stands in another city")
		}
		p.to = city
	}
	there, err := g.empty(ctx, w, city)
	if err != nil {
		return p, g.whyNoRoad(err, w.city, city)
	}
	p.legs, p.fetch = []leg{there}, &fetching{t, city, 0}
	return p, nil
}

// freeOne returns a certain trailer that stands free, and its city.
func freeOne(ctx context.Context, q querier, companyID, id int64) (t Towed, city string, err error) {
	var isFree bool
	if err := q.QueryRow(ctx, `SELECT r.id, r.number, r.kind, coalesce(r.city_id, ''), `+freeTrailer+` FROM trailer r WHERE r.id = $1 AND r.company_id = $2 AND r.gone_at IS NULL`, id, companyID).
		Scan(&t.ID, &t.Number, &t.Kind, &city, &isFree); err != nil {
		return t, "", missing("trailer", err)
	}
	if !isFree {
		return t, "", ErrTrailerBusy
	}
	return t, city, nil
}

// reserveTrailer makes sure that the one that a plan fetches still stands free where the
// player has seen it. The caller has locked the truck. As soon as the trip or the booking
// is stored, the trailer is not free any more.
func (g *Game) reserveTrailer(ctx context.Context, tx pgx.Tx, companyID int64, w whereabouts, p plan) error {
	if p.freight != nil && p.freight.trailer != p.fetch.Kind {
		return Invalid(fmt.Sprintf("this load needs a %s", trailerNames[p.freight.trailer]))
	}
	if _, err := g.hitch(ctx, tx, companyID, w, "", 0); err != nil {
		return err // the one that it has must go back to the dealer
	}
	if err := lockTrailers(ctx, tx, companyID); err != nil {
		return err
	}
	_, city, err := freeOne(ctx, tx, companyID, p.fetch.ID)
	if err == nil && city != p.fetch.City {
		return ErrNewPlan
	}
	return err
}

// takeFetched changes the trailers of a truck when the stage for that ends. Both stand in
// the city where the other one was. The caller has locked the trip.
func takeFetched(ctx context.Context, tx pgx.Tx, companyID, truckID, tripID int64, seq int, at time.Time) error {
	var trailer *int64
	if err := tx.QueryRow(ctx, `SELECT (SELECT t.fetches FROM trip_segment s WHERE s.trip_id = t.id AND s.seq = $2 AND s.kind = $3) FROM trip t WHERE t.id = $1`, tripID, seq, sim.Swap).Scan(&trailer); err != nil || trailer == nil {
		return err
	}
	if _, err := tx.Exec(ctx, `SELECT FROM truck WHERE id = $1 FOR NO KEY UPDATE`, truckID); err != nil {
		return err
	}
	if err := lockTrailers(ctx, tx, companyID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE trailer SET city_id = (SELECT city_id FROM trailer WHERE id = $2), truck_id = NULL WHERE truck_id = $1`, truckID, *trailer); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `UPDATE trailer SET truck_id = $1, city_id = NULL WHERE id = $2 AND city_id IS NOT NULL`, truckID, *trailer)
	if err == nil && tag.RowsAffected() == 0 {
		return fmt.Errorf("trailer %d is not where truck %d wants to fetch it", *trailer, truckID)
	} else if err != nil {
		return err
	}
	return sendTrailersBack(ctx, tx, truckID, at) // the one that stays there
}

// ChangeTrailer lets a truck that stands in a city change to a free trailer there. It is
// done at once, but the truck cannot leave before the driver is ready.
func (g *Game) ChangeTrailer(ctx context.Context, companyID, truckID, trailerID int64, key string) error {
	_, err := g.once(ctx, companyID, key, map[string]any{"do": "change trailer", "vehicle": truckID, "trailer": trailerID}, func(tx pgx.Tx) (int64, error) {
		w, err := locate(ctx, tx, companyID, truckID)
		switch {
		case err != nil:
			return 0, err
		case w.vehicle.ID != sim.Truck.ID:
			return 0, ErrNoTruck
		case w.paused:
			return 0, ErrPaused
		case w.onTrip:
			return 0, ErrBusy
		case w.leaves:
			return 0, ErrLeaves
		case w.isShown:
			return 0, ErrInMuseum
		case w.driverID == nil:
			return 0, ErrNoDriver
		}
		if err := lockTrailers(ctx, tx, companyID); err != nil {
			return 0, err
		}
		t, city, err := freeOne(ctx, tx, companyID, trailerID)
		if err != nil {
			return 0, err
		}
		if city != w.city || w.stop != nil {
			return 0, Invalid("this trailer stands in another city, so the truck has to fetch it")
		}
		if err := swap(ctx, tx, truckID, plan{takes: &t}); err != nil {
			return 0, err
		}
		now := g.now()
		ready := now
		if w.ready.After(ready) {
			ready = w.ready
		}
		if _, err := tx.Exec(ctx, `UPDATE truck SET busy_with = 'trailer', busy_until = $2 WHERE id = $1`, truckID, ready.Add(g.clock.Real(sim.SwapTime))); err != nil {
			return 0, err
		}
		if err := sendTrailersBack(ctx, tx, truckID, now); err != nil {
			return 0, err
		}
		return 0, g.askDispatcher(ctx, tx, companyID, truckID)
	})
	if err == nil {
		g.OnTruckChange(truckID)
	}
	return err
}

// towing is the crew of a trip for its costs. With two trailers one after the other, each
// counts for its part of the way. Worn parts need more fuel, some of them only with a load.
func (p plan) towing() sim.Crew {
	c := p.crew
	if p.fetch == nil && p.care == nil {
		return c
	}
	var before, all, heavy float64
	for i, l := range p.legs {
		way := float64(l.Meters)
		if p.turn != nil && i == p.turn.Leg {
			way += float64(p.cut())
		}
		all += way
		if p.fetch != nil && i <= p.fetch.After {
			before += way
		}
		if l.Loaded {
			heavy += way
		}
	}
	if all == 0 {
		return c // it has not left
	}
	if p.fetch != nil {
		c.Trailer.ExtraFuel = (before*c.Trailer.ExtraFuel + (all-before)*sim.TrailerOf(p.fetch.Kind).ExtraFuel) / all
	}
	if p.care != nil {
		x, tonnes := p.wear(), 0.0
		if p.freight != nil {
			tonnes = p.freight.tonnes
		}
		more := ((all-heavy)*x.MoreFuel(0) + heavy*x.MoreFuel(tonnes)) / all
		c.Trailer.ExtraFuel = (1+c.Trailer.ExtraFuel)*(1+more) - 1
	}
	return c
}

// fetching makes the trailer that a booked trip takes one from another city, if it is.
func (p plan) fetching(city *string) plan {
	if city != nil {
		p.fetch, p.takes = &fetching{*p.takes, *city, 0}, nil
	}
	return p
}
