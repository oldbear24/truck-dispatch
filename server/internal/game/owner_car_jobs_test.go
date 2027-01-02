package game

import (
	"errors"
	"fmt"
	"math/rand/v2"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

// drivesCar lets the car go to a place and waits until it is there.
func (w *world) drivesCar(to CarPlace, k int) {
	w.t.Helper()
	if c := w.car(); c.At != nil && asTheCrowFlies(c.At.position(), to.position()) < carThere {
		return // the luck has chosen the place where it stands already
	}
	ctx := w.t.Context()
	q, err := w.QuoteCar(ctx, w.ours, to.Lon, to.Lat)
	w.ok(err)
	if q.Why != nil {
		w.t.Fatalf("it cannot go to %+v: %s", to, *q.Why)
	}
	w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(k)))
	w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()) + time.Second)
	w.events()
	if c := w.car(); c.At == nil {
		w.t.Fatalf("it is not there: %+v", c)
	}
}

func (w *world) carView() OwnerCarView {
	w.t.Helper()
	v, err := w.OwnerCar(w.t.Context(), w.ours)
	w.ok(err)
	return v
}

func (w *world) carJob(kind string) CarJob {
	w.t.Helper()
	v := w.carView()
	i := slices.IndexFunc(v.Jobs, func(j CarJob) bool { return j.Kind == kind })
	if i < 0 {
		w.t.Fatalf("no job %s in %+v", kind, v.Jobs)
	}
	return v.Jobs[i]
}

func TestASmallJobWithTheCar(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	if v := w.carView(); len(v.Jobs) != 0 || v.Job != nil || v.LastJob != nil {
		t.Fatalf("without a car: %+v", v)
	}
	w.buysCar(1)
	first := w.carView()
	paid := 0
	for _, j := range first.Jobs {
		if j.State != "open" || j.To.Name == "" || j.Until == nil || (j.Pays > 0) != (j.From != nil) {
			t.Errorf("job = %+v", j)
		}
		if j.Pays > 0 {
			paid++
			if far := asTheCrowFlies(j.From.position(), j.To.position()); far < sim.CarJobNear || far > sim.CarJobFar || j.Pays > 45*sim.Euro {
				t.Errorf("%.0f km for %d: %+v", far/1000, j.Pays, j)
			}
		}
	}
	if paid == 0 || paid > sim.CarJobs || asText(t, w.carView().Jobs) != asText(t, first.Jobs) {
		t.Fatalf("jobs = %+v", first.Jobs)
	}
	j := w.carJob(carPapers)
	if err := w.TakeCarJob(ctx, w.ours, "papers-1-prague", key(2)); !errors.Is(err, ErrCarJobGone) {
		t.Errorf("one that does not wait: %v", err)
	}
	if err := w.TakeCarJob(ctx, w.rival, j.ID, key(2)); !errors.Is(err, ErrNoCar) {
		t.Errorf("without a car: %v", err)
	}
	for range 2 {
		w.ok(w.TakeCarJob(ctx, w.ours, j.ID, key(3)))
	}
	v := w.carView()
	if v.Job == nil || v.Job.ID != j.ID || v.Job.Pays != j.Pays || len(v.Jobs) != 0 || v.Job.Until != nil {
		t.Fatalf("after taking it: %+v", v)
	}
	if err := w.TakeCarJob(ctx, w.ours, w.carJobID(first, carPart), key(4)); !errors.Is(err, ErrHasCarJob) {
		t.Errorf("a second one: %v", err)
	}
	// Somebody can give it up and take it again.
	for range 2 {
		w.ok(w.LeaveCarJob(ctx, w.ours, j.ID, key(5)))
	}
	if err := w.LeaveCarJob(ctx, w.ours, j.ID, key(6)); !errors.Is(err, ErrCarJobGone) {
		t.Errorf("given up twice: %v", err)
	}
	w.ok(w.TakeCarJob(ctx, w.ours, j.ID, key(7)))
	// The goal alone is not enough: it has to fetch the papers first.
	if w.carView().Job.State == jobToStart {
		w.drivesCar(j.To, 8)
		if v := w.carView(); v.Job == nil || v.Job.State != jobToStart {
			t.Errorf("without the papers: %+v", v.Job)
		}
		w.drivesCar(*j.From, 9)
	}
	if v := w.carView(); v.Job == nil || v.Job.State != jobToGoal {
		t.Fatalf("with the papers: %+v", v.Job)
	}
	earned := func() int {
		return w.count(`SELECT coalesce(sum(e.amount), 0) FROM money_transaction m JOIN ledger_entry e ON e.transaction_id = m.id AND e.account = 'cash' WHERE m.kind = 'small_work'`)
	}
	if earned() != 0 {
		t.Error("it is paid too early")
	}
	w.drivesCar(j.To, 10)
	w.events()
	v = w.carView()
	if v.Job != nil || v.LastJob == nil || v.LastJob.ID != j.ID || v.LastJob.State != jobDone || sim.Money(earned()) != j.Pays {
		t.Errorf("after it: %+v, and %d is paid", v.LastJob, earned())
	}
	w.wantBooksInOrder()
	// In the same place, there are other ones some hours later, and the old one never comes back.
	w.clock.advance(w.Game.clock.Real(sim.CarJobsStay))
	before := w.carView().Jobs
	w.clock.advance(w.Game.clock.Real(sim.CarJobsStay))
	after := w.carView().Jobs
	for _, x := range after {
		if x.ID == j.ID || x.Pays > 0 && slices.ContainsFunc(before, func(y CarJob) bool { return y.ID == x.ID }) {
			t.Errorf("it is there again: %+v", x)
		}
	}
	// Whoever sells the car has no job any more.
	w.ok(w.TakeCarJob(ctx, w.ours, w.carJob(carPapers).ID, key(11)))
	_, err := w.SellCar(ctx, w.ours, w.car().Value, key(12))
	w.ok(err)
	if n := w.count(`SELECT count(*) FROM car_job WHERE ended_at IS NULL`); n != 0 {
		t.Errorf("%d jobs without a car", n)
	}
}

func (w *world) carJobID(v OwnerCarView, kind string) string {
	w.t.Helper()
	for _, j := range v.Jobs {
		if j.Kind == kind {
			return j.ID
		}
	}
	w.t.Fatalf("no job %s", kind)
	return ""
}

// The owner sees at a used truck what the mechanic would tell for money, and nothing more.
func TestTheOwnerLooksAtATruck(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	w.gift(w.rival, 100_000*sim.Euro)
	ad, _ := w.puts("viktor")
	w.exec(`UPDATE used_ad SET city_id = 'dresden' WHERE id = $1`, ad.ID)
	job := func() CarJob {
		t.Helper()
		for _, j := range w.carView().Jobs {
			if j.Ad != nil && *j.Ad == ad.ID {
				return j
			}
		}
		t.Fatalf("nobody can look at ad %d", ad.ID)
		return CarJob{}
	}
	j := job()
	if j.Pays != 0 || j.From != nil || j.Until == nil {
		t.Errorf("job = %+v", j)
	}
	for _, s := range story.Sellers {
		if strings.Contains(asText(t, j), s.Mechanic) {
			t.Errorf("the job says %q", s.Mechanic)
		}
	}
	w.ok(w.TakeCarJob(ctx, w.ours, j.ID, key(2)))
	if f := w.reads(w.ours, ad.ID).Check.Findings; f != nil {
		t.Errorf("before the owner is there, he knows %+v", f)
	}
	w.drivesCar(j.To, 3)
	if v := w.carView(); v.LastJob == nil || v.LastJob.State != jobDone || *v.LastJob.Ad != ad.ID {
		t.Fatalf("after it: %+v", v.LastJob)
	}
	_, err := w.CheckAd(ctx, w.rival, ad.ID, sim.CheckPrice, key(4))
	w.ok(err)
	ours, rival := w.reads(w.ours, ad.ID), w.reads(w.rival, ad.ID)
	if ours.Check.Findings == nil || asText(t, ours) != asText(t, rival) {
		t.Errorf("the owner knows %s, and the mechanic says %s", asText(t, ours), asText(t, rival))
	}
	if n := w.count(`SELECT count(*) FROM money_transaction WHERE kind = 'inspection'`); n != 1 {
		t.Errorf("%d checks are paid, want only that of the rival", n)
	}
	if slices.ContainsFunc(w.carView().Jobs, func(j CarJob) bool { return j.Ad != nil && *j.Ad == ad.ID }) {
		t.Error("he can look at it again")
	}

	// Somebody is quicker than the owner.
	ad, _ = w.puts("ivo")
	w.exec(`UPDATE used_ad SET city_id = 'prague' WHERE id = $1`, ad.ID)
	j = job()
	w.ok(w.TakeCarJob(ctx, w.ours, j.ID, key(5)))
	w.exec(`UPDATE used_ad SET starts_at = $2::timestamptz - interval '1 hour', ends_at = $2 WHERE id = $1`, ad.ID, w.clock.now())
	w.drivesCar(j.To, 6)
	if v := w.carView(); v.Job != nil || v.LastJob == nil || v.LastJob.State != jobGone {
		t.Errorf("the truck is gone: %+v, %+v", v.Job, v.LastJob)
	}
}

// A look at a place for a yard tells what one sees and what the company knows itself. It opens no city.
func TestTheOwnerLooksAtLand(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	j := w.carJob(carLand)
	visits := w.count(`SELECT count(*) FROM city_visit`)
	if j.Site == nil || j.Pays != 0 || len(j.Tells) != 0 {
		t.Fatalf("job = %+v", j)
	}
	w.ok(w.TakeCarJob(ctx, w.ours, j.ID, key(2)))
	w.drivesCar(j.To, 3)
	v := w.carView()
	if v.LastJob == nil || v.LastJob.State != jobDone || len(v.LastJob.Tells) != 3 || !strings.Contains(v.LastJob.Tells[1], "free") {
		t.Fatalf("after it: %+v", v.LastJob)
	}
	t.Logf("%s: %q", j.To.Name, v.LastJob.Tells)
	if n := w.count(`SELECT count(*) FROM city_visit`); n != visits {
		t.Error("the company has been in a city because of it")
	}
}

// carAtRandom lets somebody do something with a small car, see lifeAtRandom.
func (w *world) carAtRandom(g *Game, r *rand.Rand, company int64, nextKey func() string, note func(string, error) bool) {
	ctx, k := w.t.Context(), nextKey()
	v, err := g.OwnerCar(ctx, company)
	if !note("car", err) {
		return
	}
	if v.Car == nil {
		model, used, price := v.Offers.New[r.IntN(3)].Model, "", v.Offers.New[0].Price
		if m, _ := sim.CarByID(model); r.IntN(2) == 0 || len(v.Offers.Used) == 0 {
			price = m.Price
		} else {
			u := v.Offers.Used[r.IntN(len(v.Offers.Used))]
			model, used, price = "", u.ID, u.Price
		}
		for range 1 + r.IntN(2) {
			_, err = g.BuyCar(ctx, company, model, used, "Small", blue, price, k)
			note("car buy", err)
		}
		return
	}
	drive := func(to CarPlace) {
		q, err := g.QuoteCar(ctx, company, to.Lon, to.Lat)
		if note("car quote", err) && q.Why == nil {
			for range 1 + r.IntN(2) {
				note("car drive", g.DriveCar(ctx, company, q.ID, q.Cost.Sum, k))
			}
		}
	}
	switch n := r.IntN(20); {
	case n == 0:
		_, err := g.SellCar(ctx, company, v.Car.Value, k)
		note("car sell", err)
	case n == 1:
		note("car plate", g.SetCarPlate(ctx, company, fmt.Sprintf("CAR%d", r.IntN(3)), PlatePrice, k))
	case n == 2:
		note("car paint", g.PaintCar(ctx, company, "Other", CarColours{"#102030", "#ffffff"}, v.LookPrice, k))
	case v.Car.Trip != nil:
		if n < 6 {
			note("car turn", g.TurnCar(ctx, company, k))
		}
	case v.Job != nil && n < 5:
		note("car job left", g.LeaveCarJob(ctx, company, v.Job.ID, k))
	case v.Job != nil && v.Job.State == jobToStart:
		drive(*v.Job.From)
	case v.Job != nil:
		drive(v.Job.To)
	case len(v.Jobs) > 0 && n < 15:
		note("car job", g.TakeCarJob(ctx, company, v.Jobs[r.IntN(len(v.Jobs))].ID, k))
	default:
		list, err := g.CarSeen(ctx, company)
		if note("car seen", err) && len(list) > 0 {
			s := list[r.IntN(len(list))]
			drive(CarPlace{s.Lon, s.Lat, s.Name})
		}
	}
}

// Its plate is one as of any other vehicle: nobody else has the same, one can have an own text, and an admin can take
// that back.
func TestPlateOfTheCar(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.buysCar(1)
	before, cash := w.car().Plate, w.cash()
	if err := w.SetCarPlate(ctx, w.rival, "MYCAR", PlatePrice, key(2)); !errors.Is(err, ErrNoCar) {
		t.Errorf("without a car: %v", err)
	}
	for range 2 {
		w.ok(w.SetCarPlate(ctx, w.ours, "MYCAR", PlatePrice, key(3)))
	}
	if p := w.car().Plate; p.Text != "MYCAR" || p.Country != before.Country || w.cash() != cash-PlatePrice {
		t.Errorf("plate = %+v, and it has cost %d", p, cash-w.cash())
	}
	truck := w.has(w.rival, "regional", "berlin")
	w.give(func(tx pgx.Tx) error { return w.givePlates(ctx, tx, w.rival) })
	if err := w.SetPlate(ctx, w.rival, PlateOfTruck, truck, "MYCAR", PlatePrice, key(4)); !errors.Is(err, ErrPlateTaken) {
		t.Errorf("the same for a truck: %v", err)
	}
	company, err := w.ResetPlate(ctx, "MYCAR", func(pgx.Tx, PlateReset) error { return nil })
	if p := w.car().Plate; err != nil || company != w.ours || p != before {
		t.Errorf("after an admin: %+v, want %+v (%v)", p, before, err)
	}
}

// Whoever has been in a city with his own car can buy a yard there, as after a truck. Driving past is not enough, it
// counts only for him, and neither the visit nor the yard shows a market.
func TestAYardWhereTheOwnerHasBeen(t *testing.T) {
	w, _ := newCarWorld(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.gift(w.rival, 1_000_000*sim.Euro)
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
	price := w.yardPrices().price(sim.YardLand)
	buy := func(company int64, city string, k int) error {
		_, err := w.Game.BuyYard(ctx, company, city, "", price, key(k))
		return err
	}
	markets := sees()
	if err := buy(w.ours, "berlin", 2); !errors.Is(err, ErrNeverThere) || len(w.carView().Cities) != 0 {
		t.Fatalf("before anybody was there: %v, %v", err, w.carView().Cities)
	}
	at := w.atlas["berlin"].places[0]
	q, err := w.QuoteCar(ctx, w.ours, at.Lon, at.Lat)
	w.ok(err)
	w.ok(w.DriveCar(ctx, w.ours, q.ID, q.Cost.Sum, key(3)))
	w.clock.advance(time.UnixMilli(q.ArrivesAt).Sub(w.clock.now()) - time.Second)
	w.events()
	if err := buy(w.ours, "berlin", 4); !errors.Is(err, ErrNeverThere) {
		t.Errorf("just before he is there: %v", err)
	}
	w.clock.advance(2 * time.Second)
	w.events()
	if got := w.carView().Cities; !slices.Equal(got, []string{"berlin"}) {
		t.Errorf("he has been in %v", got)
	}
	if err := buy(w.ours, "kiel", 5); !errors.Is(err, ErrNeverThere) {
		t.Errorf("in another city: %v", err)
	}
	if err := buy(w.rival, "berlin", 6); !errors.Is(err, ErrNeverThere) {
		t.Errorf("for somebody else: %v", err)
	}
	// It stays so after the car is sold.
	_, err = w.SellCar(ctx, w.ours, w.car().Value, key(7))
	w.ok(err)
	w.ok(buy(w.ours, "berlin", 8))
	w.events()
	if now := sees(); !slices.Equal(now, markets) || w.count(`SELECT count(*) FROM city_visit WHERE city_id = 'berlin'`) != 0 {
		t.Errorf("he sees loads in %v, and before in %v", now, markets)
	}
	// And a vehicle is still enough without a car.
	w.visited(w.rival, "berlin")
	w.ok(buy(w.rival, "berlin", 9))
}
