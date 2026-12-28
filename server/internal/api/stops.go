package api

import (
	"bytes"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"sync"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// stopList holds all places where a big truck can stop, as the browser gets them.
// It only changes with a new version of the server.
var stopList = sync.OnceValues(func() (data []byte, tag string) {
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
		if s.Trucks {
			list = append(list, stop{s.ID, s.Kind, s.Name, s.Near, s.Fuel, s.Lon, s.Lat})
		}
	}
	data, err := json.Marshal(list)
	if err != nil {
		panic(err) // the list is a part of the program
	}
	return data, fmt.Sprintf(`"%x"`, sha256.Sum256(data))
})

// stops answers with the whole list for the big map. After a day, a browser asks
// if it has changed.
func (s *server) stops(w http.ResponseWriter, r *http.Request, _ account.Me) {
	data, tag := stopList()
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "private, max-age=86400")
	w.Header().Set("ETag", tag)
	http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(data))
}
