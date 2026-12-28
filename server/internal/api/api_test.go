package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Covers everything the site serves without a session.
func TestSite(t *testing.T) {
	dir := t.TempDir()
	for name, content := range map[string]string{
		"index.html": "<title>Truck Dispatch</title>", "assets/app-1a2b.js": "app()", "region.pmtiles": "PMTiles-data",
	} {
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
	}
	site := New(&game.Game{}, nil, Config{WebDir: dir, TilesDir: dir})

	tests := []struct {
		name, method, path, body string
		status                   int
		contains                 string
	}{
		{"health", "GET", "/healthz", "", 200, "ok"},
		{"start page", "GET", "/", "", 200, "Truck Dispatch"},
		{"page handled by the client", "GET", "/trucks/7", "", 200, "Truck Dispatch"},
		{"script", "GET", "/assets/app-1a2b.js", "", 200, "app()"},
		{"escape from the web folder", "GET", "/../../go.mod", "", 200, "Truck Dispatch"},
		{"unknown API", "GET", "/api/nope", "", 404, "not found"},
		{"route without a session", "GET", "/api/routes/1", "", 401, "sign in first"},
		{"records without a session", "GET", "/api/records", "", 401, "sign in first"},
		{"stops without a session", "GET", "/api/stops", "", 401, "sign in first"},
		{"films without a session", "GET", "/api/films", "", 401, "sign in first"},
		{"film without a session", "GET", "/api/films/0", "", 401, "sign in first"},
		{"quote without a session", "POST", "/api/quotes", `{}`, 401, "sign in first"},
		{"trip without a session", "POST", "/api/trips", `{}`, 401, "sign in first"},
		{"booking without a session", "POST", "/api/bookings", `{}`, 401, "sign in first"},
		{"cancellation without a session", "DELETE", "/api/bookings/1", "", 401, "sign in first"},
		{"trip list without a session", "GET", "/api/trips", "", 401, "sign in first"},
		{"trip report without a session", "GET", "/api/trips/1", "", 401, "sign in first"},
		{"market without a session", "GET", "/api/market", "", 401, "sign in first"},
		{"notebook without a session", "GET", "/api/notebook", "", 401, "sign in first"},
		{"statement without a session", "GET", "/api/finance", "", 401, "sign in first"},
		{"goals without a session", "GET", "/api/goals", "", 401, "sign in first"},
		{"live data without a session", "GET", "/api/live", "", 401, "sign in first"},
		{"own data without a session", "GET", "/api/me", "", 401, "sign in first"},
		{"news without a session", "GET", "/api/news", "", 401, "sign in first"},
		{"dealer without a session", "GET", "/api/dealer", "", 401, "sign in first"},
		{"purchase without a session", "POST", "/api/vehicles", `{}`, 401, "sign in first"},
		{"sale without a session", "POST", "/api/vehicles/1/sell", `{}`, 401, "sign in first"},
		{"return without a session", "POST", "/api/vehicles/1/return", `{}`, 401, "sign in first"},
		{"trailer without a session", "POST", "/api/trailers", `{}`, 401, "sign in first"},
		{"its sale without a session", "POST", "/api/trailers/1/sell", `{}`, 401, "sign in first"},
		{"its return without a session", "POST", "/api/trailers/1/return", `{}`, 401, "sign in first"},
		{"decoration without a session", "PUT", "/api/vehicles/1/look", `{}`, 401, "sign in first"},
		{"its price without a session", "POST", "/api/vehicles/1/look/price", `{}`, 401, "sign in first"},
		{"driver without a session", "PUT", "/api/vehicles/1/driver", `{}`, 401, "sign in first"},
		{"people without a session", "GET", "/api/people", "", 401, "sign in first"},
		{"advert without a session", "POST", "/api/adverts", `{}`, 401, "sign in first"},
		{"hiring without a session", "POST", "/api/applicants/1/hire", `{}`, 401, "sign in first"},
		{"dismissal without a session", "POST", "/api/drivers/1/dismiss", `{}`, 401, "sign in first"},
		{"new recovery code without a session", "POST", "/api/recovery-code", `{}`, 401, "sign in first"},
		{"broken request", "POST", "/api/signup", `{"username":`, 400, "invalid request body"},
		{"unknown field", "POST", "/api/signin", `{"admin":true}`, 400, "invalid request body"},
	}
	for _, tc := range tests {
		t.Run(tc.name, func(t *testing.T) {
			w := httptest.NewRecorder()
			r := httptest.NewRequest(tc.method, "/", strings.NewReader(tc.body))
			r.URL.Path = tc.path // unchecked, as a hostile client would send it
			site.ServeHTTP(w, r)
			if w.Code == http.StatusMovedPermanently || w.Code == http.StatusTemporaryRedirect {
				return // the router cleaned the path and asks the client to retry
			}
			if w.Code != tc.status || !strings.Contains(w.Body.String(), tc.contains) {
				t.Errorf("got %d %q, want %d with %q", w.Code, w.Body, tc.status, tc.contains)
			}
		})
	}

	t.Run("missing map is reported to the client", func(t *testing.T) {
		w := httptest.NewRecorder()
		New(&game.Game{}, nil, Config{TilesDir: t.TempDir()}).ServeHTTP(w, httptest.NewRequest("HEAD", "/tiles/region.pmtiles", nil))
		if w.Code != http.StatusNotFound {
			t.Errorf("got %d, want 404", w.Code)
		}
	})

	t.Run("map answers range requests", func(t *testing.T) {
		w := httptest.NewRecorder()
		r := httptest.NewRequest("GET", "/tiles/region.pmtiles", nil)
		r.Header.Set("Range", "bytes=0-6")
		site.ServeHTTP(w, r)
		if w.Code != http.StatusPartialContent || w.Body.String() != "PMTiles" {
			t.Errorf("got %d %q", w.Code, w.Body)
		}
	})
}

func TestHubMergesChanges(t *testing.T) {
	h := newHub()
	slow, gone := h.subscribe(1), h.subscribe(1)
	h.unsubscribe(gone)
	for _, id := range []int64{1, 2, 1} {
		h.changed(id) // must not block, although nobody reads yet
	}
	<-slow.signal
	got := slow.take()
	slices.Sort(got)
	if !slices.Equal(got, []int64{1, 2}) {
		t.Errorf("got %v, want each changed truck once", got)
	}
	if again := slow.take(); again != nil {
		t.Errorf("nothing is pending, got %v", again)
	}
	if left := gone.take(); left != nil {
		t.Errorf("an unsubscribed connection got %v", left)
	}
}

func TestHubKeepsNextLoadsPrivate(t *testing.T) {
	h := newHub()
	owner, rival := h.subscribe(1), h.subscribe(2)
	h.changedFor(1, 7)
	if got := owner.take(); !slices.Equal(got, []int64{7}) {
		t.Errorf("the owner got %v, want truck 7", got)
	}
	if got := rival.take(); got != nil {
		t.Errorf("a rival got %v", got)
	}
}
