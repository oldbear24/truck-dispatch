package api

import (
	"encoding/json"
	"fmt"
	"slices"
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
	refused(`{"error":"This needs a tipper, and no free one stands in Prague.","noTrailer":{"kind":"tipper","city":null,"id":null}}`)
	inKiel := trailer("tipper", "kiel")
	refused(fmt.Sprintf(`{"error":"This needs a tipper, and no free one stands in Prague. The nearest one is in Kiel.","noTrailer":{"kind":"tipper","city":"kiel","id":%d}}`, inKiel))

	tipper := trailer("tipper", "prague")
	if _, text, _ := anna.call("GET", "/api/market", nil); !strings.Contains(text, `"trailer":"tipper","tooHeavy":3`) {
		t.Errorf("market = %s", text)
	}
	behind := fmt.Sprintf(`"trailer":{"id":%d,"number":3,"kind":"tipper","takes":true,"leaves":1},"tooHeavy":3,"check":{"chance":1,"fine":24000,"help":{"quick":22000,"cheap":11000},"heard":null},"fetches":null`, tipper)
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
		{"id":1,"number":1,"kind":"curtain","cityId":"prague","truckId":null,"reservedBy":null,"isInherited":true,"comesWith":1,"value":null,"lease":null,"plate":{"country":"CZ","text":%q}},
		{"id":%d,"number":2,"kind":"tipper","cityId":"kiel","truckId":null,"reservedBy":null,"isInherited":false,"comesWith":null,"value":1710000,"lease":null,"plate":null},
		{"id":%d,"number":3,"kind":"tipper","cityId":null,"truckId":1,"reservedBy":null,"isInherited":false,"comesWith":null,"value":1710000,"lease":null,"plate":null}]`, mine.Trailers[0].Plate.Text, tipper-1, tipper)) // the test has made the last two without plates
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
	wantJSON(t, theirs.Trucks[0].Trip.Behind, `{"trailer":null,"tooHeavy":0,"check":null,"fetches":null}`)

	// The next load needs the same kind, and the one after that would need another.
	anna.want(200, `"takes":false,"leaves":null},"tooHeavy":0,"check":null,"fetches":null}`, "POST", "/api/quotes", map[string]any{"truckId": 1, "freightId": offer("kiel-melsdorf", "rostock-marienehe", "sand", 24), "next": true})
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
	anna.want(409, `"noTrailer":{"kind":"container","city":null,"id":null}`, "POST", "/api/quotes", map[string]any{"truckId": 1, "to": "berlin", "trailer": "container"})
}

func TestTrailersAtTheDealer(t *testing.T) {
	site, db, _ := newWholeSite(t, nil)
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	_, text, _ := anna.call("GET", "/api/dealer", nil)
	var dealer struct {
		Trailers []json.RawMessage `json:"trailers"`
	}
	if err := json.Unmarshal([]byte(text), &dealer); err != nil || len(dealer.Trailers) != 4 {
		t.Fatalf("dealer = %s, %v", text, err)
	}
	wantJSON(t, dealer.Trailers[0], `{"kind":"curtain","price":1200000,"valueAfterYear":990000,"lease":{"deposit":300000,"payment":12000,"everyDays":7},"extraFuelPercent":0,"cargo":[]}`)
	if tipper := string(dealer.Trailers[2]); !strings.HasPrefix(tipper, `{"kind":"tipper","price":1900000,`) || !strings.Contains(tipper, `{"id":"coal","season":null,"cities":["katowice","ostrava"]}`) || !strings.Contains(tipper, `{"id":"salt","season":"winter","cities":[`) {
		t.Errorf("tipper = %s", tipper)
	}

	hears := anna.listen()
	hears()
	lease := map[string]any{"kind": "container", "how": "lease", "key": "00000000-0000-4000-8000-000000000001"}
	anna.want(422, "from the list", "POST", "/api/trailers", map[string]any{"kind": "boat", "how": "buy", "key": "00000000-0000-4000-8000-000000000002"})
	anna.want(409, "not enough money", "POST", "/api/trailers", map[string]any{"kind": "reefer", "how": "buy", "key": "00000000-0000-4000-8000-000000000002"})
	anna.want(400, "UUID", "POST", "/api/trailers", map[string]any{"kind": "container", "how": "lease", "key": "no"})
	anna.want(200, `{"id":4}`, "POST", "/api/trailers", lease) // the refused one has used up a number
	anna.want(200, `{"id":4}`, "POST", "/api/trailers", lease)
	m := hears()
	if len(m.Trailers) != 2 || m.Balance != 1_000_000-500_000-20_000 {
		t.Fatalf("message = %+v", m)
	}
	wantJSON(t, m.Trailers[1], fmt.Sprintf(`{"id":4,"number":2,"kind":"container","cityId":"prague","truckId":null,"reservedBy":null,"isInherited":false,"comesWith":null,"value":null,
		"lease":{"payment":20000,"everyDays":7,"nextAt":%d,"deposit":500000,"missed":0},"plate":{"country":"CZ","text":%q}}`, m.Trailers[1].Lease.NextAt, m.Trailers[1].Plate.Text))
	_, text, _ = anna.call("GET", "/api/finance", nil)
	if !strings.Contains(text, `"kind":"lease","from":null,"to":null,"amount":-20000`) || !strings.Contains(text, `"trailer":"container"`) {
		t.Errorf("statement = %s", text)
	}

	key := map[string]any{"key": "00000000-0000-4000-8000-000000000003"}
	bob.want(404, "not found", "POST", "/api/trailers/4/return", key)
	anna.want(409, "leased", "POST", "/api/trailers/4/sell", key)
	anna.want(409, "belongs to a truck", "POST", "/api/trailers/1/sell", key)
	if _, err := db.Exec(t.Context(), `UPDATE trailer SET city_id = 'kiel' WHERE id = 4`); err != nil {
		t.Fatal(err)
	}
	anna.want(409, "only in your home city", "POST", "/api/trailers/4/return", key)
	if _, err := db.Exec(t.Context(), `UPDATE trailer SET city_id = 'prague' WHERE id = 4`); err != nil {
		t.Fatal(err)
	}
	anna.want(200, "{}", "POST", "/api/trailers/4/return", key)
	for m = hears(); len(m.Trailers) != 1; m = hears() { // the double click has sent one more
	}
	if m.Balance != 980_000 {
		t.Errorf("message = %+v", m)
	}
}

func TestFetchATrailerInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	trailer := func(kind, city string) int {
		return p.count(`INSERT INTO trailer (company_id, number, kind, city_id, is_inherited, paid, since) VALUES (2, (SELECT max(number) + 1 FROM trailer WHERE company_id = 2), $1, $2, false, 1900000, $3) RETURNING id`, kind, city, p.game.Now())
	}
	reefer, tipper := trailer("reefer", "berlin"), trailer("tipper", "prague")
	quote := fields{"truckId": 3, "fetch": reefer}
	anna.want(200, fmt.Sprintf(`"check":null,"fetches":{"id":%d,"number":2,"kind":"reefer","city":"berlin","after":0}}`, reefer), "POST", "/api/quotes", quote)
	anna.want(409, "stands in the same city", "POST", "/api/quotes", fields{"truckId": 3, "fetch": tipper})
	anna.want(422, "another city", "POST", "/api/quotes", fields{"truckId": 3, "fetch": reefer, "to": "kiel"})
	bob.want(404, "not found", "POST", "/api/vehicles/3/trailer", fields{"trailerId": tipper, "key": numbered(1)})
	anna.want(400, "UUID", "POST", "/api/vehicles/3/trailer", fields{"trailerId": tipper, "key": "no uuid"})
	for range 2 {
		anna.wantText("POST", "/api/vehicles/3/trailer", fields{"trailerId": tipper, "key": numbered(1)}, `{}`)
	}
	hears := anna.listen()
	m := hears()
	k := m.Trucks[slices.IndexFunc(m.Trucks, func(k game.TruckView) bool { return k.ID == 3 })]
	wantJSON(t, k.Own.Busy, fmt.Sprintf(`{"with":"trailer","until":%d}`, p.game.Now().Add(30*time.Minute/4).UnixMilli()))
	quote["key"] = numbered(2)
	for range 2 {
		anna.wantText("POST", "/api/trips", quote, `{}`)
	}
	for m = hears(); len(m.Trucks) == 0 || m.Trucks[0].Trip == nil; m = hears() {
	}
	if f := m.Trucks[0].Trip.Fetches; f == nil || f.ID != int64(reefer) || *m.Trailers[1].ReservedBy != 3 {
		t.Errorf("trip = %+v, trailers = %+v", m.Trucks[0].Trip, m.Trailers)
	}
}
