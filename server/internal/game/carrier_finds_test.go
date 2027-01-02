package game

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/story"
)

func (w *world) sheds() []CarrierFind {
	w.t.Helper()
	list, err := w.CarrierFinds(w.t.Context(), w.ours)
	w.ok(err)
	return list
}

// writes lets somebody write to our company about something.
func (w *world) writes() (is bool) {
	w.t.Helper()
	w.give(func(tx pgx.Tx) error {
		owner, err := w.hearOfCarrierFind(w.t.Context(), tx, w.ours)
		is = owner == w.ours
		return err
	})
	return is
}

// flies gives our company a plane with some flights behind it.
func (w *world) flies(trips int) {
	w.t.Helper()
	id, err := w.BuyCarrier(w.t.Context(), w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(700))
	w.ok(err)
	for range trips {
		w.exec(`INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, meters, moved_ms, needs) VALUES ($1, 'prague-airport', 'vienna-airport', 'done', $2::timestamptz - interval '3 hours', 1000, 1000, $2, 1, 0, 1000, 1000, 1)`, id, w.clock.now())
	}
}

// From the letter to a plane that flies again, and whose customers pay more.
func TestAGreatFind(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	w.flies(sim.FindTrips - 1)
	if w.writes() {
		t.Fatal("somebody writes too early")
	}
	w.exec(`INSERT INTO carrier_trip (carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, meters, moved_ms, needs) SELECT carrier_id, from_stop, to_stop, state, departs_at, drive_ms, unload_ms, arrives_at, tonnes, cost, meters, moved_ms, needs FROM carrier_trip LIMIT 1`)
	if !w.writes() {
		t.Fatal("nobody writes")
	}
	f := w.sheds()[0]
	if f.State != "heard" || f.Type != "plane" || f.Line != "air" || f.Words != story.FindWords("plane") || f.Known != nil || f.Price != 4_000*sim.Euro || f.Until == nil || *f.Until != w.clock.now().Add(72*time.Hour).UnixMilli() || f.WayHours != 9 || !f.Barn.IsCovered || f.Barn.Done == nil || f.Steps == nil || f.CarrierID != nil || f.Shape != "wings" || f.City == "" {
		t.Fatalf("find = %+v", f)
	}
	if text := asText(t, f); strings.Contains(text, "air_old") || strings.Contains(text, "Beruška") {
		t.Errorf("it tells what it is: %s", text)
	}
	if w.writes() {
		t.Error("somebody writes about a second one")
	}
	for _, tc := range []struct {
		name string
		err  error
		want error
	}{
		{"for the rival", func() error { _, err := w.BuyCarrierFind(ctx, w.rival, f.ID, f.Price, key(1)); return err }(), ErrNotFound},
		{"for another price", func() error { _, err := w.BuyCarrierFind(ctx, w.ours, f.ID, 1, key(2)); return err }(), ErrOtherPrice},
		{"uncovered too early", func() error { _, err := w.UncoverCarrierFind(ctx, w.ours, f.ID); return err }(), ErrFindGone},
	} {
		if !errors.Is(tc.err, tc.want) {
			t.Errorf("%s: %v", tc.name, tc.err)
		}
	}
	before := w.cash()
	for range 2 {
		got, err := w.BuyCarrierFind(ctx, w.ours, f.ID, f.Price, key(3))
		w.ok(err)
		if got.State != "coming" || got.Until != nil || *got.ArrivesAt != w.clock.now().Add(9*time.Hour/4).UnixMilli() {
			t.Fatalf("find = %+v", got)
		}
	}
	if _, err := w.UncoverCarrierFind(ctx, w.ours, f.ID); !errors.Is(err, ErrNotHere) {
		t.Errorf("uncovered on its way: %v", err)
	}
	w.clock.advance(9 * time.Hour / 4)
	if _, err := w.RestoreCarrierFind(ctx, w.ours, f.ID, "wings", 7_500*sim.Euro, key(4)); !errors.Is(err, ErrCovered) {
		t.Errorf("restored under its blanket: %v", err)
	}
	sign := ""
	for range 2 {
		got, err := w.UncoverCarrierFind(ctx, w.ours, f.ID)
		w.ok(err)
		if got.State != "here" || got.Known == nil || got.Known.Model != "air_old" || got.Known.Name != "Beruška" || got.Known.Sign == "" || sign != "" && sign != got.Known.Sign || len(got.Steps) != 5 || got.Why != nil {
			t.Fatalf("find = %+v", got)
		}
		sign = got.Known.Sign
	}
	if _, err := w.RestoreCarrierFind(ctx, w.ours, f.ID, "boiler", 1, key(5)); err == nil {
		t.Error("a plane has a boiler")
	}
	sum := f.Price
	for i, n := range []int{3, 0, 4, 1, 2} {
		s := sim.FindSteps["plane"][n]
		for range 2 {
			got, err := w.RestoreCarrierFind(ctx, w.ours, f.ID, s.Step, s.Price, key(10+i))
			w.ok(err)
			if got.Work == nil || got.Work.Step != s.Step || got.Work.EndsAt != w.clock.now().Add(s.Takes/4).UnixMilli() || len(got.Barn.Done) != i {
				t.Fatalf("find = %+v", got)
			}
		}
		if i == 1 { // the server starts again in between
			w.again(LinesOn)
		}
		if _, err := w.RestoreCarrierFind(ctx, w.ours, f.ID, s.Step, s.Price, key(20+i)); !errors.Is(err, ErrStepDone) {
			t.Errorf("the same step once more: %v", err)
		}
		sum += s.Price
		w.waitUntil(w.clock.now().Add(s.Takes / 4).UnixMilli())
	}
	f = w.sheds()[0]
	if len(f.Barn.Done) != 5 || f.Work != nil || len(f.Steps) != 0 || f.CarrierID == nil || before-w.cash() != sum {
		t.Fatalf("find = %+v for %d, want %d", f, before-w.cash(), sum)
	}
	v := w.air()
	c := v.Carriers[slices.IndexFunc(v.Carriers, func(c CarrierView) bool { return c.ID == *f.CarrierID })]
	if c.Model != "air_old" || *c.Name != "Beruška" || c.Look.Main != "#d9dfe3" || c.Look.Scheme != "twotone" || c.Look.Extras == nil || c.Sign != sign || *c.Stop != f.Stop || *c.Value != sum || c.Lease != nil || len(v.Models) != 4 || !v.Models[3].IsOld || v.Models[3].ID != "air_old" || v.Models[3].Air == nil {
		t.Errorf("the plane = %+v, worth %v of %d, models %+v", c, *c.Value, sum, v.Models)
	}
	// Nobody sells it, and nobody writes about a second one.
	d, err := w.CarrierDealer()
	w.ok(err)
	if slices.ContainsFunc(d.Models, func(o CarrierOffer) bool { return strings.HasSuffix(o.ID, "_old") }) {
		t.Error("the dealer has an old one")
	}
	if _, err := w.AcquireCarrier(ctx, w.ours, CarrierPurchase{Model: "air_old", How: "buy", Name: "", Stop: "prague-airport"}, 0, key(30)); err == nil {
		t.Error("the dealer sells an old one")
	}
	if _, err := w.BuyCarrier(ctx, w.ours, "air", "air_old", "prague-airport", 0, key(31)); err == nil {
		t.Error("the line sells an old one")
	}
	if w.writes() {
		t.Error("somebody writes about a second plane")
	}

	w.exec(`DELETE FROM carrier_trip WHERE drive_ms = 1000`) // that never were

	// A quarter more for the loads that come with it.
	w.calm()
	w.exec(`UPDATE weather SET kind = 'clear', early_kind = 'clear', late_kind = 'clear'`)
	w.luck = luckIs(false, 0.5)
	o := v.Offers[slices.IndexFunc(v.Offers, func(o LineOrderView) bool { return o.From == f.Stop && o.Loads <= 2 })]
	first := o.Hire.First.Price * sim.Money(o.Loads)
	w.ok(w.TakeLineOrders(ctx, w.ours, []int64{o.ID}, true, first, key(40)))
	var order LineOrderView
	mine := func() LineOrderView { t.Helper(); return w.air().Orders[0] }
	w.waitUntil(*mine().Items[0].ArrivesAt)
	order = mine()
	p := w.takesOff(c.ID, CarrierOrder{Loads: ids(order, "inStore"), GoOn: new(true)}, 41)
	if p.Bonus != o.Pay/4 || p.Kmh != 230 || len(p.Late) != 0 {
		t.Errorf("plan = %+v, want a bonus of %d", p, o.Pay/4)
	}
	w.waitUntil(p.ArrivesAt)
	w.waitUntil(p.ArrivesAt + o.Hire.Last.Lasts + 1)
	if end := mine(); end.State != "done" || *end.Paid != o.Pay+o.Pay/4 {
		t.Errorf("the order = %+v, want %d", end, o.Pay+o.Pay/4)
	}
	w.clock.advance(findStays + time.Hour)
	if list := w.sheds(); len(list) != 0 {
		t.Errorf("finds = %+v", list)
	}
	w.wantBooksInOrder()
	w.wantLinesFit(ctx)
}

// An old locomotive takes coal, which costs the same by day and by night.
func TestASteamLocomotiveTakesCoal(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	w.gift(w.ours, 1_000_000*sim.Euro)
	id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", "prague-uhrineves", sim.Train.Usual().Price, key(1))
	w.ok(err)
	usual, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &w.rail(w.ours).Departures[0]})
	w.ok(err)
	w.exec(`UPDATE carrier SET model = 'rail_old'`)
	prices := map[sim.Money]bool{}
	for _, at := range w.rail(w.ours).Departures {
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &at})
		w.ok(err)
		prices[p.Energy.Per100] = true
		if p.Energy.Unit != "kg" || p.Energy.Buys != p.Energy.Needs || p.Kmh >= usual.Kmh || p.Bonus != 0 {
			t.Errorf("plan = %+v, %+v", p, p.Energy)
		}
	}
	if len(prices) != 1 || usual.Energy.Unit != "kWh" {
		t.Errorf("coal costs %v", prices)
	}
}
