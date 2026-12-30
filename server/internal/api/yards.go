package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addYards adds what a player can do with the own yards, and the visits to others.
func (s *server) addYards(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/yard/catalogue", s.signedIn(s.yardCatalogue))
	mux.HandleFunc("GET /api/companies/{id}/yards", s.signedIn(s.visitYards))
	mux.HandleFunc("GET /api/yards/map", s.signedIn(s.yardMap))
	mux.HandleFunc("GET /api/cities/{id}/sites", s.signedIn(s.freeSites))
	mux.HandleFunc("POST /api/yards", s.signedIn(s.buyYard))
	mux.HandleFunc("GET /api/yards/{id}/museum", s.signedIn(s.museum))
	mux.HandleFunc("PUT /api/yards/{id}/museum", s.signedIn(s.setStands))
	mux.HandleFunc("POST /api/yards/{id}/move", s.signedIn(s.moveYard))
	mux.HandleFunc("POST /api/yards/{id}/grow", s.signedIn(s.growYard))
	mux.HandleFunc("POST /api/yards/{id}/leave", s.signedIn(s.leaveYard))
	mux.HandleFunc("POST /api/yards/{id}/build", s.signedIn(s.build))
	mux.HandleFunc("POST /api/yards/{id}/stop", s.signedIn(s.stopBuilding))
	mux.HandleFunc("POST /api/yards/{id}/tear-down", s.signedIn(s.tearDown))
	mux.HandleFunc("POST /api/yards/{id}/look", s.signedIn(s.dressYard))
	mux.HandleFunc("POST /api/yards/{id}/fuel", s.signedIn(s.orderFuel))
	mux.HandleFunc("POST /api/trucks/{id}/service", s.signedIn(s.setService))
	mux.HandleFunc("POST /api/calls/{id}", s.signedIn(s.takeCall))
	mux.HandleFunc("POST /api/service-trucks/{id}", s.signedIn(s.setServiceTruck))
}

func (s *server) yardCatalogue(w http.ResponseWriter, r *http.Request, me account.Me) {
	if yard, ok := number(w, r, "yard"); ok {
		c, err := s.game.YardCatalogue(r.Context(), me.Company.ID, yard)
		reply(w, r, c, err)
	}
}

func (s *server) visitYards(w http.ResponseWriter, r *http.Request, _ account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.VisitYards(r.Context(), id)
		reply(w, r, v, err)
	}
}

func (s *server) yardMap(w http.ResponseWriter, r *http.Request, _ account.Me) {
	list, err := s.game.YardMap(r.Context())
	reply(w, r, list, err)
}

func (s *server) freeSites(w http.ResponseWriter, r *http.Request, _ account.Me) {
	list, err := s.game.FreeSites(r.Context(), r.PathValue("id"))
	reply(w, r, list, err)
}

func (s *server) moveYard(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Site  string    `json:"siteId"`
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.MoveYard(r.Context(), me.Company.ID, id, in.Site, in.Price, in.Key))
	}
}

func (s *server) buyYard(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		City  string    `json:"city"`
		Site  string    `json:"siteId"`
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.BuyYard(r.Context(), me.Company.ID, in.City, in.Site, in.Price, in.Key)
		reply(w, r, created{id}, err)
	}
}

func (s *server) growYard(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.GrowYard(r.Context(), me.Company.ID, id, in.Price, in.Key))
	}
}

// back is the answer to a command that brings some money back.
type back struct {
	Amount sim.Money `json:"amount"`
}

func (s *server) leaveYard(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		sum, err := s.game.LeaveYard(r.Context(), me.Company.ID, id, key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) build(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Plot  int              `json:"plot"`
		Kind  sim.BuildingKind `json:"kind"`
		Price sim.Money        `json:"price"` // that the player has seen
		Key   string           `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.Build(r.Context(), me.Company.ID, id, in.Plot, in.Kind, in.Price, in.Key))
	}
}

// onPlot reads the yard from the address, and the plot and the key from the body.
func onPlot(w http.ResponseWriter, r *http.Request) (id int64, plot int, key string, ok bool) {
	var in struct {
		Plot int    `json:"plot"`
		Key  string `json:"key"`
	}
	id, ok = pathID(w, r, "id")
	ok = ok && read(w, r, &in) && validKey(w, in.Key)
	return id, in.Plot, in.Key, ok
}

func (s *server) stopBuilding(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, plot, key, ok := onPlot(w, r); ok {
		sum, err := s.game.StopBuilding(r.Context(), me.Company.ID, id, plot, key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) tearDown(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, plot, key, ok := onPlot(w, r); ok {
		sum, err := s.game.TearDown(r.Context(), me.Company.ID, id, plot, key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) dressYard(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Look  catalogue.YardLook `json:"look"`
		Price sim.Money          `json:"price"` // that the player has seen
		Key   string             `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.DressYard(r.Context(), me.Company.ID, id, in.Look, in.Price, in.Key))
	}
}

func (s *server) orderFuel(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Litres int64     `json:"litres"`
		Price  sim.Money `json:"price"` // of a litre, that the player has seen
		Key    string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.OrderFuel(r.Context(), me.Company.ID, id, in.Litres, in.Price, in.Key))
	}
}

// setService needs no key: doing it twice changes nothing.
func (s *server) setService(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		IsOn bool `json:"isOn"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.SetService(r.Context(), me.Company.ID, id, in.IsOn))
	}
}

func (s *server) takeCall(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		ServiceTruck int64  `json:"serviceTruckId"`
		Key          string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.TakeCall(r.Context(), me.Company.ID, id, in.ServiceTruck, in.Key))
	}
}

// setServiceTruck needs no key: doing it twice changes nothing.
func (s *server) setServiceTruck(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Name        *string `json:"name"` // both stay as they are if they are missing
		HelpsOthers *bool   `json:"helpsOthers"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.SetServiceTruck(r.Context(), me.Company.ID, id, in.Name, in.HelpsOthers))
	}
}

func (s *server) adminAddCall(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		reply(w, r, struct{}{}, s.cfg.Admin.AddCall(r.Context(), me, id, key))
	}
}

func (s *server) adminFinishYard(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Reason string `json:"reason"`
		Key    string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.cfg.Admin.FinishYard(r.Context(), me, id, in.Reason, in.Key))
	}
}

func (s *server) museum(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.Museum(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) setStands(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Stands []*int64 `json:"stands"` // vehicles, null for a free one
		Key    string   `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.SetStands(r.Context(), me.Company.ID, id, in.Stands, in.Key)
		reply(w, r, v, err)
	}
}
