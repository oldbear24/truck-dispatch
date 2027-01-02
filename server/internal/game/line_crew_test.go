package game

import (
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// joins puts somebody into a seat of a carrier, who is rested and there already.
func (w *world) joins(carrier int64, seat, role string, traits ...string) (id int64) {
	w.t.Helper()
	w.scan(&id, `INSERT INTO crew_member (company_id, role, name, age, face, home_city, wage, traits, carrier_id, seat, ready_at)
		VALUES ($1, $2, 'Jana ' || $4, 40, 8, 'prague', 100, $5, $3, $4, $6) RETURNING id`, w.ours, role, carrier, seat, append([]string{}, traits...), w.clock.now())
	return id
}

func (w *world) crew() CrewView {
	w.t.Helper()
	v, err := w.Crew(w.t.Context(), w.ours)
	w.ok(err)
	return v
}

func (w *world) member(id int64) CrewMemberView {
	w.t.Helper()
	list := w.crew().Members
	i := slices.IndexFunc(list, func(m CrewMemberView) bool { return m.ID == id })
	if i < 0 {
		w.t.Fatalf("person %d is not there: %+v", id, list)
	}
	return list[i]
}

// Whoever does nothing about it has hired people, and pays what every trip has cost before.
func TestHiredPeopleChangeNothing(t *testing.T) {
	w := newLines(t)
	id, _, _ := w.plannedTrain()
	v := w.rail(w.ours).Carriers[0]
	var energy int64
	w.scan(&energy, `SELECT energy_cost FROM carrier_trip`)
	if want := sim.Train.Cost(w.rail(w.ours).Meters, 4) + sim.Money(energy); v.Trip.Cost != want || len(v.Crew) != 2 || len(v.Trip.Crew) != 2 {
		t.Errorf("the trip costs %d, want %d: %+v", v.Trip.Cost, want, v)
	}
	for i, s := range v.Trip.Crew {
		if s.Role != "engineDriver" || s.Member != nil || s.Name != nil || v.Crew[i].Member != nil {
			t.Errorf("seat %+v", s)
		}
	}
	w.ok(w.CancelCarrierTrip(t.Context(), w.ours, id, key(70)))
	p, err := w.QuoteCarrier(t.Context(), w.ours, id, leaves(nil, w.rail(w.ours).Departures[1]))
	w.ok(err)
	if p.Crew.Saves != 0 || p.Crew.OwnAt != nil || p.Crew.AtAnchorMs != 0 || p.Crew.Seats[0].Price != p.Crew.Seats[0].HiredPrice || p.Cost != sim.Train.Cost(w.rail(w.ours).Meters, 0)+p.Energy.Price {
		t.Errorf("quote = %+v", p.Crew)
	}
	if _, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{DepartsAt: p2(p.DepartsAt), AtAnchor: true}); !errors.As(err, new(Invalid)) {
		t.Errorf("a train at anchor: %v", err)
	}
}

func p2(v int64) *int64 { return &v }

// roughly is for two amounts that only differ because energy comes in whole units.
func roughly(a, b sim.Money) bool { return max(a-b, b-a) <= 25*sim.Euro }

// From the advert to the first trip, and the rest after it.
func TestAnOwnCrewOnATrain(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	id, _, _ := w.plannedTrain()
	price := sim.Money(0)
	for _, a := range w.crew().Adverts {
		if a.Role == "engineDriver" {
			if price = a.Price; !a.CanPlace || a.Line != "rail" {
				t.Errorf("advert = %+v", a)
			}
		}
	}
	if err := w.AdvertiseCrew(ctx, w.ours, "engineDriver", price-1, key(1)); !errors.Is(err, ErrOtherPrice) {
		t.Errorf("for another price: %v", err)
	}
	cash := w.cash()
	for range 2 {
		w.ok(w.AdvertiseCrew(ctx, w.ours, "engineDriver", price, key(2)))
	}
	list := w.crew().Applicants
	if len(list) != sim.Applicants || w.cash() != cash-price || strings.Contains(asJSON(w.crew()), "hidden") {
		t.Fatalf("%d people have come for %d: %+v", len(list), cash-w.cash(), list)
	}
	if err := w.AdvertiseCrew(ctx, w.ours, "engineDriver", price, key(3)); !errors.Is(err, ErrCrewWaiting) {
		t.Errorf("while people wait: %v", err)
	}
	if _, err := w.HireCrew(ctx, w.rival, list[0].ID, key(4)); !errors.Is(err, ErrApplicant) {
		t.Errorf("the rival hires ours: %v", err)
	}
	one, err := w.HireCrew(ctx, w.ours, list[0].ID, key(5))
	w.ok(err)
	two, err := w.HireCrew(ctx, w.ours, list[1].ID, key(6))
	w.ok(err)
	w.exec(`UPDATE crew_member SET home_city = 'prague', city_id = 'prague', traits = '{}', hidden = 'saver', wage = 100`)
	w.exec(`UPDATE crew_member SET city_id = 'hamburg' WHERE id = $1`, two)
	if err := w.SetCrew(ctx, w.ours, id, "driver1", &one, key(7)); !errors.Is(err, ErrCrewOnTrip) {
		t.Errorf("with a plan: %v", err)
	}
	w.ok(w.CancelCarrierTrip(ctx, w.ours, id, key(8)))
	w.ok(w.SetCrew(ctx, w.ours, id, "driver1", &one, key(9)))
	w.ok(w.SetCrew(ctx, w.ours, id, "driver2", &two, key(10)))
	if err := w.SetCrew(ctx, w.rival, id, "driver1", nil, key(11)); !errors.Is(err, ErrNotFound) {
		t.Errorf("the rival: %v", err)
	}
	m := w.member(two)
	if m.Carrier == nil || *m.Carrier != id || *m.Seat != "driver2" || m.City != nil || m.ReadyAt == nil || *m.ReadyAt <= w.clock.now().UnixMilli() || len(m.Traits) != 0 {
		t.Fatalf("the second one comes by train: %+v", m)
	}

	// Too early for the second one. Somebody is hired for that seat.
	o := w.rail(w.ours).Orders[0]
	dep := w.rail(w.ours).Departures
	early, err := w.QuoteCarrier(ctx, w.ours, id, leaves(ids(o, "inStore"), w.clock.now().UnixMilli()))
	w.ok(err)
	if s := early.Crew.Seats; s[0].Member != nil && *s[0].Member != one || s[1].Member != nil || s[1].Why == nil || *s[1].Why != isComing || *s[1].ReadyAt < *m.ReadyAt || early.Crew.OwnAt == nil || *early.Crew.OwnAt != *s[1].ReadyAt {
		t.Errorf("before the second one is there: %+v", asJSON(early.Crew))
	}
	at := dep[slices.IndexFunc(dep, func(d int64) bool { return d > *m.ReadyAt })]
	p, err := w.QuoteCarrier(ctx, w.ours, id, leaves(ids(o, "inStore"), at))
	w.ok(err)
	w.ok(w.SetCrew(ctx, w.ours, id, "driver1", nil, key(40)))
	w.ok(w.SetCrew(ctx, w.ours, id, "driver2", nil, key(41)))
	hired, err := w.QuoteCarrier(ctx, w.ours, id, leaves(ids(o, "inStore"), at))
	w.ok(err)
	w.ok(w.SetCrew(ctx, w.ours, id, "driver1", &one, key(42)))
	w.exec(`UPDATE crew_member SET carrier_id = $2, seat = 'driver2', city_id = NULL WHERE id = $1`, two, id)
	usual := hired.Cost
	if s := p.Crew.Seats; s[0].Member == nil || s[1].Member == nil || s[0].Price >= s[0].HiredPrice || !roughly(p.Crew.Saves, usual-p.Cost) || p.Crew.Saves < 200*sim.Euro || p.Crew.OwnAt != nil {
		t.Fatalf("with both: %d instead of %d, %s", p.Cost, usual, asJSON(p.Crew))
	}
	cash = w.cash()
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, leaves(ids(o, "inStore"), at), p.Cost, key(12))
	w.ok(err)
	if err := w.DismissCrew(ctx, w.ours, one, key(13)); !errors.Is(err, ErrCrewAway) {
		t.Errorf("dismissed with a plan: %v", err)
	}
	if w.cash() != cash-p.Cost {
		t.Errorf("paid %d, want %d", cash-w.cash(), p.Cost)
	}
	for w.rail(w.ours).Carriers[0].Trip != nil {
		w.waitUntil(w.clock.now().Add(5 * time.Minute).UnixMilli())
	}
	// Both have made their first trip, are tired now, and somebody else has to drive back at once.
	c := w.rail(w.ours).Carriers[0]
	a, b := w.member(one), w.member(two)
	if *c.Stop != "hamburg-billwerder" || a.Trips != 1 || a.Knows != 1 || a.RestedAt == nil || b.RestedAt == nil || *a.Carrier != id {
		t.Errorf("after the trip: %+v, %+v", a, b)
	}
	kinds := map[string]int{}
	for _, x := range w.crew().Messages {
		kinds[x.Kind]++
		if x.Carrier != id || x.Text == "" || x.Name == "" || x.IsRead {
			t.Errorf("message %+v", x)
		}
	}
	if kinds["change"] != 1 || kinds["emergency"] != 1 || kinds["arrived"] != 1 {
		t.Errorf("messages = %v", kinds)
	}
	w.ok(w.ReadCrewMessages(ctx, w.ours, w.crew().Messages[0].ID))
	if !w.crew().Messages[0].IsRead {
		t.Error("nobody has read it")
	}
	dep = w.rail(w.ours).Departures
	back, err := w.QuoteCarrier(ctx, w.ours, id, leaves(nil, dep[0]))
	w.ok(err)
	if s := back.Crew.Seats[0]; s.Member != nil || s.Why == nil || *s.Why != isTired || back.Crew.Saves != 0 {
		t.Errorf("tired people go back at once: %s", asJSON(back.Crew))
	}
	later := dep[slices.IndexFunc(dep, func(d int64) bool { return d >= *back.Crew.OwnAt })]
	if back, err = w.QuoteCarrier(ctx, w.ours, id, leaves(nil, later)); err != nil || back.Crew.Seats[0].Member == nil || back.Crew.Seats[1].Member == nil {
		t.Errorf("after the rest: %s, %v", asJSON(back.Crew), err)
	}
	// The secret shows after some trips.
	w.exec(`UPDATE crew_member SET trips = $1`, sim.NoticedAfter)
	if m := w.member(one); len(m.Traits) != 1 || m.Traits[0].ID != "saver" {
		t.Errorf("after %d trips: %+v", sim.NoticedAfter, m.Traits)
	}
	w.ok(w.DismissCrew(ctx, w.ours, one, key(14)))
	if n := len(w.crew().Members); n != 1 || w.rail(w.ours).Carriers[0].Crew[0].Member != nil {
		t.Errorf("%d people are left", n)
	}
	w.wantBooksInOrder()
}

// Who sits where, when people change.
func TestSeatsOfACarrier(t *testing.T) {
	w := newAir(t, LinesOn)
	ctx := t.Context()
	price := sim.Plane.Usual().Price
	a, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", price, key(1))
	w.ok(err)
	b, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "vienna-airport", price, key(2))
	w.ok(err)
	captain, other, officer := w.joins(a, "captain", "captain"), w.joins(b, "captain", "captain"), w.joins(a, "firstOfficer", "firstOfficer")
	for name, x := range map[string]struct {
		seat   string
		member int64
		want   error
	}{
		"a first officer as captain": {"captain", officer, ErrNotForSeat}, "no such seat": {"driver1", captain, nil}, "no such person": {"captain", 999, ErrNotFound}, "a pupil with a licence": {"pupil", captain, nil},
	} {
		if err := w.SetCrew(ctx, w.ours, a, x.seat, &x.member, key(int(x.member)+100)); err == nil || x.want != nil && !errors.Is(err, x.want) {
			t.Errorf("%s: %v", name, err)
		}
	}
	// The captain of the other plane comes here. The one from here waits in Prague, and the other
	// plane has hired people.
	for range 2 {
		w.ok(w.SetCrew(ctx, w.ours, a, "captain", &other, key(3)))
	}
	if m, n := w.member(captain), w.member(other); m.Carrier != nil || *m.City != "prague" || n.ReadyAt == nil || *n.Carrier != a {
		t.Errorf("%+v and %+v", m, n)
	}
	v := w.air()
	if c := v.Carriers[1].Crew[0]; c.Member != nil {
		t.Errorf("the other plane has %+v", c)
	}
	w.ok(w.SetCrew(ctx, w.ours, a, "captain", nil, key(4)))
	if m := w.member(other); m.Carrier != nil || *m.City != "prague" {
		t.Errorf("after getting out: %+v", m)
	}
	// Two planes have room for two captains, and one more.
	for _, x := range w.crew().Adverts {
		if x.Role == "captain" && !x.CanPlace {
			t.Errorf("advert = %+v", x)
		}
	}
	w.exec(`INSERT INTO crew_member (company_id, role, name, age, face, home_city, wage, traits, city_id, ready_at, free_at) SELECT company_id, role, 'Third', age, face, home_city, wage, traits, 'prague', ready_at, free_at FROM crew_member WHERE id = $1`, captain)
	if err := w.AdvertiseCrew(ctx, w.ours, "captain", 400*sim.Euro, key(5)); !errors.Is(err, ErrManyCrew) {
		t.Errorf("a fourth captain: %v", err)
	}
}

// A careful use of fuel shows in the fuel of a flight, and a crew may fly about four times a day.
func TestAnOwnCrewInAPlane(t *testing.T) {
	w := newAir(t, LinesOn)
	w.luck = luckIs(false, 0.5)
	id, o := w.readyPlane()
	usual, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{Loads: ids(o, "toStop")})
	w.ok(err)
	w.joins(id, "captain", "captain", "saver", "pullover")
	w.joins(id, "firstOfficer", "firstOfficer", "saver")
	own, err := w.QuoteCarrier(t.Context(), w.ours, id, CarrierOrder{Loads: ids(o, "toStop")})
	w.ok(err)
	if own.Fuel.WayKg >= usual.Fuel.WayKg || !roughly(own.Crew.Saves, usual.Cost-own.Cost) || own.Crew.Saves < 300*sim.Euro || own.ArrivesAt <= usual.ArrivesAt {
		t.Errorf("with hired people %d for %+v, with own ones %d for %+v, %s", usual.Cost, usual.Fuel, own.Cost, own.Fuel, asJSON(own.Crew))
	}
	flights, order := 0, CarrierOrder{Loads: ids(o, "toStop")}
	for {
		p, err := w.QuoteCarrier(t.Context(), w.ours, id, order)
		w.ok(err)
		if p.Crew.Seats[0].Member == nil {
			if *p.Crew.Seats[0].Why != isTired {
				t.Errorf("seat = %+v", p.Crew.Seats[0])
			}
			break
		}
		w.takesOff(id, order, 50+flights)
		w.untilLanding()
		order = CarrierOrder{}
		if flights++; flights > 9 {
			break
		}
	}
	if flights != 4 {
		t.Errorf("%d flights in a row", flights)
	}
}

// A boat without a second crew stands still in the nights, in its time table and in everything that
// happens.
func TestABoatAtAnchor(t *testing.T) {
	t.Run("without trouble", func(t *testing.T) { boatAtAnchor(t, false, false) })
	t.Run("with engine trouble", func(t *testing.T) { boatAtAnchor(t, true, false) })
	t.Run("with others at the narrow bends", func(t *testing.T) { boatAtAnchor(t, false, true) })
	t.Run("with everything", func(t *testing.T) { boatAtAnchor(t, true, true) })
}

func boatAtAnchor(t *testing.T, strikes, isReal bool) {
	w := newRiver(t, LinesOn)
	if isReal {
		w.real()
		w.fuelSecret = []byte("somebody comes at the bends") // in some worlds, nobody would
	}
	w.luck = luckIs(strikes, 0.5)
	id := w.buysBoat("dresden-alberthafen")
	o := w.bigOrder("dresden-alberthafen", 10, 25, 30)
	order := CarrierOrder{Loads: ids(o, "inStore")}
	sailing, err := w.QuoteCarrier(t.Context(), w.ours, id, order)
	w.ok(err)
	order.AtAnchor = true
	hired, err := w.QuoteCarrier(t.Context(), w.ours, id, order)
	w.ok(err)
	if hired.Cost >= sailing.Cost || !isReal && hired.ArrivesAt-sailing.ArrivesAt != hired.Crew.AtAnchorMs || hired.Crew.AtAnchorMs < (10*time.Hour/4).Milliseconds() || len(hired.Crew.Seats) != 2 || len(sailing.Crew.Seats) != 4 {
		t.Errorf("day and night %d until %d, at anchor %d until %d, %s", sailing.Cost, sailing.ArrivesAt, hired.Cost, hired.ArrivesAt, asJSON(hired.Crew))
	}
	w.joins(id, "skipper", "skipper")
	w.joins(id, "deckhand", "deckhand")
	p := w.leavesAs(id, order, 40)
	if p.Cost >= hired.Cost || p.Crew.Seats[0].Member == nil {
		t.Errorf("with own people %d: %s", p.Cost, asJSON(p.Crew))
	}
	var last CarrierTripView
	for i := 0; ; i++ {
		x := w.river().Carriers[0].Trip
		if x == nil {
			break
		}
		if i > 3000 {
			t.Fatalf("it never arrives: %+v", x)
		}
		w.wantParts(x)
		for _, part := range x.Parts {
			moves := part.FromMeters != part.ToMeters
			middle := w.Game.clock.Game(time.UnixMilli((part.StartsAt + part.EndsAt) / 2))
			if _, night := sim.AtAnchor(middle, sim.AnchorFor); moves && night {
				t.Fatalf("it sails at %v: %+v", middle, part)
			}
			if km := float64(max(part.ToMeters-part.FromMeters, part.FromMeters-part.ToMeters)) / 1000; moves && part.EndsAt-part.StartsAt > 60_000 {
				if kmh := km / (float64(part.EndsAt-part.StartsAt) / 3_600_000 * 4); kmh < 9 || kmh > 14 {
					t.Fatalf("it sails at %.1f km/h: %+v", kmh, part)
				}
			}
		}
		last = *x
		w.waitUntil(min(w.clock.now().Add(5*time.Minute).UnixMilli(), max(x.ArrivesAt, w.clock.now().UnixMilli()+1)))
	}
	if late := last.ArrivesAt - p.ArrivesAt; strikes != (last.Emergency != nil) || !strikes && late != 0 || strikes && (late <= 0 || late > (20*time.Hour/4).Milliseconds()) { // a part of the repair can be in the night
		t.Errorf("it is %d ms late: %+v", late, last.Emergency)
	}
	// Every stop that the quote knew is in the time table, as long as it was said, also if a night comes
	// in the middle of it.
	stood := map[int64]int64{}
	for _, part := range last.Parts {
		if part.Stay != nil {
			stood[part.FromMeters] += part.EndsAt - part.StartsAt
		}
	}
	for _, s := range p.Way.Stays {
		if strikes && isReal && s.StartsAt+s.Lasts > last.Emergency.At {
			continue // after that, it waits for others
		}
		found := false
		for at, lasted := range stood {
			found = found || max(at-s.Meters, s.Meters-at) < 50 && max(lasted-s.Lasts, s.Lasts-lasted) < 50
		}
		if !found {
			t.Errorf("no stop like %+v in %v", s, stood)
		}
	}
	if !(strikes && isReal) && len(stood) != len(p.Way.Stays) || (len(stood) > 0) != isReal {
		t.Errorf("it stands at %v, and the quote has %+v", stood, p.Way.Stays)
	}
	nights := 0
	for _, m := range w.crew().Messages {
		if m.Kind == "night" {
			nights++
		}
	}
	if nights == 0 {
		t.Errorf("no word from the nights: %+v", w.crew().Messages)
	}
}

// A truck driver learns to drive a train, and can go back.
func TestATruckDriverLearnsAnotherJob(t *testing.T) {
	w := newLines(t)
	ctx := t.Context()
	price := w.rail(w.ours).Models[1].Price
	id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", "prague-uhrineves", price, key(1))
	w.ok(err)
	truck := w.has(w.ours, "bozena", "prague")
	var driver, owner int64
	w.scan(&driver, `SELECT driver_id FROM truck WHERE id = $1`, truck)
	w.scan(&owner, `SELECT id FROM driver WHERE company_id = $1 AND is_owner`, w.ours)
	w.exec(`UPDATE driver SET can_leave = true, traits = '{gentle}', hidden = 'light_foot' WHERE id = $1`, driver)
	fee := sim.Money(0)
	for _, s := range w.crew().School {
		if s.Role == "engineDriver" {
			fee = s.Price
		}
	}
	for what, err := range map[string]error{
		"the player": second(w.Learn(ctx, w.ours, owner, "engineDriver", id, fee, key(2))), "a captain": second(w.Learn(ctx, w.ours, driver, "captain", id, fee, key(3))),
		"another price": second(w.Learn(ctx, w.ours, driver, "engineDriver", id, fee-1, key(4))), "somebody of the rival": second(w.Learn(ctx, w.rival, driver, "engineDriver", id, fee, key(5))),
	} {
		if err == nil {
			t.Errorf("%s can learn it", what)
		}
	}
	drives := func() (id *int64) { w.scan(&id, `SELECT driver_id FROM truck WHERE id = $1`, truck); return id }
	if d := drives(); d == nil || *d != driver {
		t.Fatalf("after all refusals: %v", d)
	}
	cash := w.cash()
	pupil, err := w.Learn(ctx, w.ours, driver, "engineDriver", id, fee, key(6))
	again, err2 := w.Learn(ctx, w.ours, driver, "engineDriver", id, fee, key(6))
	if err != nil || err2 != nil || pupil != again || w.cash() != cash-fee || drives() != nil {
		t.Fatalf("learns as %d and %d: %v, %v", pupil, again, err, err2)
	}
	if m := w.member(pupil); *m.Seat != sim.Pupil || m.Lessons == nil || m.Lessons.Done != 0 || len(m.Traits) != 1 || m.Traits[0].ID != "careful" || m.WasDriver == nil || *m.WasDriver != driver {
		t.Errorf("the pupil = %+v", m)
	}
	if err := w.SetCrew(ctx, w.ours, id, "driver1", &pupil, key(7)); !errors.Is(err, ErrPupil) {
		t.Errorf("a pupil drives: %v", err)
	}
	r, _ := sim.CrewRoleByID("engineDriver")
	for i := range r.SchoolTrips {
		order := leaves(nil, w.rail(w.ours).Departures[0])
		p, err := w.QuoteCarrier(ctx, w.ours, id, order)
		w.ok(err)
		if s := p.Crew.Seats[len(p.Crew.Seats)-1]; s.Seat != sim.Pupil || s.Member == nil || s.Price <= 0 || p.Crew.Saves != -s.Price {
			t.Errorf("trip %d: %s", i, asJSON(p.Crew))
		}
		_, err = w.PlanCarrierTrip(ctx, w.ours, id, order, p.Cost, key(10+i))
		w.ok(err)
		for w.rail(w.ours).Carriers[0].Trip != nil {
			w.waitUntil(w.clock.now().Add(5 * time.Minute).UnixMilli())
		}
	}
	m := w.member(pupil)
	if m.Lessons != nil || m.Carrier != nil || m.City == nil || m.Trips != r.SchoolTrips || w.crew().Messages[0].Kind != "arrived" {
		t.Errorf("with the licence: %+v", m)
	}
	w.ok(w.SetCrew(ctx, w.ours, id, "driver1", &pupil, key(20)))

	// Back to the trucks, and then to the trains again, for nothing.
	w.ok(w.DismissCrew(ctx, w.ours, pupil, key(21)))
	people, err := w.People(ctx, w.ours)
	w.ok(err)
	i := slices.IndexFunc(people.Drivers, func(d DriverView) bool { return d.ID == driver })
	if i < 0 || people.Drivers[i].City == nil || len(w.crew().Members) != 0 {
		t.Fatalf("the drivers = %+v", people.Drivers)
	}
	w.ok(w.SetDriver(ctx, w.ours, truck, &driver))
	w.waitUntil(w.clock.now().Add(3 * time.Hour).UnixMilli())
	w.ok(w.Dispatch(ctx, w.ours, Order{TruckID: truck, To: "hamburg"}, key(22)))
	if _, err := w.Learn(ctx, w.ours, driver, "engineDriver", id, 0, key(23)); !errors.Is(err, ErrDriverBusy) {
		t.Errorf("on the road with the truck: %v", err)
	}
	w.waitUntil(w.vehicle(truck).Trip.ArrivesAt)
	same, err := w.Learn(ctx, w.ours, driver, "engineDriver", id, 0, key(24))
	if err != nil || same != pupil || w.member(pupil).Lessons != nil {
		t.Errorf("the licence counts for ever: %d, %v", same, err)
	}
	w.wantBooksInOrder()
}

func second(_ int64, err error) error { return err }

// The cheapest trip that each model can make, looked at with hired and with own people: empty, with a full
// tank, and a boat also with its nights at anchor. None may cost nearly nothing, as a flight of the small
// plane once did, for EUR 44.
func TestTheCheapestTripOfEachModel(t *testing.T) {
	w := newRiver(t, LinesOn)
	ctx := t.Context()
	w.gift(w.ours, 5_000_000*sim.Euro)
	w.calm()
	k := 300
	for _, kind := range []sim.LineKind{sim.Train, sim.Plane, sim.Boat} {
		l := w.Game.lines[slices.IndexFunc(w.Game.lines, func(l line) bool { return l.kind.ID == kind.ID })]
		for _, m := range append(slices.Clone(kind.Models), kind.Old()) {
			k++
			id, err := w.BuyCarrier(ctx, w.ours, l.id, kind.Usual().ID, l.stops[0], kind.Usual().Price, key(k))
			w.ok(err)
			w.exec(`UPDATE carrier SET model = $2, tank = nullif($3, 0) WHERE id = $1`, id, m.ID, kind.With(m.ID).Machine.Energy.Tank)
			// With the energy that it burns, also if that is in the tank already. Care comes later, and is not in it.
			cheapest := func() (least sim.Money, crew *CrewPlan) {
				t.Helper()
				for _, mode := range kind.Way.Modes {
					for _, atAnchor := range []bool{false, true} {
						if atAnchor && kind.Water == nil {
							continue
						}
						order := CarrierOrder{Mode: mode.ID, AtAnchor: atAnchor}
						if list := w.departures(kind, 1); len(list) > 0 {
							order.DepartsAt = new(list[0].UnixMilli())
						}
						p, err := w.QuoteCarrier(ctx, w.ours, id, order)
						w.ok(err)
						if cost := p.Cost - p.Energy.Price + p.Way.option(p.Way.Mode).Burns; crew == nil || cost < least {
							least, crew = cost, p.Crew
						}
					}
				}
				return least, crew
			}
			hired, _ := cheapest()
			for _, s := range kind.Crew().Seats {
				w.joins(id, s.ID, s.Role)
			}
			w.exec(`UPDATE crew_member SET wage = 80 WHERE carrier_id = $1`, id) // as little as anybody takes
			own, crew := cheapest()
			var wages sim.Money
			for _, s := range crew.Seats {
				if s.Member == nil {
					t.Errorf("%s: nobody sits in the seat of the %s: %s", m.ID, s.Seat, asJSON(s.Why))
				}
				wages += s.Price
			}
			t.Logf("%-9s costs EUR %4d with hired people and %4d with own ones, %4d of it for their wages", m.ID, hired/sim.Euro, own/sim.Euro, wages/sim.Euro)
			// Each costs more than its people, and never less than a quarter of a trip with hired ones.
			if own <= wages || own < hired/4 || own < 150*sim.Euro || own >= hired {
				t.Errorf("%s: a trip costs %d with own people, %d with hired ones, and the wages are %d", m.ID, own, hired, wages)
			}
		}
	}
}
