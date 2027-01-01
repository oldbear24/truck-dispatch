package api

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// Nobody finds out about trains on a server that does not have them.
func TestNoTrainsWithoutTheSwitch(t *testing.T) {
	site, db := newSite(t)
	anna := newBrowser(t, site, "10.0.0.1")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	anna.want(404, "not found", "GET", "/api/lines", nil)
	anna.want(404, "not found", "GET", "/api/crew", nil)
	for _, path := range []string{"/api/lines/rail/carriers", "/api/line-orders/1/take", "/api/line-orders/1/give-back", "/api/line-loads/hire", "/api/carriers/1/quote", "/api/carriers/1/trips", "/api/carriers/1/trips/cancel", "/api/carriers/1/choice", "/api/carriers/1/look", "/api/carriers/1/sign", "/api/carriers/1/care", "/api/carriers/1/work", "/api/carriers/1/work/quote",
		"/api/crew/adverts", "/api/crew/applicants/1", "/api/crew/read", "/api/crew/members/1/dismiss", "/api/drivers/1/learn", "/api/carriers/1/crew", "/api/line-orders/take", "/api/used-carriers/1/check", "/api/used-carriers/1/offer", "/api/used-carriers/1/buy", "/api/carrier-finds/1/buy", "/api/carrier-finds/1/restore", "/api/carriers/1/pay-off", "/api/carriers/1/pay-missed", "/api/lines/rail/wagons", "/api/lines/rail/wagons/sell"} {
		anna.want(404, "not found", "POST", path, fields{"key": numbered(1)})
	}
	anna.want(404, "not found", "GET", "/api/carriers/1/life", nil)
	anna.want(404, "not found", "GET", "/api/carriers/1/care", nil)
	anna.want(404, "not found", "GET", "/api/carrier-dealer", nil)
	anna.want(404, "not found", "GET", "/api/used-carriers", nil)
	anna.want(404, "not found", "GET", "/api/carrier-finds", nil)
	anna.want(404, "not found", "POST", "/api/carrier-finds/1/uncover", fields{})
	anna.want(404, "not found", "POST", "/api/line-orders/take/quote", fields{"orders": []int64{1}, "hire": true})
	if m := anna.live(); m.Lines != nil {
		t.Errorf("the live message has lines: %d", *m.Lines)
	}
	if _, text, _ := anna.call("GET", "/api/market", nil); strings.Contains(text, "lineLoad") {
		t.Errorf("the market tells about trains: %s", text)
	}
	var n int
	if err := db.QueryRow(t.Context(), `SELECT (SELECT count(*) FROM game_event WHERE kind LIKE 'line%') + (SELECT count(*) FROM used_carrier) + (SELECT count(*) FROM line_order) + (SELECT count(*) FROM carrier)`).Scan(&n); err != nil || n != 0 {
		t.Errorf("%d rows about trains, %v", n, err)
	}
}

// The whole loop by requests, in a world that runs six times as quickly as usual.
func TestATrainByRequests(t *testing.T) {
	t.Parallel()
	clock, db := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)), testdb.New(t)
	g, err := game.New(t.Context(), db, fakeRouter{}, game.Config{Now: clock.now, Cities: testdb.SmallMap, Speed: 24, Lines: game.LinesTest})
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(New(g, account.New(db, g), Config{TrustProxy: true}))
	t.Cleanup(site.Close)
	ctx, stop := context.WithCancel(t.Context())
	done := make(chan struct{})
	go func() { defer close(done); g.Run(ctx) }() // it learns the roads
	t.Cleanup(func() { stop(); <-done })

	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "hamburg"))
	newBrowser(t, site, "10.0.0.3").want(401, "sign in first", "GET", "/api/lines", nil)
	giveMoney(t, db, "Anna Trans", 200_000_00)

	read := func(b *browser) game.LineView {
		t.Helper()
		status, text, _ := b.call("GET", "/api/lines", nil)
		var v struct{ Lines []game.LineView }
		d := json.NewDecoder(bytes.NewReader([]byte(text)))
		d.DisallowUnknownFields()
		if err := d.Decode(&v); err != nil || status != 200 || len(v.Lines) != 3 || v.Lines[0].ID != "rail" {
			t.Fatalf("%d %.300s, %v", status, text, err)
		}
		return v.Lines[0]
	}
	// The clock of the game only moves here. Whatever is due then happens at once.
	until := func(at int64) {
		t.Helper()
		clock.advance(time.UnixMilli(at).Sub(clock.now()))
		if _, err := g.ProcessDue(ctx); err != nil {
			t.Fatal(err)
		}
	}
	for i := 0; len(read(anna).Offers) < 2; i++ {
		if i > 200 {
			t.Fatal("no offers")
		}
		time.Sleep(50 * time.Millisecond)
		clock.advance(time.Second)
		if _, err := g.ProcessDue(ctx); err != nil {
			t.Fatal(err)
		}
	}
	news := anna.live().Lines
	if news == nil {
		t.Fatal("the live message says nothing about lines")
	}
	v := read(anna)
	o := v.Offers[0] // the easy ones come first
	buy := fields{"key": numbered(1), "model": "rail_1", "stop": o.From, "price": v.Models[1].Price}
	bob.want(409, "not enough money", "POST", "/api/lines/rail/carriers", fields{"key": numbered(90), "model": "rail_1", "stop": o.From, "price": v.Models[1].Price})
	anna.want(422, "from the list", "POST", "/api/lines/rail/carriers", fields{"key": numbered(91), "model": "rail_1", "stop": "kiel", "price": 1})
	anna.want(400, "UUID", "POST", "/api/lines/rail/carriers", fields{"key": "1", "model": "rail_1", "stop": o.From, "price": 1})
	anna.want(200, `{"id":`, "POST", "/api/lines/rail/carriers", buy)
	anna.want(200, `{"id":`, "POST", "/api/lines/rail/carriers", buy)
	train := read(anna).Carriers[0].ID
	take := "/api/line-orders/" + fmt.Sprint(o.ID) + "/take"
	anna.want(200, "{}", "POST", take, fields{"key": numbered(2)})
	bob.want(409, "somebody else has taken this order", "POST", take, fields{"key": numbered(92)})
	if after := anna.live().Lines; after == nil || *after == *news {
		t.Error("the live message does not tell that something is new")
	}

	loads := func(state string) (list []int64) {
		for _, l := range read(anna).Orders[0].Items {
			if l.State == state {
				list = append(list, l.ID)
			}
		}
		return list
	}
	bob.want(409, "not there any more", "POST", "/api/line-loads/hire", fields{"key": numbered(93), "loads": loads("atCustomer"), "price": 0})
	anna.want(200, "{}", "POST", "/api/line-loads/hire", fields{"key": numbered(3), "loads": loads("atCustomer"), "price": o.Hire.First.Price * 4})
	until(*read(anna).Orders[0].Items[0].ArrivesAt)
	stored, departs := loads("inStore"), read(anna).Departures[0]
	quote := "/api/carriers/" + fmt.Sprint(train) + "/quote"
	_, text, _ := anna.call("POST", quote, fields{"loads": stored, "departsAt": departs})
	var p game.CarrierPlan
	if err := json.Unmarshal([]byte(text), &p); err != nil || p.Why != nil || p.Cost == 0 || !strings.Contains(text, `"late":[],"why":null`) {
		t.Fatalf("quote = %s, %v", text, err)
	}
	anna.want(200, `"why":"it is too late for this departure, choose another one"`, "POST", quote, fields{"loads": stored, "departsAt": 5})
	bob.want(404, "not found", "POST", quote, fields{"loads": stored, "departsAt": departs})
	anna.want(200, `{"id":`, "POST", "/api/carriers/"+fmt.Sprint(train)+"/trips", fields{"key": numbered(4), "loads": stored, "departsAt": departs, "goOn": false, "price": p.Cost}) // she sends the trucks at the goal by hand

	if !strings.Contains(text, `"goOn":{"isOn":true,"loads":4,"price":`) {
		t.Errorf("quote = %s", text)
	}

	// On the way, nobody chooses, so the safe choice counts, and it arrives nevertheless.
	until(departs)
	for i := 0; read(anna).Carriers[0].Trip != nil; i++ {
		if i > 200 {
			t.Fatalf("the train never arrives: %+v", read(anna).Carriers[0].Trip)
		}
		until(clock.now().Add(30 * time.Second).UnixMilli())
	}
	if c := read(anna).Carriers[0]; c.Stop == nil || *c.Stop != o.To {
		t.Fatalf("the train = %+v", c)
	}
	anna.want(200, `"line_emergency"`, "GET", "/api/finance", nil)
	anna.want(200, "{}", "POST", "/api/line-loads/hire", fields{"key": numbered(5), "loads": loads("inFarStore"), "price": o.Hire.Last.Price * 4})
	until(*read(anna).Orders[0].Items[0].ArrivesAt)
	if end := read(anna).Orders[0]; end.State != "done" || *end.Paid != o.Pay {
		t.Errorf("the order = %+v", end)
	}
	anna.want(200, `"kind":"line_order"`, "GET", "/api/finance", nil)

	// Another order, and its trucks leave at the same moment.
	next := read(anna).Offers[0]
	trucks := next.Hire.First.Price * sim.Money(next.Loads)
	anna.want(200, fmt.Sprintf(`{"price":%d,"arrivesAt":1`, trucks), "POST", "/api/line-orders/take/quote", fields{"orders": []int64{next.ID}, "hire": true})
	anna.want(422, "choose 1 to 20 orders", "POST", "/api/line-orders/take/quote", fields{"orders": []int64{}, "hire": true})
	anna.want(409, "price", "POST", "/api/line-orders/take", fields{"key": numbered(70), "orders": []int64{next.ID}, "hire": true, "price": trucks + 1})
	for range 2 {
		anna.want(200, "{}", "POST", "/api/line-orders/take", fields{"key": numbered(71), "orders": []int64{next.ID}, "hire": true, "price": trucks})
	}
	bob.want(409, "somebody else has taken this order", "POST", "/api/line-orders/take", fields{"key": numbered(72), "orders": []int64{next.ID}, "hire": false, "price": 0})
	anna.want(200, `"hiresAtStart":true`, "GET", "/api/lines", nil)

	// Its own page.
	collector, _ := sim.Train.Machine.Part("collector")
	own := "/api/carriers/" + fmt.Sprint(train)
	look := fields{"main": "#101010", "second": "#f3e6c3", "scheme": "wave", "extras": []string{"flags"}}
	anna.want(409, "price", "POST", own+"/look", fields{"key": numbered(6), "name": "Klara", "look": look, "price": 1})
	anna.want(200, "{}", "POST", own+"/look", fields{"key": numbered(7), "name": "Klara", "look": look, "price": 1_590_00})
	anna.want(200, "{}", "POST", own+"/sign", fields{"key": numbered(8), "text": "205", "price": 150_00})
	bob.want(404, "not found", "POST", own+"/look", fields{"key": numbered(94), "name": "Mine", "look": look, "price": 0})
	bob.want(404, "not found", "GET", own+"/life", nil)
	anna.want(200, `"id":"rail_0","type":"train","price":6000000`, "GET", "/api/carrier-dealer", nil)
	anna.want(200, `"half":{"now":6000000,"payment":198800,"everyDays":7,"payments":32,"fee":360000},"advice":null`, "GET", "/api/carrier-dealer", nil)
	bob.want(200, `"advice":{"trucks":2,"weeks":null,"better":"lease","betterWeeks":7}`, "GET", "/api/carrier-dealer", nil)
	anna.want(409, "there is nothing to pay", "POST", own+"/pay-off", fields{"key": numbered(85), "price": 1})
	anna.want(409, "there is nothing to pay", "POST", own+"/pay-missed", fields{"key": numbered(86), "price": 1})
	bob.want(409, "not enough money", "POST", "/api/carriers", fields{"key": numbered(95), "model": "rail_0", "how": "buy", "name": "", "stop": o.From, "price": 60_000_00})
	bob.want(404, "not found", "POST", own+"/sell", fields{"key": numbered(96)})
	anna.want(200, "[]", "GET", "/api/carrier-finds", nil)
	wagons := fields{"kind": "closed", "stop": o.From, "count": 2}
	anna.want(200, "{}", "POST", "/api/lines/rail/wagons", fields{"key": numbered(87), "kind": "closed", "stop": o.From, "count": 2, "price": 4_800_00})
	anna.want(200, `"here":{"hamburg-billwerder"`, "GET", "/api/lines", nil)
	anna.want(200, `{"price":`, "POST", "/api/lines/rail/wagons/sell/quote", wagons)
	bob.want(422, "only 0 of them stand free", "POST", "/api/lines/rail/wagons/sell/quote", wagons)
	anna.want(409, "price", "POST", "/api/lines/rail/wagons/sell", fields{"key": numbered(88), "kind": "closed", "stop": o.From, "count": 2, "price": 1})
	anna.want(404, "not found", "POST", "/api/carrier-finds/7/buy", fields{"key": numbered(83), "price": 1})
	anna.want(404, "not found", "POST", "/api/carrier-finds/7/uncover", fields{})
	anna.want(404, "not found", "POST", "/api/carrier-finds/7/restore", fields{"key": numbered(84), "step": "cab", "price": 1})
	anna.want(200, "[", "GET", "/api/used-carriers", nil)
	anna.want(409, "somebody was quicker", "POST", "/api/used-carriers/77/check", fields{"key": numbered(80), "price": 400_00})
	anna.want(409, "somebody was quicker", "POST", "/api/used-carriers/77/offer", fields{"key": numbered(81), "offer": nil})
	anna.want(409, "somebody was quicker", "POST", "/api/used-carriers/77/buy", fields{"key": numbered(82), "price": 1, "name": ""})
	anna.want(409, "not leased", "POST", own+"/return", fields{"key": numbered(97)})
	anna.want(200, `"name":"Klara","sign":"299 205","isOwnSign":true`, "GET", "/api/lines", nil)
	anna.want(200, `"kind":"firstEmergency"`, "GET", own+"/life", nil)
	anna.want(200, `"way":"rules","below":35`, "GET", own+"/care", nil)
	bob.want(404, "not found", "GET", own+"/care", nil)
	anna.want(200, "{}", "POST", own+"/care", fields{"key": numbered(9), "way": "self", "below": 35, "upTo": 0})
	anna.want(200, `{"part":"wash","kind":null,"price":18000}`, "POST", own+"/work/quote", fields{"items": []fields{{"part": "collector", "quality": "cheap"}}, "check": false, "wash": true})
	bob.want(404, "not found", "POST", own+"/work/quote", fields{"items": []fields{}, "check": true, "wash": false})
	anna.want(200, "{}", "POST", own+"/work", fields{"key": numbered(10), "items": []fields{{"part": "collector", "quality": "cheap"}}, "check": false, "wash": true, "price": int64(sim.Train.Machine.Price(collector, true)) + 180_00})
	anna.want(200, "{}", "POST", own+"/sell", fields{"key": numbered(11)})
	anna.want(404, "not found", "GET", own+"/care", nil)
}

func giveMoney(t *testing.T, db *pgxpool.Pool, company string, cents int64) {
	t.Helper()
	if _, err := db.Exec(t.Context(), `WITH t AS (INSERT INTO money_transaction (company_id, at, kind, reason) SELECT id, now(), 'correction', 'a gift' FROM company WHERE name = $1 RETURNING id)
		INSERT INTO ledger_entry SELECT t.id, e.account, e.amount FROM t, (VALUES ('cash', $2::bigint), ('correction', -$2::bigint)) AS e (account, amount)`, company, cents); err != nil {
		t.Fatal(err)
	}
}
