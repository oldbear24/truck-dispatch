package api

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type adminKey struct{}

// adminSite serves everything below /api/admin. It asks for the rights in one
// place, before it looks at the rest of the address, so that no address can
// forget to. For everybody who is not an admin, none of them exists: the answer
// is the one for any other unknown address.
func (s *server) adminSite() http.Handler {
	mux := http.NewServeMux()
	handle := func(pattern string, h func(http.ResponseWriter, *http.Request, account.Me)) {
		mux.HandleFunc(pattern, func(w http.ResponseWriter, r *http.Request) { h(w, r, r.Context().Value(adminKey{}).(account.Me)) })
	}
	handle("GET /api/admin/server", s.adminServer)
	handle("GET /api/admin/log", s.adminLog)
	handle("GET /api/admin/players", s.adminPlayers)
	handle("POST /api/admin/players/{id}/password", s.adminPassword)
	handle("POST /api/admin/players/{id}/lock", s.adminLock)
	handle("POST /api/admin/players/{id}/unlock", s.adminUnlock)
	handle("POST /api/admin/companies/{id}/name", s.adminRename)
	handle("POST /api/admin/companies/{id}/money", s.adminMoney)
	handle("POST /api/admin/trucks/{id}/move", s.adminMove)
	handle("POST /api/admin/trucks/{id}/reset", s.adminResetVehicle)
	handle("POST /api/admin/plates/reset", s.adminResetPlate)
	handle("GET /api/admin/freight", s.adminMarket)
	handle("POST /api/admin/freight", s.adminAddFreight)
	handle("POST /api/admin/freight/{id}/remove", s.adminRemoveFreight)
	handle("GET /api/admin/prices", s.adminPrices)
	handle("POST /api/admin/prices", s.adminChangePrices)
	handle("GET /api/admin/news", s.adminNews)
	handle("POST /api/admin/news", s.adminAnnounce)
	handle("POST /api/admin/news/{id}/remove", s.adminRemoveNews)
	handle("GET /api/admin/events", s.adminEvents)
	handle("POST /api/admin/events", s.adminStartEvent)
	handle("POST /api/admin/events/{id}/end", s.adminEndEvent)
	handle("POST /api/admin/events/{id}/stop", s.adminStopEvent)
	handle("GET /api/admin/borders", s.adminBorders)
	handle("POST /api/admin/borders/{region}/start", s.adminStartBorder)
	handle("POST /api/admin/borders/{region}/goal", s.adminBorderGoal)
	handle("POST /api/admin/borders/{region}/open", s.adminOpenBorder)
	handle("GET /api/admin/troubles", s.adminTroubles)
	handle("POST /api/admin/troubles", s.adminStartTrouble)
	handle("POST /api/admin/troubles/{id}/end", s.adminEndTrouble)
	handle("POST /api/admin/yards/{id}/finish", s.adminFinishYard)
	handle("POST /api/admin/yards/{id}/call", s.adminAddCall)
	handle("GET /api/admin/closures", s.adminClosures)
	handle("POST /api/admin/closures", s.adminStartClosure)
	handle("POST /api/admin/closures/{id}/end", s.adminEndClosure)

	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		me, token, renewed, err := s.session(r)
		if err != nil && !errors.Is(err, account.ErrNoSession) && r.Context().Err() == nil {
			slog.Error("request failed", "path", r.URL.Path, "error", err)
		}
		if err != nil || !me.Admin {
			http.NotFound(w, r)
			return
		}
		if renewed {
			s.setSession(w, r, token, sessionAge)
		}
		w.Header().Set("Cache-Control", "no-store")
		mux.ServeHTTP(w, r.WithContext(context.WithValue(r.Context(), adminKey{}, me)))
	})
}

// number reads an optional number from the address.
func number(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	text := r.URL.Query().Get(name)
	if text == "" {
		return 0, true
	}
	n, err := strconv.ParseInt(text, 10, 64)
	if err != nil || n < 0 {
		problem(w, http.StatusBadRequest, name+" must be a number")
		return 0, false
	}
	return n, true
}

func (s *server) adminServer(w http.ResponseWriter, r *http.Request, _ account.Me) {
	state, err := s.cfg.Admin.Server(r.Context())
	reply(w, r, state, err)
}

func (s *server) adminLog(w http.ResponseWriter, r *http.Request, _ account.Me) {
	if before, ok := number(w, r, "before"); ok {
		entries, err := s.cfg.Admin.Log(r.Context(), before)
		reply(w, r, entries, err)
	}
}

func (s *server) adminPlayers(w http.ResponseWriter, r *http.Request, _ account.Me) {
	if offset, ok := number(w, r, "offset"); ok {
		players, err := s.cfg.Admin.Search(r.Context(), r.URL.Query().Get("search"), int(offset))
		reply(w, r, players, err)
	}
}

func (s *server) adminPassword(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.Order
	id, ok := pathID(w, r, "id")
	if !ok || !read(w, r, &in) {
		return
	}
	p, password, err := s.cfg.Admin.GivePassword(r.Context(), me, id, in)
	if password != "" {
		s.hub.end(p.Company.ID)
	}
	reply(w, r, map[string]any{"password": password, "player": p}, err)
}

func (s *server) adminLock(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.Order
	id, ok := pathID(w, r, "id")
	if !ok || !read(w, r, &in) {
		return
	}
	p, err := s.cfg.Admin.Lock(r.Context(), me, id, in)
	if err == nil {
		s.hub.end(p.Company.ID)
	}
	reply(w, r, p, err)
}

func (s *server) adminUnlock(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.Order
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		p, err := s.cfg.Admin.Unlock(r.Context(), me, id, in)
		reply(w, r, p, err)
	}
}

func (s *server) adminRename(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Name   string `json:"name"`
		Reason string `json:"reason"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		p, err := s.cfg.Admin.Rename(r.Context(), me, id, in.Name, in.Reason)
		reply(w, r, p, err)
	}
}

func (s *server) adminMoney(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		admin.Order
		Amount sim.Money `json:"amount"`
		Key    string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		p, err := s.cfg.Admin.Correct(r.Context(), me, id, in.Amount, in.Key, in.Order)
		reply(w, r, p, err)
	}
}

func (s *server) adminMove(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		admin.Spot
		Reason string `json:"reason"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		p, err := s.cfg.Admin.MoveTruck(r.Context(), me, id, in.Spot, in.Reason)
		reply(w, r, p, err)
	}
}

func (s *server) adminResetVehicle(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.ResetLook
		Reason string `json:"reason"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		p, err := s.cfg.Admin.ResetVehicle(r.Context(), me, id, in.ResetLook, in.Reason)
		reply(w, r, p, err)
	}
}

func (s *server) adminResetPlate(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Text   string `json:"text"` // that stands on it now
		Reason string `json:"reason"`
	}
	if read(w, r, &in) {
		p, err := s.cfg.Admin.ResetPlate(r.Context(), me, in.Text, in.Reason)
		reply(w, r, p, err)
	}
}

func (s *server) adminMarket(w http.ResponseWriter, r *http.Request, _ account.Me) {
	market, err := s.cfg.Admin.Market(r.Context(), r.URL.Query().Get("city"))
	reply(w, r, market, err)
}

func (s *server) adminAddFreight(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.Freight
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.cfg.Admin.AddFreight(r.Context(), me, in))
	}
}

// reasonOnly is the body of actions that need nothing else.
type reasonOnly struct {
	Reason string `json:"reason"`
}

func (s *server) adminRemoveFreight(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in reasonOnly
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.cfg.Admin.RemoveFreight(r.Context(), me, id, in.Reason))
	}
}

func (s *server) adminPrices(w http.ResponseWriter, r *http.Request, _ account.Me) {
	reply(w, r, s.cfg.Admin.Prices(), nil)
}

func (s *server) adminChangePrices(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Changes map[string]*int64 `json:"changes"`
		Reason  string            `json:"reason"`
	}
	if read(w, r, &in) {
		prices, err := s.cfg.Admin.ChangePrices(r.Context(), me, in.Changes, in.Reason)
		reply(w, r, prices, err)
	}
}

func (s *server) adminNews(w http.ResponseWriter, r *http.Request, _ account.Me) {
	news, err := s.cfg.Admin.News(r.Context())
	reply(w, r, news, err)
}

func (s *server) adminAnnounce(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in admin.News
	if read(w, r, &in) && validKey(w, in.Key) {
		news, err := s.cfg.Admin.Announce(r.Context(), me, in)
		reply(w, r, news, err)
	}
}

func (s *server) adminRemoveNews(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in reasonOnly
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		news, err := s.cfg.Admin.RemoveNews(r.Context(), me, id, in.Reason)
		reply(w, r, news, err)
	}
}

// news is what a player may read: messages for everybody, and own ones.
func (s *server) news(w http.ResponseWriter, r *http.Request, me account.Me) {
	news, err := s.game.News(r.Context(), me.Company.ID)
	reply(w, r, news, err)
}
