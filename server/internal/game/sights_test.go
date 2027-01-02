package game

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/catalogue"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
	"github.com/oldbear24/truck-dispatch/server/internal/testdb"
)

const aDay = 24 * time.Hour // real time

// inSalzburg is a small world with our van 2 and the rival's van 4 in Salzburg, where three of the
// sights are. All roads for vans are 14 km long.
func inSalzburg(t *testing.T) *world {
	t.Helper()
	w := begin(t, []string{"salzburg", "linz", "dresden"})
	w.knowRoads()
	w.knowVanRoads()
	w.ours, w.rival = w.found("Ours", "salzburg"), w.found("Rival", "salzburg")
	return w
}

// sightLoad puts a load for a sight on the market, as the market would do.
func (w *world) sightLoad(place string, reward sim.Money) int64 {
	w.t.Helper()
	id := w.errand(w.main(w.atlas.cityOf(place)), place, reward, day, 2*day)
	w.exec(`UPDATE freight SET cargo = 'special' WHERE id = $1`, id)
	return id
}

func (w *world) postcards(company int64) Postcards {
	w.t.Helper()
	p, err := w.Postcards(w.t.Context(), company)
	if err != nil {
		w.t.Fatal(err)
	}
	return p
}

// comes back when a vehicle of ours is there.
func (w *world) comes(id int64) TruckView {
	w.t.Helper()
	w.clock.advance(time.UnixMilli(w.vehicle(id).Trip.ArrivesAt).Sub(w.clock.now()))
	w.due()
	return w.vehicle(id)
}

func forSights(list []Freight) []Freight {
	return slices.DeleteFunc(slices.Clone(list), func(f Freight) bool { return f.Cargo != "special" })
}

func TestVanBringsSomethingToASight(t *testing.T) {
	w := inSalzburg(t)
	other := w.found("Other", "linz")
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' <> 'salzburg'`)
	began := w.clock.now()
	// The loads come within half a real day, one for each place.
	seen := map[string]Freight{}
	for len(seen) < 3 {
		if w.clock.advance(marketInterval / 4); w.clock.now().Sub(began) > aDay/2+time.Hour {
			t.Fatalf("only %+v after half a day", seen)
		}
		w.due()
		for _, f := range forSights(w.errands(w.ours)) {
			if _, isOld := seen[f.ToPlace]; !isOld && (f.From != "salzburg" || f.To != "salzburg" || f.FromPlace != w.main("salzburg") || f.Vehicle != "van" || f.Trailer != nil || f.RouteID == nil ||
				f.ExpiresAt != w.clock.now().Add(aDay).UnixMilli() || f.Reward < 30*sim.Euro) {
				t.Errorf("load = %+v", f)
			}
			seen[f.ToPlace] = f
		}
	}
	if len(forSights(w.errands(w.rival))) != 3 || len(forSights(w.errands(other))) != 0 {
		t.Error("everybody who sees the loads of the city sees these, and nobody else")
	}
	p := w.postcards(w.ours)
	if len(p.Cards) != 0 || len(p.Open) != 3 || p.Open[0] != (SightUntil{"grossglockner", seen["grossglockner"].ExpiresAt}) || len(p.Closed) != 0 {
		t.Errorf("before: %+v", p)
	}
	f := seen["hallstatt"]
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: f.ID}); !errors.Is(err, ErrWrongType) {
		t.Errorf("a truck: %v", err)
	}
	if err := w.SetPlanned(t.Context(), w.ours, van, true, 1); err == nil {
		t.Error("the dispatcher plans for a van")
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: f.ID}, key(2)))
	taken := w.clock.now()
	if n := len(forSights(w.errands(w.rival))); n != 2 {
		t.Errorf("the rival sees %d loads, and one is taken", n)
	}
	before := w.cash()
	v := w.comes(van)
	if v.PlaceID == nil || *v.PlaceID != "hallstatt" || *v.CityID != "salzburg" || w.cash() <= before {
		t.Fatalf("the van is %+v", v)
	}
	card := w.postcards(w.ours).Cards
	if len(card) != 1 || card[0].Place != "hallstatt" || card[0].Words != story.SightByID("hallstatt").Words || card[0].Driver.Name != v.Driver.Name ||
		card[0].Van.Model != v.Model || card[0].Van.Plate == nil || *card[0].Van.Plate != *v.Plate || card[0].Van.Look.(catalogue.Look).Parts == nil || card[0].At <= taken.UnixMilli() || card[0].At > w.clock.now().UnixMilli() {
		t.Errorf("card = %+v", card)
	}
	if p := w.postcards(w.rival); len(p.Cards) != 0 {
		t.Errorf("the rival reads %+v", p.Cards)
	}
	m := w.messages(w.ours)
	if len(m) != 1 || m[0].Kind != "postcard" || m[0].Place == nil || *m[0].Place != "hallstatt" || m[0].Text != card[0].Words || m[0].Near != "Hallstatt" || m[0].IsOpen || len(m[0].Options) != 0 || m[0].TruckID != van || m[0].Driver.Name != card[0].Driver.Name {
		t.Fatalf("messages = %+v", m)
	}
	if c, err := w.CountMessages(t.Context(), w.ours); err != nil || c != (MessageCount{0, 1}) {
		t.Errorf("count = %+v, %v", c, err)
	}
	if err := w.Answer(t.Context(), w.ours, m[0].ID, "wait"); !errors.Is(err, ErrNotFound) {
		t.Errorf("an answer to a postcard: %v", err)
	}
	must(t, w.ReadMessages(t.Context(), w.ours, m[0].ID))
	if c, err := w.CountMessages(t.Context(), w.ours); err != nil || c != (MessageCount{}) {
		t.Errorf("count = %+v, %v", c, err)
	}

	// The next one comes one or two days after somebody has taken the last one, and never two
	// at the same time.
	for w.count(`SELECT count(*) FROM freight WHERE to_place = 'hallstatt' AND company_id IS NULL`) == 0 {
		if w.clock.advance(marketInterval / 4); w.clock.now().Sub(taken) > 2*aDay+time.Hour {
			t.Fatal("no other load has come")
		}
		w.due()
	}
	if after := w.clock.now().Sub(taken); after < aDay {
		t.Errorf("the next load came after %v", after)
	}
	for range 24 * 6 {
		w.clock.advance(marketInterval)
		w.due()
		if n := w.count(`SELECT count(*) FROM (SELECT to_place FROM freight WHERE cargo = 'special' AND company_id IS NULL AND expires_at > '` + w.clock.now().Format(time.RFC3339Nano) + `' GROUP BY to_place HAVING count(*) > 1)`); n != 0 {
			t.Fatal("two loads for the same place")
		}
	}

	// The way back is a usual load, or an empty drive to its own city.
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "salzburg"}, key(3)))
	if v := w.comes(van); v.PlaceID == nil || *v.PlaceID != w.main("salzburg") {
		t.Errorf("after the way back: %+v", v)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "salzburg"}, key(4)); !errors.Is(err, ErrSameCity) {
		t.Errorf("from Salzburg to Salzburg: %v", err)
	}
	w.wantBooksInOrder()
}

func TestOnlyTheFirstDeliveryBringsACard(t *testing.T) {
	w := inSalzburg(t)
	w.quiet()
	second := w.has(w.ours, "flea", "salzburg")
	// An usual load brings none.
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: w.errand(w.main("salzburg"), w.atlas["salzburg"].placesFor(sim.Van)[1].ID, 90*sim.Euro, day, 2*day)}, key(1)))
	w.comes(van)
	if n := len(w.postcards(w.ours).Cards) + len(w.messages(w.ours)); n != 0 {
		t.Fatalf("%d cards for a usual load", n)
	}
	// Two vans come at the same moment, and two servers look after them.
	w.park(van, "salzburg")
	w.exec(`UPDATE driver SET hours = '{"extensionsLeft": 2}', hours_at = $1, ready_at = $1`, w.clock.now())
	for i, id := range []int64{van, second} {
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: id, FreightID: w.sightLoad("hallstatt", 150*sim.Euro)}, key(2+i)))
	}
	if a, b := w.vehicle(van).Trip.ArrivesAt, w.vehicle(second).Trip.ArrivesAt; a != b {
		t.Fatalf("they arrive at %d and %d", a, b)
	}
	w.clock.advance(time.UnixMilli(w.vehicle(van).Trip.ArrivesAt).Sub(w.clock.now()))
	other, err := New(t.Context(), w.db, fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities})
	must(t, err)
	var wait sync.WaitGroup
	for _, g := range []*Game{w.Game, other} {
		wait.Go(func() {
			if _, err := g.ProcessDue(t.Context()); err != nil {
				t.Error(err)
			}
		})
	}
	wait.Wait()
	w.due()
	for _, id := range []int64{van, second} {
		if v := w.vehicle(id); v.PlaceID == nil || *v.PlaceID != "hallstatt" {
			t.Errorf("van %d is %+v", id, v)
		}
	}
	if c, m := w.postcards(w.ours).Cards, w.messages(w.ours); len(c) != 1 || len(m) != 1 || m[0].Driver.Name != c[0].Driver.Name {
		t.Errorf("cards %+v and messages %+v", c, m)
	}

	// The card stays as it was, whatever happens to the van and the driver.
	card := w.postcards(w.ours).Cards[0]
	w.exec(`UPDATE truck SET model = 'crafty', look = '{"sign": "New"}' WHERE company_id = $1`, w.ours)
	w.exec(`UPDATE driver SET name = 'Somebody' WHERE company_id = $1`, w.ours)
	if now := w.postcards(w.ours).Cards[0]; !reflect.DeepEqual(now, card) {
		t.Errorf("the card has changed from %+v to %+v", card, now)
	}
}

// The road to the Großglockner is closed in winter.
func TestTheHighestRoadIsClosedInWinter(t *testing.T) {
	w := inSalzburg(t)
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' <> 'salzburg'`)
	winter, spring := w.Game.clock.DayStart(3*sim.DaysInSeason), w.Game.clock.DayStart(4*sim.DaysInSeason)
	w.goTo(3*sim.DaysInSeason - 10)
	loads := map[string]int{}
	look := func(until time.Time) {
		t.Helper()
		clear(loads)
		for w.clock.now().Before(until) {
			w.clock.advance(time.Hour)
			w.due()
			for _, f := range forSights(w.errands(w.ours)) {
				if loads[f.ToPlace]++; f.ToPlace == "grossglockner" && f.DueAt > winter.UnixMilli() && f.DueAt < spring.UnixMilli() {
					t.Fatalf("due in winter: %+v", f)
				}
			}
			for _, x := range w.postcards(w.ours).Closed {
				if x != (SightUntil{"grossglockner", spring.UnixMilli()}) || w.clock.now().Before(winter) {
					t.Fatalf("closed: %+v at %v", x, w.clock.now())
				}
				loads["closed"]++
			}
		}
	}
	look(winter.Add(-2 * time.Hour))
	if loads["closed"] != 0 {
		t.Error("it is closed before the winter")
	}
	// Whoever would come too late does not get it. Whoever is up there can drive down.
	late := w.sightLoad("grossglockner", 300*sim.Euro)
	w.exec(`UPDATE route_cache SET drive_ms = $1 WHERE to_place = 'grossglockner' AND vehicle_class = 'van35'`, (9 * time.Hour).Milliseconds())
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, FreightID: late}); !errors.Is(err, ErrSightClosed) {
		t.Errorf("a load that arrives in winter: %v", err)
	}
	w.exec(`UPDATE route_cache SET drive_ms = $1 WHERE to_place = 'grossglockner' AND vehicle_class = 'van35'`, vanDrive.Milliseconds())
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: late}, key(1)))
	if v := w.comes(van); *v.PlaceID != "grossglockner" || len(w.postcards(w.ours).Cards) != 1 {
		t.Fatalf("van = %+v", v)
	}
	look(winter.Add(aDay))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "salzburg"}, key(2)))
	if v := w.comes(van); *v.PlaceID != w.main("salzburg") {
		t.Errorf("van = %+v", v)
	}
	look(spring.Add(-time.Hour))
	if loads["grossglockner"] != 0 || loads["hallstatt"] == 0 || loads["closed"] == 0 {
		t.Errorf("in winter: %v", loads)
	}
	w.goTo(4 * sim.DaysInSeason)
	look(spring.Add(3 * aDay))
	if loads["grossglockner"] == 0 || loads["closed"] != 0 {
		t.Errorf("in spring: %v", loads)
	}
}

// A load that somebody gives back waits again, as long as it would have waited.
// Somebody only wants to see it. That costs the way, and brings no card.
func TestVanDrivesToASightWithoutALoad(t *testing.T) {
	w := inSalzburg(t)
	const truck, van = 1, 2
	for name, o := range map[string]Order{"a truck": {TruckID: truck, To: "hallstatt"}, "a sight near another city": {TruckID: van, To: "bastei"}} {
		if _, err := w.Quote(t.Context(), w.ours, o); !errors.Is(err, ErrSightForVans) {
			t.Errorf("%s: %v", name, err)
		}
	}
	before := w.cash()
	q, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, To: "hallstatt"})
	must(t, err)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "hallstatt"}, key(1)))
	if x := w.vehicle(van).Trip; x.To != "salzburg" || x.Cargo != nil || len(x.Legs) != 1 || *x.Legs[0].ToPlace != "hallstatt" {
		t.Errorf("trip = %+v", x)
	}
	if v := w.comes(van); v.CityID == nil || *v.CityID != "salzburg" || *v.PlaceID != "hallstatt" {
		t.Fatalf("van = %+v", v)
	}
	if paid := w.cash() - before; paid >= 0 || paid != q.Profit {
		t.Errorf("it has cost %d, and the plan said %d", paid, q.Profit)
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, To: "hallstatt"}); !errors.Is(err, ErrSameCity) {
		t.Errorf("where it stands already: %v", err)
	}
	// From one to the next, and home.
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "grossglockner"}, key(2)))
	if v := w.comes(van); *v.PlaceID != "grossglockner" {
		t.Fatalf("van = %+v", v)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "salzburg"}, key(3)))
	if v := w.comes(van); *v.PlaceID != w.main("salzburg") || len(w.postcards(w.ours).Cards) != 0 || len(w.messages(w.ours)) != 0 {
		t.Errorf("van = %+v, cards = %+v", v, w.postcards(w.ours).Cards)
	}
	w.goTo(3*sim.DaysInSeason + 1)
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, To: "grossglockner"}); !errors.Is(err, ErrSightClosed) {
		t.Errorf("in winter: %v", err)
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, To: "hallstatt"}); err != nil {
		t.Errorf("the others are open: %v", err)
	}
	w.wantBooksInOrder()
}

func TestSightLoadComesBack(t *testing.T) {
	w := inSalzburg(t)
	w.quiet()
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: w.errand(w.main("salzburg"), w.atlas["salzburg"].placesFor(sim.Van)[1].ID, 90*sim.Euro, day, 2*day)}, key(1)))
	w.exec(`INSERT INTO sight VALUES ('hallstatt', $1)`, w.clock.now())
	id := w.sightLoad("hallstatt", 150*sim.Euro)
	must(t, w.Book(t.Context(), w.ours, van, id, key(2)))
	if w.onMarket(id) || w.count(`SELECT count(*) FROM sight WHERE next_at < '`+w.clock.now().Add(aDay).Format(time.RFC3339Nano)+`'`) != 0 {
		t.Error("it is booked, so the next one comes a day later")
	}
	must(t, w.giveBack(w.ours, van))
	if !w.onMarket(id) || len(w.postcards(w.rival).Open) != 1 {
		t.Error("the load is not there again")
	}
}

// The usual market does not notice the sights: all other loads are the same, at the same time,
// also when a server learns the new roads.
func TestSightsDoNotChangeTheMarket(t *testing.T) {
	var with, without []string
	t.Run("worlds", func(t *testing.T) {
		for _, hasSights := range []bool{true, false} {
			t.Run(fmt.Sprint(hasSights), func(t *testing.T) {
				w := &world{t: t, clock: &fakeClock{t: time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)}, cities: []string{"dresden", "prague", "berlin"}}
				t.Parallel()
				g, err := New(t.Context(), testdb.New(t), fakeRouter{drive: drive}, Config{Now: w.clock.now, Cities: w.cities, Rand: rand.New(rand.NewPCG(3, 1)), Views: rand.New(rand.NewPCG(3, 2))})
				must(t, err)
				w.Game = g
				w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' <> 'dresden'`) // their order is random
				w.knowRoads()
				w.knowVanRoads()
				w.exec(`DELETE FROM route_cache WHERE 'bastei' IN (from_place, to_place)`)
				w.ours = w.found("Ours", "dresden")
				if !hasSights {
					for _, x := range w.sightWays("dresden") {
						w.closed.Store(x, true)
					}
				}
				w.learn()
				var list []string
				for range 24 * 12 {
					w.clock.advance(marketInterval / 4)
					w.due()
					var now []string
					w.scan(&now, `SELECT coalesce(array_agg(concat_ws(' ', from_place, to_place, cargo, tonnes, reward, vehicle, trailer, expires_at, due_at) ORDER BY id), '{}') FROM freight WHERE cargo <> 'special'`)
					list = append(list, now...)
				}
				if n := w.count(`SELECT count(*) FROM sight`); n == 1 != hasSights || w.count(`SELECT count(*) FROM route_cache WHERE 'bastei' IN (from_place, to_place) AND vehicle_class = 'artic40'`) != 0 {
					t.Errorf("%d sights", n)
				}
				if hasSights {
					with = list
				} else {
					without = list
				}
			})
		}
	})
	if len(with) < 1_000 || !slices.Equal(with, without) {
		t.Errorf("the other loads differ: %d and %d", len(with), len(without))
	}
}

// The plan learns the roads to the sights after all others, and nobody asks for more than the
// way there and back.
func TestRoadsToSightsComeLast(t *testing.T) {
	w := newSmallEarth(t)
	queue := w.plan().missing()
	last := queue[len(queue)-4:]
	for i, x := range queue {
		if isLast := i >= len(queue)-4; (isSight(x.from) || isSight(x.to)) != isLast || isLast && x.class != routing.Van35 {
			t.Fatalf("%+v is number %d of %d", x, i, len(queue))
		}
	}
	for _, s := range []string{"bastei", "ksiaz"} {
		if !slices.ContainsFunc(last, func(x way) bool { return x.from == s }) || !slices.ContainsFunc(last, func(x way) bool { return x.to == s }) {
			t.Errorf("no way to %s or back in %+v", s, last)
		}
	}
}

func TestTheWorldNamesItsSights(t *testing.T) {
	w := newEarth(t)
	view, err := w.World(t.Context())
	must(t, err)
	if len(view.SpecialPlaces) != 11 {
		t.Fatalf("%d places", len(view.SpecialPlaces))
	}
	for i, s := range places.Sights() {
		got := view.SpecialPlaces[i]
		if got.ID != s.ID || got.City != s.City || got.Country != w.atlas[s.City].country || got.Load == "" || got.ClosedIn == nil || (len(got.ClosedIn) == 1) != (s.ID == "grossglockner") {
			t.Errorf("%+v", got)
		}
	}
	for _, c := range view.Cities {
		if slices.ContainsFunc(c.Places, func(p Place) bool { return isSight(p.ID) }) {
			t.Errorf("%s has a special place in its list", c.ID)
		}
	}
}
