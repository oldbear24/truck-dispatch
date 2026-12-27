package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/push"
)

// addPush adds what a player can do about notifications, and lets the changes
// of trucks wake them up.
func (s *server) addPush(mux *http.ServeMux, g *game.Game) {
	if s.cfg.Push == nil {
		return
	}
	mux.HandleFunc("GET /api/push", s.signedIn(s.pushState))
	mux.HandleFunc("PUT /api/push", s.signedIn(s.pushChange))
	mux.HandleFunc("POST /api/push/device", s.signedIn(s.pushOn))
	mux.HandleFunc("DELETE /api/push/device", s.signedIn(s.pushOff))
	mux.HandleFunc("POST /api/push/test", s.signedIn(s.pushTest))
	changed := g.OnTruckChange
	g.OnTruckChange = func(truckID int64) {
		changed(truckID)
		s.cfg.Push.Wake()
	}
}

// deviceKey stands for the browser that asks. Its notifications end with its
// session.
func deviceKey(r *http.Request) []byte {
	cookie, err := r.Cookie(sessionCookie)
	if err != nil {
		return nil // does not happen after signedIn
	}
	return account.SessionKey(cookie.Value)
}

func (s *server) pushState(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.cfg.Push.State(r.Context(), me.AccountID, deviceKey(r))
	reply(w, r, v, err)
}

func (s *server) pushChange(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in push.Settings
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.cfg.Push.Change(r.Context(), me.AccountID, in))
	}
}

func (s *server) pushOn(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in push.Subscription
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.cfg.Push.Subscribe(r.Context(), me.AccountID, deviceKey(r), in, r.Header.Get("Origin")))
	}
}

func (s *server) pushOff(w http.ResponseWriter, r *http.Request, _ account.Me) {
	reply(w, r, struct{}{}, s.cfg.Push.Unsubscribe(r.Context(), deviceKey(r)))
}

func (s *server) pushTest(w http.ResponseWriter, r *http.Request, _ account.Me) {
	reply(w, r, struct{}{}, s.cfg.Push.Test(r.Context(), deviceKey(r)))
}
