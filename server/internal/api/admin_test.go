package api

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"os"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const (
	secret = "a long password" // of everybody, see signUp
	keyA   = "00000000-0000-4000-8000-00000000000a"
	keyB   = "00000000-0000-4000-8000-00000000000b"
)

// routerState is a routing engine that answers or fails.
type routerState struct{ err error }

func (r *routerState) Status(context.Context) error { return r.err }

// panel is a site where David is the admin. Anna and Bob only play.
type panel struct {
	t                *testing.T
	db               *pgxpool.Pool
	game             *game.Game
	router           routerState
	passed           atomic.Int64
	david, anna, bob *browser
}

func newPanel(t *testing.T) *panel {
	t.Helper()
	return newPanelOn(t, newSiteAt)
}

// newWholePanel has all cities, like newWholeSite.
func newWholePanel(t *testing.T) *panel {
	t.Helper()
	return newPanelOn(t, newWholeSite)
}

func newPanelOn(t *testing.T, newSite func(*testing.T, func() time.Time) (*httptest.Server, *pgxpool.Pool, *game.Game)) *panel {
	t.Helper()
	p := &panel{t: t}
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	var site *httptest.Server
	site, p.db, p.game = newSite(t, func() time.Time { return start.Add(time.Duration(p.passed.Load())) })
	p.david, p.anna, p.bob = newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2"), newBrowser(t, site, "10.0.0.3")
	p.david.want(200, "", "POST", "/api/signup", signUp("David", "David Trans", "prague"))
	p.anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	p.bob.want(200, "", "POST", "/api/signup", signUp("bob_1", "Bob Trans", "berlin"))
	p.restart(admin.Config{Names: "david"})
	return p
}

// restart starts the server again with other settings. The browsers stay signed
// in.
func (p *panel) restart(cfg admin.Config) {
	p.t.Helper()
	cfg.Router = &p.router
	accounts := account.New(p.db, p.game)
	a, err := admin.New(p.t.Context(), p.db, p.game, accounts, cfg)
	if err != nil {
		p.t.Fatal(err)
	}
	site := httptest.NewServer(New(p.game, accounts, Config{TrustProxy: true, Admin: a}))
	p.t.Cleanup(site.Close)
	p.david.site, p.anna.site, p.bob.site = site, site, site
}

func (p *panel) exec(sql string, args ...any) {
	p.t.Helper()
	if _, err := p.db.Exec(p.t.Context(), sql, args...); err != nil {
		p.t.Fatal(err)
	}
}

func (p *panel) count(sql string, args ...any) (n int) {
	p.t.Helper()
	if err := p.db.QueryRow(p.t.Context(), sql, args...).Scan(&n); err != nil {
		p.t.Fatal(err)
	}
	return n
}

func (p *panel) wait(d time.Duration) {
	p.t.Helper()
	p.passed.Add(int64(d))
	if _, err := p.game.ProcessDue(p.t.Context()); err != nil {
		p.t.Fatal(err)
	}
}

// get reads JSON that the admin sees.
func get[T any](p *panel, path string) (v T) {
	p.t.Helper()
	status, text, _ := p.david.call("GET", path, nil)
	if err := json.Unmarshal([]byte(text), &v); err != nil || status != 200 {
		p.t.Fatalf("GET %s: got %d %s, %v", path, status, text, err)
	}
	return v
}

func (p *panel) log() []admin.Entry { p.t.Helper(); return get[[]admin.Entry](p, "/api/admin/log") }

// wantLog compares the latest entries, the newest first. All of them were made
// now.
func (p *panel) wantLog(want ...string) {
	p.t.Helper()
	for _, e := range p.log() {
		if e.At != p.game.Now().UnixMilli() {
			p.t.Errorf("entry = %+v", e)
		}
	}
	p.wantOldLog(want...)
}

// wantOldLog does the same for entries of any time.
func (p *panel) wantOldLog(want ...string) {
	p.t.Helper()
	var got []string
	for _, e := range p.log() {
		if e.Admin != "David" {
			p.t.Errorf("entry = %+v", e)
		}
		before, _ := json.Marshal(e.Before)
		after, _ := json.Marshal(e.After)
		got = append(got, fmt.Sprintf("%s, %s: %s -> %s (%s)", e.Action, e.Subject, before, after, e.Reason))
	}
	if !slices.Equal(got, want) {
		p.t.Errorf("log =\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
}

type fields = map[string]any

// adminAddresses finds every address of the panel in the source code, so that
// nobody can forget to test a new one.
func adminAddresses(t *testing.T) (list [][2]string) {
	t.Helper()
	source, err := os.ReadFile("admin.go")
	if err != nil {
		t.Fatal(err)
	}
	for _, m := range regexp.MustCompile(`handle\("([A-Z]+) ([^"]+)"`).FindAllStringSubmatch(string(source), -1) {
		list = append(list, [2]string{m[1], strings.ReplaceAll(m[2], "{id}", "2")})
	}
	if len(list) < 22 {
		t.Fatalf("addresses = %v", list)
	}
	return list
}

func TestPanelDoesNotExistForOthers(t *testing.T) {
	p := newPanel(t)
	answer := func(b *browser, method, path string, header ...string) string {
		p.exec(`UPDATE session SET expires_at = $1`, p.game.Now().Add(10*day)) // a visit would renew the cookie
		status, text, res := b.call(method, path, fields{"adminPassword": secret, "reason": "because", "key": keyA}, header...)
		res.Header.Del("Date")
		return fmt.Sprint(status, " ", text, " ", res.Header)
	}
	stranger := newBrowser(t, p.david.site, "10.0.0.9")
	liar := newBrowser(t, p.david.site, "10.0.0.9")
	liar.Jar.SetCookies(mustURL(t, p.david.site.URL), cookies("session", "made-up"))
	before := p.count(`SELECT count(*) FROM admin_log`)
	addresses := append(adminAddresses(t), [][2]string{{"GET", "/api/admin"}, {"GET", "/api/admin/"}, {"GET", "/api/admin/nope"}, {"POST", "/api/admin/nope"},
		{"DELETE", "/api/admin/players"}, {"OPTIONS", "/api/admin/players"}, {"HEAD", "/api/admin/players"}, {"PUT", "/api/admin"}}...)
	for _, a := range addresses {
		method, path := a[0], a[1]
		for name, b := range map[string]*browser{"a player": p.anna, "a visitor": stranger, "a liar": liar} {
			got, want := answer(b, method, path), answer(b, method, "/api/nothing-here")
			if got != want || !strings.HasPrefix(want, "404 ") {
				t.Errorf("%s %s for %s: got %s, want the answer for an unknown address: %s", method, path, name, got, want)
			}
			if got, want := answer(b, method, path, "Sec-Fetch-Site", "cross-site"), answer(b, method, "/api/nothing-here", "Sec-Fetch-Site", "cross-site"); got != want {
				t.Errorf("%s %s from another website for %s: got %s, want %s", method, path, name, got, want)
			}
		}
	}
	if n := p.count(`SELECT count(*) FROM admin_log`); n != before {
		t.Errorf("%d new entries in the log", n-before)
	}
	for _, a := range adminAddresses(t) { // while the admin finds them all
		if status, text, _ := p.david.call(a[0], a[1], fields{}); strings.Contains(text, "404 page not found") || status == 401 || status == 405 || status == 500 {
			t.Errorf("%s %s for the admin: got %d %s", a[0], a[1], status, text)
		}
		if a[0] == "POST" { // but no other website may act in his name
			p.david.want(403, "", a[0], a[1], fields{}, "Sec-Fetch-Site", "cross-site")
		}
	}
	p.anna.want(200, `"username":"anna"`, "GET", "/api/me", nil)
	// Rights are checked on every request: they are gone with the name.
	p.restart(admin.Config{Names: ""})
	p.david.want(404, "404 page not found", "GET", "/api/admin/players", nil)
	p.david.want(200, `"username":"David"`, "GET", "/api/me", nil)
}

func TestOnlyTheAdminSeesThePanel(t *testing.T) {
	p := newPanel(t)
	p.david.want(200, `"admin":true`, "GET", "/api/me", nil)
	p.david.want(200, `"admin":true`, "POST", "/api/signin", login{"DAVID", secret})
	if _, text, _ := p.anna.call("GET", "/api/me", nil); strings.Contains(text, "admin") {
		t.Errorf("a player sees %s", text)
	}
}

func TestNamesInAdmin(t *testing.T) {
	p := newPanel(t)
	p.restart(admin.Config{Names: " DAVID, anna ,Zoe-The-Boss,,anna"})
	p.anna.want(200, `"admin":true`, "GET", "/api/me", nil)
	p.bob.want(404, "404 page not found", "GET", "/api/admin/players", nil)
	for _, line := range []string{
		`level=INFO msg="this player is an admin" username=David`,
		`level=INFO msg="this player is an admin" username=anna`,
		`nobody can sign up with it. To use it, take it out of ADMIN, sign up, put it back and restart the server" username=zoe-the-boss`,
	} {
		if !strings.Contains(logged.String(), line) {
			t.Errorf("the log does not contain %q", line)
		}
	}

	thief := newBrowser(t, p.david.site, "10.0.0.9")
	_, taken, _ := thief.call("POST", "/api/signup", signUp("ANNA", "Zoe Trans", "kiel"))
	for _, name := range []string{"zoe-the-boss", "Zoe-The-Boss", "ZOE-THE-BOSS"} {
		if status, text, _ := thief.call("POST", "/api/signup", signUp(name, "Zoe Trans", "kiel")); status != 409 || text != taken {
			t.Errorf("sign-up as %s: got %d %s, want the same as for a taken name: %s", name, status, text, taken)
		}
	}
	thief.want(401, "", "GET", "/api/me", nil)

	// The way that the log describes.
	p.passed.Add(int64(time.Hour)) // for the limit of sign-ups
	p.restart(admin.Config{Names: "david"})
	zoe := newBrowser(t, p.david.site, "10.0.0.10")
	zoe.want(200, `"username":"Zoe-The-Boss"`, "POST", "/api/signup", signUp("Zoe-The-Boss", "Zoe Trans", "kiel"))
	zoe.want(404, "404 page not found", "GET", "/api/admin/players", nil)
	p.restart(admin.Config{Names: "david,zoe-the-boss"})
	zoe.site = p.david.site
	zoe.want(200, `"total":4`, "GET", "/api/admin/players", nil)

	// An account that appears while the server runs does not count, however it
	// came there.
	p.restart(admin.Config{Names: "david,mallory"})
	p.exec(`UPDATE account SET username = 'mallory' WHERE username = 'bob_1'`)
	p.bob.want(404, "404 page not found", "GET", "/api/admin/players", nil)
}

func TestDangerousActionsNeedThePassword(t *testing.T) {
	p := newPanel(t)
	actions := map[string]fields{
		"/api/admin/players/2/password": {},
		"/api/admin/players/2/lock":     {"reason": "because"},
		"/api/admin/players/2/unlock":   {},
		"/api/admin/companies/2/money":  {"reason": "because", "amount": 100, "key": keyA},
	}
	state := func() string {
		_, players, _ := p.david.call("GET", "/api/admin/players", nil)
		return fmt.Sprint(players, p.count(`SELECT count(*) FROM admin_log`))
	}
	before := state()
	for path, body := range actions {
		p.david.want(403, "the password is wrong", "POST", path, body)
		body["adminPassword"] = "a long passwort"
		p.david.want(403, "the password is wrong", "POST", path, body)
	}
	if after := state(); after != before {
		t.Errorf("something has changed from %s to %s", before, after)
	}
	p.anna.want(200, "", "GET", "/api/me", nil)
	for range 2 {
		p.david.want(403, "", "POST", "/api/admin/players/2/password", fields{"adminPassword": "guess"})
	}
	p.david.want(429, "too many", "POST", "/api/admin/players/2/password", fields{"adminPassword": secret})
	p.passed.Add(int64(time.Minute))
	p.david.want(200, "", "POST", "/api/admin/players/2/password", fields{"adminPassword": secret})
}

func TestLock(t *testing.T) {
	p := newPanel(t)
	code := p.anna.code("/api/recovery-code", fields{"password": secret})
	live := p.anna.connect()
	lock := func(id int, reason string) (int, string) {
		status, text, _ := p.david.call("POST", fmt.Sprintf("/api/admin/players/%d/lock", id), fields{"adminPassword": secret, "reason": reason})
		return status, text
	}
	if status, text := lock(2, " "); status != 422 || !strings.Contains(text, "the reason needs 3 to 200 characters") {
		t.Errorf("locking without a reason: got %d %s", status, text)
	}
	p.anna.want(200, "", "GET", "/api/me", nil)
	if status, text := lock(2, "Rude messages."); status != 200 || !strings.Contains(text, fmt.Sprintf(`"lock":{"since":%d,"reason":"Rude messages."}`, p.game.Now().UnixMilli())) {
		t.Errorf("locking: got %d %s", status, text)
	}
	p.anna.want(401, "sign in first", "GET", "/api/me", nil)
	p.anna.want(401, "sign in first", "POST", "/api/trips", fields{"truckId": 3, "to": "kiel", "key": keyA})
	wantClosed(t, live)

	// Only the player reads why, and nobody else learns that there is a lock.
	phone := newBrowser(t, p.david.site, "10.0.0.9")
	phone.want(403, `{"error":"this account is locked: Rude messages"}`, "POST", "/api/signin", login{"anna", secret})
	phone.want(403, "the username or password is wrong", "POST", "/api/signin", login{"anna", "guess guess"})
	phone.want(403, "this account is locked: Rude messages", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: code, Password: "a new password"})
	phone.want(403, "recovery code is wrong", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: "AAAAA", Password: "a new password"})
	// Not even a session that somehow survived opens the account.
	p.exec(`INSERT INTO session (token_hash, account_id, expires_at) SELECT sha256('left over'), 2, $1`, p.game.Now().Add(day))
	phone.Jar.SetCookies(mustURL(t, phone.site.URL), cookies("session", "left over"))
	phone.want(401, "sign in first", "GET", "/api/me", nil)
	p.bob.want(200, "", "GET", "/api/me", nil)

	if status, _ := lock(2, "Even ruder messages"); status != 200 {
		t.Errorf("another reason: got %d", status)
	}
	p.david.want(200, `"lock":null`, "POST", "/api/admin/players/2/unlock", fields{"adminPassword": secret, "reason": "Said sorry"})
	p.david.want(200, `"lock":null`, "POST", "/api/admin/players/2/unlock", fields{"adminPassword": secret}) // twice
	p.anna.want(401, "", "GET", "/api/me", nil)                                                              // the sessions stay ended
	phone.want(200, "", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: code, Password: "a new password"})
	p.wantLog(
		`unlock, anna: {"locked":true,"reason":"Even ruder messages"} -> {"locked":false} (Said sorry)`,
		`lock, anna: {"locked":true,"reason":"Rude messages."} -> {"locked":true,"reason":"Even ruder messages"} (Even ruder messages)`,
		`lock, anna: {"locked":false} -> {"locked":true,"reason":"Rude messages."} (Rude messages.)`,
	)
	if status, _ := lock(99, "Who is this?"); status != 404 {
		t.Errorf("locking nobody: got %d", status)
	}
}

func TestAdminsCannotLockThemselvesOut(t *testing.T) {
	p := newPanel(t)
	p.restart(admin.Config{Names: "david,anna"})
	for _, id := range []int{1, 2} { // himself and the other admin
		p.david.want(422, "not possible for an admin", "POST", fmt.Sprintf("/api/admin/players/%d/lock", id), fields{"adminPassword": secret, "reason": "because"})
		p.david.want(422, "not possible for an admin", "POST", fmt.Sprintf("/api/admin/players/%d/password", id), fields{"adminPassword": secret})
	}
	p.david.want(200, "", "GET", "/api/me", nil)
	p.anna.want(200, "", "GET", "/api/me", nil)
	p.wantLog()
}

// The player signs in at the moment when an admin locks the account.
func TestSignInDuringALock(t *testing.T) {
	p := newPanel(t)
	tx, err := p.db.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer tx.Rollback(t.Context())
	if _, err := tx.Exec(t.Context(), `UPDATE account SET locked_at = now(), lock_reason = 'Rude messages' WHERE id = 2`); err != nil {
		t.Fatal(err)
	}
	answer := make(chan string, 1)
	go func() {
		_, text, _ := p.anna.call("POST", "/api/signin", login{"anna", secret})
		answer <- text
	}()
	waitForLock(t, p.db)
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	if got := <-answer; !strings.Contains(got, "locked: Rude messages") {
		t.Errorf("sign-in: %s, want the lock", got)
	}
}

func TestGiveAPassword(t *testing.T) {
	p := newPanel(t)
	code := p.anna.code("/api/recovery-code", fields{"password": secret})
	live := p.anna.connect()
	status, text, res := p.david.call("POST", "/api/admin/players/2/password", fields{"adminPassword": secret, "reason": "Asked by phone"})
	var given struct {
		Password string       `json:"password"`
		Player   admin.Player `json:"player"`
	}
	if err := json.Unmarshal([]byte(text), &given); err != nil || status != 200 || len(given.Password) != 16 || given.Player.Username != "anna" || given.Player.HasRecoveryCode {
		t.Fatalf("got %d %s, %v", status, text, err)
	}
	if res.Header.Get("Cache-Control") != "no-store" {
		t.Error("no browser may keep a password")
	}
	p.anna.want(401, "", "GET", "/api/me", nil)
	wantClosed(t, live)
	p.anna.want(403, "wrong", "POST", "/api/signin", login{"anna", secret})
	p.anna.want(403, "wrong", "POST", "/api/recovery", account.Recovery{Username: "anna", Code: code, Password: "a new password"})
	p.anna.want(200, "", "POST", "/api/signin", login{"anna", given.Password})
	p.wantLog(`password, anna: null -> null (Asked by phone)`)
	p.david.want(404, "not found", "POST", "/api/admin/players/99/password", fields{"adminPassword": secret})
}

func TestMoney(t *testing.T) {
	p := newPanel(t)
	hears := p.anna.listen()
	hears()
	give := func(amount int, reason, key string) (int, string) {
		status, text, _ := p.david.call("POST", "/api/admin/companies/2/money", fields{"adminPassword": secret, "amount": amount, "reason": reason, "key": key})
		return status, text
	}
	var wg sync.WaitGroup
	for range 8 { // a very nervous finger
		wg.Go(func() {
			if status, text := give(25_050, "The truck was stuck", keyA); status != 200 || !strings.Contains(text, `"balance":1025050`) {
				t.Errorf("got %d %s", status, text)
			}
		})
	}
	wg.Wait()
	if m := hears(); m.Balance != 1_025_050 {
		t.Errorf("live message = %+v, want the new balance", m)
	}
	p.anna.want(200, `"kind":"correction","from":null,"to":null,"amount":25050,"balance":1025050,"parts":{"correction":25050},"reason":"The truck was stuck","vehicle":null,"trailer":null,"yard":null,"what":null}`, "GET", "/api/finance", nil)
	p.anna.want(200, `"kind":"capital","from":null,"to":null,"amount":1000000,"balance":1000000,"parts":{"capital":1000000},"reason":null,"vehicle":null,"trailer":null,"yard":null,"what":null}`, "GET", "/api/finance", nil)

	for _, tc := range [][2]any{{25_051, "The truck was stuck"}, {25_050, "Something else"}} {
		if status, text := give(tc[0].(int), tc[1].(string), keyA); status != 409 || !strings.Contains(text, "used for something else") {
			t.Errorf("the same key for something else: got %d %s", status, text)
		}
	}
	if status, _ := give(-1_100_000, "Cheating", keyB); status != 200 {
		t.Errorf("taking money: got %d", status)
	}
	p.anna.want(200, `{"balance":-74950,`, "GET", "/api/finance", nil)
	p.bob.want(200, `{"balance":1000000,"transactions":[{`, "GET", "/api/finance", nil)
	p.wantLog(
		`money, Anna Trans: {"balance":1025050} -> {"amount":-1100000,"balance":-74950} (Cheating)`,
		`money, Anna Trans: {"balance":1000000} -> {"amount":25050,"balance":1025050} (The truck was stuck)`,
	)
	for body, want := range map[string]int{
		`{"adminPassword":"a long password","amount":100,"reason":"","key":"` + keyA + `"}`:            422,
		`{"adminPassword":"a long password","amount":0,"reason":"because","key":"` + strangeKey + `"}`: 422,
		`{"adminPassword":"a long password","amount":1.5,"reason":"because","key":"` + keyA + `"}`:     400,
		`{"adminPassword":"a long password","amount":100,"reason":"because","key":"no uuid"}`:          400,
	} {
		p.david.want(want, "", "POST", "/api/admin/companies/2/money", json.RawMessage(body))
	}
	p.david.want(404, "", "POST", "/api/admin/companies/99/money", fields{"adminPassword": secret, "amount": 1, "reason": "because", "key": strangeKey})
}

const strangeKey = "00000000-0000-4000-8000-0000000000ff"

func TestPlayers(t *testing.T) {
	p := newPanel(t)
	names := func(path string) (list []string) {
		t.Helper()
		for _, player := range get[admin.Players](p, path).Players {
			list = append(list, player.Username)
		}
		return list
	}
	for search, want := range map[string][]string{
		"": {"anna", "bob_1", "David"}, "ANN": {"anna"}, "avid+tr": {"David"}, "trans": {"anna", "bob_1", "David"}, "_": {"bob_1"}, "%25": nil, "nobody": nil,
	} {
		if got := names("/api/admin/players?search=" + search); !slices.Equal(got, want) {
			t.Errorf("search for %q = %v, want %v", search, got, want)
		}
	}
	p.david.want(200, `{"total":0,"players":[]}`, "GET", "/api/admin/players?search=nobody", nil)
	p.david.want(400, "offset must be a number", "GET", "/api/admin/players?offset=x", nil)
	if got := names("/api/admin/players?offset=2"); !slices.Equal(got, []string{"David"}) {
		t.Errorf("second page = %v", got)
	}

	p.passed.Add(int64(2 * time.Hour))
	home := p.anna.trucks()[2].PlaceID
	p.anna.want(200, "", "POST", "/api/trips", fields{"truckId": 3, "to": "kiel", "key": keyA})
	visited := p.game.Now().UnixMilli()
	p.exec(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ('kiel', 'rostock', 'kiel-wellsee', 'rostock-marienehe', 'steel', 24, 123400, 1000, $1, $2)`, p.game.Now().Add(day), p.game.Now().Add(3*day))
	p.anna.want(200, "", "POST", "/api/bookings", fields{"truckId": 3, "freightId": p.count(`SELECT max(id) FROM freight`), "key": keyB})
	anna := func() admin.Player { return get[admin.Players](p, "/api/admin/players?search=anna").Players[0] }
	main := p.anna.trucks()[2].Trip.Legs[0].ToPlace
	arrives := p.game.Now().Add(15 * time.Minute).UnixMilli()
	plain, helper := catalogue.Look{}.Whole(), p.anna.trucks()[3].Driver.Name
	want := admin.Player{ID: 2, Username: "anna", SignedUpAt: visited - 2*3_600_000, LastVisitAt: &visited, HasRecoveryCode: true,
		Company: game.Company{ID: 2, Name: "Anna Trans", HomeCity: "prague"}, Balance: 1_000_000,
		Trucks: []admin.Truck{
			{ID: 3, Number: 1, Type: "truck", Name: "Božena", Trip: &admin.Trip{From: "prague", To: "kiel", FromPlace: home, ToPlace: main, ArrivesAt: arrives}, HasNext: true,
				Model: "bozena", Look: plain, Driver: new("You"), Trailer: new(sim.Curtain)},
			{ID: 4, Number: 2, Type: "van", Name: "Flea", City: new("prague"), Place: home, Model: "flea", Look: plain, Driver: &helper}},
		Trailers: []admin.Trailer{{ID: 2, Number: 1, Kind: sim.Curtain, Truck: new(int64(3))}},
		Yards:    []game.PublicYard{{ID: 2, City: "prague", Size: sim.SmallYard, IsHome: true, Site: p.anna.listen()().Yards[0].Site, Look: catalogue.YardLook{}, Plots: []game.PublicPlot{{Plot: 1}, {Plot: 2}, {Plot: 3}}}}}
	if got := anna(); !reflect.DeepEqual(got, want) {
		t.Errorf("anna = %+v, want %+v", got, want)
	}
	if david := get[admin.Players](p, "/api/admin/players?search=david").Players[0]; !david.IsAdmin || david.Trucks[0].City == nil || *david.Trucks[0].City != "prague" {
		t.Errorf("david = %+v", david)
	}

	p.exec(`UPDATE game_event SET run_at = run_at + interval '1 day' WHERE kind = 'segment_end'`)
	p.passed.Add(int64(time.Hour))
	if got := anna().Trucks[0].Trouble; got == nil || *got != "the truck should have arrived already" {
		t.Errorf("trouble = %v", got)
	}
	p.exec(`UPDATE game_event SET attempts = 3, last_error = 'no more diesel' WHERE kind = 'segment_end'`)
	if got := anna().Trucks[0].Trouble; got == nil || *got != "no more diesel" {
		t.Errorf("trouble = %v", got)
	}

	p.david.want(200, `"name":"Anna and Sons"`, "POST", "/api/admin/companies/2/name", fields{"name": " Anna  and Sons", "reason": "Asked for it"})
	p.david.want(409, "another company has this name", "POST", "/api/admin/companies/2/name", fields{"name": "bob trans"})
	p.anna.want(200, `"name":"Anna and Sons"`, "GET", "/api/me", nil)

	p.david.want(200, `"city":"berlin","place":"berlin-westhafen","trip":null,"stop":null,"hasNext":false,"trouble":null`, "POST", "/api/admin/trucks/3/move", fields{"city": "berlin", "place": "berlin-westhafen", "reason": "Stuck"})
	p.david.want(409, "already in that city", "POST", "/api/admin/trucks/3/move", fields{"city": "berlin"})
	p.david.want(422, "choose a place in this city", "POST", "/api/admin/trucks/3/move", fields{"city": "berlin", "place": "kiel-wellsee"})
	p.david.want(422, "choose a city", "POST", "/api/admin/trucks/3/move", fields{"city": "atlantis"})
	p.david.want(404, "not found", "POST", "/api/admin/trucks/99/move", fields{"city": "berlin"})
	if m := p.anna.live(); m.Trucks[2].CityID == nil || *m.Trucks[2].CityID != "berlin" || m.Trucks[2].Next != nil {
		t.Errorf("the player sees %+v", m.Trucks[2])
	}
	log := p.log()
	if len(log) != 2 || log[0].Action != "move_truck" || log[0].Subject != "truck 1 of Anna and Sons" || log[0].Reason != "Stuck" || !log[0].Spoiler || log[1].Action != "rename" || log[1].Spoiler {
		t.Errorf("log = %+v", log)
	}
}

func TestFreightInThePanel(t *testing.T) {
	p := newPanel(t)
	p.game.LearnRoads(t.Context()) // opens the markets
	market := func(city string) admin.Market {
		t.Helper()
		return get[admin.Market](p, "/api/admin/freight?city="+city)
	}
	before := market("kiel")
	if before.Spoiler == "" || before.City != "kiel" || len(before.Offers) == 0 {
		t.Errorf("market = %+v, want offers with a warning", before)
	}
	p.david.want(404, "not found", "GET", "/api/admin/freight", nil)
	p.david.want(404, "not found", "GET", "/api/admin/freight?city=atlantis", nil)

	load := fields{"from": "kiel", "to": "rostock", "cargo": "furniture", "tonnes": 7, "reward": 99_900, "openHours": 10, "reason": "A present", "key": keyA}
	var wg sync.WaitGroup
	for range 5 {
		wg.Go(func() { p.david.want(200, "{}", "POST", "/api/admin/freight", load) })
	}
	wg.Wait()
	offers := market("kiel").Offers
	added := offers[len(offers)-1]
	if len(offers) != len(before.Offers)+1 || added.Reward != 99_900 || added.Tonnes != 7 || added.Cargo != "furniture" ||
		added.FromPlace != "kiel-melsdorf" || added.ToPlace != "rostock-roggentin" { // the only warehouses
		t.Errorf("offers = %+v, want one more", offers)
	}
	load["fromPlace"] = "kiel-ostuferhafen"
	p.david.want(409, "used for something else", "POST", "/api/admin/freight", load)
	load["key"] = strangeKey
	p.david.want(422, "choose another place", "POST", "/api/admin/freight", load)
	delete(load, "fromPlace")
	load["key"], load["reward"] = keyA, 99_800
	p.david.want(409, "used for something else", "POST", "/api/admin/freight", load)
	load["key"], load["cargo"] = keyB, "gold"
	p.david.want(422, "no cargo with the name", "POST", "/api/admin/freight", load)

	for _, o := range offers { // all of them, one after the other
		p.david.want(200, "{}", "POST", fmt.Sprintf("/api/admin/freight/%d/remove", o.ID), fields{"reason": "Not wanted"})
	}
	p.david.want(409, "no longer available", "POST", fmt.Sprintf("/api/admin/freight/%d/remove", added.ID), fields{})
	if left := market("kiel").Offers; len(left) != 1 {
		t.Errorf("offers = %+v, want one that took the place of the last", left)
	}
	log := p.log()
	if len(log) != len(offers)+1 || !log[0].Spoiler || log[0].Action != "remove_freight" || log[0].After != nil {
		t.Errorf("log = %+v", log)
	}
	if first := log[len(log)-1]; first.Action != "add_freight" || first.Subject != "kiel to rostock" || first.Spoiler || first.Before != nil || first.Reason != "A present" {
		t.Errorf("first entry = %+v", first)
	}
}

func TestPricesInThePanel(t *testing.T) {
	p := newPanel(t)
	p.david.want(200, `[{"name":"fuelPerLitre","unit":"cents per litre","value":150,"default":150,"min":75,"max":400},`, "GET", "/api/admin/prices", nil)
	quote := func() (q game.Quote) {
		_, text, _ := p.anna.call("POST", "/api/quotes", fields{"truckId": 3, "to": "kiel"})
		if err := json.Unmarshal([]byte(text), &q); err != nil {
			t.Fatal(err)
		}
		return q
	}
	before := quote()
	p.david.want(200, `"fuelPerLitre","unit":"cents per litre","value":300,"default":150`, "POST", "/api/admin/prices", fields{"changes": fields{"fuelPerLitre": 300, "tollPerKm": 0}, "reason": "Fuel crisis"})
	if after := quote(); after.Costs.Fuel != before.Costs.Fuel || after.Fuel.Options[0].Price < 2*before.Fuel.Options[0].Price-1 || after.Costs.Tolls != 0 || after.Costs.Wages != before.Costs.Wages {
		t.Errorf("costs = %+v, want them to follow the prices, except for what is in the tank already: before %+v", after.Costs, before.Costs)
	}
	p.david.want(422, "must be from 75 to 400", "POST", "/api/admin/prices", fields{"changes": fields{"fuelPerLitre": 3000}})
	p.david.want(422, "no price with the name", "POST", "/api/admin/prices", fields{"changes": fields{"beer": 3}})
	p.david.want(200, `"value":150,"default":150`, "POST", "/api/admin/prices", fields{"changes": fields{"fuelPerLitre": nil}})
	p.david.want(200, "", "POST", "/api/admin/prices", fields{"changes": fields{}}) // nothing to log
	p.wantLog(
		`prices, all companies: {"fuelPerLitre":300} -> {"fuelPerLitre":150} ()`,
		`prices, all companies: {"fuelPerLitre":150,"tollPerKm":20} -> {"fuelPerLitre":300,"tollPerKm":0} (Fuel crisis)`,
	)
}

func TestNews(t *testing.T) {
	p := newPanel(t)
	now := p.game.Now()
	ms := func(d time.Duration) int64 { return now.Add(d).UnixMilli() }
	p.anna.want(200, "[]", "GET", "/api/news", nil)
	newBrowser(t, p.david.site, "10.0.0.9").want(401, "sign in first", "GET", "/api/news", nil)

	p.david.want(200, `"text":"Update tonight at 8"`, "POST", "/api/admin/news", fields{"text": " Update  tonight at 8", "endsAt": ms(2 * time.Hour), "key": keyA})
	p.david.want(200, `"text":"Update tonight at 8"`, "POST", "/api/admin/news", fields{"text": "Update tonight at 8", "endsAt": ms(2 * time.Hour), "key": keyA}) // sent twice
	p.david.want(200, "Bridge open", "POST", "/api/admin/news", fields{"text": "Bridge open", "startsAt": ms(time.Hour), "reason": "Party", "key": keyB})
	p.david.want(409, "used for something else", "POST", "/api/admin/news", fields{"text": "Something else", "key": keyB})
	for text, body := range map[string]fields{
		"the message needs 3 to 300 characters": {"text": "  "},
		"must end after it starts":              {"text": "Too late", "endsAt": ms(-time.Hour)},
		"after it starts, and not in the past":  {"text": "Backwards", "startsAt": ms(2 * time.Hour), "endsAt": ms(time.Hour)},
	} {
		body["key"] = strangeKey
		p.david.want(422, text, "POST", "/api/admin/news", body)
	}

	first := fmt.Sprintf(`{"id":1,"personal":false,"text":"Update tonight at 8","startsAt":%d,"endsAt":%d}`, ms(0), ms(2*time.Hour))
	reads := func(want string) {
		t.Helper()
		if _, text, _ := p.anna.call("GET", "/api/news", nil); strings.TrimSpace(text) != want {
			t.Errorf("a player reads %s, want %s", text, want)
		}
	}
	reads("[" + first + "]") // and nothing about what is planned
	if all := get[[]game.News](p, "/api/admin/news"); len(all) != 2 || all[0].Text != "Bridge open" {
		t.Errorf("news = %+v, want both messages", all)
	}
	p.passed.Add(int64(time.Hour))
	bridge := get[[]game.News](p, "/api/admin/news")[0]
	second := fmt.Sprintf(`{"id":%d,"personal":false,"text":"Bridge open","startsAt":%d,"endsAt":null}`, bridge.ID, ms(time.Hour))
	reads("[" + second + "," + first + "]")
	p.passed.Add(int64(time.Hour))
	reads("[" + second + "]")
	path := fmt.Sprintf("/api/admin/news/%d/remove", bridge.ID)
	p.david.want(200, "[]", "POST", path, fields{"reason": "It is closed"})
	p.david.want(404, "not found", "POST", path, fields{})
	reads("[]")
	log := p.log()
	if len(log) != 3 || log[0].Action != "remove_news" || log[0].After != nil || log[1].Action != "add_news" || log[1].Reason != "Party" {
		t.Errorf("log = %+v", log)
	}
}

// Nobody should find a truck somewhere else without knowing why.
func TestPlayersAreToldWhatAnAdminChanged(t *testing.T) {
	p := newPanel(t)
	p.anna.want(200, "", "POST", "/api/trips", fields{"truckId": 3, "to": "kiel", "key": keyA})
	p.exec(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ('kiel', 'rostock', 'kiel-wellsee', 'rostock-marienehe', 'steel', 24, 123400, 1000, $1, $2)`, p.game.Now().Add(day), p.game.Now().Add(3*day))
	p.anna.want(200, "", "POST", "/api/bookings", fields{"truckId": 3, "freightId": p.count(`SELECT max(id) FROM freight`), "key": keyB})
	p.david.want(200, "", "POST", "/api/admin/trucks/3/move", fields{"city": "berlin", "place": "berlin-westhafen", "reason": "It was stuck"})
	p.david.want(200, "", "POST", "/api/admin/trucks/3/move", fields{"city": "plzen", "place": "plzen-nyrany"})
	p.david.want(409, "", "POST", "/api/admin/trucks/3/move", fields{"city": "plzen"}) // changes nothing, so nobody hears of it
	p.david.want(200, "", "POST", "/api/admin/companies/2/name", fields{"name": "Anna and Sons", "reason": "As you asked"})
	p.david.want(200, "", "POST", "/api/admin/companies/2/name", fields{"name": "Anna and Sons"}) // the same

	reads := func(b *browser) (texts []string) {
		t.Helper()
		_, text, _ := b.call("GET", "/api/news", nil)
		var news []game.News
		if err := json.Unmarshal([]byte(text), &news); err != nil {
			t.Fatal(err)
		}
		for _, n := range news {
			if !n.Personal || n.EndsAt == nil {
				t.Errorf("message = %+v, want a personal one that does not stay for ever", n)
			}
			texts = append(texts, n.Text)
		}
		return texts
	}
	want := []string{
		"An admin has renamed your company from Anna Trans to Anna and Sons. Reason: As you asked",
		"An admin has moved Božena to Plzeň, Nýřany rail terminal.",
		"An admin has moved Božena to Berlin, Westhafen river port. Its trip to Kiel is over. You neither get nor pay anything for it. Its next load is cancelled. Reason: It was stuck",
	}
	if got := reads(p.anna); !slices.Equal(got, want) {
		t.Errorf("Anna reads\n%s\nwant\n%s", strings.Join(got, "\n"), strings.Join(want, "\n"))
	}
	if got := append(reads(p.bob), reads(p.david)...); len(got) != 0 {
		t.Errorf("others read %q", got)
	}
	// They are not in the way when the admin looks after the news for everybody.
	p.david.want(200, "[]", "GET", "/api/admin/news", nil)
	p.david.want(404, "not found", "POST", fmt.Sprintf("/api/admin/news/%d/remove", p.count(`SELECT max(id) FROM news`)), fields{})
	p.passed.Add(int64(29 * day))
	if got := reads(p.anna); len(got) != 3 {
		t.Errorf("Anna reads %q after a long holiday, want all of it", got)
	}
}

func TestServerState(t *testing.T) {
	p := newWholePanel(t)
	if s := get[admin.Server](p, "/api/admin/server"); s.Version != nil {
		t.Errorf("version = %q, want none", *s.Version)
	}
	started := p.game.Now()
	p.restart(admin.Config{Names: "david", Version: "0.6.0"})
	p.passed.Add(int64(2 * day))
	p.anna.want(200, "", "POST", "/api/trips", fields{"truckId": 3, "to": "kiel", "key": keyA})
	p.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'nonsense', '{"what": 7}')`, p.game.Now())
	p.wait(0)
	s := get[admin.Server](p, "/api/admin/server")
	if s.Version == nil || *s.Version != "0.6.0" || s.StartedAt != started.UnixMilli() || s.Now != p.game.Now().UnixMilli() ||
		s.Players != 3 || s.PlayersToday != 2 || s.TrucksOnTheRoad != 1 || s.DatabaseBytes < 1_000_000 {
		t.Errorf("server = %+v", s)
	}
	if !s.Router.Answers || s.Router.Error != nil || s.Router.HasOldMap != nil || s.Router.NotOpen == nil { // it has not looked at the map yet
		t.Errorf("router = %+v", s.Router)
	}
	if s.Backup.LastAt != nil || !strings.Contains(s.Backup.Note, "cannot see the backups") {
		t.Errorf("backup = %+v, want it to say that nobody knows", s.Backup)
	}
	waiting := map[string]admin.Waiting{}
	for _, w := range s.WaitingEvents {
		waiting[w.Kind] = w
	}
	if n := len(game.StartCities); waiting["market_tick"].Count != n || waiting["segment_end"].Count != 1 || waiting["nonsense"].Count != 1 || waiting["market_tick"].Overdue != 0 {
		t.Errorf("waiting = %+v", s.WaitingEvents)
	}
	if len(s.FailedEvents) != 1 || s.FailedEvents[0].Kind != "nonsense" || s.FailedEvents[0].Error != `unknown event kind "nonsense"` ||
		string(s.FailedEvents[0].About) != `{"what": 7}` && string(s.FailedEvents[0].About) != `{"what":7}` || s.FailedEvents[0].Attempts != 1 || s.FailedEvents[0].RetryAt == nil {
		t.Errorf("failed = %+v", s.FailedEvents)
	}
	p.router.err = errors.New("connection refused")
	if r := get[admin.Server](p, "/api/admin/server").Router; r.Answers || r.Error == nil || *r.Error != "connection refused" {
		t.Errorf("router = %+v", r)
	}
	p.passed.Add(int64(6 * time.Hour)) // a whole game day
	for _, w := range get[admin.Server](p, "/api/admin/server").WaitingEvents {
		if w.Overdue != w.Count {
			t.Errorf("%+v, want all of them to be late", w)
		}
	}
}

func TestLogPages(t *testing.T) {
	p := newPanel(t)
	p.exec(`INSERT INTO admin_log (at, admin, action, subject, reason, spoiler) SELECT $1, 'David', 'test', n::text, '', false FROM generate_series(1, 150) n`, p.game.Now())
	first := p.log()
	if len(first) != 100 || first[0].Subject != "150" {
		t.Fatalf("%d entries, the first is %+v", len(first), first[0])
	}
	rest := get[[]admin.Entry](p, fmt.Sprintf("/api/admin/log?before=%d", first[99].ID))
	if len(rest) != 50 || rest[0].Subject != "50" {
		t.Errorf("%d entries on the second page, the first is %+v", len(rest), rest[0])
	}
	p.david.want(400, "before must be a number", "GET", "/api/admin/log?before=x", nil)
}

// Uses every action once and then looks for secrets in all that an admin and
// the owner of the server can read.
func TestSecretsStaySecret(t *testing.T) {
	p := newWholePanel(t)
	p.exec(`UPDATE city_character SET needs = needs || '{xyzzy}', pay = 0.7654321`)
	p.exec(`UPDATE truck SET look = '{"sign": "Bad words"}'`)
	p.game.LearnRoads(t.Context()) // fills the markets
	code := p.anna.code("/api/recovery-code", fields{"password": secret})
	read := map[string]string{}
	passwords := []string{secret, code, strings.ReplaceAll(code, "-", "")}
	do := func(method, path string, body any) string {
		t.Helper()
		status, text, _ := p.david.call(method, path, body)
		if status != 200 {
			t.Errorf("%s %s: got %d %s", method, path, status, text)
		}
		read[method+" "+path] = text
		return text
	}
	var given struct{ Password string }
	if err := json.Unmarshal([]byte(do("POST", "/api/admin/players/2/password", fields{"adminPassword": secret})), &given); err != nil {
		t.Fatal(err)
	}
	passwords = append(passwords, given.Password)
	delete(read, "POST /api/admin/players/2/password") // the only answer that may show one
	do("POST", "/api/admin/players/2/lock", fields{"adminPassword": secret, "reason": "because"})
	do("POST", "/api/admin/players/2/unlock", fields{"adminPassword": secret})
	do("POST", "/api/admin/companies/2/name", fields{"name": "Anna and Sons"})
	do("POST", "/api/admin/companies/2/money", fields{"adminPassword": secret, "amount": 100, "reason": "because", "key": keyA})
	do("POST", "/api/admin/trucks/3/move", fields{"city": "berlin"})
	do("POST", "/api/admin/trucks/3/reset", fields{"sign": true})
	do("POST", "/api/admin/freight", fields{"from": "berlin", "to": "kiel", "cargo": "steel", "key": keyB})
	do("POST", fmt.Sprintf("/api/admin/freight/%d/remove", p.count(`SELECT max(id) FROM freight`)), fields{})
	do("POST", "/api/admin/prices", fields{"changes": fields{"freightPay": 120}})
	do("POST", "/api/admin/news", fields{"text": "Hello", "key": strangeKey})
	do("POST", fmt.Sprintf("/api/admin/news/%d/remove", p.count(`SELECT max(id) FROM news WHERE company_id IS NULL`)), fields{})
	do("POST", "/api/admin/events", fields{"kind": "drought", "key": "00000000-0000-4000-8000-0000000000ee"})
	do("POST", "/api/admin/events/1/end", fields{"endsAt": p.game.Now().Add(day).UnixMilli()})
	do("POST", "/api/admin/events/1/stop", fields{})
	do("GET", "/api/admin/freight?city=berlin", nil)
	for _, path := range []string{"server", "log", "players", "prices", "news", "events"} {
		do("GET", "/api/admin/"+path, nil)
	}
	// 11 from before, 3 about events and 1 about the look of a vehicle
	if n := p.count(`SELECT count(DISTINCT action) FROM admin_log`); n != 15 {
		t.Errorf("%d kinds of actions in the log, want all 15", n)
	}

	var stored string
	if err := p.db.QueryRow(t.Context(), `SELECT string_agg(l::text, '\n') FROM admin_log l`).Scan(&stored); err != nil {
		t.Fatal(err)
	}
	read["the stored log"], read["the server's own log"] = stored, logged.String()
	for name, text := range read {
		for _, password := range passwords {
			if strings.Contains(text, password) {
				t.Errorf("%s contains the password or code %q", name, password)
			}
		}
		for _, mark := range []string{"xyzzy", "7654321", `"sends"`, `"needs"`, `"loads"`} {
			if strings.Contains(text, mark) {
				t.Errorf("%s contains %q from the character of a city", name, mark)
			}
		}
	}
}
