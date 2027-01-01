package api

import (
	"net/http"
	"strconv"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

// addCB adds the CB radio, see game.CBView.
func (s *server) addCB(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/cb", s.signedIn(s.cb))
	mux.HandleFunc("POST /api/cb", s.signedIn(s.sayOnCB))
}

// cb tells what one hears in an own vehicle. Without a vehicle, it only tells the number for the Notebook.
func (s *server) cb(w http.ResponseWriter, r *http.Request, me account.Me) {
	var vehicle int64
	if text := r.URL.Query().Get("vehicle"); text != "" {
		var err error
		if vehicle, err = strconv.ParseInt(text, 10, 64); err != nil || vehicle <= 0 {
			http.NotFound(w, r)
			return
		}
	}
	v, err := s.game.CB(r.Context(), me.Company.ID, vehicle)
	reply(w, r, v, err)
}

func (s *server) sayOnCB(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Vehicle int64  `json:"vehicle"`
		Say     string `json:"say"`
		Key     string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.SayOnCB(r.Context(), me.Company.ID, in.Vehicle, in.Say, in.Key)
		reply(w, r, v, err)
	}
}
