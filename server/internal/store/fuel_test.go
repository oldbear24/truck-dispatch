package store_test

import (
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"
)

// Every vehicle of an old world gets a full tank at the usual price there, which an admin
// can have changed. What is planned already knows nothing about it.
func TestTanksComeToExistingWorlds(t *testing.T) {
	scan := func(db *pgxpool.Pool, sql string, into ...any) {
		t.Helper()
		if err := db.QueryRow(t.Context(), sql).Scan(into...); err != nil {
			t.Fatal(err)
		}
	}
	secrets := map[string]bool{}
	for price, change := range map[int]string{201: ``, 150: `DELETE FROM price WHERE name = 'fuelPerLitre';`} {
		db := upgraded(t, 11, beforeModels+change)
		var trucks, vans, onTheRoad, plans int
		scan(db, `SELECT count(*) FILTER (WHERE type = 'truck' AND tank_ml = 600000 AND tank_value = 600 * (SELECT coalesce(max(value), 150) FROM price WHERE name = 'fuelPerLitre')),
			count(*) FILTER (WHERE type = 'van' AND tank_ml = 80000 AND tank_value = 80 * (SELECT coalesce(max(value), 150) FROM price WHERE name = 'fuelPerLitre')),
			count(*) FILTER (WHERE city_id IS NULL) FROM truck`, &trucks, &vans, &onTheRoad)
		if trucks != 2 || vans != 2 || onTheRoad != 2 {
			t.Errorf("at %d cents, %d trucks and %d vans have a full tank, and %d are on the road", price, trucks, vans, onTheRoad)
		}
		var value int
		scan(db, `SELECT tank_value FROM truck WHERE id = 1`, &value)
		if value != 600*price {
			t.Errorf("a full tank has cost %d, want %d", value, 600*price)
		}
		scan(db, `SELECT (SELECT count(*) FROM trip WHERE tank IS NOT NULL) + (SELECT count(*) FROM booking WHERE fuel IS NOT NULL)`, &plans)
		if plans != 0 {
			t.Errorf("%d old plans know something about fuel", plans)
		}
		var secret string
		scan(db, `SELECT fuel_secret::text FROM world`, &secret)
		secrets[secret] = true
		if _, err := db.Exec(t.Context(), `UPDATE truck SET city_id = 'prague', place_id = NULL WHERE id = 1`); err == nil {
			t.Error("a truck can stand in a city without a place")
		}
	}
	if len(secrets) != 2 {
		t.Errorf("two worlds have the secrets %v", secrets)
	}
}
