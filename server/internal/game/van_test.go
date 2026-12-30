package game

import (
	"context"
	"errors"
	"fmt"
	"math/rand/v2"
	"reflect"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// offersFor returns the offers for a type of vehicle, without the training trip and
// without those that need a special trailer.
func offersFor(v sim.VehicleType, offers []Freight) (list []Freight) {
	for _, f := range offers {
		if f.Vehicle == v.ID && !f.Training && (f.Trailer == nil || *f.Trailer == sim.Curtain) {
			list = append(list, f)
		}
	}
	return list
}

// In a van world, van 2 of our company and van 4 of the rival both stand in
// Prague, and all roads for vans are 14 km long.
const (
	van, rivalVan = 2, 4
	vanDrive      = 30 * time.Minute
	vanTrip       = (vanDrive + 40*time.Minute) / 4 // real time at 4x, with loading and unloading
	kladno        = "prague-kladno"
	ricany        = "prague-ricany"
)

func newVanWorld(t *testing.T) *world {
	t.Helper()
	return withVans(newSmallEarth(t))
}

// newWholeVanWorld is the same with all cities.
func newWholeVanWorld(t *testing.T) *world {
	t.Helper()
	return withVans(newEarth(t))
}

func withVans(w *world) *world {
	w.t.Helper()
	w.knowRoads()
	w.knowVanRoads()
	w.ours, w.rival = w.found("Ours", "prague"), w.found("Rival", "prague")
	return w
}

func (w *world) knowVanRoads() {
	w.t.Helper()
	w.exec(`INSERT INTO route_cache (from_city, to_city, from_place, to_place, vehicle_class, meters, drive_ms, points)
		SELECT a.city_id, b.city_id, a.id, b.id, 'van35', $1, $2, '[]' FROM place a, place b WHERE a.id <> b.id AND a.city_id = b.city_id ON CONFLICT DO NOTHING`,
		shortMeters, vanDrive.Milliseconds())
}

func (w *world) vehicle(id int64) TruckView {
	w.t.Helper()
	list, err := w.Trucks(w.t.Context(), w.ours, id)
	if err != nil || len(list) != 1 {
		w.t.Fatalf("vehicles = %+v, %v", list, err)
	}
	return list[0]
}

func (w *world) errands(company int64) []Freight {
	w.t.Helper()
	offers, err := w.Market(w.t.Context(), company)
	if err != nil {
		w.t.Fatal(err)
	}
	return offersFor(sim.Van, offers)
}

// errand puts a small load on the market, with a fixed pay.
func (w *world) errand(from, to string, reward sim.Money, openFor, dueIn time.Duration) int64 {
	w.t.Helper()
	id := w.offerAt(from, to, reward, openFor, dueIn)
	w.exec(`UPDATE freight SET vehicle = 'van', handling_ms = $2, cargo = 'bread', tonnes = 0.35, meters = $3 WHERE id = $1`, id, sim.Van.Handling.Milliseconds(), shortMeters)
	return id
}

// wantErrandAt checks that a load waits at a place, for as long as the market
// needs to bring another one.
func (w *world) wantErrandAt(place string) {
	w.t.Helper()
	if n := w.count(fmt.Sprintf(`SELECT count(*) FROM freight WHERE from_place = '%s' AND vehicle = 'van' AND company_id IS NULL AND expires_at > '%s'`,
		place, w.clock.now().Add(marketInterval/4).Format(time.RFC3339Nano))); n == 0 {
		w.t.Errorf("no small load waits at %s", place)
	}
}

func TestNewCompanyGetsATruckAndAVan(t *testing.T) {
	w := newEarth(t)
	w.knowRoads()
	w.knowVanRoads()
	var told []int64
	w.OnTruckChange = func(id int64) { told = append(told, id) }
	for i, c := range StartCities {
		company := w.found("Company in "+c.Name, c.ID)
		all, err := w.Trucks(t.Context(), company, int64(2*i+1), int64(2*i+2))
		if err != nil || len(all) != 2 {
			t.Fatalf("vehicles = %+v, %v", all, err)
		}
		for n, want := range []struct{ kind, name string }{{"truck", "Božena"}, {"van", "Flea"}} {
			k := all[n]
			if k.Type != want.kind || k.Name != want.name || k.Number != n+1 || k.CompanyID != company || k.CityID == nil || *k.CityID != c.ID {
				t.Errorf("%s: vehicle %+v, want the %s %s", c.Name, k, want.kind, want.name)
			}
		}
		w.wantErrandAt(*all[1].PlaceID)
		if len(told) != 2*i+2 {
			t.Errorf("the players heard about %v", told)
		}
	}
}

func TestVanDeliversAsQuoted(t *testing.T) {
	w := newVanWorld(t)
	truck, visits := w.truck(), w.notebook(w.ours)
	order := Order{TruckID: van, FreightID: w.errand(kladno, ricany, 60*sim.Euro, 10*time.Hour, 24*time.Hour)}
	q := w.quote(order)
	costs := sim.TripCosts{Fuel: 420, Wages: 2333, Upkeep: 84} // 28 km and 100 minutes, without toll
	if len(q.Legs) != 2 || q.Legs[0].Loaded || !q.Legs[1].Loaded || q.From != "prague" || q.To != "prague" || q.Meters != 2*shortMeters ||
		stagesOf(q.Segments) != "drive load drive unload" || q.Income != 60*sim.Euro || q.Costs != costs || q.Profit != q.Income-costs.Total() {
		t.Fatalf("quote = %+v, want costs of %+v", q, costs)
	}
	if took := time.Duration(q.ArrivesAt-q.DepartsAt) * time.Millisecond; took != vanTrip+vanDrive/4 {
		t.Errorf("it takes %v, want %v", took, vanTrip+vanDrive/4)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Errorf("repeating the request must succeed: %v", err)
	}
	k := w.vehicle(van)
	if k.Trip == nil || *k.Trip.Tonnes != 0.35 || *k.Trip.Cargo != "bread" || !reflect.DeepEqual(k.Trip.Legs, q.Legs) || !reflect.DeepEqual(k.Trip.Segments, q.Segments) {
		t.Fatalf("van = %+v, quoted %+v", k, q)
	}
	w.wantErrandAt(ricany) // already on the way
	if after := w.truck(); !reflect.DeepEqual(after, truck) {
		t.Errorf("truck = %+v, was %+v", after, truck)
	}

	w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()))
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if k := w.vehicle(van); k.Trip != nil || *k.CityID != "prague" || *k.PlaceID != ricany {
		t.Errorf("van = %+v, want it in the town", k)
	}
	if got := w.cash(); got != sim.StartCapital+q.Profit {
		t.Errorf("balance %d, want %d as quoted", got, sim.StartCapital+q.Profit)
	}
	r := w.report(1)
	if r.TruckNumber != 2 || r.TruckType != "van" || r.TruckName != "Flea" || *r.Tonnes != 0.35 || r.Profit != q.Profit || r.Costs != q.Costs || r.From != "prague" || r.To != "prague" || r.Late {
		t.Errorf("report = %+v", r)
	}
	if after := w.notebook(w.ours); !reflect.DeepEqual(after, visits) {
		t.Errorf("notebook = %+v, was %+v: the van never left the city", after, visits)
	}
	w.wantErrandAt(ricany)
}

func TestVanDeliversLate(t *testing.T) {
	w := newVanWorld(t)
	order := Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 100*sim.Euro, 2*time.Hour, 10*time.Minute)} // needs 70 minutes
	if q := w.quote(order); q.Penalty != 5*sim.Euro || q.Income != 95*sim.Euro {
		t.Errorf("quote = %+v, want one started hour of penalty", q)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	w.clock.advance(vanTrip)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if r := w.report(1); !r.Late || r.Penalty != 5*sim.Euro || r.LateBy != time.Hour.Milliseconds() {
		t.Errorf("report = %+v, want it late by an hour", r)
	}
}

func TestLoadsAreForOneType(t *testing.T) {
	w := newVanWorld(t)
	small, big := w.errand(kladno, ricany, 60*sim.Euro, day, 2*day), w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)
	for _, o := range []Order{{TruckID: 1, FreightID: small}, {TruckID: van, FreightID: big}} {
		if _, err := w.Quote(t.Context(), w.ours, o); !errors.Is(err, ErrWrongType) {
			t.Errorf("quote for %+v: %v, want ErrWrongType", o, err)
		}
		if err := w.Dispatch(t.Context(), w.ours, o, keyA); !errors.Is(err, ErrWrongType) {
			t.Errorf("dispatch of %+v: %v, want ErrWrongType", o, err)
		}
		if err := w.Book(t.Context(), w.ours, o.TruckID, o.FreightID, keyA); !errors.Is(err, ErrWrongType) {
			t.Errorf("booking of %+v: %v, want ErrWrongType", o, err)
		}
		if !w.onMarket(o.FreightID) {
			t.Error("the load must stay on the market")
		}
	}
	offers, err := w.Market(t.Context(), w.ours)
	if err != nil {
		t.Fatal(err)
	}
	for _, f := range slices.Concat(offersFor(sim.Truck, offers), offersFor(sim.Van, offers)) {
		c := sim.CargoByID(f.Cargo)
		isSmall := slices.ContainsFunc(sim.SmallCargoes, func(s sim.Cargo) bool { return s.ID == c.ID })
		if f.Vehicle != "truck" && f.Vehicle != "van" || (f.Vehicle == "van") != isSmall || (f.From == f.To) != isSmall || f.RouteID == nil {
			t.Errorf("offer %+v is not clearly for one type", f)
		}
	}
}

func TestVanTakesANextLoad(t *testing.T) {
	w := newVanWorld(t)
	first := Order{TruckID: van, FreightID: w.errand(w.main("prague"), kladno, 60*sim.Euro, day, 2*day)}
	if err := w.Dispatch(t.Context(), w.ours, first, keyA); err != nil {
		t.Fatal(err)
	}
	second := w.errand(kladno, ricany, 70*sim.Euro, day, 2*day)
	q := w.quote(Order{TruckID: van, FreightID: second, Next: true})
	if err := w.Book(t.Context(), w.ours, van, second, keyB); err != nil {
		t.Fatal(err)
	}
	n := w.vehicle(van).Next
	if n == nil || n.Costs != q.Costs || n.Profit != q.Profit || n.ArrivesAt != q.ArrivesAt || n.Tonnes != 0.35 || time.Duration(n.ArrivesAt-n.DepartsAt)*time.Millisecond != vanTrip {
		t.Errorf("next = %+v, quoted %+v", n, q)
	}
	w.wantErrandAt(kladno) // for the others
	w.router = nil         // the arrival must not need it
	w.clock.advance(vanTrip)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if k := w.vehicle(van); k.Trip == nil || k.Trip.ArrivesAt != q.ArrivesAt || !reflect.DeepEqual(k.Trip.Segments, q.Segments) {
		t.Errorf("van = %+v, quoted %+v", k, q)
	}
	w.wantErrandAt(ricany)

	// Cancelling works too, and the load is open for others again.
	third := w.errand(ricany, kladno, 70*sim.Euro, day, 2*day)
	if err := w.Book(t.Context(), w.ours, van, third, "00000000-0000-4000-8000-00000000000c"); err != nil {
		t.Fatal(err)
	}
	if err := w.giveBack(w.ours, van); err != nil || !w.onMarket(third) || w.vehicle(van).Next != nil {
		t.Errorf("cancel: %v", err)
	}
	if err := w.Dispatch(t.Context(), w.rival, Order{TruckID: rivalVan, FreightID: third}, "00000000-0000-4000-8000-00000000000d"); err != nil {
		t.Errorf("a rival cannot take it: %v", err)
	}
}

// The server is down from the middle of a trip until long after the next one.
func TestDowntimeAcrossTripsOfTheVan(t *testing.T) {
	w := newVanWorld(t)
	first := Order{TruckID: van, FreightID: w.errand(w.main("prague"), kladno, 60*sim.Euro, day, 2*day)}
	profit := w.quote(first).Profit
	if err := w.Dispatch(t.Context(), w.ours, first, keyA); err != nil {
		t.Fatal(err)
	}
	second := w.errand(kladno, ricany, 70*sim.Euro, day, 2*day)
	q := w.quote(Order{TruckID: van, FreightID: second, Next: true})
	if err := w.Book(t.Context(), w.ours, van, second, keyB); err != nil {
		t.Fatal(err)
	}
	w.clock.advance(10 * day)
	w.start(w.db)
	w.router = nil
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if k := w.vehicle(van); k.PlaceID == nil || *k.PlaceID != ricany || w.cash() != sim.StartCapital+profit+q.Profit {
		t.Errorf("van = %+v and balance %d, want both trips paid as quoted", k, w.cash())
	}
	if trips := w.finished(); len(trips) != 2 || trips[0].ArrivedAt != q.ArrivesAt || trips[1].ArrivedAt != q.DepartsAt || trips[0].Late {
		t.Errorf("trips = %+v, quoted %+v", trips, q)
	}
	w.wantErrandAt(ricany)
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events failed", n)
	}
}

// vanRouter knows different roads for vans.
type vanRouter struct{ fakeRouter }

func (r vanRouter) Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error) {
	found, err := r.fakeRouter.Route(ctx, from, to, class)
	if class == routing.Van35 {
		found.Drive /= 2
	}
	return found, err
}

func TestVanDrivesEmptyAndSeesOtherCities(t *testing.T) {
	w := newVanWorld(t)
	w.router = vanRouter{fakeRouter{drive: 8 * time.Hour}}
	w.exec(`DELETE FROM route_cache WHERE to_city = 'kiel' AND from_city <> 'kiel'`)
	q := w.quote(Order{TruckID: van, To: "kiel"})
	if len(q.Legs) != 1 || *q.Legs[0].ToPlace != w.main("kiel") || time.Duration(q.Segments[0].DriveTo)*time.Millisecond != 4*time.Hour || q.Costs.Tolls != 0 || q.Income != 0 {
		t.Errorf("quote = %+v, want the van's own road without toll", q)
	}
	if truck := w.quote(Order{TruckID: 1, To: "kiel"}); truck.Legs[0].RouteID == q.Legs[0].RouteID || truck.Costs.Total() < 2*q.Costs.Total() {
		t.Errorf("the truck has the quote %+v, the van %+v", truck, q)
	}
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: van, To: "prague"}); !errors.Is(err, ErrSameCity) {
		t.Errorf("an empty trip within the city: %v, want ErrSameCity", err)
	}

	// The same rule as for a truck: the city is visible as soon as the van is on
	// its way, and the visit goes into the notebook.
	w.process(0)
	w.wantSees(w.ours, "prague")
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: van, To: "kiel"}, keyA); err != nil {
		t.Fatal(err)
	}
	w.wantSees(w.ours, "kiel", "prague") // the truck is still in Prague
	w.wantSees(w.rival, "prague")
	w.wantErrandAt(w.main("kiel"))
	w.clock.advance(time.Hour)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	if n := w.notebook(w.ours)[0]; n.City != "kiel" || n.Visits != 1 || n.LoadsTo != w.open("kiel") {
		t.Errorf("notes = %+v, want the %d loads for trucks in Kiel", n, w.open("kiel"))
	}
	w.exec(`DELETE FROM trailer WHERE truck_id = 1`)
	w.exec(`DELETE FROM truck WHERE id = 1`)
	w.wantSees(w.ours, "kiel")
}

// A van that drives around for a day always finds a load where it stands, also
// when nobody ticks the market in between and rivals take what they can.
func TestALoadAlwaysWaitsWhereAVanStands(t *testing.T) {
	w := newVanWorld(t)
	w.process(0)
	key := 0
	take := func(company, vehicle int64, id int64) {
		t.Helper()
		key++
		if err := w.Dispatch(t.Context(), company, Order{TruckID: vehicle, FreightID: id}, fmt.Sprintf("00000000-0000-4000-8000-%012d", key)); err != nil {
			t.Fatal(err)
		}
	}
	for range 12 {
		at := *w.vehicle(van).PlaceID
		w.wantErrandAt(at)
		// The rival takes everything that starts there, one load at a time.
		for range 2 {
			w.exec(`UPDATE truck SET city_id = 'prague', place_id = $1 WHERE id = $2`, at, rivalVan)
			w.exec(`UPDATE trip SET state = 'done' WHERE truck_id = $1`, rivalVan)
			i := slices.IndexFunc(w.errands(w.rival), func(f Freight) bool { return f.FromPlace == at })
			if i < 0 {
				t.Fatalf("nothing waits at %s", at)
			}
			take(w.rival, rivalVan, w.errands(w.rival)[i].ID)
			w.wantErrandAt(at)
		}
		offers := w.errands(w.ours)
		best := offers[slices.IndexFunc(offers, func(f Freight) bool { return f.FromPlace == at })]
		take(w.ours, van, best.ID)
		w.wantErrandAt(best.ToPlace)
		w.clock.advance(time.UnixMilli(w.vehicle(van).Trip.ArrivesAt).Sub(w.clock.now()))
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		if n := len(w.errands(w.ours)); n < sim.Errands || n > 12 {
			t.Fatalf("%d small loads in Prague, want about %d", n, sim.Errands)
		}
	}
	if n := w.count(`SELECT count(*) FROM freight WHERE vehicle = 'van' AND from_city <> 'prague' AND company_id IS NOT NULL`); n != 0 {
		t.Errorf("%d loads were taken elsewhere", n)
	}

	// And after a long time without a server.
	w.clock.advance(30 * day)
	w.start(w.db)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantErrandAt(*w.vehicle(van).PlaceID)
}

// Two rivals want the only small load at the same time.
func TestTwoVansWantTheLastErrand(t *testing.T) {
	w := newVanWorld(t)
	w.quiet()
	last := w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)
	var wg sync.WaitGroup
	errs := make([]error, 2)
	wg.Go(func() { errs[0] = w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: last}, keyA) })
	wg.Go(func() { errs[1] = w.Dispatch(t.Context(), w.rival, Order{TruckID: rivalVan, FreightID: last}, keyB) })
	wg.Wait()
	if (errs[0] == nil) == (errs[1] == nil) || !errors.Is(errors.Join(errs...), ErrFreightGone) {
		t.Errorf("errors = %v, want one success and one ErrFreightGone", errs)
	}
	w.wantErrandAt(w.main("prague")) // for the loser
	w.wantErrandAt(ricany)           // for the winner
}

// Two vans leave at the same time for the same place, or for each other's.
func TestVansCrossEachOther(t *testing.T) {
	w := newVanWorld(t)
	w.quiet()
	w.parkAt(rivalVan, kladno)
	first := Order{TruckID: van, FreightID: w.errand(w.main("prague"), kladno, 60*sim.Euro, day, 2*day)}
	second := Order{TruckID: rivalVan, FreightID: w.errand(kladno, w.main("prague"), 60*sim.Euro, day, 2*day)}
	if err := w.during(func(tx pgx.Tx) error {
		p, err := w.prepare(t.Context(), w.ours, first)
		if err != nil {
			return err
		}
		return w.Game.start(t.Context(), tx, w.ours, first, p, keyA)
	}, func() error { return w.Dispatch(t.Context(), w.rival, second, keyB) }); err != nil {
		t.Fatal(err)
	}
	w.wantErrandAt(kladno)
	w.wantErrandAt(w.main("prague"))
}

func TestErrandsDoNotNeedTheRoutingEngine(t *testing.T) {
	w := newVanWorld(t)
	w.router = mapRouter{routing.ErrUnavailable}
	w.clock.advance(10 * day)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	offers := w.errands(w.ours)
	if len(offers) < sim.Errands {
		t.Fatalf("offers = %+v, want %d", offers, sim.Errands)
	}
	i := slices.IndexFunc(offers, func(f Freight) bool { return f.FromPlace == *w.vehicle(van).PlaceID })
	if i < 0 {
		t.Fatal("nothing waits at the place of the van")
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: offers[i].ID}, keyA); err != nil {
		t.Errorf("a load on a known road: %v", err)
	}
}

// The company is founded while the routing engine is down. The van gets its
// first load as soon as one road is known.
func TestVanWaitsForTheRoutingEngine(t *testing.T) {
	w := newRegion(t)
	w.router = mapRouter{routing.ErrUnavailable}
	w.ours = w.found("Early Bird", "dresden")
	if n := len(w.errands(w.ours)); n != 0 {
		t.Errorf("%d loads without roads", n)
	}
	w.router = mapRouter{}
	plan := w.plan()
	for steps := 0; len(w.errands(w.ours)) == 0; steps++ {
		if _, err := plan.step(t.Context()); err != nil || steps > 2*len(StartCities) {
			t.Fatalf("no load after %d roads, %v", steps, err)
		}
	}
	w.wantErrandAt(w.main("dresden"))
	w.work(plan)
	if n := len(w.errands(w.ours)); n < sim.Errands {
		t.Errorf("%d small loads, want %d", n, sim.Errands)
	}
}

// Small loads need roads that suit them: neither very short ones, nor those
// that take too long. If there is no other, the best one has to do.
func TestErrandsAreNearButNotTooNear(t *testing.T) {
	w := newVanWorld(t)
	w.quiet()
	home := w.main("prague")
	w.exec(`UPDATE route_cache SET drive_ms = $1 WHERE vehicle_class = 'van35' AND from_place = $2`, time.Minute.Milliseconds(), home)
	w.exec(`UPDATE route_cache SET drive_ms = $1 WHERE vehicle_class = 'van35' AND from_place = $2`, (3 * time.Hour).Milliseconds(), kladno)
	w.exec(`UPDATE route_cache SET drive_ms = $1 WHERE vehicle_class = 'van35' AND from_place = $2 AND to_place = $3`, (10 * time.Minute).Milliseconds(), home, ricany)
	for range 20 {
		w.exec(`DELETE FROM freight WHERE vehicle = 'van'`)
		if _, err := w.stockErrands(t.Context(), "prague"); err != nil {
			t.Fatal(err)
		}
		offers := w.errands(w.ours)
		if len(offers) != sim.Errands+1 {
			t.Fatalf("offers = %+v, want %d and one where the van stands", offers, sim.Errands)
		}
		roads := map[string]bool{}
		for _, f := range offers {
			if f.FromPlace == kladno || f.FromPlace == home && f.ToPlace != ricany {
				t.Errorf("%+v is on a road that does not suit", f)
			}
			roads[f.FromPlace+f.ToPlace] = true
		}
		if len(roads) != len(offers) {
			t.Errorf("%d loads on %d roads, want each on its own", len(offers), len(roads))
		}
	}
}

// Everybody sees the small loads of a city with a truck or a van there. They
// must be the same whatever the character of the city is.
func TestErrandsTellNothingAboutTheCharacter(t *testing.T) {
	w := newWholeVanWorld(t)
	invent := func() string {
		t.Helper()
		w.quiet()
		w.rng = rand.New(rand.NewPCG(1, 2))
		for _, c := range StartCities {
			if _, err := w.stockErrands(t.Context(), c.ID); err != nil {
				t.Fatal(err)
			}
		}
		rows, err := w.db.Query(t.Context(), `SELECT concat_ws(' ', from_place, to_place, cargo, tonnes, reward, meters, expires_at, due_at) FROM freight ORDER BY id`)
		if err != nil {
			t.Fatal(err)
		}
		all, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		return strings.Join(all, "\n")
	}
	before := invent()
	if n := strings.Count(before, "\n") + 1; n < sim.Errands*len(StartCities) {
		t.Fatalf("only %d loads:\n%s", n, before)
	}
	w.exec(`UPDATE city_character SET loads = 9 - loads, pay = 2 - pay, sends = '{steel}', needs = '{timber}'`)
	if after := invent(); after != before {
		t.Errorf("other characters lead to other small loads:\n%s\n\n%s", before, after)
	}
}

// Small loads neither count as loads for trucks nor get into the notebook.
func TestErrandsDoNotTouchTheTruckMarket(t *testing.T) {
	w := newWholeVanWorld(t)
	w.exec(`DELETE FROM freight WHERE vehicle = 'truck'`)
	w.process(0)
	w.wantFullMarkets()
	if n := len(w.errands(w.ours)); n < sim.Errands || n > sim.Errands+1 {
		t.Errorf("%d small loads, want %d", n, sim.Errands)
	}
	w.quiet()
	for i := range 4 {
		w.errand(kladno, ricany, sim.Money(5_000+i), 5*day, 6*day)
	}
	last := w.offer("prague", "kiel", 900*sim.Euro, day, 5*day)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: last}, keyA); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d loads for trucks, want a new one, because the small ones do not help", n)
	}
	company := w.found("Newcomer", "prague")
	if n := w.notebook(company)[0]; n.LoadsTo != w.open("prague") || *n.BestPay > 400 { // small loads and the training trip pay much more per km
		t.Errorf("notes = %+v, want only the %d loads for trucks", n, w.open("prague"))
	}
}

// The roads for vans come after those that the truck markets need. A restart
// does not ask for them again.
func TestVanRoadsAreLearned(t *testing.T) {
	w := newEarth(t)
	w.knowRoads()
	var asked []routing.LonLat
	w.router = countingRouter{mu: new(sync.Mutex), asked: &asked}
	w.learn()
	want := 0
	for _, c := range StartCities {
		n := len(w.atlas[c.ID].placesFor(sim.Van))
		want += n * (n - 1)
		if n < 6 || len(w.vanWays(c.ID)) != n*(n-1) || w.vanWays(c.ID)[0].from != w.main(c.ID) {
			t.Errorf("%s has %d places and %d ways for vans", c.Name, n, len(w.vanWays(c.ID)))
		}
	}
	want += 2 * len(places.Sights()) // there and back
	if n := w.count(`SELECT count(*) FROM route_cache WHERE vehicle_class = 'van35'`); n != want || w.count(`SELECT count(DISTINCT (from_place, to_place)) FROM route_cache WHERE vehicle_class = 'van35'`) != want {
		t.Errorf("%d roads for vans, want %d", n, want)
	}
	before := len(asked)
	w.start(w.db)
	w.router = countingRouter{mu: new(sync.Mutex), asked: &asked}
	w.learn()
	if len(asked) != before {
		t.Errorf("a restart asked for %d roads again", (len(asked)-before)/2)
	}
}

func TestVanSurvivesARestart(t *testing.T) {
	w := newVanWorld(t)
	order := Order{TruckID: van, FreightID: w.errand(w.main("prague"), ricany, 60*sim.Euro, day, 2*day)}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	before := w.vehicle(van)
	w.start(w.db)
	if after := w.vehicle(van); !reflect.DeepEqual(after, before) {
		t.Errorf("van = %+v after a restart, was %+v", after, before)
	}
	if n := w.count(`SELECT count(*) FROM truck WHERE type = 'van'`); n != 2 {
		t.Errorf("%d vans after a restart, want 2", n)
	}
}
