package api

import (
	"encoding/json"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestMessagesOfDrivers(t *testing.T) {
	now := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	site, db, g := newSiteAt(t, func() time.Time { return now })
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(401, "sign in first", "GET", "/api/messages", nil)
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	anna.want(200, "[]", "GET", "/api/messages", nil)

	anna.want(200, "{}", "POST", "/api/trips", map[string]any{"truckId": 1, "to": "kiel", "key": "00000000-0000-4000-8000-000000000001"})
	if _, err := db.Exec(t.Context(), `INSERT INTO game_event (run_at, kind, payload) SELECT $1, 'break_down', json_build_object('tripId', id, 'leg', 0, 'at', 60000, 'cause', 'flat_tyre') FROM trip`, now); err != nil {
		t.Fatal(err)
	}
	now = now.Add(time.Minute)
	if _, err := g.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	if m := anna.live(); m.Messages != (game.MessageCount{Open: 1, Unread: 1}) || m.Troubles == nil {
		t.Errorf("live = %+v", m)
	}
	if m := bob.live(); m.Messages != (game.MessageCount{}) {
		t.Errorf("a rival has %+v", m.Messages)
	}
	_, text, _ := anna.call("GET", "/api/messages", nil)
	var list []game.Message
	if err := json.Unmarshal([]byte(text), &list); err != nil || len(list) != 1 || len(list[0].Options) != 2 || list[0].Answer != nil {
		t.Fatalf("messages = %s, %v", text, err)
	}
	bob.want(200, "[]", "GET", "/api/messages", nil)
	const answer = "/api/messages/1/answer"
	bob.want(404, "not found", "POST", answer, map[string]any{"option": "quick"})
	anna.want(422, "not possible", "POST", answer, map[string]any{"option": "around"})
	anna.want(403, "", "POST", answer, map[string]any{"option": "quick"}, "Sec-Fetch-Site", "cross-site")
	anna.want(200, "{}", "POST", answer, map[string]any{"option": "quick"})
	anna.want(200, "{}", "POST", answer, map[string]any{"option": "quick"})
	anna.want(409, "answered this message already", "POST", answer, map[string]any{"option": "cheap"})
	anna.want(200, "{}", "POST", "/api/messages/read", map[string]any{"upTo": 1})
	if m := anna.live(); m.Messages != (game.MessageCount{}) {
		t.Errorf("live = %+v, want everything done", m.Messages)
	}
	// What the server knows of the trip but the player does not.
	_, text, _ = anna.call("GET", "/api/market", nil)
	for _, secret := range []string{"traits", "break_down"} {
		if strings.Contains(text, secret) {
			t.Errorf("%s in an answer", secret)
		}
	}
}
