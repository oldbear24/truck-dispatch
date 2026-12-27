package api

import "sync"

// hub tells live connections which trucks changed. It passes only ids: each
// connection reads the current state itself, so it can never send an older
// state after a newer one, and a slow connection just merges its updates.
type hub struct {
	mu   sync.Mutex
	subs map[*subscriber]struct{}
}

// noTruck stands for a change of something else in the live data of a company.
const noTruck = 0

type subscriber struct {
	companyID int64
	mu        sync.Mutex
	pending   map[int64]struct{}
	signal    chan struct{}
	ended     chan struct{} // closed by end
}

func newHub() *hub { return &hub{subs: map[*subscriber]struct{}{}} }

func (h *hub) subscribe(companyID int64) *subscriber {
	s := &subscriber{companyID: companyID, pending: map[int64]struct{}{}, signal: make(chan struct{}, 1), ended: make(chan struct{})}
	h.mu.Lock()
	defer h.mu.Unlock()
	h.subs[s] = struct{}{}
	return s
}

func (h *hub) unsubscribe(s *subscriber) {
	h.mu.Lock()
	defer h.mu.Unlock()
	delete(h.subs, s)
}

// end closes the live connections of a company, after its player's sessions have
// ended.
func (h *hub) end(companyID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs {
		if s.companyID == companyID {
			delete(h.subs, s)
			close(s.ended)
		}
	}
}

// changed tells everyone about a truck.
func (h *hub) changed(truckID int64) { h.changedFor(0, truckID) }

// changedFor tells only one company about its truck, or everyone if the
// company is 0. The others would see no difference, but learn that there is one.
func (h *hub) changedFor(companyID, truckID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs {
		if companyID != 0 && s.companyID != companyID {
			continue
		}
		s.mu.Lock()
		s.pending[truckID] = struct{}{}
		s.mu.Unlock()
		select {
		case s.signal <- struct{}{}:
		default: // already signalled
		}
	}
}

// take returns the changed trucks and clears the list. It returns nil when
// nothing is pending.
func (s *subscriber) take() []int64 {
	s.mu.Lock()
	defer s.mu.Unlock()
	var ids []int64
	for id := range s.pending {
		ids = append(ids, id)
	}
	clear(s.pending)
	return ids
}
