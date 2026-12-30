package api

import (
	"fmt"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// The forms of stopping a trip. The rules are tested in the game itself.
func TestStopATripInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	const stop, quote = "/api/trucks/3/stop", "/api/quotes"
	anna.want(409, "not on a trip", "GET", stop, nil)
	anna.want(409, "does not wait with a load", "POST", quote, fields{"truckId": 3, "goOn": true})
	bob.want(404, "not found", "GET", stop, nil)
	anna.want(200, "", "POST", "/api/trips", fields{"truckId": 3, "to": "kiel", "key": numbered(1)})
	hears, bobHears := anna.listen(), bob.listen()
	hears()
	bobHears()
	trip := p.count(`SELECT id FROM trip WHERE truck_id = 3`)

	// The roads of this test have no stops, so there is no place on the way.
	p.wait(2 * time.Minute)
	text := anna.wantText("GET", stop, nil, `{"canStop":false,"why":"There is no place to stop any more before it gets there.","freeAt":*,"stop":null,"city":null,"stopsAt":null,"choices":[],"opensMarket":false}`)
	if strings.Contains(text, "null,\"stop\"") {
		t.Errorf("nobody says when it is free: %s", text)
	}
	anna.want(409, "There is no place to stop any more", "POST", stop, fields{"choice": "stop", "price": 0, "key": numbered(2)})
	anna.want(400, "UUID", "POST", stop, fields{"choice": "stop", "price": 0, "key": "no"})

	// It stands at a stop, as if a trip had ended there.
	at := `{"id":"w1","kind":"services","name":"Rasthof Test","near":"Louny","fuel":true,"lon":13.8,"lat":50.4,"city":"prague","since":1798999999000,"routeId":"r","drivenMs":5}`
	p.exec(`UPDATE trip SET state = 'done', stopped = jsonb_build_object('choice', 'stop', 'city', 'prague', 'stop', $2::jsonb - 'city' - 'since' - 'routeId' - 'drivenMs') WHERE id = $1`, trip, at)
	p.exec(`UPDATE truck SET at_stop = $1, city_id = NULL, place_id = NULL WHERE id = 3`, at)
	p.game.OnTruckChange(3)
	place := `{"id":"w1","kind":"services","name":"Rasthof Test","near":"Louny","fuel":true,"lon":13.8,"lat":50.4}`
	find := func(hears func() liveMessage) game.TruckView {
		for {
			m := hears()
			if i := slices.IndexFunc(m.Trucks, func(k game.TruckView) bool { return k.ID == 3 && k.At != nil }); i >= 0 {
				return m.Trucks[i]
			}
		}
	}
	k := find(hears)
	wantJSON(t, k.At, `{"stop":`+place+`,"city":"prague","since":1798999999000,"routeId":"r","drivenMs":5,"load":null,"opensMarket":true}`)
	if k.CityID != nil || k.PlaceID != nil || k.Trip != nil {
		t.Errorf("truck = %+v", k)
	}
	wantJSON(t, find(bobHears).At, `{"stop":`+place+`,"city":"prague","since":1798999999000,"routeId":"r","drivenMs":5,"load":null,"opensMarket":null}`)
	anna.want(200, `"stopped":{"choice":"stop","stop":`+place+`,"city":"prague"}`, "GET", "/api/trips", nil)
	anna.want(200, `"gaveUp":null`, "GET", fmt.Sprintf("/api/trips/%d", trip), nil)
	anna.want(409, "does not wait with a load", "POST", quote, fields{"truckId": 3, "giveUp": true})
	anna.want(200, `"fromStop":`+place+`,"opensMarket":true,"price":0,`, "POST", quote, fields{"truckId": 3, "to": "berlin", "start": "w1"})
	anna.want(http.StatusOK, "{}", "POST", "/api/trips", fields{"truckId": 3, "to": "berlin", "start": "w1", "key": numbered(3)})
	if status, text, _ := p.david.call("GET", "/api/admin/players", nil); status != 200 || strings.Contains(text, "neither in a city") {
		t.Errorf("admin: %d %s", status, text)
	}
}
