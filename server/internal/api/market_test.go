package api

import (
	"encoding/json"
	"fmt"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"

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
		offers = slices.DeleteFunc(offers, func(f game.Freight) bool { return f.Vehicle == "van" || f.Training })
		player.want(200, fmt.Sprintf(`[{"city":"%s","visits":1,"lastVisitAt":%d,"loadsFrom":%d,`, city, now.UnixMilli(), len(offers)), "GET", "/api/notebook", nil)
	}

	exec(`DELETE FROM freight`)
	exec(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at) VALUES
		('berlin', 'kiel', 'berlin-westhafen', 'kiel-wellsee', 'paper', 20, 91000, 650000, $1, $2),
		('berlin', 'hamburg', 'berlin-grossbeeren', 'hamburg-allermoehe', 'pallets', 20, 118300, 650000, $1, $2)`, now.Add(day), now.Add(2*day))
	exec(`UPDATE city_visit SET cargo = '{pallets,paper,pallets}', per_km = '{140,150,130}' WHERE city_id = 'berlin'`)
	anna.want(200, "[]", "GET", "/api/market", nil)
	bob.want(200, `[{"id":`, "GET", "/api/market", nil)
	if _, text, _ := bob.call("GET", "/api/notebook", nil); strings.TrimSpace(text) != fmt.Sprintf(
		`[{"city":"berlin","visits":1,"lastVisitAt":%d,"loadsFrom":3,"loadsTo":3,"averagePay":140,"bestPay":150,"topCargo":"pallets","trailers":[]}]`, now.UnixMilli()) {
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
}

const day = 24 * time.Hour

// Marks the characters and then looks for the marks in everything that players
// and server owners can read.
func TestCharactersNeverLeaveTheServer(t *testing.T) {
	clock := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC))
	site, db, g := newWholeSite(t, clock.now)
	if _, err := db.Exec(t.Context(), `UPDATE city_character SET needs = needs || '{xyzzy}', pay = 0.7654321`); err != nil {
		t.Fatal(err)
	}
	read := map[string]string{}
	anna := newBrowser(t, site, "10.0.0.1")
	call := func(status int, method, path string, body any) {
		t.Helper()
		got, text, _ := anna.call(method, path, body)
		if got != status {
			t.Errorf("%s %s: got %d %s, want %d", method, path, got, text, status)
		}
		read[fmt.Sprint(method, " ", path, " ", body)] = text
	}
	call(200, "GET", "/api/world", nil)
	call(422, "POST", "/api/signup", signUp("anna", "Anna Trans", "atlantis"))
	call(200, "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	if _, err := db.Exec(t.Context(), `INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'market_tick', '{"city": "atlantis"}')`, clock.now()); err != nil {
		t.Fatal(err)
	}
	if _, err := g.ProcessDue(t.Context()); err != nil { // opens all markets, and one tick fails
		t.Fatal(err)
	}
	call(200, "POST", "/api/quotes", map[string]any{"truckId": 1, "to": "kiel"})
	call(404, "POST", "/api/quotes", map[string]any{"truckId": 1, "to": "atlantis"})
	call(409, "POST", "/api/quotes", map[string]any{"truckId": 1, "freightId": 999_999})
	call(200, "POST", "/api/trips", map[string]any{"truckId": 1, "to": "kiel", "key": "00000000-0000-4000-8000-000000000001"})
	call(409, "POST", "/api/bookings", map[string]any{"truckId": 1, "freightId": 999_999, "key": "00000000-0000-4000-8000-000000000002"})
	clock.advance(day)
	if _, err := g.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	g.LearnRoads(t.Context()) // fills the markets
	for _, path := range []string{"/api/world", "/api/me", "/api/market", "/api/notebook", "/api/trips", "/api/trips/1", "/api/records", "/api/films", "/api/films/0", "/api/finance", "/api/routes/" + anna.anyRoute()} {
		call(200, "GET", path, nil)
	}
	read["live message"] = rawLive(t, anna)

	var failure string
	if err := db.QueryRow(t.Context(), `SELECT last_error FROM game_event WHERE payload->>'city' = 'atlantis'`).Scan(&failure); err != nil {
		t.Fatal(err)
	}
	read["stored error"], read["log"] = failure, logged.String()
	if !strings.Contains(read["log"], failure) || !strings.Contains(read["live message"], "Anna Trans") {
		t.Fatal("the log and the live message are not what this test thinks")
	}
	for name, text := range read {
		for _, mark := range []string{"xyzzy", "7654321", "sends", "needs", "Sends", "Needs", "Flavour"} {
			if strings.Contains(text, mark) {
				t.Errorf("%s contains %q", name, mark)
			}
		}
	}
}

// anyRoute returns the id of a road that the player may see.
func (b *browser) anyRoute() string {
	b.t.Helper()
	var offers []game.Freight
	if _, text, _ := b.call("GET", "/api/market", nil); json.Unmarshal([]byte(text), &offers) != nil || len(offers) == 0 || offers[0].RouteID == nil {
		b.t.Fatalf("market = %s, want offers with a road", text)
	}
	return *offers[0].RouteID
}

// In older versions every signed-in player could read /api/routes/1, 2, 3 and
// so on, and see which roads the server knew.
func TestRoadsCannotBeCounted(t *testing.T) {
	site, db, g := newSiteAt(t, nil)
	anna := newBrowser(t, site, "10.0.0.1")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	g.LearnRoads(t.Context())
	var known int
	if err := db.QueryRow(t.Context(), `SELECT count(*) FROM route_cache WHERE id <= 5`).Scan(&known); err != nil || known != 5 {
		t.Fatalf("%d of the first five roads are known, %v", known, err)
	}
	answer := func(id string) string {
		status, text, _ := anna.call("GET", "/api/routes/"+id, nil)
		return fmt.Sprint(status, " ", text)
	}
	want := answer("00000000-0000-4000-8000-000000000001") // is not there
	if !strings.HasPrefix(want, "404 ") {
		t.Errorf("a road that does not exist: %s", want)
	}
	for _, id := range []string{"1", "2", "3", "4", "5", "-1", "0", "one", "%27", strings.ToUpper(anna.anyRoute())} {
		if got := answer(id); got != want {
			t.Errorf("road %s: %s, want %s", id, got, want)
		}
	}
	anna.want(200, "[[", "GET", "/api/routes/"+anna.anyRoute(), nil)

	// Browsers keep a road, but never the answer that there is none.
	for id, want := range map[string]string{anna.anyRoute(): "private, max-age=31536000, immutable", "00000000-0000-4000-8000-000000000001": ""} {
		if _, _, res := anna.call("GET", "/api/routes/"+id, nil); res.Header.Get("Cache-Control") != want {
			t.Errorf("road %s may be kept: %q, want %q", id, res.Header.Get("Cache-Control"), want)
		}
	}

	// Nothing that a player gets contains the numbers of the server.
	everything := rawLive(t, anna)
	for _, path := range []string{"/api/world", "/api/market"} {
		_, text, _ := anna.call("GET", path, nil)
		everything += text
	}
	for _, field := range []string{"roadId", "road_id", "driveMs"} {
		if strings.Contains(everything, field) {
			t.Errorf("the answers contain %q", field)
		}
	}
}

// rawLive returns the first live message as it was sent, so that nothing in it
// is overlooked.
func rawLive(t *testing.T, b *browser) string {
	t.Helper()
	conn, _, err := websocket.Dial(t.Context(), b.site.URL+"/api/live", &websocket.DialOptions{HTTPClient: &b.Client})
	if err != nil {
		t.Fatal(err)
	}
	defer conn.CloseNow()
	_, text, err := conn.Read(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	return string(text)
}
