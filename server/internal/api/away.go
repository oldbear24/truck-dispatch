package api

import (
	"net/http"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

// here notes that the player has the game open. It answers with what happened
// during the last longer absence, or with null if there is nothing to tell.
func (s *server) here(w http.ResponseWriter, r *http.Request, me account.Me) {
	absence, err := s.accounts.Here(r.Context(), me.AccountID)
	if err == nil {
		err = s.game.PlayerIsHere(r.Context(), me.Company.ID)
	}
	if err != nil || absence == nil {
		reply(w, r, nil, err)
		return
	}
	away, err := s.game.Away(r.Context(), me.Company.ID, absence.From, absence.Until)
	if err != nil || away.IsEmpty() {
		reply(w, r, nil, err)
		return
	}
	reply(w, r, away, nil)
}

// putAway takes the time at which the player came back, so that a slow device
// cannot put a newer summary away.
func (s *server) putAway(w http.ResponseWriter, r *http.Request, me account.Me) {
	if until, ok := pathID(w, r, "until"); ok {
		reply(w, r, struct{}{}, s.accounts.PutAway(r.Context(), me.AccountID, time.UnixMilli(until)))
	}
}
