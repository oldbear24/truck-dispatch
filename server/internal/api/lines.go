package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addLines adds the own trains, if this server has them. Without them, nobody finds out.
func (s *server) addLines(mux *http.ServeMux) {
	if !s.game.HasLines() {
		return
	}
	mux.HandleFunc("GET /api/lines", s.signedIn(s.lines))
	mux.HandleFunc("POST /api/lines/{id}/carriers", s.signedIn(s.buyCarrier))
	mux.HandleFunc("POST /api/line-orders/{id}/take", s.signedIn(s.takeLineOrder))
	mux.HandleFunc("POST /api/line-orders/{id}/give-back", s.signedIn(s.giveLineOrderBack))
	mux.HandleFunc("POST /api/line-loads/hire", s.signedIn(s.hireTrucks))
	mux.HandleFunc("POST /api/carriers/{id}/quote", s.signedIn(s.quoteCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/trips", s.signedIn(s.planCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/trips/cancel", s.signedIn(s.cancelCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/choice", s.signedIn(s.chooseForCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/look", s.signedIn(s.setCarrierLook))
	mux.HandleFunc("POST /api/carriers/{id}/sign", s.signedIn(s.setCarrierSign))
	mux.HandleFunc("GET /api/carriers/{id}/life", s.signedIn(s.carrierLife))
}

func (s *server) lines(w http.ResponseWriter, r *http.Request, me account.Me) {
	list, err := s.game.Lines(r.Context(), me.Company.ID)
	reply(w, r, map[string]any{"lines": list}, err)
}

func (s *server) buyCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Model string    `json:"model"`
		Stop  string    `json:"stop"`
		Price sim.Money `json:"price"` // that the player has seen, like everywhere here
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.BuyCarrier(r.Context(), me.Company.ID, r.PathValue("id"), in.Model, in.Stop, in.Price, in.Key)
		reply(w, r, created{id}, err)
	}
}

func (s *server) takeLineOrder(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.TakeLineOrder(r.Context(), me.Company.ID, id, in.Key))
	}
}

func (s *server) giveLineOrderBack(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"`
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.GiveLineOrderBack(r.Context(), me.Company.ID, id, in.Price, in.Key))
	}
}

func (s *server) hireTrucks(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Loads []int64   `json:"loads"`
		Price sim.Money `json:"price"` // for all of them
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.HireTrucks(r.Context(), me.Company.ID, in.Loads, in.Price, in.Key))
	}
}

func (s *server) quoteCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in game.CarrierOrder
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		p, err := s.game.QuoteCarrier(r.Context(), me.Company.ID, id, in)
		reply(w, r, p, err)
	}
}

func (s *server) planCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.CarrierOrder
		Price sim.Money `json:"price"`
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		trip, err := s.game.PlanCarrierTrip(r.Context(), me.Company.ID, id, in.CarrierOrder, in.Price, in.Key)
		reply(w, r, created{trip}, err)
	}
}

func (s *server) cancelCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.CancelCarrierTrip(r.Context(), me.Company.ID, id, in.Key))
	}
}

func (s *server) chooseForCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Choice string    `json:"choice"`
		Price  sim.Money `json:"price"`
		Key    string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.ChooseForCarrier(r.Context(), me.Company.ID, id, in.Choice, in.Price, in.Key))
	}
}

func (s *server) setCarrierLook(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Name  *string         `json:"name"`
		Look  sim.CarrierLook `json:"look"`
		Price sim.Money       `json:"price"`
		Key   string          `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetCarrierLook(r.Context(), me.Company.ID, id, in.Name, in.Look, in.Price, in.Key))
	}
}

func (s *server) setCarrierSign(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Text  string    `json:"text"`
		Price sim.Money `json:"price"`
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetCarrierSign(r.Context(), me.Company.ID, id, in.Text, in.Price, in.Key))
	}
}

func (s *server) carrierLife(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.CarrierLife(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}
