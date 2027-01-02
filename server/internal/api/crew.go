package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addCrew adds the people on trains, planes and boats, if this server has lines.
func (s *server) addCrew(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/crew", s.signedIn(s.crew))
	mux.HandleFunc("POST /api/crew/adverts", s.signedIn(s.advertiseCrew))
	mux.HandleFunc("POST /api/crew/applicants/{id}", s.signedIn(s.hireCrew))
	mux.HandleFunc("POST /api/crew/read", s.signedIn(s.readCrewMessages))
	mux.HandleFunc("POST /api/crew/members/{id}/dismiss", s.signedIn(s.dismissCrew))
	mux.HandleFunc("POST /api/drivers/{id}/learn", s.signedIn(s.learn))
	mux.HandleFunc("POST /api/carriers/{id}/crew", s.signedIn(s.setCrew))
}

func (s *server) crew(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.Crew(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) advertiseCrew(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Role  string    `json:"role"`
		Price sim.Money `json:"price"`
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.AdvertiseCrew(r.Context(), me.Company.ID, in.Role, in.Price, in.Key))
	}
}

func (s *server) hireCrew(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		member, err := s.game.HireCrew(r.Context(), me.Company.ID, id, in.Key)
		reply(w, r, created{member}, err)
	}
}

func (s *server) readCrewMessages(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		UpTo int64 `json:"upTo"`
	}
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.ReadCrewMessages(r.Context(), me.Company.ID, in.UpTo))
	}
}

func (s *server) dismissCrew(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.DismissCrew(r.Context(), me.Company.ID, id, in.Key))
	}
}

func (s *server) learn(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Role    string    `json:"role"`
		Carrier int64     `json:"carrier"`
		Price   sim.Money `json:"price"`
		Key     string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		member, err := s.game.Learn(r.Context(), me.Company.ID, id, in.Role, in.Carrier, in.Price, in.Key)
		reply(w, r, created{member}, err)
	}
}

func (s *server) setCrew(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Seat   string `json:"seat"`
		Member *int64 `json:"member"`
		Key    string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetCrew(r.Context(), me.Company.ID, id, in.Seat, in.Member, in.Key))
	}
}
