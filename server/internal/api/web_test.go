package api

import (
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Browsers may keep only files whose name changes with their content.
func TestBrowsersGetNewVersions(t *testing.T) {
	dir := t.TempDir()
	write := func(name, content string, at time.Time) {
		t.Helper()
		file := filepath.Join(dir, name)
		if err := os.MkdirAll(filepath.Dir(file), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(file, []byte(content), 0o644); err != nil {
			t.Fatal(err)
		}
		if err := os.Chtimes(file, at, at); err != nil {
			t.Fatal(err)
		}
	}
	built := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	for name, content := range map[string]string{
		"index.html": "version 2", "sw.js": "worker 2", "manifest.json": "{}", "icons/icon-192.png": "icon", "assets/app-1a2b.js": "app()",
	} {
		write(name, content, built)
	}
	site := New(&game.Game{}, nil, Config{WebDir: dir})
	get := func(path string, header ...string) *httptest.ResponseRecorder {
		t.Helper()
		w, r := httptest.NewRecorder(), httptest.NewRequest("GET", path, nil)
		for i := 0; i < len(header); i += 2 {
			r.Header.Set(header[i], header[i+1])
		}
		site.ServeHTTP(w, r)
		return w
	}

	for path, want := range map[string]struct{ content, cache string }{
		"/":                   {"version 2", "no-cache"},
		"/freight/12":         {"version 2", "no-cache"},
		"/icons/":             {"version 2", "no-cache"}, // no list of files
		"/sw.js":              {"worker 2", "no-cache"},
		"/manifest.json":      {"{}", "no-cache"},
		"/icons/icon-192.png": {"icon", "no-cache"},
		"/assets/app-1a2b.js": {"app()", "public, max-age=31536000, immutable"},
	} {
		if w := get(path); w.Code != 200 || w.Body.String() != want.content || w.Header().Get("Cache-Control") != want.cache {
			t.Errorf("%s: got %d %q with %q, want %q with %q", path, w.Code, w.Body, w.Header().Get("Cache-Control"), want.content, want.cache)
		}
	}
	if w := get("/assets/old-9z9z.js"); w.Code != 404 || strings.Contains(w.Header().Get("Cache-Control"), "immutable") {
		t.Errorf("a missing script: got %d with %q, want 404 that nobody keeps", w.Code, w.Header().Get("Cache-Control"))
	}

	// The browser asks with what it knows about the page.
	first := get("/")
	known := []string{"If-None-Match", first.Header().Get("ETag"), "If-Modified-Since", first.Header().Get("Last-Modified")}
	if w := get("/", known...); w.Code != http.StatusNotModified {
		t.Errorf("same version: got %d, want 304", w.Code)
	}
	write("index.html", "version 1", built.Add(-24*time.Hour)) // the owner goes back
	if w := get("/", known...); w.Code != 200 || w.Body.String() != "version 1" {
		t.Errorf("after going back to an older version: got %d %q, want version 1", w.Code, w.Body)
	}
}
