package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
)

// addMessages adds what drivers write from the road.
func (s *server) addMessages(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/messages", s.signedIn(s.messages))
	mux.HandleFunc("POST /api/messages/{id}/answer", s.signedIn(s.answer))
	mux.HandleFunc("POST /api/messages/read", s.signedIn(s.readMessages))
}

func (s *server) messages(w http.ResponseWriter, r *http.Request, me account.Me) {
	list, err := s.game.Messages(r.Context(), me.Company.ID)
	reply(w, r, list, err)
}

// answer needs no key: the same answer again changes nothing.
func (s *server) answer(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Option       string `json:"option"`
		ServiceTruck int64  `json:"serviceTruckId"` // that the player has seen, 0 for the nearest one
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.AnswerWith(r.Context(), me.Company.ID, id, in.Option, in.ServiceTruck))
	}
}

func (s *server) readMessages(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		UpTo int64 `json:"upTo"`
	}
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.ReadMessages(r.Context(), me.Company.ID, in.UpTo))
	}
}

func (s *server) adminTroubles(w http.ResponseWriter, r *http.Request, _ account.Me) {
	list, err := s.cfg.Admin.Troubles(r.Context())
	reply(w, r, list, err)
}

func (s *server) adminStartTrouble(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.NewTrouble
	if read(w, r, &in) && validKey(w, in.Key) {
		list, err := s.cfg.Admin.StartTrouble(r.Context(), me, in)
		reply(w, r, list, err)
	}
}

func (s *server) adminEndTrouble(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		list, err := s.cfg.Admin.EndTrouble(r.Context(), me, id, key)
		reply(w, r, list, err)
	}
}
