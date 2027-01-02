package game

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// overTheSea makes an island out of Hamburg, and the ferry of Helsinki leads there. All roads to it are forgotten.
func overTheSea(t *testing.T) *world {
	t.Helper()
	w := newWorld(t)
	w.router = sameIsNoRoad{w.router}
	w.atlas["hamburg"].land = "finland"
	w.exec(`DELETE FROM route_cache WHERE (from_city = 'hamburg') <> (to_city = 'hamburg')`)
	return w
}

// sameIsNoRoad answers like the real route planner: from a point to itself, there is no road.
type sameIsNoRoad struct{ next Router }

func (r sameIsNoRoad) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	if routing.Distance(from, to) < 200 {
		return routing.Route{}, routing.ErrNoRoute
	}
	return r.next.Route(ctx, from, to, class)
}

func (w *world) toHamburg(reward sim.Money) Quote {
	w.t.Helper()
	return w.quote(Order{TruckID: 1, FreightID: w.offer("prague", "hamburg", reward, 100*time.Hour, 200*time.Hour)})
}

func TestQuoteOverTheSea(t *testing.T) {
	w := overTheSea(t)
	q := w.toHamburg(4_000 * sim.Euro)
	if len(q.Ferries) != 1 || len(q.Legs) != 1 || q.Legs[0].Sea == nil {
		t.Fatalf("quote = %+v", q)
	}
	f := q.Ferries[0]
	fare := sim.Ferries[0].Fare(sim.Truck.Length(true))
	if f.Ferry != "travemuende-helsinki" || f.From != 0 || *f.Price != fare || q.Costs.Ferry != fare || f.LandsAt-f.LeavesAt != (31*time.Hour/4).Milliseconds() || f.Planned != nil {
		t.Errorf("ferry = %+v, costs %+v", f, q.Costs)
	}
	if at := w.Game.clock.Game(time.UnixMilli(f.LeavesAt)).UTC(); at.Hour() != 2 || at.Minute() != 0 {
		t.Errorf("it leaves at %v", at)
	}
	if want := f.LeavesAt - (90 * time.Minute / 4).Milliseconds() - f.InPortAt; *f.InHandMs != want || want < 0 {
		t.Errorf("in hand: %d, want %d", *f.InHandMs, want)
	}
	if m := f.Missed; m == nil || m.LeavesAt-f.LeavesAt != (6*time.Hour).Milliseconds() || m.ArrivesAt-q.ArrivesAt != (6*time.Hour).Milliseconds() || m.Income != q.Income {
		t.Errorf("missed = %+v", m)
	}
	var kinds []string
	for _, s := range q.Segments {
		kinds = append(kinds, s.Kind)
	}
	if i := slices.Index(kinds, "harbour"); i < 1 || kinds[i+1] != "ferry" || q.Segments[i].Stop == nil || q.Segments[i].Stop.Kind != PortKind || q.Segments[i].DriveFrom != q.Legs[0].Sea.AtMs || q.Segments[i+1].DriveTo != q.Legs[0].Sea.AtMs+1 {
		t.Errorf("stages = %+v", q.Segments)
	}

	// The road is stored with the sea, and the points say where that is.
	var points []routing.Point
	w.scan(&points, `SELECT points FROM route_cache WHERE public_id::text = $1`, q.Legs[0].RouteID)
	parts := routing.OnLand(points)
	if len(parts) != 2 || parts[1][0].Drive.Milliseconds() != q.Legs[0].Sea.AtMs+1 || q.Meters != 1_300_000 && q.Meters != 650_000+shortMeters {
		t.Errorf("%d parts on land, and %d metres", len(parts), q.Meters)
	}
}

func TestTripOverTheSea(t *testing.T) {
	w := overTheSea(t)
	q := w.toHamburg(4_000 * sim.Euro)
	cash := w.cash()
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.openTo("hamburg")}, key(1)))
	trip := w.truck().Trip
	if len(trip.Ferries) != 1 || trip.Ferries[0].LeavesAt != q.Ferries[0].LeavesAt || *trip.Ferries[0].Price != q.Costs.Ferry || trip.Ferries[0].Missed != nil {
		t.Errorf("trip = %+v", trip.Ferries)
	}
	others, err := w.Trucks(t.Context(), w.rival, 1)
	must(t, err)
	if f := others[0].Trip.Ferries; len(f) != 1 || f[0].LeavesAt != q.Ferries[0].LeavesAt || f[0].Price != nil || f[0].InHandMs != nil {
		t.Errorf("a rival sees %+v", f)
	}
	w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()) + time.Minute)
	w.events()
	w.wantIn("hamburg")
	if got := w.cash() - cash; got != q.Profit {
		t.Errorf("the trip brought %d, want %d", got, q.Profit)
	}
	if l := w.lines("trip_costs"); l[0].Parts["ferry"] != -int(q.Costs.Ferry) {
		t.Errorf("the bank says %+v", l[0])
	}
	list, err := w.FinishedTrips(t.Context(), w.ours)
	must(t, err)
	r, err := w.TripReport(t.Context(), w.ours, list[0].ID)
	if must(t, err); len(r.Ferries) != 1 || r.Costs.Ferry != q.Costs.Ferry {
		t.Errorf("report = %+v", r)
	}
	life, err := w.Life(t.Context(), w.ours, 1)
	if must(t, err); len(life.Ferries) != 1 || life.Ferries[0].Ferry != "travemuende-helsinki" || life.Ferries[0].Trips != 1 || life.Ferries[0].FirstAt != q.Ferries[0].LeavesAt {
		t.Errorf("diary = %+v", life.Ferries)
	}
	w.wantBooksInOrder()
}

// openTo returns an offer to a city.
func (w *world) openTo(city string) (id int64) {
	w.t.Helper()
	w.scan(&id, `SELECT id FROM freight WHERE to_city = $1 AND company_id IS NULL ORDER BY id DESC LIMIT 1`, city)
	return id
}

// Who has a breakdown shortly before the ferry leaves misses it, and then knows which one it was.
func TestBreakdownBeforeThePort(t *testing.T) {
	for _, tc := range []struct {
		name   string
		left   time.Duration // in hand, real time
		missed bool
	}{{"with time", 5 * time.Hour, false}, {"just in time", 5 * time.Minute, true}} {
		t.Run(tc.name, func(t *testing.T) {
			w := overTheSea(t)
			w.quiet()
			inHand := ms(*w.toHamburg(4_000 * sim.Euro).Ferries[0].InHandMs)
			w.clock.advance((inHand - tc.left + 6*time.Hour) % (6 * time.Hour)) // there is one every 6 real hours
			q := w.toHamburg(4_000 * sim.Euro)
			before := q.Ferries[0]
			if got := ms(*before.InHandMs); got != tc.left {
				t.Fatalf("%v in hand, want %v", got, tc.left)
			}
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.openTo("hamburg")}, key(1)))
			w.breakDownNow(time.Hour, "flat_tyre")
			w.clock.advance(time.Hour / 2)
			w.events()
			f := w.truck().Trip.Ferries[0]
			if lost := ms(f.InPortAt - before.InPortAt); lost < 10*time.Minute || lost > 4*time.Hour {
				t.Errorf("the breakdown costs %v", lost)
			}
			if !tc.missed && (f.LeavesAt != before.LeavesAt || f.Planned != nil) || tc.missed && (f.LeavesAt != before.Missed.LeavesAt || f.Planned == nil || *f.Planned != before.LeavesAt) {
				t.Errorf("ferry = %+v, before %+v", f, before)
			}
			// The player sees which one it gets with each service truck.
			list, err := w.Messages(t.Context(), w.ours)
			must(t, err)
			if c := list[0].Options; len(c) < 2 || c[0].FerryAt == nil || c[1].FerryAt == nil {
				t.Errorf("choices = %+v", c)
			}
			w.clock.advance(40 * time.Hour)
			w.events()
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

func TestStopAtThePorts(t *testing.T) {
	for _, tc := range []struct {
		name string
		at   string // the stage in which the player stops it
		stop string
		load bool
	}{{"in the port", "harbour", "ferry-travemuende", true}, {"at sea", "ferry", "ferry-vuosaari", true}, {"in the port without a load", "harbour", "ferry-travemuende", false}, {"at sea without a load", "ferry", "ferry-vuosaari", false}} {
		t.Run(tc.name, func(t *testing.T) {
			w := overTheSea(t)
			o := Order{TruckID: 1, To: "hamburg"}
			if tc.load {
				w.toHamburg(4_000 * sim.Euro)
				o = Order{TruckID: 1, FreightID: w.openTo("hamburg")}
			}
			must(t, w.Dispatch(t.Context(), w.ours, o, key(1)))
			s := w.truck().Trip.Segments[slices.IndexFunc(w.truck().Trip.Segments, func(s SegmentView) bool { return s.Kind == tc.at })]
			w.clock.advance(time.UnixMilli(s.StartsAt + (s.EndsAt-s.StartsAt)/2).Sub(w.clock.now()))
			w.events()
			sq, err := w.StopQuote(t.Context(), w.ours, 1)
			must(t, err)
			if !sq.CanStop || sq.Stop == nil || sq.Stop.ID != tc.stop {
				t.Fatalf("quote = %+v", sq)
			}
			choice := stopHere
			if tc.load {
				choice = later
			}
			i := slices.IndexFunc(sq.Choices, func(c StopChoice) bool { return c.ID == choice })
			must(t, w.StopTrip(t.Context(), w.ours, 1, StopOrder{Choice: choice, Stop: sq.Stop.ID, Price: sq.Choices[i].Price}, key(2)))
			w.clock.advance(time.UnixMilli(*sq.StopsAt).Sub(w.clock.now()) + time.Minute)
			w.events()
			k := w.view(1)
			if k.At == nil || k.At.Stop.ID != tc.stop {
				t.Fatalf("the truck stands at %+v", k.At)
			}
			paid := w.count(`SELECT coalesce(max(ferry), 0) FROM trip`) > 0
			if atSea := tc.at == "ferry"; paid != atSea {
				t.Errorf("it has paid for the ferry: %v", paid)
			}
			if !tc.load {
				// From there home again, over the sea if it is on the other side.
				back := w.quote(Order{TruckID: 1, To: "prague"})
				if has := len(back.Ferries) == 1; has != (tc.at == "ferry") {
					t.Errorf("the way home = %+v", back)
				}
				w.fromThePort(tc.at == "ferry")
				return
			}
			// It goes on with the next ferry, and nothing of before changes.
			w.clock.advance(5 * time.Hour)
			w.events()
			on := w.quote(Order{TruckID: 1, GoOn: true})
			must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, GoOn: true}, key(3)))
			w.clock.advance(time.UnixMilli(on.ArrivesAt).Sub(w.clock.now()) + time.Minute)
			w.events()
			w.wantIn("hamburg")
			w.wantBooksInOrder()
		})
	}
}

// A load that somebody gives up goes to a city on the same side.
func TestGiveUpBesideTheSea(t *testing.T) {
	w := overTheSea(t)
	w.toHamburg(4_000 * sim.Euro)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.openTo("hamburg")}, key(1)))
	w.clock.advance(time.Hour)
	w.events()
	sq, err := w.StopQuote(t.Context(), w.ours, 1)
	must(t, err)
	i := slices.IndexFunc(sq.Choices, func(c StopChoice) bool { return c.ID == giveUp })
	if i < 0 || sq.Choices[i].City == nil || w.atlas[*sq.Choices[i].City].land != "" {
		t.Errorf("quote = %+v", sq)
	}
}

func TestDispatcherAndTheSea(t *testing.T) {
	w := overTheSea(t)
	w.earn(20_000 * sim.Euro)
	w.hire(1)
	w.exec(`DELETE FROM game_event WHERE kind = $1`, marketTick)
	w.exec(`DELETE FROM freight`)
	w.toHamburg(5_000 * sim.Euro) // and its road is known now
	w.plans(1, true)
	if k := w.truck(); k.Trip != nil {
		t.Errorf("the dispatcher has sent it over the sea: %+v", k.Trip)
	}
	r := sim.UsualRules
	r.OverSea = true
	must(t, w.SetDispatchRules(t.Context(), w.ours, 1, r))
	w.events()
	if k := w.truck(); k.Trip == nil || len(k.Trip.Ferries) != 1 || !k.Trip.ByDispatcher {
		t.Errorf("with the switch, the truck = %+v", k)
	}
	v, err := w.Dispatcher(t.Context(), w.ours, 1)
	if must(t, err); !v.Rules.OverSea {
		t.Errorf("rules = %+v", v.Rules)
	}
}

// As long as no city behind the sea is open, there is no ferry anywhere.
func TestNoFerryWithoutTheOtherSide(t *testing.T) {
	w := newWorld(t)
	v, err := w.World(t.Context())
	must(t, err)
	if v.Ferries == nil || len(v.Ferries) != 0 {
		t.Errorf("ferries = %+v", v.Ferries)
	}
	if _, err := w.overSea(t.Context(), routing.LonLat{Lon: 10, Lat: 54}, routing.LonLat{Lon: 25, Lat: 60}, "", "finland", routing.Artic40); !errors.Is(err, routing.ErrNoRoute) {
		t.Errorf("a way over the sea: %v", err)
	}
	if n := w.count(`SELECT count(*) FROM route_cache WHERE sea IS NOT NULL`); n != 0 {
		t.Errorf("%d roads over the sea", n)
	}
}

// The cities near a port always have a load over the sea, also for the way home, and the usual market does not change.
func TestLoadsOverTheSea(t *testing.T) {
	w := overTheSea(t)
	others, _ := w.overSeaFrom("prague")
	back, loads := w.overSeaFrom("hamburg")
	if !slices.Equal(others, []string{"hamburg"}) || len(back) < 2 || loads != sim.SeaLoads {
		t.Fatalf("from Prague over the sea: %v, and from Hamburg %v", others, back)
	}
	for city := range w.atlas {
		others, _ := w.overSeaFrom(city)
		for _, other := range others {
			for _, x := range w.waysTo(city, other, w.seaGoods(city)) {
				_, err := w.road(t.Context(), x)
				must(t, err)
			}
		}
	}
	w.exec(`DELETE FROM freight`)
	late, looks, special := 0, 30, map[string]int{}
	for range looks {
		w.passGame(2 * time.Hour)
		var kinds []string
		w.scan(&kinds, `SELECT coalesce(array_agg(DISTINCT CASE WHEN from_city = 'hamburg' THEN 'from' ELSE 'to' END || ' Hamburg: ' || trailer), '{}') FROM freight WHERE over_sea AND trailer <> 'curtain' AND company_id IS NULL AND expires_at > $1`, w.clock.now())
		for _, k := range kinds {
			special[k]++
		}
		for _, city := range []string{"prague", "hamburg"} {
			if n := w.count(`SELECT count(*) FROM freight WHERE over_sea AND trailer = 'curtain' AND from_city = '` + city + `' AND company_id IS NULL AND expires_at > '` + w.clock.now().Format(time.RFC3339Nano) + `'`); n < 1 || n > sim.SeaLoads {
				t.Errorf("%s has %d loads over the sea", city, n)
			}
		}
	}
	if n := w.count(`SELECT count(*) FROM freight f JOIN route_cache r ON r.id = f.road_id WHERE f.over_sea <> (r.sea IS NOT NULL)`); n != 0 {
		t.Errorf("%d loads are wrong about the sea", n)
	}
	// Who takes one in its last minute and misses a ferry is still in time.
	list, err := w.Market(t.Context(), w.ours)
	must(t, err)
	seen := 0
	for _, f := range list {
		if f.Ferry == nil || f.Trailer != nil && *f.Trailer != sim.Curtain {
			continue
		}
		seen++
		q := w.quote(Order{TruckID: 1, FreightID: f.ID})
		if q.Ferries[0].Missed.ArrivesAt+f.ExpiresAt-w.clock.now().UnixMilli() > f.DueAt || q.Ferries[0].Missed.Income != f.Reward {
			late++
		}
		if q.Profit <= 0 {
			t.Errorf("a load over the sea for %d brings %d", f.Reward, q.Profit)
		}
	}
	if seen == 0 || late > 0 {
		t.Errorf("%d loads over the sea, %d of them late after a missed ferry", seen, late)
	}
	// Somebody with a special trailer nearly always finds one, too, and never many.
	t.Log("looks with a load for a special trailer:", special)
	for _, t2 := range sim.Trailers[1:] {
		if n := special["to Hamburg: "+string(t2.Kind)]; n < looks*3/4 {
			t.Errorf("only %d of %d times, somebody sends a %s to Hamburg", n, looks, t2.Kind)
		}
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE over_sea AND trailer <> 'curtain' AND company_id IS NULL AND expires_at > '` + w.clock.now().Format(time.RFC3339Nano) + `'`); n > 2*len(sim.Trailers) {
		t.Errorf("%d special loads wait on both sides", n)
	}
}

// The small car goes on board, too. It can turn round until the ferry leaves, and then only on the other side.
func TestTheCarOverTheSea(t *testing.T) {
	for _, tc := range []struct {
		at   string // the stage in which it turns round
		want error
	}{{"", nil}, {"drive", nil}, {"harbour", nil}, {"ferry", ErrCarAtSea}} {
		t.Run(tc.at, func(t *testing.T) {
			w, _ := newCarWorld(t)
			w.atlas["hamburg"].land = "finland"
			w.buysCar(1)
			home, there, cash := *w.car().At, w.atlas["hamburg"], w.cash()
			q, err := w.QuoteCar(t.Context(), w.ours, there.lon, there.lat)
			w.ok(err)
			fare := sim.Ferries[0].Fare(sim.CarLength)
			if len(q.Ferries) != 1 || q.Cost.Ferry != fare || q.Cost.Sum != q.Cost.Fuel+q.Cost.Wear+fare || *q.Ferries[0].Price != fare {
				t.Fatalf("quote = %+v", q)
			}
			w.ok(w.DriveCar(t.Context(), w.ours, q.ID, q.Cost.Sum, key(2)))
			trip := w.car().Trip
			if len(trip.Ferries) != 1 || trip.Ferries[0].LeavesAt != q.Ferries[0].LeavesAt {
				t.Errorf("trip = %+v", trip)
			}
			if tc.at == "" {
				w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()) + time.Second)
				w.events()
				if c := w.car(); c.At == nil || asTheCrowFlies(c.At.position(), routing.LonLat{Lon: there.lon, Lat: there.lat}) > 1_000 || w.cash() != cash-q.Cost.Sum {
					t.Errorf("the car = %+v", c)
				}
				w.wantBooksInOrder()
				return
			}
			s := q.Segments[slices.IndexFunc(q.Segments, func(s SegmentView) bool { return s.Kind == tc.at })]
			w.clock.advance(time.UnixMilli(s.StartsAt + (s.EndsAt-s.StartsAt)/2).Sub(w.clock.now()))
			if err := w.TurnCar(t.Context(), w.ours, key(3)); !errors.Is(err, tc.want) {
				t.Fatalf("turning round: %v, want %v", err, tc.want)
			}
			if tc.want != nil {
				return
			}
			back := w.car().Trip
			if len(back.Ferries) != 0 || !back.IsBack {
				t.Errorf("the way back = %+v", back)
			}
			w.clock.advance(time.UnixMilli(back.ArrivesAt).Sub(w.clock.now()))
			w.events()
			if c := w.car(); c.At == nil || *c.At != home || w.cash() <= cash-q.Cost.Sum && tc.at == "drive" {
				t.Errorf("the car = %+v, and it has cost %d", c, cash-w.cash())
			}
			w.wantBooksInOrder()
		})
	}
}

// realShips is a route planner that finds no way out of a port but by a real ship, over the sea and back.
type realShips struct{ fakeRouter }

func (r realShips) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	found, err := r.fakeRouter.Route(ctx, from, to, class)
	for _, p := range sim.Ferries[0].Ports {
		found.HasFerry = found.HasFerry || from == portAt(p) || to == portAt(p)
	}
	return found, err
}

// In the real map, a port was right at the line of the ferry, and a truck went back to Travemünde first: 2,430 km.
func TestNoWayOutOfAPortByAShip(t *testing.T) {
	w := overTheSea(t)
	from, to := w.atlas["hamburg"].places[0].position(), w.atlas["prague"].places[0].position()
	w.halves.Clear()
	if _, err := w.overSea(t.Context(), from, to, w.atlas["hamburg"].land, w.atlas["prague"].land, routing.Artic40); err != nil {
		t.Errorf("a way over the sea: %v", err)
	}
	w.halves.Clear()
	w.router = realShips{fakeRouter{drive: drive}}
	if _, err := w.overSea(t.Context(), from, to, w.atlas["hamburg"].land, w.atlas["prague"].land, routing.Artic40); !errors.Is(err, routing.ErrNoRoute) {
		t.Errorf("a way with a real ship in it: %v, want ErrNoRoute", err)
	}
}

// fromThePort lets the empty truck of TestStopAtThePorts go on from the port where it stands: over the sea from this side,
// or home again from the other one.
func (w *world) fromThePort(isOver bool) {
	w.t.Helper()
	port, goal, near := sim.Ferries[0].Ports[0].ID, "hamburg", "prague"
	if isOver {
		port, goal, near = sim.Ferries[0].Ports[1].ID, "prague", "hamburg"
	}
	if q := w.quote(Order{TruckID: 1, To: near}); len(q.Ferries) != 0 || q.Meters <= 0 {
		w.t.Errorf("from the port to the city on the same side: %+v", q)
	}
	q := w.quote(Order{TruckID: 1, To: goal})
	if len(q.Ferries) != 1 || q.Costs.Ferry == 0 || len(q.Legs) != 1 || q.Legs[0].Sea == nil || q.Ferries[0].InPortAt-q.DepartsAt > time.Minute.Milliseconds() {
		w.t.Fatalf("over the sea from the port: %+v", q)
	}
	must(w.t, w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, To: goal}, key(10)))
	// The next step begins where it lands, and goes back over the sea.
	load := w.offer(goal, near, 4_000*sim.Euro, 100*time.Hour, 200*time.Hour)
	w.book(load, key(11))
	w.clock.advance(time.UnixMilli(q.Ferries[0].InPortAt+q.Ferries[0].LeavesAt).Sub(time.UnixMilli(0))/2 - w.clock.now().Sub(time.UnixMilli(0)))
	w.events()
	if sq, err := w.StopQuote(w.t.Context(), w.ours, 1); err != nil || !sq.CanStop || sq.Stop == nil || sq.Stop.ID != port {
		w.t.Errorf("it cannot stop in the port again: %+v, %v", sq, err)
	}
	w.arrive()
	if k := w.truck(); k.Trip == nil || k.Trip.To != near || len(k.Trip.Ferries) != 1 {
		w.t.Fatalf("the next step = %+v", k.Trip)
	}
	w.arrive()
	w.wantIn(near)
	if n := w.count(`SELECT count(*) FROM trip WHERE state = 'done' AND ferry > 0`); n < 2 {
		w.t.Errorf("it has paid for %d ferries", n)
	}
	w.wantBooksInOrder()
}

// The small car can stand in a port, go on board from there, and land where somebody wants to stay in the port.
func TestTheCarInThePorts(t *testing.T) {
	w := newFinland(t)
	w.ours = w.found("Ours", "luebeck")
	w.quiet()
	w.gift(w.ours, 50_000*sim.Euro)
	w.router = sameIsNoRoad{straightRoads{asked: new(int)}}
	w.buysCar(1)
	f := sim.Ferries[0]
	here, there := f.Ports[0], f.Ports[1]
	goTo := func(k int, lon, lat float64, ferries int) {
		t.Helper()
		q, err := w.QuoteCar(t.Context(), w.ours, lon, lat)
		w.ok(err)
		if q.Why != nil || len(q.Ferries) != ferries || q.Cost.Ferry != f.Fare(sim.CarLength)*sim.Money(ferries) {
			t.Fatalf("quote to %v, %v = %+v", lon, lat, q)
		}
		w.ok(w.DriveCar(t.Context(), w.ours, q.ID, q.Cost.Sum, key(k)))
		w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()) + time.Second)
		w.events()
		if c := w.car(); c.At == nil || asTheCrowFlies(c.At.position(), routing.LonLat{Lon: lon, Lat: lat}) > 100 {
			t.Fatalf("the car = %+v", c)
		}
	}
	goTo(2, here.Lon, here.Lat, 0)
	goTo(3, there.Lon, there.Lat, 1)
	goTo(4, here.Lon, here.Lat, 1)
	goTo(5, w.atlas["helsinki"].lon, w.atlas["helsinki"].lat, 1)
	w.wantBooksInOrder()
}

// knowSeaRoads does the same as knowRoads for the ways over the sea that the plan wants.
func (w *world) knowSeaRoads() (n int) {
	w.t.Helper()
	var from, to []string
	for _, r := range w.plan().missing() {
		if w.atlas[w.atlas.cityOf(r.from)].land != w.atlas[w.atlas.cityOf(r.to)].land {
			from, to = append(from, r.from), append(to, r.to)
		}
	}
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points, sea)
		SELECT a.city_id, b.city_id, a.id, b.id, 'artic40', 650000, $3::bigint, '[]', jsonb_build_object('ferry', $4::text, 'from', CASE WHEN c.country = 'FI' THEN 1 ELSE 0 END, 'atMs', $3::bigint / 2)
		FROM unnest($1::text[], $2::text[]) x (a, b) JOIN place a ON a.id = x.a JOIN place b ON b.id = x.b JOIN city c ON c.id = a.city_id`, from, to, drive.Milliseconds(), sim.Ferries[0].ID)
	return len(from)
}
