package api

import "testing"

// The forms of the museum. The rules are tested in the game itself.
func TestMuseumInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	const at = "/api/yards/2/museum"
	anna.want(409, "no museum in this yard", "GET", at, nil)
	bob.want(404, "not found", "GET", at, nil)
	p.exec(`INSERT INTO building (yard_id, plot, kind, level, paid) VALUES (2, 1, 'museum', 1, 0)`)
	bozena := `{"id":3,"name":"Božena","type":"truck","model":"bozena","look":{"parts":{},"paint":{},"sign":""},"plate":{"country":"CZ","text":"*"}`
	flea := `{"id":4,"name":"Flea","type":"van","model":"flea","look":{*},"plate":{*}`
	museum := func(stand, visitors string) string {
		return `{"stands":[` + stand + `],"exhibits":[` + bozena + `,"adds":180,"because":["The first truck of your company"],"why":"You need two other trucks that drive before she can rest"},
			` + flea + `,"adds":90,"because":["The first van of your company"],"why":null}],"entrance":200,"visitors":` + visitors + `,"costs":2000,"billDays":7}`
	}
	anna.wantText("GET", at, nil, museum("null", "5"))
	anna.want(409, "two other trucks", "PUT", at, fields{"stands": []any{3}, "key": numbered(1)})
	anna.want(422, "your own vehicles", "PUT", at, fields{"stands": []any{1}, "key": numbered(1)})
	anna.want(400, "UUID", "PUT", at, fields{"stands": []any{4}, "key": "no"})
	bob.want(404, "not found", "PUT", at, fields{"stands": []any{4}, "key": numbered(1)})
	for range 2 {
		anna.wantText("PUT", at, fields{"stands": []any{4}, "key": numbered(1)}, museum("4", "5"))
	}
	for _, k := range bob.trucks() {
		if k.IsShown != (k.ID == 4) {
			t.Errorf("vehicle %d: %v", k.ID, k.IsShown)
		}
	}
	bob.want(200, `{"plot":1,"kind":"museum","level":1,"site":null,"guests":[{"id":4,"name":"Flea",`, "GET", "/api/companies/2/yards", nil)
	anna.want(409, "it stands in the museum", "PUT", "/api/vehicles/4/driver", fields{"driverId": nil})
	anna.wantText("PUT", at, fields{"stands": []any{nil}, "key": numbered(2)}, museum("null", "5"))
}
