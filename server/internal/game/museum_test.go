package game

import (
	"errors"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func (w *world) museum() MuseumView {
	w.t.Helper()
	v, err := w.Museum(w.t.Context(), w.ours, w.home().ID)
	must(w.t, err)
	return v
}

func (v MuseumView) of(id int64) ExhibitView {
	for _, x := range v.Exhibits {
		if x.ID == id {
			return x
		}
	}
	return ExhibitView{}
}

func why(x ExhibitView) string {
	if x.Why == nil {
		return ""
	}
	return *x.Why
}

func TestTheMuseum(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	yard := w.home().ID
	if _, err := w.Museum(t.Context(), w.ours, yard); !errors.Is(err, ErrNoMuseum) {
		t.Errorf("err = %v", err)
	}
	if _, err := w.Museum(t.Context(), w.rival, yard); !errors.Is(err, ErrNotFound) {
		t.Errorf("err = %v", err)
	}
	w.exec(`UPDATE yard SET size = 'large' WHERE id = $1`, yard)
	w.stands(2, sim.Museum, 1)
	put := func(k int, stands ...int64) error {
		t.Helper()
		list := make([]*int64, len(stands))
		for i, id := range stands {
			if id != 0 {
				list[i] = &id
			}
		}
		_, err := w.SetStands(t.Context(), w.ours, yard, list, key(k))
		return err
	}
	// Whoever has only one truck needs it. For the first one, there must be two others.
	if v := w.museum(); why(v.of(1)) != string(needsTwo) || len(v.Stands) != 1 || v.Stands[0] != nil || v.Visitors != 5 || v.Entrance != 200 || v.of(1).Adds != 180 {
		t.Errorf("museum = %+v", v)
	}
	if err := put(1, 1); !errors.Is(err, needsTwo) {
		t.Errorf("err = %v", err)
	}
	ox := w.has(w.ours, "heavy", "prague")
	if v := w.museum(); why(v.of(1)) != string(needsTwo) || why(v.of(ox)) != "" {
		t.Errorf("museum = %+v", v)
	}
	third := w.has(w.ours, "regional", "hamburg")
	leased := func() int64 {
		w.earn(100_000 * sim.Euro)
		return w.acquire("lease", "van", 90)
	}()
	v := w.museum()
	if why(v.of(1)) != "" || why(v.of(third)) != string(inOtherCity) || v.of(leased).ID != 0 {
		t.Errorf("museum = %+v", v)
	}
	for _, bad := range [][]int64{{third}, {leased}, {999}, {}, {1, ox}} {
		if err := put(2, bad...); err == nil {
			t.Errorf("%v can stand there", bad)
		}
	}
	driver := w.vehicle(1).Driver.ID
	for range 2 {
		must(t, put(3, 1))
	}
	k := w.vehicle(1)
	if !k.IsShown || k.Driver != nil || k.Trailer != nil || *k.CityID != "prague" || *w.museum().Stands[0] != 1 {
		t.Errorf("vehicle = %+v", k)
	}
	if n := w.count(`SELECT count(*) FROM trailer WHERE comes_with = 1 AND city_id = 'prague' AND truck_id IS NULL`); n != 1 {
		t.Error("its trailer is gone")
	}
	// It needs no care there, whatever it looks like.
	w.exec(`UPDATE truck SET care = 'self', worn_meters = 50000000, worn_meter_tonnes = 850000000 WHERE id = 1`)
	if f, err := w.FleetCare(t.Context(), w.ours); err != nil || len(f.Vehicles[0].Due) != 0 || f.Vehicles[0].Due == nil || len(w.vehicle(1).Own.Care.Due) != 0 || w.vehicle(1).Own.Care.Way != sim.CareSelf {
		t.Errorf("care = %+v, %v", f, err)
	}
	guests := w.home().Plots[1].Guests
	if len(guests) != 1 || guests[0].Name != "Božena" || guests[0].Plate == nil || w.home().Plots[0].Guests != nil {
		t.Errorf("guests = %+v", guests)
	}
	if visit, err := w.VisitYards(t.Context(), w.ours); err != nil || len(visit.Yards[0].Plots[1].Guests) != 1 || visit.Yards[0].Plots[1].Guests[0].ID != 1 {
		t.Errorf("visit = %+v, %v", visit, err)
	}

	// It does nothing else now.
	if err := w.SetDriver(t.Context(), w.ours, 1, &driver); !errors.Is(err, ErrInMuseum) {
		t.Errorf("err = %v", err)
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "kiel"}, key(4)); !errors.Is(err, ErrInMuseum) {
		t.Errorf("err = %v", err)
	}
	if err := w.Sell(t.Context(), w.ours, 1, key(5)); !errors.Is(err, ErrInMuseum) {
		t.Errorf("err = %v", err)
	}
	if err := put(6, 0); err != nil {
		t.Error(err)
	}
	if k := w.vehicle(1); k.IsShown || k.Trailer == nil {
		t.Errorf("vehicle = %+v", k)
	}
	must(t, w.SetDriver(t.Context(), w.ours, 1, &driver))
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "kiel"}, key(7)))
	if x := w.museum().of(1); why(x) != string(onTheRoad) {
		t.Errorf("exhibit = %+v", x)
	}
	if err := put(8, 1); !errors.Is(err, onTheRoad) {
		t.Errorf("err = %v", err)
	}
	w.arrive()

	// Two change their places, and one leaves for another one.
	w.exec(`UPDATE building SET level = 2`)
	w.park(1, "prague")
	w.park(third, "prague")
	w.exec(`UPDATE truck SET meters = 300000000, before_years = 30 WHERE id = $1`, ox)
	if x := w.museum().of(ox); x.Adds != 100 || len(x.Because) != 2 {
		t.Errorf("exhibit = %+v", x)
	}
	more := w.has(w.ours, "regional", "prague")
	must(t, put(9, 1, ox, 0))
	must(t, put(10, ox, 0, 1))
	if v := w.museum(); *v.Stands[0] != ox || v.Stands[1] != nil || *v.Stands[2] != 1 || v.Visitors != 7 {
		t.Errorf("museum = %+v", v)
	}
	w.exec(`UPDATE truck SET gone_at = $2, city_id = NULL, place_id = NULL, driver_id = NULL WHERE id = $1`, more, w.clock.now())
	if err := put(11, ox, third, 1); !errors.Is(err, needsAnother) {
		t.Errorf("no truck is left: %v", err)
	}
	w.has(w.ours, "regional", "prague")
	must(t, put(12, ox, third, 1))

	// An admin can move one, and then it is not in the museum any more.
	must(t, w.MoveTruck(t.Context(), ox, "berlin", "", func(pgx.Tx, TruckMove, string) error { return nil }))
	if v := w.museum(); v.Stands[0] != nil || w.vehicle(ox).IsShown {
		t.Errorf("museum = %+v", v)
	}
	// Whoever tears it down has all of them in the yard.
	if _, err := w.TearDown(t.Context(), w.ours, yard, 2, key(13)); err != nil {
		t.Fatal(err)
	}
	if k := w.vehicle(1); k.IsShown || k.Trailer == nil {
		t.Errorf("vehicle = %+v", k)
	}
	w.wantBooksInOrder()
}

// Visitors pay for the time in which a vehicle has stood there, and it is a part of the bill.
func TestVisitorsPayByTheTime(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	yard := w.home().ID
	w.has(w.ours, "heavy", "prague")
	w.has(w.ours, "regional", "prague")
	w.stands(1, sim.Museum, 1)
	w.give(func(tx pgx.Tx) error { return w.openBooks(t.Context(), tx, w.ours, w.clock.now(), w.clock.now()) })
	bill := func() BooksView { return w.home().Books }
	costs := sim.Museum.Level(1).Costs
	if b := bill(); b.Earns != 0 || b.Costs != costs {
		t.Errorf("empty: %+v", b)
	}
	one := int64(1)
	set := func(k int, id *int64) {
		t.Helper()
		_, err := w.SetStands(t.Context(), w.ours, yard, []*int64{id}, key(k))
		must(t, err)
	}
	set(1, &one)
	const all = (200 + 180) * 5 * 7
	if b := bill(); b.Earns != all {
		t.Errorf("for the whole time: %+v, want %d", b, all)
	}
	week := time.Duration(w.between()) * time.Millisecond
	w.clock.advance(week / 4)
	w.PlayerIsHere(t.Context(), w.ours)
	set(2, nil)
	if b := bill(); b.Earns != all/4 {
		t.Errorf("for a quarter of it: %+v, want %d", b, all/4)
	}
	w.clock.advance(week / 4)
	set(3, &one)
	if b := bill(); b.Earns != all*3/4 {
		t.Errorf("for three quarters: %+v, want %d", b, all*3/4)
	}
	before := w.cash()
	w.clock.advance(week / 2)
	w.events()
	if got := w.cash() - before; got != all*3/4-costs {
		t.Errorf("the bill is %d, want %d", got, all*3/4-costs)
	}
	c, err := w.YardCatalogue(t.Context(), w.ours, 0)
	must(t, err)
	if l := c.Buildings[sim.Museum]; len(l) != 3 || l[0].Does["stands"] != 1 || l[2].Does["stands"] != 6 || c.Sizes[sim.SmallYard].Allows[sim.Museum].Level != 1 {
		t.Errorf("catalogue = %+v", l)
	}
	w.wantBooksInOrder()
}
