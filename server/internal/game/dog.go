package game

import (
	"context"
	"errors"

	"github.com/jackc/pgx/v5"
)

// Colleague, the dog, lives in the yard at home. He can ride along with one vehicle. When that
// comes back to the home city, he jumps out by himself. He costs nothing and changes nothing.

// ErrNoDogHere is for a vehicle that he cannot get into.
var ErrNoDogHere = errors.New("he can only get into a vehicle that stands in your home city and has a driver")

// TakeDog puts the dog into a vehicle, or lets him come home with 0. From wherever he is,
// somebody always takes him along to the yard.
func (g *Game) TakeDog(ctx context.Context, companyID, truckID int64) error {
	var before *int64
	err := pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		if truckID != 0 {
			// First the vehicle and then the company, as at an arrival.
			var isReady bool
			if err := tx.QueryRow(ctx, `SELECT coalesce(k.city_id = c.home_city AND k.at_stop IS NULL AND k.driver_id IS NOT NULL AND NOT EXISTS (SELECT FROM museum_stand s WHERE s.truck_id = k.id), false)
				FROM truck k JOIN company c ON c.id = k.company_id WHERE k.id = $2 AND k.company_id = $1 AND k.gone_at IS NULL FOR UPDATE OF k`, companyID, truckID).Scan(&isReady); err != nil {
				return missing("vehicle", err)
			}
			if !isReady {
				return ErrNoDogHere
			}
		}
		return tx.QueryRow(ctx, `WITH old AS (SELECT id, dog_truck FROM company WHERE id = $1 FOR UPDATE)
			UPDATE company c SET dog_truck = nullif($2::bigint, 0) FROM old WHERE c.id = old.id RETURNING old.dog_truck`, companyID, truckID).Scan(&before)
	})
	if err != nil {
		return err
	}
	if before != nil && *before != truckID {
		g.OnTruckChange(*before)
	}
	if truckID != 0 {
		g.OnTruckChange(truckID)
	}
	return nil
}

// dogIsHome reports whether the dog is in a vehicle that has just come to the home city. Then he
// jumps out, see dogStays. Because that locks the company, it comes after everything else.
func dogIsHome(ctx context.Context, tx pgx.Tx, truckID int64) (is bool, err error) {
	err = tx.QueryRow(ctx, `SELECT EXISTS (SELECT FROM truck k JOIN company c ON c.dog_truck = k.id AND c.home_city = k.city_id WHERE k.id = $1)`, truckID).Scan(&is)
	return is, err
}

// dogStays takes him out of a vehicle that comes home, leaves the company or goes into the museum.
func dogStays(ctx context.Context, tx pgx.Tx, truckID int64) error {
	_, err := tx.Exec(ctx, `UPDATE company SET dog_truck = NULL WHERE dog_truck = $1`, truckID)
	return err
}
