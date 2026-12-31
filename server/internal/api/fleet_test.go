package api

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http/httptest"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const uuidOf = "00000000-0000-4000-8000-%012d"

func numbered(n int) string { return fmt.Sprintf(uuidOf, n) }

// wantText compares an answer with JSON in which * stands for anything.
func (b *browser) wantText(method, path string, body any, want string) string {
	b.t.Helper()
	status, text, _ := b.call(method, path, body)
	pattern := strings.ReplaceAll(regexp.QuoteMeta(regexp.MustCompile(`\n\s*`).ReplaceAllString(want, "")), `\*`, `.*?`)
	if text = strings.TrimSpace(text); status != 200 || !regexp.MustCompile("^"+pattern+"$").MatchString(text) {
		b.t.Errorf("%s %s: got %d\n%s\nwant\n%s", method, path, status, text, want)
	}
	return text
}

// The whole way of a player: a leased truck, a driver for it, some decoration,
// and back. The JSON is the one that the page expects, field by field.
func TestFleet(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	now := p.game.Now().UnixMilli()

	dealer := anna.wantText("GET", "/api/dealer", nil, `{"models":[
		{"id":"bozena","type":"truck","price":2000000,"valueAfterYear":1605000,"isUsed":true,"lease":null,"litresPer100Km":30,"upkeepPerKm":5},
		{"id":"regional","type":"truck","price":4800000,"valueAfterYear":3860000,"isUsed":false,"lease":{"deposit":1100000,"payment":60000,"everyDays":7},"litresPer100Km":26,"upkeepPerKm":4},
		{"id":"longhaul",*},{"id":"heavy",*,"lease":null,*},{"id":"van","type":"van",*}],"parts":{*"roof-wing":35000,*},"paint":25000,"trailers":[{"kind":"curtain",*},{"kind":"reefer",*},{"kind":"tipper",*},{"kind":"container",*}],"plate":15000}`)
	if strings.Contains(dealer, "skirts-trailer") {
		t.Error("nobody can buy parts for a trailer yet")
	}
	anna.wantText("GET", "/api/people", nil, fmt.Sprintf(`{"drivers":[
		{"id":3,"name":"You","age":30,"face":*,"homeCity":"prague","isOwner":true,"canLeave":false,"wagePerHour":1400,"vehicleId":3,"city":null,"readyAt":%[1]d,"trips":0,"traits":[]},
		{"id":4,"name":"*","age":*,"face":*,"homeCity":"prague","isOwner":false,"canLeave":false,"wagePerHour":1400,"vehicleId":4,"city":null,"readyAt":%[1]d,"trips":0,"traits":[]}],
		"advert":{"price":20000,"canPlace":true,"why":null},"applicants":[],"applicantsUntil":null}`, now))

	annaHears, bobHears := anna.listen(), bob.listen()
	first := annaHears()
	bobHears()
	if first.Gone == nil || len(first.Gone) != 0 {
		t.Errorf("gone = %v, want an empty list", first.Gone)
	}
	wantJSON(t, first.Trucks[2].Own, `{"isInherited":true,"value":null,"lease":null,"isPlanned":false,"planPausedUntil":null,"planNote":null,"desk":1,"showsFlags":false,"busy":null,"looksLaterUntil":null,"care":{"way":"all","due":[],"planned":0}}`)
	wantJSON(t, first.Trucks[2].Look, `{"parts":{},"paint":{},"sign":""}`)
	wantJSON(t, first.Trucks[2].Driver, fmt.Sprintf(`{"id":3,"name":"You","readyAt":%d}`, now))
	if k := first.Trucks[0]; k.Own != nil || k.Driver != nil || k.Model != "bozena" {
		t.Errorf("the truck of a rival = %+v", k)
	}

	lease := map[string]any{"model": "regional", "how": "lease", "name": "Rosa", "key": numbered(1)}
	anna.want(409, "not enough money", "POST", "/api/vehicles", lease)
	p.exec(`ALTER TABLE truck ALTER COLUMN id RESTART WITH 7`) // the failed attempt has used a number
	p.david.want(200, "", "POST", "/api/admin/companies/2/money", fields{"adminPassword": secret, "amount": 5_000_000, "reason": "For the test", "key": keyA})
	m := annaHears()
	for m.Balance != 6_000_000 {
		m = annaHears()
	}
	anna.wantText("POST", "/api/vehicles", lease, `{"id":7}`)
	anna.wantText("POST", "/api/vehicles", lease, `{"id":7}`)
	for len(m.Trucks) != 1 || m.Trucks[0].ID != 7 {
		m = annaHears()
	}
	if m.Balance != 6_000_000-1_160_000 || m.Trucks[0].Driver != nil || m.Trucks[0].Number != 3 {
		t.Errorf("message = %+v", m)
	}
	wantJSON(t, m.Trucks[0].Own, fmt.Sprintf(`{"isInherited":false,"value":null,"lease":{"payment":60000,"everyDays":7,"nextAt":%d,"deposit":1100000,"missed":0},"isPlanned":false,"planPausedUntil":null,"planNote":null,"desk":1,"showsFlags":false,"busy":null,"looksLaterUntil":null,"care":{"way":"all","due":[],"planned":0}}`, now+42*3_600_000))
	if m = bobHears(); m.Trucks[0].ID != 7 || m.Trucks[0].Own != nil || m.Trucks[0].Name != "Rosa" {
		t.Errorf("a rival hears %+v", m)
	}

	anna.want(400, "UUID", "POST", "/api/adverts", fields{"key": "no uuid"})
	anna.wantText("POST", "/api/adverts", fields{"key": numbered(2)}, `{}`)
	anna.want(409, "people are already waiting", "POST", "/api/adverts", fields{"key": numbered(3)})
	person := `{"id":*,"name":"*","age":*,"face":*,"homeCity":"*","wagePerHour":*,"words":"*"}`
	text := anna.wantText("GET", "/api/people", nil, fmt.Sprintf(`{"drivers":[*],"advert":{"price":20000,"canPlace":false,"why":"people are already waiting in the yard, talk to them first"},"applicants":[%s,%s,%s],"applicantsUntil":%d}`,
		person, person, person, now+6*3_600_000))
	var people game.People
	if err := json.Unmarshal([]byte(text), &people); err != nil {
		t.Fatal(err)
	}
	who := people.Applicants[0]
	hire := fmt.Sprintf("/api/applicants/%d/hire", who.ID)
	bob.want(409, "not here any more", "POST", hire, fields{"key": numbered(4)})
	anna.wantText("POST", hire, fields{"key": numbered(5)}, `{"id":7}`)
	anna.wantText("POST", hire, fields{"key": numbered(5)}, `{"id":7}`)
	anna.want(409, "not here any more", "POST", hire, fields{"key": numbered(6)})

	anna.want(409, "nobody drives this vehicle", "POST", "/api/quotes", fields{"truckId": 7, "to": "kiel"})
	bob.want(404, "not found", "PUT", "/api/vehicles/7/driver", fields{"driverId": 7})
	anna.want(404, "not found", "PUT", "/api/vehicles/7/driver", fields{"driverId": 1})
	anna.want(400, "invalid", "PUT", "/api/vehicles/7/driver", fields{"driverId": "Marta"})
	anna.wantText("PUT", "/api/vehicles/7/driver", fields{"driverId": 7}, `{}`)
	m = annaHears()
	for m.Trucks == nil || len(m.Trucks) == 0 || m.Trucks[0].Driver == nil {
		m = annaHears()
	}
	if d := m.Trucks[0].Driver; d.ID != 7 || d.Name != who.Name || d.ReadyAt < now+30*60_000 || d.ReadyAt > now+120*60_000 {
		t.Errorf("driver = %+v, want %s in 2 to 8 game hours", d, who.Name)
	}

	look := fields{"parts": fields{"roof": "roof-wing", "visor": nil}, "paint": fields{"main": "#112233"}, "sign": "Anna & Sons"}
	anna.wantText("POST", "/api/vehicles/7/look/price", fields{"name": "Rosa", "look": look}, `{"price":60000}`)
	anna.wantText("PUT", "/api/vehicles/7/look", fields{"name": "Rosa II", "look": look, "key": numbered(7)}, `{}`)
	anna.want(422, "cannot be on the same vehicle: High cab and Roof spoiler", "POST", "/api/vehicles/7/look/price",
		fields{"name": "Rosa", "look": fields{"parts": fields{"roof": "roof-fairing", "cab": "cab-high"}, "paint": fields{}, "sign": ""}})
	anna.want(422, "the name can have letters", "POST", "/api/vehicles/7/look/price", fields{"name": "<script>", "look": look})
	anna.want(422, "the sign needs 0 to 24", "POST", "/api/vehicles/7/look/price", fields{"name": "Rosa", "look": fields{"sign": strings.Repeat("x", 25)}})
	bob.want(404, "not found", "PUT", "/api/vehicles/7/look", fields{"name": "Mine", "look": look, "key": numbered(8)})
	for m = bobHears(); m.Trucks[0].Name != "Rosa II"; m = bobHears() {
	}
	wantJSON(t, m.Trucks[0].Look, `{"parts":{"roof":"roof-wing"},"paint":{"main":"#112233"},"sign":"Anna & Sons"}`)

	// An admin does not like the sign.
	p.anna.want(404, "", "POST", "/api/admin/trucks/7/reset", fields{"sign": true})
	p.david.want(422, "choose what to reset", "POST", "/api/admin/trucks/7/reset", fields{})
	p.david.want(200, `"model":"regional","look":{"parts":{"roof":"roof-wing"},"paint":{"main":"#112233"},"sign":""},"driver":"`+who.Name+`","isLeased":true`,
		"POST", "/api/admin/trucks/7/reset", fields{"sign": true, "reason": "Not nice"})
	anna.want(200, "An admin has removed the sign of Rosa II. Reason: Not nice", "GET", "/api/news", nil)
	if e := p.log()[0]; e.Action != "reset_vehicle" || e.Subject != "truck 3 of Anna Trans" || e.Reason != "Not nice" || !strings.Contains(fmt.Sprint(e.Before), "Anna & Sons") || strings.Contains(fmt.Sprint(e.After), "Anna & Sons") {
		t.Errorf("log = %+v", e)
	}

	anna.want(409, "belongs to the family", "POST", "/api/vehicles/3/sell", fields{"key": numbered(9)})
	anna.want(409, "can only go back to the dealer", "POST", "/api/vehicles/7/sell", fields{"key": numbered(10)})
	bob.want(404, "not found", "POST", "/api/vehicles/7/return", fields{"key": numbered(11)})
	anna.wantText("POST", "/api/vehicles/7/return", fields{"key": numbered(12)}, `{}`)
	anna.wantText("POST", "/api/vehicles/7/return", fields{"key": numbered(12)}, `{}`)
	anna.want(404, "not found", "POST", "/api/vehicles/7/return", fields{"key": numbered(13)})
	for _, hears := range []func() liveMessage{annaHears, bobHears} {
		for m = hears(); len(m.Gone) == 0; m = hears() {
		}
		if len(m.Gone) != 1 || m.Gone[0] != 7 || len(m.Trucks) != 0 {
			t.Errorf("message = %+v, want the vehicle gone", m)
		}
	}
	anna.wantText("GET", "/api/finance", nil, `{"balance":5860000,"transactions":[
		{*"kind":"deposit","from":null,"to":null,"amount":1100000,"balance":5860000,"parts":{"deposits":1100000},"reason":null,"vehicle":"Rosa II","trailer":null,"yard":null,"what":null},
		{*"kind":"decoration",*"amount":-60000,*"parts":{"decoration":-60000},*"vehicle":"Rosa II","trailer":null,"yard":null,"what":null},
		{*"kind":"advert",*"amount":-20000,*"parts":{"adverts":-20000},*"vehicle":null,"trailer":null,"yard":null,"what":null},
		{*"kind":"lease",*"amount":-60000,*"parts":{"lease":-60000},*},
		{*"kind":"deposit",*"amount":-1100000,*"parts":{"deposits":-1100000},*},*]}`)
	anna.want(409, "belongs to the company", "POST", "/api/drivers/3/dismiss", fields{"key": numbered(14)})
	bob.want(404, "not found", "POST", "/api/drivers/7/dismiss", fields{"key": numbered(15)})
	anna.wantText("POST", "/api/drivers/7/dismiss", fields{"key": numbered(16)}, `{}`)
	anna.want(403, "", "POST", "/api/vehicles", lease, "Sec-Fetch-Site", "cross-site")
}

// What somebody hides must not be in any answer or in the log, neither for the
// player nor for others or an admin.
func TestHiddenTraitsNeverLeaveTheServer(t *testing.T) {
	p := newPanel(t)
	p.anna.want(200, "{}", "POST", "/api/adverts", fields{"key": numbered(1)})
	// So that a word that people may say does not look like the secret.
	p.exec(`UPDATE applicant SET hidden = 'wrong_turns', traits = '{gentle}', words = 'Hello.'`)
	applicant := p.count(`SELECT min(id) FROM applicant`)
	marks := []string{"wrong_turns", sim.TraitByID("wrong_turns").Text, "hidden", "secret"}
	check := func(when string) {
		t.Helper()
		for name, b := range map[string]*browser{"anna": p.anna, "bob": p.bob, "david": p.david} {
			texts := map[string]string{"live": rawLive(t, b), "log": logged.String()}
			for _, path := range []string{"/api/people", "/api/dealer", "/api/trips", "/api/finance", "/api/news", "/api/market", "/api/notebook", "/api/letters", "/api/me", "/api/world",
				"/api/admin/players", "/api/admin/log", "/api/admin/server", "/api/trips/1"} {
				_, texts[path], _ = b.call("GET", path, nil)
			}
			_, texts["quote"], _ = b.call("POST", "/api/quotes", fields{"truckId": 3, "to": "kiel"})
			_, texts["hire"], _ = b.call("POST", fmt.Sprintf("/api/applicants/%d/hire", applicant+1), fields{"key": "no uuid"})
			for where, text := range texts {
				for _, mark := range marks {
					if strings.Contains(text, mark) {
						t.Errorf("%s, %s reads %q in %s", when, name, mark, where)
					}
				}
			}
		}
	}
	check("before hiring")
	p.exec(`DELETE FROM driver WHERE company_id = 2 AND can_leave`)
	p.anna.want(200, "", "POST", fmt.Sprintf("/api/applicants/%d/hire", applicant), fields{"key": numbered(2)})
	driver := p.count(`SELECT max(id) FROM driver`)
	p.anna.want(200, "{}", "PUT", "/api/vehicles/3/driver", fields{"driverId": driver})
	check("after hiring")
	for trip := range 5 {
		p.anna.want(200, "{}", "POST", "/api/trips", fields{"truckId": 3, "to": []string{"kiel", "prague"}[trip%2], "key": numbered(10 + trip)})
		check("on the road")
		p.wait(6 * time.Hour)
		if trip < 4 {
			check("after a trip")
		}
	}
	p.anna.want(200, `"traits":[{"id":"gentle","text":"Brakes gently, so tyres last longer."},{"id":"wrong_turns",`, "GET", "/api/people", nil)
	for name, b := range map[string]*browser{"bob": p.bob, "david": p.david} {
		if _, text, _ := b.call("GET", "/api/people", nil); strings.Contains(text, "wrong_turns") {
			t.Errorf("%s reads what only the owner may know", name)
		}
	}
}

func TestPlatesInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	p.exec(`INSERT INTO building (yard_id, plot, kind, site_since, site_until, site_paid) VALUES (2, 1, 'workshop', $1, $1, 0)`, p.game.Now())
	p.david.want(200, "{}", "POST", "/api/admin/yards/2/finish", fields{"key": numbered(1), "reason": ""})
	annaHears, bobHears := anna.listen(), bob.listen()
	first := annaHears()
	bobHears()
	truck := first.Trucks[slices.IndexFunc(first.Trucks, func(k game.TruckView) bool { return k.ID == 3 })]
	trailer := first.Trailers[0]
	for _, x := range []*game.Plate{truck.Plate, truck.TrailerPlate, trailer.Plate, first.ServiceTrucks[0].Plate} {
		if x == nil || !regexp.MustCompile(`^[1-9]A[0-9] [0-9]{4}$`).MatchString(x.Text) || x.Country != "CZ" {
			t.Fatalf("a plate from Prague = %+v", x)
		}
	}
	wantJSON(t, truck.Plate, fmt.Sprintf(`{"country":"CZ","text":%q}`, truck.Plate.Text))

	own := fields{"text": "bozena7", "price": 15000, "key": numbered(2)}
	bob.want(404, "not found", "POST", "/api/vehicles/3/plate", own)
	anna.want(400, "UUID", "POST", "/api/vehicles/3/plate", fields{"text": "BOZENA7", "price": 15000, "key": "no uuid"})
	anna.want(422, "3 to 8 letters", "POST", "/api/vehicles/3/plate", fields{"text": "B 7", "price": 15000, "key": numbered(3)})
	anna.want(422, "not allowed", "POST", "/api/vehicles/3/plate", fields{"text": "NAZI", "price": 15000, "key": numbered(3)})
	anna.want(409, "", "POST", "/api/vehicles/3/plate", fields{"text": "BOZENA7", "price": 10000, "key": numbered(3)})
	for range 2 {
		anna.wantText("POST", "/api/vehicles/3/plate", own, `{}`)
	}
	m := bobHears()
	for len(m.Trucks) == 0 || m.Trucks[0].Plate.Text != "BOZENA7" {
		m = bobHears()
	}
	bob.want(409, "another vehicle has this number plate", "POST", "/api/vehicles/5/plate", fields{"text": "bozena7", "price": 15000, "key": numbered(7)})
	anna.wantText("POST", fmt.Sprintf("/api/trailers/%d/plate", trailer.ID), fields{"text": "TRAILER7", "price": 15000, "key": numbered(4)}, `{}`)
	for m = bobHears(); len(m.Trucks) == 0 || m.Trucks[0].TrailerPlate.Text != "TRAILER7"; m = bobHears() {
	}
	anna.wantText("POST", "/api/service-trucks/1/plate", fields{"text": "HELP7", "price": 15000, "key": numbered(5)}, `{}`)
	for m = annaHears(); m.ServiceTrucks[0].Plate.Text != "HELP7"; m = annaHears() { // the others see it only on the road
	}
	anna.want(200, `"kind":"plate"`, "GET", "/api/finance", nil)
	anna.want(200, `"what":"BOZENA7"`, "GET", "/api/finance", nil)
	anna.wantText("POST", "/api/service-trucks/1/plate", fields{"text": "", "price": 0, "key": numbered(6)}, `{}`)

	anna.want(404, "", "POST", "/api/admin/plates/reset", fields{"text": "BOZENA7"})
	p.david.want(404, "not found", "POST", "/api/admin/plates/reset", fields{"text": "HELP7"})
	p.david.want(422, "nobody has chosen this text", "POST", "/api/admin/plates/reset", fields{"text": first.ServiceTrucks[0].Plate.Text})
	p.david.want(200, `"username":"anna"`, "POST", "/api/admin/plates/reset", fields{"text": "BOZENA7", "reason": "Not nice"})
	for m = bobHears(); len(m.Trucks) == 0 || m.Trucks[0].Plate.Text != truck.Plate.Text; m = bobHears() {
	}
	anna.want(200, fmt.Sprintf("An admin has taken back the number plate BOZENA7. The vehicle has the usual one %s again. Reason: Not nice", truck.Plate.Text), "GET", "/api/news", nil)
	if e := p.log()[0]; e.Action != "reset_plate" || e.Subject != "Anna Trans" || e.Reason != "Not nice" || !strings.Contains(fmt.Sprint(e.Before), "BOZENA7") {
		t.Errorf("log = %+v", e)
	}
}

// Somebody wants to go to a city, and the route planner still has the map without it.
func TestCityThatIsNotOpenYet(t *testing.T) {
	for _, err := range []error{game.ErrNotOpen, game.ErrNotOpenHere} {
		rec := httptest.NewRecorder()
		reply(rec, httptest.NewRequest("POST", "/api/quotes", nil), nil, errors.Join(err, routing.ErrNoRoute))
		if rec.Code != 422 || !strings.Contains(rec.Body.String(), "is not open yet") || strings.Contains(rec.Body.String(), "no road") {
			t.Errorf("got %d %s", rec.Code, rec.Body)
		}
	}
}

func TestDiaryInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	hears := bob.listen()
	hears()
	since := p.game.Now().UnixMilli()
	text := anna.wantText("GET", "/api/trucks/3/life", nil, fmt.Sprintf(`{"id":3,"number":1,"type":"truck","model":"bozena","name":"Božena","look":{"parts":{},"paint":{},"sign":""},"plate":{"country":"CZ","text":"*"},
		"since":%d,"goneAt":null,"soldFor":null,"meters":0,"before":null,"isInherited":true,"trips":0,"income":0,"profit":0,"first":null,"longest":null,"bestMonth":null,"countries":[],"cities":[],
		"breakdowns":0,"workshopMs":0,"badges":[],"nextBadge":{"km":10000,"kmLeft":10000},"showsFlags":false,"greatRoads":[]}`, since))
	if strings.Contains(text, "secret") {
		t.Error(text)
	}
	bob.want(404, "not found", "GET", "/api/trucks/3/life", nil)
	anna.wantText("GET", "/api/trucks/gone", nil, `[]`)
	bob.want(404, "not found", "PUT", "/api/vehicles/3/flags", fields{"isOn": true})
	anna.wantText("PUT", "/api/vehicles/3/flags", fields{"isOn": true}, `{}`)
	m := hears()
	for len(m.Trucks) == 0 {
		m = hears()
	}
	if k := m.Trucks[0]; k.ID != 3 || k.Badge != nil || k.Flags == nil || len(k.Flags) != 0 || k.Own != nil {
		t.Errorf("a rival hears %+v", k)
	}
	anna.want(200, `"showsFlags":true`, "GET", "/api/trucks/3/life", nil)
}
