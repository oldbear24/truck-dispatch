package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestHiddenMarketAndNotebook(t *testing.T) {
	now := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	site, db, _ := newSiteAt(t, func() time.Time { return now })
	exec := func(sql string, args ...any) {
		t.Helper()
		if _, err := db.Exec(t.Context(), sql, args...); err != nil {
			t.Fatal(err)
		}
	}
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))

	// Both start with loads at home and the first page of the notebook.
	for player, city := range map[*browser]string{anna: "prague", bob: "berlin"} {
		var offers []game.Freight
		if _, text, _ := player.call("GET", "/api/market", nil); json.Unmarshal([]byte(text), &offers) != nil || len(offers) < 3 {
			t.Fatalf("market = %s, want some loads", text)
		}
		for _, f := range offers {
			if f.From != city {
				t.Errorf("a player in %s sees %+v", city, f)
			}
		}
		player.want(200, fmt.Sprintf(`[{"city":"%s","visits":1,"lastVisitAt":%d,"loadsFrom":%d,`, city, now.UnixMilli(), len(offers)), "GET", "/api/notebook", nil)
	}

	exec(`DELETE FROM freight`)
	exec(`INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at) VALUES
		('berlin', 'kiel', 'paper', 20, 91000, 650000, $1, $2), ('berlin', 'hamburg', 'pallets', 20, 118300, 650000, $1, $2)`, now.Add(day), now.Add(2*day))
	exec(`UPDATE city_visit SET cargo = '{pallets,paper,pallets}', per_km = '{140,150,130}' WHERE city_id = 'berlin'`)
	anna.want(200, "[]", "GET", "/api/market", nil)
	bob.want(200, `[{"id":`, "GET", "/api/market", nil)
	if _, text, _ := bob.call("GET", "/api/notebook", nil); strings.TrimSpace(text) != fmt.Sprintf(
		`[{"city":"berlin","visits":1,"lastVisitAt":%d,"loadsFrom":3,"loadsTo":3,"averagePay":140,"bestPay":150,"topCargo":"pallets"}]`, now.UnixMilli()) {
		t.Errorf("notebook = %s", text)
	}
	if _, text, _ := anna.call("GET", "/api/notebook", nil); strings.Contains(text, "berlin") {
		t.Errorf("a rival's notebook = %s", text)
	}

	// What a player cannot see answers exactly like what is not there.
	var hidden int64
	if err := db.QueryRow(t.Context(), `SELECT min(id) FROM freight`).Scan(&hidden); err != nil {
		t.Fatal(err)
	}
	for _, path := range []string{"/api/quotes", "/api/trips", "/api/bookings"} {
		answer := func(freight int64) string {
			body := map[string]any{"truckId": 1, "freightId": freight, "key": "00000000-0000-4000-8000-000000000001"}
			if path == "/api/quotes" {
				delete(body, "key")
			}
			status, text, _ := anna.call("POST", path, body)
			return fmt.Sprint(status, " ", text)
		}
		if got, want := answer(hidden), answer(999_999); got != want || !strings.HasPrefix(got, "409 ") {
			t.Errorf("%s: %s for a hidden offer, %s for none", path, got, want)
		}
	}

	// Neither the public list of cities nor a live message tells more.
	for name, text := range map[string]string{"world": body(anna, "/api/world"), "live": live(t, anna)} {
		for _, secret := range []string{"sends", "needs", "loads", "pay", "pallets", "118300"} {
			if strings.Contains(strings.ToLower(text), secret) {
				t.Errorf("%s contains %q: %s", name, secret, text)
			}
		}
	}
}

const day = 24 * time.Hour

func body(b *browser, path string) string {
	_, text, _ := b.call("GET", path, nil)
	return text
}

func live(t *testing.T, b *browser) string {
	t.Helper()
	text, err := json.Marshal(b.live())
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}
