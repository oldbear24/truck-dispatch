package api

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
)

var codeInAnswer = regexp.MustCompile(`"recoveryCode":"([A-Z2-7]{5}(?:-[A-Z2-7]{5}){3})"`)

// code sends a request that must show a new recovery code, and returns it.
func (b *browser) code(path string, body any) string {
	b.t.Helper()
	status, text, _ := b.call("POST", path, body)
	found := codeInAnswer.FindStringSubmatch(text)
	if status != 200 || found == nil {
		b.t.Fatalf("POST %s: got %d %s, want a recovery code", path, status, text)
	}
	return found[1]
}

// wantClosed waits until the server ends a live connection.
func wantClosed(t *testing.T, conn *websocket.Conn) {
	t.Helper()
	ended := make(chan struct{})
	go func() {
		defer close(ended)
		for {
			if _, _, err := conn.Read(t.Context()); err != nil {
				return
			}
		}
	}()
	select {
	case <-ended:
	case <-time.After(10 * time.Second): // a session is otherwise checked every 30 seconds
		t.Error("the live connection is still open")
	}
}

// connect opens a live connection and reads the first message.
func (b *browser) connect() *websocket.Conn {
	b.t.Helper()
	conn, _, err := websocket.Dial(b.t.Context(), b.site.URL+"/api/live", &websocket.DialOptions{HTTPClient: &b.Client})
	if err != nil {
		b.t.Fatal(err)
	}
	b.t.Cleanup(func() { conn.CloseNow() })
	if _, _, err := conn.Read(b.t.Context()); err != nil {
		b.t.Fatal(err)
	}
	return conn
}

func TestRecoveryCode(t *testing.T) {
	site, db := newSite(t)
	home, phone := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	first := home.code("/api/signup", signUp("Anna", "Anna Trans", "prague"))
	phone.want(200, "", "POST", "/api/signin", login{"anna", "a long password"})
	newBrowser(t, site, "10.0.0.3").want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	live := phone.connect()

	// It is shown once and stored only as a hash.
	home.want(200, `"hasRecoveryCode":true`, "GET", "/api/me", nil)
	for _, path := range []string{"/api/me", "/api/finance", "/api/world"} {
		if _, text, _ := home.call("GET", path, nil); strings.Contains(text, first) || strings.Contains(text, "recoveryCode\"") {
			t.Errorf("%s shows the code again: %s", path, text)
		}
	}
	var row string
	if err := db.QueryRow(t.Context(), `SELECT a::text FROM account a WHERE username = 'Anna'`).Scan(&row); err != nil {
		t.Fatal(err)
	}
	if strings.Contains(row, first) || strings.Contains(row, strings.ReplaceAll(first, "-", "")) {
		t.Errorf("the database knows the code: %s", row)
	}

	forgetful := newBrowser(t, site, "10.0.0.4")
	request := func(username, code, password string) account.Recovery {
		return account.Recovery{Username: username, Code: code, Password: password}
	}
	forgetful.want(422, "password needs", "POST", "/api/recovery", request("anna", first, "short"))
	forgetful.want(422, "must differ", "POST", "/api/recovery", request("Annabella", first, "annabella"))
	forgetful.want(403, "", "POST", "/api/recovery", request("anna", first, "a new password"), "Sec-Fetch-Site", "cross-site")
	home.want(200, "", "GET", "/api/me", nil) // nothing has happened yet

	sloppy := strings.ToLower(strings.ReplaceAll(first, "-", " "))
	second := forgetful.code("/api/recovery", request("ANNA", " "+sloppy, "a new password"))
	if second == first {
		t.Error("the code must change")
	}
	forgetful.want(200, `"username":"Anna"`, "GET", "/api/me", nil) // signed in at once
	home.want(401, "", "GET", "/api/me", nil)
	phone.want(401, "", "GET", "/api/me", nil)
	wantClosed(t, live)
	home.want(403, "wrong", "POST", "/api/signin", login{"anna", "a long password"})
	home.want(200, "", "POST", "/api/signin", login{"anna", "a new password"})

	home.want(403, "recovery code is wrong", "POST", "/api/recovery", request("anna", first, "a third password")) // works once
	home.want(200, "", "GET", "/api/me", nil)
	third := home.code("/api/recovery", request("anna", second, "a third password"))
	forgetful.want(401, "", "GET", "/api/me", nil)

	// A new password from the server's owner makes the code useless.
	if _, err := account.ResetPassword(t.Context(), db, "anna"); err != nil {
		t.Fatal(err)
	}
	phone.want(403, "recovery code is wrong", "POST", "/api/recovery", request("anna", third, "a fourth password"))
	newBrowser(t, site, "10.0.0.3").want(200, "", "POST", "/api/signin", login{"bob", "a long password"}) // not affected
}

func TestExistingPlayersCreateACode(t *testing.T) {
	site, db := newSite(t)
	anna := newBrowser(t, site, "10.0.0.1")
	old := anna.code("/api/signup", signUp("anna", "Anna Trans", "prague"))
	type confirmation struct {
		Password string `json:"password"`
	}
	if _, err := db.Exec(t.Context(), `UPDATE account SET recovery_hash = NULL`); err != nil { // as after the update to this version
		t.Fatal(err)
	}
	stranger := newBrowser(t, site, "10.0.0.2")
	stranger.want(403, "recovery code is wrong", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: old, Password: "a new password"})
	stranger.want(403, "recovery code is wrong", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: "", Password: "a new password"})
	stranger.want(401, "sign in first", "POST", "/api/recovery-code", confirmation{"a long password"})

	anna.want(200, `"hasRecoveryCode":false`, "GET", "/api/me", nil)
	anna.want(403, "the password is wrong", "POST", "/api/recovery-code", confirmation{"a wrong password"})
	anna.want(403, "the password is wrong", "POST", "/api/recovery-code", confirmation{""})
	anna.want(200, `"hasRecoveryCode":false`, "GET", "/api/me", nil)
	first := anna.code("/api/recovery-code", confirmation{"a long password"})
	anna.want(200, `"hasRecoveryCode":true`, "GET", "/api/me", nil)
	second := anna.code("/api/recovery-code", confirmation{"a long password"})
	stranger.want(403, "recovery code is wrong", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: first, Password: "a new password"})
	stranger.want(200, "", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: second, Password: "a new password"})

	// Somebody at an open computer cannot try passwords for ever.
	for range 10 {
		stranger.want(403, "the password is wrong", "POST", "/api/recovery-code", confirmation{"guess"})
	}
	stranger.want(429, "too many", "POST", "/api/recovery-code", confirmation{"a new password"})
}

func TestGuessingACodeIsLimited(t *testing.T) {
	var passed atomic.Int64
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	site, db, _ := newSiteAt(t, func() time.Time { return start.Add(time.Duration(passed.Load())) })
	code := newBrowser(t, site, "10.0.0.1").code("/api/signup", signUp("anna", "Anna Trans", "prague"))
	newBrowser(t, site, "10.0.0.2").want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "prague"))
	if _, err := db.Exec(t.Context(), `UPDATE account SET recovery_hash = NULL WHERE username = 'bob'`); err != nil {
		t.Fatal(err)
	}

	// The answers do not tell whether there is such a player, or a code.
	answers := map[string][]string{}
	for i, name := range []string{"anna", "bob", "nobody", "no such name!"} {
		for j := range 12 { // from ever new addresses
			status, text, _ := newBrowser(t, site, fmt.Sprintf("10.1.%d.%d", i, j)).call("POST", "/api/recovery",
				account.Recovery{Username: name, Code: "AAAAA-BBBBB-CCCCC-DDDDD", Password: "a new password"})
			answers[name] = append(answers[name], fmt.Sprint(status, " ", text))
		}
	}
	for name, got := range answers {
		if !slices.Equal(got, answers["nobody"]) {
			t.Errorf("answers for %q = %q, want the same as for nobody: %q", name, got, answers["nobody"])
		}
	}
	if got := answers["anna"]; !strings.HasPrefix(got[9], "403 ") || !strings.HasPrefix(got[10], "429 ") {
		t.Errorf("answers = %q, want no more than 10 guesses", got)
	}
	right := account.Recovery{Username: "anna", Code: code, Password: "a new password"}
	anna := newBrowser(t, site, "10.0.0.3")
	anna.want(429, "too many", "POST", "/api/recovery", right)
	anna.want(200, "", "POST", "/api/signin", login{"anna", "a long password"}) // nobody can lock her out this way
	passed.Add(int64(time.Minute))
	anna.want(200, "", "POST", "/api/recovery", right)

	spam := newBrowser(t, site, "10.0.0.4")
	for i := range 30 {
		spam.want(403, "", "POST", "/api/recovery", account.Recovery{Username: fmt.Sprint("name", i), Code: "A", Password: "a new password"})
	}
	spam.want(429, "too many", "POST", "/api/recovery", account.Recovery{Username: "name99", Code: "A", Password: "a new password"})
}

func TestCodeWorksOnceForManyRequests(t *testing.T) {
	site, db := newSite(t)
	code := newBrowser(t, site, "10.0.0.1").code("/api/signup", signUp("anna", "Anna Trans", "prague"))
	type result struct {
		browser *browser
		status  int
		code    string
	}
	results := make([]result, 8)
	var wg sync.WaitGroup
	for i := range results {
		b := newBrowser(t, site, fmt.Sprint("10.0.1.", i))
		wg.Go(func() {
			status, text, _ := b.call("POST", "/api/recovery", account.Recovery{Username: "anna", Code: code, Password: fmt.Sprint("password number ", i)})
			results[i] = result{browser: b, status: status}
			if found := codeInAnswer.FindStringSubmatch(text); found != nil {
				results[i].code = found[1]
			}
		})
	}
	wg.Wait()
	winner := -1
	for i, r := range results {
		if r.status == 200 && winner < 0 {
			winner = i
		} else if r.status != 403 {
			t.Errorf("request %d got %d, want one success and otherwise 403", i, r.status)
		}
	}
	if winner < 0 {
		t.Fatal("nobody got through")
	}
	results[winner].browser.want(200, "", "GET", "/api/me", nil)
	newBrowser(t, site, "10.0.2.1").want(200, "", "POST", "/api/signin", login{"anna", fmt.Sprint("password number ", winner)})
	var sessions int
	if err := db.QueryRow(t.Context(), `SELECT count(*) FROM session`).Scan(&sessions); err != nil || sessions != 2 {
		t.Errorf("%d sessions, %v; want the winner's and the last one", sessions, err)
	}
	newBrowser(t, site, "10.0.2.2").want(200, "", "POST", "/api/recovery",
		account.Recovery{Username: "anna", Code: results[winner].code, Password: "a new password"})
}

// waitForLock returns when some request waits for a row that a test has locked.
func waitForLock(t *testing.T, db *pgxpool.Pool) {
	t.Helper()
	for range 500 {
		var waiting bool
		if err := db.QueryRow(t.Context(), `SELECT EXISTS (SELECT FROM pg_stat_activity WHERE datname = current_database() AND wait_event_type = 'Lock')`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("nobody waits")
}

// Somebody who knows the old password signs in at the moment when it changes.
func TestSignInDuringAPasswordChange(t *testing.T) {
	site, db := newSite(t)
	newBrowser(t, site, "10.0.0.1").want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	tx, err := db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	if _, err := tx.Exec(t.Context(), `UPDATE account SET password_hash = 'new'`); err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(t.Context(), `DELETE FROM session`); err != nil {
		t.Fatal(err)
	}
	thief := newBrowser(t, site, "10.0.0.2")
	status := make(chan int, 1)
	go func() {
		got, _, _ := thief.call("POST", "/api/signin", login{"anna", "a long password"})
		status <- got
	}()
	waitForLock(t, db)
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := <-status; got != 403 {
		t.Errorf("sign-in with the old password: got %d, want 403", got)
	}
	thief.want(401, "", "GET", "/api/me", nil)
}

// The answers of older versions only got new fields.
func TestOldAnswersKeepTheirFields(t *testing.T) {
	site, _ := newSite(t)
	anna := newBrowser(t, site, "10.0.0.1")
	for _, call := range []struct {
		method, path string
		body         any
	}{
		{"POST", "/api/signup", signUp("anna", "Anna Trans", "prague")},
		{"POST", "/api/signin", login{"anna", "a long password"}},
		{"GET", "/api/me", nil},
	} {
		_, text, _ := anna.call(call.method, call.path, call.body)
		var me struct {
			Username string `json:"username"`
			Company  struct {
				ID       int64  `json:"id"`
				Name     string `json:"name"`
				HomeCity string `json:"homeCity"`
			} `json:"company"`
		}
		if err := json.Unmarshal([]byte(text), &me); err != nil || me.Username != "anna" || me.Company.ID == 0 || me.Company.Name != "Anna Trans" || me.Company.HomeCity != "prague" {
			t.Errorf("%s = %s, %v", call.path, text, err)
		}
	}
}

func mustURL(t *testing.T, text string) *url.URL {
	t.Helper()
	u, err := url.Parse(text)
	if err != nil {
		t.Fatal(err)
	}
	return u
}

func cookies(name, value string) []*http.Cookie {
	return []*http.Cookie{{Name: name, Value: value, Path: "/"}}
}
