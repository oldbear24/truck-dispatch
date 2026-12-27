// Package api serves the game to browsers over HTTP and WebSocket.
package api

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

type Config struct {
	WebDir   string // built web client, empty during development
	TilesDir string // holds region.pmtiles
}

type server struct {
	game *game.Game
	hub  *hub
}

// New returns the handler for the whole site. It takes over g.OnTruckChange,
// so call it before g.Run.
func New(g *game.Game, cfg Config) http.Handler {
	s := &server{game: g, hub: newHub()}
	g.OnTruckChange = s.hub.changed

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok\n")) })
	mux.HandleFunc("GET /api/world", s.world)
	mux.HandleFunc("GET /api/routes/{id}", s.route)
	mux.HandleFunc("POST /api/quotes", s.quote)
	mux.HandleFunc("POST /api/trips", s.dispatch)
	mux.HandleFunc("GET /api/live", s.live)
	mux.HandleFunc("/api/", http.NotFound)
	mux.HandleFunc("GET /tiles/region.pmtiles", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(cfg.TilesDir, "region.pmtiles")) // answers range requests
	})
	if cfg.WebDir != "" {
		mux.Handle("GET /", webClient(cfg.WebDir))
	}
	return mux
}

func webClient(dir string) http.Handler {
	files := http.FileServer(http.Dir(dir))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if strings.HasPrefix(r.URL.Path, "/assets/") {
			w.Header().Set("Cache-Control", "public, max-age=31536000, immutable") // names contain a hash
		} else {
			w.Header().Set("Cache-Control", "no-cache")
			if _, err := os.Stat(filepath.Join(dir, filepath.FromSlash(path.Clean("/"+r.URL.Path)))); err != nil {
				r.URL.Path = "/" // the client handles its own pages
			}
		}
		files.ServeHTTP(w, r)
	})
}

func (s *server) world(w http.ResponseWriter, r *http.Request) {
	v, err := s.game.World(r.Context())
	reply(w, r, v, err)
}

func (s *server) route(w http.ResponseWriter, r *http.Request) {
	id, err := strconv.ParseInt(r.PathValue("id"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	points, err := s.game.RoutePoints(r.Context(), id)
	reply(w, r, points, err)
}

func (s *server) quote(w http.ResponseWriter, r *http.Request) {
	var in struct {
		TruckID int64  `json:"truckId"`
		To      string `json:"to"`
	}
	if !read(w, r, &in) {
		return
	}
	q, err := s.game.Quote(r.Context(), in.TruckID, in.To)
	reply(w, r, q, err)
}

var uuid = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

func (s *server) dispatch(w http.ResponseWriter, r *http.Request) {
	var in struct {
		TruckID int64  `json:"truckId"`
		To      string `json:"to"`
		Key     string `json:"key"`
	}
	if !read(w, r, &in) {
		return
	}
	if !uuid.MatchString(in.Key) {
		problem(w, http.StatusBadRequest, "key must be a lowercase UUID")
		return
	}
	err := s.game.Dispatch(r.Context(), in.TruckID, in.To, in.Key)
	reply(w, r, struct{}{}, err)
}

type liveMessage struct {
	Now    int64            `json:"now"`
	Trucks []game.TruckView `json:"trucks"`
}

// live sends all trucks once, then each truck again whenever it changes.
func (s *server) live(w http.ResponseWriter, r *http.Request) {
	conn, err := websocket.Accept(w, r, nil) // same origin only
	if err != nil {
		return
	}
	defer conn.CloseNow()
	ctx := conn.CloseRead(r.Context())

	sub := s.hub.subscribe() // before the first read, so no change is missed
	defer s.hub.unsubscribe(sub)
	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()

	var ids []int64 // none means all
	for {
		if err := s.sendTrucks(ctx, conn, ids); err != nil {
			if ctx.Err() == nil {
				slog.Warn("live connection", "error", err)
			}
			return
		}
		for ids = nil; ids == nil; {
			select {
			case <-ctx.Done():
				return
			case <-sub.signal:
				ids = sub.take()
			case <-ping.C:
				if err := pingWithin(ctx, conn, 10*time.Second); err != nil {
					return
				}
			}
		}
	}
}

func (s *server) sendTrucks(ctx context.Context, conn *websocket.Conn, ids []int64) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	trucks, err := s.game.Trucks(ctx, ids...)
	if err != nil {
		return err
	}
	return wsjson.Write(ctx, conn, liveMessage{Now: s.game.Now().UnixMilli(), Trucks: trucks})
}

func pingWithin(ctx context.Context, conn *websocket.Conn, d time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	return conn.Ping(ctx)
}

func read(w http.ResponseWriter, r *http.Request, into any) bool {
	d := json.NewDecoder(http.MaxBytesReader(w, r.Body, 64<<10))
	d.DisallowUnknownFields()
	if err := d.Decode(into); err != nil {
		problem(w, http.StatusBadRequest, "invalid request body")
		return false
	}
	return true
}

func reply(w http.ResponseWriter, r *http.Request, v any, err error) {
	if err != nil {
		for _, known := range []struct {
			err    error
			status int
		}{
			{game.ErrNotFound, http.StatusNotFound},
			{game.ErrBusy, http.StatusConflict},
			{game.ErrSameCity, http.StatusConflict},
			{game.ErrKeyUsed, http.StatusConflict},
			{routing.ErrNoRoute, http.StatusUnprocessableEntity},
			{routing.ErrUnavailable, http.StatusServiceUnavailable},
		} {
			if errors.Is(err, known.err) {
				if known.status >= 422 {
					slog.Warn("routing", "path", r.URL.Path, "error", err)
				}
				problem(w, known.status, known.err.Error())
				return
			}
		}
		if r.Context().Err() == nil {
			slog.Error("request failed", "path", r.URL.Path, "error", err)
		}
		problem(w, http.StatusInternalServerError, "something went wrong on the server")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

func problem(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}
