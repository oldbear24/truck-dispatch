package api

import (
	"encoding/json"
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
	data, _ := json.Marshal(first.Yards[0].Site)
	site := string(data)
	path := func(what string) string { return fmt.Sprintf("/api/yards/%d/%s", yard, what) }
	price := func(kind string) sim.Money { return sim.BuildingKind(kind).Level(1).Price }
	free := func(end string, plots ...int) string { // the owner also sees what comes back
		list := ""
		for _, i := range plots {
			list += fmt.Sprintf(`,{"plot":%d,"kind":null,"level":0,"site":null%s}`, i, end)
		}
		return list
	}
	const back = `,"back":null,"guests":null`
	wantJSON(t, first.Yards[0], fmt.Sprintf(`{"id":%d,"city":"prague","size":"small","isHome":true,"site":%s,"movePrice":0,"growsSince":null,"growsUntil":null,"isAsleep":false,"look":{},"owned":{},"plots":[%s],"fuel":null,"books":{"earns":0,"costs":0,"nextAt":0},"back":null}`,
		yard, site, free(back, 1, 2, 3)[1:]))
	anna.wantText("GET", "/api/yard/catalogue", nil, `{"sizes":{"large":{"plots":10,"truckPlaces":30,"sites":2,"allows":{*},"grow":null},"medium":{*},
		"small":{"plots":3,"truckPlaces":4,"sites":1,"allows":{"fuel":{"level":1,"count":1},"museum":{"level":1,"count":1},"office":{"level":2,"count":1},"warehouse":{"level":2,"count":1},"wash":{"level":1,"count":1},"workshop":{"level":2,"count":1}},"grow":{"price":*,"hours":48}}},
		"buildings":{"fuel":[*],"museum":[*,"does":{"stands":6},"paysBackDays":null}],"office":[*],"warehouse":[*],"wash":[*],"workshop":[*]},"billDays":7,"stop":{"freeMinutes":10,"percentLater":50},"land":{"price":*,"percentBack":40,"move":*},"nextTruck":null}`)

	p.david.want(200, "", "POST", "/api/admin/companies/2/money", fields{"adminPassword": secret, "amount": 20_000_000, "reason": "For the test", "key": keyA})
	build := fields{"plot": 2, "kind": "wash", "price": price("wash"), "key": numbered(1)}
	bob.want(404, "not found", "POST", path("build"), build)
	for range 2 {
		anna.wantText("POST", path("build"), build, `{}`)
	}
	now := p.game.Now().UnixMilli()
	// A message reads the money before the yards, so one can have the new building and
	// still the old balance. The next one is right.
	m := hears()
	for m.Yards[0].Plots[1].Site == nil || m.Balance == 21_000_000 {
		m = hears()
	}
	wantJSON(t, m.Yards[0].Plots, fmt.Sprintf(`[%s,{"plot":2,"kind":"wash","level":0,"site":{"level":1,"startedAt":%[2]d,"endsAt":%[3]d,"back":[{"amount":%[4]d,"until":%[5]d},{"amount":%[6]d,"until":null}]},"back":null,"guests":null}%[7]s]`,
		free(back, 1)[1:], now, now+4*3_600_000, price("wash"), now+600_000, price("wash")/2, free(back, 3)))
	if m.Balance != 21_000_000-sim.Wash.Level(1).Price {
		t.Errorf("balance = %d", m.Balance)
	}
	anna.want(409, "the workers are busy with another building", "POST", path("build"), fields{"plot": 1, "kind": "office", "price": price("office"), "key": numbered(2)})
	anna.want(422, "no such plot", "POST", path("build"), fields{"plot": 9, "kind": "office", "price": price("office"), "key": numbered(2)})
	anna.want(422, "from the list", "POST", path("build"), fields{"plot": 1, "kind": "castle", "key": numbered(2)})
	anna.want(422, "no such plot", "POST", path("tear-down"), fields{"plot": 1 << 40, "key": numbered(2)})
	anna.want(409, "nothing is built there now", "POST", path("stop"), fields{"plot": 1 << 40, "key": numbered(2)})
	anna.want(422, "no such plot", "POST", path("build"), fields{"plot": 1 << 40, "kind": "office", "price": price("office"), "key": numbered(2)})
	for _, body := range []fields{{"siteId": "a\x00b", "price": 0, "key": numbered(2)}, {"city": "prague", "siteId": "\x00", "price": 0, "key": numbered(2)}, {"look": fields{"tree\x00": "tree-fir"}, "price": 0, "key": numbered(2)}, {"name": "\x00"}} {
		for _, where := range []string{path("move"), "/api/yards", path("look"), "/api/service-trucks/1"} {
			anna.want(400, "invalid request body", "POST", where, body)
		}
	}
	anna.want(404, "", "GET", "/api/cities/a%00b/sites", nil)
	anna.want(400, "UUID", "POST", path("build"), fields{"plot": 1, "kind": "office", "key": "x"})
	anna.wantText("POST", path("stop"), fields{"plot": 2, "key": numbered(3)}, fmt.Sprintf(`{"amount":%d}`, sim.Wash.Level(1).Price))
	anna.want(409, "nothing is built there now", "POST", path("stop"), fields{"plot": 2, "key": numbered(4)})
	anna.want(409, "another price", "POST", path("build"), fields{"plot": 2, "kind": "wash", "key": numbered(5)}) // a page that does not know it
	anna.wantText("POST", path("build"), fields{"plot": 2, "kind": "wash", "price": price("wash"), "key": numbered(5)}, `{}`)
	land := sim.SmallYard.Terms().Grow.Price
	anna.want(409, "another price", "POST", path("grow"), fields{"price": land - 1, "key": numbered(6)})
	anna.wantText("POST", path("grow"), fields{"price": land, "key": numbered(6)}, `{}`)
	anna.want(409, "growing already", "POST", path("grow"), fields{"price": land, "key": numbered(7)})
	look := fields{"look": fields{"tree-1": "tree-fir"}, "price": 30_000, "key": numbered(8)}
	anna.wantText("POST", path("look"), look, `{}`)
	anna.want(409, "another price", "POST", path("look"), fields{"look": fields{"sign": "sign-board"}, "price": 1, "key": numbered(9)})
	anna.want(422, "does not fit", "POST", path("look"), fields{"look": fields{"sign": "tree-fir"}, "price": 1, "key": numbered(9)})
	anna.want(409, "in this city already", "POST", "/api/yards", fields{"city": "prague", "price": 1_200_000, "key": numbered(10)})
	anna.want(409, "nobody of your company has been", "POST", "/api/yards", fields{"city": "hamburg", "price": 1_200_000, "key": numbered(10)})
	anna.want(409, "stays yours for ever", "POST", path("leave"), fields{"key": numbered(11)})
	anna.want(409, "stop the work", "POST", path("tear-down"), fields{"plot": 2, "key": numbered(12)})

	// The rival sees what stands there, and nothing else. Nobody else sees anything.
	visit := fmt.Sprintf(`{"name":"%s","yards":[{"id":%d,"city":"prague","size":"small","isHome":true,"site":%s,"look":{"tree-1":"tree-fir"},"plots":[%s,
		{"plot":2,"kind":"wash","level":0,"site":{"level":1,"step":1},"guests":null}%s],"growth":1}]}`, first.Trucks[2].CompanyName, yard, site, free(`,"guests":null`, 1)[1:], free(`,"guests":null`, 3))
	bob.wantText("GET", "/api/companies/2/yards", nil, visit)
	bob.want(404, "not found", "GET", "/api/companies/99/yards", nil)
	newBrowser(t, anna.site, "10.0.0.9").want(401, "", "GET", "/api/companies/2/yards", nil)

	bob.wantText("GET", "/api/yards/map", nil, fmt.Sprintf(`[{*},{"id":%d,"companyId":2,"name":"Anna Trans","city":"prague","size":"small","site":%s,"colours":["#*","#*"],"isBuilding":true}*]`, yard, site))
	_, list, _ := anna.call("GET", "/api/cities/prague/sites", nil)
	if !strings.HasPrefix(list, `[{"id":"`) || strings.Contains(list, site) {
		t.Errorf("free sites = %s", list)
	}
	anna.want(404, "not found", "GET", "/api/cities/atlantis/sites", nil)
	bob.want(404, "not found", "POST", path("move"), fields{"siteId": first.Yards[0].Site.ID, "price": 0, "key": numbered(20)})
	anna.want(409, "there already", "POST", path("move"), fields{"siteId": first.Yards[0].Site.ID, "price": 0, "key": numbered(20)})
	anna.want(422, "from the map", "POST", path("move"), fields{"siteId": "nowhere", "price": 0, "key": numbered(20)})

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
	anna.wantText("POST", path("tear-down"), fields{"plot": 2, "key": numbered(15)}, fmt.Sprintf(`{"amount":%d}`, sim.Wash.Level(1).Price*40/100))
	// What only shows with some buildings.
	for i, kind := range []string{"fuel", "workshop", "office"} {
		anna.wantText("POST", path("build"), fields{"plot": i + 1, "kind": kind, "price": price(kind), "key": numbered(30 + i)}, `{}`)
		p.david.want(200, "{}", "POST", fmt.Sprintf("/api/admin/yards/%d/finish", yard), fields{"key": numbered(40 + i), "reason": ""})
	}
	for m = hears(); m.Yards[0].Fuel == nil || m.Yards[0].Plots[2].Level == 0; m = hears() {
	}
	offer := m.Yards[0].Fuel.Offer
	wantJSON(t, m.Yards[0].Fuel, fmt.Sprintf(`{"litres":0,"tank":5000,"price":0,"room":5000,"ordered":null,"offer":{"price":%d,"until":%d}}`, offer.Price, offer.Until))
	anna.want(409, "another price", "POST", path("fuel"), fields{"litres": 500, "price": offer.Price + 1, "key": numbered(50)})
	anna.wantText("POST", path("fuel"), fields{"litres": 500, "price": offer.Price, "key": numbered(50)}, `{}`)
	anna.want(409, "still on its way", "POST", path("fuel"), fields{"litres": 500, "price": offer.Price, "key": numbered(51)})
	bob.want(404, "not found", "POST", "/api/trucks/3/service", fields{"isOn": false})
	anna.wantText("POST", "/api/trucks/3/service", fields{"isOn": false}, `{}`)
	wantJSON(t, anna.trucks()[2].Service, `{"isOn":false,"kmLeft":0}`)
	if k := bob.trucks()[2]; k.Service != nil {
		t.Errorf("a rival sees %+v", k.Service)
	}
	anna.want(200, `"desks":1`, "GET", "/api/dispatcher", nil)
	anna.want(409, "needs an office", "POST", "/api/dispatcher/hire", fields{"desk": 2, "key": numbered(52)})
	anna.want(422, "only two desks", "GET", "/api/dispatcher?desk=3", nil)
	anna.want(200, `"service":{"minutes":60,"isIn":true}`, "POST", "/api/quotes", fields{"truckId": 3, "to": "kiel", "service": true})

	_, bank, _ := anna.call("GET", "/api/finance", nil)
	if !strings.Contains(bank, `"yard":"prague","what":"Truck wash, level 1"`) || !strings.Contains(bank, `"kind":"land"`) {
		t.Errorf("bank = %s", bank)
	}
}

// Service trucks and calls in the live data and in a message, as the page expects them.
func TestServiceTrucksInThePage(t *testing.T) {
	p := newPanel(t)
	anna, bob := p.anna, p.bob
	p.exec(`INSERT INTO building (yard_id, plot, kind, site_since, site_until, site_paid) VALUES (2, 1, 'workshop', $1, $1, 0)`, p.game.Now())
	p.david.want(200, "{}", "POST", "/api/admin/yards/2/finish", fields{"key": numbered(1), "reason": ""})
	road := p.count(`INSERT INTO route_cache (from_city, to_city, vehicle_class, meters, drive_ms, points, stops, has_looked, detour_to)
		VALUES ('prague', 'prague', 'van35', 40000, 2400000, '[[14.5,50.1,0],[14.9,50.3,2400000]]', '[]', true, 'service') RETURNING id`)
	hears, bobHears := anna.listen(), bob.listen()
	first := hears()
	if m := bobHears(); m.ServiceTrucks == nil || len(m.ServiceTrucks) != 0 || m.Calls == nil || len(m.Calls) != 0 {
		t.Errorf("a rival hears of %+v and %+v", m.ServiceTrucks, m.Calls)
	}
	wantJSON(t, first.ServiceTrucks, fmt.Sprintf(`[{"id":1,"yardId":2,"companyId":2,"companyName":"Anna Trans","name":"Helper","plate":{"country":"CZ","text":%q},"city":"prague","helpsOthers":true,"job":null,"callsLeft":3,"moreCallsAt":%d,"callsText":"3 more calls today."}]`,
		first.ServiceTrucks[0].Plate.Text, *first.ServiceTrucks[0].MoreCallsAt))
	p.david.want(409, "no road to a place near by", "POST", "/api/admin/yards/2/call", fields{"key": numbered(2)})
	p.exec(`INSERT INTO call_spot (site_id, route_id, near, lon, lat) SELECT site_id, $1, 'Louny', 14.9, 50.3 FROM yard WHERE id = 2`, road)
	anna.want(404, "", "POST", "/api/admin/yards/2/call", fields{"key": numbered(2)})
	for range 2 {
		p.david.want(200, "{}", "POST", "/api/admin/yards/2/call", fields{"key": numbered(2)})
	}
	m := hears()
	for len(m.Calls) == 0 {
		m = hears()
	}
	c := m.Calls[0]
	wantJSON(t, m.Calls, fmt.Sprintf(`[{"id":%d,"yardId":2,"cause":%q,"vehicle":%q,"near":"Louny","lon":14.9,"lat":50.3,"routeId":%q,"km":40,"driveMinutes":40,"thereAt":%d,"workMinutes":%d,"pays":%d,"costs":3400,"until":%d}]`,
		c.ID, c.Cause, c.Vehicle, c.RouteID, c.ThereAt, c.WorkMinutes, c.Pays, c.Until))
	call := fmt.Sprintf("/api/calls/%d", c.ID)
	bob.want(409, "somebody else has helped by now", "POST", call, fields{"serviceTruckId": 1, "key": numbered(3)})
	for range 2 {
		anna.wantText("POST", call, fields{"serviceTruckId": 1, "key": numbered(4)}, `{}`)
	}
	anna.want(409, "somebody else has helped by now", "POST", call, fields{"serviceTruckId": 1, "key": numbered(5)})
	for m = hears(); m.ServiceTrucks[0].Job == nil; m = hears() {
	}
	if v := m.ServiceTrucks[0]; *v.CallsLeft != 2 || *v.CallsText != "2 more calls today." || *v.MoreCallsAt <= p.game.Now().UnixMilli() {
		t.Errorf("%d calls left, %q, more at %d", *v.CallsLeft, *v.CallsText, *v.MoreCallsAt)
	}
	j := m.ServiceTrucks[0].Job
	job := fmt.Sprintf(`{"kind":"stranger","truckId":null,"vehicle":%q,"cause":%q,"near":"Louny","routeId":%q,"startsAt":%d,"thereAt":%d,"readyAt":%d,"backAt":%d,`, c.Vehicle, c.Cause, c.RouteID, j.StartsAt, j.ThereAt, j.ReadyAt, j.BackAt)
	wantJSON(t, j, job+fmt.Sprintf(`"pays":%d,"costs":3400}`, c.Pays))
	other := bobHears()
	for len(other.ServiceTrucks) == 0 {
		other = bobHears()
	}
	wantJSON(t, other.ServiceTrucks, `[{"id":1,"yardId":2,"companyId":2,"companyName":"Anna Trans","name":"Helper","plate":{"country":"CZ","text":"`+first.ServiceTrucks[0].Plate.Text+`"},"city":"prague","helpsOthers":null,"job":`+job+`"pays":null,"costs":null},"callsLeft":null,"moreCallsAt":null,"callsText":null}]`)
	p.exec(`INSERT INTO service_call (yard_id, spot_id, cause, vehicle, work_ms, pays, began_at, until, taken_at) SELECT yard_id, spot_id, cause, vehicle, work_ms, pays, began_at, until, taken_at FROM service_call, generate_series(1, 2) WHERE taken_at IS NOT NULL`)
	p.exec(`INSERT INTO service_job (service_truck_id, kind, call_id, route_id, near, cause, pays, costs, starts_at, there_at, ready_at, back_at)
		SELECT 1, 'stranger', c.id, $1, 'Louny', c.cause, 0, 0, c.taken_at, c.taken_at, c.taken_at, c.taken_at + interval '1 minute' FROM service_call c WHERE NOT EXISTS (SELECT FROM service_job WHERE call_id = c.id)`, road)
	p.david.want(409, "the mechanic has done enough for today, new calls come after midnight", "POST", "/api/admin/yards/2/call", fields{"key": numbered(6)})
	bob.want(404, "not found", "POST", "/api/service-trucks/1", fields{"name": "Mine"})
	anna.want(422, "", "POST", "/api/service-trucks/1", fields{"name": ""})
	anna.wantText("POST", "/api/service-trucks/1", fields{"name": "Anton", "helpsOthers": false}, `{}`)
	anna.wantText("POST", "/api/service-trucks/1", fields{}, `{}`)
	for m = hears(); m.ServiceTrucks[0].Name != "Anton" || *m.ServiceTrucks[0].HelpsOthers; m = hears() {
	}
	_, log, _ := p.david.call("GET", "/api/admin/log", nil)
	if strings.Count(log, `"action":"add_call"`) != 1 {
		t.Errorf("log = %s", log)
	}
}
