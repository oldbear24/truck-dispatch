package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestTrailersOnTheRoad(t *testing.T) {
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	var passed atomic.Int64
	clock := func() time.Time { return start.Add(time.Duration(passed.Load())) }
	site, db, g := newSiteAt(t, clock)
	number := func(sql string, args ...any) (id int64) {
		t.Helper()
		if err := db.QueryRow(t.Context(), sql, args...).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	offer := func(from, to, cargo string, tonnes int) int64 {
		t.Helper()
		return number(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at, trailer)
			SELECT a.city_id, b.city_id, a.id, b.id, $3, $4, 123400, 1000, $5, $6, 'tipper' FROM place a, place b WHERE a.id = $1 AND b.id = $2 RETURNING id`,
			from, to, cargo, tonnes, clock().Add(12*time.Hour), clock().Add(24*time.Hour))
	}
	trailer := func(kind, city string) int64 {
		t.Helper()
		return number(`INSERT INTO trailer (company_id, number, kind, city_id, is_inherited, paid, since) VALUES (1, (SELECT max(number) + 1 FROM trailer WHERE company_id = 1), $1, $2, false, 1900000, $3) RETURNING id`,
			kind, city, clock())
	}
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	home := *anna.trucks()[0].PlaceID
	load := offer(home, "kiel-melsdorf", "coal", 28)
	order := map[string]any{"truckId": 1, "freightId": load}

	// Refused, with the city where one stands.
	refused := func(want string) {
		t.Helper()
		if status, text, _ := anna.call("POST", "/api/quotes", order); status != 409 || strings.TrimSpace(text) != want {
			t.Errorf("got %d %s\nwant %s", status, text, want)
		}
	}
	refused(`{"error":"This needs a tipper, and no free one stands in Prague.","noTrailer":{"kind":"tipper","city":null}}`)
	trailer("tipper", "kiel")
	refused(`{"error":"This needs a tipper, and no free one stands in Prague. The nearest one is in Kiel.","noTrailer":{"kind":"tipper","city":"kiel"}}`)

	tipper := trailer("tipper", "prague")
	if _, text, _ := anna.call("GET", "/api/market", nil); !strings.Contains(text, `"trailer":"tipper","tooHeavy":3`) {
		t.Errorf("market = %s", text)
	}
	behind := fmt.Sprintf(`"trailer":{"id":%d,"number":3,"kind":"tipper","takes":true,"leaves":1},"tooHeavy":3,"check":{"chance":1,"fine":24000,"help":{"quick":22000,"cheap":11000}}`, tipper)
	_, text, _ := anna.call("POST", "/api/quotes", order)
	if !strings.HasSuffix(strings.TrimSpace(text), behind+"}") || !strings.Contains(text, `"segments":[{"kind":"swap","leg":0,`) || !strings.Contains(text, `"service":0,"fines":0}`) {
		t.Errorf("quote = %s", text)
	}

	order["key"], order["trailerId"] = "00000000-0000-4000-8000-000000000001", 1
	const newPlan = `{"error":"the plan of this vehicle has just changed, look at it again","newPlan":true}`
	anna.want(409, newPlan, "POST", "/api/trips", order)
	order["trailerId"] = tipper // with the same key
	anna.want(200, "{}", "POST", "/api/trips", order)

	annaHears, bobHears := anna.listen(), bob.listen()
	mine := annaHears()
	wantJSON(t, mine.Trailers, fmt.Sprintf(`[
		{"id":1,"number":1,"kind":"curtain","cityId":"prague","truckId":null,"reservedBy":null,"isInherited":true,"comesWith":1,"value":null,"lease":null},
		{"id":%d,"number":2,"kind":"tipper","cityId":"kiel","truckId":null,"reservedBy":null,"isInherited":false,"comesWith":null,"value":1710000,"lease":null},
		{"id":%d,"number":3,"kind":"tipper","cityId":null,"truckId":1,"reservedBy":null,"isInherited":false,"comesWith":null,"value":1710000,"lease":null}]`, tipper-1, tipper))
	wantJSON(t, mine.Trucks[0].Trip.Behind, "{"+behind+"}")
	if mine.Trucks[0].Trailer == nil || *mine.Trucks[0].Trailer != "tipper" || mine.Trucks[1].Trailer != nil {
		t.Errorf("trucks = %+v", mine.Trucks)
	}
	theirs := bobHears()
	if len(theirs.Trailers) != 1 || theirs.Trailers[0].ID == 1 {
		t.Errorf("a rival has %+v", theirs.Trailers)
	}
	if k := theirs.Trucks[0]; *k.Trailer != "tipper" {
		t.Errorf("a rival sees %+v", k)
	}
	wantJSON(t, theirs.Trucks[0].Trip.Behind, `{"trailer":null,"tooHeavy":0,"check":null}`)

	// The next load needs the same kind, and the one after that would need another.
	anna.want(200, `"takes":false,"leaves":null},"tooHeavy":0,"check":null}`, "POST", "/api/quotes", map[string]any{"truckId": 1, "freightId": offer("kiel-melsdorf", "rostock-marienehe", "sand", 24), "next": true})
	reefer := trailer("reefer", "kiel")
	fish := offer("kiel-melsdorf", "rostock-marienehe", "dairy", 20)
	if _, err := db.Exec(t.Context(), `UPDATE freight SET trailer = 'reefer' WHERE id = $1`, fish); err != nil {
		t.Fatal(err)
	}
	booking := map[string]any{"truckId": 1, "freightId": fish, "trailerId": tipper, "key": "00000000-0000-4000-8000-000000000002"}
	anna.want(409, newPlan, "POST", "/api/bookings", booking)
	booking["trailerId"] = reefer
	anna.want(200, "{}", "POST", "/api/bookings", booking)
	m := annaHears()
	if r := m.Trailers[3]; r.ID != reefer || r.ReservedBy == nil || *r.ReservedBy != 1 {
		t.Errorf("trailer = %+v, want it reserved", r)
	}
	if n := m.Trucks[0].Next; n == nil || n.Trailer.ID != reefer || !n.Trailer.Takes || *n.Trailer.Leaves != tipper {
		t.Errorf("next = %+v", n)
	}

	passed.Add(int64(10 * time.Hour))
	if _, err := g.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	var trips []game.TripSummary
	_, text, _ = anna.call("GET", "/api/trips", nil)
	if err := json.Unmarshal([]byte(text), &trips); err != nil || len(trips) != 2 || *trips[0].Trailer != "reefer" || *trips[1].Trailer != "tipper" || trips[1].TooHeavy != 3 {
		t.Errorf("trips = %s, %v", text, err)
	}

	anna.want(422, "only for an empty trip", "POST", "/api/quotes", map[string]any{"truckId": 1, "to": "berlin", "trailer": "boat"})
	anna.want(409, `"noTrailer":{"kind":"container","city":null}`, "POST", "/api/quotes", map[string]any{"truckId": 1, "to": "berlin", "trailer": "container"})
}
