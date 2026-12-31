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
		if err := db.QueryRow(t.Context(), `INSERT INTO freight (from_city, to_city, from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at)
			SELECT a.city_id, b.city_id, a.id, b.id, 'steel', 24, 123400, 1000, $3, $4 FROM place a, place b WHERE a.id = $1 AND b.id = $2 RETURNING id`,
			from, to, clock().Add(12*time.Hour), clock().Add(24*time.Hour)).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	road := func(from, to string) (id string) {
		t.Helper()
		if err := db.QueryRow(t.Context(), `SELECT public_id::text FROM route_cache WHERE from_place = $1 AND to_place = $2`, from, to).Scan(&id); err != nil {
			t.Fatal(err)
		}
		return id
	}
	anna, bob := newBrowser(t, site, "10.0.0.1"), newBrowser(t, site, "10.0.0.2")
	anna.want(200, "", "POST", "/api/signup", signUp("anna", "Anna Trans", "prague"))
	bob.want(200, "", "POST", "/api/signup", signUp("bob", "Bob Trans", "berlin"))
	anna.want(200, "[]", "GET", "/api/trips", nil)

	const url, cancel = "/api/bookings/1", "/api/bookings/cancel"
	home := *anna.trucks()[0].PlaceID
	first, second := offer(home, "kiel-melsdorf"), offer("kiel-wellsee", "rostock-marienehe") // not where the first one ends
	next := map[string]any{"truckId": 1, "freightId": second, "next": true}
	booking := map[string]any{"truckId": 1, "freightId": second, "key": "00000000-0000-4000-8000-000000000002"}
	anna.want(409, "no longer available", "POST", "/api/quotes", next) // no truck of hers goes to Kiel yet
	anna.want(200, "{}", "POST", "/api/trips", map[string]any{"truckId": 1, "freightId": first, "key": "00000000-0000-4000-8000-000000000001"})

	annaHears, bobHears := anna.listen(), bob.listen()
	if m := annaHears(); len(m.Trucks) != 4 || m.Trucks[0].Next != nil {
		t.Fatalf("message = %+v, want both trucks and vans and no next load", m)
	}
	bobHears()

	// Loading, driving and unloading take three game hours, which is 45 real
	// minutes. The second trip has a short drive before that, for one more hour.
	arrival, end := start.Add(45*time.Minute).UnixMilli(), start.Add(105*time.Minute).UnixMilli()
	anna.want(200, fmt.Sprintf(`"departsAt":%d,"arrivesAt":%d`, arrival, end), "POST", "/api/quotes", next)
	anna.want(422, "only a load or an empty drive", "POST", "/api/quotes", map[string]any{"truckId": 1, "next": true})
	bob.want(404, "not found", "POST", "/api/quotes", next)
	bob.want(404, "not found", "POST", "/api/bookings", booking)
	bob.want(404, "not found", "DELETE", url, nil)
	bob.want(404, "not found", "POST", cancel, map[string]any{"truckId": 1, "freightId": second, "fee": 5000})
	anna.want(400, "UUID", "POST", "/api/bookings", map[string]any{"truckId": 1, "freightId": second, "key": "no uuid"})
	anna.want(403, "", "POST", "/api/bookings", booking, "Sec-Fetch-Site", "cross-site")
	anna.want(404, "", "DELETE", "/api/bookings/one", nil)
	anna.want(409, "no next load", "DELETE", url, nil)

	legs := fmt.Sprintf(`[{"fromPlace":"kiel-melsdorf","toPlace":"kiel-wellsee","routeId":"%s","meters":1000,"loaded":false},
		{"fromPlace":"kiel-wellsee","toPlace":"rostock-marienehe","routeId":"%s","meters":1000,"loaded":true}]`,
		road("kiel-melsdorf", "kiel-wellsee"), road("kiel-wellsee", "rostock-marienehe"))
	anna.want(409, "has just changed", "POST", "/api/bookings", map[string]any{"truckId": 1, "freightId": second, "start": "kiel-wellsee", "key": "00000000-0000-4000-8000-000000000002"})
	booking["start"] = "kiel-melsdorf"
	anna.want(200, "{}", "POST", "/api/bookings", booking)
	if m := annaHears(); len(m.Trucks) != 1 || m.Trucks[0].Next == nil {
		t.Fatalf("message = %+v, want the booked load", m)
	} else {
		loads, drives, unloads := start.Add(60*time.Minute).UnixMilli(), start.Add(75*time.Minute).UnixMilli(), start.Add(90*time.Minute).UnixMilli()
		wantJSON(t, m.Trucks[0].Next, fmt.Sprintf(`{"step":"00000000-0000-4000-8000-000000000002","kind":"load","restsUntil":null,
			"time":{"spareMs":80100000,"parts":{"emptyMs":900000,"loadingMs":1800000,"drivingMs":900000,"breaksMs":0,"restsMs":0,"workshopMs":0,"otherMs":0},"reason":null},"opensMarket":true,
			"freightId":%d,"from":"kiel","to":"rostock","legs":%s,"detours":[],
			"segments":[{"kind":"drive","leg":0,"startsAt":%[4]d,"endsAt":%[6]d,"driveFrom":0,"driveTo":3600000,"detour":null,"stop":null,"cause":null},
				{"kind":"load","leg":1,"startsAt":%[6]d,"endsAt":%[7]d,"driveFrom":0,"driveTo":0,"detour":null,"stop":null,"cause":null},
				{"kind":"drive","leg":1,"startsAt":%[7]d,"endsAt":%[8]d,"driveFrom":0,"driveTo":3600000,"detour":null,"stop":null,"cause":null},
				{"kind":"unload","leg":1,"startsAt":%[8]d,"endsAt":%[5]d,"driveFrom":3600000,"driveTo":3600000,"detour":null,"stop":null,"cause":null}],
			"cargo":"steel","tonnes":24,"meters":2000,
			"reward":123400,"income":123400,"costs":{"fuel":90,"tolls":40,"wages":5600,"upkeep":10,"dispatcher":0,"service":0,"fines":0},"profit":117660,
			"dueAt":%[3]d,"departsAt":%[4]d,"arrivesAt":%[5]d,"byDispatcher":false,"cancelFee":5000,"cancelFees":[{"freightId":%[1]d,"fee":5000,"why":"first"}],"feeFallsAt":null,"feeFallsTo":null,"trailer":{"id":1,"number":1,"kind":"curtain","takes":false,"leaves":null},"tooHeavy":0,"check":null,"fetches":null,
			"fuel":{"start":600,"burns":1,"end":599,"tank":600,"price":150,"stop":null,"extra":null,"chosen":false},"wear":null}`,
			second, legs, start.Add(24*time.Hour).UnixMilli(), arrival, end, loads, drives, unloads))
	}
	anna.want(200, "{}", "POST", "/api/bookings", booking)
	anna.want(409, "no longer available", "POST", "/api/quotes", next)
	anna.want(403, "", "DELETE", url, nil, "Sec-Fetch-Site", "cross-site")
	if m := bob.live(); m.Trucks[0].Trip == nil || m.Trucks[0].Next != nil {
		t.Errorf("a rival sees %+v, want the trip without the next load", m.Trucks[0])
	}

	// An old page does not know that there is a fee, so nothing happens there.
	anna.want(409, "another price", "DELETE", url, nil)
	anna.want(409, "another price", "POST", cancel, map[string]any{"truckId": 1, "freightId": second, "fee": 0})
	anna.want(409, "no next load", "POST", cancel, map[string]any{"truckId": 1, "freightId": first, "fee": 5000})
	anna.want(200, "{}", "POST", cancel, map[string]any{"truckId": 1, "freightId": second, "fee": 5000})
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

	wait(60 * time.Minute)
	if k := anna.trucks()[0]; k.CityID == nil || *k.CityID != "rostock" || *k.PlaceID != "rostock-marienehe" {
		t.Errorf("truck = %+v, want it where the load went", k)
	}
	anna.want(200, fmt.Sprintf(`[{"id":2,"truckNumber":1,"truckType":"truck","truckName":"Božena","from":"kiel","to":"rostock","fromPlace":"kiel-wellsee","toPlace":"rostock-marienehe","cargo":"steel","tonnes":24,"meters":2000,"departedAt":%d,"arrivedAt":%d,`+
		`"income":123400,"profit":117660,"late":false,"trailer":"curtain","tooHeavy":0,"stopped":null,"gaveUp":null},{"id":1,`, arrival, end), "GET", "/api/trips", nil)
	bob.want(200, "[]", "GET", "/api/trips", nil)
	bob.want(404, "not found", "GET", "/api/trips/2", nil)
	anna.want(404, "not found", "GET", "/api/trips/3", nil)
	anna.want(404, "", "GET", "/api/trips/two", nil)
	_, text, _ := anna.call("GET", "/api/trips/2", nil)
	var report game.TripReport
	if err := json.Unmarshal([]byte(text), &report); err != nil || len(report.Segments) != 4 {
		t.Fatalf("report = %s, %v", text, err)
	}
	there, loaded, driven := start.Add(60*time.Minute).UnixMilli(), start.Add(75*time.Minute).UnixMilli(), start.Add(90*time.Minute).UnixMilli()
	wantJSON(t, json.RawMessage(text), fmt.Sprintf(`{"id":2,"truckNumber":1,"truckType":"truck","truckName":"Božena","from":"kiel","to":"rostock","fromPlace":"kiel-wellsee","toPlace":"rostock-marienehe","cargo":"steel","tonnes":24,"meters":2000,
		"departedAt":%[1]d,"arrivedAt":%[5]d,"income":123400,"profit":117660,"late":false,"trailer":"curtain","tooHeavy":0,"stopped":null,"gaveUp":null,"legs":%[7]s,"detours":[],
		"segments":[{"kind":"drive","leg":0,"startsAt":%[1]d,"endsAt":%[2]d,"driveFrom":0,"driveTo":3600000,"detour":null,"stop":null,"cause":null},
			{"kind":"load","leg":1,"startsAt":%[2]d,"endsAt":%[3]d,"driveFrom":0,"driveTo":0,"detour":null,"stop":null,"cause":null},
			{"kind":"drive","leg":1,"startsAt":%[3]d,"endsAt":%[4]d,"driveFrom":0,"driveTo":3600000,"detour":null,"stop":null,"cause":null},
			{"kind":"unload","leg":1,"startsAt":%[4]d,"endsAt":%[5]d,"driveFrom":3600000,"driveTo":3600000,"detour":null,"stop":null,"cause":null}],
		"reward":123400,"dueAt":%[6]d,"lateBy":0,"penalty":0,"costs":{"fuel":90,"tolls":40,"wages":5600,"upkeep":10,"dispatcher":0,"service":0,"fines":0},
		"fuel":{"start":600,"burns":1,"end":599,"tank":600,"price":150,"stop":null,"extra":null,"chosen":false},"fetched":null,"fromStop":null,"serviceTrucks":[]}`,
		arrival, there, loaded, driven, end, start.Add(24*time.Hour).UnixMilli(), legs))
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
