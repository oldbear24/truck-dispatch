package game

import (
	"errors"
	"fmt"
	"slices"
	"sync"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// need makes an offer that needs a kind of trailer.
func (w *world) need(kind sim.TrailerKind, from, to string, tonnes float64) int64 {
	w.t.Helper()
	id := w.offer(from, to, 1_800*sim.Euro, 200*time.Hour, 400*time.Hour)
	w.exec(`UPDATE freight SET trailer = $2, tonnes = $3, cargo = $4 WHERE id = $1`, id, kind, tonnes,
		map[sim.TrailerKind]string{sim.Curtain: "steel", sim.Reefer: "dairy", sim.Tipper: "coal", sim.Container: "containers"}[kind])
	return id
}

// yard returns the trailers of our company by id.
func (w *world) yard() map[int64]TrailerView {
	w.t.Helper()
	list, err := w.Trailers(w.t.Context(), w.ours)
	must(w.t, err)
	all := map[int64]TrailerView{}
	for _, r := range list {
		all[r.ID] = r
	}
	return all
}

func (w *world) wantStanding(id int64, city string) {
	w.t.Helper()
	if r := w.yard()[id]; r.City == nil || *r.City != city || r.Truck != nil {
		w.t.Errorf("trailer %d is %+v, want it in %s", id, r, city)
	}
}

func (w *world) wantBehind(id, truck int64) {
	w.t.Helper()
	if r := w.yard()[id]; r.Truck == nil || *r.Truck != truck || r.City != nil || r.ReservedBy != nil {
		w.t.Errorf("trailer %d is %+v, want it behind truck %d", id, r, truck)
	}
}

// ownTrailer is the one that came with our first truck.
const ownTrailer = 1

func TestEveryTruckComesWithATrailer(t *testing.T) {
	w := newWorld(t)
	w.earn(200_000 * sim.Euro)
	bought, leased := w.acquire("buy", "bozena", 1), w.acquire("lease", "regional", 2)
	w.acquire("lease", "van", 3)
	var got []string
	list, err := w.Trailers(t.Context(), w.ours)
	must(t, err)
	for _, r := range list {
		got = append(got, fmt.Sprint(r.Number, r.Kind, *r.Truck, *r.ComesWith, r.IsInherited, r.Value == nil, r.Lease == nil))
	}
	want := []string{fmt.Sprint(1, "curtain", 1, 1, true, true, true), fmt.Sprint(2, "curtain", bought, bought, false, true, true), fmt.Sprint(3, "curtain", leased, leased, false, true, true)}
	if !slices.Equal(got, want) {
		t.Errorf("trailers = %q, want %q", got, want)
	}
	// The rival sees only the kind behind our truck, and nothing of the trailers.
	trucks, err := w.Trucks(t.Context(), w.rival, 1)
	must(t, err)
	if k := trucks[0]; k.Trailer == nil || *k.Trailer != sim.Curtain {
		t.Errorf("a rival sees %+v", k)
	}
	if theirs, err := w.Trailers(t.Context(), w.rival); err != nil || len(theirs) != 1 || *theirs[0].Truck != 2 {
		t.Errorf("the rival has %+v, %v", theirs, err)
	}
}

// A load that needs another trailer brings a stage of its own at the start, and the
// old trailer stays in the city.
func TestChangingTheTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE route_cache SET drive_ms = 10800000`) // 3 hours, so that half an hour more needs no other rest
	reefer := w.trailer(sim.Reefer, "prague")
	w.trailer(sim.Reefer, "prague") // with a higher number
	order := Order{TruckID: 1, FreightID: w.need(sim.Reefer, "prague", "hamburg", 20)}
	q := w.quote(order)
	usual := w.quote(Order{TruckID: 1, FreightID: w.need(sim.Curtain, "prague", "hamburg", 20)})
	if q.Trailer == nil || q.Trailer.ID != reefer || q.Trailer.Kind != sim.Reefer || !q.Trailer.Takes || q.Trailer.Leaves == nil || *q.Trailer.Leaves != ownTrailer || q.Check != nil {
		t.Errorf("quote = %+v", q.Behind)
	}
	if s := q.Segments[0]; s.Kind != "swap" || s.Leg != 0 || s.EndsAt-s.StartsAt != (sim.SwapTime/4).Milliseconds() || s.DriveTo != 0 || q.Segments[1].Kind != "load" {
		t.Errorf("stages = %+v", q.Segments)
	}
	if u := usual.Trailer; u == nil || u.ID != ownTrailer || u.Takes || u.Leaves != nil || stageOf(usual.Segments, "swap") != nil {
		t.Errorf("without a change: %+v", usual.Behind)
	}
	// Half an hour of the wage, and 5% of the fuel for the cooling.
	if q.Costs.Wages != usual.Costs.Wages+700 || q.Costs.Fuel != usual.Costs.Fuel+(usual.Costs.Fuel+10)/20 || q.Costs.Tolls != usual.Costs.Tolls || q.ArrivesAt != usual.ArrivesAt+(sim.SwapTime/4).Milliseconds() {
		t.Errorf("costs = %+v, and usually %+v", q.Costs, usual.Costs)
	}
	w.wantStanding(reefer, "prague") // a quote changes nothing

	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	w.wantBehind(reefer, 1)
	w.wantStanding(ownTrailer, "prague")
	k := w.truck()
	if *k.Trailer != sim.Reefer || !equalJSON(k.Trip.Segments, q.Segments) || !equalJSON(k.Trip.Behind, q.Behind) || k.Trip.ArrivesAt != q.ArrivesAt {
		t.Errorf("trip = %+v, quoted %+v", k.Trip, q)
	}
	trucks, err := w.Trucks(t.Context(), w.rival, 1)
	must(t, err)
	if k := trucks[0]; *k.Trailer != sim.Reefer || k.Trip.Trailer != nil {
		t.Errorf("a rival sees %+v", k.Trip.Behind)
	}
	w.arrive()
	w.wantBehind(reefer, 1)
	list, err := w.FinishedTrips(t.Context(), w.ours)
	must(t, err)
	r, err := w.TripReport(t.Context(), w.ours, list[0].ID)
	if err != nil || *r.Trailer != sim.Reefer || r.Profit != q.Profit || !equalJSON(r.Segments, q.Segments) {
		t.Errorf("report = %+v, %v; quoted %+v", r, err, q)
	}
	// It stays behind the truck, and is needed no more. There is no normal one here.
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "hamburg", "kiel", 20)}, keyB); !isNoTrailer(err, sim.Curtain, "prague") {
		t.Errorf("a normal load with a reefer: %v", err)
	}
}

func isNoTrailer(err error, kind sim.TrailerKind, city string) bool {
	e, ok := errors.AsType[NoTrailer](err)
	return ok && e.Kind == kind && (city == "" && e.City == nil || e.City != nil && *e.City == city) && e.Error() != ""
}

func TestNoTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	order := Order{TruckID: 1, FreightID: w.need(sim.Tipper, "prague", "hamburg", 20)}
	refused := func(city string) {
		t.Helper()
		if _, err := w.Quote(t.Context(), w.ours, order); !isNoTrailer(err, sim.Tipper, city) {
			t.Errorf("quote: %v, want one in %q", err, city)
		}
		if err := w.Dispatch(t.Context(), w.ours, order, keyA); !isNoTrailer(err, sim.Tipper, city) || !w.onMarket(order.FreightID) {
			t.Errorf("dispatch: %v", err)
		}
	}
	refused("")
	w.trailer(sim.Tipper, "kiel")
	refused("kiel")
	w.trailer(sim.Tipper, "dresden")
	w.trailer(sim.Reefer, "prague")
	refused("dresden")
	// Those of somebody else are not ours.
	w.exec(`UPDATE trailer SET company_id = $1, number = 40 WHERE city_id = 'dresden'`, w.rival)
	refused("kiel")
	_, err := w.Quote(t.Context(), w.ours, order)
	if err.Error() != "This needs a tipper, and no free one stands in Prague. The nearest one is in Kiel." {
		t.Errorf("the player reads %q", err)
	}
}

// Two trucks want the only tipper at the same moment, again and again.
func TestTwoTrucksWantTheSameTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	second := w.anotherTruck("prague")
	for round := range 6 {
		tipper := w.trailer(sim.Tipper, "prague")
		var wg sync.WaitGroup
		errs := make([]error, 2)
		for i, truck := range []int64{1, second} {
			order := Order{TruckID: truck, FreightID: w.need(sim.Tipper, "prague", "hamburg", 20)}
			wg.Go(func() { errs[i] = w.Dispatch(t.Context(), w.ours, order, key(10*round+i)) })
		}
		wg.Wait()
		first, loser := errs[0], errs[1]
		winner := int64(1)
		if first != nil {
			first, loser, winner = loser, first, second
		}
		if first != nil || !isNoTrailer(loser, sim.Tipper, "") {
			t.Fatalf("round %d: %v and %v, want one of them without a trailer", round, errs[0], errs[1])
		}
		w.wantBehind(tipper, winner)
		if n := w.count(`SELECT count(*) FROM trailer WHERE truck_id IS NOT NULL AND company_id = 1`); n != 2 {
			t.Fatalf("%d trailers are behind two trucks", n)
		}
		w.clock.advance(20 * time.Hour)
		w.events()
		w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'kiel' WHERE kind = 'tipper'`)
		w.exec(`UPDATE trailer SET truck_id = comes_with, city_id = NULL WHERE company_id = 1 AND comes_with IS NOT NULL`)
		w.exec(`DELETE FROM lease; UPDATE trip SET trailer_id = NULL WHERE trailer_id IN (SELECT id FROM trailer WHERE kind = 'tipper')`)
		w.exec(`DELETE FROM trailer WHERE kind = 'tipper'`)
		w.park(1, "prague")
		w.park(second, "prague")
	}
}

// A next load reserves the trailer that it needs, until it begins or is cancelled.
func TestNextLoadReservesATrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA) // to Hamburg
	second := w.anotherTruck("hamburg")
	tipper := w.trailer(sim.Tipper, "hamburg")
	first := w.need(sim.Tipper, "hamburg", "kiel", 20)
	q := w.quote(next(first))
	if q.Trailer.ID != tipper || !q.Trailer.Takes || *q.Trailer.Leaves != ownTrailer || q.Segments[0].Kind != "swap" && q.Segments[1].Kind != "swap" {
		t.Fatalf("quote = %+v", q)
	}
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: first, TrailerID: tipper}, keyB))
	if r := w.yard()[tipper]; r.ReservedBy == nil || *r.ReservedBy != 1 || *r.City != "hamburg" {
		t.Errorf("trailer = %+v, want it reserved", r)
	}
	if n := w.truck().Next; n == nil || !equalJSON(n.Behind, q.Behind) || !equalJSON(n.Segments, q.Segments) || n.Profit != q.Profit {
		t.Errorf("next = %+v, quoted %+v", n, q)
	}
	other := Order{TruckID: second, FreightID: w.need(sim.Tipper, "hamburg", "berlin", 20)}
	if _, err := w.Quote(t.Context(), w.ours, other); !isNoTrailer(err, sim.Tipper, "") {
		t.Errorf("another truck wants it: %v", err)
	}
	// The one after it goes with the same trailer. It cannot count on the normal one,
	// which the truck leaves in Hamburg only later.
	if a := w.quote(next(w.need(sim.Tipper, "kiel", "berlin", 20))); a.Trailer.ID != tipper || a.Trailer.Takes {
		t.Errorf("after the next: %+v", a.Trailer)
	}
	if _, err := w.Quote(t.Context(), w.ours, next(w.need(sim.Curtain, "kiel", "hamburg", 20))); !isNoTrailer(err, sim.Curtain, "") {
		t.Errorf("a normal load after it: %v", err)
	}
	must(t, w.giveBack(w.ours, 1))
	if r := w.yard()[tipper]; r.ReservedBy != nil {
		t.Errorf("trailer = %+v, want it free", r)
	}
	must(t, w.Dispatch(t.Context(), w.ours, other, key(3)))
	w.wantBehind(tipper, second)
	if err := w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: first, TrailerID: tipper}, key(4)); !isNoTrailer(err, sim.Tipper, "") {
		t.Errorf("too late: %v", err)
	}
}

// The next trip begins by itself with the other trailer, also if the server was
// down in the meantime, and it costs what the player has seen.
func TestNextLoadChangesTheTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA)
	reefer := w.trailer(sim.Reefer, "hamburg")
	id := w.need(sim.Reefer, "hamburg", "kiel", 20)
	q := w.quote(next(id))
	w.book(id, keyB)
	w.clock.advance(30 * time.Hour)
	w.start(w.db)
	w.events()
	w.wantBehind(reefer, 1)
	w.wantStanding(ownTrailer, "hamburg")
	w.wantIn("kiel")
	list, err := w.FinishedTrips(t.Context(), w.ours)
	must(t, err)
	if r := list[0]; r.Profit != q.Profit || r.ArrivedAt != q.ArrivesAt || *r.Trailer != sim.Reefer || *list[1].Trailer != sim.Curtain {
		t.Errorf("trips = %+v, quoted %+v", list, q)
	}
	w.wantBooksInOrder()
}

// What the player has seen is what happens, or nothing.
func TestAnotherTrailerIsAnotherTrip(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	first, other := w.trailer(sim.Tipper, "prague"), w.trailer(sim.Tipper, "prague")
	id := w.need(sim.Tipper, "prague", "hamburg", 20)
	seen := w.quote(Order{TruckID: 1, FreightID: id}).Trailer.ID
	w.exec(`UPDATE trailer SET city_id = 'kiel' WHERE id = $1`, first)
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id, TrailerID: seen}, keyA); !errors.Is(err, ErrNewPlan) {
		t.Errorf("with a trailer that has gone: %v", err)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: id}, keyA)) // nobody has looked
	w.wantBehind(other, 1)
	// The dispatcher or another device has changed what the truck will pull.
	then := w.need(sim.Tipper, "hamburg", "kiel", 20)
	if err := w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: then, TrailerID: ownTrailer}, keyB); !errors.Is(err, ErrNewPlan) || !w.onMarket(then) {
		t.Errorf("a next load with another trailer than expected: %v", err)
	}
	must(t, w.BookAsSeen(t.Context(), w.ours, Order{TruckID: 1, FreightID: then, TrailerID: other}, keyB))
}

// An empty trip can move a trailer to another city.
func TestTakeATrailerAlong(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	reefer := w.trailer(sim.Reefer, "prague")
	order := Order{TruckID: 1, To: "kiel", Trailer: sim.Reefer}
	q := w.quote(order)
	if q.Trailer.ID != reefer || q.Segments[0].Kind != "swap" || q.TooHeavy != 0 || q.Costs.Fuel <= w.quote(Order{TruckID: 1, To: "kiel"}).Costs.Fuel {
		t.Errorf("quote = %+v", q)
	}
	must(t, w.Dispatch(t.Context(), w.ours, order, keyA))
	w.arrive()
	w.wantBehind(reefer, 1)
	w.wantStanding(ownTrailer, "prague")
	// Back without saying anything keeps it, and the same kind is no change.
	for _, kind := range []sim.TrailerKind{"", sim.Reefer} {
		if q := w.quote(Order{TruckID: 1, To: "prague", Trailer: kind}); q.Trailer.ID != reefer || q.Trailer.Takes {
			t.Errorf("with %q: %+v", kind, q.Trailer)
		}
	}
	for name, order := range map[string]Order{
		"nonsense":       {TruckID: 1, To: "prague", Trailer: "caravan"},
		"with a load":    {TruckID: 1, FreightID: w.need(sim.Reefer, "kiel", "berlin", 20), Trailer: sim.Reefer},
		"for a next one": {TruckID: 1, FreightID: 1, Next: true, Trailer: sim.Curtain},
	} {
		if _, err := w.Quote(t.Context(), w.ours, order); !isInvalid(err) {
			t.Errorf("%s: %v", name, err)
		}
	}
}

func isInvalid(err error) bool { _, ok := errors.AsType[Invalid](err); return ok }

// A change of the trailer is one of the facts of a trip, so everything before a
// trouble comes out as it was.
func TestTripWithAChangeIsWorkedOutAgain(t *testing.T) {
	w, stop := newWays(t)
	reefer := w.trailer(sim.Reefer, "prague")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Reefer, "prague", "hamburg", 20)}, keyA))
	before := w.truck().Trip
	w.clock.advance(3 * time.Minute) // in the middle of the change
	w.events()
	w.putTrouble(stop(6), 12*time.Hour, 60*time.Minute)
	w.events()
	after := w.truck().Trip
	if stageOf(after.Segments, "wait") == nil || !equalJSON(after.Segments[:2], before.Segments[:2]) || !equalJSON(after.Trailer, before.Trailer) || after.Trailer.ID != reefer {
		t.Fatalf("trip = %+v, before %+v", after, before)
	}
	w.ways()
	must(t, w.Answer(t.Context(), w.ours, w.question().ID, "around"))
	if k := w.truck().Trip; !equalJSON(k.Segments[:2], before.Segments[:2]) || len(k.Detours) != 1 {
		t.Errorf("trip = %+v", k)
	}
	costs := w.count(`SELECT fuel FROM trip`)
	usual := float64(sim.StandardRates.LitresPer100Km*float64(sim.StandardRates.FuelPerLitre)) * float64(w.truck().Trip.Meters) / 100_000
	if ratio := float64(costs) / usual; ratio < 1.049 || ratio > 1.051 {
		t.Errorf("the reefer needs %.3f times the fuel after the change, want 1.05", ratio)
	}
	w.arrive()
	w.wantBooksInOrder()
}

// Only a normal trailer finds a load in every city. So the way to one is always
// open, also for a company without money.
func TestNobodyIsStuckWithASpecialTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	reefer := w.trailer(sim.Reefer, "kiel")
	w.park(1, "kiel")
	w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'hamburg' WHERE id = 1`)
	w.exec(`UPDATE trailer SET truck_id = 1, city_id = NULL WHERE id = $1`, reefer)
	w.earn(-sim.Overdraft - w.cash())
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, keyA); !errors.Is(err, ErrNoMoney) {
		t.Errorf("without money to a city with no trailer: %v", err)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "hamburg"}, keyA))
	w.arrive()
	// Now it has no excuse any more, because it can change here and take any load.
	if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "prague", Trailer: sim.Curtain}, keyB); !errors.Is(err, ErrNoMoney) {
		t.Errorf("another empty trip: %v", err)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Curtain, "hamburg", "prague", 20)}, keyB))
	w.arrive()
	w.wantBehind(ownTrailer, 1)

	// Also a truck without any trailer finds one.
	w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'berlin' WHERE id = 1`)
	w.earn(-sim.Overdraft - w.cash())
	if q := w.quote(Order{TruckID: 1, To: "berlin"}); q.Trailer != nil {
		t.Errorf("quote = %+v", q)
	}
	if k := w.truck(); k.Trailer != nil {
		t.Errorf("truck = %+v", k)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "berlin"}, key(5)))
	w.arrive()
	q := w.quote(Order{TruckID: 1, FreightID: w.need(sim.Curtain, "berlin", "prague", 20)})
	if !q.Trailer.Takes || q.Trailer.Leaves != nil || q.Segments[0].Kind != "swap" {
		t.Errorf("quote = %+v", q)
	}
}

// All normal trailers are alike. A truck goes back with the one that it has, and
// the company keeps as many as it had trucks.
func TestTruckGoesBackWithANormalTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.earn(100_000 * sim.Euro)
	bought := w.acquire("buy", "regional", 1)
	must(t, w.SetDriver(t.Context(), w.ours, bought, new(w.driver(w.ours, "prague", 100))))
	theirs := int64(w.count(`SELECT id FROM trailer WHERE comes_with = ` + fmt.Sprint(bought)))
	reefer := w.trailer(sim.Reefer, "prague")

	// The new truck and Božena change their trailers.
	w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'prague' WHERE id IN (1, $1)`, theirs)
	w.exec(`UPDATE trailer SET truck_id = $2, city_id = NULL WHERE id = $1`, reefer, bought)
	w.exec(`UPDATE trailer SET truck_id = 1, city_id = NULL WHERE id = $1`, theirs)
	before := w.cash()
	if err := w.Sell(t.Context(), w.ours, bought, key(2)); !errors.Is(err, ErrWrongTrailer) || w.cash() != before || w.view(bought) == nil {
		t.Fatalf("selling it with a reefer: %v", err)
	}
	w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'prague' WHERE id = $1`, reefer)
	if err := w.Sell(t.Context(), w.ours, bought, key(2)); !errors.Is(err, ErrWrongTrailer) {
		t.Fatalf("selling it without a trailer: %v", err)
	}
	w.exec(`UPDATE trailer SET truck_id = $1, city_id = NULL WHERE id = 1`, bought)
	must(t, w.Sell(t.Context(), w.ours, bought, key(2)))
	yard := w.yard()
	if len(yard) != 2 || !yard[theirs].IsInherited || *yard[theirs].ComesWith != 1 || *yard[theirs].Truck != 1 || yard[reefer].Value == nil {
		t.Errorf("trailers = %+v, want the one behind Božena to be the one of the family now", yard)
	}
}

// A truck that nobody has paid for has to go, whatever is behind it.
func TestLeaseEndsWithAnotherTrailer(t *testing.T) {
	for name, tc := range map[string]struct {
		own    string // where the trailer that came with it is, empty behind our other truck
		stays  bool   // the company keeps a normal trailer more than it has trucks
		booked bool
	}{"free": {own: "kiel"}, "behind another truck": {stays: true}, "reserved": {own: "hamburg", booked: true, stays: true}} {
		t.Run(name, func(t *testing.T) {
			w := newWorld(t)
			w.quiet()
			w.earn(40_000 * sim.Euro)
			leased := w.acquire("lease", "regional", 1)
			own := int64(w.count(`SELECT id FROM trailer WHERE comes_with = ` + fmt.Sprint(leased)))
			tipper := w.trailer(sim.Tipper, "prague")
			w.exec(`UPDATE trailer SET truck_id = NULL, city_id = 'prague' WHERE truck_id = $1`, leased)
			w.exec(`UPDATE trailer SET truck_id = $2, city_id = NULL WHERE id = $1`, tipper, leased)
			switch {
			case tc.own == "":
				w.exec(`DELETE FROM trailer WHERE id = 1`) // so that no other one is free
				w.exec(`UPDATE trailer SET truck_id = 1, city_id = NULL WHERE id = $1`, own)
			case tc.booked:
				w.dispatch(keyA)
				w.exec(`UPDATE trailer SET kind = 'curtain', city_id = 'hamburg' WHERE id = $1`, own)
				w.exec(`UPDATE trailer SET kind = 'reefer' WHERE id = 1`)
				w.book(w.need(sim.Curtain, "hamburg", "berlin", 20), keyB)
			default:
				w.exec(`UPDATE trailer SET city_id = $2 WHERE id = $1`, own, tc.own)
			}
			w.exec(`UPDATE lease SET missed = 2 WHERE truck_id = $1`, leased)
			must(t, pgx.BeginFunc(t.Context(), w.db, func(tx pgx.Tx) error { return sendBack(t.Context(), tx, leased, w.clock.now()) }))
			w.events()
			if w.view(leased) != nil {
				t.Fatal("the truck is still there")
			}
			w.wantStanding(tipper, "prague")
			r, isThere := w.yard()[own]
			if isThere != tc.stays || isThere && (r.ComesWith != nil || r.Value != nil) {
				t.Errorf("its own trailer = %+v, there %v, want %v", r, isThere, tc.stays)
			}
			w.clock.advance(60 * time.Hour)
			w.events() // and the next load begins with it
			w.wantBooksInOrder()
		})
	}
}

// An admin moves a truck together with what is behind it.
func TestAdminMovesATruckWithItsTrailer(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	reefer := w.trailer(sim.Reefer, "prague")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, FreightID: w.need(sim.Reefer, "prague", "hamburg", 20)}, keyA))
	container := w.trailer(sim.Container, "hamburg")
	w.book(w.need(sim.Container, "hamburg", "kiel", 20), keyB)
	w.clock.advance(time.Hour)
	w.events()
	w.move("berlin")
	w.wantBehind(reefer, 1)
	w.wantStanding(ownTrailer, "prague")
	if r := w.yard()[container]; r.ReservedBy != nil {
		t.Errorf("trailer = %+v, want it free", r)
	}
}

// Whoever has only normal trailers never sees anything else: a normal load has the
// same plan as before there were trailers.
func TestVansHaveNoTrailers(t *testing.T) {
	w := newVanWorld(t)
	id := w.errand(w.main("prague"), kladno, 50*sim.Euro, 10*time.Hour, 20*time.Hour)
	q := w.quote(Order{TruckID: van, FreightID: id})
	if q.Trailer != nil || q.TooHeavy != 0 || q.Check != nil || stageOf(q.Segments, "swap") != nil {
		t.Errorf("quote = %+v", q)
	}
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: van, FreightID: id}, keyA))
	if k := w.vehicle(van); k.Trailer != nil || k.Trip.Trailer != nil {
		t.Errorf("van = %+v", k)
	}
	for _, f := range w.errands(w.ours) {
		if f.Trailer != nil || f.TooHeavy != 0 {
			t.Errorf("a small load needs %+v", f)
		}
	}
}
