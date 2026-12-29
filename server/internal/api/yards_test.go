package api

import (
	"fmt"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The whole way of a player who builds, and of a rival who visits the yard. The JSON is
// the one that the page expects, see yards/ there.
func TestYards(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	hears, bobHears := anna.listen(), bob.listen()
	first, bobs := hears(), bobHears()
	if len(first.Yards) != 1 || len(bobs.Yards) != 1 || first.Yards[0].ID == bobs.Yards[0].ID {
		t.Fatalf("yards = %+v and %+v", first.Yards, bobs.Yards)
	}
	yard := first.Yards[0].ID
	path := func(what string) string { return fmt.Sprintf("/api/yards/%d/%s", yard, what) }
	free := func(plots ...int) string {
		list := ""
		for _, i := range plots {
			list += fmt.Sprintf(`,{"plot":%d,"kind":null,"level":0,"site":null}`, i)
		}
		return list
	}
	wantJSON(t, first.Yards[0], fmt.Sprintf(`{"id":%d,"city":"prague","size":"small","isHome":true,"growsSince":null,"growsUntil":null,"isAsleep":false,"look":{},"owned":{},"plots":[%s],"fuel":null,"books":{"earns":0,"costs":0,"nextAt":0}}`,
		yard, free(1, 2, 3)[1:]))
	anna.wantText("GET", "/api/yard/catalogue", nil, `{"sizes":{"large":{"plots":10,"truckPlaces":30,"sites":2,"allows":{*},"grow":null},"medium":{*},
		"small":{"plots":3,"truckPlaces":4,"sites":1,"allows":{"fuel":{"level":1,"count":1},"office":{"level":2,"count":1},"warehouse":{"level":2,"count":1},"wash":{"level":1,"count":1},"workshop":{"level":2,"count":1}},"grow":{"price":6000000,"hours":48}}},
		"buildings":{"fuel":[*],"office":[*],"warehouse":[*],"wash":[*],"workshop":[*]},"billDays":7,"stop":{"freeMinutes":10,"percentLater":50},"land":{"price":2500000,"percentBack":40}}`)

	p.david.want(200, "", "POST", "/api/admin/companies/2/money", fields{"adminPassword": secret, "amount": 20_000_000, "reason": "For the test", "key": keyA})
	build := fields{"plot": 2, "kind": "wash", "key": numbered(1)}
	bob.want(404, "not found", "POST", path("build"), build)
	for range 2 {
		anna.wantText("POST", path("build"), build, `{}`)
	}
	now := p.game.Now().UnixMilli()
	m := hears()
	for m.Yards[0].Plots[1].Site == nil {
		m = hears()
	}
	wantJSON(t, m.Yards[0].Plots, fmt.Sprintf(`[{"plot":1,"kind":null,"level":0,"site":null},{"plot":2,"kind":"wash","level":0,"site":{"level":1,"startedAt":%d,"endsAt":%d}}%s]`, now, now+4*3_600_000, free(3)))
	if m.Balance != 20_200_000 {
		t.Errorf("balance = %d", m.Balance)
	}
	anna.want(409, "the workers are busy with another building", "POST", path("build"), fields{"plot": 1, "kind": "office", "key": numbered(2)})
	anna.want(422, "no such plot", "POST", path("build"), fields{"plot": 9, "kind": "office", "key": numbered(2)})
	anna.want(422, "from the list", "POST", path("build"), fields{"plot": 1, "kind": "castle", "key": numbered(2)})
	anna.want(400, "UUID", "POST", path("build"), fields{"plot": 1, "kind": "office", "key": "x"})
	anna.wantText("POST", path("stop"), fields{"plot": 2, "key": numbered(3)}, `{"amount":800000}`)
	anna.want(409, "nothing is built there now", "POST", path("stop"), fields{"plot": 2, "key": numbered(4)})
	anna.wantText("POST", path("build"), fields{"plot": 2, "kind": "wash", "key": numbered(5)}, `{}`)
	anna.wantText("POST", path("grow"), fields{"key": numbered(6)}, `{}`)
	anna.want(409, "growing already", "POST", path("grow"), fields{"key": numbered(7)})
	look := fields{"look": fields{"tree-1": "tree-fir"}, "price": 30_000, "key": numbered(8)}
	anna.wantText("POST", path("look"), look, `{}`)
	anna.want(409, "another price", "POST", path("look"), fields{"look": fields{"sign": "sign-board"}, "price": 1, "key": numbered(9)})
	anna.want(422, "does not fit", "POST", path("look"), fields{"look": fields{"sign": "tree-fir"}, "price": 1, "key": numbered(9)})
	anna.want(409, "in this city already", "POST", "/api/yards", fields{"city": "prague", "key": numbered(10)})
	anna.want(409, "none of your vehicles", "POST", "/api/yards", fields{"city": "hamburg", "key": numbered(10)})
	anna.want(409, "stays yours for ever", "POST", path("leave"), fields{"key": numbered(11)})
	anna.want(409, "stop the work", "POST", path("tear-down"), fields{"plot": 2, "key": numbered(12)})

	// The rival sees what stands there, and nothing else. Nobody else sees anything.
	visit := fmt.Sprintf(`{"name":"%s","yards":[{"id":%d,"city":"prague","size":"small","isHome":true,"look":{"tree-1":"tree-fir"},"plots":[{"plot":1,"kind":null,"level":0,"site":null},
		{"plot":2,"kind":"wash","level":0,"site":{"level":1,"step":1}}%s],"growth":1}]}`, first.Trucks[2].CompanyName, yard, free(3))
	bob.wantText("GET", "/api/companies/2/yards", nil, visit)
	bob.want(404, "not found", "GET", "/api/companies/99/yards", nil)
	newBrowser(t, anna.site, "10.0.0.9").want(401, "", "GET", "/api/companies/2/yards", nil)

	// An admin finishes it.
	anna.want(404, "", "POST", fmt.Sprintf("/api/admin/yards/%d/finish", yard), fields{"key": numbered(13), "reason": ""})
	for range 2 {
		p.david.want(200, "{}", "POST", fmt.Sprintf("/api/admin/yards/%d/finish", yard), fields{"key": numbered(13), "reason": "A present"})
	}
	p.david.want(409, "nothing is built there now", "POST", fmt.Sprintf("/api/admin/yards/%d/finish", yard), fields{"key": numbered(14), "reason": ""})
	_, log, _ := p.david.call("GET", "/api/admin/log", nil)
	if !strings.Contains(log, `"action":"finish_yard"`) || !strings.Contains(log, `"what":["Medium yard","Truck wash, level 1"]`) || strings.Count(log, "finish_yard") != 1 {
		t.Errorf("log = %s", log)
	}
	_, players, _ := p.david.call("GET", "/api/admin/players", nil)
	if !strings.Contains(players, fmt.Sprintf(`"yards":[{"id":%d,"city":"prague","size":"medium"`, yard)) {
		t.Errorf("players = %s", players)
	}
	for m = hears(); m.Yards[0].Size != sim.MediumYard; m = hears() {
	}
	anna.wantText("POST", path("tear-down"), fields{"plot": 2, "key": numbered(15)}, `{"amount":320000}`)
	_, bank, _ := anna.call("GET", "/api/finance", nil)
	if !strings.Contains(bank, `"yard":"prague","what":"Truck wash, level 1"`) || !strings.Contains(bank, `"kind":"land"`) {
		t.Errorf("bank = %s", bank)
	}
}
