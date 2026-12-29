package api

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// An admin lets the police stand at a road. A truck that is too heavy comes by, and
// only its owner finds out.
func TestWeightCheck(t *testing.T) {
	p := newPanel(t)
	p.game.LearnRoads(t.Context())
	places := stops.All()
	stop := places[slices.IndexFunc(places, func(s stops.Stop) bool {
		return s.Kind == "rest_area" && s.Trucks && s.Near != "" && math.Abs(s.Lon-14.4) < 0.4 && math.Abs(s.Lat-50.1) < 0.3 // near Prague
	})]
	home := *p.anna.trucks()[2].PlaceID
	load := p.count(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ('prague', 'kiel', $1, 'kiel-melsdorf', 'steel', 28, 123400, 1000, $2, $3) RETURNING id`, home, p.game.Now().Add(12*time.Hour), p.game.Now().Add(48*time.Hour))
	quote := fields{"truckId": 3, "freightId": load}
	p.anna.want(200, `"tooHeavy":3`, "POST", "/api/quotes", quote) // now the game knows this road, too
	p.exec(`UPDATE route_cache SET stops = $1::jsonb, stop_ids = $2 WHERE from_city <> to_city`, fmt.Sprintf(`[{"id": %q, "at": 1800000}]`, stop.ID), []string{stop.ID})

	hears := p.bob.listen()
	first, _ := json.Marshal(hears())
	p.anna.want(404, "", "POST", "/api/admin/troubles", fields{"kind": "weight_check", "city": "prague", "hours": 8, "delayMinutes": 30, "key": keyA})
	p.david.want(200, `"kind":"weight_check"`, "POST", "/api/admin/troubles", fields{"kind": "weight_check", "city": "prague", "hours": 8, "delayMinutes": 30, "key": keyA})
	list := get[admin.Troubles](p, "/api/admin/troubles")
	if len(list.Now) != 1 || list.Now[0].DelayMinutes != 10 || list.Now[0].Near != stop.Near || !list.Now[0].ByAdmin || list.Kinds[len(list.Kinds)-1] != "weight_check" {
		t.Fatalf("troubles = %+v", list)
	}

	p.anna.want(200, `"tooHeavy":3,"check":{"chance":1,"fine":24000,"help":{"quick":22000,"cheap":11000}}`, "POST", "/api/quotes", quote)
	p.anna.want(200, "{}", "POST", "/api/trips", fields{"truckId": 3, "freightId": load, "key": keyB})
	secret := func(who string, texts ...string) {
		t.Helper()
		for _, text := range texts {
			for _, word := range []string{"weight_check", "check_ahead", "weigh_truck", "next_check", "unload_rest", "too_heavy", `"kind":"check"`} {
				if strings.Contains(text, word) {
					t.Errorf("%s can read %s in %s", who, word, text)
				}
			}
		}
	}
	read := func(b *browser, path string) string {
		t.Helper()
		status, text, _ := b.call("GET", path, nil)
		if status != 200 {
			t.Fatalf("GET %s: %d %s", path, status, text)
		}
		return text
	}
	live := func(b *browser) string {
		text, _ := json.Marshal(b.live())
		return string(text)
	}
	// Everything that a player can read. The list grows with the game, and nothing in it may tell a rival that a truck was too heavy.
	everything := func(who string, b *browser) {
		t.Helper()
		texts := []string{live(b)}
		for _, path := range []string{"world", "me", "trips", "records", "films", "films/0", "market", "outside", "notebook", "finance", "goals", "letters", "news", "dispatcher", "dealer", "people", "messages", "push"} {
			_, text, _ := b.call("GET", "/api/"+path, nil)
			texts = append(texts, text)
		}
		secret(who, texts...)
		for _, text := range texts {
			for _, weight := range []string{`"tonnes":28`, `"value":28000`, `43 tonnes`} {
				if strings.Contains(text, weight) {
					t.Errorf("%s can read %s in %s", who, weight, text)
				}
			}
		}
	}
	secret("the owner of the truck, before it happens,", live(p.anna), read(p.anna, "/api/market"), read(p.anna, "/api/outside"), read(p.anna, "/api/messages"))
	secret("an admin", read(p.david, "/api/admin/server"), read(p.david, "/api/admin/players"))

	p.wait(23 * time.Minute) // loading takes an hour of the game, and half an hour later it is there
	m := p.anna.live()
	trip := m.Trucks[2].Trip
	i := slices.IndexFunc(trip.Segments, func(s game.SegmentView) bool { return s.Kind == "check" })
	if i < 0 || trip.Segments[i+1].Kind != "unload_rest" || trip.Segments[i].Stop.ID != stop.ID || m.Messages.Open != 1 {
		t.Fatalf("live = %+v", trip)
	}
	var messages []game.Message
	if err := json.Unmarshal([]byte(read(p.anna, "/api/messages")), &messages); err != nil || len(messages) != 1 || messages[0].Kind != "too_heavy" || *messages[0].Fine != 24_000 || len(messages[0].Options) != 2 {
		t.Fatalf("messages = %+v, %v", messages, err)
	}
	secret("a rival", string(first))
	everything("a rival", p.bob)
	if seen := p.bob.live().Trucks[2].Trip; *trip.Tonnes != 28 || *seen.Tonnes != 25 || seen.ArrivesAt != trip.ArrivesAt || !slices.ContainsFunc(seen.Segments, func(s game.SegmentView) bool { return s.Kind == "break" && s.Stop.ID == stop.ID }) {
		t.Errorf("a rival sees %+v, want a break at the rest area", seen)
	}
	p.anna.want(200, "{}", "POST", fmt.Sprintf("/api/messages/%d/answer", messages[0].ID), fields{"option": "quick"})

	p.wait(5 * time.Hour)
	var trips []game.TripSummary
	if err := json.Unmarshal([]byte(read(p.anna, "/api/trips")), &trips); err != nil || len(trips) != 1 {
		t.Fatalf("trips = %+v, %v", trips, err)
	}
	p.anna.want(200, `"service":22000,"fines":24000}`, "GET", fmt.Sprintf("/api/trips/%d", trips[0].ID), nil)
	p.anna.want(200, `"fines":-24000`, "GET", "/api/finance", nil)
	everything("a rival, after the trip,", p.bob)
	p.bob.want(404, "not found", "GET", fmt.Sprintf("/api/trips/%d", trips[0].ID), nil)
	for _, b := range []*browser{p.anna, p.bob} { // the book is the same for all, and counts what a truck may carry
		if _, text, _ := b.call("GET", "/api/records", nil); !strings.Contains(text, `"value":25000`) {
			t.Errorf("records = %s", text)
		}
	}
	p.david.want(200, `"now":[]`, "GET", "/api/admin/troubles", nil)
}
