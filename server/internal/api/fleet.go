package api

import (
	"net/http"
	"slices"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// addFleet adds what a player can do with vehicles and the people who drive them.
func (s *server) addFleet(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/dealer", s.signedIn(s.dealer))
	mux.HandleFunc("POST /api/vehicles", s.signedIn(s.acquire))
	mux.HandleFunc("POST /api/vehicles/{id}/sell", s.signedIn(s.sell))
	mux.HandleFunc("POST /api/vehicles/{id}/return", s.signedIn(s.giveBack))
	mux.HandleFunc("PUT /api/vehicles/{id}/look", s.signedIn(s.decorate))
	mux.HandleFunc("POST /api/vehicles/{id}/look/price", s.signedIn(s.priceLook))
	mux.HandleFunc("PUT /api/vehicles/{id}/driver", s.signedIn(s.setDriver))
	mux.HandleFunc("POST /api/vehicles/{id}/trailer", s.signedIn(s.changeTrailer))
	mux.HandleFunc("GET /api/care", s.signedIn(s.fleetCare))
	mux.HandleFunc("PUT /api/care/rule", s.signedIn(s.setCareRule))
	mux.HandleFunc("POST /api/care/all", s.signedIn(s.setAllCare))
	mux.HandleFunc("GET /api/trucks/{id}/care", s.signedIn(s.care))
	mux.HandleFunc("GET /api/trucks/{id}/book", s.signedIn(s.serviceBook))
	mux.HandleFunc("POST /api/vehicles/{id}/care", s.signedIn(s.setCare))
	mux.HandleFunc("POST /api/vehicles/{id}/repairs", s.signedIn(s.repair))
	mux.HandleFunc("GET /api/trucks/{id}/stop", s.signedIn(s.stopQuote))
	mux.HandleFunc("POST /api/trucks/{id}/stop", s.signedIn(s.stopTrip))
	mux.HandleFunc("GET /api/trucks/{id}/life", s.signedIn(s.life))
	mux.HandleFunc("GET /api/trucks/gone", s.signedIn(s.oldVehicles))
	mux.HandleFunc("PUT /api/vehicles/{id}/flags", s.signedIn(s.showFlags))
	mux.HandleFunc("PUT /api/dog", s.signedIn(s.takeDog))
	mux.HandleFunc("POST /api/vehicles/{id}/plate", s.signedIn(s.setPlate(game.PlateOfTruck)))
	mux.HandleFunc("POST /api/trailers/{id}/plate", s.signedIn(s.setPlate(game.PlateOfTrailer)))
	mux.HandleFunc("POST /api/service-trucks/{id}/plate", s.signedIn(s.setPlate(game.PlateOfServiceTruck)))
	mux.HandleFunc("POST /api/trailers", s.signedIn(s.acquireTrailer))
	mux.HandleFunc("POST /api/trailers/{id}/sell", s.signedIn(s.sellTrailer))
	mux.HandleFunc("POST /api/trailers/{id}/return", s.signedIn(s.giveTrailerBack))
	mux.HandleFunc("GET /api/used", s.signedIn(s.ads))
	mux.HandleFunc("POST /api/used/{id}/check", s.signedIn(s.checkAd))
	mux.HandleFunc("POST /api/used/{id}/offer", s.signedIn(s.offer))
	mux.HandleFunc("POST /api/used/{id}/buy", s.signedIn(s.buyUsed))
	mux.HandleFunc("GET /api/barn", s.signedIn(s.finds))
	mux.HandleFunc("POST /api/barn/{id}/buy", s.signedIn(s.takeHome))
	mux.HandleFunc("POST /api/barn/{id}/uncover", s.signedIn(s.uncover))
	mux.HandleFunc("POST /api/barn/{id}/restore", s.signedIn(s.restore))
	mux.HandleFunc("GET /api/people", s.signedIn(s.people))
	mux.HandleFunc("POST /api/adverts", s.signedIn(s.advertise))
	mux.HandleFunc("POST /api/applicants/{id}/hire", s.signedIn(s.hire))
	mux.HandleFunc("POST /api/drivers/{id}/dismiss", s.signedIn(s.dismiss))
}

// created is the answer to a command that makes something new.
type created struct {
	ID int64 `json:"id"`
}

func (s *server) dealer(w http.ResponseWriter, r *http.Request, _ account.Me) {
	reply(w, r, s.game.Dealer(), nil)
}

func (s *server) acquire(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.Purchase
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.Acquire(r.Context(), me.Company.ID, in.Purchase, in.Key)
		reply(w, r, created{id}, err)
	}
}

// keyed reads the id from the address and the key from the body, for commands
// that need nothing else.
func keyed(w http.ResponseWriter, r *http.Request) (id int64, key string, ok bool) {
	var in struct {
		Key string `json:"key"`
	}
	id, ok = pathID(w, r, "id")
	ok = ok && read(w, r, &in) && validKey(w, in.Key)
	return id, in.Key, ok
}

func (s *server) sell(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		reply(w, r, struct{}{}, s.game.Sell(r.Context(), me.Company.ID, id, key))
	}
}

func (s *server) giveBack(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		reply(w, r, struct{}{}, s.game.Return(r.Context(), me.Company.ID, id, key))
	}
}

func (s *server) acquireTrailer(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.TrailerPurchase
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.AcquireTrailer(r.Context(), me.Company.ID, in.TrailerPurchase, in.Key)
		reply(w, r, created{id}, err)
	}
}

func (s *server) sellTrailer(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		reply(w, r, struct{}{}, s.game.SellTrailer(r.Context(), me.Company.ID, id, key))
	}
}

func (s *server) giveTrailerBack(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		reply(w, r, struct{}{}, s.game.ReturnTrailer(r.Context(), me.Company.ID, id, key))
	}
}

func (s *server) decorate(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.NewLook
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.Decorate(r.Context(), me.Company.ID, id, in.NewLook, in.Key))
	}
}

func (s *server) priceLook(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in game.NewLook
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		price, err := s.game.PriceLook(r.Context(), me.Company.ID, id, in)
		reply(w, r, map[string]sim.Money{"price": price}, err)
	}
}

// setDriver needs no key: asking twice for the same driver changes nothing.
func (s *server) setDriver(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		DriverID *int64 `json:"driverId"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.SetDriver(r.Context(), me.Company.ID, id, in.DriverID))
	}
}

// changeTrailer lets a truck change to another trailer in the city where it stands.
func (s *server) changeTrailer(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		TrailerID int64  `json:"trailerId"`
		Key       string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.ChangeTrailer(r.Context(), me.Company.ID, id, in.TrailerID, in.Key))
	}
}

func (s *server) fleetCare(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.FleetCare(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) setCareRule(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in game.RuleView
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.SetCareRule(r.Context(), me.Company.ID, in))
	}
}

// careOrder is another way to look after one vehicle or all of them.
type careOrder struct {
	Way   sim.Care  `json:"way"`
	Price sim.Money `json:"price"` // that the player has seen
	Key   string    `json:"key"`
}

func (s *server) setAllCare(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in careOrder
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetAllCare(r.Context(), me.Company.ID, in.Way, in.Price, in.Key))
	}
}

func (s *server) setCare(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in careOrder
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetCare(r.Context(), me.Company.ID, id, in.Way, in.Price, in.Key))
	}
}

func (s *server) care(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.Care(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) serviceBook(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.ServiceBook(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) repair(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.RepairOrder
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.Repair(r.Context(), me.Company.ID, id, in.RepairOrder, in.Key))
	}
}

// stopQuote says what a player can do with a trip that is on the road.
func (s *server) stopQuote(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		q, err := s.game.StopQuote(r.Context(), me.Company.ID, id)
		reply(w, r, q, err)
	}
}

func (s *server) stopTrip(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.StopOrder
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.StopTrip(r.Context(), me.Company.ID, id, in.StopOrder, in.Key))
	}
}

// life is the diary of a vehicle, also of one that the company has sold.
func (s *server) life(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.Life(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) oldVehicles(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.OldVehicles(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) showFlags(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		IsOn bool `json:"isOn"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.ShowFlags(r.Context(), me.Company.ID, id, in.IsOn))
	}
}

// takeDog puts the dog into a vehicle. Without one, he comes home.
func (s *server) takeDog(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		TruckID int64 `json:"truckId"`
	}
	if read(w, r, &in) {
		reply(w, r, struct{}{}, s.game.TakeDog(r.Context(), me.Company.ID, in.TruckID))
	}
}

// ads are those for used vehicles, the same for everybody.
func (s *server) ads(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.Ads(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) checkAd(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.CheckAd(r.Context(), me.Company.ID, id, in.Price, in.Key)
		reply(w, r, v, err)
	}
}

func (s *server) offer(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Offer *sim.Money `json:"offer"` // null only begins the talk
		Key   string     `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.Offer(r.Context(), me.Company.ID, id, in.Offer, in.Key)
		reply(w, r, v, err)
	}
}

func (s *server) buyUsed(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the seller wants from this company
		Name  string    `json:"name"`
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		truck, err := s.game.BuyUsed(r.Context(), me.Company.ID, id, in.Price, in.Name, in.Key)
		reply(w, r, created{truck}, err)
	}
}

// finds are the old trucks that a company has heard of, or is restoring.
func (s *server) finds(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.Finds(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) takeHome(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.TakeHome(r.Context(), me.Company.ID, id, in.Price, in.Key)
		reply(w, r, v, err)
	}
}

// uncover needs no key: the blanket is gone after the first time.
func (s *server) uncover(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct{}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		v, err := s.game.Uncover(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) restore(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Step  sim.BarnStep `json:"step"`
		Price sim.Money    `json:"price"` // that the player has seen
		Key   string       `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.Restore(r.Context(), me.Company.ID, id, in.Step, in.Price, in.Key)
		reply(w, r, v, err)
	}
}

// setPlate puts an own text on a number plate. An empty one brings a usual plate back.
func (s *server) setPlate(of game.PlateOf) func(http.ResponseWriter, *http.Request, account.Me) {
	return func(w http.ResponseWriter, r *http.Request, me account.Me) {
		var in struct {
			Text  string    `json:"text"`
			Price sim.Money `json:"price"` // that the player has seen
			Key   string    `json:"key"`
		}
		if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
			reply(w, r, struct{}{}, s.game.SetPlate(r.Context(), me.Company.ID, of, id, in.Text, in.Price, in.Key))
		}
	}
}

func (s *server) people(w http.ResponseWriter, r *http.Request, me account.Me) {
	people, err := s.game.People(r.Context(), me.Company.ID)
	reply(w, r, people, err)
}

func (s *server) advertise(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Key string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.Advertise(r.Context(), me.Company.ID, in.Key))
	}
}

func (s *server) hire(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		driver, err := s.game.Hire(r.Context(), me.Company.ID, id, key)
		reply(w, r, created{driver}, err)
	}
}

func (s *server) dismiss(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, key, ok := keyed(w, r); ok {
		reply(w, r, struct{}{}, s.game.Dismiss(r.Context(), me.Company.ID, id, key))
	}
}

// goneOf returns those of the changed vehicles that do not exist any more.
func goneOf(changed []int64, found []game.TruckView) []int64 {
	gone := []int64{}
	for _, id := range changed {
		if id != noTruck && !slices.ContainsFunc(found, func(k game.TruckView) bool { return k.ID == id }) {
			gone = append(gone, id)
		}
	}
	return gone
}
