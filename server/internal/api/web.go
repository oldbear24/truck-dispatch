package api

import (
	"crypto/sha256"
	"fmt"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strings"
)

// webClient serves the built web client. Only the files in /assets have a hash
// in their name and may stay in browsers. The browser asks about all others
// every time, above all about the page itself and the service worker, so that an
// update reaches every player at the next start.
func webClient(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			files.ServeHTTP(w, r)
			return
		}
		name := filepath.Join(dir, filepath.FromSlash(path.Clean("/"+r.URL.Path)))
		if info, err := os.Stat(name); err != nil || info.IsDir() {
			r.URL.Path = "/" // the client handles its own pages
			name = filepath.Join(dir, "index.html")
		}
		w.Header().Set("Cache-Control", "no-cache")
		// The time of a file is not enough. After going back to an older version it
		// is older too, and browsers would keep the page of the newer one, whose
		// scripts are gone.
		if data, err := os.ReadFile(name); err == nil {
			w.Header().Set("ETag", fmt.Sprintf(`"%x"`, sha256.Sum256(data)))
		}
		files.ServeHTTP(w, r)
	})
}
