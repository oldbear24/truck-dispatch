package account

import (
	"sync"
	"time"
)

// limiter allows a burst of attempts per key, then one per interval.
type limiter struct {
	burst int
	every time.Duration
	now   func() time.Time

	mu    sync.Mutex
	freed map[string]time.Time // when the key's whole burst is available again
}

const maxTracked = 10_000

func newLimiter(burst int, every time.Duration, now func() time.Time) *limiter {
	return &limiter{burst: burst, every: every, now: now, freed: map[string]time.Time{}}
}

func (l *limiter) allow(key string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := l.now()
	free := l.freed[key]
	if free.Before(now) {
		free = now
	}
	free = free.Add(l.every)
	if free.Sub(now) > time.Duration(l.burst)*l.every {
		return false
	}
	if len(l.freed) >= maxTracked {
		for k, t := range l.freed {
			if t.Before(now) {
				delete(l.freed, k)
			}
		}
	}
	l.freed[key] = free
	return true
}

func (l *limiter) reset(key string) {
	l.mu.Lock()
	defer l.mu.Unlock()
	delete(l.freed, key)
}
