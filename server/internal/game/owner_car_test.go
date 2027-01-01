package game

import (
	"context"
	"errors"
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// straightRoads is a route planner that only knows straight roads, with 60 km/h. Around one
// place, there is none.
type straightRoads struct {
	asked *int
	via   []routing.LonLat // that a road leads through
}

var noRoadHere = routing.LonLat{Lon: 13.0, Lat: 50.5}

func (r straightRoads) Route(_ context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	*r.asked++
	if asTheCrowFlies(to, noRoadHere) < 5_000 || class != routing.Van35 {
		return routing.Route{}, routing.ErrNoRoute
	}
	line := append(append([]routing.LonLat{from}, r.via...), to)
	route := routing.Route{Points: []routing.Point{{LonLat: from}}}
	const parts = 50
	for i, b := range line[1:] {
		a := line[i]
		took := time.Duration(asTheCrowFlies(a, b) / 60_000 * float64(time.Hour))
		for k := range parts {
			x := float64(k+1) / parts
			route.Points = append(route.Points, routing.Point{LonLat: routing.LonLat{Lon: a.Lon + x*(b.Lon-a.Lon), Lat: a.Lat + x*(b.Lat-a.Lat)}, Drive: route.Drive + time.Duration(x*float64(took))})
		}
		route.Drive += took
	}
	route.Meters = int64(route.Drive.Hours() * 60_000)
	return route, nil
}

func newCarWorld(t *testing.T) (*world, *int) {
	t.Helper()
	w := newWorld(t)
	w.quiet()
	w.gift(w.ours, 50_000*sim.Euro)
	asked := 0
	w.router = straightRoads{asked: &asked}
	return w, &asked
}

var blue = CarColours{"#1f4e8c", "#f3efe5"}

func (w *world) car() *Car {
	w.t.Helper()
	v, err := w.OwnerCar(w.t.Context(), w.ours)
	w.ok(err)
	return v.Car
}

func (w *world) buysCar(k int) {
	w.t.Helper()
	m := sim.CarModels[1]
	_, err := w.BuyCar(w.t.Context(), w.ours, m.ID, "", "Flitzer", blue, m.Price, key(k))
	w.ok(err)
}

// Buy one, drive somewhere, stay, and sell it. Nobody else notices anything.
func TestOwnersCar(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	v, err := w.OwnerCar(ctx, w.ours)
	if err != nil || v.Car != nil || v.Offers == nil || len(v.Offers.New) != 3 || len(v.Offers.Used) != usedCars {
		t.Fatalf("before: %+v, %v", v, err)
	}
	m := sim.CarModels[1]
	for _, tc := range []struct {
		name, model, used, called string
		look                      CarColours
		price                     sim.Money
		want                      string
	}{
		{"a truck", "bozena", "", "Flitzer", blue, m.Price, "choose a car"}, {"another price", m.ID, "", "Flitzer", blue, m.Price - 1, ErrOtherPrice.Error()}, {"no name", m.ID, "", " ", blue, m.Price, "name"},
		{"no colour", m.ID, "", "Flitzer", CarColours{"red", "#ffffff"}, m.Price, "colours"}, {"a used one that is not there", "", "1-9", "Flitzer", blue, 1, ErrCarGone.Error()},
	} {
		if _, err := w.BuyCar(ctx, w.ours, tc.model, tc.used, tc.called, tc.look, tc.price, key(1)); err == nil || !strings.Contains(err.Error(), tc.want) {
			t.Errorf("%s: %v", tc.name, err)
		}
	}
	trucks, err := w.Trucks(ctx, w.ours, 0)
	w.ok(err)
	before, cash := len(trucks), w.cash()
	for range 2 {
		w.buysCar(2)
	}
	c := w.car()
	if w.cash() != cash-m.Price || c == nil || c.At == nil || c.At.Name != w.atlas["prague"].places[0].Name || c.Trip != nil || c.Plate.Country != "CZ" || c.Value >= m.Price || c.Name != "Flitzer" {
		t.Fatalf("after %d, the car = %+v", cash-w.cash(), c)
	}
	if _, err := w.BuyCar(ctx, w.ours, m.ID, "", "Second", blue, m.Price, key(3)); !errors.Is(err, ErrHasCar) {
		t.Errorf("a second one: %v", err)
	}
	if trucks, err = w.Trucks(ctx, w.ours, 0); err != nil || len(trucks) != before {
		t.Errorf("there are %d vehicles and not %d, %v", len(trucks), before, err)
	}

	// Into the country, 60 km to the north.
	to := routing.LonLat{Lon: c.At.Lon, Lat: c.At.Lat + 0.54}
	q, err := w.QuoteCar(ctx, w.ours, to.Lon, to.Lat)
	w.ok(err)
	if q.Why != nil || q.Meters < 59_000 || q.Meters > 61_000 || math.Abs(float64(q.ArrivesAt-w.clock.now().UnixMilli()-(time.Duration(q.Meters)*time.Hour/60_000/4).Milliseconds())) > 100 || q.Cost.Sum != q.Cost.Fuel+q.Cost.Wear || q.Cost.Sum < 5*sim.Euro || q.Cost.Sum > 10*sim.Euro || !strings.HasPrefix(q.To.Name, "near ") || len(q.Legs) != 1 || q.Legs[0].RouteID == "" {
		t.Fatalf("quote = %+v", q)
	}
	if err := w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum+1, key(4)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for another price: %v", err)
	}
	if err := w.DriveCar(ctx, w.rival, q.ID, q.Cost.Sum, key(4)); !errors.Is(err, ErrNoCar) {
		t.Errorf("the rival drives it: %v", err)
	}
	cash = w.cash()
	for range 2 {
		w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(5)))
	}
	c = w.car()
	if w.cash() != cash-q.Cost.Sum || c.At != nil || c.Trip == nil || c.Trip.ArrivesAt != q.ArrivesAt || c.Trip.IsBack {
		t.Fatalf("on its way: %+v, %+v", c, c.Trip)
	}
	if _, err := w.SellCar(ctx, w.ours, c.Value, key(6)); !errors.Is(err, ErrCarDrives) {
		t.Errorf("sold on its way: %v", err)
	}
	if _, err := w.QuoteCar(ctx, w.ours, to.Lon, to.Lat); !errors.Is(err, ErrCarDrives) {
		t.Errorf("a new way while it drives: %v", err)
	}
	news := w.CarNews(w.ours)
	w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()))
	w.events()
	if c = w.car(); c.At == nil || c.Trip != nil || asTheCrowFlies(c.At.position(), to) > 10 || c.Meters != q.Meters || w.CarNews(w.ours) <= news {
		t.Fatalf("there: %+v", c)
	}
	// It stays as long as somebody likes, and nobody gets a market because of it.
	w.clock.advance(100 * time.Hour)
	w.events()
	if w.car().At == nil || w.count(`SELECT count(*) FROM truck WHERE type NOT IN ('truck', 'van')`) != 0 {
		t.Error("it has not stayed there")
	}
	cash, c = w.cash(), w.car()
	sum, err := w.SellCar(ctx, w.ours, c.Value, key(7))
	if err != nil || sum != c.Value || w.cash() != cash+sum || w.car() != nil {
		t.Errorf("sold for %d, %v", sum, err)
	}
	w.buysCar(8)
	w.wantBooksInOrder()
}

// A used one comes from the own list, and only once.
func TestUsedSmallCar(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	v, err := w.OwnerCar(ctx, w.ours)
	w.ok(err)
	x := v.Offers.Used[0]
	for range 2 { // also if somebody clicks twice
		_, err = w.BuyCar(ctx, w.ours, "", x.ID, "Old one", blue, x.Price, key(1))
	}
	w.ok(err)
	c := w.car()
	if c.Model != x.Model || c.Meters != x.Km*1000 || c.Value >= x.Price {
		t.Errorf("bought %+v and got %+v", x, c)
	}
	_, err = w.SellCar(ctx, w.ours, c.Value, key(2))
	w.ok(err)
	if v, err = w.OwnerCar(ctx, w.ours); err != nil || len(v.Offers.Used) != usedCars-1 {
		t.Errorf("after it is sold: %+v, %v", v.Offers.Used, err)
	}
	w.clock.advance(3 * 6 * time.Hour)
	if v, err = w.OwnerCar(ctx, w.ours); err != nil || len(v.Offers.Used) != usedCars || v.Offers.Used[0].ID == x.ID {
		t.Errorf("after some days: %+v, %v", v.Offers.Used, err)
	}
	w.wantBooksInOrder()
}

// The car turns around at any moment, and comes back to where it began. It costs what it has driven.
func TestTheCarTurnsAround(t *testing.T) {
	for _, part := range []float64{0.01, 0.3, 0.7, 0.99} {
		t.Run(fmt.Sprint(part), func(t *testing.T) { turnsAround(t, part) })
	}
}

func turnsAround(t *testing.T, part float64) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	home := *w.car().At
	q, err := w.QuoteCar(ctx, w.ours, home.Lon, home.Lat-3.2) // 356 km, with a break after 4.5 hours
	w.ok(err)
	cash, start := w.cash(), w.clock.now()
	w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(2)))
	all := time.UnixMilli(q.ArrivesAt).Sub(start)
	w.clock.advance(time.Duration(part * float64(all)))
	for range 2 {
		w.ok(w.TurnCar(ctx, w.ours, key(3)))
	}
	if err := w.TurnCar(ctx, w.ours, key(4)); !errors.Is(err, ErrCarTurned) {
		t.Errorf("%.2f: it turns twice: %v", part, err)
	}
	x := w.car().Trip
	driven, at := 0.0, start.UnixMilli()
	for i, s := range x.Segments {
		if s.StartsAt != at || s.EndsAt < s.StartsAt || i > 0 && s.DriveFrom != x.Segments[i-1].DriveTo {
			t.Fatalf("%.2f: stage %d does not fit: %+v", part, i, x.Segments)
		}
		driven, at = driven+math.Abs(float64(s.DriveTo-s.DriveFrom)), s.EndsAt
	}
	if last := x.Segments[len(x.Segments)-1]; !x.IsBack || last.DriveTo != 0 || at != x.ArrivesAt || x.To != home {
		t.Errorf("%.2f: back to %+v: %+v", part, x.To, x)
	}
	share := driven / float64(time.Duration(q.Meters)*time.Hour/60_000/time.Millisecond)
	if paid := float64(cash - w.cash()); math.Abs(paid-share*float64(q.Cost.Sum)) > 5+0.01*paid {
		t.Errorf("%.2f: for %.2f of the way, it costs %.0f of %d", part, share, paid, q.Cost.Sum)
	}
	w.clock.advance(time.UnixMilli(x.ArrivesAt).Sub(w.clock.now())) // with a rest for the night on the way, if it has to be
	w.events()
	if c := w.car(); c.At == nil || *c.At != home || math.Abs(float64(c.Meters)-share*float64(q.Meters)) > 2_000 {
		t.Errorf("%.2f: it stands at %+v after %d m", part, c.At, c.Meters)
	}
	w.wantBooksInOrder()
}

// The route planner only gets a few questions, and none at all for what cannot be.
func TestWhereTheCarCannotGo(t *testing.T) {
	w, asked := newCarWorld(t)
	ctx := t.Context()
	if _, err := w.QuoteCar(ctx, w.ours, 14, 50); !errors.Is(err, ErrNoCar) {
		t.Errorf("without a car: %v", err)
	}
	w.buysCar(1)
	at := *w.car().At
	for name, p := range map[string]routing.LonLat{"America": {Lon: -74, Lat: 40.7}, "no number": {Lon: math.NaN(), Lat: 50}, "off the earth": {Lon: 14, Lat: 91}} {
		if _, err := w.QuoteCar(ctx, w.ours, p.Lon, p.Lat); err == nil {
			t.Errorf("it can go to %s", name)
		}
	}
	if *asked != 0 {
		t.Errorf("the route planner was asked %d times", *asked)
	}
	if q, err := w.QuoteCar(ctx, w.ours, at.Lon, at.Lat); err != nil || q.Why == nil || *asked != 0 {
		t.Errorf("to where it stands: %+v, %v", q, err)
	}
	if q, err := w.QuoteCar(ctx, w.ours, noRoadHere.Lon, noRoadHere.Lat); err != nil || q.Why == nil || *q.Why != "there is no road near this place" || q.ID != "" {
		t.Errorf("without a road: %+v, %v", q, err)
	}
	var last CarQuote
	for range sim.CarQuotes - 2 {
		q, err := w.QuoteCar(ctx, w.ours, at.Lon, at.Lat+0.2)
		w.ok(err)
		last = q
	}
	n := *asked
	if _, err := w.QuoteCar(ctx, w.ours, at.Lon, at.Lat+0.2); !errors.Is(err, ErrCarQuotes) || *asked != n {
		t.Errorf("too many questions: %v, %d", err, *asked-n)
	}
	w.clock.advance(61 * time.Second)
	if _, err := w.QuoteCar(ctx, w.ours, at.Lon, at.Lat+0.2); err != nil {
		t.Errorf("a minute later: %v", err)
	}
	w.clock.advance(sim.QuoteLast)
	if err := w.DriveCar(ctx, w.ours, last.ID, last.Cost.Sum, key(2)); !errors.Is(err, ErrCarQuoteOld) {
		t.Errorf("with an old answer: %v", err)
	}
}

// It has seen what is near the place where it stops.
func TestTheCarSeesThings(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	all, err := w.CarSeen(ctx, w.ours)
	w.ok(err)
	if len(all) == 0 {
		t.Skip("this small world has nothing to see")
	}
	s := all[0]
	q, err := w.QuoteCar(ctx, w.ours, s.Lon, s.Lat+0.005)
	w.ok(err)
	if len(q.Seen) == 0 || q.Seen[0].At != nil {
		t.Errorf("the quote says that there is nothing new: %+v", q.Seen)
	}
	w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(2)))
	w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()))
	w.events()
	seen, err := w.CarSeen(ctx, w.ours)
	w.ok(err)
	n := 0
	for _, x := range seen {
		if x.At != nil {
			n++
			if x.ID == s.ID && *x.At != q.ArrivesAt {
				t.Errorf("seen at %d, and it was there at %d", *x.At, q.ArrivesAt)
			}
		}
	}
	if n != len(q.Seen) {
		t.Errorf("%d things are seen, and the quote has said %d", n, len(q.Seen))
	}
}

// The owner takes his breaks at a real stop beside the road, and the quote shows where.
func TestTheOwnerTakesABreak(t *testing.T) {
	w, _ := newCarWorld(t)
	all := stops.All()
	list := []roadStop{{ID: all[0].ID, At: (2 * time.Hour).Milliseconds()}, {ID: all[1].ID, At: (4 * time.Hour).Milliseconds()}, {ID: all[2].ID, At: (5 * time.Hour).Milliseconds()}}
	r := carRoad{leg: leg{DriveMs: (6 * time.Hour).Milliseconds(), Stops: list}}
	p := w.carPlan(r, sim.DriverHours{}, w.clock.now())
	var rests []SegmentView
	for _, s := range w.views(p) {
		if s.Kind != string(sim.Drive) {
			rests = append(rests, s)
		}
	}
	if len(rests) != 1 || rests[0].Stop == nil || rests[0].Stop.ID != all[1].ID || rests[0].DriveFrom != list[1].At || w.gameTime(time.Duration(rests[0].EndsAt-rests[0].StartsAt)*time.Millisecond) != 45*time.Minute {
		t.Errorf("breaks = %+v, want one of 45 minutes at %s", rests, all[1].ID)
	}
}

// Where the car has been counts for the company, like a trip of a vehicle: on the road map, for the great roads, on the
// wall with the postcards and in the album. Driving back on the same road adds nothing.
func TestTheCarCountsForTheCollections(t *testing.T) {
	w, asked := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	home := *w.car().At
	drives := func(lon, lat float64, k int) {
		t.Helper()
		q, err := w.QuoteCar(ctx, w.ours, lon, lat)
		w.ok(err)
		if q.Why != nil {
			t.Fatalf("it cannot go there: %s", *q.Why)
		}
		w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(k)))
		w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()))
		w.events()
		for range 2_000 { // the first time, that is every road of this world
			n, err := w.drawSome(ctx)
			w.ok(err)
			if n == 0 {
				return
			}
		}
		t.Fatal("the road map is never ready")
	}
	before, err := w.RoadMap(ctx, w.ours)
	w.ok(err)
	drives(home.Lon, home.Lat+0.4, 2)
	first, err := w.RoadMap(ctx, w.ours)
	w.ok(err)
	if new := first.Meters - before.Meters; new < 30_000 || new > 60_000 || len(first.Lines) <= len(before.Lines) {
		t.Errorf("44 km bring %d m to the road map", new)
	}
	drives(home.Lon, home.Lat, 3)
	if back, err := w.RoadMap(ctx, w.ours); err != nil || back.Meters-first.Meters > 3_000 {
		t.Errorf("the way back brings %d m more, %v", back.Meters-first.Meters, err)
	}

	// Along a great road, from its one end to the other.
	var great places.GreatRoad
	var from, to routing.LonLat
	for _, r := range places.GreatRoads() {
		a, b := r.Through[0], r.Through[len(r.Through)-1]
		from, to = routing.LonLat{Lon: 2*a.Lon - b.Lon, Lat: 2*a.Lat - b.Lat}, routing.LonLat{Lon: 2*b.Lon - a.Lon, Lat: 2*b.Lat - a.Lat}
		_, err1 := w.carCity(from)
		_, err2 := w.carCity(to)
		if err1 == nil && err2 == nil && asTheCrowFlies(from, to) > carThere {
			great = r
			break
		}
	}
	if great.ID == "" {
		t.Fatal("there is no great road in this world")
	}
	drives(from.Lon, from.Lat, 4)
	var via []routing.LonLat
	for _, p := range great.Through {
		via = append(via, routing.LonLat{Lon: p.Lon, Lat: p.Lat})
	}
	w.router = straightRoads{asked: asked, via: via}
	drives(to.Lon, to.Lat, 5)
	w.router = straightRoads{asked: asked}
	if list, err := w.GreatRoads(ctx, w.ours); err != nil || len(list) != 1 || list[0].ID != great.ID || !list[0].ByCar || list[0].Truck.Name != "Flitzer" {
		t.Errorf("great roads = %+v, %v", list, err)
	}

	// A sticker only counts on a ride.
	if _, err := w.StickFromCar(ctx, w.ours, Stickers[0]); !errors.Is(err, ErrCarStands) {
		t.Errorf("a sticker while it stands: %v", err)
	}
	w.clock.advance(2 * time.Minute)
	q, err := w.QuoteCar(ctx, w.ours, home.Lon, home.Lat)
	w.ok(err)
	w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(6)))
	w.clock.advance(5 * time.Minute)
	if isNew, err := w.StickFromCar(ctx, w.ours, Stickers[0]); err != nil || !isNew {
		t.Errorf("a sticker on a ride: %v, %v", isNew, err)
	}
	if list, err := w.Album(ctx, w.ours); err != nil || len(list) != 1 || !list[0].ByCar || list[0].City == "" {
		t.Errorf("album = %+v, %v", list, err)
	}
	w.wantBooksInOrder()
}

// A beautiful place gives a card, as for a van, but the same one only once.
func TestTheCarBringsAPostcard(t *testing.T) {
	w := newWholeWorld(t)
	ctx := t.Context()
	w.gift(w.ours, 50_000*sim.Euro)
	asked := 0
	w.router = straightRoads{asked: &asked}
	w.buysCar(1)
	all, err := w.CarSeen(ctx, w.ours)
	if err != nil || len(all) == 0 {
		t.Fatalf("nothing to see: %v", err)
	}
	home, s := *w.car().At, all[0]
	for i, to := range []routing.LonLat{{Lon: s.Lon, Lat: s.Lat}, home.position(), {Lon: s.Lon, Lat: s.Lat}} {
		q, err := w.QuoteCar(ctx, w.ours, to.Lon, to.Lat)
		w.ok(err)
		if want := i == 0; (len(q.Seen) > 0) != want {
			t.Errorf("trip %d has to see %+v", i, q.Seen)
		}
		w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(2+i)))
		w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()))
		w.events()
	}
	cards, err := w.Postcards(ctx, w.ours)
	if err != nil || len(cards.Cards) == 0 || cards.Cards[0].Driver.Name != "You" || cards.Cards[0].Van.Model != "sparrow" || cards.Cards[0].Words == "" {
		t.Errorf("cards = %+v, %v", cards.Cards, err)
	}
	// It shows the car as it was then, also if it has other colours now.
	w.ok(w.PaintCar(ctx, w.ours, "Flitzer", CarColours{"#102030", "#ffffff"}, sim.CarLook, key(20)))
	cards, err = w.Postcards(ctx, w.ours)
	w.ok(err)
	if got := asText(t, cards.Cards[0].Van); !strings.Contains(got, `"look":{"main":"#1f4e8c","second":"#f3efe5"}`) {
		t.Errorf("the car on the card is %s", got)
	}
}

// The car never shows a market: whoever drives it somewhere sees the same loads as before, on the way, there, and after
// it has stood there for long. That is true for a city in which the company has never been, too.
func TestTheCarShowsNoMarket(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	sees := func() (ids []string) {
		t.Helper()
		list, err := w.Market(ctx, w.ours)
		w.ok(err)
		for _, f := range list {
			if !slices.Contains(ids, f.From) {
				ids = append(ids, f.From)
			}
		}
		slices.Sort(ids)
		return ids
	}
	visits := `SELECT count(*) FROM city_visit`
	before, n := sees(), w.count(visits)
	for i, city := range []string{"kiel", "berlin"} {
		at := w.atlas[city].places[0]
		q, err := w.QuoteCar(ctx, w.ours, at.Lon, at.Lat)
		w.ok(err)
		if q.Why != nil {
			t.Fatalf("it cannot go to %s: %s", city, *q.Why)
		}
		w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(10+i)))
		for range 4 {
			w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now())/2 + time.Second)
			w.events()
			if now := sees(); !slices.Equal(now, before) {
				t.Errorf("on the way to %s, it sees loads in %v and not only in %v", city, now, before)
			}
		}
		w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()) + 12*time.Hour)
		w.events()
		if c := w.car(); c.At == nil || c.At.Name != at.Name {
			t.Fatalf("it is not in %s: %+v", city, c)
		}
		if now := sees(); !slices.Equal(now, before) || w.count(visits) != n {
			t.Errorf("in %s, it sees loads in %v and not only in %v", city, now, before)
		}
	}
}

// A place has a name that tells somebody where it is.
func TestNamesForTheCar(t *testing.T) {
	w, _ := newCarWorld(t)
	customers := 0
	for _, town := range w.atlas {
		for _, p := range town.places {
			if got := w.carNamed(p.position()).Name; p.Kind != sim.Customer && got != p.Name {
				t.Errorf("%s is called %s", p.Name, got)
			} else if p.Kind == sim.Customer {
				if customers++; strings.Contains(got, p.Name) {
					t.Errorf("the place of a customer is called %s", got)
				}
			}
		}
	}
	if customers == 0 {
		t.Error("there is no customer, so this test sees nothing")
	}
	for _, s := range places.AllToSee() {
		if got := w.carNamed(routing.LonLat{Lon: s.Lon, Lat: s.Lat}).Name; got != s.Name {
			t.Errorf("%s is called %s", s.Name, got)
		}
		if got := w.carNamed(routing.LonLat{Lon: s.Lon, Lat: s.Lat + 0.027}).Name; got == s.Name { // 3 km away
			t.Errorf("3 km away from %s, it is called the same", s.Name)
		}
	}
}
