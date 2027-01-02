package api

import (
	"context"
	"net/http"
	"strconv"
	"time"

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
	mux.HandleFunc("GET /api/lines/{id}/traffic", s.signedIn(s.traffic))
	mux.HandleFunc("GET /api/lines/{id}/water", s.signedIn(s.riverMap))
	mux.HandleFunc("POST /api/lines/{id}/carriers", s.signedIn(s.buyCarrier))
	mux.HandleFunc("GET /api/carrier-dealer", s.signedIn(s.carrierDealer))
	mux.HandleFunc("POST /api/lines/{line}/wagons", s.signedIn(s.buyWagons))
	mux.HandleFunc("POST /api/lines/{line}/wagons/sell", s.signedIn(s.sellWagons))
	mux.HandleFunc("POST /api/lines/{line}/wagons/sell/quote", s.signedIn(s.quoteWagonSale))
	mux.HandleFunc("GET /api/carrier-finds", s.signedIn(s.carrierFinds))
	mux.HandleFunc("POST /api/carrier-finds/{id}/buy", s.signedIn(s.buyCarrierFind))
	mux.HandleFunc("POST /api/carrier-finds/{id}/uncover", s.signedIn(s.uncoverCarrierFind))
	mux.HandleFunc("POST /api/carrier-finds/{id}/restore", s.signedIn(s.restoreCarrierFind))
	mux.HandleFunc("GET /api/used-carriers", s.signedIn(s.carrierAds))
	mux.HandleFunc("POST /api/used-carriers/{id}/check", s.signedIn(s.checkCarrierAd))
	mux.HandleFunc("POST /api/used-carriers/{id}/offer", s.signedIn(s.offerForCarrier))
	mux.HandleFunc("POST /api/used-carriers/{id}/buy", s.signedIn(s.buyUsedCarrier))
	mux.HandleFunc("POST /api/carriers", s.signedIn(s.acquireCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/sell", s.signedIn(s.sellCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/pay-off", s.signedIn(s.payCarrierOff(false)))
	mux.HandleFunc("POST /api/carriers/{id}/pay-missed", s.signedIn(s.payCarrierOff(true)))
	mux.HandleFunc("POST /api/carriers/{id}/return", s.signedIn(s.returnCarrier))
	mux.HandleFunc("POST /api/line-orders/{id}/take", s.signedIn(s.takeLineOrder))
	mux.HandleFunc("POST /api/line-orders/take", s.signedIn(s.takeLineOrders))
	mux.HandleFunc("POST /api/line-orders/take/quote", s.signedIn(s.quoteTake))
	mux.HandleFunc("POST /api/line-orders/{id}/give-back", s.signedIn(s.giveLineOrderBack))
	mux.HandleFunc("POST /api/line-loads/hire", s.signedIn(s.hireTrucks))
	mux.HandleFunc("POST /api/carriers/{id}/quote", s.signedIn(s.quoteCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/trips", s.signedIn(s.planCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/trips/cancel", s.signedIn(s.cancelCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/choice", s.signedIn(s.chooseForCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/look", s.signedIn(s.setCarrierLook))
	mux.HandleFunc("POST /api/carriers/{id}/sign", s.signedIn(s.setCarrierSign))
	mux.HandleFunc("GET /api/carriers/{id}/life", s.signedIn(s.carrierLife))
	mux.HandleFunc("GET /api/carriers/{id}/care", s.signedIn(s.careOfCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/care", s.signedIn(s.setCarrierCare))
	mux.HandleFunc("POST /api/carriers/{id}/work", s.signedIn(s.workOnCarrier))
	mux.HandleFunc("POST /api/carriers/{id}/work/quote", s.signedIn(s.quoteCarrierWork))
	s.addCrew(mux)
	s.addLands(mux)
}

func (s *server) lines(w http.ResponseWriter, r *http.Request, me account.Me) {
	list, err := s.game.Lines(r.Context(), me.Company.ID)
	v := map[string]any{"lines": list}
	if closed := s.game.ClosedLines(); len(closed) > 0 {
		v["closedLines"] = closed
	}
	reply(w, r, v, err)
}

// traffic tells what moves on a line in some time, and how busy its stops will be.
func (s *server) traffic(w http.ResponseWriter, r *http.Request, me account.Me) {
	at := func(name string) time.Time {
		n, _ := strconv.ParseInt(r.URL.Query().Get(name), 10, 64)
		return time.UnixMilli(n)
	}
	v, err := s.game.Traffic(r.Context(), me.Company.ID, r.PathValue("id"), at("from"), at("to"))
	reply(w, r, v, err)
}

// riverMap tells how deep the water of a line is, and nothing for a line without any.
func (s *server) riverMap(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.RiverMap(r.Context(), me.Company.ID, r.PathValue("id"))
	reply(w, r, v, err)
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

// carrierAds are those for used trains, planes and boats, the same for everybody.
func (s *server) carrierAds(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.CarrierAds(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) checkCarrierAd(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.CheckCarrierAd(r.Context(), me.Company.ID, id, in.Price, in.Key)
		reply(w, r, v, err)
	}
}

func (s *server) offerForCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Offer *sim.Money `json:"offer"` // null only begins the talk
		Key   string     `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.OfferForCarrier(r.Context(), me.Company.ID, id, in.Offer, in.Key)
		reply(w, r, v, err)
	}
}

func (s *server) buyUsedCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the seller wants from this company
		Name  string    `json:"name"`  // can be empty
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.BuyUsedCarrier(r.Context(), me.Company.ID, id, in.Price, in.Name, in.Key)
		reply(w, r, created{id}, err)
	}
}

// wagonOrder is what somebody wants to buy or to sell.
type wagonOrder struct {
	Kind  sim.WagonKind `json:"kind"`
	Stop  string        `json:"stop"`
	Count int           `json:"count"`
}

func (s *server) buyWagons(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		wagonOrder
		Price sim.Money `json:"price"` // of all of them together
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.BuyWagons(r.Context(), me.Company.ID, r.PathValue("line"), in.Kind, in.Stop, in.Count, in.Price, in.Key))
	}
}

func (s *server) sellWagons(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		wagonOrder
		Price sim.Money `json:"price"` // that the dealer pays for them
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SellWagons(r.Context(), me.Company.ID, r.PathValue("line"), in.Kind, in.Stop, in.Count, in.Price, in.Key))
	}
}

func (s *server) quoteWagonSale(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in wagonOrder
	if read(w, r, &in) {
		price, err := s.game.QuoteWagonSale(r.Context(), me.Company.ID, r.PathValue("line"), in.Kind, in.Stop, in.Count)
		reply(w, r, struct {
			Price sim.Money `json:"price"`
		}{price}, err)
	}
}

// carrierFinds are the old trains, planes and boats that a company has heard of, or is restoring.
func (s *server) carrierFinds(w http.ResponseWriter, r *http.Request, me account.Me) {
	v, err := s.game.CarrierFinds(r.Context(), me.Company.ID)
	reply(w, r, v, err)
}

func (s *server) buyCarrierFind(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Price sim.Money `json:"price"` // that the player has seen
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.BuyCarrierFind(r.Context(), me.Company.ID, id, in.Price, in.Key)
		reply(w, r, v, err)
	}
}

// uncoverCarrierFind needs no key: the blanket is gone after the first time.
func (s *server) uncoverCarrierFind(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct{}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		v, err := s.game.UncoverCarrierFind(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) restoreCarrierFind(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Step  sim.BarnStep `json:"step"`
		Price sim.Money    `json:"price"` // that the player has seen
		Key   string       `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		v, err := s.game.RestoreCarrierFind(r.Context(), me.Company.ID, id, in.Step, in.Price, in.Key)
		reply(w, r, v, err)
	}
}

func (s *server) takeLineOrders(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Orders []int64   `json:"orders"`
		Hire   bool      `json:"hire"`
		Price  sim.Money `json:"price"` // of the hired trucks, 0 without
		Key    string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.TakeLineOrders(r.Context(), me.Company.ID, in.Orders, in.Hire, in.Price, in.Key))
	}
}

func (s *server) quoteTake(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Orders []int64 `json:"orders"`
		Hire   bool    `json:"hire"`
	}
	if read(w, r, &in) {
		v, err := s.game.QuoteTake(r.Context(), me.Company.ID, in.Orders, in.Hire)
		reply(w, r, v, err)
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

func (s *server) careOfCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		v, err := s.game.CareOfCarrier(r.Context(), me.Company.ID, id)
		reply(w, r, v, err)
	}
}

func (s *server) setCarrierCare(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Way   string    `json:"way"`
		Below int       `json:"below"`
		UpTo  sim.Money `json:"upTo"`
		Key   string    `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetCarrierCare(r.Context(), me.Company.ID, id, in.Way, in.Below, in.UpTo, in.Key))
	}
}

func (s *server) quoteCarrierWork(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Items []game.PartWish `json:"items"`
		Check bool            `json:"check"`
		Wash  bool            `json:"wash"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		v, err := s.game.QuoteCarrierWork(r.Context(), me.Company.ID, id, in.Items, in.Check, in.Wash)
		reply(w, r, v, err)
	}
}

func (s *server) workOnCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Items []game.PartWish `json:"items"`
		Check bool            `json:"check"`
		Wash  bool            `json:"wash"`
		Price sim.Money       `json:"price"`
		Key   string          `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.WorkOnCarrier(r.Context(), me.Company.ID, id, in.Items, in.Check, in.Wash, in.Price, in.Key))
	}
}

func (s *server) carrierDealer(w http.ResponseWriter, r *http.Request, me account.Me) {
	d, err := s.game.CarrierDealerFor(r.Context(), me.Company.ID)
	reply(w, r, d, err)
}

func (s *server) acquireCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.CarrierPurchase
		Price sim.Money `json:"price"` // that is due at once
		Key   string    `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		id, err := s.game.AcquireCarrier(r.Context(), me.Company.ID, in.CarrierPurchase, in.Price, in.Key)
		reply(w, r, created{id}, err)
	}
}

// payCarrierOff pays what is left for a carrier that was half paid, or only the payments that are late.
func (s *server) payCarrierOff(onlyMissed bool) func(http.ResponseWriter, *http.Request, account.Me) {
	return func(w http.ResponseWriter, r *http.Request, me account.Me) {
		var in struct {
			Price sim.Money `json:"price"` // that the player has seen
			Key   string    `json:"key"`
		}
		if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
			reply(w, r, struct{}{}, s.game.PayCarrierOff(r.Context(), me.Company.ID, id, onlyMissed, in.Price, in.Key))
		}
	}
}

func (s *server) sellCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	s.leaveCarrier(w, r, me, s.game.SellCarrier)
}

func (s *server) returnCarrier(w http.ResponseWriter, r *http.Request, me account.Me) {
	s.leaveCarrier(w, r, me, s.game.ReturnCarrier)
}

func (s *server) leaveCarrier(w http.ResponseWriter, r *http.Request, me account.Me, leave func(ctx context.Context, companyID, carrierID int64, key string) error) {
	var in struct {
		Key string `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, leave(r.Context(), me.Company.ID, id, in.Key))
	}
}
