package api

import "testing"

// The forms of the old trucks from barns. The rules are tested in the game itself.
func TestBarnFindsInThePage(t *testing.T) {
	p := newPanel(t)
	anna := p.anna
	anna.wantText("GET", "/api/barn", nil, `[]`)
	// Another driver can have the same name by chance, so this has to be exactly the new one.
	p.exec(`WITH marta AS (INSERT INTO driver (company_id, name, age, face, home_city, city_id, is_owner, can_leave, wage, traits, hours, hours_at, ready_at)
			VALUES (2, 'Marta', 52, 4, 'prague', 'prague', false, true, 100, '{}', '{"extensionsLeft": 2}', $1::timestamptz, $1::timestamptz) RETURNING id)
		INSERT INTO barn_find (company_id, model, told_by, city_id, price, way_ms, heard_at, until, driver_id)
		SELECT 2, 'pelikan', 'other', 'kiel', 150000, 3600000 * 8, $1::timestamptz, $1::timestamptz + interval '1 hour', id FROM marta`, p.game.Now())
	const words = `I stopped for a coffee, and the lady at the next table wants her barn back. There is something under a blanket in it. It was there when she bought the farm, and it has never moved.`
	begin := func(state string) string {
		return `{"id":1,"state":"` + state + `","from":{"name":"Marta","age":52,"face":4},"words":"` + words + `","city":"kiel","price":150000,`
	}
	covered := `"shape":"round","known":null,"barn":{"isCovered":true,"done":[]},"steps":[],"work":null,"why":null,"truckId":null}`
	anna.wantText("GET", "/api/barn", nil, `[`+begin("heard")+`"until":*,"wayHours":8,"arrivesAt":null,"yard":null,`+covered+`]`)
	p.bob.wantText("GET", "/api/barn", nil, `[]`)
	const at = "/api/barn/1/"
	p.bob.want(404, "not found", "POST", at+"buy", fields{"price": 150000, "key": numbered(1)})
	anna.want(400, "UUID", "POST", at+"buy", fields{"price": 150000, "key": "no"})
	anna.want(409, "another price", "POST", at+"buy", fields{"price": 1, "key": numbered(1)})
	for range 2 {
		anna.wantText("POST", at+"buy", fields{"price": 150000, "key": numbered(1)}, begin("coming")+`"until":null,"wayHours":8,"arrivesAt":*,"yard":2,`+covered)
	}
	anna.want(409, "still on its way", "POST", at+"uncover", fields{})
	p.exec(`UPDATE barn_find SET arrives_at = $1`, p.game.Now())
	seen := begin("here") + `"until":null,"wayHours":8,"arrivesAt":null,"yard":2,"shape":"round","known":{"model":"pelikan","name":"Pelikan","plate":{"country":"DE","text":"KI *"}},"barn":{"isCovered":false,"done":[]},`
	const steps = `"steps":[{"step":"body","price":240000,"hours":30},{"step":"paint","price":90000,"hours":12},{"step":"engine","price":310000,"hours":36},{"step":"cab","price":130000,"hours":16},{"step":"wheels","price":110000,"hours":8}],`
	for range 2 {
		anna.wantText("POST", at+"uncover", fields{}, seen+steps+`"work":null,"why":"You need a workshop in your yard for this.","truckId":null}`)
	}
	anna.want(409, "you need a workshop", "POST", at+"restore", fields{"step": "paint", "price": 90000, "key": numbered(2)})
	p.exec(`INSERT INTO building (yard_id, plot, kind, level, paid) SELECT id, 1, 'workshop', 1, 0 FROM yard WHERE company_id = 2`)
	anna.want(422, "choose a step", "POST", at+"restore", fields{"step": "wings", "price": 90000, "key": numbered(2)})
	anna.wantText("POST", at+"restore", fields{"step": "paint", "price": 90000, "key": numbered(2)}, seen+steps+`"work":{"step":"paint","startedAt":*,"endsAt":*},"why":null,"truckId":null}`)
	anna.want(409, "still work on something else", "POST", at+"restore", fields{"step": "cab", "price": 130000, "key": numbered(3)})
	anna.want(200, `"kind":"barn"`, "GET", "/api/finance", nil)
}
