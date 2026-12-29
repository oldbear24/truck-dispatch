package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestFuelInThePage(t *testing.T) {
	clock := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC))
	site, db, _ := newWholeSite(t, clock.now)
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(401, "", "GET", "/api/fuel", nil)
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	offer := func(from, to string) (id int64) {
		t.Helper()
		if err := db.QueryRow(t.Context(), `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
			SELECT a.city_id, b.city_id, a.id, b.id, 'steel', 24, 123400, 1000, $3, $4 FROM place a, place b WHERE a.id = $1 AND b.id = $2 RETURNING id`,
			from, to, clock.now().Add(12*time.Hour), clock.now().Add(24*time.Hour)).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}

	// The prices of today, for everybody the same.
	_, text, _ := anna.call("GET", "/api/fuel", nil)
	var today struct {
		Day, Until, Usual int64
		Cities            map[string]map[string]int64
		Stations          map[string]int64
	}
	if err := json.Unmarshal([]byte(text), &today); err != nil || today.Day != 0 || today.Usual != 150 || today.Until != clock.now().Add(3*time.Hour).UnixMilli() ||
		len(today.Cities) != len(game.StartCities) || len(today.Cities["prague"]) != 2 || today.Cities["prague"]["price"] == 0 || today.Cities["prague"]["before"] == 0 || len(today.Stations) < 1_500 {
		t.Errorf("prices = %.300s, %v", text, err)
	}
	if _, again, _ := bob.call("GET", "/api/fuel", nil); again != text {
		t.Error("others have other prices")
	}

	// What an old page sends still works, and every quote has all that a new one needs.
	if _, err := db.Exec(t.Context(), `UPDATE truck SET tank_ml = 50000, tank_value = 7600 WHERE id = 1`); err != nil {
		t.Fatal(err)
	}
	order := map[string]any{"truckId": 1, "freightId": offer(*anna.trucks()[0].PlaceID, "kiel-melsdorf")}
	price := today.Cities["prague"]["price"]
	anna.want(200, `"fuel":{"start":50,"burns":0,"end":600,"tank":600,"price":1`, "POST", "/api/quotes", withFuel(order, "city", "full"))
	anna.want(200, fmt.Sprintf(`"stop":{"at":"city","city":"prague","stop":null,"price":%[1]d,"litres":550,"amount":"full"},"extra":null,"chosen":true,"options":[{"at":"city","city":"prague","stop":null,"price":%[1]d,"arrivesAt":`, price),
		"POST", "/api/quotes", withFuel(order, "city", "full"))
	anna.want(200, `"canSkip":true,"suggested":`, "POST", "/api/quotes", order)
	const noPump = `{"error":"the vehicle cannot fill up at this place on this trip, choose another one","newPlan":true}`
	for _, path := range []string{"/api/quotes", "/api/trips"} {
		bad := withFuel(order, "n0", "full")
		if path == "/api/trips" {
			bad["key"] = numbered(1)
		}
		anna.want(409, noPump, "POST", path, bad)
		bad["fuel"] = map[string]any{"at": "city", "amount": "a bit"}
		anna.want(422, "choose where to fill up", "POST", path, bad)
	}
	send := withFuel(order, "none", "")
	send["key"] = numbered(1)
	anna.want(200, "{}", "POST", "/api/trips", send)

	hears, rival := anna.listen(), bob.listen()
	k := hears().Trucks[0]
	wantJSON(t, k.Fuel, `{"litres":50,"tank":600,"price":152}`)
	wantJSON(t, k.Trip.Fuel, `{"start":50,"burns":0,"end":50,"tank":600,"price":152,"stop":null,"extra":null,"chosen":true}`)
	if k := rival().Trucks[0]; k.Fuel != nil || k.Trip.Fuel != nil {
		t.Errorf("a rival sees %+v and %+v", k.Fuel, k.Trip.Fuel)
	}

	// A next load, and what one can still change about it.
	id := offer("kiel-melsdorf", "rostock-marienehe")
	booking := map[string]any{"truckId": 1, "freightId": id, "key": numbered(2), "fuel": map[string]any{"at": "city", "amount": "needed"}}
	anna.want(200, "{}", "POST", "/api/bookings", booking)
	n := hears().Trucks[0].Next
	if n == nil || !n.Fuel.Chosen || n.Fuel.Stop == nil || n.Fuel.Stop.Litres != 11 || *n.Fuel.Stop.City != "kiel" {
		t.Fatalf("next = %+v", n)
	}
	of, change := fmt.Sprintf("/api/trucks/1/fuel?freightId=%d", id), "/api/trucks/1/fuel"
	anna.want(200, `{"fuel":{"start":50,"burns":`, "GET", of, nil)
	anna.want(200, `"canSkip":true,"suggested":"`, "GET", of, nil)
	bob.want(404, "not found", "GET", of, nil)
	anna.want(404, "not found", "GET", "/api/trucks/1/fuel?freightId=999", nil)
	for _, path := range []string{"/api/trucks/1/fuel", "/api/trucks/1/fuel?freightId=x", "/api/trucks/one/fuel?freightId=1"} {
		anna.want(404, "", "GET", path, nil)
	}
	body := map[string]any{"freightId": id, "fuel": nil, "key": numbered(3)}
	bob.want(404, "not found", "POST", change, body)
	anna.want(403, "", "POST", change, body, "Sec-Fetch-Site", "cross-site")
	anna.want(400, "UUID", "POST", change, map[string]any{"freightId": id, "fuel": nil, "key": "x"})
	anna.want(409, noPump, "POST", change, map[string]any{"freightId": id, "fuel": map[string]any{"at": "n0", "amount": "full"}, "key": numbered(3)})
	anna.want(409, "does not wait any more", "POST", change, map[string]any{"freightId": 999, "fuel": nil, "key": numbered(3)})
	anna.want(200, "{}", "POST", change, body)
	if n := hears().Trucks[0].Next; n.Fuel.Chosen || n.Fuel.Stop == nil || n.Fuel.Stop.Amount != "full" {
		t.Errorf("next = %+v, want the plan to decide", n.Fuel)
	}
	if strings.Contains(rawLive(t, bob), "litres\":50") {
		t.Error("a rival knows how much is in the tank")
	}
}

func withFuel(order map[string]any, at, amount string) map[string]any {
	with := map[string]any{"fuel": map[string]any{"at": at, "amount": amount}}
	for k, v := range order {
		with[k] = v
	}
	return with
}
