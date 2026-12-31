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

// adminChangeBorder does one of three things: start, goal or open.
func (s *server) adminChangeBorder(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		GoalTonnes int    `json:"goalTonnes"` // only for a goal
		Reason     string `json:"reason"`
	}
	if !read(w, r, &in) {
		return
	}
	ctx, region := r.Context(), r.PathValue("region")
	switch r.PathValue("what") {
	case "start":
		list, err := s.cfg.Admin.StartBorder(ctx, me, region, in.Reason)
		reply(w, r, list, err)
	case "goal":
		list, err := s.cfg.Admin.SetBorderGoal(ctx, me, region, in.GoalTonnes, in.Reason)
		reply(w, r, list, err)
	case "open":
		list, err := s.cfg.Admin.OpenBorder(ctx, me, region, in.Reason)
		reply(w, r, list, err)
	default:
		http.NotFound(w, r)
	}
}
