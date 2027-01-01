package game

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// routingPatience is how long a new player waits for the routing engine.
const routingPatience = 5 * time.Second

var ErrCompanyNameTaken = errors.New("another company has this name, choose a different one")

// Invalid is an input that the player can correct. Its text says how.
type Invalid string

func (e Invalid) Error() string { return string(e) }

type Company struct {
	ID       int64  `json:"id"`
	Name     string `json:"name"`
	HomeCity string `json:"homeCity"`
}

// inheritance is what every company starts with. Grandfather gave the names.
// Companies from before there were vans got theirs in a migration. The player
// drives the first one, and a helper the other.
var inheritance = []struct{ model, name string }{{"bozena", "Božena"}, {"flea", "Flea"}}

// FoundCompany creates a company with its start capital, its first truck and an
// old van, parked in the home city, where a few loads wait. The also function
// runs in the same transaction.
func (g *Game) FoundCompany(ctx context.Context, name, homeCity string, also func(tx pgx.Tx, companyID int64) error) error {
	name, err := companyName(name)
	if err != nil {
		return err
	}
	home := g.atlas[homeCity]
	if home == nil || len(home.places) == 0 {
		return Invalid("choose a home city from the list")
	}
	if !g.isOpen(homeCity) { // it would have no roads and no loads
		if g.isBehind(homeCity) {
			return errors.Join(ErrBorder, ErrNotOpen)
		}
		return ErrNotOpen
	}
	// Before the transaction, because the routing engine can take seconds. If
	// it does not answer soon, the company starts all the same and gets its
	// loads later.
	soon, cancel := context.WithTimeout(ctx, routingPatience)
	roadKnown := g.findShortRoad(soon, homeCity) == nil
	// The van and the training trip have to wait for the road plan if this fails.
	if err := errors.Join(g.findErrandRoad(soon, homeCity), g.findTrainingRoad(soon, homeCity)); err != nil {
		slog.Warn("not all roads for a new company are known yet", "city", homeCity, "error", err)
	}
	cancel()
	var vehicles []int64
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		now := g.now()
		var id int64
		err := tx.QueryRow(ctx, `INSERT INTO company (name, home_city, created_at) VALUES ($1, $2, $3) RETURNING id`,
			name, homeCity, now).Scan(&id)
		if pg, ok := errors.AsType[*pgconn.PgError](err); ok {
			if pg.ConstraintName == "company_name" {
				return ErrCompanyNameTaken
			}
		}
		if err != nil {
			return err
		}
		for i, v := range inheritance {
			model := sim.ModelByID(v.model)
			tank := model.Type.FullTank(g.rates().FuelPerLitre)
			driverID, err := g.firstDriver(ctx, tx, id, homeCity, i == 0)
			if err != nil {
				return err
			}
			var vehicleID int64
			if err := tx.QueryRow(ctx, `INSERT INTO truck (company_id, number, type, model, name, city_id, place_id, driver_id, is_inherited, since, tank_ml, tank_value)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, $9, $10, $11) RETURNING id`,
				id, i+1, model.Type.ID, model.ID, v.name, homeCity, home.places[0].ID, driverID, now, tank.Ml, int64(tank.Value)).Scan(&vehicleID); err != nil {
				return err
			}
			vehicles = append(vehicles, vehicleID)
			if model.Type.ID == sim.Truck.ID {
				if err := giveTrailer(ctx, tx, id, vehicleID, true, now); err != nil {
					return err
				}
			}
		}
		if err := g.givePlates(ctx, tx, id); err != nil {
			return err
		}
		// Two new companies in the same city wait for each other from here on.
		if err := lockMarket(ctx, tx, homeCity); err != nil {
			return err
		}
		site, isShared, err := g.siteAtHome(ctx, tx, homeCity)
		if err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO yard (company_id, city_id, is_home, since, site_id, shares_site) VALUES ($1, $2, true, $3, $4, $5)`, id, homeCity, now, site, isShared); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO home (company_id, city_id, house_id) VALUES ($1, $2, $3)`, id, homeCity, g.houseFor(id, homeCity, site)); err != nil {
			return err
		}
		if err := book(ctx, tx, id, now, "capital", nil, entry{"capital", sim.StartCapital}); err != nil {
			return err
		}
		if err := send(ctx, tx, id, story.Start, now); err != nil {
			return err
		}
		if err := also(tx, id); err != nil {
			return err
		}
		if err := g.offerErrands(ctx, tx, homeCity, now, 0); err != nil { // for the new van
			return err
		}
		if !roadKnown {
			return schedule(ctx, tx, now, welcome, welcomePayload{id})
		}
		if _, err = g.welcomeCompany(ctx, tx, id); err != nil {
			return err
		}
		return g.offerTraining(ctx, tx, id)
	})
	if err == nil {
		for _, id := range vehicles {
			g.OnTruckChange(id)
		}
		g.wakeWorker()
	}
	return err
}
