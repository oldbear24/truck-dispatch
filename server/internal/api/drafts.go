package api

import (
	"net/http"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// draft returns the plan that a player thinks about for a truck, as it looks now.
func (s *server) draft(w http.ResponseWriter, r *http.Request, me account.Me) {
	if id, ok := pathID(w, r, "id"); ok {
		draft, err := s.game.Draft(r.Context(), me.Company.ID, id)
		reply(w, r, draft, err)
	}
}

func (s *server) saveDraft(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Version int              `json:"version"` // that the player has seen
		Steps   []game.DraftStep `json:"steps"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) {
		draft, err := s.game.SaveDraft(r.Context(), me.Company.ID, id, in.Version, in.Steps)
		reply(w, r, draft, err)
	}
}

// bookDraft books all of it or nothing. If something has changed, the answer has the draft as it
// is now.
func (s *server) bookDraft(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Version int         `json:"version"`
		Incomes []sim.Money `json:"incomes"` // that the player has seen, for each step, 0 for a drive or a rest
		Key     string      `json:"key"`
	}
	if id, ok := pathID(w, r, "id"); ok && read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.BookDraft(r.Context(), me.Company.ID, id, in.Version, in.Incomes, in.Key))
	}
}

// compareDrafts works out several drafts, for one truck or for more, and stores nothing.
func (s *server) compareDrafts(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		Drafts []game.DraftOf `json:"drafts"`
	}
	if read(w, r, &in) {
		drafts, err := s.game.CompareDrafts(r.Context(), me.Company.ID, in.Drafts)
		reply(w, r, map[string][]game.DraftView{"drafts": drafts}, err)
	}
}

// setRest changes until when a driver rests before a step that is booked.
func (s *server) setRest(w http.ResponseWriter, r *http.Request, me account.Me) {
	var in struct {
		TruckID int64  `json:"truckId"`
		Step    string `json:"step"`
		Until   *int64 `json:"until"` // null takes the rest away
		Key     string `json:"key"`
	}
	if read(w, r, &in) && validKey(w, in.Key) {
		reply(w, r, struct{}{}, s.game.SetRest(r.Context(), me.Company.ID, in.TruckID, in.Step, in.Until, in.Key))
	}
}
