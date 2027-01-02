// Package api serves the game to browsers over HTTP and WebSocket.
package api

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"path/filepath"
	"regexp"
	"strconv"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/push"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

type Config struct {
	WebDir     string // built web client, empty during development
	TilesDir   string // holds region.pmtiles
	TrustProxy bool   // a proxy in front sets X-Forwarded-For and -Proto

	Admin *admin.Admin  // nil if there is no panel
	Push  *push.Service // nil if there are no notifications
}

type server struct {
	game     *game.Game
	accounts *account.Accounts
	hub      *hub
	cfg      Config

	stopList stopList
}

// New returns the handler for the whole site. It takes over g.OnTruckChange
// and g.OnNextChange, so call it before g.Run.
func New(g *game.Game, accounts *account.Accounts, cfg Config) http.Handler {
	s := &server{game: g, accounts: accounts, hub: newHub(), cfg: cfg}
	g.OnTruckChange, g.OnNextChange = s.hub.changed, s.hub.changedFor

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok\n")) })
	mux.HandleFunc("GET /api/world", s.world)
	mux.HandleFunc("POST /api/signup", s.signUp)
	mux.HandleFunc("POST /api/signin", s.signIn)
	mux.HandleFunc("POST /api/signout", s.signOut)
	mux.HandleFunc("POST /api/recovery", s.recover)
	mux.HandleFunc("POST /api/recovery-code", s.signedIn(s.renewCode))
	mux.HandleFunc("GET /api/me", s.signedIn(s.me))
	mux.HandleFunc("GET /api/routes/{id}", s.signedIn(s.route))
	mux.HandleFunc("POST /api/quotes", s.signedIn(s.quote))
	mux.HandleFunc("GET /api/trips", s.signedIn(s.trips))
	mux.HandleFunc("GET /api/trips/{id}", s.signedIn(s.trip))
	mux.HandleFunc("GET /api/records", s.signedIn(s.records))
	mux.HandleFunc("GET /api/stops", s.signedIn(s.stops))
	mux.HandleFunc("GET /api/films", s.signedIn(s.films))
	mux.HandleFunc("GET /api/films/{season}", s.signedIn(s.film))
	mux.HandleFunc("POST /api/trips", s.signedIn(s.dispatch))
	mux.HandleFunc("POST /api/bookings", s.signedIn(s.book))
	mux.HandleFunc("POST /api/bookings/cancel", s.signedIn(s.cancelBooking))
	mux.HandleFunc("DELETE /api/bookings/{truckId}", s.signedIn(s.cancelBookings)) // from before version 0.9.0
	mux.HandleFunc("POST /api/bookings/rest", s.signedIn(s.setRest))
	mux.HandleFunc("GET /api/trucks/{id}/draft", s.signedIn(s.draft))
	mux.HandleFunc("PUT /api/trucks/{id}/draft", s.signedIn(s.saveDraft))
	mux.HandleFunc("POST /api/trucks/{id}/draft/book", s.signedIn(s.bookDraft))
	mux.HandleFunc("POST /api/drafts/compare", s.signedIn(s.compareDrafts))
	mux.HandleFunc("GET /api/fuel", s.signedIn(s.fuel))
	mux.HandleFunc("GET /api/closures", s.signedIn(s.closures))
	mux.HandleFunc("GET /api/trucks/{id}/fuel", s.signedIn(s.fuelOf))
	mux.HandleFunc("POST /api/trucks/{id}/fuel", s.signedIn(s.setFuel))
	mux.HandleFunc("GET /api/market", s.signedIn(s.market))
	mux.HandleFunc("GET /api/outside", s.signedIn(s.outside))
	mux.HandleFunc("GET /api/borders", s.signedIn(s.borders))
	mux.HandleFunc("GET /api/notebook", s.signedIn(s.notebook))
	mux.HandleFunc("GET /api/finance", s.signedIn(s.finance))
	mux.HandleFunc("GET /api/goals", s.signedIn(s.goals))
	mux.HandleFunc("GET /api/letters", s.signedIn(s.letters))
	mux.HandleFunc("GET /api/postcards", s.signedIn(s.postcards))
	mux.HandleFunc("GET /api/road-map", s.signedIn(s.roadMap))
	mux.HandleFunc("GET /api/great-roads", s.signedIn(s.greatRoads))
	mux.HandleFunc("GET /api/album", s.signedIn(s.album))
	mux.HandleFunc("POST /api/album", s.signedIn(s.stick))
	mux.HandleFunc("POST /api/letters/{id}/read", s.signedIn(s.readLetter))
	mux.HandleFunc("GET /api/live", s.signedIn(s.live))
	mux.HandleFunc("GET /api/news", s.signedIn(s.news))
	mux.HandleFunc("POST /api/here", s.signedIn(s.here))
	mux.HandleFunc("DELETE /api/away/{until}", s.signedIn(s.putAway))
	s.addFleet(mux)
	s.addDispatcher(mux)
	s.addYards(mux)
	s.addLines(mux)
	s.addCar(mux)
	s.addHome(mux)
	s.addMessages(mux)
	s.addCB(mux)
	s.addPush(mux, g)
	// Also without the slash, where the redirect would show that there is a panel.
	mux.Handle("/api/admin", s.adminSite())
	mux.Handle("/api/admin/", s.adminSite())
	mux.HandleFunc("/api/", http.NotFound)
	mux.HandleFunc("GET /tiles/region.pmtiles", func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(cfg.TilesDir, "region.pmtiles")) // answers range requests
	})
	if cfg.WebDir != "" {
		mux.Handle("/", webClient(cfg.WebDir))
	}
	// Other websites must not act in the name of a signed-in player.
	return http.NewCrossOriginProtection().Handler(mux)
}

func (s *server) world(w http.ResponseWriter, r *http.Request) {
	v, err := s.game.World(r.Context())
	reply(w, r, v, err)
}

func (s *server) route(w http.ResponseWriter, r *http.Request, _ account.Me) {
	id := r.PathValue("id")
	if !uuid.MatchString(id) {
		reply(w, r, nil, game.ErrNotFound) // as for a road that does not exist
		return
	}
	points, err := s.game.RoutePoints(r.Context(), id)
	if err == nil {
		// An id never leads to another line, so a browser needs it only once.
		w.Header().Set("Cache-Control", "private, max-age=31536000, immutable")
	}
	reply(w, r, points, err)
}

func (s *server) trips(w http.ResponseWriter, r *http.Request, me account.Me) {
	trips, err := s.game.FinishedTrips(r.Context(), me.Company.ID)
	reply(w, r, trips, err)
}

func (s *server) trip(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		report, err := s.game.TripReport(r.Context(), me.Company.ID, id)
		reply(w, r, report, err)
	}
}

func (s *server) quote(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in game.Order
	if !read(w, r, &in) {
		return
	}
	q, err := s.game.Quote(r.Context(), me.Company.ID, in)
	reply(w, r, q, err)
}

func (s *server) market(w http.ResponseWriter, r *http.Request, me account.Me) {
	offers, err := s.game.Market(r.Context(), me.Company.ID)
	reply(w, r, offers, err)
}

func (s *server) notebook(w http.ResponseWriter, r *http.Request, me account.Me) {
	notes, err := s.game.Notebook(r.Context(), me.Company.ID)
	reply(w, r, notes, err)
}

func (s *server) finance(w http.ResponseWriter, r *http.Request, me account.Me) {
	f, err := s.game.Finance(r.Context(), me.Company.ID)
	reply(w, r, f, err)
}

func (s *server) goals(w http.ResponseWriter, r *http.Request, me account.Me) {
	goals, err := s.game.Goals(r.Context(), me.Company.ID)
	reply(w, r, goals, err)
}

func (s *server) greatRoads(w http.ResponseWriter, r *http.Request, me account.Me) {
	roads, err := s.game.GreatRoads(r.Context(), me.Company.ID)
	reply(w, r, roads, err)
}

func (s *server) album(w http.ResponseWriter, r *http.Request, me account.Me) {
	stickers, err := s.game.Album(r.Context(), me.Company.ID)
	reply(w, r, stickers, err)
}

func (s *server) stick(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Sticker string `json:"sticker"`
		TruckID int64  `json:"truckId"`
		ByCar   bool   `json:"byCar"` // on a ride with the own small car
	}
	if !read(w, r, &in) {
		return
	}
	var isNew bool
	var err error
	if in.ByCar {
		isNew, err = s.game.StickFromCar(r.Context(), me.Company.ID, in.Sticker)
	} else {
		isNew, err = s.game.Stick(r.Context(), me.Company.ID, in.Sticker, in.TruckID)
	}
	reply(w, r, struct {
		IsNew bool `json:"isNew"`
	}{isNew}, err)
}

func (s *server) roadMap(w http.ResponseWriter, r *http.Request, me account.Me) {
	roads, err := s.game.RoadMap(r.Context(), me.Company.ID)
	reply(w, r, roads, err)
}

func (s *server) postcards(w http.ResponseWriter, r *http.Request, me account.Me) {
	cards, err := s.game.Postcards(r.Context(), me.Company.ID)
	reply(w, r, cards, err)
}

func (s *server) letters(w http.ResponseWriter, r *http.Request, me account.Me) {
	letters, err := s.game.Letters(r.Context(), me.Company.ID)
	reply(w, r, letters, err)
}

func (s *server) readLetter(w http.ResponseWriter, r *http.Request, me account.Me) {
	err := s.game.ReadLetter(r.Context(), me.Company.ID, r.PathValue("id"))
	if err == nil {
		s.hub.changedFor(me.Company.ID, noTruck) // other devices show the number, too
	}
	reply(w, r, struct{}{}, err)
}

var uuid = regexp.MustCompile(`^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$`)

func (s *server) dispatch(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		game.Order
		Key string `json:"key"`
	}
	if !read(w, r, &in) || !validKey(w, in.Key) {
		return
	}
	err := s.game.Dispatch(r.Context(), me.Company.ID, in.Order, in.Key)
	reply(w, r, struct{}{}, err)
}

func (s *server) book(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		TruckID   int64  `json:"truckId"`
		FreightID int64  `json:"freightId"`
		Start     string `json:"start"` // see game.Order
		TrailerID int64  `json:"trailerId"`
		Fetch     int64  `json:"fetch"`
		Key       string `json:"key"`

		Fuel    *game.FuelChoice `json:"fuel"`
		Service *bool            `json:"service"`
	}
	if !read(w, r, &in) || !validKey(w, in.Key) {
		return
	}
	err := s.game.BookAsSeen(r.Context(), me.Company.ID, game.Order{TruckID: in.TruckID, FreightID: in.FreightID, Start: in.Start, TrailerID: in.TrailerID, Fetch: in.Fetch, Fuel: in.Fuel, Service: in.Service}, in.Key)
	reply(w, r, struct{}{}, err)
}

// fuelOf says where a vehicle can fill up with a next load.
func (s *server) fuelOf(w http.ResponseWriter, r *http.Request, me account.Me) {
	freight, err := strconv.ParseInt(r.URL.Query().Get("freightId"), 10, 64)
	if err != nil {
		http.NotFound(w, r)
		return
	}
	if id, ok := pathID(w, r, "id"); ok {
		fuel, err := s.game.FuelOf(r.Context(), me.Company.ID, id, freight)
		reply(w, r, map[string]*game.FuelQuote{"fuel": fuel}, err)
	}
}

// setFuel changes where a vehicle fills up with a next load.
func (s *server) setFuel(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		FreightID int64            `json:"freightId"`
		Fuel      *game.FuelChoice `json:"fuel"` // null lets the plan decide
		Key       string           `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetFuel(r.Context(), me.Company.ID, id, in.FreightID, in.Fuel, in.Key))
	}
}

// fuel returns the prices of today. The page asks again when they end.
func (s *server) fuel(w http.ResponseWriter, r *http.Request, _ account.Me) {
	reply(w, r, s.game.FuelToday(), nil)
}

func (s *server) cancelBooking(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		TruckID   int64     `json:"truckId"`
		FreightID int64     `json:"freightId"`
		Step      string    `json:"step"` // instead of the load, also for an empty drive
		Fee       sim.Money `json:"fee"`  // that the player has seen
	}
	if !read(w, r, &in) {
		return
	}
	if in.Step != "" {
		reply(w, r, struct{}{}, s.game.CancelStep(r.Context(), me.Company.ID, in.TruckID, in.Step, in.Fee))
		return
	}
	reply(w, r, struct{}{}, s.game.Cancel(r.Context(), me.Company.ID, in.TruckID, in.FreightID, in.Fee))
}

func (s *server) cancelBookings(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "truckId"); ok {
		reply(w, r, struct{}{}, s.game.CancelAll(r.Context(), me.Company.ID, id))
	}
}

type liveMessage struct {
	Now           int64            `json:"now"`
	Balance       sim.Money        `json:"balance"`       // of the player's own company
	UnreadLetters int              `json:"unreadLetters"` // the same
	Trucks        []game.TruckView `json:"trucks"`        // empty if only something else has changed
	Gone          []int64          `json:"gone"`          // vehicles of any company that were sold or given back

	Troubles []game.TroubleView `json:"troubles"` // on the roads now, always all of them
	Messages game.MessageCount  `json:"messages"` // of the player's drivers
	Trailers []game.TrailerView `json:"trailers"` // of the player's own company, always all of them

	Closures int64        `json:"closures"` // changes when a stop has closed or was opened. The page asks for the list then.
	Radio    []game.Heard `json:"radio"`    // only what the player's own company has heard, always all of it

	Yards   []game.YardView `json:"yards"`   // of the player's own company, always all of them
	YardMap int64           `json:"yardMap"` // changes with the yards of everybody. The page asks for the list then.

	ServiceTrucks []game.ServiceTruckView `json:"serviceTrucks"` // all own ones, and those of others that are on the road
	Calls         []game.CallView         `json:"calls"`         // of strangers, only those of the player's own company

	// Lines changes with the own trains and their orders, and the page asks for them then. It is not there without trains.
	Lines *int64 `json:"lines,omitempty"`
	Car   int64  `json:"carNews,omitempty"` // changes with the small car of the owner. The page asks for it then.

	CB int64 `json:"cb"` // changes when another company has said something on the CB radio that an own vehicle can hear
}

// live sends all trucks once, then each truck again whenever it changes. It
// ends when the session does.
func (s *server) live(w http.ResponseWriter, r *http.Request, me account.Me) {
	conn, err := websocket.Accept(w, r, nil) // same origin only
	if err != nil {
		return
	}
	defer conn.CloseNow()
	ctx := conn.CloseRead(r.Context())

	sub := s.hub.subscribe(me.Company.ID) // before the first read, so no change is missed
	defer s.hub.unsubscribe(sub)
	ping := time.NewTicker(30 * time.Second)
	defer ping.Stop()

	var ids []int64 // none means all
	for {
		if err := s.sendTrucks(ctx, conn, me.Company.ID, ids); err != nil {
			if ctx.Err() == nil {
				slog.Warn("live connection", "error", err)
			}
			return
		}
		for ids = nil; ids == nil; {
			select {
			case <-ctx.Done():
				return
			case <-sub.ended:
				return
			case <-sub.signal:
				ids = sub.take()
			case <-ping.C:
				if err := pingWithin(ctx, conn, 10*time.Second); err != nil {
					return
				}
				if _, _, _, err := s.session(r); errors.Is(err, account.ErrNoSession) {
					return
				}
			}
		}
	}
}

func (s *server) sendTrucks(ctx context.Context, conn *websocket.Conn, companyID int64, ids []int64) error {
	ctx, cancel := context.WithTimeout(ctx, 10*time.Second)
	defer cancel()
	trucks, err := s.game.Trucks(ctx, companyID, ids...)
	if err != nil {
		return err
	}
	balance, trailers, err := s.game.BalanceAndTrailers(ctx, companyID)
	if err != nil {
		return err
	}
	unread, err := s.game.UnreadLetters(ctx, companyID)
	if err != nil {
		return err
	}
	messages, err := s.game.CountMessages(ctx, companyID)
	if err != nil {
		return err
	}
	radio, err := s.game.Radio(ctx, companyID)
	if err != nil {
		return err
	}
	yards, err := s.game.Yards(ctx, companyID)
	if err != nil {
		return err
	}
	yardMap, err := s.game.YardNews(ctx)
	if err != nil {
		return err
	}
	serviceTrucks, err := s.game.ServiceTrucks(ctx, companyID)
	if err != nil {
		return err
	}
	calls, err := s.game.Calls(ctx, companyID)
	if err != nil {
		return err
	}
	cb, err := s.game.CBNews(ctx, companyID)
	if err != nil {
		return err
	}
	return wsjson.Write(ctx, conn, liveMessage{Now: s.game.Now().UnixMilli(), Balance: balance, UnreadLetters: unread, Trucks: trucks, Gone: goneOf(ids, trucks),
		Troubles: s.game.Trouble(), Messages: messages, Trailers: trailers, Closures: s.game.ClosureNews(), Radio: radio, Yards: yards, YardMap: yardMap, ServiceTrucks: serviceTrucks, Calls: calls, Lines: s.game.LineNews(companyID), Car: s.game.CarNews(companyID), CB: cb})
}

func pingWithin(ctx context.Context, conn *websocket.Conn, d time.Duration) error {
	ctx, cancel := context.WithTimeout(ctx, d)
	defer cancel()
	return conn.Ping(ctx)
}

func pathID(w http.ResponseWriter, r *http.Request, name string) (int64, bool) {
	id, err := strconv.ParseInt(r.PathValue(name), 10, 64)
	if err != nil {
		http.NotFound(w, r)
	}
	return id, err == nil
}

func validKey(w http.ResponseWriter, key string) bool {
	ok := uuid.MatchString(key)
	if !ok {
		problem(w, http.StatusBadRequest, "key must be a lowercase UUID")
	}
	return ok
}

func read(w http.ResponseWriter, r *http.Request, into any) bool {
	body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 64<<10))
	d := json.NewDecoder(bytes.NewReader(body))
	d.DisallowUnknownFields()
	// No page sends the character with the number 0, and the database has no place for it.
	if err != nil || bytes.Contains(body, []byte(`\u0000`)) || d.Decode(into) != nil {
		problem(w, http.StatusBadRequest, "invalid request body")
		return false
	}
	return true
}

// statusOf lists the errors that players may see as they are.
var statusOf = []struct {
	err    error
	status int
}{
	{account.ErrNoSession, http.StatusUnauthorized},
	{account.ErrLogin, http.StatusForbidden},
	{account.ErrPassword, http.StatusForbidden},
	{account.ErrRecovery, http.StatusForbidden},
	{account.ErrTooMany, http.StatusTooManyRequests},
	{account.ErrUsernameTaken, http.StatusConflict},
	{admin.ErrKeyUsed, http.StatusConflict},
	{game.ErrLastOffer, http.StatusConflict},
	{game.ErrEventRuns, http.StatusConflict},
	{game.ErrBorderOpen, http.StatusConflict},
	{game.ErrBorderRuns, http.StatusConflict},
	{game.ErrBorderNoMap, http.StatusConflict},
	{game.ErrNoBorder, http.StatusNotFound},
	{game.ErrEventEnded, http.StatusConflict},
	{game.ErrCompanyNameTaken, http.StatusConflict},
	{game.ErrNotFound, http.StatusNotFound},
	{game.ErrBusy, http.StatusConflict},
	{game.ErrSameCity, http.StatusConflict},
	{game.ErrWrongType, http.StatusConflict},
	{game.ErrKeyUsed, http.StatusConflict},
	{game.ErrFreightGone, http.StatusConflict},
	{game.ErrFreightElsewhere, http.StatusConflict},
	{game.ErrNoMoney, http.StatusConflict},
	{game.ErrNotOnTrip, http.StatusConflict},
	{game.ErrNextBooked, http.StatusConflict},
	{game.ErrManySteps, http.StatusConflict},
	{game.ErrHasPlan, http.StatusConflict},
	{game.ErrOtherDraft, http.StatusConflict},
	{game.ErrEmptyDraft, http.StatusConflict},
	{game.ErrNoNext, http.StatusConflict},
	{game.ErrNoBooking, http.StatusConflict},
	{game.ErrFee, http.StatusConflict},
	{game.ErrAnswered, http.StatusConflict},
	{game.ErrTooLate, http.StatusConflict},
	{game.ErrCBTooSoon, http.StatusConflict},
	{game.ErrCBNotTrue, http.StatusConflict},
	{game.ErrHasDispatcher, http.StatusConflict},
	{game.ErrNoDispatcher, http.StatusConflict},
	{game.ErrTooExpensive, http.StatusConflict},
	{game.ErrInherited, http.StatusConflict},
	{game.ErrLeased, http.StatusConflict},
	{game.ErrNotLeased, http.StatusConflict},
	{game.ErrLeaves, http.StatusConflict},
	{game.ErrNoDriver, http.StatusConflict},
	{game.ErrDriverBusy, http.StatusConflict},
	{game.ErrDriverStays, http.StatusConflict},
	{game.ErrManyDrivers, http.StatusConflict},
	{game.ErrStillWaiting, http.StatusConflict},
	{game.ErrTrailerLeaves, http.StatusConflict},
	{game.ErrWrongTrailer, http.StatusConflict},
	{game.ErrTrailerBusy, http.StatusConflict},
	{game.ErrTrailerAway, http.StatusConflict},
	{game.ErrTrailerOfTruck, http.StatusConflict},
	{game.ErrApplicant, http.StatusConflict},
	{game.ErrPlotTaken, http.StatusConflict},
	{game.ErrSiteThere, http.StatusConflict},
	{game.ErrWorkersBusy, http.StatusConflict},
	{game.ErrHighest, http.StatusConflict},
	{game.ErrSmallYard, http.StatusConflict},
	{game.ErrOnlySome, http.StatusConflict},
	{game.ErrNoSite, http.StatusConflict},
	{game.ErrNoBuilding, http.StatusConflict},
	{game.ErrStopFirst, http.StatusConflict},
	{game.ErrLargestYard, http.StatusConflict},
	{game.ErrYardGrows, http.StatusConflict},
	{game.ErrHasYard, http.StatusConflict},
	{game.ErrNeverThere, http.StatusConflict},
	{game.ErrYardAtHome, http.StatusConflict},
	{game.ErrOtherPrice, http.StatusConflict},
	{game.ErrPrivateMoney, http.StatusConflict},
	{game.ErrNoStation, http.StatusConflict},
	{game.ErrFuelComes, http.StatusConflict},
	{game.ErrNoDesk, http.StatusConflict},
	{game.ErrSiteTaken, http.StatusConflict},
	{game.ErrNoLand, http.StatusConflict},
	{game.ErrHasCar, http.StatusConflict},
	{game.ErrNoCar, http.StatusConflict},
	{game.ErrCarDrives, http.StatusConflict},
	{game.ErrCarStands, http.StatusConflict},
	{game.ErrCarTurned, http.StatusConflict},
	{game.ErrCarAtSea, http.StatusConflict},
	{game.ErrCarQuotes, http.StatusTooManyRequests},
	{game.ErrCarQuoteOld, http.StatusConflict},
	{game.ErrCarGone, http.StatusConflict},
	{game.ErrCarJobGone, http.StatusConflict},
	{game.ErrHasCarJob, http.StatusConflict},
	{game.ErrHasLand, http.StatusConflict},
	{game.ErrSmallLand, http.StatusConflict},
	{game.ErrOnlySomeHere, http.StatusConflict},
	{game.ErrLargestLand, http.StatusConflict},
	{game.ErrLandGrows, http.StatusConflict},
	{game.ErrWorksBusy, http.StatusConflict},
	{game.ErrCraneBusy, http.StatusConflict},
	{game.ErrNoStore, http.StatusConflict},
	{game.ErrEnergyComes, http.StatusConflict},
	{game.ErrSameSite, http.StatusConflict},
	{game.ErrServiceBusy, http.StatusConflict},
	{game.ErrServiceGone, http.StatusConflict},
	{game.ErrServiceTired, http.StatusConflict},
	{game.ErrPlateTaken, http.StatusConflict},
	{game.ErrTrailerHere, http.StatusConflict},
	{game.ErrOtherStop, http.StatusConflict},
	{game.ErrPartGone, http.StatusConflict},
	{game.ErrAdGone, http.StatusConflict},
	{game.ErrTalkOver, http.StatusConflict},
	{game.ErrFindGone, http.StatusConflict},
	{game.ErrNotHere, http.StatusConflict},
	{game.ErrCovered, http.StatusConflict},
	{game.ErrStepDone, http.StatusConflict},
	{game.ErrMechanics, http.StatusConflict},
	{game.ErrNoWorkshop, http.StatusConflict},
	{game.ErrInMuseum, http.StatusConflict},
	{game.ErrNoMuseum, http.StatusConflict},
	{game.ErrAllCare, http.StatusConflict},
	{game.ErrWaits, http.StatusConflict},
	{game.ErrStopsSoon, http.StatusConflict},
	{game.ErrSightClosed, http.StatusConflict},
	{game.ErrNotDriving, http.StatusConflict},
	{game.ErrSightForVans, http.StatusConflict},
	{game.ErrNoDogHere, http.StatusConflict},
	{game.ErrPaused, http.StatusConflict},
	{game.ErrNotPaused, http.StatusConflict},
	{game.ErrNoCityNear, http.StatusServiceUnavailable},
	{game.ErrBadPlate, http.StatusUnprocessableEntity},
	{game.ErrCallGone, http.StatusConflict},
	{game.ErrOrderGone, http.StatusConflict},
	{game.ErrOrderOver, http.StatusConflict},
	{game.ErrLoadsMove, http.StatusConflict},
	{game.ErrLoadNotHere, http.StatusConflict},
	{game.ErrCarrierBusy, http.StatusConflict},
	{game.ErrLineFull, http.StatusConflict},
	{game.ErrDeparted, http.StatusConflict},
	{game.ErrNoQuestion, http.StatusConflict},
	{game.ErrCrewOnTrip, http.StatusConflict},
	{game.ErrCrewAway, http.StatusConflict},
	{game.ErrManyCrew, http.StatusConflict},
	{game.ErrCrewWaiting, http.StatusConflict},
	{game.ErrPupil, http.StatusConflict},
	{game.ErrNotForSeat, http.StatusConflict},
	{game.ErrStaysTruck, http.StatusConflict},
	{game.ErrSignTaken, http.StatusConflict},
	{game.ErrCarrierLeased, http.StatusConflict},
	{game.ErrNoDebt, http.StatusConflict},
	{game.ErrCarrierNotLeased, http.StatusConflict},
	{game.ErrBadSign, http.StatusUnprocessableEntity},
	{game.ErrNoSpot, http.StatusConflict},
	{game.ErrBorder, http.StatusUnprocessableEntity}, // before ErrNotOpen, which is in it
	{game.ErrBorderHere, http.StatusUnprocessableEntity},
	{game.ErrNotOpen, http.StatusUnprocessableEntity}, // before ErrNoRoute, which is in it
	{game.ErrNotOpenHere, http.StatusUnprocessableEntity},
	{routing.ErrNoRoute, http.StatusUnprocessableEntity},
	{routing.ErrUnavailable, http.StatusServiceUnavailable},
}

func reply(w http.ResponseWriter, r *http.Request, v any, err error) {
	if err != nil {
		if errors.Is(err, routing.ErrNoRoute) || errors.Is(err, routing.ErrUnavailable) {
			slog.Warn("routing", "path", r.URL.Path, "error", err)
		}
		if invalid, ok := errors.AsType[game.Invalid](err); ok {
			problem(w, http.StatusUnprocessableEntity, invalid.Error())
			return
		}
		if no, ok := errors.AsType[game.CannotShow](err); ok {
			problem(w, http.StatusConflict, no.Error())
			return
		}
		if no, ok := errors.AsType[game.CannotStop](err); ok {
			problem(w, http.StatusConflict, no.Error())
			return
		}
		if missing, ok := errors.AsType[game.NoTrailer](err); ok {
			conflict(w, missing, "noTrailer", missing)
			return
		}
		if fails, ok := errors.AsType[game.DraftFails](err); ok {
			conflict(w, fails, "draft", fails.Draft)
			return
		}
		if errors.Is(err, game.ErrNewPlan) { // the page asks for the new one by itself
			text := game.ErrNewPlan
			if more, ok := errors.AsType[game.NewPlan](err); ok {
				text = more
			}
			conflict(w, text, "newPlan", true)
			return
		}
		if locked, ok := errors.AsType[account.Locked](err); ok {
			problem(w, http.StatusForbidden, locked.Error())
			return
		}
		for _, known := range statusOf {
			if errors.Is(err, known.err) {
				problem(w, known.status, known.err.Error())
				return
			}
		}
		if r.Context().Err() == nil {
			slog.Error("request failed", "path", r.URL.Path, "error", err)
		}
		problem(w, http.StatusInternalServerError, "something went wrong on the server")
		return
	}
	w.Header().Set("Content-Type", "application/json")
	json.NewEncoder(w).Encode(v)
}

// conflict also tells the page more about a refusal than the sentence for the player.
func conflict(w http.ResponseWriter, err error, name string, more any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusConflict)
	json.NewEncoder(w).Encode(map[string]any{"error": err.Error(), name: more})
}

func problem(w http.ResponseWriter, status int, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	json.NewEncoder(w).Encode(map[string]string{"error": message})
}
