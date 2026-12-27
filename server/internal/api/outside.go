package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
)

// outside tells the date, the weather with its forecast, and the events that
// everybody may know.
func (s *server) outside(w http.ResponseWriter, r *http.Request, me account.Me) {
	o, err := s.game.Outside(r.Context(), me.Company.ID)
	reply(w, r, o, err)
}

func (s *server) adminEvents(w http.ResponseWriter, r *http.Request, _ account.Me) {
	events, err := s.cfg.Admin.Events(r.Context())
	reply(w, r, events, err)
}

func (s *server) adminStartEvent(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.Event
	if read(w, r, &in) && validKey(w, in.Key) {
		events, err := s.cfg.Admin.StartEvent(r.Context(), me, in)
		reply(w, r, events, err)
	}
}

func (s *server) adminEndEvent(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		EndsAt int64  `json:"endsAt"`
		Reason string `json:"reason"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		events, err := s.cfg.Admin.EndEvent(r.Context(), me, id, in.EndsAt, in.Reason)
		reply(w, r, events, err)
	}
}

func (s *server) adminStopEvent(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in reasonOnly
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		events, err := s.cfg.Admin.StopEvent(r.Context(), me, id, in.Reason)
		reply(w, r, events, err)
	}
}
