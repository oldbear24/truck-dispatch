package api

import (
	"encoding/json"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestSummaryAfterAnAbsence(t *testing.T) {
	var passed atomic.Int64
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	site, db, g := newSiteAt(t, func() time.Time { return start.Add(time.Duration(passed.Load())) })
	pass := func(d time.Duration) {
		t.Helper()
		passed.Add(int64(d))
		if _, err := g.ProcessDue(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	pc, phone, rival := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2"), newBrowser(t, site, "10.0.0.3")
	pc.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	phone.want(200, "", "POST", "/api/signin", map[string]string{"username": "anna", "password": "a long password"})
	rival.want(200, "", "POST", "/api/signup", signUp("bob_1", "Bob Trans", "berlin"))
	here := func(b *browser) *game.Away {
		t.Helper()
		status, text, _ := b.call("POST", "/api/here", struct{}{})
		var a *game.Away
		if err := json.Unmarshal([]byte(text), &a); status != 200 || err != nil {
			t.Fatalf("here: got %d %s", status, text)
		}
		return a
	}
	want := func(what string, b *browser, trips int, from, until time.Duration) {
		t.Helper()
		a := here(b)
		if trips == 0 {
			if a != nil {
				t.Errorf("%s: got %+v, want no summary", what, a)
			}
			return
		}
		if a == nil || a.Trips != trips || a.From != start.Add(from).UnixMilli() || a.Until != start.Add(until).UnixMilli() {
			t.Errorf("%s: got %+v, want %d trips from %v to %v", what, a, trips, from, until)
		}
	}
	trips := 0
	drive := func(to string) {
		t.Helper()
		trips++
		key := fmt.Sprintf("00000000-0000-4000-8000-%012d", trips)
		pc.want(200, "", "POST", "/api/trips", map[string]any{"truckId": 1, "to": to, "key": key})
	}

	want("first visit ever", pc, 0, 0, 0)
	drive("berlin")
	pass(time.Hour)
	want("after exactly an hour", pc, 1, 0, time.Hour)
	want("the same on the phone", phone, 1, 0, time.Hour)
	pass(time.Minute)
	want("a minute later", pc, 1, 0, time.Hour)
	want("somebody else", rival, 0, 0, 0)

	// Putting it away counts everywhere. An old page cannot put a newer one away.
	pc.want(200, "", "DELETE", fmt.Sprintf("/api/away/%d", start.Add(30*time.Minute).UnixMilli()), nil)
	want("still there", pc, 1, 0, time.Hour)
	pc.want(200, "", "DELETE", fmt.Sprintf("/api/away/%d", start.Add(time.Hour).UnixMilli()), nil)
	want("put away", phone, 0, 0, 0)

	// The player looks again and again, on any device, so nothing is new.
	drive("hamburg")
	for range 6 {
		pass(15 * time.Minute)
		want("nearly there all the time", phone, 0, 0, 0)
	}
	left := time.Hour + time.Minute + 90*time.Minute
	pass(3 * time.Hour)
	want("away, but nothing happened", pc, 0, 0, 0)

	// A short look at a notification does not use the summary up.
	drive("kiel")
	left += 3 * time.Hour
	pass(2 * time.Hour)
	want("a short look", phone, 1, left-3*time.Hour, left+2*time.Hour)
	pc.want(200, "", "DELETE", fmt.Sprintf("/api/away/%d", start.Add(left+2*time.Hour).UnixMilli()), nil)
	drive("berlin")
	left += 2 * time.Hour
	pass(2 * time.Hour)
	want("away again", phone, 1, left, left+2*time.Hour)
	pass(time.Minute)
	want("a minute on the phone", phone, 1, left, left+2*time.Hour)
	drive("prague")
	pass(5 * time.Hour)
	want("both absences", pc, 2, left, left+2*time.Hour+time.Minute+5*time.Hour)
	for range 10 {
		pass(time.Minute)
		here(pc)
	}
	drive("berlin")
	pass(2 * time.Hour)
	want("after a longer visit only the new one", pc, 1, left+7*time.Hour+11*time.Minute, left+9*time.Hour+11*time.Minute)

	// Many short looks without putting it away do not add up for ever.
	first := left + 7*time.Hour + 11*time.Minute
	for range 3 {
		pass(10 * time.Hour)
		here(phone)
	}
	if a := here(phone); a != nil && a.From <= start.Add(first).UnixMilli() {
		t.Errorf("the summary goes back to %v", time.UnixMilli(a.From))
	}

	var seen time.Time
	if err := db.QueryRow(t.Context(), `SELECT seen_at FROM presence WHERE account_id = 1`).Scan(&seen); err != nil || !seen.Equal(g.Now()) {
		t.Errorf("seen at %v, %v; want %v", seen, err, g.Now())
	}
	newBrowser(t, site, "10.0.0.9").want(401, "sign in first", "POST", "/api/here", struct{}{})
	pc.want(404, "", "DELETE", "/api/away/yesterday", nil)
}
