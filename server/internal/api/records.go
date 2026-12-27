package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

func (s *server) records(w http.ResponseWriter, r *http.Request, me account.Me) {
	records, err := s.game.Records(r.Context(), me.Company.ID)
	reply(w, r, records, err)
}
