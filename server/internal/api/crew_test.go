package api

import (
	"bytes"
	"encoding/json"
	"fmt"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/account"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

// Everything about the people on a train by requests.
func TestACrewByRequests(t *testing.T) {
	t.Parallel()
	clock, db := newClock(time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)), testdb.New(t)
	g, err := game.New(t.Context(), db, fakeRouter{}, game.Config{Now: clock.now, Cities: testdb.SmallMap, Lines: game.LinesOn})
	if err != nil {
		t.Fatal(err)
	}
	site := httptest.NewServer(New(g, account.New(db, g), Config{TrustProxy: true}))
	t.Cleanup(site.Close)
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "hamburg"))
	newBrowser(t, site, "10.0.0.3").want(401, "sign in first", "GET", "/api/crew", nil)
	giveMoney(t, db, "Anna Trans", 200_000_00)

	read := func(b *browser) (v game.CrewView, text string) {
		t.Helper()
		status, text, _ := b.call("GET", "/api/crew", nil)
		d := json.NewDecoder(bytes.NewReader([]byte(text)))
		d.DisallowUnknownFields()
		if err := d.Decode(&v); err != nil || status != 200 {
			t.Fatalf("%d %.300s, %v", status, text, err)
		}
		return v, text
	}
	v, text := read(anna)
	if !strings.HasPrefix(text, `{"members":[],"applicants":[],"messages":[],"adverts":[{"role":"engineDriver","line":"rail","price":25000,"canPlace":true,"why":null}`) || len(v.Adverts) != 5 || len(v.School) != 2 {
		t.Errorf("without anybody: %s", text)
	}
	anna.want(200, `{"id":`, "POST", "/api/lines/rail/carriers", fields{"key": numbered(1), "model": "rail_1", "stop": "prague-uhrineves", "price": 120_000_00})
	news := anna.live().Lines
	anna.want(422, "from the list", "POST", "/api/crew/adverts", fields{"key": numbered(2), "role": "cook", "price": 1})
	anna.want(409, "another price", "POST", "/api/crew/adverts", fields{"key": numbered(2), "role": "engineDriver", "price": 1})
	for range 2 {
		anna.want(200, "{}", "POST", "/api/crew/adverts", fields{"key": numbered(3), "role": "engineDriver", "price": 250_00})
	}
	if after := anna.live().Lines; *after == *news {
		t.Error("the live message does not tell that something is new")
	}
	v, text = read(anna)
	if len(v.Applicants) != 3 || v.Applicants[0].Words == "" || strings.Contains(text, "hidden") || strings.Contains(text, `"traits"`) {
		t.Fatalf("applicants = %s", text)
	}
	hire := "/api/crew/applicants/" + fmt.Sprint(v.Applicants[0].ID)
	bob.want(409, "not here any more", "POST", hire, fields{"key": numbered(90)})
	anna.want(200, `{"id":1}`, "POST", hire, fields{"key": numbered(4)})
	seat := "/api/carriers/1/crew"
	bob.want(404, "not found", "POST", seat, fields{"key": numbered(91), "seat": "driver1", "member": 1})
	anna.want(422, "no such seat", "POST", seat, fields{"key": numbered(5), "seat": "captain", "member": 1})
	anna.want(200, "{}", "POST", seat, fields{"key": numbered(6), "seat": "driver1", "member": 1})
	anna.want(200, `"crew":[{"seat":"driver1","role":"engineDriver","member":1},{"seat":"driver2","role":"engineDriver","member":null}]`, "GET", "/api/lines", nil)
	anna.want(200, `"crew":{"seats":[{"seat":"driver1","role":"engineDriver"`, "POST", "/api/carriers/1/quote", fields{"loads": []int64{}, "departsAt": 5})
	// Any number is a question with an answer, also one from long ago or from far in the future.
	for day := int64(0); day < 120; day++ {
		for _, at := range []int64{day * 21_600_000, -day * 1e15, day * 7e15} {
			anna.want(200, `"why":"it is too late for this departure`, "POST", "/api/carriers/1/quote", fields{"loads": []int64{}, "departsAt": at})
		}
	}
	anna.want(200, "{}", "POST", "/api/crew/read", fields{"upTo": 99})
	anna.want(409, "always stays there", "POST", "/api/drivers/1/learn", fields{"key": numbered(7), "role": "engineDriver", "carrier": 1, "price": 1_500_00})
	bob.want(404, "not found", "POST", "/api/crew/members/1/dismiss", fields{"key": numbered(92)})
	anna.want(200, "{}", "POST", "/api/crew/members/1/dismiss", fields{"key": numbered(8)})
	if v, _ := read(anna); len(v.Members) != 0 {
		t.Errorf("members = %+v", v.Members)
	}
}
