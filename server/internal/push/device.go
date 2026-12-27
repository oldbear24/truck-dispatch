package push

import (
	"context"
	"crypto/ecdh"
	"encoding/base64"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// Settings say what a player wants to be told on all devices, and when.
type Settings struct {
	Waiting   bool   `json:"waiting"`   // a truck has arrived and has no next load
	Moving    bool   `json:"moving"`    // a truck has arrived and goes on
	Trouble   bool   `json:"trouble"`   // a delivery was late or lost money
	News      bool   `json:"news"`      // from the admins
	Quiet     bool   `json:"quiet"`     // keeps the devices silent in the quiet hours
	QuietFrom int    `json:"quietFrom"` // in minutes of the player's day
	QuietTo   int    `json:"quietTo"`   // can be on the next day
	Morning   bool   `json:"morning"`   // one summary after the quiet hours, otherwise nothing
	TimeZone  string `json:"timeZone"`
}

// standard is what a player gets who only says yes.
func standard(timeZone string) Settings {
	return Settings{Waiting: true, Trouble: true, News: true, Quiet: true, QuietFrom: 22 * 60, QuietTo: 7 * 60, Morning: true, TimeZone: timeZone}
}

func (o Settings) quietHours() quietHours {
	zone, ok := zoneOf(o.TimeZone)
	if !ok {
		zone = time.UTC
	}
	return quietHours{o.QuietFrom, o.QuietTo, zone}
}

func (o Settings) isQuiet(t time.Time) bool { return o.Quiet && o.quietHours().contains(t) }

// State is what the settings page of one device shows.
type State struct {
	Key      string   `json:"key"`    // browsers need it to subscribe
	IsOn     bool     `json:"isOn"`   // on this device
	Others   int      `json:"others"` // devices of the player where it is on too
	Settings Settings `json:"settings"`
}

const settingColumns = `waiting, moving, trouble, news, quiet, quiet_from, quiet_to, morning, time_zone`

func (o *Settings) fields() []any {
	return []any{&o.Waiting, &o.Moving, &o.Trouble, &o.News, &o.Quiet, &o.QuietFrom, &o.QuietTo, &o.Morning, &o.TimeZone}
}

// State returns the settings of a player, as seen from the device with a session.
func (s *Service) State(ctx context.Context, accountID int64, session []byte) (State, error) {
	v := State{Key: publicKey(s.key), Settings: standard("")}
	err := s.db.QueryRow(ctx, `SELECT `+settingColumns+` FROM push_setting WHERE account_id = $1`, accountID).Scan(v.Settings.fields()...)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return v, err
	}
	err = s.db.QueryRow(ctx, `SELECT count(*) FILTER (WHERE d.session_hash = $2) > 0, count(*) FILTER (WHERE d.session_hash <> $2)
		FROM push_device d JOIN session s ON s.token_hash = d.session_hash WHERE s.account_id = $1 AND s.expires_at > $3`,
		accountID, session, s.now()).Scan(&v.IsOn, &v.Others)
	return v, err
}

// Change stores what a player wants to be told.
func (s *Service) Change(ctx context.Context, accountID int64, o Settings) error {
	if _, ok := zoneOf(o.TimeZone); !ok {
		return errZone
	}
	const day = 24 * 60
	if o.QuietFrom < 0 || o.QuietFrom >= day || o.QuietTo < 0 || o.QuietTo >= day {
		return game.Invalid("choose times of the day for the quiet hours")
	}
	if o.Quiet && o.QuietFrom == o.QuietTo {
		return game.Invalid("the quiet hours need an end that differs from the start")
	}
	_, err := s.db.Exec(ctx, `INSERT INTO push_setting (account_id, `+settingColumns+`) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
		ON CONFLICT (account_id) DO UPDATE SET (`+settingColumns+`) = ($2, $3, $4, $5, $6, $7, $8, $9, $10)`,
		accountID, o.Waiting, o.Moving, o.Trouble, o.News, o.Quiet, o.QuietFrom, o.QuietTo, o.Morning, o.TimeZone)
	return err
}

// Subscription is what a browser hands out after the player has said yes.
type Subscription struct {
	Endpoint string `json:"endpoint"`
	Keys     struct {
		P256dh string `json:"p256dh"`
		Auth   string `json:"auth"`
	} `json:"keys"`
	TimeZone string `json:"timeZone"` // where the player is now
}

const (
	errZone     = game.Invalid("the browser does not say in which time zone it is")
	errEndpoint = game.Invalid("the game does not know the push service of this browser, so it cannot send notifications there")
	errKeys     = game.Invalid("the browser has sent keys that do not work")
)

// maxDevices is generous for a player, and keeps anybody from collecting them.
const maxDevices = 10

// Subscribe turns notifications on for the device with a session, or renews
// them. The site is the address of the game that the browser has open.
func (s *Service) Subscribe(ctx context.Context, accountID int64, session []byte, in Subscription, site string) error {
	if _, ok := serviceOf(in.Endpoint); !ok {
		return errEndpoint
	}
	if _, ok := zoneOf(in.TimeZone); !ok {
		return errZone
	}
	key, err := decode(in.Keys.P256dh)
	if err != nil {
		return errKeys
	}
	if _, err := ecdh.P256().NewPublicKey(key); err != nil {
		return errKeys
	}
	auth, err := decode(in.Keys.Auth)
	if err != nil || len(auth) != 16 {
		return errKeys
	}
	return pgx.BeginFunc(ctx, s.db, func(tx pgx.Tx) error {
		now := s.now()
		// The lock makes a sign-out at the same moment wait, and then find the device.
		var there bool
		err := tx.QueryRow(ctx, `SELECT true FROM session WHERE token_hash = $1 AND account_id = $2 AND expires_at > $3 FOR NO KEY UPDATE`,
			session, accountID, now).Scan(&there)
		if errors.Is(err, pgx.ErrNoRows) {
			return account.ErrNoSession
		} else if err != nil {
			return err
		}
		o := standard(in.TimeZone)
		if _, err := tx.Exec(ctx, `INSERT INTO push_setting (account_id, `+settingColumns+`) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
			ON CONFLICT (account_id) DO UPDATE SET time_zone = excluded.time_zone`,
			accountID, o.Waiting, o.Moving, o.Trouble, o.News, o.Quiet, o.QuietFrom, o.QuietTo, o.Morning, o.TimeZone); err != nil {
			return err
		}
		// Another player may have used this browser before.
		if _, err := tx.Exec(ctx, `DELETE FROM push_device WHERE endpoint = $1 AND session_hash <> $2`, in.Endpoint, session); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO push_device (session_hash, endpoint, public_key, auth, site, created_at) VALUES ($1, $2, $3, $4, $5, $6)
			ON CONFLICT (session_hash) DO UPDATE SET endpoint = excluded.endpoint, public_key = excluded.public_key, auth = excluded.auth, site = excluded.site`,
			session, in.Endpoint, key, auth, siteOf(site), now); err != nil {
			return err
		}
		_, err = tx.Exec(ctx, `DELETE FROM push_device WHERE id IN (SELECT d.id FROM push_device d JOIN session s ON s.token_hash = d.session_hash
			WHERE s.account_id = $1 ORDER BY d.session_hash = $2 DESC, d.id DESC OFFSET $3)`, accountID, session, maxDevices)
		return err
	})
}

// Browsers leave the padding away, but some libraries do not.
func decode(text string) ([]byte, error) {
	return base64.RawURLEncoding.DecodeString(strings.TrimRight(text, "="))
}

// Unsubscribe turns notifications off for the device with a session.
func (s *Service) Unsubscribe(ctx context.Context, session []byte) error {
	_, err := s.db.Exec(ctx, `DELETE FROM push_device WHERE session_hash = $1`, session)
	return err
}

// testPause keeps a test button from becoming a machine gun.
const testPause = 5 * time.Second

// Test sends a message to the device with a session at once, also in quiet
// hours, and reports what the push service says.
func (s *Service) Test(ctx context.Context, session []byte) error {
	now := s.now()
	var j job
	err := s.db.QueryRow(ctx, `UPDATE push_device SET tested_at = $2 WHERE session_hash = $1 AND (tested_at IS NULL OR tested_at <= $3)
		RETURNING id, endpoint, public_key, auth, site`, session, now, now.Add(-testPause)).Scan(&j.device, &j.endpoint, &j.publicKey, &j.auth, &j.site)
	if errors.Is(err, pgx.ErrNoRows) {
		var there bool
		if err := s.db.QueryRow(ctx, `SELECT EXISTS (SELECT FROM push_device WHERE session_hash = $1)`, session).Scan(&there); err != nil {
			return err
		}
		if there {
			return game.Invalid("wait a few seconds before the next test")
		}
		return errOff
	} else if err != nil {
		return err
	}
	j.content, j.urgent, j.expires = testMessage.json(), true, now.Add(time.Minute)
	switch a := s.send(ctx, j); a.result {
	case taken:
		return nil
	case gone:
		if err := s.forget(ctx, j); err != nil {
			return err
		}
		return errOff
	default:
		return game.Invalid("the push service of this browser did not take the message, try again later")
	}
}

const errOff = game.Invalid("this device does not take notifications any more, turn them on again")
