package api

import (
	"encoding/json"
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/admin"
	"github.com/oldbear24/truck-dispatch/server/internal/game"
)

const (
	gameDay = 6 * time.Hour
	// From the start of a panel to the first day of summer and of winter.
	untilSummer = 3*time.Hour + 27*gameDay
	untilWinter = untilSummer + 56*gameDay
)

// plan makes the server's decision about the first summer: a drought from its
// tenth day on.
func (p *panel) plan() {
	p.t.Helper()
	p.exec(`DELETE FROM world_event`)
	dry := p.game.Now().Add(untilSummer - time.Duration(p.passed.Load()) + 9*gameDay)
	p.exec(`INSERT INTO world_event (kind, season, cities, warns_at, starts_at, ends_at, over_at) VALUES ('drought', 1, '{berlin,dresden,magdeburg}', $1, $2, $3, $4)`,
		dry.Add(-gameDay), dry, dry.Add(8*gameDay), dry.Add(12*gameDay))
}

func TestOutsideAnswer(t *testing.T) {
	p := newPanel(t)
	p.wait(untilWinter + 2*gameDay)
	p.exec(`UPDATE weather SET kind = 'snow', temperature = -3, snow = 0.75, snowfall = 0.5, rain = 0, fog = 0, early_kind = 'rain', early_temperature = 4, late_kind = 'frost', late_temperature = -6`)
	newBrowser(t, p.david.site, "10.0.0.9").want(401, "sign in first", "GET", "/api/outside", nil)
	_, text, _ := p.anna.call("GET", "/api/outside", nil)
	region := `"today":{"kind":"snow","temperature":-3,"snow":0.75,"snowfall":0.5,"rain":0,"fog":0},` +
		`"forecast":[{"day":4,"season":"winter","kind":"frost","temperature":-6,"isSure":true},{"day":5,"season":"winter","kind":"rain","temperature":4,"isSure":false}]}`
	want := fmt.Sprintf(`{"year":1,"season":"winter","day":3,"daysInSeason":28,"nextDayAt":%d,"nextSeasonAt":%d,"isChristmas":true,"wanted":["salt","heating_material","parcels","food"],"regions":[`+
		`{"id":"coast","name":"Baltic and North Sea coast","cities":["bremen","gdansk","hamburg","kiel","luebeck","rostock","stralsund","szczecin"],`+region+`,`+
		`{"id":"plain","name":"North German Plain","cities":["berlin","braunschweig","cottbus","frankfurtoder","goettingen","hanover","magdeburg"],`+region+`,`+
		`{"id":"saxony","name":"Saxony","cities":["chemnitz","dresden","leipzig"],`+region+`,`+
		`{"id":"bohemia","name":"Bohemia","cities":["budejovice","hradec","liberec","plzen","prague","usti"],`+region+`,`+
		`{"id":"moravia","name":"Moravia","cities":["brno","jihlava","olomouc","ostrava"],`+region+`,`+
		`{"id":"silesia","name":"Silesia","cities":["katowice","opole","wroclaw","zielonagora"],`+region+`,`+
		`{"id":"thuringia","name":"Thuringia","cities":["erfurt","gera","jena"],`+region+`,`+
		`{"id":"danube","name":"Danube Lowland","cities":["bratislava","vienna"],`+region+`,`+
		`{"id":"carpathians","name":"Slovak Carpathians","cities":["banskabystrica","kosice","poprad","zilina"],`+region+`,`+
		`{"id":"franconia","name":"Franconia","cities":["nuremberg","wuerzburg"],`+region+`,`+
		`{"id":"bavaria","name":"Southern Bavaria","cities":["augsburg","munich"],`+region+`,`+
		`{"id":"upperdanube","name":"Upper Danube","cities":["linz","passau","regensburg"],`+region+`,`+
		`{"id":"alps","name":"Northern Alps","cities":["innsbruck","salzburg"],`+region+`,`+
		`{"id":"southalps","name":"Styria and Carinthia","cities":["graz","klagenfurt"],`+region+`,`+
		`{"id":"greaterpoland","name":"Greater Poland and Kuyavia","cities":["bydgoszcz","poznan","torun"],`+region+`,`+
		`{"id":"mazovia","name":"Mazovia and Łódź","cities":["lodz","warsaw"],`+region+`,`+
		`{"id":"masuria","name":"Masuria and Podlachia","cities":["bialystok","olsztyn"],`+region+`,`+
		`{"id":"southeast","name":"South-eastern Poland","cities":["krakow","lublin","rzeszow"],`+region+`,`+
		`{"id":"southfinland","name":"Southern Finland","cities":["helsinki","lahti","turku"],`+region+`,`+
		`{"id":"lakeland","name":"Finnish Lakeland","cities":["jyvaskyla","kuopio","tampere"],`+region+`,`+
		`{"id":"ostrobothnia","name":"Ostrobothnia","cities":["oulu","vaasa"],`+region+`,`+
		`{"id":"lapland","name":"Lapland","cities":["rovaniemi"],`+region+`],"events":[]}`+"\n",
		p.game.Now().Add(gameDay).UnixMilli(), p.game.Now().Add(26*gameDay).UnixMilli())
	// The two lucky numbers of three days come last, and each world has its own.
	luck := regexp.MustCompile(`,"airLuck":\[\[0(\.\d{1,4})?,0(\.\d{1,4})?\](,\[0(\.\d{1,4})?,0(\.\d{1,4})?\]){2}\]`).FindString(text)
	if luck == "" {
		t.Errorf("no luck in %s", text)
	}
	text = strings.Replace(text, luck, "", 1)
	if text != want {
		t.Errorf("got\n%s\nwant\n%s", text, want)
	}
}

// readable finds every address in the source code that answers to GET, so that
// a new one cannot be forgotten here. Those that need a number get one.
func (p *panel) readable() (list []string) {
	p.t.Helper()
	files, err := os.ReadDir(".")
	if err != nil {
		p.t.Fatal(err)
	}
	for _, f := range files {
		if strings.HasSuffix(f.Name(), "_test.go") || !strings.HasSuffix(f.Name(), ".go") {
			continue
		}
		source, err := os.ReadFile(f.Name())
		if err != nil {
			p.t.Fatal(err)
		}
		for _, m := range regexp.MustCompile(`"GET (/api/[^"]*)"`).FindAllStringSubmatch(string(source), -1) {
			if m[1] == "/api/live" {
				continue // see rawLive
			}
			if strings.Contains(m[1], "/routes/") {
				list = append(list, strings.ReplaceAll(m[1], "{id}", p.anna.anyRoute()))
				continue
			}
			list = append(list, strings.ReplaceAll(m[1], "{id}", "1"))
			if m[1] == "/api/admin/freight" {
				for _, c := range game.StartCities {
					list = append(list, m[1]+"?city="+c.ID)
				}
			}
		}
	}
	if len(list) < 30 {
		p.t.Fatalf("addresses = %v", list)
	}
	return list
}

// everything is all that a player and an admin can read at a moment, and what
// they get when they try to touch an event that they do not know.
func (p *panel) everything() map[string]string {
	p.t.Helper()
	all := map[string]string{}
	for _, path := range p.readable() {
		for name, b := range map[string]*browser{"player": p.anna, "admin": p.david} {
			status, text, _ := b.call("GET", path, nil)
			all[name+" GET "+path] = fmt.Sprint(status, " ", regexp.MustCompile(`"(databaseBytes|tookMs)":\d+`).ReplaceAllString(text, ""))
		}
	}
	for id := range 4 {
		for _, what := range []string{"end", "stop"} {
			path := fmt.Sprintf("/api/admin/events/%d/%s", id, what)
			body := fields{"reason": "because"}
			if what == "end" {
				body["endsAt"] = p.game.Now().Add(gameDay).UnixMilli()
			}
			status, text, _ := p.david.call("POST", path, body)
			all["admin POST "+path] = fmt.Sprint(status, " ", text)
		}
	}
	all["player live"], all["admin live"] = rawLive(p.t, p.anna), rawLive(p.t, p.david)
	return all
}

// On every day until the warning, the answers must be the same to the last
// letter, whatever the server knows about the future.
func TestTheFutureNeverLeavesTheServer(t *testing.T) {
	p := newWholePanel(t)
	p.game.LearnRoads(t.Context())
	p.anna.want(200, "", "POST", "/api/trips", fields{"truckId": 3, "to": "dresden", "key": keyA}) // which will send aid loads
	p.wait(untilSummer)
	p.plan()
	for day := 1; day <= 8; day++ {
		if day > 1 {
			p.wait(gameDay)
		}
		if n := p.count(`SELECT count(*) FROM world_event WHERE number IS NULL AND warns_at > $1`, p.game.Now()); n != 1 {
			t.Fatalf("on day %d, the drought is not a secret any more", day)
		}
		before := p.everything()
		// Now everything that is secret becomes something else, and comes back.
		p.exec(`CREATE TABLE kept_weather AS SELECT * FROM weather`)
		p.exec(`CREATE TABLE kept_event AS SELECT * FROM world_event`)
		today := 28 + day - 1
		p.exec(`UPDATE weather SET kind = 'heat', temperature = 4711, snow = 0.4711, snowfall = 0.4711, rain = 0.4711, fog = 0.4711 WHERE day > $1`, today)
		p.exec(`UPDATE weather SET late_kind = 'heat', late_temperature = 4711 WHERE day > $1 + 1`, today) // what tomorrow's forecast will say
		p.exec(`UPDATE weather SET early_kind = 'heat', early_temperature = 4711 WHERE day <> $1 + 2`, today)
		p.exec(`UPDATE world_event SET warns_at = NULL, starts_at = NULL, ends_at = NULL, over_at = NULL`)
		after := p.everything()
		if len(after) != len(before) {
			t.Errorf("%d answers and then %d", len(before), len(after))
		}
		for name, text := range before {
			if after[name] != text {
				t.Errorf("on day %d, %s tells a secret:\n%s\nor\n%s", day, name, text, after[name])
			}
			if strings.Contains(text, "drought") {
				t.Errorf("on day %d, %s talks about a drought: %s", day, name, text)
			}
		}
		p.exec(`DELETE FROM weather`)
		p.exec(`INSERT INTO weather SELECT * FROM kept_weather`)
		p.exec(`UPDATE world_event e SET warns_at = k.warns_at, starts_at = k.starts_at, ends_at = k.ends_at, over_at = k.over_at FROM kept_event k WHERE k.id = e.id`)
		p.exec(`DROP TABLE kept_weather, kept_event`)
	}
	for _, mark := range []string{"4711", "drought"} {
		if strings.Contains(logged.String(), mark) {
			t.Errorf("the log of the server contains %q", mark)
		}
	}

	// With the warning, everybody knows it, but not how long it will last.
	p.wait(gameDay)
	ends := p.game.Now().Add(9 * gameDay)
	all := p.everything()
	for _, name := range []string{"player GET /api/outside", "admin GET /api/admin/events"} {
		if !strings.Contains(all[name], `"state":"warning"`) {
			t.Errorf("%s: %s, want the warning", name, all[name])
		}
	}
	for name, text := range all {
		for _, at := range []time.Time{ends, ends.Add(4 * gameDay)} {
			if strings.Contains(text, fmt.Sprint(at.UnixMilli())) && !strings.Contains(name, "/end") {
				t.Errorf("%s says when the drought ends: %s", name, text)
			}
		}
	}
}

// A day begins at its time, whatever is planned, because admins see which
// events are waiting.
func TestWaitingEventsDoNotTellThePlan(t *testing.T) {
	p := newPanel(t)
	p.wait(untilSummer)
	p.plan()
	for range 14 {
		type server struct {
			WaitingEvents []struct {
				Kind   string
				Count  int
				NextAt int64
			}
		}
		seen := 0
		for _, w := range get[server](p, "/api/admin/server").WaitingEvents {
			switch w.Kind {
			case "market_tick", "segment_end", "welcome":
			case "new_day":
				seen++
				if w.Count != 1 || w.NextAt != p.game.Now().Add(gameDay).UnixMilli() {
					t.Errorf("%+v, want only the next midnight", w)
				}
			default:
				t.Errorf("an unexpected kind: %+v", w)
			}
		}
		if seen != 1 {
			t.Error("the next day is not waiting")
		}
		p.wait(gameDay)
	}
}

// The owner plays, too, so the panel does not say when something bad will happen.
// If the server is behind with it, that is worth knowing.
func TestWaitingEventsKeepSecrets(t *testing.T) {
	p := newPanel(t)
	secret := []string{"break_down", "next_trouble", "next_check", "check_ahead", "weigh_truck"}
	for _, kind := range secret {
		if _, err := p.db.Exec(t.Context(), `INSERT INTO game_event (run_at, kind, payload) VALUES ($1, $2, '{}')`, p.game.Now().Add(time.Hour), kind); err != nil {
			t.Fatal(err)
		}
	}
	shown := func() (n int) {
		for _, w := range get[admin.Server](p, "/api/admin/server").WaitingEvents {
			if slices.Contains(secret, w.Kind) {
				n++
			}
		}
		return n
	}
	if n := shown(); n != 0 {
		t.Errorf("the panel shows %d kinds of secrets", n)
	}
	p.passed.Add(int64(2 * time.Hour)) // and nobody handles them
	if n := shown(); n != len(secret) {
		t.Errorf("the server is behind, and the panel shows only %d of %d kinds", n, len(secret))
	}
}

func TestAdminEvents(t *testing.T) {
	p := newPanel(t)
	p.game.LearnRoads(t.Context())
	p.david.want(200, "[]", "GET", "/api/admin/events", nil)
	for _, tc := range []struct {
		body   fields
		status int
		says   string
	}{
		{fields{"kind": "drought"}, 400, "UUID"},
		{fields{"kind": "plague", "key": keyA}, 422, "no event with the name"},
		{fields{"kind": "drought", "days": 0, "key": keyA}, 422, "1 to 28 game days"},
		{fields{"kind": "drought", "days": 99, "key": keyA}, 422, "1 to 28 game days"},
		{fields{"kind": "drought", "size": 3, "key": keyA}, 400, "invalid request body"},
	} {
		p.david.want(tc.status, tc.says, "POST", "/api/admin/events", tc.body)
	}
	now := p.game.Now()
	started := fields{"kind": "drought", "reason": "For fun", "key": keyA}
	for range 2 { // a double click
		p.david.want(200, fmt.Sprintf(`[{"id":1,"kind":"drought","state":"active","cities":["berlin","bratislava","bydgoszcz","dresden","linz","magdeburg","regensburg","vienna","warsaw","wroclaw"],"startsAt":%d,"endsAt":null,"overAt":null,"goalTonnes":60,"tonnes":0,"helpers":[]}]`, now.UnixMilli()),
			"POST", "/api/admin/events", started)
	}
	p.david.want(409, "this request key was used for something else", "POST", "/api/admin/events", fields{"kind": "drought", "days": 3, "key": keyA})
	p.david.want(409, "there is a drought already", "POST", "/api/admin/events", fields{"kind": "drought", "key": keyB})
	p.wantLog(fmt.Sprintf(`start_event, drought: null -> {"days":null,"endsAt":null,"goalTonnes":60,"hasWarning":false,"id":1,"startsAt":%d,"state":"active","tonnes":0} (For fun)`, now.UnixMilli()))

	// The truck of the player stands in Berlin, which has aid loads now.
	_, text, _ := p.bob.call("GET", "/api/market", nil)
	var market []map[string]any
	if err := json.Unmarshal([]byte(text), &market); err != nil {
		t.Fatal(err)
	}
	marks := map[any]int{}
	for _, f := range market {
		if _, ok := f["event"]; !ok {
			t.Fatalf("offer = %v", f)
		}
		marks[f["event"]]++
	}
	if len(marks) != 2 || marks["drought"] == 0 || marks[nil] == 0 {
		t.Errorf("marks = %v", marks)
	}
	p.bob.want(200, fmt.Sprintf(`"events":[{"id":1,"kind":"drought","state":"active","cities":["berlin","bratislava","bydgoszcz","dresden","linz","magdeburg","regensburg","vienna","warsaw","wroclaw"],"startsAt":%d,"endsAt":null,"goalTonnes":60,"tonnes":0,"ownTonnes":0,"helpers":[]}]`, now.UnixMilli()),
		"GET", "/api/outside", nil)

	end := now.Add(3 * gameDay)
	p.david.want(422, "the end must be after now", "POST", "/api/admin/events/1/end", fields{"endsAt": now.UnixMilli()})
	p.david.want(422, "the end must be after now", "POST", "/api/admin/events/1/end", fields{})
	p.david.want(404, "not found", "POST", "/api/admin/events/2/end", fields{"endsAt": end.UnixMilli()})
	p.david.want(200, fmt.Sprintf(`"endsAt":%d,"overAt":%d`, end.UnixMilli(), end.Add(4*gameDay).UnixMilli()), "POST", "/api/admin/events/1/end", fields{"endsAt": end.UnixMilli(), "reason": "Rain"})
	p.bob.want(200, `"state":"active","cities":["berlin","bratislava","bydgoszcz","dresden","linz","magdeburg","regensburg","vienna","warsaw","wroclaw"],"startsAt":`+fmt.Sprint(now.UnixMilli())+`,"endsAt":null`, "GET", "/api/outside", nil)
	p.wait(gameDay)
	stopped := p.game.Now()
	p.david.want(200, `"state":"over"`, "POST", "/api/admin/events/1/stop", fields{})
	p.david.want(409, "this event has ended already", "POST", "/api/admin/events/1/stop", fields{})
	p.david.want(409, "this event has ended already", "POST", "/api/admin/events/1/end", fields{"endsAt": end.UnixMilli()})
	p.bob.want(200, `"state":"over"`, "GET", "/api/outside", nil)
	entry := func(state string, ends string) string {
		return fmt.Sprintf(`{"endsAt":%s,"goalTonnes":60,"id":1,"startsAt":%d,"state":"%s","tonnes":0}`, ends, now.UnixMilli(), state)
	}
	log := p.log()
	if len(log) != 3 || log[0].Spoiler || !log[1].Spoiler || log[2].Spoiler {
		t.Errorf("log = %+v, want only the entry about the end to be a spoiler", log)
	}
	p.wantOldLog(
		`stop_event, drought: `+entry("active", fmt.Sprint(end.UnixMilli()))+` -> `+entry("over", fmt.Sprint(stopped.UnixMilli()))+` ()`,
		`end_event, drought: `+entry("active", "null")+` -> `+entry("active", fmt.Sprint(end.UnixMilli()))+` (Rain)`,
		fmt.Sprintf(`start_event, drought: null -> {"days":null,"endsAt":null,"goalTonnes":60,"hasWarning":false,"id":1,"startsAt":%d,"state":"active","tonnes":0} (For fun)`, now.UnixMilli()),
	)

	p.david.want(200, `[{"id":2,"kind":"drought","state":"warning"`, "POST", "/api/admin/events", fields{"kind": "drought", "hasWarning": true, "days": 2, "key": keyB})
	if log := p.log(); !log[0].Spoiler {
		t.Errorf("log = %+v, and it says how long the drought lasts", log[0])
	}
	if texts := []string{log[0].Action, log[1].Action}; !slices.Equal(texts, []string{"stop_event", "end_event"}) {
		t.Errorf("actions = %v", texts)
	}
}
