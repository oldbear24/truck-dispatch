package api

import (
	"encoding/json"
	"fmt"
	"sync/atomic"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

func TestNextLoadAndReport(t *testing.T) {
	start := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
	var passed atomic.Int64
	clock := func() time.Time { return start.Add(time.Duration(passed.Load())) }
	site, db, g := newSiteAt(t, clock)
	wait := func(d time.Duration) {
		t.Helper()
		passed.Add(int64(d))
		if _, err := g.ProcessDue(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	offer := func(from, to string) (id int64) {
		t.Helper()
		if err := db.QueryRow(t.Context(), `INSERT INTO freight (from_city, to_city, cargo, tonnes, reward, meters, expires_at, due_at)
			VALUES ($1, $2, 'steel', 24, 123400, 1000, $3, $4) RETURNING id`, from, to, clock().Add(12*time.Hour), clock().Add(24*time.Hour)).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	anna.want(200, "[]", "GET", "/api/trips", nil)

	const url = "/api/bookings/1"
	first, second := offer("prague", "kiel"), offer("kiel", "rostock")
	next := map[string]any{"truckId": 1, "freightId": second, "next": true}
	booking := map[string]any{"truckId": 1, "freightId": second, "key": "00000000-0000-4000-8000-000000000002"}
	anna.want(409, "no longer available", "POST", "/api/quotes", next) // no truck of hers goes to Kiel yet
	anna.want(200, "{}", "POST", "/api/trips", map[string]any{"truckId": 1, "freightId": first, "key": "00000000-0000-4000-8000-000000000001"})

	annaHears, bobHears := anna.listen(), bob.listen()
	if m := annaHears(); len(m.Trucks) != 2 || m.Trucks[0].Next != nil {
		t.Fatalf("message = %+v, want both trucks and no next load", m)
	}
	bobHears()

	// Loading, driving and unloading take three game hours, which is 45 real minutes.
	arrival, end := start.Add(45*time.Minute).UnixMilli(), start.Add(90*time.Minute).UnixMilli()
	anna.want(200, fmt.Sprintf(`"departsAt":%d,"arrivesAt":%d`, arrival, end), "POST", "/api/quotes", next)
	anna.want(422, "only freight can be booked ahead", "POST", "/api/quotes", map[string]any{"truckId": 1, "to": "rostock", "next": true})
	bob.want(404, "not found", "POST", "/api/quotes", next)
	bob.want(404, "not found", "POST", "/api/bookings", booking)
	bob.want(404, "not found", "DELETE", url, nil)
	anna.want(400, "UUID", "POST", "/api/bookings", map[string]any{"truckId": 1, "freightId": second, "key": "no uuid"})
	anna.want(403, "", "POST", "/api/bookings", booking, "Sec-Fetch-Site", "cross-site")
	anna.want(404, "", "DELETE", "/api/bookings/one", nil)
	anna.want(409, "no next load", "DELETE", url, nil)

	anna.want(200, "{}", "POST", "/api/bookings", booking)
	if m := annaHears(); len(m.Trucks) != 1 || m.Trucks[0].Next == nil {
		t.Fatalf("message = %+v, want the booked load", m)
	} else {
		wantJSON(t, m.Trucks[0].Next, fmt.Sprintf(`{"freightId":%d,"from":"kiel","to":"rostock","cargo":"steel","tonnes":24,"meters":1000,
			"reward":123400,"income":123400,"costs":{"fuel":45,"tolls":20,"wages":4200,"upkeep":5},"profit":119130,
			"dueAt":%d,"departsAt":%d,"arrivesAt":%d}`, second, start.Add(24*time.Hour).UnixMilli(), arrival, end))
	}
	anna.want(200, "{}", "POST", "/api/bookings", booking)
	anna.want(409, "already has a next load", "POST", "/api/quotes", next)
	anna.want(403, "", "DELETE", url, nil, "Sec-Fetch-Site", "cross-site")
	if m := bob.live(); m.Trucks[0].Trip == nil || m.Trucks[0].Next != nil {
		t.Errorf("a rival sees %+v, want the trip without the next load", m.Trucks[0])
	}

	anna.want(200, "{}", "DELETE", url, nil)
	if m := annaHears(); len(m.Trucks) != 1 || m.Trucks[0].Next != nil {
		t.Errorf("message = %+v, want the load gone", m)
	}
	booking["key"] = "00000000-0000-4000-8000-000000000003"
	anna.want(200, "{}", "POST", "/api/bookings", booking)
	if m := annaHears(); m.Trucks[0].Next == nil {
		t.Errorf("message = %+v, want the load booked again", m)
	}

	wait(45 * time.Minute)
	for _, hears := range []func() liveMessage{annaHears, bobHears} {
		for m := hears(); m.Trucks[0].Next != nil || m.Trucks[0].Trip == nil || m.Trucks[0].Trip.To != "rostock"; m = hears() {
			// The stages of the first trip may come one by one.
			if m.Trucks[0].Trip == nil || m.Now < arrival {
				t.Fatalf("message = %+v, want nothing before the arrival, and then the next trip at once", m)
			}
		}
	}

	wait(45 * time.Minute)
	anna.want(200, fmt.Sprintf(`[{"id":2,"truckNumber":1,"from":"kiel","to":"rostock","cargo":"steel","tonnes":24,"meters":1000,"departedAt":%d,"arrivedAt":%d,`+
		`"income":123400,"profit":119130,"late":false},{"id":1,`, arrival, end), "GET", "/api/trips", nil)
	bob.want(200, "[]", "GET", "/api/trips", nil)
	bob.want(404, "not found", "GET", "/api/trips/2", nil)
	anna.want(404, "not found", "GET", "/api/trips/3", nil)
	anna.want(404, "", "GET", "/api/trips/two", nil)
	_, text, _ := anna.call("GET", "/api/trips/2", nil)
	var report game.TripReport
	if err := json.Unmarshal([]byte(text), &report); err != nil || len(report.Segments) != 3 {
		t.Fatalf("report = %s, %v", text, err)
	}
	loaded, driven := start.Add(60*time.Minute).UnixMilli(), start.Add(75*time.Minute).UnixMilli()
	wantJSON(t, json.RawMessage(text), fmt.Sprintf(`{"id":2,"truckNumber":1,"from":"kiel","to":"rostock","cargo":"steel","tonnes":24,"meters":1000,
		"departedAt":%[1]d,"arrivedAt":%[4]d,"income":123400,"profit":119130,"late":false,
		"segments":[{"kind":"load","startsAt":%[1]d,"endsAt":%[2]d,"driveFrom":0,"driveTo":0},
			{"kind":"drive","startsAt":%[2]d,"endsAt":%[3]d,"driveFrom":0,"driveTo":3600000},
			{"kind":"unload","startsAt":%[3]d,"endsAt":%[4]d,"driveFrom":3600000,"driveTo":3600000}],
		"reward":123400,"dueAt":%[5]d,"lateBy":0,"penalty":0,"costs":{"fuel":45,"tolls":20,"wages":4200,"upkeep":5}}`,
		arrival, loaded, driven, end, start.Add(24*time.Hour).UnixMilli()))
}

// wantJSON compares the exact JSON, apart from white space.
func wantJSON(t *testing.T, v any, want string) {
	t.Helper()
	got, err := json.Marshal(v)
	if err != nil {
		t.Fatal(err)
	}
	expected, err := json.Marshal(json.RawMessage(want))
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(expected) {
		t.Errorf("got  %s\nwant %s", got, expected)
	}
}
