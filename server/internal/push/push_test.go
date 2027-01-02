package push

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

func TestMain(m *testing.M) { testdb.Main(m) }

type fakeRouter struct{}

// Every road takes 4 game hours, which is one real hour.
func (fakeRouter) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	return routing.Route{Meters: 300_000, Drive: 4 * time.Hour, Points: []routing.Point{{LonLat: from}, {LonLat: to, Drive: 4 * time.Hour}}}, nil
}

type fakeClock struct {
	mu sync.Mutex
	t  time.Time
}

func (c *fakeClock) now() time.Time {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.t
}

func (c *fakeClock) set(t time.Time) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.t = t
}

// standIn takes the place of all push services.
type standIn struct {
	mu       sync.Mutex
	got      []delivery
	status   int           // of the answers
	header   http.Header   // the same
	hold     chan struct{} // if set, answers wait for it
	browsers map[string]browser
}

type delivery struct {
	message
	endpoint string
	header   http.Header
}

func (p *standIn) RoundTrip(r *http.Request) (*http.Response, error) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}
	p.mu.Lock()
	hold := p.hold
	p.mu.Unlock()
	if hold != nil {
		select {
		case <-hold:
		case <-r.Context().Done():
			return nil, r.Context().Err()
		}
	}
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.status == 0 {
		return nil, fmt.Errorf("no way to %s", r.URL.Host)
	}
	d := delivery{endpoint: r.URL.String(), header: r.Header}
	if b, ok := p.browsers[d.endpoint]; ok {
		text, err := b.read(body)
		if err != nil {
			return nil, err
		}
		if err := json.Unmarshal([]byte(text), &d.message); err != nil {
			return nil, err
		}
	}
	p.got = append(p.got, d)
	return &http.Response{StatusCode: p.status, Header: p.header, Body: http.NoBody, Request: r}, nil
}

func (p *standIn) answer(status int, header ...string) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.status, p.header = status, http.Header{}
	for i := 0; i < len(header); i += 2 {
		p.header.Set(header[i], header[i+1])
	}
}

func (p *standIn) take() []delivery {
	p.mu.Lock()
	defer p.mu.Unlock()
	got := p.got
	p.got = nil
	return got
}

type world struct {
	t        *testing.T
	db       *pgxpool.Pool
	clock    *fakeClock
	game     *game.Game
	accounts *account.Accounts
	push     *Service
	service  *standIn
	devices  int
}

// newWorld begins on a Monday at noon in Prague.
func newWorld(t *testing.T) *world {
	t.Helper()
	t.Parallel()
	w := &world{t: t, db: testdb.New(t), clock: &fakeClock{t: at(t, "2027-01-04 12:00 +0100")},
		service: &standIn{browsers: map[string]browser{}}}
	w.service.answer(http.StatusCreated)
	var err error
	if w.game, err = game.New(t.Context(), w.db, fakeRouter{}, game.Config{Now: w.clock.now, Cities: testdb.SmallMap}); err != nil {
		t.Fatal(err)
	}
	w.accounts = account.New(w.db, w.game)
	w.push = w.server()
	return w
}

// server starts the notifications on the same database, as after a restart or
// for a second worker.
func (w *world) server() *Service {
	w.t.Helper()
	s, err := New(w.t.Context(), w.db, Config{Now: w.game.Now, Client: &http.Client{Transport: w.service}})
	if err != nil {
		w.t.Fatal(err)
	}
	return s
}

func (w *world) must(err error) {
	w.t.Helper()
	if err != nil {
		w.t.Fatal(err)
	}
}

func (w *world) exec(sql string, args ...any) {
	w.t.Helper()
	_, err := w.db.Exec(w.t.Context(), sql, args...)
	w.must(err)
}

func (w *world) number(sql string, args ...any) (n int64) {
	w.t.Helper()
	w.must(w.db.QueryRow(w.t.Context(), sql, args...).Scan(&n))
	return n
}

type player struct {
	w                       *world
	name, token             string
	account, company, truck int64
}

const password = "a long password"

// player founds a company in Prague.
func (w *world) player(name string) *player {
	w.t.Helper()
	token, _, err := w.accounts.SignUp(w.t.Context(), account.SignUp{Username: name, Password: password, Company: name + " Trans", HomeCity: "prague"}, name)
	w.must(err)
	p := &player{w: w, name: name, token: token}
	w.must(w.db.QueryRow(w.t.Context(), `SELECT a.id, a.company_id, k.id FROM account a JOIN truck k ON k.company_id = a.company_id AND k.type = 'truck' WHERE username = $1`,
		name).Scan(&p.account, &p.company, &p.truck))
	return p
}

func (p *player) signIn() string {
	p.w.t.Helper()
	token, err := p.w.accounts.SignIn(p.w.t.Context(), p.name, password, p.name)
	p.w.must(err)
	return token
}

// device says yes on the device with a session, and returns its endpoint.
func (p *player) device(token string) string {
	p.w.t.Helper()
	p.w.devices++
	in := p.w.subscription(fmt.Sprintf("https://fcm.googleapis.com/fcm/send/%s-%d", p.name, p.w.devices))
	p.w.must(p.w.push.Subscribe(p.w.t.Context(), p.account, account.SessionKey(token), in, "https://trucks.example"))
	return in.Endpoint
}

func (w *world) subscription(endpoint string) (in Subscription) {
	b := newBrowser(w.t)
	w.service.mu.Lock()
	w.service.browsers[endpoint] = b
	w.service.mu.Unlock()
	in.Endpoint, in.TimeZone = endpoint, "Europe/Prague"
	in.Keys.P256dh = base64.RawURLEncoding.EncodeToString(b.key.PublicKey().Bytes())
	in.Keys.Auth = base64.RawURLEncoding.EncodeToString(b.auth)
	return in
}

func (p *player) change(change func(*Settings)) {
	p.w.t.Helper()
	v, err := p.w.push.State(p.w.t.Context(), p.account, account.SessionKey(p.token))
	p.w.must(err)
	change(&v.Settings)
	p.w.must(p.w.push.Change(p.w.t.Context(), p.account, v.Settings))
}

// another adds a truck in the same place.
func (p *player) another() int64 {
	p.w.t.Helper()
	driver := p.w.number(`INSERT INTO driver (company_id, name, age, face, home_city, is_owner, can_leave, wage, traits, hours, hours_at, ready_at)
		SELECT company_id, 'Another', 40, 1, home_city, false, true, 100, '{}', hours, hours_at, ready_at FROM driver WHERE id = (SELECT driver_id FROM truck WHERE id = $1) RETURNING id`, p.truck)
	id := p.w.number(`INSERT INTO truck (company_id, number, type, model, name, city_id, place_id, driver_id, is_inherited, since, tank_ml, tank_value)
		SELECT company_id, n, type, model, 'Truck ' || n, city_id, place_id, $3, false, since, tank_ml, tank_value FROM truck, (SELECT max(number) + 1 AS n FROM truck WHERE company_id = $2) WHERE id = $1 RETURNING id`, p.truck, p.company, driver)
	p.w.exec(`INSERT INTO trailer (company_id, number, kind, truck_id, comes_with, is_inherited, since) VALUES ($1, $2::int, 'curtain', $2::bigint, $2::bigint, false, $3)`, p.company, id, p.w.clock.now())
	return id
}

func (w *world) newKey() string {
	w.devices++
	return fmt.Sprintf("00000000-0000-4000-8000-%012d", w.devices)
}

// drive sends a truck without a load.
func (p *player) drive(truck int64, to string) {
	p.w.t.Helper()
	p.w.must(p.w.game.Dispatch(p.w.t.Context(), p.company, game.Order{TruckID: truck, To: to}, p.w.newKey()))
}

// offer puts a load on the market that has to be there after some real time.
func (w *world) offer(from, to string, reward int, within time.Duration) int64 {
	w.t.Helper()
	now := w.clock.now()
	return w.number(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		SELECT $1, $2, (SELECT min(id) FROM place WHERE city_id = $1), (SELECT min(id) FROM place WHERE city_id = $2), 'steel', 24, $3, 300000, $4, $5 RETURNING id`,
		from, to, reward, now.Add(48*time.Hour), now.Add(within))
}

func (p *player) carry(truck, load int64) {
	p.w.t.Helper()
	p.w.must(p.w.game.Dispatch(p.w.t.Context(), p.company, game.Order{TruckID: truck, FreightID: load}, p.w.newKey()))
}

func (p *player) book(truck, load int64) {
	p.w.t.Helper()
	p.w.must(p.w.game.Book(p.w.t.Context(), p.company, truck, load, p.w.newKey()))
}

// arrive lets time pass until the next truck of all arrives, and the game deal
// with it.
func (w *world) arrive() {
	w.t.Helper()
	var next time.Time
	w.must(w.db.QueryRow(w.t.Context(), `SELECT min(arrives_at) FROM trip WHERE state = 'active'`).Scan(&next))
	w.clock.set(next)
	w.process()
}

func (w *world) process() {
	w.t.Helper()
	_, err := w.game.ProcessDue(w.t.Context())
	w.must(err)
}

func (w *world) at(text string) {
	w.t.Helper()
	w.clock.set(at(w.t, text))
}

// sent lets the notifications work and returns what the push services got.
func (w *world) sent() []delivery {
	w.t.Helper()
	w.must(w.push.Work(w.t.Context()))
	return w.service.take()
}

func (w *world) want(texts ...string) []delivery {
	w.t.Helper()
	got := w.sent()
	var have []string
	for _, d := range got {
		have = append(have, d.Title+" | "+d.Body+" | "+d.Open)
	}
	slices.Sort(have)
	slices.Sort(texts)
	if !slices.Equal(have, texts) {
		w.t.Fatalf("got\n\t%s\nwant\n\t%s", strings.Join(have, "\n\t"), strings.Join(texts, "\n\t"))
	}
	return got
}

func (p *player) freightPanel(city string) string {
	return "/freight?from=" + city + "&truck=" + strconv.FormatInt(p.truck, 10)
}

func (p *player) lastTrip() string {
	return "/trips/" + strconv.FormatInt(p.w.number(`SELECT max(t.id) FROM trip t WHERE t.truck_id = $1 AND t.state = 'done'`, p.truck), 10)
}

func TestNothingWithoutAYes(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.drive(p.truck, "berlin")
	w.arrive()
	w.want()
	v, err := w.push.State(t.Context(), p.account, account.SessionKey(p.token))
	w.must(err)
	if v.IsOn || v.Others != 0 || len(unbase64(t, v.Key)) != 65 {
		t.Errorf("state = %+v, want a key and nothing else", v)
	}
	// What happened before the yes is not told afterwards.
	p.device(p.token)
	w.want()
	v, err = w.push.State(t.Context(), p.account, account.SessionKey(p.token))
	w.must(err)
	if want := (Settings{true, false, true, true, true, 1320, 420, true, "Europe/Prague"}); !v.IsOn || v.Settings != want {
		t.Errorf("state = %+v, want it on with the settings %+v", v, want)
	}
}

func TestPlayersChoose(t *testing.T) {
	w := newWorld(t)
	p, rival := w.player("anna"), w.player("ben")
	endpoint := p.device(p.token)
	rival.device(rival.token)

	p.drive(p.truck, "berlin")
	w.arrive()
	d := w.want("Božena waits in Berlin | It has no next load. | " + p.freightPanel("berlin"))[0]
	if d.endpoint != endpoint || d.header.Get("Urgency") != "high" || d.header.Get("TTL") != "21600" ||
		d.header.Get("Content-Encoding") != "aes128gcm" {
		t.Errorf("delivery = %+v", d)
	}
	if c := checkToken(t, d.header.Get("Authorization")); c.Audience != "https://fcm.googleapis.com" || c.Subject != "https://trucks.example" {
		t.Errorf("claims = %+v", c)
	}
	w.want() // only once

	// A truck that goes on is not a reason by default.
	p.carry(p.truck, w.offer("berlin", "hamburg", 200_000, 48*time.Hour))
	p.book(p.truck, w.offer("hamburg", "kiel", 200_000, 48*time.Hour))
	w.arrive()
	w.want()
	p.change(func(o *Settings) { o.Waiting, o.Moving, o.Quiet = false, true, false })
	p.book(p.truck, w.offer("kiel", "berlin", 200_000, 48*time.Hour))
	w.arrive()
	d = w.want("Božena has arrived in Kiel | It goes on to Berlin. | /trucks/" + strconv.FormatInt(p.truck, 10))[0]
	if d.header.Get("Urgency") != "normal" {
		t.Errorf("urgency = %q for a truck that needs nothing", d.header.Get("Urgency"))
	}
	w.arrive() // and now it waits, which the player does not want to know
	w.want()

	// Whoever has a plan for it does not hear that it waits, also if it rests first.
	p.change(func(o *Settings) { o.Waiting = true })
	p.drive(p.truck, "prague")
	draft, err := w.game.SaveDraft(t.Context(), p.company, p.truck, 0, []game.DraftStep{{Kind: game.StepRest, Until: w.clock.now().Add(40 * time.Hour).UnixMilli()}, {Kind: game.StepDrive, To: "berlin"}})
	w.must(err)
	w.must(w.game.BookDraft(t.Context(), p.company, p.truck, draft.Version, []sim.Money{0, 0}, "00000000-0000-4000-8000-0000000000d1"))
	w.arrive()
	w.want("Božena has arrived in Prague | It goes on to Berlin. | /trucks/" + strconv.FormatInt(p.truck, 10))
	step := ""
	w.must(w.db.QueryRow(t.Context(), `SELECT idempotency_key::text FROM booking WHERE state = 'waiting'`).Scan(&step))
	w.must(w.game.CancelStep(t.Context(), p.company, p.truck, step, 0))
	p.change(func(o *Settings) { o.Waiting = false })
	p.drive(p.truck, "berlin")
	w.arrive()
	w.want()

	// Late, too cheap, and both. An empty trip is no trouble, although it costs money.
	p.drive(p.truck, "prague")
	w.arrive()
	w.want()
	p.carry(p.truck, w.offer("prague", "berlin", 200_000, time.Hour))
	w.arrive()
	w.want("Božena has arrived in Berlin | The delivery was late. | " + p.lastTrip())
	p.carry(p.truck, w.offer("berlin", "prague", 100, 48*time.Hour))
	w.arrive()
	w.want("Božena has arrived in Prague | The trip lost money. | " + p.lastTrip())
	p.change(func(o *Settings) { o.Waiting = true })
	p.carry(p.truck, w.offer("prague", "berlin", 100, time.Hour))
	w.arrive()
	w.want("Božena waits in Berlin | It has no next load. The delivery was late and lost money. | " + p.freightPanel("berlin"))
	p.change(func(o *Settings) { o.Trouble = false })
	p.carry(p.truck, w.offer("berlin", "prague", 100, time.Hour))
	w.arrive()
	w.want("Božena waits in Prague | It has no next load. | " + p.freightPanel("prague"))
}

// A leased truck goes back to the dealer when it arrives. Then it neither waits
// nor moves, and the message about the lease is enough.
func TestVehicleThatIsGone(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	p.change(func(o *Settings) { o.Moving = true })
	truck := p.another()
	lease := func(truck int64) {
		w.exec(`INSERT INTO lease (truck_id, deposit, payment, days, next_at, missed) VALUES ($1, 1000000, 60000, 7, $2, 2)`, truck, w.clock.now().Add(1000*time.Hour))
	}
	p.drive(truck, "berlin")
	lease(truck)
	w.arrive()
	w.want("A message for your company | Open the game to read it. | /")

	// Trouble is still trouble.
	late := p.another()
	p.carry(late, w.offer("prague", "berlin", 200_000, time.Minute))
	lease(late)
	w.arrive()
	w.want("News from the road | 1 delivery was late. There is news from the game. | /")
	if n := w.number(`SELECT count(*) FROM truck WHERE gone_at IS NOT NULL`); n != 2 {
		t.Errorf("%d vehicles went back", n)
	}
}

func TestNewsFromTheAdmin(t *testing.T) {
	w := newWorld(t)
	p, rival, silent := w.player("anna"), w.player("ben"), w.player("cleo")
	p.device(p.token)
	rival.device(rival.token)
	silent.device(silent.token)
	silent.change(func(o *Settings) { o.News = false })
	nothing := func(pgx.Tx, game.News) error { return nil }

	w.must(w.game.Announce(t.Context(), game.News{Text: "A secret surprise is coming."}, nothing))
	w.must(pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.game.Tell(t.Context(), tx, silent.company, "Your fine is 300 EUR.") }))
	const all = "News in Truck Dispatch | Open the game to read it. | /"
	w.want(all, all)
	w.want()
	w.must(pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return w.game.Tell(t.Context(), tx, p.company, "Your fine is 300 EUR.") }))
	w.want("A message for your company | Open the game to read it. | /")

	// Planned news come when they start, and not if they are over by then.
	starts := w.clock.now().Add(time.Hour)
	w.must(w.game.Announce(t.Context(), game.News{Text: "Later", StartsAt: starts.UnixMilli()}, nothing))
	w.want()
	w.clock.set(starts)
	w.process()
	w.want(all, all)
	w.must(w.game.Announce(t.Context(), game.News{Text: "Short", StartsAt: starts.Add(time.Hour).UnixMilli(), EndsAt: new(starts.Add(2 * time.Hour).UnixMilli())}, nothing))
	w.clock.set(starts.Add(3 * time.Hour))
	w.process()
	w.want()
	if n := w.number(`SELECT count(*) FROM news WHERE NOT told`); n != 0 {
		t.Errorf("%d messages are still waiting", n)
	}
}

func TestQuietNightAndOneSummary(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	second, third := p.another(), p.another()

	w.at("2027-01-04 21:30 +0100")
	p.carry(p.truck, w.offer("prague", "berlin", 200_000, time.Hour))
	p.drive(second, "berlin")
	p.drive(third, "hamburg")
	w.arrive() // after 22:00
	w.want()
	w.arrive()
	w.want()
	w.must(w.game.Announce(t.Context(), game.News{Text: "At night"}, func(pgx.Tx, game.News) error { return nil }))
	w.want()
	w.at("2027-01-05 06:59 +0100")
	w.process()
	w.want()
	w.push = w.server() // a restart in between
	w.at("2027-01-05 07:00 +0100")
	d := w.want("News from the road | Božena, Truck 3 and Truck 4 wait for a load. 1 delivery was late. There is news from the game. | /")[0]
	if d.Tag != "summary" {
		t.Errorf("tag = %q", d.Tag)
	}
	w.want()

	// Another player lives where it is afternoon.
	w.at("2027-01-05 21:30 +0100")
	far := w.player("cleo")
	far.device(far.token)
	far.change(func(o *Settings) { o.TimeZone = "America/New_York" })
	far.drive(far.truck, "berlin")
	w.arrive()
	w.want("Božena waits in Berlin | It has no next load. | " + far.freightPanel("berlin"))
}

func TestNothingInTheMorning(t *testing.T) {
	w := newWorld(t)
	silent, early, busy := w.player("anna"), w.player("ben"), w.player("cleo")
	for _, p := range []*player{silent, early, busy} {
		p.device(p.token)
	}
	silent.change(func(o *Settings) { o.Morning = false })
	w.at("2027-01-04 21:30 +0100")
	for _, p := range []*player{silent, early, busy} {
		p.drive(p.truck, "berlin")
	}
	w.arrive()
	w.want()
	// One has seen it at night, and one has sent the truck on without looking.
	w.at("2027-01-05 02:00 +0100")
	if _, err := w.accounts.Here(t.Context(), early.account); err != nil {
		t.Fatal(err)
	}
	busy.drive(busy.truck, "prague")
	w.at("2027-01-05 07:00 +0100")
	w.exec(`UPDATE trip SET told = true`) // the way back is not what this is about
	w.exec(`UPDATE game_event SET done_at = now() WHERE done_at IS NULL`)
	w.want()
	if n := w.number(`SELECT count(*) FROM push_held`); n != 0 {
		t.Errorf("%d notes are left", n)
	}

	// Without quiet hours it rings at night too.
	silent.change(func(o *Settings) { o.Quiet = false })
	w.at("2027-01-05 23:00 +0100")
	w.exec(`INSERT INTO news (text, starts_at) VALUES ('Night', $1)`, w.clock.now())
	w.want("News in Truck Dispatch | Open the game to read it. | /")
}

func TestOneMessageAfterDowntime(t *testing.T) {
	w := newWorld(t)
	p, single := w.player("anna"), w.player("ben")
	p.device(p.token)
	single.device(single.token)
	p.change(func(o *Settings) { o.Quiet, o.Moving = false, true })
	single.change(func(o *Settings) { o.Quiet = false })
	second := p.another()
	single.drive(single.truck, "berlin")
	p.drive(p.truck, "berlin")
	p.book(p.truck, w.offer("berlin", "hamburg", 200_000, 48*time.Hour))
	p.carry(second, w.offer("prague", "berlin", 200_000, time.Hour))

	w.clock.set(w.clock.now().Add(20 * time.Hour)) // nobody was there
	w.push = w.server()
	w.want() // the game has not caught up yet, and tells nothing half
	// It wakes the notifications after every single event.
	looks := 0
	w.game.OnTruckChange = func(int64) {
		looks++
		w.must(w.push.Work(t.Context()))
	}
	w.process()
	if looks < 10 {
		t.Errorf("only %d looks, so this proves nothing", looks)
	}
	w.want("News from the road | Božena and Truck 3 wait for a load. 1 trip has ended and the next one has begun. 1 delivery was late. | /",
		"Božena waits in Berlin | It has no next load. | "+single.freightPanel("berlin"))
}

func TestDevicesEndWithTheirSession(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	first := p.device(p.token)
	phone := p.signIn()
	second := p.device(phone)
	endpoints := func() (all []string) {
		t.Helper()
		w.exec(`INSERT INTO news (text, starts_at) VALUES ('Hello', $1)`, w.clock.now())
		for _, d := range w.sent() {
			all = append(all, d.endpoint)
		}
		slices.Sort(all)
		return all
	}
	want := func(what string, want ...string) {
		t.Helper()
		if got := endpoints(); !slices.Equal(got, want) {
			t.Errorf("%s: messages to %v, want %v", what, got, want)
		}
	}
	want("two devices", first, second)
	v, err := w.push.State(t.Context(), p.account, account.SessionKey(phone))
	if err != nil || !v.IsOn || v.Others != 1 {
		t.Errorf("state = %+v, %v", v, err)
	}

	// A message that waits for a second try goes too.
	w.service.answer(http.StatusServiceUnavailable)
	endpoints()
	w.must(w.accounts.SignOut(t.Context(), phone))
	if n := w.number(`SELECT count(*) FROM push_message`); n != 1 {
		t.Errorf("%d messages wait, want only the one for the other device", n)
	}
	w.exec(`DELETE FROM push_message`)
	w.service.answer(http.StatusCreated)
	want("after signing out on the phone", first)

	w.must(w.push.Unsubscribe(t.Context(), account.SessionKey(p.token)))
	want("after turning it off")

	nothing := func(pgx.Tx, string) error { return nil }
	p.device(p.token)
	if _, err := w.accounts.GivePassword(t.Context(), p.account, nothing); err != nil {
		t.Fatal(err)
	}
	want("after a new password")

	other := w.player("ben")
	other.device(other.token)
	w.must(w.accounts.Lock(t.Context(), other.account, "cheating", func(pgx.Tx, string, *string, string) error { return nil }))
	want("after a lock")

	last := w.player("cleo")
	last.device(last.token)
	w.clock.set(w.clock.now().Add(account.SessionLength + time.Hour))
	w.exec(`UPDATE game_event SET done_at = now()`) // markets of a month do not matter here
	want("after the session has expired")
	if n := w.number(`SELECT count(*) FROM push_device`); n != 0 {
		t.Errorf("%d devices are left", n)
	}
}

func TestSubscribing(t *testing.T) {
	w := newWorld(t)
	p, next := w.player("anna"), w.player("ben")
	session := account.SessionKey(p.token)
	good := w.subscription("https://web.push.apple.com/one")
	for name, change := range map[string]func(*Subscription){
		"inside the own network": func(in *Subscription) { in.Endpoint = "https://db:5432/" },
		"no HTTPS":               func(in *Subscription) { in.Endpoint = "http://web.push.apple.com/one" },
		"no key":                 func(in *Subscription) { in.Keys.P256dh = "" },
		"a key off the curve": func(in *Subscription) {
			in.Keys.P256dh = base64.RawURLEncoding.EncodeToString(append([]byte{4}, make([]byte, 64)...))
		},
		"a short secret": func(in *Subscription) { in.Keys.Auth = "AAAA" },
		"no time zone":   func(in *Subscription) { in.TimeZone = "" },
	} {
		in := good
		change(&in)
		if err := w.push.Subscribe(t.Context(), p.account, session, in, ""); err == nil {
			t.Errorf("%s: accepted", name)
		}
	}
	if err := w.push.Subscribe(t.Context(), p.account, account.SessionKey("made up"), good, ""); err != account.ErrNoSession {
		t.Errorf("without a session: %v", err)
	}
	if err := w.push.Subscribe(t.Context(), next.account, session, good, ""); err != account.ErrNoSession {
		t.Errorf("with the session of another player: %v", err)
	}
	if n := w.number(`SELECT (SELECT count(*) FROM push_device) + (SELECT count(*) FROM push_setting)`); n != 0 {
		t.Fatalf("%d rows after refused requests", n)
	}

	// Every start of the game sends the same again, with the time zone of now.
	w.must(w.push.Subscribe(t.Context(), p.account, session, good, ""))
	p.change(func(o *Settings) { o.Moving = true })
	good.TimeZone = "Asia/Tokyo"
	w.must(w.push.Subscribe(t.Context(), p.account, session, good, ""))
	v, err := w.push.State(t.Context(), p.account, session)
	if err != nil || !v.IsOn || v.Others != 0 || !v.Settings.Moving || v.Settings.TimeZone != "Asia/Tokyo" {
		t.Errorf("state = %+v, %v", v, err)
	}
	// Another player takes over the browser.
	w.must(w.push.Subscribe(t.Context(), next.account, account.SessionKey(next.token), good, ""))
	if v, err := w.push.State(t.Context(), p.account, session); err != nil || v.IsOn {
		t.Errorf("the player before still has it on: %+v, %v", v, err)
	}
	// Nobody collects devices.
	for range maxDevices + 2 {
		p.w.exec(`INSERT INTO session VALUES ($1, $2, $3)`, account.SessionKey(w.newKey()), p.account, w.clock.now().Add(time.Hour))
	}
	rows, err := w.db.Query(t.Context(), `SELECT token_hash FROM session WHERE account_id = $1`, p.account)
	w.must(err)
	sessions, err := pgx.CollectRows(rows, pgx.RowTo[[]byte])
	w.must(err)
	for i, session := range sessions {
		w.must(w.push.Subscribe(t.Context(), p.account, session, w.subscription(fmt.Sprintf("https://web.push.apple.com/many-%d", i)), ""))
	}
	if n := w.number(`SELECT count(*) FROM push_device d JOIN session s ON s.token_hash = d.session_hash WHERE s.account_id = $1`, p.account); n != maxDevices {
		t.Errorf("%d devices, want %d", n, maxDevices)
	}

	for name, o := range map[string]Settings{
		"no time zone":    standard(""),
		"minus one":       {TimeZone: "UTC", QuietFrom: -1},
		"25 o'clock":      {TimeZone: "UTC", QuietTo: 25 * 60},
		"no length":       {TimeZone: "UTC", Quiet: true, QuietFrom: 60, QuietTo: 60},
		"not a time zone": standard("Mars/Olympus"),
	} {
		if err := w.push.Change(t.Context(), p.account, o); err == nil {
			t.Errorf("settings with %s: accepted", name)
		}
	}
}

func TestPushServiceInTrouble(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	news := func() {
		t.Helper()
		w.exec(`INSERT INTO news (text, starts_at) VALUES ('Hello', $1)`, w.clock.now())
	}
	waits := func() int64 { t.Helper(); return w.number(`SELECT count(*) FROM push_message`) }
	const hello = "News in Truck Dispatch | Open the game to read it. | /"
	later := func(d time.Duration) {
		t.Helper()
		w.clock.set(w.clock.now().Add(d))
		w.process()
	}

	// It tries again after a while, and not at once.
	news()
	w.service.answer(0) // no connection
	w.want()
	w.service.answer(http.StatusCreated)
	w.want()
	later(31 * time.Second)
	w.want(hello)
	if waits() != 0 {
		t.Error("a delivered message is still there")
	}

	// It waits as long as the service asks for.
	news()
	w.service.answer(http.StatusTooManyRequests, "Retry-After", "600")
	w.sent()
	w.service.answer(http.StatusCreated)
	later(9 * time.Minute)
	w.want()
	later(time.Minute)
	w.want(hello)

	// It gives up in the end.
	news()
	w.service.answer(http.StatusInternalServerError)
	tries := 0
	for range 20 {
		tries += len(w.sent())
		later(35 * time.Minute)
	}
	if tries != attempts || waits() != 0 {
		t.Errorf("%d tries and %d messages left, want %d and none", tries, waits(), attempts)
	}

	// A message that nobody could deliver in time is not worth anything any more.
	w.at("2027-01-05 21:50 +0100")
	w.process()
	news()
	w.sent()
	w.service.answer(http.StatusCreated)
	later(11 * time.Minute)
	w.want()
	if waits() != 0 {
		t.Error("the message rings in the next morning")
	}

	// Refused for good, but the device may be fine.
	w.at("2027-01-06 12:00 +0100")
	w.process()
	news()
	w.service.answer(http.StatusBadRequest)
	w.sent()
	if waits() != 0 || w.number(`SELECT count(*) FROM push_device`) != 1 {
		t.Error("after a refusal, the message should go and the device stay")
	}

	// A redirect leads nowhere.
	news()
	w.service.answer(http.StatusTemporaryRedirect, "Location", "http://127.0.0.1:5432/")
	if got := w.sent(); len(got) != 1 {
		t.Errorf("%d requests, want one that follows nothing", len(got))
	}

	// The browser is gone.
	news()
	w.service.answer(http.StatusGone)
	w.sent()
	if waits() != 0 || w.number(`SELECT count(*) FROM push_device`) != 0 {
		t.Error("the device is still there")
	}
}

func TestTwoWorkersAndACrash(t *testing.T) {
	w := newWorld(t)
	var players []*player
	for i := range 8 {
		p := w.player(fmt.Sprintf("player%d", i))
		p.device(p.token)
		p.drive(p.truck, "berlin")
		players = append(players, p)
	}
	w.arrive()
	servers := []*Service{w.push, w.server(), w.server()}
	if a, b := publicKey(servers[0].key), publicKey(servers[1].key); a != b {
		t.Fatalf("two servers use the keys %s and %s", a, b)
	}
	var all sync.WaitGroup
	for range 4 {
		for _, s := range servers {
			all.Go(func() {
				if err := s.Work(t.Context()); err != nil {
					t.Error(err)
				}
			})
		}
	}
	all.Wait()
	var want []string
	for _, p := range players {
		want = append(want, "Božena waits in Berlin | It has no next load. | "+p.freightPanel("berlin"))
	}
	w.want(want...)

	// A server stops while it is sending. Another one finishes the work later.
	w.exec(`INSERT INTO news (company_id, text, starts_at) VALUES ($1, 'Hello', $2)`, players[0].company, w.clock.now())
	w.must(w.push.collect(t.Context()))
	if jobs, err := w.push.claim(t.Context()); err != nil || len(jobs) != 1 {
		t.Fatalf("jobs = %v, %v", jobs, err)
	}
	w.push = w.server()
	w.want()
	w.clock.set(w.clock.now().Add(lease))
	w.want("A message for your company | Open the game to read it. | /")
}

type crashes struct{}

func (crashes) RoundTrip(*http.Request) (*http.Response, error) { panic("a mistake") }

// A crash with one message stops neither the server nor the others. The message comes again a minute later.
func TestACrashWhileSending(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	usual := w.push.client.Transport
	w.push.client.Transport = crashes{}
	w.exec(`INSERT INTO news (company_id, text, starts_at) VALUES ($1, 'Hello', $2)`, p.company, w.clock.now())
	w.must(w.push.Work(t.Context()))
	w.push.client.Transport = usual
	w.want()
	w.clock.set(w.clock.now().Add(lease))
	w.want("A message for your company | Open the game to read it. | /")
}

func TestGameDoesNotWait(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	hold := make(chan struct{})
	w.service.hold = hold
	w.game.OnTruckChange = func(int64) { w.push.Wake() }
	ctx, stop := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { w.push.Run(ctx); close(done) }()

	p.drive(p.truck, "berlin")
	w.arrive()
	for w.number(`SELECT count(*) FROM push_message WHERE attempts = 1`) == 0 {
		time.Sleep(5 * time.Millisecond) // until the push service holds the message
	}
	p.drive(p.truck, "prague")
	w.arrive() // would hang here
	if n := w.number(`SELECT count(*) FROM trip WHERE state = 'done'`); n != 2 {
		t.Errorf("%d trips are done, want 2", n)
	}
	close(hold)
	for w.number(`SELECT (SELECT count(*) FROM push_message) + (SELECT count(*) FROM trip WHERE NOT told)`) > 0 { // at one moment
		time.Sleep(5 * time.Millisecond)
	}
	stop()
	<-done
	if got := w.service.take(); len(got) != 2 {
		t.Errorf("%d messages, want 2", len(got))
	}
}

func TestTestButton(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	endpoint := p.device(p.token)
	session := account.SessionKey(p.token)
	w.at("2027-01-04 23:00 +0100") // also in quiet hours
	w.must(w.push.Test(t.Context(), session))
	if got := w.service.take(); len(got) != 1 || got[0].endpoint != endpoint || got[0].Title != "This is a test" {
		t.Errorf("got %+v", got)
	}
	if err := w.push.Test(t.Context(), session); err == nil {
		t.Error("two tests at once")
	}
	w.clock.set(w.clock.now().Add(testPause))
	w.service.answer(0)
	if err := w.push.Test(t.Context(), session); err == nil || err == errOff {
		t.Errorf("without a connection: %v", err)
	}
	w.clock.set(w.clock.now().Add(testPause))
	w.service.answer(http.StatusGone)
	if err := w.push.Test(t.Context(), session); err != errOff {
		t.Errorf("for a device that is gone: %v", err)
	}
	if err := w.push.Test(t.Context(), session); err != errOff {
		t.Errorf("without a device: %v", err)
	}
	if n := w.number(`SELECT count(*) FROM push_device`); n != 0 {
		t.Error("the device that is gone is still there")
	}
}

// breaksDown lets the truck of a player stand still after one minute of driving.
func (p *player) breaksDown() {
	p.w.t.Helper()
	p.w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $2, 'break_down', json_build_object('tripId', id, 'leg', 0, 'at', 60000, 'cause', 'belt')
		FROM trip WHERE truck_id = $1 AND state = 'active'`, p.truck, p.w.clock.now())
	p.w.clock.set(p.w.clock.now().Add(time.Minute))
	p.w.process()
}

// An answer changes several messages of a trip at once, so the notifications never
// wait for one of them. They look again a moment later.
func TestQuestionThatIsJustChanging(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	p.drive(p.truck, "berlin")
	p.breaksDown()
	ctx, cancel := context.WithTimeout(t.Context(), 5*time.Second)
	defer cancel()
	w.must(pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error {
		if _, err := tx.Exec(t.Context(), `SELECT FROM driver_message FOR UPDATE`); err != nil {
			return err
		}
		return w.push.Work(ctx)
	}))
	if d := w.service.take(); len(d) != 0 {
		t.Errorf("got %+v, want nothing yet", d)
	}
	if d := w.sent(); len(d) != 1 || d[0].Title != "Božena has broken down" {
		t.Errorf("got %+v, want the message about the breakdown", d)
	}
}

// A driver who waits for an answer is worth a sound, but not at night and not when
// the player has answered already.
func TestDriverWaitsForAnAnswer(t *testing.T) {
	w := newWorld(t)
	p, rival := w.player("anna"), w.player("ben")
	p.device(p.token)
	rival.device(rival.token)
	p.drive(p.truck, "berlin")
	p.breaksDown()
	d := w.sent()
	if len(d) != 1 || d[0].Title != "Božena has broken down" || !strings.HasPrefix(d[0].Body, "Near ") || d[0].Open != "/?messages" {
		t.Fatalf("got %+v, want one message about the breakdown", d)
	}
	// It is of use for 20 minutes, of which 45 seconds have passed.
	if d[0].header.Get("Urgency") != "high" || d[0].header.Get("TTL") != "1155" {
		t.Errorf("header = %+v", d[0].header)
	}
	w.want() // only once
	w.arrive()
	w.sent()

	p.change(func(o *Settings) { o.Trouble = false })
	p.drive(p.truck, "prague")
	p.breaksDown()
	w.want()
	p.change(func(o *Settings) { o.Trouble = true })
	w.want()
	w.arrive()
	w.sent()

	p.drive(p.truck, "berlin")
	p.breaksDown()
	w.must(w.game.Answer(t.Context(), p.company, w.number(`SELECT max(id) FROM driver_message`), "quick"))
	w.want()
	w.arrive()
	w.sent()

	w.at("2027-01-06 23:00 +0100")
	w.process()
	w.sent()
	p.drive(p.truck, "prague")
	p.breaksDown()
	w.want()
	w.at("2027-01-07 07:00 +0100")
	w.process()
	for _, d := range w.sent() {
		if strings.Contains(d.Title, "broken down") {
			t.Errorf("in the morning, nobody needs to know %q", d.Title)
		}
	}
}

// The police finds a truck that is too heavy. That is as urgent as a breakdown, and
// has the same setting. Nothing on the locked screen says what it costs.
func TestTruckIsTooHeavy(t *testing.T) {
	w := newWorld(t)
	p := w.player("anna")
	p.device(p.token)
	weighed := func() {
		t.Helper()
		w.exec(`WITH i AS (INSERT INTO incident (trip_id, kind, cause, leg, at_ms, happened_at, hold_ms, price, fine)
				SELECT id, 'too_heavy', 'too_heavy', 0, 60000, $2, 3600000, 11000, 24000 FROM trip WHERE truck_id = $1 AND state = 'active' RETURNING id, trip_id)
			INSERT INTO driver_message (company_id, incident_id, truck_id, driver_id, at, until, near, text)
			SELECT k.company_id, i.id, k.id, t.driver_id, $2, $2 + interval '30 minutes', 'Nossen', 'Too much.' FROM i JOIN trip t ON t.id = i.trip_id JOIN truck k ON k.id = t.truck_id`, p.truck, w.clock.now())
		w.process()
	}
	p.drive(p.truck, "berlin")
	weighed()
	d := w.sent()
	if len(d) != 1 || d[0].Title != "Božena is too heavy" || !strings.Contains(d[0].Body, "near Nossen") || d[0].Open != "/?messages" || d[0].header.Get("Urgency") != "high" {
		t.Fatalf("got %+v, want one message about the weight", d)
	}
	if strings.Contains(d[0].Body, "EUR") || strings.Contains(d[0].Body, "240") {
		t.Errorf("%q says what it costs", d[0].Body)
	}
	w.want()
	w.arrive()
	w.sent()
	p.change(func(o *Settings) { o.Trouble = false })
	p.drive(p.truck, "prague")
	weighed()
	w.want()
}
