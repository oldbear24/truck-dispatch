package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"os"
	"strings"
	"sync"
	"sync/atomic"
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

func TestMain(m *testing.M) {
	slog.SetDefault(slog.New(slog.NewTextHandler(io.MultiWriter(os.Stderr, &logged), nil)))
	testdb.Main(m)
}

// logged keeps what the server writes to its log during all tests.
var logged logBook

type logBook struct {
	mu   sync.Mutex
	text strings.Builder
}

func (l *logBook) Write(p []byte) (int, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.Write(p)
}

func (l *logBook) String() string {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.text.String()
}

type fakeRouter struct{}

func (fakeRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	return routing.Route{Meters: 1000, Drive: time.Hour, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: time.Hour}}}, nil
}

func newSite(t *testing.T) (*httptest.Server, *pgxpool.Pool) {
	t.Helper()
	site, db, _ := newSiteAt(t, nil)
	return site, db
}

// newSiteAt also takes a clock and returns the game, to let time pass. The map is
// small. A test about all cities, characters or secrets needs newWholeSite.
func newSiteAt(t *testing.T, now func() time.Time) (*httptest.Server, *pgxpool.Pool, *game.Game) {
	t.Helper()
	return newSiteWith(t, now, testdb.SmallMap)
}

// newWholeSite is the same with all cities.
func newWholeSite(t *testing.T, now func() time.Time) (*httptest.Server, *pgxpool.Pool, *game.Game) {
	t.Helper()
	return newSiteWith(t, now, nil)
}

func newSiteWith(t *testing.T, now func() time.Time, cities []string) (*httptest.Server, *pgxpool.Pool, *game.Game) {
	t.Helper()
	t.Parallel()
	db := testdb.New(t)
	g, err := game.New(t.Context(), db, fakeRouter{}, game.Config{Now: now, Cities: cities})
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(New(g, account.New(db, g), Config{TrustProxy: true}))
	t.Cleanup(site.Close)
	return site, db, g
}

// testClock moves only when a test says so. Live connections read it at any
// time, so a plain variable would not do.
type testClock struct{ at atomic.Int64 }

func newClock(at time.Time) *testClock {
	c := new(testClock)
	c.at.Store(at.UnixNano())
	return c
}

func (c *testClock) now() time.Time          { return time.Unix(0, c.at.Load()).UTC() }
func (c *testClock) advance(d time.Duration) { c.at.Add(int64(d)) }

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
	return b.live().Trucks
}

// live returns the first live message, which holds the whole world.
func (b *browser) live() liveMessage {
	b.t.Helper()
	return b.listen()()
}

// listen opens a live connection and returns a function that waits for its
// next message.
func (b *browser) listen() func() liveMessage {
	b.t.Helper()
	conn, _, err := websocket.Dial(b.t.Context(), b.site.URL+"/api/live", &websocket.DialOptions{HTTPClient: &b.Client})
	if err != nil {
		b.t.Fatal(err)
	}
	b.t.Cleanup(func() { conn.CloseNow() })
	return func() (m liveMessage) {
		b.t.Helper()
		ctx, cancel := context.WithTimeout(b.t.Context(), 20*time.Second)
		defer cancel()
		if err := wsjson.Read(ctx, conn, &m); err != nil {
			b.t.Fatal(err)
		}
		return m
	}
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
	if len(trucks) != 4 || trucks[0].CompanyName != "Anna Trans" || trucks[2].CompanyName != "Other" || trucks[2].Number != 1 {
		t.Fatalf("trucks = %+v, want a truck and a van per company", trucks)
	}
	for i, k := range trucks {
		if i%2 == 0 && (k.Type != "truck" || k.Name != "Božena") || i%2 == 1 && (k.Type != "van" || k.Name != "Flea" || k.Number != 2) {
			t.Errorf("vehicle %d = %+v", i, k)
		}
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

func TestFreightAndMoney(t *testing.T) {
	site, db := newSite(t)
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	anna.want(200, `[{"id":`, "GET", "/api/market", nil) // a new company finds loads at home

	var id int64
	if err := db.QueryRow(t.Context(), `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ('prague', 'kiel', 'prague-malesice', 'kiel-wellsee', 'steel', 24, 123400, 1000, now() + interval '1 hour', now() + interval '1 day') RETURNING id`).Scan(&id); err != nil {
		t.Fatal(err)
	}
	anna.want(200, `"to":"kiel","fromPlace":"prague-malesice","toPlace":"kiel-wellsee","cargo":"steel","tonnes":24,"reward":123400`, "GET", "/api/market", nil)

	trucks := anna.trucks()
	order := map[string]any{"truckId": trucks[0].ID, "freightId": id, "key": "00000000-0000-4000-8000-000000000001"}
	bob.want(409, "no longer available", "POST", "/api/trips", map[string]any{
		"truckId": trucks[2].ID, "freightId": id, "key": "00000000-0000-4000-8000-000000000002"})
	anna.want(409, "another type of vehicle", "POST", "/api/quotes", map[string]any{"truckId": trucks[1].ID, "freightId": id})
	anna.want(200, `"income":123400,"penalty":0`, "POST", "/api/quotes", map[string]any{"truckId": trucks[0].ID, "freightId": id})
	anna.want(200, "", "POST", "/api/trips", order)
	anna.want(200, "", "POST", "/api/trips", order) // the answer to the first one got lost
	// The event worker does not run here, so Kiel has nothing. The van is still in Prague.
	if _, text, _ := anna.call("GET", "/api/market", nil); strings.Contains(text, `"from":"kiel"`) || !strings.Contains(text, `"vehicle":"van","training":false,"from":"prague","to":"prague"`) {
		t.Errorf("market = %s", text)
	}

	if trip := anna.trucks()[0].Trip; trip == nil || trip.Reward == nil || *trip.Reward != 123_400 || trip.DueAt == nil {
		t.Errorf("own trip = %+v, want its reward and due time", trip)
	}
	if trip := bob.trucks()[0].Trip; trip == nil || trip.Cargo == nil || *trip.Cargo != "steel" || trip.Reward != nil || trip.DueAt != nil || trip.Income != nil {
		t.Errorf("trip of a rival = %+v, want the cargo without reward and due time", trip)
	}

	if _, err := db.Exec(t.Context(), `WITH t AS (INSERT INTO money_transaction (company_id, at, kind)
			SELECT id, now(), 'trip_costs' FROM company WHERE name = 'Anna Trans' RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', -1100000), ('fuel', 1100000)) AS e (account, amount)`); err != nil {
		t.Fatal(err)
	}
	if a, b := anna.live().Balance, bob.live().Balance; a != -100_000 || b != 1_000_000 {
		t.Errorf("balances = %d and %d, want each player's own", a, b)
	}
	anna.want(200, `{"balance":-100000,"transactions":[{`, "GET", "/api/finance", nil)
	bob.want(200, `{"balance":1000000,"transactions":[{`, "GET", "/api/finance", nil)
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
