package game

import (
	"errors"
	"fmt"
	"math"
	"reflect"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

const keyC = "00000000-0000-4000-8000-00000000000c"

func (w *world) move(city string) (was TruckMove) {
	w.t.Helper()
	return w.moveTo(city, "")
}

func (w *world) moveTo(city, place string) (was TruckMove) {
	w.t.Helper()
	if err := w.MoveTruck(w.t.Context(), 1, city, place, func(_ pgx.Tx, m TruckMove, to string) error {
		if to != place && (place != "" || to != w.main(city)) {
			w.t.Errorf("moved to %s, want %q or the main place of %s", to, place, city)
		}
		was = m
		return nil
	}); err != nil {
		w.t.Fatal(err)
	}
	return was
}

func (w *world) wantAt(place string) {
	w.t.Helper()
	if k := w.truck(); k.PlaceID == nil || *k.PlaceID != place || *k.CityID != w.atlas.cityOf(place) || k.Trip != nil {
		w.t.Fatalf("truck = %+v, want it standing at %s", k, place)
	}
}

func (w *world) hours() (h sim.DriverHours, at time.Time) {
	w.t.Helper()
	if err := w.db.QueryRow(w.t.Context(), `SELECT d.hours, d.hours_at FROM truck k JOIN driver d ON d.id = k.driver_id WHERE k.id = 1`).Scan(&h, &at); err != nil {
		w.t.Fatal(err)
	}
	return h, at
}

func TestMoveATruckInTheMiddleOfATrip(t *testing.T) {
	w := newWorld(t)
	first := w.offer("prague", "hamburg", 1_000*sim.Euro, day, 5*day)
	q := w.quote(Order{TruckID: 1, FreightID: first})
	hours, since := w.hours()
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: first}, keyA); err != nil {
		t.Fatal(err)
	}
	second := w.offer("hamburg", "kiel", 800*sim.Euro, 3*day, 6*day)
	w.book(second, keyB)
	w.clock.advance(time.Hour) // four game hours: loaded and on the road
	w.process(1)
	trip := w.truck().Trip
	cash, pages := w.cash(), w.count(`SELECT count(*) FROM city_visit`)
	var changed []int64
	w.OnTruckChange = func(id int64) { changed = append(changed, id) }

	was := w.move("berlin")
	want := TruckMove{TruckID: 1, Company: Company{w.ours, "Ours", "prague"}, Number: 1, Type: "truck", Name: "Božena",
		Trip: &EndedTrip{ID: trip.ID, To: "hamburg", ToPlace: w.main("hamburg"), ArrivesAt: trip.ArrivesAt, Costs: q.Costs.Total(),
			Load: &EndedLoad{first, "prague", "hamburg", "steel", 1_000 * sim.Euro}},
		Next: &EndedLoad{second, "hamburg", "kiel", "steel", 800 * sim.Euro}}
	if !reflect.DeepEqual(was, want) {
		t.Errorf("the truck was %+v, want %+v", was, want)
	}
	w.wantAt(w.main("berlin"))
	if w.truck().Next != nil || !reflect.DeepEqual(changed, []int64{1}) {
		t.Errorf("next = %+v, changes = %v", w.truck().Next, changed)
	}
	if !w.onMarket(second) || w.onMarket(first) {
		t.Error("the booked load must be on the market again, and the other one gone")
	}
	if h, at := w.hours(); h != hours || !at.Equal(since) {
		t.Errorf("the driver has %+v since %v, want the hours from before the trip", h, at)
	}

	// Late repetitions of the player's requests start nothing.
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: first}, keyA); err != nil {
		t.Error(err)
	}
	w.book(second, keyB)
	w.wantIn("berlin")

	// And neither do the events of the trip, long after the arrival.
	w.clock.advance(5 * day)
	w.start(w.db)
	w.process(1) // the one stage that was still waiting
	w.wantIn("berlin")
	if got := w.cash(); got != cash {
		t.Errorf("balance %d, want %d: nothing is paid or charged", got, cash)
	}
	if n := w.count(`SELECT count(*) FROM city_visit`); n != pages {
		t.Errorf("%d pages in the notebook, want %d: nobody drove there", n, pages)
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) + len(w.finished()); n != 0 {
		t.Error("an event failed, or the trip counts as finished")
	}

	// The truck works as before.
	paid := Order{TruckID: 1, FreightID: w.offer("berlin", "kiel", 900*sim.Euro, day, 5*day)}
	again := w.quote(paid)
	if err := w.Dispatch(t.Context(), w.ours, paid, keyC); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	w.wantIn("kiel")
	if got := w.cash(); got != cash+again.Profit {
		t.Errorf("balance %d after the next trip, want %d", got, cash+again.Profit)
	}
}

func TestMoveDropsAnExpiredBooking(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	short := w.offer("hamburg", "kiel", 800*sim.Euro, time.Hour, 6*day)
	w.book(short, keyB)
	w.clock.advance(time.Hour)
	if was := w.move("berlin"); was.Trip == nil || was.Trip.Load != nil || was.Next == nil {
		t.Errorf("the truck was %+v, want an empty trip and a next load", was)
	}
	if n := w.count(fmt.Sprint(`SELECT count(*) FROM freight WHERE id = `, short)); n != 0 {
		t.Error("an expired offer must disappear")
	}
}

func TestMovesThatAreNotPossible(t *testing.T) {
	w := newWorld(t)
	move := func(truck int64, city, place string, want error) {
		t.Helper()
		err := w.MoveTruck(t.Context(), truck, city, place, func(pgx.Tx, TruckMove, string) error { t.Error("this must not reach the log"); return nil })
		if !errors.Is(err, want) {
			t.Errorf("moving truck %d to %q in %s: %v, want %v", truck, place, city, err, want)
		}
	}
	unknown, wrongPlace := Invalid("choose a city from the list"), Invalid("choose a place in this city")
	move(1, "prague", "", ErrSameCity)
	move(1, "prague", w.main("prague"), ErrSameCity)
	move(1, "atlantis", "", unknown)
	move(1, "berlin", w.main("kiel"), wrongPlace)
	move(1, "berlin", "nowhere", wrongPlace)
	move(99, "berlin", "", ErrNotFound)
	w.dispatch(keyA)
	w.book(w.offer("hamburg", "kiel", 800*sim.Euro, 3*day, 6*day), keyB)
	move(1, "atlantis", "", unknown)
	failure := errors.New("the log is full")
	if err := w.MoveTruck(t.Context(), 1, "berlin", "", func(pgx.Tx, TruckMove, string) error { return failure }); err != failure {
		t.Errorf("got %v, want the failure of the caller", err)
	}
	if w.truck().Next == nil {
		t.Error("a move that failed must not cancel the next load")
	}
	w.arrive()
	w.wantTrip("kiel") // as if nothing had happened
}

func TestMoveToAPlace(t *testing.T) {
	w := newWorld(t)
	a, b := w.atlas["berlin"].places[1].ID, w.atlas["berlin"].places[2].ID
	w.dispatch(keyA)
	if was := w.moveTo("berlin", a); was.City != nil || was.Place != nil || was.Trip == nil {
		t.Errorf("the truck was %+v, want it on a trip", was)
	}
	w.wantAt(a)
	if was := w.moveTo("berlin", b); was.Place == nil || *was.Place != a || *was.City != "berlin" { // within the city
		t.Errorf("the truck was %+v, want it at %s", was, a)
	}
	w.wantAt(b)

	// The short drive to the next load starts at the new place.
	id := w.offerAt(a, w.main("kiel"), 1_000*sim.Euro, day, 5*day)
	if q := w.quote(Order{TruckID: 1, FreightID: id}); len(q.Legs) != 2 || *q.Legs[0].FromPlace != b || *q.Legs[0].ToPlace != a || q.Meters != shortMeters+650_000 {
		t.Errorf("quote = %+v, want a short drive from %s to %s first", q, b, a)
	}
}

func TestMoveAStuckTruck(t *testing.T) {
	w := newWorld(t)
	w.dispatch(keyA)
	w.exec(`DELETE FROM game_event WHERE kind = 'segment_end'`) // nothing will ever end this trip
	w.clock.advance(3 * day)
	if err := w.processDue(); err != nil {
		t.Fatal(err)
	}
	w.wantTrip("hamburg")
	w.move("berlin")
	w.wantIn("berlin")

	w.exec(`UPDATE truck SET city_id = NULL, place_id = NULL WHERE id = 1`) // neither here nor there
	if was := w.move("kiel"); was.City != nil || was.Trip != nil {
		t.Errorf("the truck was %+v, want it nowhere", was)
	}
	w.wantIn("kiel")
	if was := w.move("berlin"); was.City == nil || *was.City != "kiel" {
		t.Errorf("the truck was %+v, want it in Kiel", was)
	}
	w.wantSees(w.ours, "berlin")
}

func TestMoveDuringTheArrival(t *testing.T) {
	w := newWorld(t)
	w.book(w.almostThere(), keyB)
	if err := w.during(w.lastStage, func() error {
		return w.MoveTruck(t.Context(), 1, "berlin", "", func(_ pgx.Tx, was TruckMove, _ string) error {
			if was.Trip == nil || was.Trip.To != "kiel" || was.Next != nil {
				t.Errorf("the truck was %+v, want it on the next trip", was)
			}
			return nil
		})
	}); err != nil {
		t.Fatal(err)
	}
	w.wantIn("berlin")
	if n := len(w.finished()); n != 1 || w.count(`SELECT count(*) FROM trip WHERE state = 'cancelled'`) != 1 {
		t.Errorf("%d finished trips, want the first one, and the second one cancelled", n)
	}
}

func TestArrivalDuringAMove(t *testing.T) {
	w := newWorld(t)
	id := w.almostThere()
	w.book(id, keyB)
	cash := w.cash()
	if err := w.during(func(tx pgx.Tx) error {
		defer w.clock.advance(time.Millisecond)
		if _, err := w.pullOut(t.Context(), tx, 1); err != nil {
			return err
		}
		return park(t.Context(), tx, 1, "berlin", w.main("berlin"))
	}, w.processDue); err != nil {
		t.Fatal(err)
	}
	w.wantIn("berlin")
	if !w.onMarket(id) || w.cash() != cash || w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`) != 0 {
		t.Error("the arrival must find nothing to do")
	}
}

// Whoever wins, the truck stands in Berlin, no event fails, and only a trip that
// has really ended costs something.
func TestMoveAndArrivalRace(t *testing.T) {
	w := newWorld(t)
	for i := range 20 {
		key := func(n int) string { return fmt.Sprintf("00000000-0000-4000-8000-%012d", 10*i+n) }
		if i > 0 {
			w.move("prague")
		}
		done := len(w.finished())
		w.dispatch(key(0))
		w.book(w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 6*day), key(1))
		w.clock.advance(time.UnixMilli(w.truck().Trip.ArrivesAt).Sub(w.clock.now()) - time.Millisecond)
		if err := w.processDue(); err != nil {
			t.Fatal(err)
		}
		cash, costs := w.cash(), w.count(`SELECT fuel + tolls + wages + upkeep FROM trip WHERE state = 'active'`)
		var wg sync.WaitGroup
		wg.Go(func() {
			time.Sleep(time.Duration(i%5) * time.Millisecond)
			if err := w.MoveTruck(t.Context(), 1, "berlin", "", func(pgx.Tx, TruckMove, string) error { return nil }); err != nil {
				t.Error(err)
			}
		})
		wg.Go(func() {
			w.clock.advance(time.Millisecond)
			if err := w.processDue(); err != nil {
				t.Error(err)
			}
		})
		wg.Wait()
		w.wantIn("berlin")
		if len(w.finished()) > done {
			cash -= sim.Money(costs)
		}
		if got := w.cash(); got != cash {
			t.Fatalf("balance %d, want %d with %d finished trips", got, cash, len(w.finished()))
		}
	}
	if n := w.count(`SELECT count(*) FROM game_event WHERE attempts > 0`); n != 0 {
		t.Errorf("%d events failed", n)
	}
}

func TestCorrections(t *testing.T) {
	w := newWorld(t)
	var told [][2]int64
	w.OnNextChange = func(company, truck int64) { told = append(told, [2]int64{company, truck}) }
	correct := func(amount sim.Money, reason string) (before, after sim.Money, err error) {
		err = w.Correct(t.Context(), w.ours, amount, reason, func(_ pgx.Tx, c Company, b, a sim.Money) error {
			before, after = b, a
			if c.Name != "Ours" {
				t.Errorf("company = %+v", c)
			}
			return nil
		})
		return before, after, err
	}
	if before, after, err := correct(250*sim.Euro+7, " For the  stuck truck "); err != nil || before != sim.StartCapital || after != sim.StartCapital+25_007 {
		t.Errorf("balance from %d to %d, %v", before, after, err)
	}
	if _, after, err := correct(-12_000*sim.Euro, "That was too much"); err != nil || after != w.cash() || after != sim.StartCapital+25_007-1_200_000 {
		t.Errorf("balance %d and %d, %v", after, w.cash(), err)
	}
	f, err := w.Finance(t.Context(), w.ours)
	if err != nil || len(f.Transactions) != 3 || f.Balance != w.cash() {
		t.Fatalf("statement = %+v, %v", f, err)
	}
	if c := f.Transactions[1]; c.Kind != "correction" || c.Amount != 25_007 || c.Parts["correction"] != 25_007 || c.Reason == nil || *c.Reason != "For the stuck truck" || c.To != nil {
		t.Errorf("correction = %+v", c)
	}
	if f.Transactions[2].Reason != nil {
		t.Errorf("start = %+v, want no reason", f.Transactions[2])
	}
	if want := [][2]int64{{w.ours, 1}, {w.ours, 1}}; !reflect.DeepEqual(told, want) {
		t.Errorf("told %v, want only the owner: %v", told, want)
	}

	for _, tc := range []struct {
		company int64
		amount  sim.Money
		reason  string
		want    error
	}{
		{w.ours, 0, "Nothing at all", Invalid("the amount must be from 0.01 to 1000000 EUR, to give or to take")},
		{w.ours, MaxCorrection + 1, "A lot", Invalid("the amount must be from 0.01 to 1000000 EUR, to give or to take")},
		{w.ours, -MaxCorrection - 1, "A lot", Invalid("the amount must be from 0.01 to 1000000 EUR, to give or to take")},
		{w.ours, math.MinInt64, "A lot", Invalid("the amount must be from 0.01 to 1000000 EUR, to give or to take")},
		{w.ours, 100, "  ", Invalid("the reason needs 3 to 200 characters")},
		{99, 100, "Nobody", ErrNotFound},
	} {
		err := w.Correct(t.Context(), tc.company, tc.amount, tc.reason, func(pgx.Tx, Company, sim.Money, sim.Money) error { t.Error("logged"); return nil })
		if !errors.Is(err, tc.want) {
			t.Errorf("%d for company %d: %v, want %v", tc.amount, tc.company, err, tc.want)
		}
	}
	failure := errors.New("the log is full")
	if err := w.Correct(t.Context(), w.ours, 100, "No log", func(pgx.Tx, Company, sim.Money, sim.Money) error { return failure }); err != failure {
		t.Errorf("got %v, want the failure of the caller", err)
	}
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'correction'`); n != 2 {
		t.Errorf("%d corrections, want 2", n)
	}
	if n := w.count(`SELECT count(*) FROM (SELECT FROM ledger_entry GROUP BY transaction_id HAVING sum(amount) <> 0)`); n != 0 {
		t.Errorf("%d transactions do not add up to zero", n)
	}
	if _, err := w.db.Exec(t.Context(), `INSERT INTO money_transaction (company_id, at, kind) VALUES (1, now(), 'correction')`); err == nil {
		t.Error("a correction without a reason must not be possible")
	}
}

func TestRename(t *testing.T) {
	w := newWorld(t)
	var changed []int64
	w.OnTruckChange = func(id int64) { changed = append(changed, id) }
	rename := func(company int64, name string, want error) {
		t.Helper()
		if err := w.Rename(t.Context(), company, name, func(_ pgx.Tx, before, after Company) error {
			if before.Name == after.Name || after.ID != company {
				t.Errorf("%+v became %+v", before, after)
			}
			return nil
		}); !errors.Is(err, want) {
			t.Errorf("renaming to %q: %v, want %v", name, err, want)
		}
	}
	rename(w.ours, " Better  Name ", nil)
	if got := w.truck().CompanyName; got != "Better Name" {
		t.Errorf("name = %q", got)
	}
	rename(w.ours, "BETTER NAME", nil) // only other letters
	rename(w.ours, "BETTER NAME", nil) // nothing to do
	rename(w.ours, "rival", ErrCompanyNameTaken)
	rename(w.ours, "No", Invalid("the company name needs 3 to 40 characters"))
	rename(w.ours, "Hidden\u202ename", Invalid("the company name contains characters that cannot be shown"))
	rename(99, "Nobody", ErrNotFound)
	if got := w.truck().CompanyName; got != "BETTER NAME" || !reflect.DeepEqual(changed, []int64{1, 1, 1}) {
		t.Errorf("name = %q, changed trucks = %v", got, changed)
	}
}

func (w *world) add(in NewFreight) (added MarketOffer, err error) {
	w.t.Helper()
	err = w.AddOffer(w.t.Context(), in, func(_ pgx.Tx, o MarketOffer) error { added = o; return nil })
	return added, err
}

func TestAddAnOffer(t *testing.T) {
	w := newWholeWorld(t)
	now := w.clock.now()
	o, err := w.add(NewFreight{From: "prague", To: "kiel", Cargo: "timber", Tonnes: 20, Reward: 777_77, OpenHours: 8})
	first := func(city string) string { return w.atlas.suitable(city, "timber")[0].ID }
	if err != nil || o.From != "prague" || o.To != "kiel" || o.FromPlace != first("prague") || o.ToPlace != first("kiel") || o.Cargo != "timber" || o.Tonnes != 20 || o.Reward != 777_77 || o.Meters != 650_000 ||
		o.ExpiresAt != now.Add(2*time.Hour).UnixMilli() || o.DueAt <= now.Add(2*time.Hour+tripTime).UnixMilli() {
		t.Fatalf("offer = %+v, %v", o, err)
	}
	order := Order{TruckID: 1, FreightID: o.ID}
	if q := w.quote(order); q.Income != 777_77 || q.To != "kiel" || !q.Legs[len(q.Legs)-1].Loaded {
		t.Errorf("quote = %+v", q)
	}
	if err := w.Dispatch(t.Context(), w.ours, order, keyA); err != nil {
		t.Fatal(err)
	}
	w.arrive()
	w.wantAt(first("kiel"))

	// Every cargo starts and ends where it suits, also if the admin chooses.
	for _, c := range sim.Truck.Cargoes {
		o, err := w.add(NewFreight{From: "hamburg", To: "leipzig", Cargo: c.ID})
		if err != nil {
			t.Fatal(err)
		}
		if n := w.count(fmt.Sprintf(`SELECT count(*) FROM place WHERE kind = ANY ('{%s}') AND id IN ('%s', '%s')`, kinds(c), o.FromPlace, o.ToPlace)); n != 2 {
			t.Errorf("offer = %+v, but %s only suits %s", o, c.ID, kinds(c))
		}
	}
	timber := w.atlas.suitable("hamburg", "timber")
	last, wrong := timber[len(timber)-1].ID, w.unsuitable("hamburg", "timber")
	if o, err := w.add(NewFreight{From: "hamburg", To: "kiel", FromPlace: last, Cargo: "timber"}); err != nil || o.FromPlace != last {
		t.Errorf("offer = %+v, %v; want it to start at %s", o, err, last)
	}
	// Too much on it is possible where it is in the market, and pays more.
	paid := map[float64]sim.Money{} // together, because chance changes each one a bit
	for range 30 {
		for _, tonnes := range []float64{25, 30} {
			o, err := w.add(NewFreight{From: "prague", To: "kiel", Cargo: "steel", Tonnes: tonnes})
			if err != nil || o.TooHeavy != tonnes-25 || *o.Trailer != sim.Curtain {
				t.Fatalf("offer = %+v, %v", o, err)
			}
			paid[tonnes] += o.Reward
		}
	}
	if more := float64(paid[30]) / float64(paid[25]); more < 1.12 || more > 1.36 { // 30 t pay 24% more
		t.Errorf("30 t pay %.2f times as much as 25 t", more)
	}
	if o, err := w.add(NewFreight{From: "katowice", To: "opole", Cargo: "coal"}); err != nil || *o.Trailer != sim.Tipper {
		t.Errorf("offer = %+v, %v", o, err)
	}
	misplaced := Invalid("this cargo cannot be loaded or unloaded there, choose another place")

	for _, tc := range []struct {
		in   NewFreight
		want error
	}{
		{NewFreight{From: "prague", To: "prague", Cargo: "timber"}, Invalid("a load needs two different cities")},
		{NewFreight{From: "prague", To: "atlantis", Cargo: "timber"}, Invalid("choose two cities from the list")},
		{NewFreight{From: "atlantis", To: "prague", Cargo: "timber"}, Invalid("choose two cities from the list")},
		{NewFreight{From: "hamburg", To: "kiel", FromPlace: wrong, Cargo: "timber"}, misplaced},
		{NewFreight{From: "kiel", To: "hamburg", ToPlace: wrong, Cargo: "timber"}, misplaced},
		{NewFreight{From: "prague", To: "kiel", FromPlace: last, Cargo: "timber"}, misplaced}, // in another city
		{NewFreight{From: "prague", To: "kiel", Cargo: "gold"}, Invalid(`there is no cargo with the name "gold"`)},
		{NewFreight{From: "prague", To: "kiel", Cargo: "timber", Tonnes: 31}, Invalid("a load of this cargo has 18 to 30 tonnes")},
		{NewFreight{From: "prague", To: "kiel", Cargo: "furniture", Tonnes: 26}, Invalid(fmt.Sprintf("a load of this cargo has %g to %g tonnes", sim.CargoByID("furniture").MinTonnes, sim.CargoByID("furniture").MaxTonnes))},
		{NewFreight{From: "prague", To: "kiel", Cargo: "timber", Reward: -1}, Invalid("the pay must be from 0.01 to 100000 EUR")},
		{NewFreight{From: "prague", To: "kiel", Cargo: "timber", Reward: maxReward + 1}, Invalid("the pay must be from 0.01 to 100000 EUR")},
		{NewFreight{From: "prague", To: "kiel", Cargo: "timber", OpenHours: 500}, Invalid("a load is on the market for 1 to 336 game hours")},
	} {
		if _, err := w.add(tc.in); !errors.Is(err, tc.want) {
			t.Errorf("%+v: %v, want %v", tc.in, err, tc.want)
		}
	}
	w.exec(`DELETE FROM route_cache WHERE from_city = 'berlin'`)
	timber = w.atlas.suitable("berlin", "timber")
	w.router = fakeRouter{drive: drive, islands: []routing.LonLat{{Lon: timber[0].Lon, Lat: timber[0].Lat}}}
	if o, err := w.add(NewFreight{From: "berlin", To: "kiel", Cargo: "timber"}); err != nil || o.FromPlace != timber[1].ID {
		t.Errorf("offer = %+v, %v; want the next place, because no road leads from the first one", o, err)
	}
	w.exec(`DELETE FROM route_cache WHERE from_city = 'berlin'`)
	w.router = mapRouter{err: routing.ErrUnavailable}
	if _, err := w.add(NewFreight{From: "berlin", To: "kiel", Cargo: "timber"}); !errors.Is(err, routing.ErrUnavailable) {
		t.Errorf("without the routing engine: %v", err)
	}
}

func kinds(c sim.Cargo) string {
	var list []string
	for _, k := range c.Places {
		list = append(list, string(k))
	}
	return strings.Join(list, ",")
}

// unsuitable returns a place of a city that does not suit a cargo.
func (w *world) unsuitable(city, cargo string) string {
	w.t.Helper()
	for _, p := range w.atlas[city].places {
		if !sim.CargoByID(cargo).Suits(p.Kind) {
			return p.ID
		}
	}
	w.t.Fatalf("%s suits every place in %s", cargo, city)
	return ""
}

// If the usual pay followed the characters, it would tell the admin about them.
func TestUsualPayDoesNotTellTheCharacter(t *testing.T) {
	w := newWorld(t)
	w.exec(`UPDATE city_character SET pay = 10, loads = 1`)
	for range 30 {
		o, err := w.add(NewFreight{From: "prague", To: "kiel", Cargo: "pallets"})
		if err != nil {
			t.Fatal(err)
		}
		// 650 km at the usual rate, and what luck makes of it.
		if usual := sim.Money(650*160 + 6_000); o.Reward < usual*84/100 || o.Reward > usual*126/100 {
			t.Fatalf("offer = %+v, want the pay between ordinary cities", o)
		}
	}
}

func (w *world) remove(id int64) error {
	w.t.Helper()
	return w.RemoveOffer(w.t.Context(), id, func(_ pgx.Tx, o MarketOffer) error {
		if o.ID != id {
			w.t.Errorf("removed %+v, want offer %d", o, id)
		}
		return nil
	})
}

func TestRemoveAnOffer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	one, last := w.offer("prague", "kiel", 900*sim.Euro, day, 5*day), w.offer("prague", "hamburg", 900*sim.Euro, day, 5*day)
	taken := w.offer("prague", "berlin", 900*sim.Euro, day, 5*day)
	expired := w.offer("prague", "berlin", 900*sim.Euro, 0, 5*day)
	w.quote(Order{TruckID: 1, FreightID: taken}) // learns a road
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: taken}, keyA); err != nil {
		t.Fatal(err)
	}
	for _, id := range []int64{taken, expired, 999_999} {
		if err := w.remove(id); !errors.Is(err, ErrFreightGone) {
			t.Errorf("removing offer %d: %v, want ErrFreightGone", id, err)
		}
	}
	if err := w.remove(one); err != nil {
		t.Fatal(err)
	}
	if err := w.remove(one); !errors.Is(err, ErrFreightGone) {
		t.Errorf("removing it again: %v, want ErrFreightGone", err)
	}
	if n := w.open("prague"); n != 1 {
		t.Errorf("%d offers, want the last one", n)
	}
	w.router = nil
	if err := w.remove(last); err != nil {
		t.Fatal(err)
	}
	if n := w.open("prague"); n != 1 || w.onMarket(last) {
		t.Errorf("%d offers, want a new one instead of the last", n)
	}
	list, err := w.MarketOf(t.Context(), "prague")
	if err != nil || len(list) != 1 {
		t.Fatalf("offers = %+v, %v", list, err)
	}
	if _, err := w.MarketOf(t.Context(), "atlantis"); !errors.Is(err, ErrNotFound) {
		t.Errorf("offers in Atlantis: %v, want ErrNotFound", err)
	}

	w.exec(`UPDATE route_cache SET vehicle_class = 'older map'`) // so that nothing can take its place
	if err := w.remove(list[0].ID); !errors.Is(err, ErrLastOffer) || !w.onMarket(list[0].ID) {
		t.Errorf("removing the last offer without any road: %v, want it to stay", err)
	}
}

func TestTwoAdminsRemoveTheLastTwoOffers(t *testing.T) {
	w := newWorld(t)
	for range 10 {
		w.quiet()
		ids := []int64{w.offer("prague", "kiel", 900*sim.Euro, day, 5*day), w.offer("prague", "hamburg", 900*sim.Euro, day, 5*day)}
		var wg sync.WaitGroup
		for _, id := range ids {
			wg.Go(func() {
				if err := w.remove(id); err != nil {
					t.Error(err)
				}
			})
		}
		wg.Wait()
		if n := w.open("prague"); n < 1 {
			t.Fatal("Prague has run out of loads")
		}
	}
}
