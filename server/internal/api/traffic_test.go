package api

import (
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestTrafficOfOthers(t *testing.T) {
	t.Parallel()
	clock := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC))
	db := testdb.New(t)
	g, err := game.New(t.Context(), db, fakeRouter{}, game.Config{Now: clock.now, Cities: testdb.SmallMap, Lines: game.LinesOn})
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(New(g, account.New(db, g), Config{TrustProxy: true}))
	t.Cleanup(site.Close)
	anna := newBrowser(t, site, "10.0.0.1")
	now := clock.now().UnixMilli()
	path := func(line string, from, to int64) string {
		return fmt.Sprintf("/api/lines/%s/traffic?from=%d&to=%d", line, from, to)
	}
	anna.want(401, "sign in first", "GET", path("rail", now, now+60_000), nil)
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	status, text, _ := anna.call("GET", path("rail", now, now+30*60_000), nil)
	var v game.TrafficView
	if err := json.Unmarshal([]byte(text), &v); err != nil || status != 200 || len(v.Busy) != 48 {
		t.Fatalf("%d %.300s, %v", status, text, err)
	}
	for _, m := range v.Movements {
		if m.Kind != "train" || m.Way != "rail" || m.IsPlayer || len(m.Parts) == 0 || m.Parts[0].Phase == "" {
			t.Errorf("movement = %+v", m)
		}
	}
	anna.want(422, "at most two hours", "GET", path("rail", now, now+60*60_000), nil)
	anna.want(422, "at most two hours", "GET", "/api/lines/rail/traffic", nil)
	anna.want(404, "", "GET", path("road", now, now+60_000), nil)
}
