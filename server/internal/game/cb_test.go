package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// around is what a company knows around one of its vehicles.
func (w *world) around(company, vehicle int64) *cbAround {
	w.t.Helper()
	trucks, err := w.Trucks(w.t.Context(), company)
	must(w.t, err)
	a, err := w.cbNear(w.t.Context(), company, vehicle, trucks)
	must(w.t, err)
	return a
}

// says is everything that the radio could tell our truck now: what is true there, what the player can
// say, and the next lines with the same luck.
func (w *world) says(vehicle int64) string {
	w.t.Helper()
	a := w.around(w.ours, vehicle)
	v, err := w.CB(w.t.Context(), w.ours, vehicle)
	must(w.t, err)
	text := fmt.Sprintln(a.at, a.city, a.goal, a.truck, a.hour, a.facts, a.warns, a.ground, v.Say, v.SayAt, v.Thanked)
	rng, told := rand.New(rand.NewPCG(1, 2)), []string{}
	for range 300 {
		told = append(told, a.pick(rng, told[max(len(told)-cbBrief, 0):]))
	}
	return text + strings.Join(told, "\n")
}

func (w *world) clearSky() {
	w.t.Helper()
	w.exec(`UPDATE weather SET kind = 'clear', fog = 0, rain = 0, snow = 0, snowfall = 0`)
}

// stopsFrom returns the stops for trucks between two distances from a point, the nearest first.
func stopsFrom(at routing.LonLat, from, to float64) (list []stops.Stop) {
	far := func(s stops.Stop) float64 { return asTheCrowFlies(at, routing.LonLat{Lon: s.Lon, Lat: s.Lat}) }
	for _, s := range stops.All() {
		if d := far(s); s.Trucks && s.Near != "" && d >= from && d <= to {
			list = append(list, s)
		}
	}
	slices.SortFunc(list, func(a, b stops.Stop) int { return int(far(a) - far(b)) })
	return list
}

func (v CBView) canSay(id string) bool {
	return slices.ContainsFunc(v.Say, func(s CBSay) bool { return s.ID == id && s.CanSay })
}

func TestTheCBRadioTellsWhatIsTrue(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.clearSky()
	ctx := t.Context()
	before := w.around(w.ours, 1).facts // only beautiful places
	if slices.ContainsFunc(before, func(f string) bool { return !strings.HasPrefix(f, "If you come past ") }) {
		t.Errorf("facts = %q on a quiet day", before)
	}
	want := func(what string, more ...string) {
		t.Helper()
		if got := w.around(w.ours, 1).facts; !slices.Equal(got, slices.Concat(more, before)) {
			t.Errorf("%s: %q, want %q and %q", what, got, more, before)
		}
	}
	prague := w.around(w.ours, 1).at
	near, far := stopsFrom(prague, 5_000, 35_000), stopsFrom(prague, 45_000, 80_000)

	w.putTrouble(far[0].ID, 2*time.Hour, 20*time.Minute)
	want("a traffic jam far away")
	w.putTrouble(near[0].ID, 2*time.Hour, 20*time.Minute)
	want("a traffic jam", "Careful, traffic jam before "+near[0].Near+". Nothing moves here.", "I am in the jam near "+near[0].Near+". Good that I have sandwiches.")
	v, err := w.CB(ctx, w.ours, 1)
	if must(t, err); !v.canSay("jam") || v.canSay("brokenDown") || !v.canSay("thanks") || len(v.Say) != 6 {
		t.Errorf("the player can say %+v", v.Say)
	}
	w.clock.advance(time.Hour)
	w.events()
	w.clearSky()
	want("after the jam")
	if v, err = w.CB(ctx, w.ours, 1); err != nil || v.canSay("jam") {
		t.Errorf("the player can still warn: %+v, %v", v.Say, err)
	}

	w.closeStop(near[1].ID, "no_diesel", 6*time.Hour) // one can still park there
	w.closeStop(far[1].ID, "power_cut", 6*time.Hour)
	want("no diesel, and a stop far away")
	w.closeStop(near[2].ID, "power_cut", 6*time.Hour)
	name := near[2].Name
	if name == "" {
		name = "near " + near[2].Near
	}
	want("a closed stop", "The car park "+name+" is closed. Drive on to the next one.")
	w.clock.advance(2 * time.Hour)
	w.events()

	for _, x := range []struct{ sql, want string }{
		{`UPDATE weather SET kind = 'fog', fog = 0.5`, "Fog near Prague. Lights on, colleagues."},
		{`UPDATE weather SET kind = 'snow', snowfall = 0.5`, "It is snowing near Prague. Slowly, slowly."},
		{`UPDATE weather SET kind = 'rain', rain = 0.5`, "Rain near Prague. The truck is getting clean, and I am getting wet."},
	} {
		w.clearSky()
		w.exec(x.sql)
		want(x.want, x.want)
	}
}

func TestTheCBRadioTellsOfABreakdown(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.clearSky()
	ctx := t.Context()
	w.park(2, "prague")
	w.dispatch(keyA)
	must(t, w.Dispatch(ctx, w.rival, Order{TruckID: 2, To: "hamburg"}, keyB))
	w.steps(2 * time.Hour)
	w.exec(`INSERT INTO game_event (run_at, kind, payload) SELECT $1, 'break_down', jsonb_build_object('tripId', id, 'leg', 0, 'at', $2::bigint, 'cause', 'belt') FROM trip WHERE truck_id = 2`,
		w.clock.now(), (150 * time.Minute).Milliseconds())
	broken := func() bool {
		v, err := w.CB(ctx, w.ours, 1)
		must(t, err)
		is := slices.ContainsFunc(w.around(w.ours, 1).facts, func(f string) bool { return strings.HasPrefix(f, "Somebody has broken down near ") })
		if is != v.canSay("brokenDown") {
			t.Errorf("drivers talk about a breakdown: %v, and the player can say %+v", is, v.Say)
		}
		return is
	}
	if w.events(); broken() {
		t.Error("the radio knows of a breakdown that is still to come")
	}
	w.steps(40 * time.Minute)
	if s := w.asRivals(2).stageAt(w.clock.now()); s == nil || s.Kind != string(sim.Repair) {
		t.Fatalf("the rival has not broken down: %+v", s)
	}
	if !broken() {
		t.Error("the radio tells nothing of a breakdown that everybody sees")
	}
}

// asRivals is a vehicle of the rival as we see it.
func (w *world) asRivals(id int64) TruckView {
	w.t.Helper()
	list, err := w.Trucks(w.t.Context(), w.ours, id)
	must(w.t, err)
	return list[0]
}

// hearers are all vehicles that hear our company from some point.
func (w *world) hearers(ctx context.Context, company int64, from routing.LonLat) []int64 {
	w.t.Helper()
	trucks, err := w.Trucks(ctx, company)
	must(w.t, err)
	list, _, err := w.cbHearers(ctx, trucks, 0, from, w.clock.now())
	must(w.t, err)
	return list
}

func TestTheCBRadioInADrought(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	now := w.clock.now()
	w.exec(`INSERT INTO world_event (number, kind, season, cities, goal, warns_at, starts_at, ends_at, over_at) VALUES (77, 'drought', 1, $1, 60, $2, $2, $3, $3)`, RiverPorts, now.Add(-time.Hour), now.Add(time.Hour))
	w.clearSky()
	e := w.event()
	i := slices.IndexFunc(e.Cities, func(c string) bool { return w.atlas[c] != nil })
	if e.State != eventActive || i < 0 {
		t.Fatalf("event = %+v", e)
	}
	has := func(text string) bool { return slices.Contains(w.around(w.ours, 1).facts, text) }
	text := "Everybody is bringing water to " + w.atlas[e.Cities[i]].name + ". Nice to see that."
	w.park(1, e.Cities[i])
	if !has(text) {
		t.Errorf("nobody says %q: %q", text, w.around(w.ours, 1).facts)
	}
}

func TestTheCBRadioAtABorder(t *testing.T) {
	w, newMap := atBorder(t)
	newMap()
	must(t, w.followMap(t.Context()))
	at := func(city, want string) {
		t.Helper()
		w.park(1, city)
		w.clearSky()
		facts := w.around(w.ours, 1).facts
		i := slices.IndexFunc(facts, func(f string) bool { return strings.HasPrefix(f, "At the border, ") })
		if want == "" && i >= 0 || want != "" && (i < 0 || facts[i] != want) {
			t.Errorf("%s: %q, want %q", city, facts, want)
		}
	}
	at("opole", "") // the news only tells that it comes
	w.clock.advance(time.UnixMilli(*w.border(w.ours).StartsAt).Sub(w.clock.now()))
	w.events()
	b := w.border(w.ours)
	if b.State != borderBuilds {
		t.Fatalf("border = %+v", b)
	}
	at("opole", fmt.Sprintf("At the border, %d tonnes are still missing. Who helps?", b.GoalTonnes-b.Tonnes))
	at("hamburg", "")
}

// What the radio may not tell. Everything here is next to our truck, and not one word may change
// because of it, also not what the player can say.
func TestTheCBRadioKeepsSecrets(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	w.clearSky()
	ctx := t.Context()
	w.park(2, "prague")
	w.has(w.rival, "bozena", "prague")
	must(t, w.Dispatch(ctx, w.ours, Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 5*day)}, keyA))
	must(t, w.Dispatch(ctx, w.rival, Order{TruckID: 2, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 5*day)}, keyB))
	next := w.offer("hamburg", "kiel", 2_000*sim.Euro, 9*day, 20*day)
	w.steps(4 * time.Hour)
	w.clearSky()
	here := w.around(w.ours, 1)
	if a := w.around(w.rival, 2); asTheCrowFlies(a.at, here.at) > cbReach {
		t.Fatalf("the rival is at %v, and we are at %v", a.at, here.at)
	}
	stop := stopsFrom(here.at, 0, 30_000)[0]
	w.putTrouble(stop.ID, 6*time.Hour, 20*time.Minute) // so that there is something to talk about
	before := w.says(1)
	trip := w.count(`SELECT id FROM trip WHERE truck_id = 1`)
	rivals := w.count(`SELECT id FROM trip WHERE truck_id = 2`)
	for _, secret := range []struct {
		name string
		make func()
	}{
		{"a weight check", func() { w.putCheck(stopsFrom(here.at, 0, 30_000)[1].ID, 6*time.Hour) }},
		{"somebody else has heard of it", func() {
			w.exec(`INSERT INTO radio (company_id, check_id, heard_at, by_own) SELECT $1, id, $2, true FROM trouble WHERE kind = 'weight_check'`, w.rival, w.clock.now())
		}},
		{"a breakdown that is still to come", func() {
			for _, id := range []int{trip, rivals} {
				w.exec(`INSERT INTO game_event (run_at, kind, payload) VALUES ($1, 'break_down', $2)`, w.clock.now().Add(time.Minute), breakDownPayload{int64(id), 0, (5 * time.Hour).Milliseconds(), "belt"})
			}
		}},
		{"trouble that is still to come", func() {
			w.exec(`INSERT INTO trouble (kind, stop_id, lon, lat, starts_at, ends_at, delay_ms) SELECT 'jam', stop_id, lon, lat, $1, $2, 60000 FROM trouble WHERE kind = 'jam'`, w.clock.now().Add(time.Minute), w.clock.now().Add(time.Hour))
			must(t, w.loadTrouble(ctx))
		}},
		{"loads on the market", func() {
			for range 5 {
				w.offer(here.city, "kiel", 9_000*sim.Euro, day, 5*day)
			}
		}},
		{"what the rival has on board, and what he gets for it", func() {
			w.exec(`UPDATE freight SET cargo = 'timber', tonnes = 3, reward = 777777, due_at = due_at + interval '1 hour' WHERE company_id = $1`, w.rival)
		}},
		{"the next load of the rival", func() { must(t, w.Book(ctx, w.rival, 2, next, keyC)) }},
		{"the money of the rival", func() {
			w.exec(`INSERT INTO money_transaction (company_id, at, kind, reason) VALUES ($1, $2, 'correction', 'for the test')`, w.rival, w.clock.now())
			w.exec(`INSERT INTO ledger_entry SELECT max(id), x.account, x.amount FROM money_transaction, (VALUES ('cash', 5000000), ('correction', -5000000)) x (account, amount) GROUP BY x.account, x.amount`)
		}},
		{"the character of the cities", func() {
			w.exec(`UPDATE city_character SET sends = '{"steel"}', needs = '{"timber"}', loads = 1, pay = 2`)
		}},
		{"the weather of tomorrow", func() {
			w.exec(`UPDATE weather SET kind = 'storm', rain = 1, late_kind = 'fog' WHERE day > $1`, w.Game.clock.Day(w.clock.now()))
		}},
		{"a drought that nobody knows of yet", func() {
			at := w.clock.now().Add(time.Hour)
			w.exec(`INSERT INTO world_event (kind, season, cities, warns_at, starts_at, ends_at, over_at) VALUES ('drought', 1, $1, $2, $2, $3, $3)`, []string{here.city}, at, at.Add(time.Hour))
		}},
	} {
		secret.make()
		if after := w.says(1); after != before {
			t.Errorf("%s: the radio tells something else:\n%.900s\nbefore:\n%.900s", secret.name, after, before)
		}
	}
	w.closeStop(stop.ID, "power_cut", 6*time.Hour) // and something that it may tell
	if w.says(1) == before {
		t.Error("this test would notice nothing")
	}
}

// A road can be there without its points. Nobody knows where a truck on it is, so it hears nothing, and
// the radio of all others works as always.
func TestTheCBRadioOnARoadWithoutPoints(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	w.park(2, "prague")
	must(t, w.Dispatch(ctx, w.rival, Order{TruckID: 2, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 5*day)}, keyB))
	w.exec(`UPDATE route_cache SET points = '[]'`)
	if _, err := w.SayOnCB(ctx, w.ours, 1, "goodTrip", keyA); err != nil {
		t.Errorf("we cannot talk: %v", err)
	}
	if _, err := w.SayOnCB(ctx, w.rival, 2, "goodTrip", keyC); !errors.Is(err, ErrNotFound) {
		t.Errorf("a truck that is nowhere talks: %v", err)
	}
}

// A check is a secret, also while the truck of the rival stands there. We see it drive on, and where it
// seems to be is where it can hear us.
func TestTheCBRadioShowsNoOtherPlaceThanTheMap(t *testing.T) {
	w, along := newRoad(t, 25*time.Minute)
	ctx := t.Context()
	w.park(2, "prague")
	must(t, w.Dispatch(ctx, w.rival, Order{TruckID: 2, FreightID: w.offer("prague", "hamburg", 2_000*sim.Euro, day, 5*day)}, keyB))
	w.putCheck(along[3].ID, 12*time.Hour)
	w.steps(140 * time.Minute)
	for range 30 {
		w.clock.advance(time.Minute)
		w.events()
		theirs, err := w.Trucks(ctx, w.rival, 2)
		must(t, err)
		ours := w.asRivals(2)
		if theirs[0].Trip == nil {
			return
		}
		at, err := w.cbPosition(ctx, ours, w.clock.now())
		must(t, err)
		really, err := w.cbPosition(ctx, theirs[0], w.clock.now())
		must(t, err)
		if at == really {
			continue
		}
		// They differ, so the map shows us the cover. Whether we reach it goes by that one.
		if near := slices.Contains(w.hearers(ctx, w.ours, at), 2); !near {
			t.Errorf("the truck of the rival seems to be at %v, and does not hear somebody there", at)
		}
		return
	}
	t.Error("the truck of the rival was never somewhere else than it seems to be")
}

func TestLinesOfTheCBRadio(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	w.Game.cb.rng = rand.New(rand.NewPCG(3, 4))
	hear := func() CBView {
		t.Helper()
		v, err := w.CB(ctx, w.ours, 1)
		must(t, err)
		return v
	}
	known, last, lines := map[string]CBLine{}, int64(0), 0
	for range 700 { // with a page that asks every second, which is too often
		now := w.clock.now().UnixMilli()
		v := hear()
		if *v.NextAt <= now || *v.NextAt > now+40_000 {
			t.Fatalf("the next line at %d, now it is %d", *v.NextAt, now)
		}
		for _, l := range v.Lines {
			if x, ok := known[l.ID]; ok {
				if *x.From.Plate != *l.From.Plate || x.Text != l.Text || x.At != l.At {
					t.Fatalf("%+v was %+v a moment ago", l, x)
				}
				continue
			}
			if l.At < now || l.At > now+3_000 || last != 0 && (l.At < last+17_000 || l.At > last+45_000) {
				t.Errorf("a line at %d, the last one was at %d, and it is %d", l.At, last, now)
			}
			if l.From.Kind != "driver" || l.From.Name == "" || l.From.Plate == nil || l.Text == "" || strings.Contains(l.Text, "{") {
				t.Errorf("line = %+v", l)
			}
			known[l.ID], last = l, l.At
			lines++
		}
		for _, l := range v.Lines {
			if l.At <= now-60_000 {
				t.Errorf("a line of %d, and it is %d", l.At, now)
			}
		}
		w.clock.advance(time.Second)
	}
	if lines < 700/40 || lines > 700/20 {
		t.Errorf("%d lines in 700 seconds", lines)
	}
	plates := w.count(`SELECT count(*) FROM plate`)
	for _, l := range known {
		if w.count(fmt.Sprintf(`SELECT count(*) FROM plate WHERE plain = '%s'`, plain(l.From.Plate.Text))) != 0 {
			t.Errorf("%+v has the plate of a real vehicle", l)
		}
	}
	if w.count(`SELECT count(*) FROM plate`) != plates || w.count(`SELECT count(*) FROM cb_sentence`) != 0 {
		t.Error("listening has changed something")
	}
}

func TestWhatDriversSayAtWhichHour(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	for hour := range 24 {
		a := cbAround{hour: hour, goal: "Kiel", truck: "Flea", facts: []string{"Fog near Kiel. Lights on, colleagues."}}
		said, told := map[string]int{}, []string{}
		for range 2_000 {
			text := a.pick(rng, told[max(len(told)-cbBrief, 0):])
			if slices.Contains(told[max(len(told)-cbBrief, 0):], text) {
				t.Fatalf("%q comes again too early", text)
			}
			told = append(told, text)
			said[text]++
		}
		morning, evening := said[story.CBMorning.Text("Kiel")], said[story.CBEvening.Text("Kiel")]
		if (morning > 0) != (hour >= 5 && hour < 10) || (evening > 0) != (hour >= 18 && hour < 23) {
			t.Errorf("at %d o'clock: %v", hour, said)
		}
		if said["That is a nice truck, Flea! Good trip!"] == 0 || said["Fog near Kiel. Lights on, colleagues."] < 150 {
			t.Errorf("at %d o'clock: %v", hour, said)
		}
	}
}

func TestPlayersOnTheCBRadio(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	w.park(2, "prague")
	elsewhere := w.has(w.rival, "bozena", "hamburg")
	second := w.has(w.ours, "flea", "prague")
	var told []int64
	w.OnNextChange = func(company, truck int64) {
		if truck == 0 {
			told = append(told, company)
		}
	}
	news := func(company int64) int64 {
		t.Helper()
		n, err := w.CBNews(ctx, company)
		must(t, err)
		return n
	}
	from := func(company, vehicle int64) (list []string) {
		t.Helper()
		v, err := w.CB(ctx, company, vehicle)
		must(t, err)
		for _, l := range v.Lines {
			if l.From.Kind != "driver" || strings.HasPrefix(l.ID, "a") {
				list = append(list, l.From.Kind+" "+l.ID[:1]+" "+l.Text)
			}
		}
		return list
	}
	v, err := w.SayOnCB(ctx, w.ours, 1, "goodTrip", keyA)
	must(t, err)
	if v.SayAt == nil || *v.SayAt != w.clock.now().Add(time.Minute).UnixMilli() || v.Thanked != 0 {
		t.Errorf("after the sentence: %+v", v)
	}
	both := []string{"own s Good trip, and dry roads!", "driver a You too, colleague!"}
	if got := from(w.ours, 1); !slices.Equal(got, both) {
		t.Errorf("we hear %q, want %q", got, both)
	}
	if got := from(w.ours, second); !slices.Equal(got, both[:1]) {
		t.Errorf("our van hears %q", got)
	}
	if got := from(w.rival, 2); !slices.Equal(got, []string{"company s Good trip, and dry roads!"}) {
		t.Errorf("the rival hears %q", got)
	}
	if got := from(w.rival, elsewhere); len(got) != 0 {
		t.Errorf("the rival hears %q in Hamburg", got)
	}
	r, err := w.CB(ctx, w.rival, 2)
	must(t, err)
	i := slices.IndexFunc(r.Lines, func(l CBLine) bool { return l.From.Kind == "company" })
	if s := r.Lines[i].From; s.Name != "Ours" || s.Plate == nil || *s.Plate != *w.truck().Plate {
		t.Errorf("from = %+v", s)
	}
	if !slices.Equal(told, []int64{w.rival}) || news(w.rival) == 0 || news(w.ours) != 0 {
		t.Errorf("a message to %v, news = %d and %d", told, news(w.rival), news(w.ours))
	}

	// The same click again says nothing, and another sentence has to wait for a minute.
	if v, err := w.SayOnCB(ctx, w.ours, 1, "goodTrip", keyA); err != nil || w.count(`SELECT count(*) FROM cb_sentence`) != 1 {
		t.Errorf("a double click: %+v, %v", v, err)
	}
	w.clock.advance(59 * time.Second)
	for what, x := range map[string]struct {
		vehicle  int64
		say, key string
		want     error
	}{
		"another sentence with the key": {1, "thanks", keyA, ErrKeyUsed}, "too soon": {1, "thanks", keyB, ErrCBTooSoon}, "from the van": {second, "thanks", keyB, ErrCBTooSoon},
		"no jam": {1, "jam", keyB, ErrCBNotTrue}, "no breakdown": {1, "brokenDown", keyB, ErrCBNotTrue}, "the vehicle of the rival": {2, "thanks", keyB, ErrNotFound}, "no vehicle": {99, "thanks", keyB, ErrNotFound},
	} {
		if _, err := w.SayOnCB(ctx, w.ours, x.vehicle, x.say, x.key); !errors.Is(err, x.want) {
			t.Errorf("%s: %v, want %v", what, err, x.want)
		}
	}
	if _, err := w.SayOnCB(ctx, w.ours, 1, "hello", keyB); !errors.As(err, new(Invalid)) {
		t.Errorf("an unknown sentence: %v", err)
	}
	if _, err := w.CB(ctx, w.ours, 2); !errors.Is(err, ErrNotFound) {
		t.Errorf("in the vehicle of the rival: %v", err)
	}
	w.clock.advance(time.Second)
	if got := from(w.rival, 2); len(got) != 0 {
		t.Errorf("after a minute, the rival still hears %q", got)
	}

	// A true warning counts, but only once for each jam.
	stop := stopsFrom(w.around(w.ours, 1).at, 5_000, 30_000)[0]
	w.putTrouble(stop.ID, 20*time.Hour, 20*time.Minute)
	for k, x := range []struct {
		say, answer string
		thanked     int
	}{{"jam", "Thank you! The next coffee is on me.", 1}, {"jam", "Understood, I go slowly.", 1}, {"niceTruck", "Thank you! The next coffee is on me.", 1}, {"goodNight", "Good night! Park well.", 1}} {
		v, err := w.SayOnCB(ctx, w.ours, 1, x.say, key(k+10))
		must(t, err)
		i := slices.IndexFunc(v.Lines, func(l CBLine) bool { return strings.HasPrefix(l.ID, "a") })
		if i < 0 || v.Lines[i].Text != x.answer || v.Lines[i].From.Kind != "driver" || v.Lines[i].At <= w.clock.now().UnixMilli() || v.Thanked != x.thanked {
			t.Errorf("%s: %+v", x.say, v)
		}
		w.clock.advance(time.Minute)
	}
	if v, err := w.CB(ctx, w.ours, 0); err != nil || v.Thanked != 1 || v.NextAt != nil || v.SayAt != nil || len(v.Lines) != 0 || len(v.Say) != 0 {
		t.Errorf("without a vehicle: %+v, %v", v, err)
	}
	if cash := w.cash(); cash != sim.StartCapital {
		t.Errorf("the radio has changed our money to %d", cash)
	}
}

func TestNoCBRadioInTheMuseum(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	w.stands(1, sim.Museum, 1)
	second := w.has(w.ours, "bozena", "prague")
	w.exec(`INSERT INTO museum_stand (yard_id, plot, stand, truck_id, since) SELECT id, 1, 1, $2, $3 FROM yard WHERE company_id = $1`, w.ours, second, w.clock.now())
	if v, err := w.CB(ctx, w.ours, second); err != nil || v.NextAt != nil || len(v.Lines) != 0 || len(v.Say) != 0 {
		t.Errorf("in the museum: %+v, %v", v, err)
	}
	if _, err := w.SayOnCB(ctx, w.ours, second, "thanks", keyA); !errors.Is(err, ErrNotFound) {
		t.Errorf("a sentence from the museum: %v", err)
	}
	if hears := w.hearers(ctx, w.ours, w.around(w.ours, 1).at); slices.Contains(hears, second) || !slices.Contains(hears, 1) {
		t.Errorf("%v hear somebody in Prague", hears)
	}
}
