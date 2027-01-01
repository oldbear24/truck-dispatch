package api

import (
	"encoding/json"
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestCBRadio(t *testing.T) {
	clock := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC))
	site, _, _ := newSiteAt(t, clock.now)
	anna, bob, carl := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2"), newBrowser(t, site, "10.0.0.3")
	anna.want(401, "sign in first", "GET", "/api/cb?vehicle=1", nil)
	for b, city := range map[*browser]string{anna: "prague", bob: "prague", carl: "hamburg"} {
		b.want(200, "", "POST", "/api/signup", signUp("player"+b.ip[len(b.ip)-1:], "Company "+b.ip[len(b.ip)-1:], city))
	}
	own := func(b *browser) int64 {
		t.Helper()
		var me struct {
			Company struct {
				ID int64 `json:"id"`
			} `json:"company"`
		}
		_, text, _ := b.call("GET", "/api/me", nil)
		if err := json.Unmarshal([]byte(text), &me); err != nil {
			t.Fatal(err)
		}
		list := b.trucks()
		return list[slices.IndexFunc(list, func(k game.TruckView) bool { return k.CompanyID == me.Company.ID })].ID
	}
	annas, bobs := own(anna), own(bob)
	of := func(id int64) string { return fmt.Sprintf("/api/cb?vehicle=%d", id) }
	anna.want(200, `"kind":"driver"`, "GET", of(annas), nil)
	anna.want(200, `{"id":"jam","text":"Careful, traffic jam behind me!","canSay":false}`, "GET", of(annas), nil)
	anna.want(200, `{"lines":[],"nextAt":null,"say":[],"sayAt":null,"thanked":0}`, "GET", "/api/cb", nil)
	anna.want(404, "", "GET", of(bobs), nil)
	anna.want(404, "", "GET", "/api/cb?vehicle=x", nil)

	// Who is near hears it at once, and everybody else gets no message at all.
	annaHears, bobHears, carlHears := anna.listen(), bob.listen(), carl.listen()
	if a, b, c := annaHears(), bobHears(), carlHears(); a.CB != 0 || b.CB != 0 || c.CB != 0 {
		t.Errorf("news = %d, %d and %d", a.CB, b.CB, c.CB)
	}
	say := map[string]any{"vehicle": annas, "say": "goodNight", "key": "00000000-0000-4000-8000-000000000001"}
	anna.want(403, "", "POST", "/api/cb", say, "Sec-Fetch-Site", "cross-site")
	anna.want(200, `"kind":"own"`, "POST", "/api/cb", say)
	began := time.Now()
	if m := bobHears(); m.CB == 0 || time.Since(began) > 10*time.Second {
		t.Errorf("Bob gets the news %d after %v", m.CB, time.Since(began))
	}
	bob.want(200, `"kind":"company","name":"Company 1"`, "GET", of(bobs), nil)
	anna.want(200, "Park well", "POST", "/api/cb", say) // the same click again
	say["say"] = "thanks"
	anna.want(409, "key was used", "POST", "/api/cb", say)
	say["key"] = "00000000-0000-4000-8000-000000000002"
	anna.want(409, "wait a moment", "POST", "/api/cb", say)
	clock.advance(time.Minute)
	say["say"] = "jam"
	anna.want(409, "not true here any more", "POST", "/api/cb", say)
	say["say"] = "hello"
	anna.want(422, "", "POST", "/api/cb", say)
	say["say"], say["key"] = "thanks", "no uuid"
	anna.want(400, "UUID", "POST", "/api/cb", say)
	bob.want(200, `"sayAt":null`, "GET", of(bobs), nil)
	if m := carl.live(); m.CB != 0 {
		t.Errorf("Carl in Hamburg gets the news %d", m.CB)
	}
}
