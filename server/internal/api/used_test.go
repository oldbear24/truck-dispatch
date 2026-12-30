package api

import (
	"testing"
	"time"
)

// The forms of the ads for used vehicles. The rules are tested in the game itself.
func TestUsedVehiclesInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	anna.wantText("GET", "/api/used", nil, `[]`)
	p.exec(`INSERT INTO used_ad (seller, model, years, meters, city_id, price, look, dirt, body, secret, starts_at, ends_at) VALUES ('alois', 'van', 9, 301000000, 'berlin', 490000, '{"parts": {}, "paint": {"main": "#3d7a58"}, "sign": ""}', 0.25, 70,
		'{"conditions": {"engine": 71, "oil": 44, "cooling": 80, "gearbox": 21, "brakes": 66, "tyres-1": 70, "tyres-2": 59, "battery": 85, "suspension": 62, "body": 68}, "defect": {"part": "gearbox", "price": 120000}, "haggle": {"lowest": 450000, "names": [480000, 465000], "rude": 380000}}',
		$1, $2)`, p.game.Now(), p.game.Now().Add(9*time.Hour))
	p.exec(`INSERT INTO plate (plain, country, text, used_ad_id) VALUES ('BTD2041', 'DE', 'B TD 2041', 1)`)
	pays := "365000"
	ad := func(check, talk string) string {
		return `{"id":1,"seller":{"name":"Alois","age":68,"face":41},"headline":"Only driven on Sundays","text":"I only drove it on Sundays. To the market and back, for many years. It knows the way alone.","type":"van","model":"van",
			"look":{"parts":{},"paint":{"main":"#3d7a58"},"sign":""},"plate":{"country":"DE","text":"B TD 2041"},"dirt":0.25,"body":70,"meters":301000000,"years":9,"city":"berlin","price":490000,"newPrice":1400000,"dealerPays":` + pays + `,"until":*,
			"check":{"price":9000,"findings":` + check + `},"talk":` + talk + `}`
	}
	anna.wantText("GET", "/api/used", nil, `[`+ad("null", "null")+`]`)
	const at = "/api/used/1/"
	anna.want(400, "UUID", "POST", at+"check", fields{"price": 9000, "key": "no"})
	anna.want(409, "another price", "POST", at+"check", fields{"price": 1, "key": numbered(1)})
	anna.want(409, "this one is gone", "POST", "/api/used/2/check", fields{"price": 9000, "key": numbered(1)})
	findings := `{"parts":{"battery":85,"body":68,"brakes":66,"cooling":80,"engine":71,"gearbox":21,"oil":44,"suspension":62,"tyres-1":70,"tyres-2":59},"words":null,
		"repairs":[{"part":"oil","price":*,"minutes":20,"defect":null},{"part":"gearbox","price":120000,"minutes":360,"defect":"Worn out by the mountains."},{"part":"tyres-2","price":*,"minutes":20,"defect":null}]}`
	for range 2 {
		anna.wantText("POST", at+"check", fields{"price": 9000, "key": numbered(1)}, ad(findings, "null"))
	}
	anna.want(200, `"kind":"inspection"`, "GET", "/api/finance", nil)
	bob.wantText("GET", "/api/used", nil, `[`+ad("null", "null")+`]`)

	begins := `{"offer":null,"answer":null,"words":"Sit down first. Do you take sugar? So, what do you say?"}`
	bob.wantText("POST", at+"offer", fields{"offer": nil, "key": numbered(2)}, ad("null", `{"price":490000,"offersLeft":3,"state":"open","lines":[`+begins+`]}`))
	bob.want(422, "whole amount", "POST", at+"offer", fields{"offer": 100001, "key": numbered(3)})
	lines := begins + `,{"offer":400000,"answer":"counters","words":"Hm. Let me look out of the window for a moment. €4,800."}`
	pays = "360000"
	bob.wantText("POST", at+"offer", fields{"offer": 400000, "key": numbered(3)}, ad("null", `{"price":480000,"offersLeft":2,"state":"open","lines":[`+lines+`]}`))
	lines += `,{"offer":455000,"answer":"takes","words":"€4,550. All right. Be nice to it."}`
	pays = "340000"
	bob.wantText("POST", at+"offer", fields{"offer": 455000, "key": numbered(4)}, ad("null", `{"price":455000,"offersLeft":1,"state":"agreed","lines":[`+lines+`]}`))
	bob.want(409, "is over", "POST", at+"offer", fields{"offer": 450000, "key": numbered(5)})
	bob.want(409, "another price", "POST", at+"buy", fields{"price": 490000, "name": "Bee", "key": numbered(6)})
	for range 2 {
		bob.want(200, `{"id":`, "POST", at+"buy", fields{"price": 455000, "name": "Bee", "key": numbered(6)})
	}
	anna.want(409, "this one is gone", "POST", at+"buy", fields{"price": 490000, "name": "Bee", "key": numbered(7)})
	anna.wantText("GET", "/api/used", nil, `[]`)
	bob.want(200, `"before":{"meters":301000000,"years":9}`, "GET", "/api/trucks/7/life", nil)
	bob.want(200, `"defect":{"part":"gearbox","price":120000,"words":"Worn out by the mountains."}`, "GET", "/api/trucks/7/care", nil)
	bob.want(200, `"isOld":true`, "GET", "/api/trucks/7/book", nil)
}
