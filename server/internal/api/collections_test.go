package api

import "testing"

// The forms of the great roads and the album. The rules are tested in the game itself.
func TestCollectionsInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	anna.wantText("GET", "/api/great-roads", nil, `[]`)
	anna.wantText("GET", "/api/album", nil, `[]`)
	anna.want(200, `"greatRoads":[{"id":"hochtor","name":"Großglockner High Alpine Road","kind":"pass","country":"AT","lon":12.84259,"lat":47.08119,"fact":"2,504 m high"},`, "GET", "/api/world", nil)

	anna.want(409, "while the vehicle is on a trip", "POST", "/api/album", fields{"sticker": "cow", "truckId": 3})
	anna.want(422, "no such sticker", "POST", "/api/album", fields{"sticker": "unicorn", "truckId": 3})
	newBrowser(t, anna.site, "10.0.0.9").want(401, "sign in first", "POST", "/api/album", fields{"sticker": "cow", "truckId": 3})
	p.exec(`INSERT INTO trip (truck_id, from_city, to_city, state, current_seq, departed_at, arrives_at, hours_after, driver_id) SELECT 3, 'prague', 'prague', 'active', 0, now(), now(), '{}', driver_id FROM truck WHERE id = 3`)
	anna.wantText("POST", "/api/album", fields{"sticker": "cow", "truckId": 3}, `{"isNew":true}`)
	anna.wantText("POST", "/api/album", fields{"sticker": "cow", "truckId": 3}, `{"isNew":false}`)
	bob.wantText("POST", "/api/album", fields{"sticker": "cow", "truckId": 3}, `{"isNew":true}`) // he rides along with her truck
	anna.wantText("GET", "/api/album", nil, `[{"sticker":"cow","at":*,"city":"prague","truckId":3}]`)

	p.exec(`UPDATE trip SET state = 'done' WHERE truck_id = 3`)
	p.exec(`INSERT INTO great_road SELECT 2, 'tauern', max(id), now() FROM trip`)
	anna.wantText("GET", "/api/great-roads", nil, `[{"id":"tauern","at":*,"truck":{"id":3,"name":"Božena"},"driver":"You"}]`)
	anna.want(200, `"greatRoads":[{"id":"tauern","at":`, "GET", "/api/trucks/3/life", nil)
	bob.wantText("GET", "/api/great-roads", nil, `[]`)
}
