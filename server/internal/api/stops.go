package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// stopList holds all places where a big truck can stop, as the browser gets them.
// It only changes with a new version of the server, or when a border opens.
type stopList struct {
	mu     sync.Mutex
	closed string // the parts of the map without which it was made
	data   []byte
	tag    string
}

func (l *stopList) of(g *game.Game) ([]byte, string) {
	closed := strings.Join(g.ClosedParts(), ",")
	l.mu.Lock()
	defer l.mu.Unlock()
	if l.data == nil || l.closed != closed {
		l.data, l.tag = listStops(g.IsStopBehind)
		l.closed = closed
	}
	return l.data, l.tag
}

func listStops(isBehind func(id string) bool) (data []byte, tag string) {
	type stop struct {
		ID   string  `json:"id"`
		Kind string  `json:"kind"`
		Name string  `json:"name"` // empty for most
		Near string  `json:"near"`
		Fuel bool    `json:"fuel"`
		Lon  float64 `json:"lon"`
		Lat  float64 `json:"lat"`
	}
	var list []stop
	for _, s := range stops.All() {
		if s.Trucks && !isBehind(s.ID) {
			list = append(list, stop{s.ID, s.Kind, s.Name, s.Near, s.Fuel, s.Lon, s.Lat})
		}
	}
	data, err := json.Marshal(list)
	if err != nil {
		panic(err) // the list is a part of the program
	}
	return data, fmt.Sprintf(`"%x"`, sha256.Sum256(data))
}

// stops answers with the whole list for the big map. After a day, a browser asks
// if it has changed.
func (s *server) stops(w http.ResponseWriter, r *http.Request, _ account.Me) {
	data, tag := s.stopList.of(s.game)
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("ETag", tag)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}
