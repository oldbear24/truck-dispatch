package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

func (s *server) borders(w http.ResponseWriter, r *http.Request, me account.Me) {
	list, err := s.game.Borders(r.Context(), me.Company.ID)
	reply(w, r, list, err)
}

func (s *server) adminBorders(w http.ResponseWriter, r *http.Request, me account.Me) {
	list, err := s.cfg.Admin.Borders(r.Context(), me)
	reply(w, r, list, err)
}

func (s *server) adminStartBorder(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in reasonOnly
	if read(w, r, &in) {
		list, err := s.cfg.Admin.StartBorder(r.Context(), me, r.PathValue("region"), in.Reason)
		reply(w, r, list, err)
	}
}

func (s *server) adminBorderGoal(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		GoalTonnes int    `json:"goalTonnes"`
		Reason     string `json:"reason"`
	}
	if read(w, r, &in) {
		list, err := s.cfg.Admin.SetBorderGoal(r.Context(), me, r.PathValue("region"), in.GoalTonnes, in.Reason)
		reply(w, r, list, err)
	}
}

func (s *server) adminOpenBorder(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in reasonOnly
	if read(w, r, &in) {
		list, err := s.cfg.Admin.OpenBorder(r.Context(), me, r.PathValue("region"), in.Reason)
		reply(w, r, list, err)
	}
}
