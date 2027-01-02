package game

import (
	"errors"
	"math"
	"slices"
	"sync"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// Kiel, Hamburg and Rostock lie behind the sea here: they have roads to each other, and nobody asks the
// route planner for one to the mainland.
func TestNoRoadsToAnotherLand(t *testing.T) {
	w := newRegion(t)
	island := []string{"kiel", "hamburg", "rostock"}
	for _, city := range island {
		w.atlas[city].land = "island"
	}
	for city := range w.atlas {
		for _, other := range w.othersOf(city) {
			if slices.Contains(island, city) != slices.Contains(island, other) {
				t.Errorf("%s has %s as a neighbour", city, other)
			}
		}
	}
	if others := w.othersOf("kiel"); len(others) != 2 {
		t.Errorf("the neighbours of Kiel are %v", others)
	}
	for _, tc := range []struct {
		to     string
		isRoad bool
	}{{"hamburg", true}, {"hanover", false}} {
		var asked []routing.LonLat
		w.router = countingRouter{mapRouter{}, new(sync.Mutex), &asked}
		from, to := w.atlas["kiel"].places[0], w.atlas[tc.to].places[0]
		_, err := w.askWay(t.Context(), way{from.ID, to.ID, routing.Artic40}, from.position(), to.position())
		if errors.Is(err, routing.ErrNoRoute) == tc.isRoad || (len(asked) > 0) != tc.isRoad {
			t.Errorf("to %s: %v, asked for %v", tc.to, err, asked)
		}
	}
}

func TestNoRoadBecomesShorterThroughAnotherLand(t *testing.T) {
	from := (growth{land: "island"}).ways()
	if km := from.shortest(routing.LonLat{Lon: 10, Lat: 53}, routing.LonLat{Lon: 14, Lat: 50}); !math.IsInf(km, 1) {
		t.Errorf("a road through an island can be as short as %v m", km)
	}
}

// newFinland is a world with all of Finland and a few cities on the mainland.
func newFinland(t *testing.T) *world {
	t.Helper()
	return begin(t, []string{"luebeck", "hamburg", "berlin", "helsinki", "turku", "tampere", "lahti", "jyvaskyla", "kuopio", "vaasa", "oulu", "rovaniemi"})
}

// Trucks pay no tolls in Finland, and the same load pays less there by what they are elsewhere.
func TestNoTollsInFinland(t *testing.T) {
	w := newFinland(t)
	w.knowRoads()
	w.ours = w.found("Ours", "helsinki")
	q, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: "oulu"})
	if err != nil {
		t.Fatal(err)
	}
	if q.Costs.Tolls != 0 || q.Costs.Fuel == 0 || q.Meters == 0 {
		t.Errorf("a trip from Helsinki to Oulu costs %+v", q.Costs)
	}
	w.ours = w.found("Theirs", "luebeck")
	if q, err = w.Quote(t.Context(), w.ours, Order{TruckID: 3, To: "berlin"}); err != nil || q.Costs.Tolls != sim.Money(q.Meters)*sim.StandardRates.TollPerKm/1000 {
		t.Errorf("a trip from Lübeck to Berlin costs %+v, %v", q.Costs, err)
	}
	offer := sim.Offer{Reward: 1_000 * sim.Euro}
	if here, there := w.onRoad(offer, "helsinki", "oulu", 500_000), w.onRoad(offer, "luebeck", "berlin", 500_000); here.Reward != 900*sim.Euro || there != offer {
		t.Errorf("a load for 1,000 EUR over 500 km pays %d in Finland and %d elsewhere", here.Reward, there.Reward)
	}
	w.change(changes{"freightPay": new(int64(200))})
	if here := w.onRoad(offer, "helsinki", "oulu", 250_000); here.Reward != 900*sim.Euro {
		t.Errorf("when freight pays twice as much, the same load over 250 km pays %d in Finland", here.Reward)
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: 3, To: "helsinki"}); !errors.Is(err, routing.ErrNoRoute) {
		t.Errorf("from Lübeck to Helsinki by road: %v", err)
	}
}

// Each city of Finland finds its first roads and loads as all others do.
func TestFinlandHasItsOwnMarket(t *testing.T) {
	w := newFinland(t)
	w.LearnRoads(t.Context())
	w.work(w.plan())
	for _, gr := range growths {
		if gr.id != "finland" {
			continue
		}
		for _, city := range gr.cities {
			if n := w.count(`SELECT count(*) FROM freight WHERE vehicle = 'truck' AND from_city = '` + city + `'`); n == 0 {
				t.Errorf("%s has no loads", city)
			}
		}
	}
	if n := w.count(`SELECT count(*) FROM route_cache r JOIN city a ON a.id = r.from_city JOIN city b ON b.id = r.to_city WHERE (a.country = 'FI') <> (b.country = 'FI')`); n != 0 {
		t.Errorf("%d roads lead over the sea", n)
	}
	if n := w.count(`SELECT count(*) FROM freight f JOIN city a ON a.id = f.from_city JOIN city b ON b.id = f.to_city WHERE (a.country = 'FI') <> (b.country = 'FI')`); n != 0 {
		t.Errorf("%d loads go over the sea", n)
	}
}

// An old world has all of the mainland, and Finland is closed until the ramp of the first ferry goes
// down. Nobody on the mainland loses or wins a road through that.
func TestFinlandOpensInAnOldWorld(t *testing.T) {
	old := []string{"berlin", "hamburg", "luebeck", "wroclaw", "erfurt", "jena", "kosice", "munich", "salzburg", "warsaw", "lublin"} // with all parts of the map, see growths
	w := begin(t, append([]string{"helsinki", "turku", "tampere", "lahti", "jyvaskyla", "kuopio", "vaasa", "oulu", "rovaniemi"}, old...))
	finland := growths[slices.IndexFunc(growths, func(gr growth) bool { return gr.id == "finland" })].cities
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick' AND payload->>'city' = ANY ($1)`, finland)
	w.exec(`DELETE FROM weather WHERE region IN ('southfinland', 'lakeland', 'ostrobothnia', 'lapland')`)
	w.exec(`INSERT INTO border (region) VALUES ('finland')`)
	w.start(w.db)
	w.allRoads(old)
	w.ours = w.found("Ours", "luebeck")
	roads := w.count(`SELECT count(*) FROM route_cache`)
	closed := func() BorderView {
		t.Helper()
		list, err := w.Borders(t.Context(), w.ours)
		must(t, err)
		if len(list) != 1 || list[0].Region != "finland" || len(list[0].Line) != 2 || !list[0].IsSea || len(list[0].Cities) != 9 {
			t.Fatalf("borders = %+v", list)
		}
		return list[0]
	}
	if open := w.openCities(); len(open) != len(old) {
		t.Errorf("open = %v", open)
	}
	if err := w.FoundCompany(t.Context(), "Early", "helsinki", nil); !errors.Is(err, ErrBorder) {
		t.Errorf("a company in Helsinki: %v", err)
	}
	must(t, w.followMap(t.Context()))
	b := closed()
	if b.State != borderSoon || len(b.Towns) == 0 || b.Towns[0] != "luebeck" {
		t.Fatalf("border = %+v", b)
	}
	news := func(texts ...string) {
		t.Helper()
		for i := range texts {
			texts[i] = w.atBorder(texts[i], "finland")
		}
		if got := w.newsNow(); !slices.Equal(got, texts) {
			t.Errorf("news = %q, want %q", got, texts)
		}
	}
	news(story.Sea.Soon, story.PartsOfTheMap["finland"].Before)
	w.until1(*b.StartsAt)
	news(story.Sea.Begins, story.PartsOfTheMap["finland"].Before)
	if n := w.count(`SELECT count(*) FROM freight WHERE event_id IS NOT NULL`); n == 0 {
		t.Error("nobody sends for material")
	}
	w.exec(`DELETE FROM game_event WHERE kind = 'market_tick'`) // seven days take long
	w.until1(*b.OpensAt)
	if b = closed(); b.State != borderIsOpen || b.Sign.Text != story.Sea.SignAlone || b.Sign.Title != "Welcome to Finland" {
		t.Fatalf("border = %+v, %+v", b, b.Sign)
	}
	news(story.Sea.OpenedAlone, story.PartsOfTheMap["finland"].OnTheDay)
	must(t, w.followMap(t.Context()))
	if open := w.openCities(); len(open) != len(old)+9 {
		t.Errorf("open = %v", open)
	}
	if n := w.count(`SELECT count(*) FROM freight f JOIN city c ON c.id = f.from_city WHERE c.country = 'FI' AND f.vehicle = 'truck'`); n == 0 {
		t.Error("Finland has no loads")
	}
	if n := w.count(`SELECT count(*) FROM route_cache r JOIN city c ON c.id = r.from_city WHERE c.country <> 'FI'`); n != roads || w.count(`SELECT count(*) FROM route_cache WHERE is_replaced`) != 0 {
		t.Errorf("the mainland has %d roads, and had %d", n, roads)
	}
	w.found("Early", "helsinki")
}
