package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
)

func (s *server) closures(w http.ResponseWriter, r *http.Request, _ account.Me) {
	list, err := s.game.Closures(r.Context())
	reply(w, r, list, err)
}

func (s *server) adminClosures(w http.ResponseWriter, r *http.Request, _ account.Me) {
	list, err := s.cfg.Admin.Closures(r.Context())
	reply(w, r, list, err)
}

func (s *server) adminStartClosure(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.NewClosure
	if read(w, r, &in) && validKey(w, in.Key) {
		list, err := s.cfg.Admin.StartClosure(r.Context(), me, in)
		reply(w, r, list, err)
	}
}

func (s *server) adminEndClosure(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		list, err := s.cfg.Admin.EndClosure(r.Context(), me, id, key)
		reply(w, r, list, err)
	}
}
