package api

import (
	"sync/atomic"
	"testing"
	"time"
)

// The forms of the own home, and that a look pays the wage. The rules are tested in the game itself.
func TestHomeInThePage(t *testing.T) {
	var passed atomic.Int64
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	site, _, g := newSiteAt(t, func() time.Time { return start.Add(time.Duration(passed.Load())) })
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob_1", "Bob Trans", "berlin"))
	const models = `[{"kind":"truck","model":"bozena","at":*},{"kind":"van","model":"flea","at":*}]`
	anna.wantText("GET", "/api/home", nil, `{"kind":"small_flat","city":"prague","address":{"id":"prague-*","name":"*","lon":*,"lat":*},"look":{},"owned":{},"money":0,
		"wage":{"amount":0,"step":5000,"most":200000,"billsAYear":16,"nextAt":null,"ready":0,"waits":null,"keeps":200000,"reserve":200000,"due":{"leases":0,"people":0,"buildings":0,"debts":0,"trips":0},"days":120,"balance":1000000,"lastWeek":0},
		"statement":[],"help":{"bed":{"level":0,"minutes":[660,640,620,600]},"desk":{"level":0,"minutes":[0,3,6,10]},"kitchen":{"level":0,"percent":[0,0.5,1,1.5]}},
		"memories":{"letters":[{"id":"start","at":*}],"postcards":[],"sights":[],"badges":[],"models":`+models+`}}`)

	anna.want(422, "in steps of 50 EUR", "POST", "/api/home/wage", fields{"amount": 5001, "key": numbered(1)})
	anna.wantText("POST", "/api/home/wage", fields{"amount": 200_000, "key": numbered(2)}, `{}`)
	passed.Add(int64(42 * time.Hour)) // the first bill
	if _, err := g.ProcessDue(t.Context()); err != nil {
		t.Fatal(err)
	}
	anna.want(200, `"money":0,"wage":{"amount":200000,`, "GET", "/api/home", nil)
	anna.want(200, `"ready":200000,"waits":null`, "GET", "/api/home", nil)
	anna.want(200, "", "POST", "/api/here", struct{}{})
	anna.want(200, `"money":200000,"wage":{"amount":200000,`, "GET", "/api/home", nil)
	anna.want(200, `"statement":[{"id":`, "GET", "/api/home", nil)
	anna.want(200, `"kind":"own_wage"`, "GET", "/api/finance", nil)

	look := fields{"bed": "bed-simple"}
	anna.want(409, "another price", "POST", "/api/home/look", fields{"look": look, "price": 1, "key": numbered(3)})
	anna.want(409, "not enough private money", "POST", "/api/home/look", fields{"look": fields{"bed": "bed-simple", "kitchen": "kitchen-large"}, "price": 275_000, "key": numbered(4)})
	anna.want(422, "does not fit there", "POST", "/api/home/look", fields{"look": fields{"bed": "kitchen-large"}, "price": 240_000, "key": numbered(5)})
	anna.wantText("POST", "/api/home/look", fields{"look": look, "price": 35_000, "key": numbered(6)}, `{}`)
	anna.want(200, `"look":{"bed":"bed-simple"},"owned":{"bed-simple":1},"money":165000,`, "GET", "/api/home", nil)
	anna.want(200, `"kind":"things","amount":-35000,"balance":165000,"things":{"bed-simple":1}}`, "GET", "/api/home", nil)

	bob.want(200, `"city":"berlin"`, "GET", "/api/home", nil)
	bob.want(200, `"money":0,`, "GET", "/api/home", nil)
	newBrowser(t, site, "10.0.0.9").want(401, "sign in first", "GET", "/api/home", nil)
}
