package game

import (
	"context"
	"errors"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

type openQuestion struct {
	from, to routing.LonLat
	answer   chan error
}

// gate is a route planner that answers only when the test says so.
type gate struct {
	fakeRouter
	mu     sync.Mutex
	open   []openQuestion // the oldest question first
	began  []routing.LonLat
	change chan struct{}
}

func (g *gate) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	answer := make(chan error)
	g.mu.Lock()
	g.open, g.began = append(g.open, openQuestion{from, to, answer}), append(g.began, from)
	g.mu.Unlock()
	g.change <- struct{}{}
	select {
	case err := <-answer:
		if err != nil {
			return routing.Route{}, err
		}
		return g.fakeRouter.Route(ctx, from, to, class)
	case <-ctx.Done():
		return routing.Route{}, ctx.Err()
	}
}

// answers lets the oldest question have its answer.
func (g *gate) answers(err error) {
	g.mu.Lock()
	first := g.open[0]
	g.open = g.open[1:]
	g.mu.Unlock()
	first.answer <- err
}

// answersFor does it for one road. Of two questions at the same time, any can be the
// first one.
func (g *gate) answersFor(w *world, road way) {
	w.t.Helper()
	from, to := w.position(road.from), w.position(road.to)
	g.mu.Lock()
	i := slices.IndexFunc(g.open, func(q openQuestion) bool { return q.from == from && q.to == to })
	if i < 0 {
		g.mu.Unlock()
		w.t.Fatalf("nobody has asked for the road from %s to %s", road.from, road.to)
	}
	q := g.open[i]
	g.open = slices.Delete(g.open, i, i+1)
	g.mu.Unlock()
	q.answer <- nil
}

func (g *gate) questions() int {
	g.mu.Lock()
	defer g.mu.Unlock()
	return len(g.open)
}

// next waits for one more question.
func (g *gate) next(t *testing.T) {
	t.Helper()
	select {
	case <-g.change:
	case <-time.After(10 * time.Second):
		t.Fatal("nobody asks")
	}
}

func (g *gate) nothingMore(t *testing.T, when string) {
	t.Helper()
	select {
	case <-g.change:
		t.Fatalf("%s: somebody asks", when)
	case <-time.After(50 * time.Millisecond):
	}
}

func newGate() *gate {
	return &gate{fakeRouter: fakeRouter{drive: drive}, change: make(chan struct{}, 100)}
}

// The plan asks for the next road while it waits for the first one, and never for more
// than two. It uses both answers.
func TestTheServerAsksForTwoRoadsAtOnce(t *testing.T) {
	w := newRegion(t)
	r := newGate()
	w.router = r
	plan := w.plan()
	roads := plan.missing()
	steps := make(chan error)
	go func() {
		for range 6 {
			_, err := plan.step(t.Context())
			steps <- err
		}
	}()
	r.next(t)
	r.next(t)
	for i := range 6 {
		r.nothingMore(t, "two questions are open")
		if n := r.questions(); n != 2 {
			t.Fatalf("%d questions are open, want 2", n)
		}
		r.answersFor(w, roads[i])
		if err := <-steps; err != nil {
			t.Fatal(err)
		}
		if i < 5 {
			r.next(t)
		}
	}
	// Six roads are there, and the seventh is on its way.
	if n := w.count(`SELECT count(*) FROM route_cache`); n != 6 || len(r.began) != 7 {
		t.Errorf("%d roads after %d questions, want 6 after 7", n, len(r.began))
	}
	r.answers(nil)
}

// After an error there is only one question at a time, until the route planner has
// answered some of them well.
func TestTheServerAsksLessAfterAnError(t *testing.T) {
	w := newRegion(t)
	r := newGate()
	w.router = r
	plan := w.plan()
	step := func() chan error {
		done := make(chan error, 1)
		go func() { _, err := plan.step(t.Context()); done <- err }()
		return done
	}
	first := step()
	r.next(t)
	r.next(t)
	r.answers(routing.ErrUnavailable)
	r.nothingMore(t, "after the error")
	select {
	case <-first:
		t.Fatal("it goes on before the other question has its answer")
	default:
	}
	r.answers(routing.ErrUnavailable)
	if err := <-first; !errors.Is(err, routing.ErrUnavailable) {
		t.Fatalf("the first road: %v", err)
	}
	for i := range goodAgain {
		done := step()
		r.next(t)
		r.nothingMore(t, "after trouble")
		r.answers(nil)
		if err := <-done; err != nil {
			t.Fatalf("road %d: %v", i, err)
		}
	}
	road := plan.queue[0]
	done := step()
	r.next(t)
	r.next(t)
	r.answersFor(w, road)
	if err := <-done; err != nil {
		t.Fatal(err)
	}
	r.answers(nil)

	// A slow answer counts as trouble, too.
	plan.learnFrom(t.Context(), &question{done: closed(), took: slowAnswer + time.Second}, nil)
	if plan.atOnce != 1 {
		t.Errorf("after a slow answer, it asks for %d roads at once", plan.atOnce)
	}
}

func closed() chan struct{} {
	c := make(chan struct{})
	close(c)
	return c
}

// While a player waits for an answer, nothing in the background begins to ask.
func TestPlayersAskFirst(t *testing.T) {
	w := newRegion(t)
	r := newGate()
	w.router = r
	at := func(id string) routing.LonLat { return w.position(id) }
	ask := func(ctx context.Context, from, to string) chan error {
		done := make(chan error, 1)
		go func() { _, err := w.ask(ctx, at(from), at(to), routing.Artic40); done <- err }()
		return done
	}
	background := inBackground(t.Context())
	learned := ask(background, "prague-malesice", "kiel-melsdorf")
	r.next(t)
	player := ask(t.Context(), "berlin-westhafen", "kiel-melsdorf")
	r.next(t) // at once, although the other one has no answer yet
	later := ask(background, "plzen-nyrany", "kiel-melsdorf")
	r.answers(nil)
	if err := <-learned; err != nil {
		t.Fatal(err)
	}
	r.nothingMore(t, "a player waits")
	second := ask(t.Context(), "dresden-alberthafen", "kiel-melsdorf")
	r.next(t)
	r.answers(nil)
	if err := <-player; err != nil {
		t.Fatal(err)
	}
	r.nothingMore(t, "another player waits")
	r.answers(nil)
	if err := <-second; err != nil {
		t.Fatal(err)
	}
	r.next(t)
	r.answers(nil)
	if err := <-later; err != nil {
		t.Fatal(err)
	}
	if want := []routing.LonLat{at("prague-malesice"), at("berlin-westhafen"), at("dresden-alberthafen"), at("plzen-nyrany")}; !slices.Equal(r.began, want) {
		t.Errorf("the questions came in the order %v, want %v", r.began, want)
	}

	// Whoever waits for players can also give up.
	player = ask(t.Context(), "berlin-westhafen", "kiel-melsdorf")
	r.next(t)
	ctx, cancel := context.WithCancel(background)
	later = ask(ctx, "plzen-nyrany", "kiel-melsdorf")
	r.nothingMore(t, "a player waits again")
	cancel()
	if err := <-later; !errors.Is(err, context.Canceled) {
		t.Errorf("without a turn: %v", err)
	}
	r.answers(nil)
	<-player
}
