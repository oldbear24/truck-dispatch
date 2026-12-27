package api

import (
	"encoding/json"
	"fmt"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// The first minutes of a new player: the letter, the training trip that it
// leads to, and a trip with the van. In this test every road takes an hour.
func TestStartOfTheStory(t *testing.T) {
	clock := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC))
	site, _, g := newSiteAt(t, clock.now)
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "prague"))
	wait := func(d time.Duration) {
		t.Helper()
		clock.advance(d)
		if _, err := g.ProcessDue(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	var everything strings.Builder // that Anna gets
	get := func(path string, into any) string {
		t.Helper()
		status, text, _ := anna.call("GET", path, nil)
		if status != 200 || json.Unmarshal([]byte(text), into) != nil {
			t.Fatalf("GET %s: %d %s", path, status, text)
		}
		everything.WriteString(text)
		return text
	}
	market := func(b *browser) (training *game.Freight, small []game.Freight) {
		t.Helper()
		var offers []game.Freight
		if _, text, _ := b.call("GET", "/api/market", nil); json.Unmarshal([]byte(text), &offers) != nil {
			t.Fatalf("market = %s", text)
		}
		for _, f := range offers {
			if f.Training {
				training = &f
			} else if f.Vehicle == "van" {
				small = append(small, f)
			}
		}
		return training, small
	}

	first := story.Letters[0]
	var letters json.RawMessage
	get("/api/letters", &letters)
	letter := func(l story.Letter, at time.Time, read bool) string {
		title, _ := json.Marshal(l.Title)
		text, _ := json.Marshal(l.Text)
		return fmt.Sprintf(`{"id":"%s","at":%d,"title":%s,"text":%s,"read":%v}`, l.ID, at.UnixMilli(), title, text, read)
	}
	wantJSON(t, letters, "["+letter(first, clock.now(), false)+"]")
	annaHears, phoneHears, bobHears := anna.listen(), anna.listen(), bob.listen()
	if a, b := annaHears(), bobHears(); a.UnreadLetters != 1 || b.UnreadLetters != 1 {
		t.Errorf("%d and %d unread letters, want 1 for both", a.UnreadLetters, b.UnreadLetters)
	}
	phoneHears()

	anna.want(403, "", "POST", "/api/letters/start/read", nil, "Sec-Fetch-Site", "cross-site")
	newBrowser(t, site, "10.0.0.3").want(401, "sign in first", "POST", "/api/letters/start/read", nil)
	newBrowser(t, site, "10.0.0.3").want(401, "sign in first", "GET", "/api/letters", nil)
	anna.want(200, "{}", "POST", "/api/letters/start/read", nil)
	for _, hears := range []func() liveMessage{annaHears, phoneHears} {
		if m := hears(); m.UnreadLetters != 0 || m.Trucks == nil || len(m.Trucks) != 0 || m.Balance != 1_000_000 {
			t.Errorf("message = %+v, want only the new number", m)
		}
	}
	missing := func(id string) string {
		status, text, _ := anna.call("POST", "/api/letters/"+id+"/read", nil)
		return fmt.Sprint(status, " ", text)
	}
	for _, l := range story.Letters[1:] {
		if got, want := missing(l.ID), missing("nonsense"); got != want || !strings.HasPrefix(got, "404 ") {
			t.Errorf("letter %s: %s, and %s for one that does not exist", l.ID, got, want)
		}
	}

	// Each company has its own training trip.
	ours, small := market(anna)
	theirs, _ := market(bob)
	if ours == nil || theirs == nil || ours.ID == theirs.ID || ours.Vehicle != "truck" || ours.ToPlace != "prague-novak" || len(small) == 0 {
		t.Fatalf("training trips = %+v and %+v, small loads = %+v", ours, theirs, small)
	}
	bobs := map[string]any{"truckId": bob.trucks()[2].ID, "freightId": ours.ID}
	nothing := map[string]any{"truckId": bob.trucks()[2].ID, "freightId": 999_999}
	_, one, _ := bob.call("POST", "/api/quotes", bobs)
	if _, other, _ := bob.call("POST", "/api/quotes", nothing); one != other || !strings.Contains(one, "no longer available") {
		t.Errorf("a rival gets %s for the training trip and %s for nothing", one, other)
	}
	trucks := anna.trucks()
	order := map[string]any{"truckId": trucks[0].ID, "freightId": ours.ID}
	anna.want(200, `"income":12000,"penalty":0`, "POST", "/api/quotes", order)
	order["key"] = "00000000-0000-4000-8000-000000000001"
	anna.want(200, "{}", "POST", "/api/trips", order)
	anna.want(200, "{}", "POST", "/api/trips", order)
	if training, _ := market(anna); training != nil {
		t.Errorf("the training trip %+v is still there", training)
	}

	// Meanwhile the van works. Bob sees it on the road, but not its pay.
	van := map[string]any{"truckId": trucks[1].ID, "freightId": small[0].ID, "key": "00000000-0000-4000-8000-000000000002"}
	anna.want(200, "{}", "POST", "/api/trips", van)
	if k := bob.trucks()[1]; k.Type != "van" || k.Name != "Flea" || k.Trip == nil || k.Trip.From != "prague" || k.Trip.To != "prague" || *k.Trip.Tonnes != small[0].Tonnes || k.Trip.Reward != nil {
		t.Errorf("a rival sees %+v", k)
	}
	wait(2 * time.Hour)
	var trips []game.TripSummary
	get("/api/trips", &trips)
	if len(trips) != 2 || trips[0].TruckType != "van" && trips[1].TruckType != "van" || trips[0].Late && trips[1].Late {
		t.Errorf("trips = %+v", trips)
	}
	if training, _ := market(bob); training == nil {
		t.Error("the training trip of the rival is gone, too")
	}

	// An empty trip brings two letters, and the number shows up by itself.
	anna.want(200, "{}", "POST", "/api/trips", map[string]any{"truckId": trucks[1].ID, "to": "kiel", "key": "00000000-0000-4000-8000-000000000003"})
	for _, path := range []string{"/api/world", "/api/me", "/api/market", "/api/notebook", "/api/trips", "/api/trips/1", "/api/finance", "/api/letters"} {
		var any json.RawMessage
		get(path, &any)
	}
	everything.WriteString(rawLive(t, anna))
	for _, l := range story.Letters[1:] {
		for paragraph := range strings.SplitSeq(l.Text, "\n\n") {
			text, _ := json.Marshal(paragraph)
			if paragraph != "My dear," && paragraph != "Your grandfather" && strings.Contains(everything.String(), strings.Trim(string(text), `"`)) || strings.Contains(everything.String(), l.Title) {
				t.Errorf("the browser already knows a part of the letter %s: %s", l.ID, paragraph)
			}
		}
	}
	wait(time.Hour)
	for m := annaHears(); m.UnreadLetters != 2; m = annaHears() {
		if m.UnreadLetters != 0 || m.Now >= clock.now().UnixMilli() && len(m.Trucks) > 0 && m.Trucks[0].ID == trucks[1].ID && m.Trucks[0].Trip == nil {
			t.Fatalf("message = %+v, want two unread letters with the arrival", m)
		}
	}
	var received []game.Letter
	get("/api/letters", &received)
	if len(received) != 3 || received[0].ID != story.FirstLoss || received[1].ID != story.FirstCity || received[0].Read || !received[2].Read {
		t.Errorf("letters = %+v", received)
	}
	if m := bob.live(); m.UnreadLetters != 1 {
		t.Errorf("the rival has %d unread letters", m.UnreadLetters)
	}
}
