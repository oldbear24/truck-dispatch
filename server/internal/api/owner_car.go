package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addCar adds the small car of the owner.
func (s *server) addCar(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/car", s.signedIn(s.ownerCar))
	mux.HandleFunc("GET /api/car/seen", s.signedIn(s.carSeen))
	mux.HandleFunc("POST /api/car", s.signedIn(s.buyCar))
	mux.HandleFunc("POST /api/car/sell", s.signedIn(s.sellCar))
	mux.HandleFunc("POST /api/car/look", s.signedIn(s.paintCar))
	mux.HandleFunc("POST /api/car/plate", s.signedIn(s.setCarPlate))
	mux.HandleFunc("POST /api/car/quote", s.signedIn(s.quoteCar))
	mux.HandleFunc("POST /api/car/drive", s.signedIn(s.driveCar))
	mux.HandleFunc("POST /api/car/turn", s.signedIn(s.turnCar))
	mux.HandleFunc("POST /api/car/jobs/{id}/take", s.signedIn(s.takeCarJob))
	mux.HandleFunc("POST /api/car/jobs/{id}/give-up", s.signedIn(s.leaveCarJob))
}

func (s *server) ownerCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.OwnerCar(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) carSeen(w http.ResponseWriter, r *http.Request, me account.Me) {
	list, err := s.game.CarSeen(r.Context(), me.Company.ID)
	reply(w, r, list, err)
}

func (s *server) buyCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Model string          `json:"model"`
		Used  string          `json:"usedId"`
		Name  string          `json:"name"`
		Look  game.CarColours `json:"look"`
		Price sim.Money       `json:"price"` // that the player has seen
		Key   string          `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.BuyCar(r.Context(), me.Company.ID, in.Model, in.Used, in.Name, in.Look, in.Price, in.Key)
		reply(w, r, created{id}, err)
	}
}

func (s *server) sellCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		sum, err := s.game.SellCar(r.Context(), me.Company.ID, in.Price, in.Key)
		reply(w, r, back{sum}, err)
	}
}

func (s *server) paintCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Name  string          `json:"name"`
		Look  game.CarColours `json:"look"`
		Price sim.Money       `json:"price"` // that the player has seen
		Key   string          `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.PaintCar(r.Context(), me.Company.ID, in.Name, in.Look, in.Price, in.Key))
	}
}

func (s *server) setCarPlate(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Text  string    `json:"text"`
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetCarPlate(r.Context(), me.Company.ID, in.Text, in.Price, in.Key))
	}
}

func (s *server) quoteCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Lon float64 `json:"lon"`
		Lat float64 `json:"lat"`
	}
	if read(w, r, &in) {
		v, err := s.game.QuoteCar(r.Context(), me.Company.ID, in.Lon, in.Lat)
		reply(w, r, v, err)
	}
}

func (s *server) driveCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Quote string    `json:"quote"`
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.DriveCar(r.Context(), me.Company.ID, in.Quote, in.Price, in.Key))
	}
}

func (s *server) turnCar(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.TurnCar(r.Context(), me.Company.ID, in.Key))
	}
}

func (s *server) takeCarJob(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.TakeCarJob(r.Context(), me.Company.ID, r.PathValue("id"), in.Key))
	}
}

func (s *server) leaveCarJob(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.LeaveCarJob(r.Context(), me.Company.ID, r.PathValue("id"), in.Key))
	}
}
