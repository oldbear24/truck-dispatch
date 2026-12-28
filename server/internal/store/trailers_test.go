package store_test

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What the cargo paid in version 0.11.0, when every truck could take everything.
var payBefore = map[string]float64{"pallets": 1.00, "beverages": 0.95, "paper": 0.95, "furniture": 1.00, "food": 1.05, "steel": 1.05, "car_parts": 1.12, "machinery": 1.20,
	"parcels": 1.08, "grain": 0.95, "timber": 0.95, "containers": 1.10}

// Grain and containers need special trailers now. Nobody with a normal one may feel
// that: an average load from each city pays what it did, and everything else about
// the secret characters stays.
func TestNormalLoadsPayAsBefore(t *testing.T) {
	average := func(sends []string, pay func(string) float64) float64 {
		sum, weights := 0.0, 0.0
		for i, id := range sends {
			weight := float64(len(sends) - i) // the first one is the most common
			sum, weights = sum+pay(id)*weight, weights+weight
		}
		return sum / weights
	}
	type character struct {
		sends, needs []string
		loads        int
		pay          float64
	}
	before := map[string]character{}
	var rows strings.Builder
	list := func(cargo []string) string { return "'{" + strings.Join(cargo, ",") + "}'" }
	for i, c := range game.StartCities[:31] { // that version 0.11.0 had
		was := character{slices.Clone(c.Sends), []string{"food", "grain", "containers"}, 2 + i%7, 0.6 + float64(i)/50}
		switch c.ID { // what version 0.11.0 did not know yet
		case "rostock", "bremen":
			was.sends = was.sends[:len(was.sends)-1]
		}
		before[c.ID] = was
		fmt.Fprintf(&rows, "INSERT INTO city VALUES ('%s', '%s', '%s', %v, %v); INSERT INTO city_character VALUES ('%s', %s, %s, %d, %v);\n",
			c.ID, c.Name, c.Country, c.Lon, c.Lat, c.ID, list(was.sends), list(was.needs), was.loads, was.pay)
	}
	// Characters of another flavour, from much older versions. The last two would have
	// nothing left, so nobody can work out anything for them.
	for id, sends := range map[string][]string{"older": {"grain", "steel"}, "same": {"pallets"}, "only": {"containers"}, "both": {"grain", "containers"}} {
		before[id] = character{sends, []string{"food"}, 5, 0.9}
		fmt.Fprintf(&rows, "INSERT INTO city VALUES ('%s', '%s', 'XX', 1, 1); INSERT INTO city_character VALUES ('%s', %s, '{food}', 5, 0.9);\n", id, id, id, list(sends))
	}
	db := upgraded(t, 16, rows.String())
	changed := 0
	for id, was := range before {
		var is character
		if err := db.QueryRow(t.Context(), `SELECT sends, needs, loads, pay FROM city_character WHERE city_id = $1`, id).Scan(&is.sends, &is.needs, &is.loads, &is.pay); err != nil {
			t.Fatal(err)
		}
		if !slices.Equal(is.needs, was.needs) || is.loads != was.loads {
			t.Errorf("%s was %+v and is %+v", id, was, is)
		}
		if i := slices.IndexFunc(game.StartCities, func(c game.StartCity) bool { return c.ID == id }); i >= 0 && !slices.Equal(is.sends, game.StartCities[i].Sends) || i < 0 && !slices.Equal(is.sends, was.sends) {
			t.Errorf("%s sends %v", id, is.sends)
		}
		normal, special := sim.Split(is.sends)
		if len(normal) == 0 || len(special) == 0 {
			if is.pay != was.pay {
				t.Errorf("%s has nothing to do with it, but its pay went from %v to %v", id, was.pay, is.pay)
			}
			continue
		}
		changed++
		old := was.pay * average(was.sends, func(cargo string) float64 { return payBefore[cargo] })
		now := is.pay * average(normal, func(cargo string) float64 { return sim.CargoByID(cargo).Pay })
		if math.Abs(now/old-1) > 1e-9 {
			t.Errorf("an average load from %s paid %.4f of the usual rate, and pays %.4f now", id, old, now)
		}
	}
	if changed != 9 {
		t.Errorf("%d cities have changed, want the eight that send grain or containers, and the older one", changed)
	}
}
