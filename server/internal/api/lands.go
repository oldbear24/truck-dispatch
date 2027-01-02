package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addLands adds the land at the stops of the lines.
func (s *server) addLands(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/line-lands/catalogue", s.signedIn(s.landCatalogue))
	mux.HandleFunc("GET /api/line-lands/map", s.signedIn(s.landMap))
	mux.HandleFunc("POST /api/line-lands", s.signedIn(s.buyLand))
	mux.HandleFunc("POST /api/line-lands/{id}/grow", s.signedIn(s.growLand))
	mux.HandleFunc("POST /api/line-lands/{id}/leave", s.signedIn(s.leaveLand))
	mux.HandleFunc("POST /api/line-lands/{id}/build", s.signedIn(s.buildOnLand))
	mux.HandleFunc("POST /api/line-lands/{id}/stop", s.signedIn(s.stopOnLand))
	mux.HandleFunc("POST /api/line-lands/{id}/tear-down", s.signedIn(s.tearDownOnLand))
	mux.HandleFunc("POST /api/line-lands/{id}/look", s.signedIn(s.dressLand))
	mux.HandleFunc("POST /api/line-lands/{id}/tank", s.signedIn(s.orderEnergy))
}

func (s *server) landCatalogue(w http.ResponseWriter, r *http.Request, me account.Me) {
	c, err := s.game.LandCatalogue(r.Context(), me.Company.ID, r.URL.Query().Get("line"), r.URL.Query().Get("stop"))
	reply(w, r, c, err)
}

func (s *server) landMap(w http.ResponseWriter, r *http.Request, _ account.Me) {
	list, err := s.game.LandMap(r.Context())
	reply(w, r, list, err)
}

func (s *server) buyLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Line  string    `json:"line"`
		Stop  string    `json:"stop"`
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.BuyLand(r.Context(), me.Company.ID, in.Line, in.Stop, in.Price, in.Key)
		reply(w, r, created{id}, err)
	}
}

func (s *server) growLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.GrowLand(r.Context(), me.Company.ID, id, in.Price, in.Key))
	}
}

func (s *server) leaveLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		sum, err := s.game.LeaveLand(r.Context(), me.Company.ID, id, key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) buildOnLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Place string       `json:"place"`
		Kind  sim.LandKind `json:"kind"`
		Price sim.Money    `json:"price"` // that the player has seen
		Key   string       `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.BuildOnLand(r.Context(), me.Company.ID, id, in.Place, in.Kind, in.Price, in.Key))
	}
}

// onPlace reads the land from the address, and the place and the key from the body.
func onPlace(w http.ResponseWriter, r *http.Request) (id int64, place, key string, ok bool) {
	var in struct {
		Place string `json:"place"`
		Key   string `json:"key"`
	}
	id, ok = pathID(w, r, "id")
	ok = ok && read(w, r, &in) && validKey(w, in.Key)
	return id, in.Place, in.Key, ok
}

func (s *server) stopOnLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, place, key, ok := onPlace(w, r); ok {
		sum, err := s.game.StopOnLand(r.Context(), me.Company.ID, id, place, key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) tearDownOnLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, place, key, ok := onPlace(w, r); ok {
		sum, err := s.game.TearDownOnLand(r.Context(), me.Company.ID, id, place, key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) dressLand(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Look  catalogue.YardLook `json:"look"`
		Price sim.Money          `json:"price"` // that the player has seen
		Key   string             `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.DressLand(r.Context(), me.Company.ID, id, in.Look, in.Price, in.Key))
	}
}

func (s *server) orderEnergy(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Amount int64     `json:"amount"`
		Price  sim.Money `json:"price"` // of 100 units, that the player has seen
		Key    string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.OrderEnergy(r.Context(), me.Company.ID, id, in.Amount, in.Price, in.Key))
	}
}
