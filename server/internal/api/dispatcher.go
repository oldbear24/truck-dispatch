package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addDispatcher adds what a player can do with the person who plans the trucks.
func (s *server) addDispatcher(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/dispatcher", s.signedIn(s.dispatcher))
	mux.HandleFunc("POST /api/dispatcher/hire", s.signedIn(s.hireDispatcher))
	mux.HandleFunc("POST /api/dispatcher/dismiss", s.signedIn(s.dismissDispatcher))
	mux.HandleFunc("PUT /api/dispatcher/rules", s.signedIn(s.setDispatchRules))
	mux.HandleFunc("PUT /api/vehicles/{id}/planned", s.signedIn(s.setPlanned))
}

func (s *server) dispatcher(w http.ResponseWriter, r *http.Request, me account.Me) {
	d, err := s.game.Dispatcher(r.Context(), me.Company.ID)
	reply(w, r, d, err)
}

func (s *server) hireDispatcher(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.HireDispatcher(r.Context(), me.Company.ID, in.Key))
	}
}

func (s *server) dismissDispatcher(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.DismissDispatcher(r.Context(), me.Company.ID, in.Key))
	}
}

// setDispatchRules and setPlanned need no key: doing it twice changes nothing.
func (s *server) setDispatchRules(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in sim.DispatchRules
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.SetDispatchRules(r.Context(), me.Company.ID, in))
	}
}

func (s *server) setPlanned(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		IsPlanned bool `json:"isPlanned"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.SetPlanned(r.Context(), me.Company.ID, id, in.IsPlanned))
	}
}
