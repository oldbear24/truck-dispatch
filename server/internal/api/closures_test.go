package api

import (
	"encoding/json"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// nearPrague is a real stop for trucks.
func nearPrague(which func(stops.Stop) bool) stops.Stop {
	all := stops.All()
	return all[slices.IndexFunc(all, func(s stops.Stop) bool {
		return s.Trucks && s.Near != "" && math.Abs(s.Lon-14.4) < 0.4 && math.Abs(s.Lat-50.1) < 0.3 && which(s)
	})]
}

func TestClosedStopsInThePage(t *testing.T) {
	p := newPanel(t)
	p.game.LearnRoads(t.Context())
	stop := nearPrague(func(s stops.Stop) bool { return s.Fuel })
	load := p.count(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		VALUES ('prague', 'kiel', $1, 'kiel-melsdorf', 'steel', 24, 123400, 1000, $2, $3) RETURNING id`, *p.anna.trucks()[2].PlaceID, p.game.Now().Add(12*time.Hour), p.game.Now().Add(48*time.Hour))
	order := fields{"truckId": 3, "freightId": load}
	p.anna.want(200, `"to":"kiel"`, "POST", "/api/quotes", order) // now the game knows this road, too
	p.exec(`UPDATE route_cache SET stops = $1::jsonb, stop_ids = $2 WHERE from_city <> to_city`, fmt.Sprintf(`[{"id": %q, "at": 1800000}]`, stop.ID), []string{stop.ID})
	p.exec(`UPDATE truck SET tank_ml = 300000, tank_value = 45000 WHERE id = 3`)
	p.anna.want(200, `"chosen":true`, "POST", "/api/quotes", withFuel(order, stop.ID, "full"))

	hears := p.bob.listen()
	if m := hears(); m.Closures != 0 || m.Radio == nil || len(m.Radio) != 0 {
		t.Errorf("live = %d, %+v in a new world", m.Closures, m.Radio)
	}
	p.anna.want(200, "[]", "GET", "/api/closures", nil)
	newBrowser(t, p.anna.site, "10.0.0.9").want(401, "", "GET", "/api/closures", nil)
	if list := get[admin.Closures](p, "/api/admin/closures"); list.Now == nil || len(list.Now) != 0 || !slices.Equal(list.Reasons, []string{"power_cut", "burst_pipe", "building_work", "no_diesel", "pump_repair"}) {
		t.Errorf("an admin sees %+v", list)
	}
	body := func(reason string, hours int, key string) fields {
		return fields{"reason": reason, "city": "prague", "hours": hours, "key": key}
	}
	p.anna.want(404, "", "POST", "/api/admin/closures", body("no_diesel", 5, keyA))
	p.david.want(422, "from 1 to 240 game hours", "POST", "/api/admin/closures", body("no_diesel", 241, keyA))
	p.david.want(422, "choose a reason", "POST", "/api/admin/closures", body("ufo", 5, keyA))
	p.david.want(400, "UUID", "POST", "/api/admin/closures", body("no_diesel", 5, "x"))
	for range 2 { // the same key works once
		p.david.want(200, `"byAdmin":true`, "POST", "/api/admin/closures", body("no_diesel", 8, keyA))
	}
	if m := hears(); m.Closures != 1 {
		t.Errorf("live = %d, want something new", m.Closures)
	}
	now := p.game.Now().UnixMilli()
	place, _ := json.Marshal(game.StopRef{ID: stop.ID, Kind: stop.Kind, Name: stop.Name, Near: stop.Near, Fuel: stop.Fuel, Lon: stop.Lon, Lat: stop.Lat})
	p.anna.want(200, fmt.Sprintf(`[{"id":1,"stop":%s,"reason":"no_diesel","onlyFuel":true,"startsAt":%d,"endsAt":%d}]`, place, now, now+(2*time.Hour).Milliseconds()), "GET", "/api/closures", nil)

	const closed = `{"error":"this fuel station is closed when the vehicle gets there, choose another one","newPlan":true}`
	p.anna.want(409, closed, "POST", "/api/quotes", withFuel(order, stop.ID, "full"))
	send := withFuel(order, stop.ID, "full")
	send["key"] = keyB
	p.anna.want(409, closed, "POST", "/api/trips", send)
	p.anna.want(200, `"options":[{"at":"city"`, "POST", "/api/quotes", order)

	p.anna.want(404, "", "POST", "/api/admin/closures/1/end", fields{"key": numbered(7)})
	for range 2 {
		p.david.want(200, `"now":[]`, "POST", "/api/admin/closures/1/end", fields{"key": numbered(7)})
	}
	p.david.want(409, "has ended already", "POST", "/api/admin/closures/1/end", fields{"key": numbered(8)})
	if m := hears(); m.Closures != 2 {
		t.Errorf("live = %d, want something new again", m.Closures)
	}
	p.anna.want(200, "[]", "GET", "/api/closures", nil)
	p.anna.want(200, "{}", "POST", "/api/trips", send)
	p.wantLog(
		fmt.Sprintf(`end_closure, 1: {"near":%q,"reason":"no_diesel"} -> {"id":1} ()`, stop.Near),
		fmt.Sprintf(`start_closure, no_diesel: null -> {"city":"prague","hours":8,"id":1,"near":%q} ()`, stop.Near),
	)

	// It closes again while the truck is on its way, and the driver tells that.
	p.david.want(200, `"byAdmin":true`, "POST", "/api/admin/closures", body("power_cut", 10, numbered(9)))
	p.wait(time.Second)
	p.anna.want(200, `"kind":"closed","cause":"power_cut"`, "GET", "/api/messages", nil)
	p.anna.want(200, `"isOpen":false`, "GET", "/api/messages", nil)
	p.bob.want(200, "[]", "GET", "/api/messages", nil)
	if f := p.anna.trucks()[2].Trip.Fuel; f.Stop != nil {
		t.Errorf("fuel = %+v, want no place without an open one", f)
	}
}

// A truck is weighed. A company with a truck behind it hears that on the radio, and
// nobody else learns anything: not from what they can read, and not from what they get
// sent, or when.
func TestRadioInThePage(t *testing.T) {
	p := newPanel(t)
	carol := newBrowser(t, p.anna.site, "10.0.0.4")
	carol.want(200, "", "POST", "/api/signup", signUp("carol", "Carol Trans", "prague"))
	p.exec(`UPDATE truck SET place_id = (SELECT place_id FROM truck WHERE id = 3) WHERE id = 7`)
	p.game.LearnRoads(t.Context())
	stop := nearPrague(func(s stops.Stop) bool { return s.Kind == "rest_area" })
	home := *p.anna.trucks()[2].PlaceID
	load := func(tonnes int) int {
		return p.count(`INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
			VALUES ('prague', 'kiel', $1, 'kiel-melsdorf', 'steel', $2, 123400, 1000, $3, $4) RETURNING id`, home, tonnes, p.game.Now().Add(12*time.Hour), p.game.Now().Add(48*time.Hour))
	}
	first, second, third := load(20), load(28), load(28)
	p.anna.want(200, `"to":"kiel"`, "POST", "/api/quotes", fields{"truckId": 3, "freightId": first})
	p.exec(`UPDATE route_cache SET stops = $1::jsonb, stop_ids = $2 WHERE from_city <> to_city`, fmt.Sprintf(`[{"id": %q, "at": 1800000}]`, stop.ID), []string{stop.ID})
	p.david.want(200, `"kind":"weight_check"`, "POST", "/api/admin/troubles", fields{"kind": "weight_check", "city": "prague", "hours": 8, "delayMinutes": 30, "key": keyA})
	p.anna.want(200, "{}", "POST", "/api/trips", fields{"truckId": 3, "freightId": first, "key": numbered(1)})
	p.wait(5 * time.Minute)
	carol.want(200, "{}", "POST", "/api/trips", fields{"truckId": 7, "freightId": second, "key": numbered(2)})
	p.wait(15 * time.Minute) // an hour of loading, and then 20 minutes on the road

	hears, rival := carol.listen(), p.bob.listen()
	if m, other := hears(), rival(); len(m.Radio)+len(other.Radio) != 0 {
		t.Fatalf("heard %+v and %+v", m.Radio, other.Radio)
	}
	old := rawLive(t, p.bob)
	p.wait(150 * time.Second) // ten minutes later, the first one is there
	at := p.game.Now().UnixMilli()
	m := hears()
	if len(m.Radio) != 1 || m.Radio[0].Near != stop.Near || m.Radio[0].HeardAt != at || m.Radio[0].Until != at+(30*time.Minute).Milliseconds() || m.Radio[0].ByOwn || m.Messages.Unread != 1 {
		t.Errorf("Carol hears %+v and has %+v", m.Radio, m.Messages)
	}
	carol.want(200, `"kind":"radio","cause":"weight_check"`, "GET", "/api/messages", nil)
	if mine := p.anna.live(); len(mine.Radio) != 1 || !mine.Radio[0].ByOwn || mine.Messages.Unread != 0 {
		t.Errorf("Anna has heard %+v", mine.Radio)
	}
	p.anna.want(200, `"heard":{"near":`+string(must(json.Marshal(stop.Near)))+fmt.Sprintf(`,"heardAt":%d}`, at), "POST", "/api/quotes", fields{"truckId": 3, "freightId": third, "next": true})

	// Bob is sent nothing at that moment, and sees what he saw before.
	if is := rawLive(t, p.bob); withoutTimes(is) != withoutTimes(old) {
		t.Errorf("Bob saw\n%s\nand sees\n%s", old, is)
	}
	p.game.OnNextChange(p.bobsCompany(), 0) // so that there is a message at all
	if next := rival(); next.Now != at || len(next.Trucks) != 0 || len(next.Radio) != 0 {
		t.Errorf("Bob was sent %+v before that", next)
	}
	for _, path := range []string{"world", "me", "trips", "records", "films", "films/0", "market", "outside", "notebook", "finance", "goals", "letters", "postcards", "road-map", "great-roads", "album", "borders", "news", "dispatcher", "dealer", "people", "messages", "push", "fuel", "closures", "live"} {
		text := rawLive(t, p.bob)
		if path != "live" {
			_, text, _ = p.bob.call("GET", "/api/"+path, nil)
		}
		for _, word := range []string{"weight_check", "radio_warns", `"kind":"check"`, `"kind":"radio"`, "weigh_truck", `"heardAt"`, stop.ID} {
			if strings.Contains(text, word) {
				t.Errorf("Bob can read %s in %s: %.300s", word, path, text)
			}
		}
	}
	// An admin plays, too. What waits stays a secret as long as it is not late.
	for _, path := range []string{"server", "players"} {
		if _, text, _ := p.david.call("GET", "/api/admin/"+path, nil); strings.Contains(text, "radio_warns") || strings.Contains(text, "next_closure") {
			t.Errorf("an admin reads %s", text)
		}
	}
}

func (p *panel) bobsCompany() int64 {
	return int64(p.count(`SELECT company_id FROM account WHERE username = 'bob_1'`))
}

// withoutTimes takes away the moment of a live message.
func withoutTimes(live string) string {
	var m map[string]any
	if err := json.Unmarshal([]byte(live), &m); err != nil {
		return live
	}
	delete(m, "now")
	return string(must(json.Marshal(m)))
}

func must[T any](v T, err error) T {
	if err != nil {
		panic(err)
	}
	return v
}
