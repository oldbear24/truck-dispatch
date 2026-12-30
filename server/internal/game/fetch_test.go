package game

import (
	"errors"
	"math"
	"slices"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// stagesWithLegs are the kinds of all stages without the breaks, each with its leg.
func stagesWithLegs(segments []SegmentView) (list []string) {
	for _, s := range segments {
		if s.Kind != "break" && s.Kind != "rest" && !(s.Kind == "drive" && len(list) > 0 && list[len(list)-1] == "drive"+string(rune('0'+s.Leg))) {
			list = append(list, s.Kind+string(rune('0'+s.Leg)))
		}
	}
	return list
}

// until goes on to the end of the first stage of a kind.
func (w *world) until(kind string) {
	w.t.Helper()
	s := stageOf(w.truck().Trip.Segments, kind)
	w.clock.advance(time.UnixMilli(s.EndsAt).Sub(w.clock.now()))
	w.due()
}

func TestFetchATrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	tipper := w.trailer(sim.Tipper, "berlin")
	order := Order{TruckID: 1, Fetch: tipper}
	q, empty := w.quote(order), w.quote(Order{TruckID: 1, To: "berlin"})
	if q.From != "prague" || q.To != "berlin" || !slices.Equal(stagesWithLegs(q.Segments), []string{"drive0", "swap0"}) || q.Meters != empty.Meters || q.Costs.Fuel != empty.Costs.Fuel || q.Costs.Wages != empty.Costs.Wages+700 {
		t.Errorf("quote = %+v, and without a trailer %+v", q, empty)
	}
	if f := q.Fetches; f == nil || f.ID != tipper || f.Kind != sim.Tipper || f.City != "berlin" || f.After != 0 || q.Trailer.ID != ownTrailer || q.Trailer.Takes || q.Trailer.Leaves != nil {
		t.Errorf("quote = %+v", q.Behind)
	}
	for range 2 {
		must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	}
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, Fetch: 999}, keyA); !errors.Is(err, ErrKeyUsed) {
		t.Errorf("the same key for another trailer: %v", err)
	}
	// It waits for this truck, and nobody else can have it.
	if r := w.yard()[tipper]; *r.City != "berlin" || r.ReservedBy == nil || *r.ReservedBy != 1 {
		t.Errorf("the tipper is %+v", r)
	}
	other := w.has(w.ours, "bozena", "berlin")
	var none NoTrailer
	if _, err := w.Quote(t.Context(), w.ours, Order{TruckID: other, FreightID: w.need(sim.Tipper, "berlin", "kiel", 20)}); !errors.As(err, &none) || none.City != nil || none.ID != nil {
		t.Errorf("a load for the other truck: %v, %+v", err, none)
	}
	for name, err := range map[string]error{
		"fetch":  w.Dispatch(t.Context(), w.ours, Order{TruckID: w.has(w.ours, "bozena", "kiel"), Fetch: tipper}, keyB),
		"change": w.ChangeTrailer(t.Context(), w.ours, other, tipper, key(1)),
		"sell": func() error {
			w.exec(`UPDATE trailer SET paid = 100000 WHERE id = $1`, tipper)
			return w.SellTrailer(t.Context(), w.ours, tipper, key(2))
		}(),
	} {
		if !errors.Is(err, ErrTrailerBusy) {
			t.Errorf("%s one that is reserved: %v", name, err)
		}
	}
	k := w.truck()
	if k.Trailer == nil || *k.Trailer != sim.Curtain || k.Trip.Fetches == nil || k.Trip.Fetches.ID != tipper || k.Trip.Trailer.ID != ownTrailer || k.Trip.Trailer.Takes {
		t.Errorf("on the way there: %+v, %+v", *k.Trailer, k.Trip.Behind)
	}
	if r := w.asRival(); r.Trip.Fetches != nil || r.Trip.Trailer != nil {
		t.Errorf("a rival sees %+v", r.Trip.Behind)
	}
	// A next load counts with it.
	next := w.need(sim.Tipper, "berlin", "hamburg", 20)
	w.book(next, key(3))
	if n := w.truck().Next; n.Trailer.ID != tipper || n.Trailer.Takes || stageOf(n.Segments, "swap") != nil {
		t.Errorf("next load = %+v", n.Behind)
	}
	w.arrive()
	w.wantBehind(tipper, 1)
	w.wantStanding(ownTrailer, "berlin")
	if k := w.truck(); *k.Trailer != sim.Tipper || k.Trip == nil || k.Trip.Trailer.ID != tipper || k.Trip.Fetches != nil {
		t.Errorf("with the next load: %+v", k.Trip)
	}
	r, err := w.TripReport(t.Context(), w.ours, w.finished()[0].ID)
	if must(t, err); *r.Trailer != sim.Curtain || r.Fetched == nil || *r.Fetched != sim.Tipper || r.Cargo != nil {
		t.Errorf("report = %+v", r)
	}
	w.wantBooksInOrder()
}

func TestFetchATrailerForALoad(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	reefer := w.trailer(sim.Reefer, "berlin")
	w.has(w.ours, "bozena", "hamburg") // so that we see the loads there
	freight := w.need(sim.Reefer, "hamburg", "kiel", 20)
	order := Order{TruckID: 1, FreightID: freight}
	var none NoTrailer
	if _, err := w.Quote(t.Context(), w.ours, order); !errors.As(err, &none) || *none.City != "berlin" || *none.ID != reefer {
		t.Fatalf("without a trailer: %v, %+v", err, none)
	}
	order.Fetch = *none.ID
	q := w.quote(order)
	if len(q.Legs) != 3 || q.Legs[0].Loaded || q.Legs[1].Loaded || !q.Legs[2].Loaded || !slices.Equal(stagesWithLegs(q.Segments), []string{"drive0", "swap0", "drive1", "load2", "drive2", "unload2"}) {
		t.Fatalf("quote = %+v, %v", q.Legs, stagesWithLegs(q.Segments))
	}
	// The cooling needs 5% more fuel, but only from Berlin on.
	p := plan{crew: sim.Crew{Model: sim.ModelByID("bozena"), Driver: sim.Usual, Trailer: sim.TrailerOf(sim.Curtain)}, fetch: &fetching{Towed{Kind: sim.Reefer}, "berlin", 0}}
	for _, l := range q.Legs {
		p.legs = append(p.legs, leg{LegView: l})
	}
	if want, got := 0.05*float64(q.Legs[1].Meters+q.Legs[2].Meters)/float64(q.Meters), p.towing().Trailer.ExtraFuel; math.Abs(got-want) > 1e-9 {
		t.Errorf("%.4f more fuel, want %.4f", got, want)
	}
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	w.until("swap")
	w.wantBehind(reefer, 1)
	w.wantStanding(ownTrailer, "berlin")
	if k := w.truck(); *k.Trailer != sim.Reefer || k.Trip.Trailer.ID != reefer || k.Trip.Trailer.Takes || k.Trip.Fetches.City != "berlin" {
		t.Errorf("after the change: %+v", k.Trip.Behind)
	}
	if r := w.asRival(); *r.Trailer != sim.Reefer {
		t.Errorf("a rival sees a %s", *r.Trailer)
	}
	w.arrive()
	w.wantIn("kiel")
	w.wantBehind(reefer, 1)
	r := w.finished()[0]
	if *r.Trailer != sim.Reefer || r.Profit != q.Profit || r.Meters != q.Meters {
		t.Errorf("report = %+v, promised %+v", r, q)
	}
	w.wantBooksInOrder()
}

// The same as a next load. The way to the trailer can be the same road as that of the load.
func TestFetchATrailerWithANextLoad(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	tipper := w.trailer(sim.Tipper, "kiel")
	w.dispatch(keyA) // to Hamburg
	freight := w.need(sim.Tipper, "hamburg", "kiel", 20)
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: freight, Fetch: tipper}, keyB))
	n := w.truck().Next
	if n == nil || len(n.Legs) != 3 || n.Legs[0].RouteID != n.Legs[2].RouteID || n.Legs[0].Loaded || !n.Legs[2].Loaded || n.Fetches.ID != tipper || n.Trailer.ID != ownTrailer || !slices.Contains(stagesWithLegs(n.Segments), "swap0") {
		t.Fatalf("next load = %+v", n)
	}
	if r := w.yard()[tipper]; r.ReservedBy == nil || *r.ReservedBy != 1 {
		t.Errorf("the tipper is %+v", r)
	}
	w.arrive()
	k := w.truck()
	if k.Trip == nil || k.Trip.ArrivesAt != n.ArrivesAt || k.Trip.Fetches.ID != tipper || *k.Trailer != sim.Curtain {
		t.Fatalf("trip = %+v, promised %+v", k.Trip, n)
	}
	if r := w.yard()[tipper]; r.ReservedBy == nil || *r.ReservedBy != 1 {
		t.Errorf("on the way there, the tipper is %+v", r)
	}
	w.arrive()
	w.wantIn("kiel")
	w.wantBehind(tipper, 1)
	w.wantStanding(ownTrailer, "kiel")

	// Whoever cancels the load does not need the trailer any more.
	reefer := w.trailer(sim.Reefer, "berlin")
	w.visitSoon("prague")
	load := w.need(sim.Reefer, "prague", "kiel", 20)
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: load, Fetch: reefer}, key(5)))
	must(t, w.Cancel(t.Context(), w.ours, 1, load, sim.CancelFee))
	if r := w.yard()[reefer]; r.ReservedBy != nil {
		t.Errorf("after the end of the booking, the trailer is %+v", r)
	}
}

func (w *world) visitSoon(city string) {
	w.t.Helper()
	must(w.t, w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, To: city}, key(77)))
}

func TestFetchingIsRefused(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	here, there := w.trailer(sim.Tipper, "prague"), w.trailer(sim.Tipper, "berlin")
	coal, milk := w.need(sim.Tipper, "prague", "kiel", 20), w.need(sim.Reefer, "prague", "kiel", 20)
	van := w.has(w.ours, "flea", "prague")
	theirs := w.count(`SELECT id FROM trailer WHERE company_id = 2 LIMIT 1`)
	for name, tc := range map[string]struct {
		o    Order
		want error
	}{
		"one in the same city":         {Order{TruckID: 1, Fetch: here}, ErrTrailerHere},
		"one that does not exist":      {Order{TruckID: 1, Fetch: 999}, ErrNotFound},
		"one of somebody else":         {Order{TruckID: 1, Fetch: int64(theirs)}, ErrNotFound},
		"one behind a truck":           {Order{TruckID: 1, Fetch: ownTrailer}, ErrTrailerBusy},
		"with a van":                   {Order{TruckID: van, Fetch: there}, ErrNoTruck},
		"another city":                 {Order{TruckID: 1, Fetch: there, To: "kiel"}, Invalid("this trailer stands in another city")},
		"a kind as well":               {Order{TruckID: 1, Fetch: there, Trailer: sim.Reefer}, Invalid("choose one trailer, and not a kind as well")},
		"one that the load cannot use": {Order{TruckID: 1, FreightID: milk, Fetch: there}, Invalid("this load needs a cooling trailer")},
	} {
		if _, err := w.Quote(t.Context(), w.ours, tc.o); !errors.Is(err, tc.want) {
			t.Errorf("%s: %v, want %v", name, err, tc.want)
		}
	}
	// With a load, one that stands in the same city is simply the one that it takes.
	second := w.trailer(sim.Tipper, "prague")
	if q := w.quote(Order{TruckID: 1, FreightID: coal, Fetch: second}); q.Fetches != nil || q.Trailer.ID != second || !q.Trailer.Takes || len(q.Legs) != 1 {
		t.Errorf("quote = %+v", q.Behind)
	}
	// Somebody was faster.
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: w.has(w.ours, "bozena", "hamburg"), Fetch: there}, keyA))
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, Fetch: there}, keyB); !errors.Is(err, ErrTrailerBusy) {
		t.Errorf("the second one: %v", err)
	}
}

func TestChangeTheTrailerAtOnce(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	tipper, far := w.trailer(sim.Tipper, "prague"), w.trailer(sim.Tipper, "berlin")
	cash := w.cash()
	for range 2 {
		must(t, w.ChangeTrailer(t.Context(), w.ours, 1, tipper, key(1)))
	}
	w.wantBehind(tipper, 1)
	w.wantStanding(ownTrailer, "prague")
	ready := w.clock.now().Add(sim.SwapTime / 4)
	if k := w.truck(); k.Own.Busy == nil || *k.Own.Busy != (Busy{"trailer", ready.UnixMilli()}) || w.cash() != cash {
		t.Errorf("busy = %+v, and it has cost %d", k.Own.Busy, cash-w.cash())
	}
	if q := w.quote(Order{TruckID: 1, To: "berlin"}); q.DepartsAt != ready.UnixMilli() {
		t.Errorf("it leaves %v after the change begins", time.UnixMilli(q.DepartsAt).Sub(w.clock.now()))
	}
	if err := w.ChangeTrailer(t.Context(), w.ours, 1, far, key(2)); !errors.As(err, new(Invalid)) {
		t.Errorf("one in another city: %v", err)
	}
	if err := w.ChangeTrailer(t.Context(), w.rival, 1, tipper, key(3)); !errors.Is(err, ErrNotFound) {
		t.Errorf("a rival: %v", err)
	}
	w.clock.advance(sim.SwapTime / 4)
	if k := w.truck(); k.Own.Busy != nil {
		t.Errorf("after that, it is still busy: %+v", k.Own.Busy)
	}
	w.dispatch(keyA)
	if err := w.ChangeTrailer(t.Context(), w.ours, 1, ownTrailer, key(4)); !errors.Is(err, ErrBusy) {
		t.Errorf("on the road: %v", err)
	}
}

// Nothing goes wrong if the trip changes on its way to the trailer, or if an admin ends it.
func TestFetchingAndTheRestOfTheWorld(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	reefer := w.trailer(sim.Reefer, "berlin")
	w.has(w.ours, "bozena", "hamburg") // so that we see the loads there
	freight := w.need(sim.Reefer, "hamburg", "kiel", 20)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: freight, Fetch: reefer}, keyA))
	before := w.truck().Trip
	w.breakDownOn(0, 2*time.Hour, "belt")
	w.clock.advance(time.Hour)
	w.events()
	after := w.truck().Trip
	if after.ArrivesAt <= before.ArrivesAt || after.Fetches == nil || stageOf(after.Segments, "repair") == nil || stageOf(after.Segments, "swap").Leg != 0 {
		t.Errorf("after a breakdown: %v", stagesWithLegs(after.Segments))
	}
	must(t, w.MoveTruck(t.Context(), 1, "kiel", w.main("kiel"), func(pgx.Tx, TruckMove, string) error { return nil }))
	if r := w.yard()[reefer]; r.City == nil || *r.City != "berlin" || r.ReservedBy != nil {
		t.Errorf("after an admin has moved the truck, the trailer is %+v", r)
	}
	w.wantBehind(ownTrailer, 1)
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, Fetch: reefer}, keyB))
	w.arrive()
	w.wantBehind(reefer, 1)
	w.wantStanding(ownTrailer, "berlin")
}
