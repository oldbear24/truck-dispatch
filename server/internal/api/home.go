package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addHome adds the own home of the player.
func (s *server) addHome(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/home", s.signedIn(s.home))
	mux.HandleFunc("POST /api/home/look", s.signedIn(s.dressHome))
	mux.HandleFunc("POST /api/home/wage", s.signedIn(s.setWage))
}

func (s *server) home(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.Home(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) dressHome(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Look  catalogue.HomeLook `json:"look"`
		Price sim.Money          `json:"price"` // that the player has seen
		Key   string             `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.DressHome(r.Context(), me.Company.ID, in.Look, in.Price, in.Key))
	}
}

func (s *server) setWage(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Amount sim.Money `json:"amount"` // with every bill
		Key    string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetWage(r.Context(), me.Company.ID, in.Amount, in.Key))
	}
}
