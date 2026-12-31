package api

import (
	"encoding/json"
	"fmt"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

// The plan for the day as the page uses it, field by field.
func TestDrafts(t *testing.T) {
	now := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	site, db, _ := newSiteAt(t, func() time.Time { return now })
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	var id int64
	if err := db.QueryRow(t.Context(), `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
		SELECT a.city_id, b.city_id, a.id, b.id, 'steel', 24, 123400, 1000, $2, $3 FROM place a, place b WHERE a.id = $1 AND b.id = 'kiel-melsdorf' RETURNING id`,
		*anna.trucks()[0].PlaceID, now.Add(12*time.Hour), now.Add(24*time.Hour)).Scan(&id); err != nil {
		t.Fatal(err)
	}
	const url = "/api/trucks/1/draft"
	const none = `{"income":0,"costs":0,"profit":0,"meters":0,"emptyMeters":0,"startsAt":null,"endsAt":null,"to":null,"late":0,"spareMs":null}`
	anna.wantText("GET", url, nil, `{"truckId":1,"version":0,"steps":[],"why":null,"booked":0,"room":3,"sum":`+none+`,"all":`+none+`}`)
	rest := now.Add(3 * time.Hour).UnixMilli()
	steps := []map[string]any{{"kind": "load", "freightId": id}, {"kind": "rest", "until": rest}, {"kind": "drive", "to": "berlin"}}
	load := fmt.Sprintf(`{"kind":"load","freightId":%d,"load":{"from":"prague","to":"kiel","fromPlace":"*","toPlace":"kiel-melsdorf","cargo":"steel","tonnes":24,"reward":123400,"dueAt":%d,"trailer":"curtain"},
		"state":"ok","why":null,"plan":{*},"time":{"spareMs":*,"parts":{"emptyMs":0,"loadingMs":*,"drivingMs":*,"breaksMs":0,"restsMs":0,"workshopMs":0,"otherMs":*},"reason":null}}`, id, now.Add(24*time.Hour).UnixMilli())
	drive := `{"kind":"drive","to":"berlin","state":"ok","why":null,"plan":{*},"time":null}`
	sum := `{"income":123400,"costs":*,"profit":*,"meters":2000,"emptyMeters":1000,"startsAt":*,"endsAt":*,"to":"berlin","late":0,"spareMs":*}`
	whole := func(version int) string {
		return fmt.Sprintf(`{"truckId":1,"version":%d,"steps":[%s,{"kind":"rest","until":%d,"state":"ok","why":null,"plan":null,"time":null},%s],"why":null,"booked":0,"room":4,"sum":%s,"all":%s}`, version, load, rest, drive, sum, sum)
	}
	text := anna.wantText("PUT", url, map[string]any{"version": 0, "steps": steps}, whole(1))
	anna.wantText("GET", url, nil, whole(1))
	anna.want(409, "changed on another page", "PUT", url, map[string]any{"version": 0, "steps": steps})
	anna.wantText("POST", "/api/drafts/compare", map[string]any{"drafts": []any{map[string]any{"truckId": 1, "steps": steps}, map[string]any{"truckId": 1, "steps": steps[2:]}}}, `{"drafts":[`+whole(0)+`,{"truckId":1,"version":0,"steps":[`+drive+`],*}]}`)

	// What the page gets can be sent back as it is.
	var draft game.DraftView
	if err := json.Unmarshal([]byte(text), &draft); err != nil {
		t.Fatal(err)
	}
	same := []game.DraftStep{}
	for _, s := range draft.Steps {
		same = append(same, s.DraftStep)
	}
	anna.wantText("PUT", url, map[string]any{"version": 1, "steps": same}, whole(2))

	bob.want(404, "not found", "GET", url, nil)
	bob.want(404, "not found", "PUT", url, map[string]any{"version": 2, "steps": steps})
	bob.want(404, "not found", "POST", "/api/drafts/compare", map[string]any{"drafts": []any{map[string]any{"truckId": 1}}})
	anna.want(422, "a step of a draft is", "PUT", url, map[string]any{"version": 2, "steps": []any{map[string]any{"kind": "sleep"}}})
	anna.want(400, "invalid request body", "PUT", url, map[string]any{"version": 2, "steps": []any{map[string]any{"kind": "load", "income": 5}}})

	const key = "00000000-0000-4000-8000-000000000001"
	book := func(incomes ...int) map[string]any {
		return map[string]any{"version": 2, "incomes": incomes, "key": key}
	}
	anna.want(400, "UUID", "POST", url+"/book", map[string]any{"version": 2, "incomes": []int{}, "key": "x"})
	anna.want(422, "for each step", "POST", url+"/book", book(123400))
	anna.want(409, `"draft":{"truckId":1,"version":2,`, "POST", url+"/book", book(123500, 0, 0))
	bob.want(404, "not found", "POST", url+"/book", book(123400, 0, 0))
	anna.wantText("POST", url+"/book", book(123400, 0, 0), `{}`)
	anna.wantText("POST", url+"/book", book(123400, 0, 0), `{}`)
	k := anna.trucks()[0]
	if k.Trip == nil || k.Trip.To != "kiel" || len(k.Steps) != 1 || k.Steps[0].Kind != game.StepDrive || k.Steps[0].RestsUntil == nil || k.Next != nil {
		t.Fatalf("truck = %+v", k)
	}
	step := k.Steps[0].Step
	anna.wantText("POST", "/api/bookings/rest", map[string]any{"truckId": 1, "step": step, "until": nil, "key": "00000000-0000-4000-8000-000000000002"}, `{}`)
	bob.want(404, "not found", "POST", "/api/bookings/rest", map[string]any{"truckId": 1, "step": step, "until": nil, "key": "00000000-0000-4000-8000-000000000003"})
	anna.want(409, "another price", "POST", "/api/bookings/cancel", map[string]any{"truckId": 1, "step": step, "fee": 5000})
	anna.wantText("POST", "/api/bookings/cancel", map[string]any{"truckId": 1, "step": step, "fee": 0}, `{}`)
	anna.want(409, "no next load", "POST", "/api/bookings/cancel", map[string]any{"truckId": 1, "step": step, "fee": 0})
	for _, other := range bob.trucks() {
		if other.ID == 1 && (other.Steps != nil || other.Next != nil) {
			t.Errorf("Bob sees the plan of Anna: %+v", other)
		}
	}
	t.Log(text)
}
