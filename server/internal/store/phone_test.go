package store_test

import (
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/push"
)

type noPush struct{ t *testing.T }

func (n noPush) RoundTrip(r *http.Request) (*http.Response, error) {
	n.t.Errorf("a request to %s", r.URL)
	return nil, http.ErrNotSupported
}

// In a world from every older version, nobody gets notifications without a yes
// or about old trips, and the first visit has no summary, because nobody knows
// when the player was there before.
func TestNotificationsComeToExistingWorlds(t *testing.T) {
	const oldTrip = `
		UPDATE trip SET state = 'done', arrives_at = '2027-01-04 12:10Z';
		UPDATE game_event SET done_at = run_at;`
	const news = `
		INSERT INTO news (text, starts_at) VALUES ('Old', '2026-01-01 00:00Z'), ('Planned', now() + interval '100 years');`
	// Since the admin panel, a booked load keeps its prices.
	withRates := strings.NewReplacer("state, booked_at)", "state, booked_at, rates)", "'2027-01-04 12:10Z')", "'2027-01-04 12:10Z', '{}')")
	for _, tc := range []struct {
		version string
		known   int // migrations
		rows    string
		untold  int
	}{
		{"0.2.0", 2, anna + annasTrip, 1},
		{"0.3.0", 4, anna + annasTrip + annasMoney, 1},
		{"0.5.0", 7, anna + annasTrip + annasMoney + annasNext, 1},
		{"0.5.0 at home", 7, anna + annasTrip + annasMoney + oldTrip, 0},
		{"places", 8, anna + annasPlaces, 1},
		{"admin", 9, withRates.Replace(anna+annasPlaces) + news, 2},
	} {
		t.Run(tc.version, func(t *testing.T) {
			t.Parallel()
			db := upgraded(t, tc.known, tc.rows)
			ctx := t.Context()
			var untold int
			if err := db.QueryRow(ctx, `SELECT (SELECT count(*) FROM trip WHERE NOT told) + (SELECT count(*) FROM news WHERE NOT told)`).Scan(&untold); err != nil || untold != tc.untold {
				t.Errorf("%d things to tell, %v; want %d", untold, err, tc.untold)
			}
			now := time.Date(2027, 1, 4, 12, 30, 0, 0, time.UTC)
			g, err := game.New(ctx, db, fakeRouter{}, game.Config{Now: func() time.Time { return now }})
			if err != nil {
				t.Fatal(err)
			}
			accounts := account.New(db, g)
			notifications, err := push.New(ctx, db, push.Config{Now: g.Now, Client: &http.Client{Transport: noPush{t}}})
			if err != nil {
				t.Fatal(err)
			}
			if err := notifications.Work(ctx); err != nil {
				t.Error(err)
			}
			me, _, err := accounts.Session(ctx, "old session")
			if err != nil {
				t.Fatal(err)
			}
			if state, err := notifications.State(ctx, me.AccountID, account.SessionKey("old session")); err != nil || state.IsOn || !state.Settings.Waiting {
				t.Errorf("state = %+v, %v", state, err)
			}
			if absence, err := accounts.Here(ctx, me.AccountID); err != nil || absence != nil {
				t.Errorf("absence = %+v, %v; want none, because it would be a guess", absence, err)
			}
			now = now.Add(2 * time.Hour)
			if _, err := g.ProcessDue(ctx); err != nil {
				t.Fatal(err)
			}
			if err := notifications.Work(ctx); err != nil {
				t.Error(err)
			}
			absence, err := accounts.Here(ctx, me.AccountID)
			if err != nil || absence == nil {
				t.Fatalf("absence = %+v, %v", absence, err)
			}
			away, err := g.Away(ctx, me.Company.ID, absence.From, absence.Until)
			if err != nil || (away.Trips > 0) != (tc.version != "0.5.0 at home") {
				t.Errorf("away = %+v, %v", away, err)
			}
		})
	}
}
