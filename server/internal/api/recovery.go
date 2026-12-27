package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

// recover sets a new password with a recovery code and signs the player in.
func (s *server) recover(w http.ResponseWriter, r *http.Request) {
	var in account.Recovery
	if !read(w, r, &in) {
		return
	}
	token, code, err := s.accounts.Recover(r.Context(), in, s.clientIP(r))
	if err == nil {
		if me, _, err := s.accounts.Session(r.Context(), token); err == nil {
			s.hub.end(me.Company.ID) // whoever is connected used an older session
		}
	}
	s.welcome(w, r, token, code, err)
}

func (s *server) renewCode(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Password string `json:"password"`
	}
	if !read(w, r, &in) {
		return
	}
	code, err := s.accounts.RenewCode(r.Context(), me.AccountID, in.Password)
	reply(w, r, map[string]string{"recoveryCode": code}, err)
}
