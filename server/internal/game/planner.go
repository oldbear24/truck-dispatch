package game

import (
	"context"
	"sync"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// The route planner answers only a few questions at the same time. Players come first:
// as long as one of them waits, nothing that the server does in the background begins
// to ask. What has begun goes on, so a player waits for one road at most.

type backgroundKey struct{}

// inBackground marks work that can wait for players.
func inBackground(ctx context.Context) context.Context {
	return context.WithValue(ctx, backgroundKey{}, true)
}

// planner knows how many players wait for an answer. The zero value is ready to use.
type planner struct {
	mu      sync.Mutex
	players int
	free    chan struct{} // closed when the last of them has an answer. Nil without players.
}

// ask puts a question when it is its turn.
func (p *planner) ask(ctx context.Context, question func() (routing.Route, error)) (routing.Route, error) {
	if ctx.Value(backgroundKey{}) != nil {
		if err := p.wait(ctx); err != nil {
			return routing.Route{}, err
		}
		return question()
	}
	p.mu.Lock()
	if p.players++; p.players == 1 {
		p.free = make(chan struct{})
	}
	p.mu.Unlock()
	defer func() {
		p.mu.Lock()
		defer p.mu.Unlock()
		if p.players--; p.players == 0 {
			close(p.free)
			p.free = nil
		}
	}()
	return question()
}

func (p *planner) wait(ctx context.Context) error {
	for {
		p.mu.Lock()
		free := p.free
		p.mu.Unlock()
		if free == nil {
			return nil
		}
		select {
		case <-free:
		case <-ctx.Done():
			return ctx.Err()
		}
	}
}
