// Package push sends notifications to browsers and phones with Web Push. It
// needs only Go's standard library, see encrypt.go and vapid.go.
//
// The game does not wait for any of it, and knows nothing about it. After a
// transaction of the game has committed, the service looks for finished trips and
// news that it has not seen yet, and turns them into messages. Those wait in the
// database until a push service has taken them, so a restart loses nothing.
package push

import (
	"context"
	"crypto/ecdsa"
	"fmt"
	"log/slog"
	"net/http"
	"runtime/debug"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Config struct {
	Now    func() time.Time // defaults to the system clock
	Client *http.Client     // talks to the push services. Tests put their own in between.
}

type Service struct {
	db     *pgxpool.Pool
	now    func() time.Time
	client http.Client
	key    *ecdsa.PrivateKey
	wake   chan struct{}
}

// patience is how long a push service may take for one message.
const patience = 10 * time.Second

func New(ctx context.Context, db *pgxpool.Pool, cfg Config) (*Service, error) {
	key, err := loadKey(ctx, db)
	if err != nil {
		return nil, fmt.Errorf("key for notifications: %w", err)
	}
	s := &Service{db: db, now: cfg.Now, key: key, wake: make(chan struct{}, 1)}
	if s.now == nil {
		s.now = time.Now
	}
	if cfg.Client != nil {
		s.client = *cfg.Client
	}
	s.client.Timeout = patience
	// Only the known services are ever called, so nobody may send the server on.
	s.client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return s, nil
}

// Wake makes the service look for something new. It never blocks. Call it after
// a change is committed.
func (s *Service) Wake() {
	select {
	case s.wake <- struct{}{}:
	default: // a wake-up is already pending
	}
}

// lookEvery finds what nobody woke the service for: the end of quiet hours,
// planned news, and messages to try again.
const lookEvery = 15 * time.Second

// Run sends notifications until ctx ends.
func (s *Service) Run(ctx context.Context) {
	for ctx.Err() == nil {
		func() {
			defer caught("notifications", 0)
			if err := s.Work(ctx); err != nil && ctx.Err() == nil {
				slog.Error("notifications", "error", err)
			}
		}()
		timer := time.NewTimer(lookEvery)
		select {
		case <-ctx.Done():
		case <-s.wake:
		case <-timer.C:
		}
		timer.Stop()
	}
}

// caught keeps a crash from stopping the whole server, and writes it into the log.
func caught(what string, id int64) {
	if r := recover(); r != nil {
		slog.Error("crashed", "in", what, "id", id, "reason", r, "stack", string(debug.Stack()))
	}
}

// Work writes the messages about what is new, and sends all that are due.
func (s *Service) Work(ctx context.Context) error {
	collected := s.collect(ctx)
	if err := s.deliver(ctx); err != nil {
		return err
	}
	return collected
}
