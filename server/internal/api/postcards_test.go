package api

import "testing"

// The forms of the beautiful places. The rules are tested in the game itself.
func TestPostcardsInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	const at = "/api/postcards"
	anna.wantText("GET", at, nil, `{"cards":[],"open":[],"closed":[]}`)
	p.exec(`INSERT INTO trip (truck_id, from_city, to_city, state, current_seq, departed_at, arrives_at, hours_after) SELECT 4, 'prague', 'prague', 'done', 0, now(), now(), '{}'`)
	p.exec(`INSERT INTO postcard SELECT 2, 'bastei', max(id), now(), 'Somebody', 7, 'flea', '{"sign": "Hello"}', '{"country": "CZ", "text": "1A2 3456"}' FROM trip`)
	p.exec(`INSERT INTO driver_message (company_id, postcard, truck_id, driver_id, at, until, near, text, told) SELECT 2, 'bastei', 4, driver_id, now(), now(), 'Bastei', 'These rocks.', true FROM truck WHERE id = 4`)
	anna.wantText("GET", at, nil, `{"cards":[{"place":"bastei","at":*,"words":"These rocks have stood here for millions of years. I have stood here for ten minutes, and I am cold already.",
		"driver":{"name":"Somebody","face":7},"van":{"model":"flea","look":{"parts":{},"paint":{},"sign":"Hello"},"plate":{"country":"CZ","text":"1A2 3456"}}}],"open":[],"closed":[]}`)
	bob.wantText("GET", at, nil, `{"cards":[],"open":[],"closed":[]}`)
	anna.wantText("GET", "/api/road-map", nil, `{"percent":{"all":0,"countries":[]},"meters":0,"lines":[]}`)
	anna.want(200, `"kind":"postcard","cause":"","text":"These rocks.","near":"Bastei","isOpen":false`, "GET", "/api/messages", nil)
	anna.want(200, `"fine":null,"place":"bastei"`, "GET", "/api/messages", nil)
	anna.want(200, `{"id":"bastei","name":"Bastei","city":"dresden","country":"DE","lon":14.056,"lat":50.9672,"load":"Ropes for a climbing school","closedIn":[]}`, "GET", "/api/world", nil)
}
