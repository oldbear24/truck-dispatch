package push

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"time"

	"github.com/jackc/pgx/v5"
)

// job is one message for one device.
type job struct {
	id        int64
	attempts  int // with the one that comes now
	content   json.RawMessage
	urgent    bool
	expires   time.Time
	device    int64
	endpoint  string
	publicKey []byte
	auth      []byte
	site      string
}

const (
	batch    = 100
	atOnce   = 16
	attempts = 5
	// lease is how long a message belongs to the server that is sending it. If
	// that one stops in the middle, the message is sent again afterwards.
	lease = time.Minute
)

// pause grows with every failure: half a minute, 2, 8 and 32 minutes.
func pause(attempt int) time.Duration { return 30 * time.Second << (2 * (attempt - 1)) }

// deliver sends all messages that are due.
func (s *Service) deliver(ctx context.Context) error {
	for {
		jobs, err := s.claim(ctx)
		if err != nil || len(jobs) == 0 {
			return err
		}
		var all sync.WaitGroup
		free := make(chan struct{}, atOnce)
		for _, j := range jobs {
			free <- struct{}{}
			all.Go(func() {
				defer func() { <-free }()
				defer caught("message", j.id) // it belongs to this server for a minute, and then it comes again
				a := s.send(ctx, j)
				// Also while the server stops, or the message would come twice.
				if err := s.settle(context.WithoutCancel(ctx), j, a); err != nil {
					slog.Error("notification", "error", err)
				}
			})
		}
		all.Wait()
		if ctx.Err() != nil {
			return ctx.Err()
		}
	}
}

// claim takes messages for this server, so that a second one cannot send them
// too, and throws away what nobody needs any more.
func (s *Service) claim(ctx context.Context) (jobs []job, err error) {
	now := s.now()
	err = pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(ctx, `DELETE FROM push_message WHERE expires_at <= $1`, now); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `DELETE FROM push_device d USING session s WHERE s.token_hash = d.session_hash AND s.expires_at <= $1`, now); err != nil {
			return err
		}
		rows, err := tx.Query(ctx, `UPDATE push_message m SET attempts = attempts + 1, try_at = $2
			FROM push_device d WHERE d.id = m.device_id
				AND m.id IN (SELECT id FROM push_message WHERE try_at <= $1 ORDER BY try_at, id LIMIT $3 FOR UPDATE SKIP LOCKED)
			RETURNING m.id, m.attempts, m.content, m.urgent, m.expires_at, d.id, d.endpoint, d.public_key, d.auth, d.site`, now, now.Add(lease), batch)
		if err != nil {
			return err
		}
		jobs, err = pgx.CollectRows(rows, func(row pgx.CollectableRow) (j job, err error) {
			err = row.Scan(&j.id, &j.attempts, &j.content, &j.urgent, &j.expires, &j.device, &j.endpoint, &j.publicKey, &j.auth, &j.site)
			return j, err
		})
		return err
	})
	return jobs, err
}

type result int

const (
	taken   result = iota
	gone           // the device does not exist any more
	refused        // trying again would not help
	failed
)

type answer struct {
	result
	wait time.Duration // that the push service asks for, 0 if it does not
}

// send hands a message to the push service. The log says only the name of the
// service, because the address of a device is a secret.
func (s *Service) send(ctx context.Context, j job) answer {
	service, ok := serviceOf(j.endpoint)
	if !ok {
		return answer{result: gone}
	}
	log := slog.With("service", service)
	now := s.now()
	body, err := encrypt(j.content, j.publicKey, j.auth)
	if err != nil {
		log.Error("encrypt notification", "error", err)
		return answer{result: refused}
	}
	token, err := authorization(s.key, service, j.site, now)
	if err != nil {
		log.Error("sign notification", "error", err)
		return answer{result: refused}
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, j.endpoint, bytes.NewReader(body))
	if err != nil {
		return answer{result: gone}
	}
	req.Header.Set("Authorization", token)
	req.Header.Set("Content-Encoding", "aes128gcm")
	req.Header.Set("Content-Type", "application/octet-stream")
	req.Header.Set("TTL", strconv.Itoa(max(0, int(j.expires.Sub(now).Seconds()))))
	if j.urgent {
		req.Header.Set("Urgency", "high") // a phone that sleeps shows it at once
	} else {
		req.Header.Set("Urgency", "normal")
	}
	res, err := s.client.Do(req)
	if err != nil {
		if u, ok := errors.AsType[*url.Error](err); ok {
			err = u.Err // without the address
		}
		if ctx.Err() == nil {
			log.Warn("push service cannot be reached", "error", err)
		}
		return answer{result: failed}
	}
	defer res.Body.Close()
	io.Copy(io.Discard, io.LimitReader(res.Body, 4<<10)) // so that the connection can be used again
	switch {
	case res.StatusCode >= 200 && res.StatusCode < 300:
		return answer{result: taken}
	case res.StatusCode == http.StatusNotFound || res.StatusCode == http.StatusGone:
		return answer{result: gone}
	case res.StatusCode == http.StatusTooManyRequests || res.StatusCode >= 500:
		log.Warn("push service is busy", "status", res.StatusCode)
		return answer{failed, retryAfter(res.Header.Get("Retry-After"), now)}
	default:
		log.Error("push service refused a notification", "status", res.StatusCode)
		return answer{result: refused}
	}
}

// retryAfter reads both forms of the header.
func retryAfter(text string, now time.Time) time.Duration {
	if seconds, err := strconv.Atoi(text); err == nil {
		return min(max(0, time.Duration(seconds)*time.Second), time.Hour)
	}
	if at, err := http.ParseTime(text); err == nil {
		return min(max(0, at.Sub(now)), time.Hour)
	}
	return 0
}

func (s *Service) settle(ctx context.Context, j job, a answer) error {
	switch {
	case a.result == gone:
		return s.forget(ctx, j)
	case a.result == failed && j.attempts < attempts:
		_, err := s.db.Exec(ctx, `UPDATE push_message SET try_at = $2 WHERE id = $1`, j.id, s.now().Add(max(pause(j.attempts), a.wait)))
		return err
	default:
		_, err := s.db.Exec(ctx, `DELETE FROM push_message WHERE id = $1`, j.id)
		return err
	}
}

// forget removes a device, unless its browser has a new address by now.
func (s *Service) forget(ctx context.Context, j job) error {
	_, err := s.db.Exec(ctx, `DELETE FROM push_device WHERE id = $1 AND endpoint = $2`, j.device, j.endpoint)
	return err
}
