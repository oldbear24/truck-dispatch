package api

import (
	"fmt"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// The forms of condition, care and repairs. The rules are tested in the game itself.
func TestCareInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	const care, repairs = "/api/vehicles/3/care", "/api/vehicles/3/repairs"
	hears, bobHears := anna.listen(), bob.listen()
	find := func(m liveMessage) *game.TruckView {
		if i := slices.IndexFunc(m.Trucks, func(k game.TruckView) bool { return k.ID == 3 }); i >= 0 {
			return &m.Trucks[i]
		}
		return nil
	}
	first := find(hears())
	wantJSON(t, first.Own.Care, `{"way":"all","due":[],"planned":0}`)
	wantJSON(t, first.Shape, `{"body":100,"tyres":100}`)
	if k := find(bobHears()); k.Own != nil || k.Shape != first.Shape {
		t.Errorf("a rival sees %+v", k)
	}
	job := `{"minutes":*,"original":{"price":*,"km":*},"cheap":{"price":*,"km":*}}`
	anna.wantText("GET", "/api/trucks/3/care", nil, `{"way":"all","parts":[{"part":"engine","percent":100,"kmLeft":null,"quality":"original"},*],
		"shops":[{"id":"city","city":"prague","percentOff":0,"jobs":{"battery":`+job+`,*}}],"planned":null,"canNow":true,"ways":{"all":500,"rules":*,"self":*},"toAll":0,"value":null,"breaksLess":0,"defect":null,"undo":null}`)
	anna.wantText("GET", "/api/care", nil, `{"rule":{"below":35,"where":"any","upTo":100000},"vehicles":[{"id":3,"way":"all","due":[],"why":null},{"id":4,"way":"all","due":[],"why":null}],"toAll":0}`)
	anna.wantText("GET", "/api/trucks/3/book", nil, `{"entries":[],"total":0,"per100Km":null,"isComplete":true,"kmToBonus":*,"isOld":true}`)

	bob.want(404, "not found", "GET", "/api/trucks/3/care", nil)
	bob.want(404, "not found", "GET", "/api/trucks/3/book", nil)
	bob.want(404, "not found", "POST", care, fields{"way": "self", "price": 0, "key": numbered(1)})
	anna.want(400, "UUID", "POST", care, fields{"way": "self", "price": 0, "key": "no"})
	anna.want(422, "one of the three ways", "POST", care, fields{"way": "never", "price": 0, "key": numbered(1)})
	order := fields{"shop": "city", "items": []fields{{"part": "oil", "quality": "original"}}, "price": 7700, "isNow": true, "key": numbered(2)}
	anna.want(409, "pays for everything with the kilometres", "POST", repairs, order)
	for range 2 {
		anna.wantText("POST", care, fields{"way": "self", "price": 0, "key": numbered(1)}, `{}`)
	}
	p.exec(`UPDATE truck SET worn_meters = 7000000, worn_meter_tonnes = 119000000, meters = 7000000 WHERE id = 3`)
	k := find(hears())
	for k == nil || k.Own.Care.Way != "self" {
		k = find(hears())
	}
	anna.want(200, `"due":[{"part":"oil","percent":39,`, "GET", "/api/care", nil)
	anna.want(409, "another price", "POST", repairs, fields{"shop": "city", "items": []fields{{"part": "oil", "quality": "original"}}, "price": 1, "isNow": true, "key": numbered(3)})
	order["key"] = numbered(3)
	for range 2 {
		anna.wantText("POST", repairs, order, `{}`)
	}
	for k = find(hears()); k == nil || k.Own.Busy == nil; k = find(hears()) {
	}
	wantJSON(t, k.Own.Busy, fmt.Sprintf(`{"with":"workshop","until":%d}`, p.game.Now().Add(20*time.Minute/4).UnixMilli()))
	anna.wantText("POST", repairs, fields{"shop": "city", "items": []fields{{"part": "tyres-1", "quality": "cheap"}}, "price": 9900, "isNow": false, "key": numbered(4)}, `{}`)
	anna.want(200, `"planned":{"shop":"city","items":[{"part":"tyres-1","quality":"cheap"}],"price":9900,"minutes":20}`, "GET", "/api/trucks/3/care", nil)
	anna.want(200, `"wear":{"moreFuel":0,"risk":"usual","because":[],"repairs":{"shop":"city","items":[{"part":"tyres-1","quality":"cheap"}],"price":9900,"minutes":20},"isLeftOut":false,"breaksLess":20}`, "POST", "/api/quotes", fields{"truckId": 3, "to": "kiel"})
	anna.wantText("PUT", "/api/care/rule", fields{"below": 40, "where": "own", "upTo": 50000}, `{}`)
	anna.want(422, "the rule needs", "PUT", "/api/care/rule", fields{"below": 10, "where": "own", "upTo": 50000})
	anna.want(200, `"rule":{"below":40,"where":"own","upTo":50000}`, "GET", "/api/care", nil)
	anna.wantText("GET", "/api/trucks/3/book", nil, `{"entries":[{"id":*,"at":*,"meters":7000000,"city":"prague","shop":"city","items":[{"part":"oil","quality":"original"}],"price":7700,"by":"you"},
		{"id":*,"at":*,"meters":0,"city":null,"shop":null,"items":[*],"price":0,"by":"change"}],"total":7700,"per100Km":110,"isComplete":true,"kmToBonus":*,"isOld":true}`)
	anna.want(200, `"kind":"repair"`, "GET", "/api/finance", nil)
	anna.want(409, "another price", "POST", "/api/care/all", fields{"way": "all", "price": 0, "key": numbered(5)})
}
