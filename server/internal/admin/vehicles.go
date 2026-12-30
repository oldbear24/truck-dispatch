package admin

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// driversAndLeases returns the names of the drivers by vehicle, and which
// vehicles are leased. Nothing here is a secret of a driver: admins play, too.
func (a *Admin) driversAndLeases(ctx context.Context, trucks []int64) (drivers map[int64]*string, leased map[int64]bool, err error) {
	drivers, leased = map[int64]*string{}, map[int64]bool{}
	rows, err := a.db.Query(ctx, `SELECT k.id, d.name, l.truck_id IS NOT NULL FROM truck k
		LEFT JOIN driver d ON d.id = k.driver_id LEFT JOIN lease l ON l.truck_id = k.id WHERE k.id = ANY ($1)`, trucks)
	if err != nil {
		return nil, nil, err
	}
	var id int64
	var name *string
	var isLeased bool
	_, err = pgx.ForEachRow(rows, []any{&id, &name, &isLeased}, func() error {
		drivers[id], leased[id] = name, isLeased
		return nil
	})
	return drivers, leased, err
}

// ResetVehicle takes the name, the sign or the whole look of a vehicle away,
// which everybody can see. The player gets a message with the reason.
func (a *Admin) ResetVehicle(ctx context.Context, me account.Me, truckID int64, what game.ResetLook, reason string) (Player, error) {
	reason, err := optional(reason)
	if err != nil {
		return Player{}, err
	}
	companyID, err := a.game.ResetVehicle(ctx, truckID, what, func(tx pgx.Tx, v game.VehicleLook) error {
		var text string
		switch {
		case v.Before.Name != v.After.Name && (what.Look || what.Sign):
			text = fmt.Sprintf("An admin has given %s the name %s, and changed how it looks.", v.Before.Name, v.After.Name)
		case v.Before.Name != v.After.Name:
			text = fmt.Sprintf("An admin has given %s the name %s.", v.Before.Name, v.After.Name)
		case what.Look:
			text = fmt.Sprintf("An admin has put the look of %s back to standard.", v.Before.Name)
		default:
			text = fmt.Sprintf("An admin has removed the sign of %s.", v.Before.Name)
		}
		if err := a.game.Tell(ctx, tx, v.Company.ID, because(text, reason)); err != nil {
			return err
		}
		return a.record(ctx, tx, me, Entry{Action: "reset_vehicle", Subject: fmt.Sprintf("%s %d of %s", v.Type, v.Number, v.Company.Name),
			Before: v.Before, After: v.After, Reason: reason})
	})
	if err != nil {
		return Player{}, err
	}
	return a.byCompany(ctx, companyID)
}

// ResetPlate takes back the own text on the number plate of any vehicle. The player gets a
// letter about it.
func (a *Admin) ResetPlate(ctx context.Context, me account.Me, plate, reason string) (Player, error) {
	reason, err := optional(reason)
	if err != nil {
		return Player{}, err
	}
	companyID, err := a.game.ResetPlate(ctx, plate, func(tx pgx.Tx, r game.PlateReset) error {
		text := fmt.Sprintf("An admin has taken back the number plate %s. The vehicle has the usual one %s again.", r.Before, r.After)
		if err := a.game.Tell(ctx, tx, r.CompanyID, because(text, reason)); err != nil {
			return err
		}
		return a.record(ctx, tx, me, Entry{Action: "reset_plate", Subject: r.Company, Before: map[string]any{"plate": r.Before}, After: map[string]any{"plate": r.After, "of": r.Of, "id": r.ID}, Reason: reason})
	})
	if err != nil {
		return Player{}, err
	}
	return a.byCompany(ctx, companyID)
}
