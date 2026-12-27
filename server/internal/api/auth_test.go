package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/coder/websocket"
	"github.com/coder/websocket/wsjson"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestMain(m *testing.M) { testdb.Main(m) }

type fakeRouter struct{}

func (fakeRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	return routing.Route{Meters: 1000, Drive: time.Hour, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: time.Hour}}}, nil
}

func newSite(t *testing.T) (*httptest.Server, *pgxpool.Pool) {
	t.Helper()
	t.Parallel()
	db := testdb.New(t)
	g, err := game.New(t.Context(), db, fakeRouter{}, game.Config{})
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(New(g, account.New(db, g), Config{TrustProxy: true}))
	t.Cleanup(site.Close)
	return site, db
}

// browser keeps cookies like a real one. Each has its own address.
type browser struct {
	t    *testing.T
	site *httptest.Server
	ip   string
	http.Client
}

func newBrowser(t *testing.T, site *httptest.Server, ip string) *browser {
	jar, _ := cookiejar.New(nil)
	return &browser{t: t, site: site, ip: ip, Client: http.Client{Jar: jar}}
}

func (b *browser) call(method, path string, body any, header ...string) (int, string, *http.Response) {
	b.t.Helper()
	data, _ := json.Marshal(body)
	req, err := http.NewRequestWithContext(b.t.Context(), method, b.site.URL+path, bytes.NewReader(data))
	if err != nil {
		b.t.Fatal(err)
	}
	req.Header.Set("X-Forwarded-For", "6.6.6.6, "+b.ip) // the first entry is forged by the visitor
	for i := 0; i < len(header); i += 2 {
		req.Header.Set(header[i], header[i+1])
	}
	res, err := b.Do(req)
	if err != nil {
		b.t.Fatal(err)
	}
	defer res.Body.Close()
	var text bytes.Buffer
	text.ReadFrom(res.Body)
	return res.StatusCode, text.String(), res
}

func (b *browser) want(status int, contains, method, path string, body any, header ...string) {
	b.t.Helper()
	if got, text, _ := b.call(method, path, body, header...); got != status || !strings.Contains(text, contains) {
		b.t.Errorf("%s %s: got %d %s, want %d with %q", method, path, got, text, status, contains)
	}
}

func (b *browser) trucks() []game.TruckView {
	b.t.Helper()
	conn, _, err := websocket.Dial(b.t.Context(), b.site.URL+"/api/live", &websocket.DialOptions{HTTPClient: &b.Client})
	if err != nil {
		b.t.Fatal(err)
	}
	defer conn.CloseNow()
	var m liveMessage
	if err := wsjson.Read(b.t.Context(), conn, &m); err != nil {
		b.t.Fatal(err)
	}
	return m.Trucks
}

func signUp(name, company, city string) account.SignUp {
	return account.SignUp{Username: name, Password: "a long password", Company: company, HomeCity: city}
}

type login struct {
	Username string `json:"username"`
	Password string `json:"password"`
}

func TestPlayersAndTheirTrucks(t *testing.T) {
	site, _ := newSite(t)
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, `"name":"Anna Trans"`, "POST", "/api/signup", signUp("Anna", " Anna  Trans ", "prague"))
	bob.want(409, "username is taken", "POST", "/api/signup", signUp("aNNA", "Other", "berlin"))
	bob.want(409, "another company has this name", "POST", "/api/signup", signUp("bob", "ANNA TRANS", "berlin"))
	bob.want(401, "sign in first", "GET", "/api/me", nil)
	bob.want(200, `"homeCity":"berlin"`, "POST", "/api/signup", signUp("bob", "Other", "berlin")) // the name is still free

	trucks := anna.trucks()
	if len(trucks) != 2 || trucks[0].CompanyName != "Anna Trans" || trucks[1].CompanyName != "Other" || trucks[1].Number != 1 {
		t.Fatalf("trucks = %+v, want one per company", trucks)
	}
	order := map[string]any{"truckId": trucks[0].ID, "to": "kiel"}
	bob.want(404, "not found", "POST", "/api/quotes", order)
	anna.want(200, `"to":"kiel"`, "POST", "/api/quotes", order)
	order["key"] = "no uuid"
	anna.want(400, "UUID", "POST", "/api/trips", order)
	order["key"] = "00000000-0000-4000-8000-000000000001"
	bob.want(404, "not found", "POST", "/api/trips", order)
	anna.want(403, "", "POST", "/api/trips", order, "Sec-Fetch-Site", "cross-site")
	anna.want(200, "", "POST", "/api/trips", order, "Sec-Fetch-Site", "same-origin")
	if trip := bob.trucks()[0].Trip; trip == nil || trip.To != "kiel" {
		t.Errorf("trip = %+v, want everyone to see it", trip)
	}
}

func TestSessions(t *testing.T) {
	site, db := newSite(t)
	home, phone := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")

	_, _, res := home.call("POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	c := res.Cookies()[0]
	if !c.HttpOnly || c.SameSite != http.SameSiteLaxMode || c.Secure || c.MaxAge != sessionAge {
		t.Errorf("cookie on HTTP = %+v", c)
	}
	_, _, res = phone.call("POST", "/api/signin", login{"ANNA", "a long password"}, "X-Forwarded-Proto", "https")
	if c := res.Cookies()[0]; !c.Secure {
		t.Error("the cookie must be secure on HTTPS")
	}
	phone = newBrowser(t, site, "10.0.0.2") // the test site has no HTTPS to send that cookie to
	phone.want(200, "Anna Trans", "POST", "/api/signin", login{"anna", "a long password"})

	home.want(200, "", "POST", "/api/signout", nil)
	home.want(401, "", "GET", "/api/me", nil)
	phone.want(200, "anna", "GET", "/api/me", nil) // other devices stay signed in

	password, err := account.ResetPassword(t.Context(), db, "Anna")
	if err != nil {
		t.Fatal(err)
	}
	phone.want(401, "", "GET", "/api/me", nil)
	home.want(403, "wrong", "POST", "/api/signin", login{"anna", "a long password"})
	home.want(200, "", "POST", "/api/signin", login{"anna", password})

	if _, err := db.Exec(t.Context(), `UPDATE session SET expires_at = now() + interval '10 days'`); err != nil {
		t.Fatal(err)
	}
	if _, _, res := home.call("GET", "/api/me", nil); len(res.Cookies()) != 1 {
		t.Error("a visit must extend the session and its cookie")
	}
	if _, _, res := home.call("GET", "/api/me", nil); len(res.Cookies()) != 0 {
		t.Error("a second visit right after must not extend it again")
	}
	if _, err := db.Exec(t.Context(), `UPDATE session SET expires_at = now() - interval '1 second'`); err != nil {
		t.Fatal(err)
	}
	home.want(401, "", "GET", "/api/me", nil)
}

func TestSignUpRules(t *testing.T) {
	site, db := newSite(t)
	for i, tc := range []struct {
		change   func(*account.SignUp)
		contains string
	}{
		{func(s *account.SignUp) { s.Username = "ab" }, "username needs"},
		{func(s *account.SignUp) { s.Username = "anna<b>" }, "username needs"},
		{func(s *account.SignUp) { s.Password = "short" }, "password needs"},
		{func(s *account.SignUp) { s.Username, s.Password = "annaanna", "AnnaAnna" }, "must differ"},
		{func(s *account.SignUp) { s.Company = "  A " }, "company name needs"},
		{func(s *account.SignUp) { s.HomeCity = "atlantis" }, "home city"},
	} {
		in := signUp("anna", "Anna Trans", "prague")
		tc.change(&in)
		newBrowser(t, site, fmt.Sprint("10.0.1.", i)).want(422, tc.contains, "POST", "/api/signup", in)
	}
	var rows int
	if err := db.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM company) + (SELECT count(*) FROM account) + (SELECT count(*) FROM truck)`).Scan(&rows); err != nil || rows != 0 {
		t.Errorf("%d rows left behind, %v", rows, err)
	}
}

func TestGuessingIsLimited(t *testing.T) {
	site, _ := newSite(t)
	newBrowser(t, site, "10.0.0.1").want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	for i := range 10 { // from ever new addresses
		newBrowser(t, site, fmt.Sprint("10.0.2.", i)).want(403, "wrong", "POST", "/api/signin", login{"anna", "guess"})
	}
	newBrowser(t, site, "10.0.2.99").want(429, "too many", "POST", "/api/signin", login{"anna", "a long password"})
	newBrowser(t, site, "10.0.2.99").want(403, "wrong", "POST", "/api/signin", login{"nobody", "guess"})

	spam := newBrowser(t, site, "2001:db8::1")
	for i := range 5 {
		spam.want(200, "", "POST", "/api/signup", signUp(fmt.Sprint("spam", i), fmt.Sprint("Spam ", i), "prague"))
	}
	spam.ip = "2001:db8::ffff" // the same network
	spam.want(429, "too many", "POST", "/api/signup", signUp("spam9", "Spam 9", "prague"))
}
