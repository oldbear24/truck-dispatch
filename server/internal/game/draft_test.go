package game

import (
	"errors"
	"reflect"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func aLoad(id int64) DraftStep          { return DraftStep{Kind: StepLoad, FreightID: id} }
func drivesTo(to string) DraftStep      { return DraftStep{Kind: StepDrive, To: to} }
func restsUntil(at time.Time) DraftStep { return DraftStep{Kind: StepRest, Until: at.UnixMilli()} }

func (w *world) draft() DraftView {
	w.t.Helper()
	v, err := w.Draft(w.t.Context(), w.ours, 1)
	must(w.t, err)
	return v
}

func (w *world) drafts(steps ...DraftStep) DraftView {
	w.t.Helper()
	v, err := w.SaveDraft(w.t.Context(), w.ours, 1, w.draft().Version, steps)
	must(w.t, err)
	return v
}

func incomes(v DraftView) (list []sim.Money) {
	for _, s := range v.Steps {
		income := sim.Money(0)
		if s.Plan != nil {
			income = s.Plan.Income
		}
		list = append(list, income)
	}
	return list
}

func (w *world) bookDraft(k string) error {
	w.t.Helper()
	v := w.draft()
	return w.BookDraft(w.t.Context(), w.ours, 1, v.Version, incomes(v), k)
}

func states(v DraftView) (list []StepState) {
	for _, s := range v.Steps {
		list = append(list, s.State)
	}
	return list
}

// A draft shows the same sums as the next steps and the trips that come out of it, to the
// millisecond and to the cent: with loads, an empty drive and a rest.
func TestADraftGoesAsItSays(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE truck SET tank_ml = 2000000, tank_value = 300000`) // enough for all of them, because fuel has another price on another day
	w.dispatch(keyA)                                                  // to Hamburg
	w.clock.advance(7 * time.Minute)
	w.has(w.ours, "bozena", "kiel")
	w.has(w.ours, "bozena", "berlin") // so all markets are open
	first := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 3*day)
	second := w.offer("berlin", "dresden", 1_100*sim.Euro, 2*day, 2*day) // will be late because of the rest
	wakes := w.clock.now().Add(40 * time.Hour)
	before, cash := w.count(`SELECT count(*) FROM freight WHERE company_id IS NOT NULL`), w.cash()
	v := w.drafts(aLoad(first), drivesTo("berlin"), restsUntil(wakes), aLoad(second))
	if !slices.Equal(states(v), []StepState{StepOK, StepOK, StepOK, StepOK}) || v.Booked != 0 || v.Room != sim.NextLoads || v.Steps[2].Plan != nil || v.Steps[1].Time != nil {
		t.Fatalf("draft = %+v", v)
	}
	if w.count(`SELECT count(*) FROM freight WHERE company_id IS NOT NULL`) != before || w.cash() != cash || w.count(`SELECT count(*) FROM booking`) != 0 {
		t.Error("a draft has taken something")
	}
	a, b, c := *v.Steps[0].Plan, *v.Steps[1].Plan, *v.Steps[3].Plan
	if a.DepartsAt != w.truck().Trip.ArrivesAt || b.DepartsAt != a.ArrivesAt || b.Income != 0 || b.Profit >= 0 || b.To != "berlin" || c.DepartsAt != wakes.UnixMilli() || c.Penalty == 0 {
		t.Errorf("the trips are %+v\n%+v\n%+v", a, b, c)
	}
	late := v.Steps[3].Time
	if late.SpareMs >= 0 || late.Reason == nil || late.Reason.What != DelayPause || late.Reason.Step == nil || *late.Reason.Step != 3 || v.Sum.Late != 1 || *v.Sum.SpareMs != late.SpareMs {
		t.Errorf("the last load is late because of %+v, sum %+v", late.Reason, v.Sum)
	}
	if early := v.Steps[0].Time; early.SpareMs <= 0 || early.Reason != nil || early.Parts.DrivingMs == 0 || early.Parts.LoadingMs == 0 {
		t.Errorf("the first load has %+v", early)
	}
	if s := v.Sum; s.Profit != a.Profit+b.Profit+c.Profit || s.Meters != a.Meters+b.Meters+c.Meters || *s.EndsAt != c.ArrivesAt || *s.To != "dresden" || !reflect.DeepEqual(v.Sum, v.All) {
		t.Errorf("sum = %+v", s)
	}

	must(t, w.bookDraft(keyB))
	must(t, w.BookDraft(t.Context(), w.ours, 1, v.Version, incomes(v), keyB)) // again
	if v := w.draft(); len(v.Steps) != 0 || v.Booked != 3 || v.Version == 0 {
		t.Errorf("after the booking, the draft is %+v", v)
	}
	k := w.truck()
	if len(k.Steps) != 3 || k.Steps[0] != k.Next || k.Steps[2] != k.AfterNext || k.Steps[1].Kind != StepDrive || k.Steps[1].CancelFee != sim.CancelFee || k.Steps[2].RestsUntil == nil || *k.Steps[2].RestsUntil != wakes.UnixMilli() {
		t.Fatalf("the truck has %+v", k.Steps)
	}
	for i, q := range []Quote{a, b, c} {
		n := k.Steps[i]
		if n.DepartsAt != q.DepartsAt || n.ArrivesAt != q.ArrivesAt || n.Profit != q.Profit || !reflect.DeepEqual(n.Segments, q.Segments) {
			t.Errorf("step %d = %+v, in the draft %+v", i, n, q)
		}
	}
	if x := k.Steps[2].Time; !reflect.DeepEqual(x.Parts, late.Parts) || x.SpareMs != late.SpareMs || *x.Reason.Step != 2 {
		t.Errorf("the last load has %+v, in the draft %+v", x, late)
	}
	w.arrive()
	cash = w.cash()
	for i, q := range []Quote{a, b, c} {
		if i == 2 { // it waits in Berlin
			w.wantIn("berlin")
			if k := w.truck(); len(k.Steps) != 1 || k.Next == nil || k.Next.DepartsAt != wakes.UnixMilli() || k.Next.Profit != q.Profit {
				t.Fatalf("the truck waits with %+v", k)
			}
			if err := w.Dispatch(t.Context(), w.ours, Order{TruckID: 1, To: "kiel"}, keyC); !errors.Is(err, ErrHasPlan) {
				t.Errorf("another order for a truck that waits: %v", err)
			}
			w.clock.advance(wakes.Sub(w.clock.now()) - time.Second)
			w.events()
			w.wantIn("berlin")
			w.clock.advance(time.Second)
			w.events()
		}
		trip := w.truck().Trip
		if trip == nil || trip.DepartedAt != q.DepartsAt || trip.ArrivesAt != q.ArrivesAt || !reflect.DeepEqual(trip.Segments, q.Segments) {
			t.Fatalf("trip %d = %+v, in the draft %+v", i, trip, q)
		}
		w.arrive()
		if cash += q.Profit; w.cash() != cash {
			t.Errorf("%d EUR after trip %d, want %d", w.cash(), i, cash)
		}
	}
	w.wantIn("dresden")
}

// All or nothing: if a load is gone in the meantime, the draft stays, and the player hears which
// step it is.
func TestADraftIsBookedAsAWhole(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.has(w.ours, "bozena", "hamburg")
	first, second := w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 5*day), w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 5*day)
	v := w.drafts(aLoad(first), aLoad(second))
	if v.Room != sim.NextLoads+1 {
		t.Errorf("a truck that stands still has room for %d loads", v.Room)
	}
	if err := w.BookDraft(t.Context(), w.ours, 1, v.Version+1, incomes(v), keyA); !errors.Is(err, ErrOtherDraft) {
		t.Errorf("another version: %v", err)
	}
	if _, err := w.SaveDraft(t.Context(), w.ours, 1, v.Version-1, nil); !errors.Is(err, ErrOtherDraft) {
		t.Errorf("a change of an older version: %v", err)
	}
	more := incomes(v)
	more[1]++ // as if the load were late now
	var fails DraftFails
	if err := w.BookDraft(t.Context(), w.ours, 1, v.Version, more, keyA); !errors.As(err, &fails) || fails.Error() != "nothing was booked, because step 2 would be late now" {
		t.Errorf("a load that brings less: %v", err)
	}
	w.exec(`UPDATE freight SET company_id = $1 WHERE id = $2`, w.rival, second)
	err := w.BookDraft(t.Context(), w.ours, 1, v.Version, incomes(v), keyA)
	if !errors.As(err, &fails) || !slices.Equal(states(fails.Draft), []StepState{StepOK, StepGone}) || fails.Draft.Steps[1].Load == nil || fails.Draft.Steps[1].Load.To != "kiel" || fails.Draft.Version != v.Version {
		t.Errorf("a load that is gone: %v, %+v", err, fails.Draft)
	}
	if !w.onMarket(first) || w.truck().Trip != nil || w.count(`SELECT count(*) FROM booking`) != 0 {
		t.Error("a part of the draft was booked")
	}
	w.exec(`UPDATE freight SET company_id = NULL WHERE id = $1`, second)
	must(t, w.BookDraft(t.Context(), w.ours, 1, v.Version, incomes(v), keyA))
	w.wantTrip("hamburg")
	w.wantNext("kiel")
	if err := w.bookDraft(keyC); !errors.Is(err, ErrEmptyDraft) {
		t.Errorf("an empty draft: %v", err)
	}
	if _, err := w.Draft(t.Context(), w.rival, 1); !errors.Is(err, ErrNotFound) {
		t.Errorf("another company reads it: %v", err)
	}
}

// Only the first two next loads open a market. The third one does it when it moves up.
func TestTheThirdLoadOpensNoMarket(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA) // to Hamburg
	first := w.offer("hamburg", "kiel", 1_000*sim.Euro, 2*day, 9*day)
	w.book(first, keyB)
	second := w.offer("kiel", "berlin", 1_000*sim.Euro, 2*day, 9*day)
	w.book(second, keyC)
	third, hidden := w.offer("berlin", "dresden", 1_000*sim.Euro, 2*day, 9*day), w.offer("dresden", "prague", 1_000*sim.Euro, 9*day, 9*day)
	w.book(third, keyD)
	sees := func(id int64) bool {
		list, err := w.Market(t.Context(), w.ours)
		must(t, err)
		return slices.ContainsFunc(list, func(f Freight) bool { return f.ID == id })
	}
	if k := w.truck(); len(k.Steps) != 3 || !k.Steps[1].OpensMarket || k.Steps[2].OpensMarket {
		t.Errorf("the truck has %+v", k.Steps)
	}
	if sees(hidden) {
		t.Error("the third next load shows the loads of its goal")
	}
	if v := w.drafts(drivesTo("berlin")); v.Steps[0].State != StepOK || v.Room != 0 {
		t.Errorf("draft = %+v", v)
	}
	if _, err := w.SaveDraft(t.Context(), w.ours, 1, w.draft().Version, []DraftStep{aLoad(hidden)}); !errors.Is(err, ErrFreightGone) {
		t.Errorf("a draft with a load that nobody sees: %v", err)
	}
	if v, err := w.CompareDrafts(t.Context(), w.ours, []DraftOf{{1, []DraftStep{aLoad(hidden)}}}); err != nil || v[0].Steps[0].State != StepGone || v[0].Steps[0].Load != nil {
		t.Errorf("a comparison with a load that nobody sees: %+v, %v", v, err)
	}
	w.arrive()
	if !sees(hidden) {
		t.Error("the third next load has moved up and still hides the market")
	}
}

// Whoever books empty drives and gives them back, again and again, pays nothing and learns
// nothing.
func TestEmptyDrivesShowNothing(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.dispatch(keyA) // to Hamburg
	w.offer("dresden", "prague", 1_000*sim.Euro, 9*day, 9*day)
	knows := func() string {
		list, err := w.Market(t.Context(), w.ours)
		must(t, err)
		return asJSON(list)
	}
	market, cash := knows(), w.cash()
	give := func(stands bool) {
		t.Helper()
		for i, to := range []string{"dresden", "berlin", "dresden", "kiel", "dresden"} {
			steps := []DraftStep{drivesTo(to), restsUntil(w.clock.now().Add(8 * time.Hour)), drivesTo("hamburg")}
			if stands {
				steps = slices.Insert(steps, 0, restsUntil(w.clock.now().Add(5*time.Hour)))
			}
			w.drafts(steps...)
			must(t, w.bookDraft(key(100+10*i+w.count(`SELECT count(*) FROM booking`))))
			k := w.truck()
			if len(k.Steps) != 2 || k.Steps[0].CancelFee != 0 || k.Steps[0].OpensMarket || knows() != market {
				t.Fatalf("with a drive to %s, the company knows %s, and the truck has %+v", to, knows(), k.Steps)
			}
			w.clock.advance(time.Minute)
			w.events()
			must(t, w.CancelStep(t.Context(), w.ours, 1, k.Steps[0].Step, 0))
			if k := w.truck(); len(k.Steps) != 0 || w.cash() != cash || knows() != market {
				t.Fatalf("after giving back, the truck has %+v, and the company %d EUR", k.Steps, w.cash())
			}
		}
	}
	give(false)
	w.arrive()
	w.exec(`DELETE FROM freight WHERE vehicle = 'van'`)
	market, cash = knows(), w.cash()
	give(true)
	w.wantIn("hamburg")
	if w.count(`SELECT count(*) FROM truck WHERE looks_later_until IS NOT NULL`) != 0 {
		t.Error("the truck counts as one that has only looked")
	}
	w.dispatchTo("berlin", keyC) // it is free again
}

func (w *world) dispatchTo(to, k string) {
	w.t.Helper()
	must(w.t, w.Dispatch(w.t.Context(), w.ours, Order{TruckID: 1, To: to}, k))
	w.wantTrip(to)
}

// A rest can end earlier or later, or go away, and all of that is free.
func TestARestCanChange(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	morning := w.clock.now().Add(6 * time.Hour)
	w.drafts(restsUntil(morning), drivesTo("hamburg"), restsUntil(morning.Add(20*time.Hour)), drivesTo("kiel"))
	must(t, w.bookDraft(keyA))
	w.wantIn("prague")
	steps := w.truck().Steps
	if len(steps) != 2 || steps[0].DepartsAt != morning.UnixMilli() || steps[1].DepartsAt != morning.Add(20*time.Hour).UnixMilli() {
		t.Fatalf("steps = %+v", steps)
	}
	rest := func(step string, until *time.Time, k string) {
		t.Helper()
		must(t, w.SetRest(t.Context(), w.ours, 1, step, milli(until), k))
	}
	rest(steps[1].Step, nil, keyB)
	if s := w.truck().Steps; s[1].RestsUntil != nil || s[1].DepartsAt != s[0].ArrivesAt {
		t.Errorf("without the second rest, the steps are %+v", s)
	}
	later := morning.Add(time.Hour)
	rest(steps[0].Step, &later, keyC)
	w.clock.advance(6 * time.Hour)
	w.events() // the event of the old time
	w.wantIn("prague")
	rest(steps[0].Step, nil, keyD)
	w.wantTrip("hamburg")
	if k := w.truck(); k.Trip.DepartedAt != w.clock.now().UnixMilli() || len(k.Steps) != 1 {
		t.Errorf("the truck leaves with %+v", k)
	}
	w.clock.advance(time.Hour)
	w.events() // that of the second one
	w.wantTrip("hamburg")
	w.arrive()
	w.wantTrip("kiel")
}

// Each load that would be late says what the reason is.
func TestWhyALoadIsLate(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.has(w.ours, "bozena", "hamburg")
	w.has(w.ours, "bozena", "kiel")
	short := w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 3*time.Hour) // the drive alone takes longer
	good := w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 9*day)
	after := w.offer("hamburg", "prague", 1_000*sim.Euro, 2*day, 30*time.Hour)
	reason := func(steps ...DraftStep) *Delay {
		t.Helper()
		v, err := w.CompareDrafts(t.Context(), w.ours, []DraftOf{{1, steps}})
		must(t, err)
		return v[0].Steps[len(steps)-1].Time.Reason
	}
	if x := reason(aLoad(short)); x == nil || x.What != DelayRoad || *x.Step != 0 {
		t.Errorf("a load that nobody can bring in time is late because of %+v", x)
	}
	if x := reason(aLoad(good)); x != nil {
		t.Errorf("a load in time is late because of %+v", x)
	}
	if x := reason(restsUntil(w.clock.now().Add(time.Second)), aLoad(good), aLoad(after)); x == nil || x.What != DelayBefore || *x.Step != 1 {
		t.Errorf("a load after a long trip is late because of %+v", x)
	}
	w.dispatch(keyA)
	if x := reason(aLoad(after)); x == nil || x.What != DelayTrip || x.Step != nil {
		t.Errorf("a load for a truck on the road is late because of %+v", x)
	}
}

// At a stop on the road, a truck has to begin its plan at once.
func TestADraftFromAStop(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.exec(`UPDATE truck SET city_id = NULL, place_id = NULL, at_stop = '{"id": "w151347241", "kind": "fuel", "name": "", "near": "Veltrusy", "fuel": true, "lon": 14.33484, "lat": 50.26622, "city": "prague", "since": 0, "drivenMs": 0, "routeId": ""}' WHERE id = 1`)
	rest := restsUntil(w.clock.now().Add(time.Hour))
	if v := w.drafts(rest, drivesTo("hamburg")); !slices.Equal(states(v), []StepState{StepOK, StepImpossible}) {
		t.Errorf("a rest at a stop: %+v", v)
	}
	if err := w.bookDraft(keyA); !errors.As(err, new(DraftFails)) || w.count(`SELECT count(*) FROM booking`) != 0 {
		t.Errorf("booking it: %v", err)
	}
	v := w.drafts(drivesTo("hamburg"), restsUntil(w.clock.now().Add(30*time.Hour)), drivesTo("berlin"))
	if !slices.Equal(states(v), []StepState{StepOK, StepOK, StepOK}) || v.Steps[0].Plan.FromStop == nil || v.Steps[2].Plan.From != "hamburg" {
		t.Errorf("a drive from a stop: %+v", v)
	}
	must(t, w.bookDraft(keyB))
	w.wantTrip("hamburg")
	w.arrive()
	if k := w.truck(); k.CityID == nil || len(k.Steps) != 1 || k.Steps[0].DepartsAt != v.Steps[2].Plan.DepartsAt || k.Steps[0].Profit != v.Steps[2].Plan.Profit {
		t.Errorf("the truck waits with %+v", k)
	}
}

// What nobody can do does not stop the rest of a draft.
func TestADraftWithWrongSteps(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx, good := t.Context(), w.offer("prague", "hamburg", 1_000*sim.Euro, 2*day, 9*day)
	v := w.drafts(drivesTo("prague"), aLoad(good), aLoad(good), drivesTo("nowhere"), drivesTo("berlin"))
	if !slices.Equal(states(v), []StepState{StepImpossible, StepOK, StepImpossible, StepImpossible, StepOK}) || v.Steps[4].Plan.From != "hamburg" || v.Steps[0].Why == nil || v.Steps[1].Why != nil {
		t.Errorf("draft = %+v", v)
	}
	var fails DraftFails
	if err := w.bookDraft(keyA); !errors.As(err, &fails) || !w.onMarket(good) {
		t.Errorf("booking it: %v", err)
	}
	for _, step := range []DraftStep{{}, {Kind: "sleep"}, {Kind: StepLoad}, {Kind: StepDrive}, {Kind: StepRest}, restsUntil(w.clock.now().Add(49 * time.Hour)), {Kind: StepLoad, FreightID: good, To: "berlin"}, {Kind: StepDrive, To: "berlin", Fetch: 1}, {Kind: StepRest, Until: 1, To: "berlin"}} {
		if _, err := w.SaveDraft(ctx, w.ours, 1, w.draft().Version, []DraftStep{step}); !errors.As(err, new(Invalid)) {
			t.Errorf("%+v: %v", step, err)
		}
	}
	if _, err := w.SaveDraft(ctx, w.ours, 1, w.draft().Version, slices.Repeat([]DraftStep{drivesTo("berlin")}, draftLength+1)); !errors.As(err, new(Invalid)) {
		t.Errorf("a draft that is too long: %v", err)
	}
	if _, err := w.CompareDrafts(ctx, w.ours, slices.Repeat([]DraftOf{{TruckID: 1}}, draftsAtOnce+1)); !errors.As(err, new(Invalid)) {
		t.Errorf("too many drafts: %v", err)
	}
	if _, err := w.CompareDrafts(ctx, w.rival, []DraftOf{{TruckID: 1}}); !errors.Is(err, ErrNotFound) {
		t.Errorf("a draft for the truck of somebody else: %v", err)
	}
	w.exec(`UPDATE truck SET driver_id = NULL WHERE id = 1`)
	if v := w.draft(); v.Why == nil || *v.Why != ErrNoDriver.Error() || v.Steps[1].State != StepImpossible {
		t.Errorf("without a driver, the draft is %+v", v)
	}
}

// A rest at the end means that the truck stands still, so the dispatcher leaves it alone.
func TestARestAtTheEndKeepsTheDispatcherAway(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	w.hire(900)
	w.exec(`UPDATE truck SET is_planned = true WHERE id = 1`)
	until := w.clock.now().Add(30 * time.Hour)
	w.drafts(drivesTo("hamburg"), restsUntil(until))
	must(t, w.bookDraft(keyA))
	w.wantTrip("hamburg")
	w.arrive()
	w.exec(`DELETE FROM freight WHERE vehicle = 'truck'`)
	good := w.offer("hamburg", "kiel", 3_000*sim.Euro, 9*day, 9*day)
	must(t, w.SetDispatchRules(t.Context(), w.ours, 1, sim.DispatchRules{MinPerKm: 0, MaxEmptyKm: 0}))
	w.events()
	if k := w.truck(); k.CityID == nil || !w.onMarket(good) {
		t.Errorf("the dispatcher does not wait: %+v", k)
	}
	var off time.Time
	w.scan(&off, `SELECT hands_off_until FROM truck WHERE id = 1`)
	if !off.Equal(until) {
		t.Errorf("the dispatcher waits until %v, want %v", off, until)
	}
}

// The sentence counts the steps like the page: those that are booked come first.
func TestADraftNamesTheStepLikeThePage(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	ctx := t.Context()
	for _, city := range []string{"hamburg", "kiel", "berlin"} {
		w.has(w.ours, "bozena", city)
	}
	w.dispatch(keyA)
	w.book(w.offer("hamburg", "kiel", 1_000*sim.Euro, 9*day, 9*day), keyB)
	w.book(w.offer("kiel", "berlin", 1_000*sim.Euro, 9*day, 9*day), keyC)
	good := w.offer("berlin", "dresden", 1_000*sim.Euro, 9*day, 9*day)
	v := w.drafts(drivesTo("hamburg"), aLoad(good))
	if d := w.truck().Draft; d == nil || d.Steps != 2 || d.Version != v.Version || v.Booked != 2 {
		t.Errorf("the truck has a draft %+v, and the draft %d booked steps", d, v.Booked)
	}
	if list, err := w.Trucks(ctx, w.rival, 1); err != nil || list[0].Draft != nil {
		t.Errorf("others see the draft: %+v, %v", list[0].Draft, err)
	}
	says := func(want string, seen []sim.Money) {
		t.Helper()
		if err := w.BookDraft(ctx, w.ours, 1, w.draft().Version, seen, keyD); err == nil || !strings.HasPrefix(err.Error(), want) {
			t.Errorf("%v, want %s", err, want)
		}
	}
	more := incomes(v)
	more[1]++
	says("nothing was booked, because step 4 would be late now", more)
	w.exec(`UPDATE freight SET company_id = $1 WHERE id = $2`, w.rival, good)
	says("nothing was booked, because of step 4: ", incomes(v))
	w.exec(`UPDATE freight SET company_id = NULL WHERE id = $1`, good)

	// Also in the last moment: the load goes while the booking has begun already.
	steps, _, err := readDraft(ctx, w.db, w.ours, 1)
	must(t, err)
	s, err := w.sketch(ctx, w.ours, 1, steps)
	must(t, err)
	last := func(seen []sim.Money) error {
		return pgx.BeginFunc(ctx, w.db, func(tx pgx.Tx) error {
			return w.bookSteps(ctx, tx, w.ours, 1, v.Version, s, seen, []string{"berlin"})
		})
	}
	if err := last(more); err == nil || err.Error() != "nothing was booked, because step 4 would be late now" {
		t.Errorf("late in the last moment: %v", err)
	}
	w.exec(`UPDATE freight SET company_id = $1 WHERE id = $2`, w.rival, good)
	if err := last(incomes(v)); err == nil || !strings.HasPrefix(err.Error(), "nothing was booked, because of step 4: ") {
		t.Errorf("gone in the last moment: %v", err)
	}

	// Every change arrives on the other pages.
	told := 0
	w.OnNextChange = func(company, truck int64) {
		if company == w.ours && truck == 1 {
			told++
		}
	}
	w.drafts()
	if d := w.truck().Draft; told != 1 || d.Steps != 0 || d.Version != v.Version+1 {
		t.Errorf("%d messages after the draft was emptied, and it is %+v", told, d)
	}
}

// A truck goes on, in whatever order the database has the steps of its plan. With more than two of
// them, the numbers could meet for a moment, and then the truck stood at its goal for ever.
func TestALongPlanGoesOnInAnyOrder(t *testing.T) {
	for _, moved := range [][]int{{}, {2}, {3}, {2, 3}, {3, 2}, {4, 3, 2}, {1, 4, 2, 3}} {
		t.Run(strings.Trim(asJSON(moved), "[]"), func(t *testing.T) {
			w := newWorld(t)
			w.quiet()
			w.dispatch(keyA)
			w.drafts(drivesTo("kiel"), drivesTo("berlin"), drivesTo("hamburg"), drivesTo("prague"))
			must(t, w.bookDraft(keyB))
			for _, seq := range moved { // the row gets a new place, behind all others
				w.exec(`UPDATE booking SET fee = fee WHERE state = 'waiting' AND seq = $1`, seq)
			}
			for _, city := range []string{"kiel", "berlin", "hamburg", "prague"} {
				w.arrive()
				w.events()
				w.wantTrip(city)
			}
			if k := w.truck(); len(k.Steps) != 0 {
				t.Errorf("the truck still has %+v", k.Steps)
			}
		})
	}
}
