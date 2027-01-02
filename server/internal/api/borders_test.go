package api

import (
	"strings"
	"testing"
)

// The forms of a border. The rules are tested in the game itself.
func TestBordersInThePage(t *testing.T) {
	p := newPanel(t)
	p.anna.wantText("GET", "/api/borders", nil, `[]`) // a new world has none
	newBrowser(t, p.anna.site, "10.0.0.8").want(401, "sign in first", "GET", "/api/borders", nil)
	p.exec(`INSERT INTO border (region) VALUES ('eastern-poland')`)
	const waiting = `[{"region":"eastern-poland","name":"middle and eastern Poland","state":"waiting","cities":["warsaw",*],"towns":["wroclaw","katowice","poprad","opole","szczecin","zielonagora","zilina","kosice"],
		"line":[[16.7,54.57],*],"isSea":false,"startsAt":null,"opensAt":null,"openedAt":null,"goalTonnes":0,"tonnes":0,"ownTonnes":0,"helpers":[],"sign":null}]`
	p.anna.wantText("GET", "/api/borders", nil, waiting)
	p.david.wantText("GET", "/api/admin/borders", nil, waiting)
	p.anna.want(404, "", "GET", "/api/admin/borders", nil)

	const at = "/api/admin/borders/eastern-poland/"
	for _, what := range []string{"start", "open"} {
		p.david.want(409, "does not have this part of the map yet", "POST", at+what, fields{"reason": "for the test"})
	}
	p.david.want(422, "the goal is from 1 to 100000 tonnes", "POST", at+"goal", fields{"goalTonnes": 0})
	p.david.want(404, "", "POST", at+"close", fields{})
	p.david.want(404, "no such border", "POST", strings.Replace(at, "eastern-poland", "atlantis", 1)+"open", fields{})
	p.anna.want(404, "", "POST", at+"open", fields{})

	p.exec(`WITH e AS (INSERT INTO world_event (kind, number, cities, warns_at, starts_at, ends_at, over_at, goal, is_end_known) SELECT 'border', 1, '{wroclaw}', now(), now(), now() + interval '99 years', now() + interval '99 years', 300, true RETURNING id)
		UPDATE border SET event_id = e.id FROM e`)
	p.david.want(200, `"goalTonnes":450`, "POST", at+"goal", fields{"goalTonnes": 450, "reason": "more to do"})
	p.anna.want(200, `"goalTonnes":450,"tonnes":0,"ownTonnes":0,"helpers":[],"sign":null}]`, "GET", "/api/borders", nil)
	p.david.want(200, `"action":"change_border_goal","subject":"eastern-poland"`, "GET", "/api/admin/log", nil)
	p.anna.want(200, `"events":[]`, "GET", "/api/outside", nil) // that list has only droughts
	p.david.want(200, "[]", "GET", "/api/admin/events", nil)

	p.exec(`UPDATE border SET opened_at = now()`)
	p.anna.want(200, `"state":"open","cities":["warsaw",`, "GET", "/api/borders", nil)
	p.anna.want(200, `"sign":{"title":"Welcome to middle and eastern Poland","text":"Nobody knows who opened this barrier. One morning, it was up.","companies":[]}}]`, "GET", "/api/borders", nil)
	p.david.want(409, "this border is open already", "POST", at+"open", fields{})
}
