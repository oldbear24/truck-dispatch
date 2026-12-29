package game

import (
	"bytes"
	"encoding/json"
	"errors"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) people() People {
	w.t.Helper()
	p, err := w.People(w.t.Context(), w.ours)
	if err != nil {
		w.t.Fatal(err)
	}
	return p
}

func (p People) find(id int64) DriverView {
	if i := slices.IndexFunc(p.Drivers, func(d DriverView) bool { return d.ID == id }); i >= 0 {
		return p.Drivers[i]
	}
	return DriverView{}
}

func TestNewCompanyHasTwoDrivers(t *testing.T) {
	w := newVanWorld(t)
	p := w.people()
	if len(p.Drivers) != 2 || len(p.Applicants) != 0 || p.ApplicantsUntil != nil || p.Advert != (AdvertView{Price: sim.AdvertPrice, CanPlace: true}) {
		t.Fatalf("people = %+v", p)
	}
	you, helper := p.Drivers[0], p.Drivers[1]
	if you.Name != "You" || !you.IsOwner || *you.VehicleID != 1 || helper.IsOwner || helper.Name == "You" || helper.Age < 20 || *helper.VehicleID != 2 {
		t.Errorf("drivers = %+v", p.Drivers)
	}
	for _, d := range p.Drivers {
		if d.CanLeave || d.WagePerHour != sim.StandardRates.WagePerHour || len(d.Traits) != 0 || d.HomeCity != "prague" || d.Trips != 0 || *d.ReadyAt > w.clock.now().UnixMilli() || d.City != nil {
			t.Errorf("driver = %+v", d)
		}
		if err := w.Dismiss(t.Context(), w.ours, d.ID, key(1)); !errors.Is(err, ErrDriverStays) {
			t.Errorf("dismissing %s: %v", d.Name, err)
		}
	}
	if d := w.vehicle(1).Driver; d == nil || d.Name != "You" || d.ID != you.ID || d.ReadyAt != *you.ReadyAt {
		t.Errorf("driver of the truck = %+v", d)
	}
}

func TestChangeDriver(t *testing.T) {
	w := newWorld(t)
	second := w.anotherTruck("hamburg")
	drivers := w.people().Drivers // the one in the middle is the helper of the van that this world has lost
	you, her := drivers[0].ID, drivers[2].ID
	now := w.clock.now()

	must(t, w.SetDriver(t.Context(), w.ours, 1, &you)) // nothing changes
	if d := w.view(1).Driver; d.ReadyAt > now.UnixMilli() {
		t.Errorf("driver = %+v, want no new ride", d)
	}

	// The two change places: first her to Prague, and then you to Hamburg.
	must(t, w.SetDriver(t.Context(), w.ours, 1, &her))
	ride := (sim.Clock{Speed: 4}).Real(sim.TrainRide(w.metersBetween("hamburg", "prague")))
	if d := w.view(1).Driver; d.ID != her || d.ReadyAt != now.Add(ride).UnixMilli() || ride < 90*time.Minute || ride > 2*time.Hour {
		t.Errorf("driver = %+v after %v", d, ride)
	}
	if w.view(second).Driver != nil {
		t.Errorf("driver of the other truck = %+v", w.view(second).Driver)
	}
	if d := w.people().find(you); d.VehicleID != nil || *d.City != "prague" || d.ReadyAt != nil {
		t.Errorf("you = %+v", d)
	}
	must(t, w.SetDriver(t.Context(), w.ours, second, &you))
	if d := w.people().find(you); *d.VehicleID != second || d.City != nil || *d.ReadyAt != now.Add(ride).UnixMilli() {
		t.Errorf("you = %+v", d)
	}

	// The trip waits for the driver, and the preview says so.
	q, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"})
	if err != nil || q.DepartsAt != now.Add(ride).UnixMilli() {
		t.Fatalf("quote = %+v, %v", q, err)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, keyA))
	if trip := w.truck().Trip; trip.DepartedAt != q.DepartsAt || trip.ArrivesAt != q.ArrivesAt || trip.Segments[0].StartsAt != q.DepartsAt {
		t.Errorf("trip = %+v", trip)
	}

	// Nobody changes anything on the road.
	for name, err := range map[string]error{
		"take her out":     w.SetDriver(t.Context(), w.ours, 1, nil),
		"replace her":      w.SetDriver(t.Context(), w.ours, 1, &you),
		"the same again":   w.SetDriver(t.Context(), w.ours, 1, &her),
		"empty the garage": w.SetDriver(t.Context(), w.ours, 1, new(int64(999))),
	} {
		if !errors.Is(err, ErrBusy) && !errors.Is(err, ErrNotFound) {
			t.Errorf("%s: %v", name, err)
		}
	}
	if err := w.SetDriver(t.Context(), w.ours, second, &her); !errors.Is(err, ErrDriverBusy) {
		t.Errorf("give her another truck: %v", err)
	}
	if err := w.Dismiss(t.Context(), w.ours, her, key(1)); !errors.Is(err, ErrDriverBusy) {
		t.Errorf("dismiss her: %v", err)
	}
	if err := w.SetDriver(t.Context(), w.rival, 2, &you); !errors.Is(err, ErrNotFound) {
		t.Errorf("a driver of another company: %v", err)
	}
	if err := w.SetDriver(t.Context(), w.rival, 1, nil); !errors.Is(err, ErrNotFound) {
		t.Errorf("a vehicle of another company: %v", err)
	}
	must(t, w.SetDriver(t.Context(), w.ours, second, nil))
	if d := w.people().find(you); d.VehicleID != nil || *d.City != "hamburg" || w.view(second).Driver != nil {
		t.Errorf("you = %+v", d)
	}
}

// Nobody is anywhere sooner by changing more often.
func TestDetoursAreNeverQuicker(t *testing.T) {
	w := newWholeWorld(t)
	now := w.clock.now()
	direct := w.arrival(now, now, "ostrava", "kiel")
	for via := range w.atlas {
		if there := w.arrival(w.arrival(now, now, "ostrava", via), now, via, "kiel"); there.Before(direct) {
			t.Errorf("by %s it takes %v, and directly %v", via, there.Sub(now), direct.Sub(now))
		}
	}
	if again := w.arrival(direct, now, "kiel", "kiel"); !again.Equal(direct) {
		t.Errorf("out and in again: %v, want %v as before", again.Sub(now), direct.Sub(now))
	}
	if shortest := w.arrival(now.Add(-time.Hour), now, "kiel", "kiel").Sub(now); shortest != 30*time.Minute {
		t.Errorf("in the same city it takes %v, want two game hours", shortest)
	}
}

// The hours go with the driver and not with the vehicle.
func TestTiredDriversStayTired(t *testing.T) {
	w := newWorld(t)
	second := w.anotherTruck("hamburg")
	you, her := w.people().Drivers[0].ID, w.view(second).Driver.ID
	w.dispatch(keyA) // 9 h 15 min on an extended day
	w.clock.advance(tripTime)
	w.events()
	rests := func(truck int64) bool {
		t.Helper()
		q, err := w.Quote(t.Context(), w.ours, Order{TruckID: truck, To: "prague"})
		must(t, err)
		return q.Segments[0].Kind == "rest"
	}
	if !rests(1) || rests(second) {
		t.Fatal("want you to be tired, and her not")
	}
	must(t, w.SetDriver(t.Context(), w.ours, second, &you))
	must(t, w.SetDriver(t.Context(), w.ours, 1, &her))
	if rests(1) || !rests(second) {
		t.Error("the hours must go with the driver")
	}
	w.clock.advance(3 * time.Hour) // 12 game hours
	if rests(second) {
		t.Error("you have slept")
	}
	if d := w.people().find(you); d.Trips != 1 {
		t.Errorf("you = %+v, want one finished trip", d)
	}
}

func TestInterviewAndHiring(t *testing.T) {
	w := newWorld(t)
	w.exec(`DELETE FROM driver WHERE company_id = 1 AND NOT is_owner`) // of the van that this world has lost
	cash := w.cash()
	var wg sync.WaitGroup
	errs := make([]error, 5)
	for i := range errs {
		wg.Go(func() { errs[i] = w.Advertise(t.Context(), w.ours, key(i/4)) })
	}
	wg.Wait()
	for _, err := range errs {
		if err != nil && !errors.Is(err, ErrStillWaiting) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	p := w.people()
	if len(p.Applicants) != 3 || *p.ApplicantsUntil != w.clock.now().Add(6*time.Hour).UnixMilli() || cash-w.cash() != sim.AdvertPrice || len(w.lines("advert")) != 1 ||
		p.Advert.CanPlace || *p.Advert.Why != ErrStillWaiting.Error() {
		t.Fatalf("people = %+v, paid %d", p, cash-w.cash())
	}
	names, homes := map[string]bool{"You": true}, map[string]bool{}
	for _, a := range p.Applicants {
		if names[a.Name] || homes[a.HomeCity] || len(a.Words) < 40 || a.WagePerHour < 1100 || a.WagePerHour > 1700 || w.atlas[a.HomeCity] == nil {
			t.Errorf("applicant = %+v", a)
		}
		names[a.Name], homes[a.HomeCity] = true, true
	}
	one, two := p.Applicants[0], p.Applicants[1]
	if _, err := w.Hire(t.Context(), w.rival, one.ID, key(9)); !errors.Is(err, ErrApplicant) && !errors.Is(err, ErrManyDrivers) {
		t.Errorf("a rival hires them: %v", err)
	}

	// The same person cannot be hired twice, and there is room for only one.
	ids := make([]int64, 5)
	for i := range errs {
		who := one.ID
		if i == 4 {
			who = two.ID
		}
		wg.Go(func() { ids[i], errs[i] = w.Hire(t.Context(), w.ours, who, key(20+i/2)) })
	}
	wg.Wait()
	hired := map[int64]bool{}
	for i, err := range errs {
		if err == nil {
			hired[ids[i]] = true
		} else if !errors.Is(err, ErrApplicant) && !errors.Is(err, ErrManyDrivers) && !errors.Is(err, ErrKeyUsed) {
			t.Errorf("unexpected error: %v", err)
		}
	}
	p = w.people()
	if len(hired) != 1 || len(p.Drivers) != 2 || len(p.Applicants) != 2 {
		t.Fatalf("hired = %v, people = %+v", hired, p)
	}
	d := p.Drivers[1]
	was := one
	if d.Name == two.Name {
		was = two
	}
	if !hired[d.ID] || d.Name != was.Name || d.Age != was.Age || d.Face != was.Face || d.WagePerHour != was.WagePerHour || d.HomeCity != was.HomeCity || !d.CanLeave ||
		d.IsOwner || d.VehicleID != nil || *d.City != d.HomeCity || len(d.Traits) == 0 || len(d.Traits) > 2 {
		t.Errorf("driver = %+v, applicant = %+v", d, was)
	}

	// The others go home after a game day.
	w.clock.advance(6 * time.Hour)
	left := p.Applicants[0].ID
	if p = w.people(); len(p.Applicants) != 0 || p.ApplicantsUntil != nil || p.Advert.CanPlace || *p.Advert.Why != ErrManyDrivers.Error() {
		t.Errorf("people = %+v", p)
	}
	w.anotherTruck("prague") // with a driver
	w.exec(`DELETE FROM driver WHERE name LIKE 'Driver %' AND NOT EXISTS (SELECT FROM truck WHERE driver_id = driver.id)`)
	w.exec(`UPDATE truck SET driver_id = NULL WHERE company_id = 1 AND number = 2`)
	w.exec(`DELETE FROM driver WHERE name LIKE 'Driver %'`)
	if _, err := w.Hire(t.Context(), w.ours, left, key(30)); !errors.Is(err, ErrApplicant) {
		t.Errorf("hiring somebody who has left: %v", err)
	}
	if p = w.people(); !p.Advert.CanPlace || p.Advert.Why != nil {
		t.Errorf("advert = %+v, want a seat because of the new truck", p.Advert)
	}
	w.earn(sim.AdvertPrice - 1 - w.cash())
	if err := w.Advertise(t.Context(), w.ours, key(31)); !errors.Is(err, ErrTooExpensive) || *w.people().Advert.Why != ErrTooExpensive.Error() {
		t.Errorf("without money: %v", err)
	}

	must(t, w.SetDriver(t.Context(), w.ours, 1, &d.ID))
	must(t, w.Dismiss(t.Context(), w.ours, d.ID, key(40)))
	must(t, w.Dismiss(t.Context(), w.ours, d.ID, key(40)))
	if w.view(1).Driver != nil || len(w.people().Drivers) != 1 {
		t.Errorf("vehicle = %+v, people = %+v", w.view(1), w.people())
	}
	if err := w.SetDriver(t.Context(), w.ours, 1, &d.ID); !errors.Is(err, ErrNotFound) {
		t.Errorf("somebody who has left drives again: %v", err)
	}
	w.wantBooksInOrder()
}

// What an applicant hides is nowhere before the end of the fifth trip.
func TestSecretsOfDrivers(t *testing.T) {
	var log bytes.Buffer
	old := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(&log, &slog.HandlerOptions{Level: slog.LevelDebug})))
	defer slog.SetDefault(old)

	w := newWorld(t)
	w.exec(`DELETE FROM driver WHERE company_id = 1 AND NOT is_owner`)
	must(t, w.Advertise(t.Context(), w.ours, key(1)))
	applicant := w.people().Applicants[0].ID
	var secret string
	w.scan(&secret, `SELECT hidden FROM applicant WHERE id = $1`, applicant)
	text := sim.TraitByID(secret).Text

	var seen strings.Builder
	look := func(v any, err error) {
		t.Helper()
		b, _ := json.Marshal(v)
		seen.Write(b)
		if err != nil {
			seen.WriteString(err.Error())
		}
	}
	everything := func() string {
		t.Helper()
		seen.Reset()
		ctx := t.Context()
		for _, company := range []int64{w.ours, w.rival, 0} {
			v1, err := w.People(ctx, company)
			look(v1, err)
			v2, err := w.Trucks(ctx, company)
			look(v2, err)
			v3, err := w.Finance(ctx, company)
			look(v3, err)
			v4, err := w.FinishedTrips(ctx, company)
			look(v4, err)
			for _, trip := range v4 {
				v5, err := w.TripReport(ctx, company, trip.ID)
				look(v5, err)
			}
			v6, err := w.News(ctx, company)
			look(v6, err)
		}
		return seen.String() + log.String()
	}
	hidden := func(when string) {
		t.Helper()
		all := everything()
		if strings.Contains(all, `"`+secret+`"`) || strings.Contains(all, text) || strings.Contains(strings.ToLower(all), "hidden") {
			t.Fatalf("%s, %s is no secret in %s", when, secret, all)
		}
	}
	hidden("before hiring")
	_, err := w.Hire(t.Context(), w.rival, applicant, key(2))
	look(nil, err)
	id, err := w.Hire(t.Context(), w.ours, applicant, key(3))
	must(t, err)
	must(t, w.SetDriver(t.Context(), w.ours, 1, &id))
	w.earn(100_000 * sim.Euro)
	for trip := range sim.NoticedAfter {
		hidden("after hiring")
		to := []string{"hamburg", "prague"}[trip%2]
		from := []string{"prague", "hamburg"}[trip%2]
		// With a next load, which works out the costs in another place.
		must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.offer(from, to, 900*sim.Euro, 100*time.Hour, 200*time.Hour)}, key(10+trip)))
		if trip == 0 {
			must(t, w.Book(t.Context(), w.ours, 1, w.offer(to, from, 900*sim.Euro, 100*time.Hour, 200*time.Hour), key(50)))
			hidden("with a next load")
			must(t, w.giveBack(w.ours, 1))
		}
		w.clock.advance(20 * time.Hour)
		w.events()
	}
	d := w.people().find(id)
	if d.Trips != 5 || !strings.Contains(everything(), text) || d.Traits[len(d.Traits)-1] != (TraitView{secret, text}) {
		t.Errorf("driver = %+v, want %s to show now", d, secret)
	}
}

// The preview, the next load and the bill all count with what a driver is really
// like, and the wage goes with the usual one.
func TestHabitsAndModelsChangeTheCosts(t *testing.T) {
	w := newWorld(t)
	order := Order{TruckID: 1, To: "hamburg"}
	usual, err := w.Quote(t.Context(), w.ours, order)
	must(t, err)
	if usual.Costs != (sim.TripCosts{Fuel: 29_250, Tolls: 13_000, Wages: 15_050, Upkeep: 3_250}) {
		t.Errorf("costs = %+v, want them as before there were drivers", usual.Costs)
	}
	careful := w.driver(w.ours, "prague", 110, "light_foot", "gentle")
	w.exec(`UPDATE driver SET hidden = 'papers' WHERE id = $1`, careful)
	must(t, w.SetDriver(t.Context(), w.ours, 1, &careful))
	q, err := w.Quote(t.Context(), w.ours, order)
	must(t, err)
	want := sim.TripCosts{Fuel: 27_788, Tolls: 13_000, Wages: 15_893, Upkeep: 2_925} // 15.40 EUR for 10.75 hours, less 4%
	if q.Costs != want {
		t.Errorf("costs = %+v, want %+v", q.Costs, want)
	}
	w.clock.advance(time.Hour)
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	freight := w.offer("hamburg", "prague", 1_500*sim.Euro, 100*time.Hour, 200*time.Hour)
	next, err := w.Quote(t.Context(), w.ours, Order{TruckID: 1, FreightID: freight, Next: true})
	must(t, err)
	must(t, w.Book(t.Context(), w.ours, 1, freight, keyB))
	if got := w.truck().Next; got.Costs != next.Costs || got.Profit != next.Profit || next.Costs.Fuel < want.Fuel-1 || next.Costs.Fuel > want.Fuel { // the first trip has taken half a cent more out of the tank
		t.Errorf("next = %+v, want %+v as in the preview", got.Costs, next.Costs)
	}
	before := w.cash()
	w.clock.advance(30 * time.Hour)
	w.events()
	if got := w.cash() - before; got != next.Profit-want.Total() {
		t.Errorf("both trips brought %d, want %d", got, next.Profit-want.Total())
	}

	w.exec(`UPDATE truck SET model = 'longhaul', driver_id = NULL WHERE id = 1`)
	you := w.people().Drivers[0].ID
	must(t, w.SetDriver(t.Context(), w.ours, 1, &you))
	if q, err = w.Quote(t.Context(), w.ours, order); err != nil || q.Costs.Fuel != usual.Costs.Fuel*3/4+1 && q.Costs.Fuel != usual.Costs.Fuel*3/4 || q.Costs.Wages != usual.Costs.Wages || q.Costs.Tolls != usual.Costs.Tolls {
		t.Errorf("costs = %+v, %v; want a quarter less fuel than %+v", q.Costs, err, usual.Costs)
	}
}

// Changing drivers from all sides at the same time never puts one person into
// two vehicles, and nobody waits for ever.
func TestDriversFromAllSides(t *testing.T) {
	w := newWorld(t)
	vehicles := []int64{1, w.anotherTruck("prague"), w.anotherTruck("prague"), w.anotherTruck("prague")}
	var drivers []int64
	for _, d := range w.people().Drivers {
		drivers = append(drivers, d.ID)
	}
	var wg sync.WaitGroup
	for i := range 40 {
		wg.Go(func() {
			err := w.SetDriver(t.Context(), w.ours, vehicles[i%4], &drivers[(i*7+i/4)%len(drivers)])
			if err != nil && !errors.Is(err, ErrBusy) && !errors.Is(err, ErrDriverBusy) {
				t.Errorf("driver: %v", err)
			}
		})
		if i%5 == 0 {
			wg.Go(func() {
				err := w.Dispatch(t.Context(), w.ours, Order{TruckID: vehicles[i/5%4], To: "kiel"}, key(i))
				if err != nil && !errors.Is(err, ErrBusy) && !errors.Is(err, ErrNoDriver) {
					t.Errorf("dispatch: %v", err)
				}
			})
		}
	}
	wg.Wait()
	w.clock.advance(30 * time.Hour)
	w.events()
	if n := w.count(`SELECT count(*) FROM trip t JOIN truck k ON k.id = t.truck_id WHERE t.driver_id IS DISTINCT FROM k.driver_id`); n != 0 {
		t.Errorf("%d trips were driven by somebody who was not there", n)
	}
}
