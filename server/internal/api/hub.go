package api

import "sync"

// hub tells live connections which trucks changed. It passes only ids: each
// connection reads the current state itself, so it can never send an older
// state after a newer one, and a slow connection just merges its updates.
type hub struct {
	mu   sync.Mutex
	subs map[*subscriber]struct{}
}

type subscriber struct {
	mu      sync.Mutex
	pending map[int64]struct{}
	signal  chan struct{}
}

func newHub() *hub { return &hub{subs: map[*subscriber]struct{}{}} }

func (h *hub) subscribe() *subscriber {
	s := &subscriber{pending: map[int64]struct{}{}, signal: make(chan struct{}, 1)}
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

func (h *hub) changed(truckID int64) {
	h.mu.Lock()
	defer h.mu.Unlock()
	for s := range h.subs {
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
