package api

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

func TestStopsForTheMap(t *testing.T) {
	site, _ := newSite(t)
	anna := newBrowser(t, site, "10.0.0.1")
	anna.want(401, "sign in first", "GET", "/api/stops", nil)
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	status, text, res := anna.call("GET", "/api/stops", nil)
	var list []map[string]any
	if err := json.Unmarshal([]byte(text), &list); err != nil || status != 200 || len(list) < 2_000 {
		t.Fatalf("got %d with %d stops, %v", status, len(list), err)
	}
	if h := res.Header; h.Get("Content-Type") != "application/json" || h.Get("Cache-Control") != "private, max-age=86400" || h.Get("ETag") == "" {
		t.Errorf("headers = %v", h)
	}
	for _, s := range list {
		p, ok := stops.ByID(s["id"].(string))
		if !ok || !p.Trucks || len(s) != 7 || s["kind"] != p.Kind || s["name"] != p.Name || s["near"] != p.Near || s["fuel"] != p.Fuel || s["lon"] != p.Lon || s["lat"] != p.Lat {
			t.Errorf("%v is not %+v, a stop for trucks", s, p)
		}
	}
	// The next day, a browser only asks if it has changed.
	if status, text, _ := anna.call("GET", "/api/stops", nil, "If-None-Match", res.Header.Get("ETag")); status != 304 || strings.TrimSpace(text) != "" {
		t.Errorf("got %d with %d bytes, want 304", status, len(text))
	}
	t.Logf("%d stops in %d kB", len(list), len(text)/1000)
}
