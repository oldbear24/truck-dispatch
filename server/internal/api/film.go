package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

func (s *server) films(w http.ResponseWriter, r *http.Request, me account.Me) {
	films, err := s.game.Films(r.Context(), me.Company.ID)
	reply(w, r, films, err)
}

func (s *server) film(w http.ResponseWriter, r *http.Request, me account.Me) {
	if season, ok := pathID(w, r, "season"); ok {
		film, err := s.game.Film(r.Context(), me.Company.ID, int(season))
		reply(w, r, film, err)
	}
}
