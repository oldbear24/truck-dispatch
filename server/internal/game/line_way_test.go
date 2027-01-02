package game

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// real gives the lines their usual way again, see calm.
func (w *world) real() {
	w.t.Helper()
	w.Game.lines = slices.Clone(w.Game.lines)
	for i, l := range w.Game.lines {
		usual, err := w.anyLine(l.id)
		w.ok(err)
		if usual = usual.withPlaces(); w.Game.isLineTest && usual.kind.Water != nil {
			usual.kind.Way.Quick = quickTestBoats
		}
		w.Game.lines[i] = usual
	}
}

func (p WayPlan) option(id string) ModeOption {
	return p.Options[slices.IndexFunc(p.Options, func(o ModeOption) bool { return o.ID == id })]
}

// fixed are the options without the comparison with the chosen one.
func (p WayPlan) fixed() (list []ModeOption) {
	for _, o := range p.Options {
		o.More = 0
		list = append(list, o)
	}
	return list
}

func (p WayPlan) ice() sim.Money {
	if p.Ice == nil {
		return 0
	}
	return p.Ice.Price
}

func (p WayPlan) stands() (sum int64) {
	for _, s := range p.Stays {
		sum += s.Lasts
	}
	return sum
}

// A plan knows all stops of a train, and the train really stands there. Also an emergency in between
// changes nothing about them.
func TestOtherTrainsOnTheWay(t *testing.T) {
	t.Run("a quiet trip", func(t *testing.T) { otherTrains(t, false) })
	t.Run("with an emergency", func(t *testing.T) { otherTrains(t, true) })
}

func otherTrains(t *testing.T, strikes bool) {
	w := newLines(t)
	ctx := t.Context()
	w.again(LinesOn)
	w.real()
	id, err := w.BuyCarrier(ctx, w.ours, "rail", "rail_1", "hamburg-billwerder", sim.Train.Usual().Price, key(1)) // so the places come the other way round
	w.ok(err)
	v := w.rail(w.ours)
	departs := v.Departures[slices.IndexFunc(v.Departures, func(at int64) bool { return w.hourOf(time.UnixMilli(at)) == 18 })]
	plan := func(mode string) CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &departs, Mode: mode})
		w.ok(err)
		return p
	}
	// waits is how long it stands for other trains, and for how many.
	waits := func(p CarrierPlan) (sum int64, passes int) {
		t.Helper()
		for i, s := range p.Way.Stays {
			if s.By != nil {
				sum += s.Lasts
			}
			if s.Kind == sim.StayPassing {
				passes++
			}
			if isOther := s.Kind != sim.StayWorks && s.Kind != sim.StaySnow; isOther != (s.By != nil) {
				t.Errorf("for whom is this stop? %+v", s)
			}
			if i > 0 && (s.Meters > p.Way.Stays[i-1].Meters || s.StartsAt < p.Way.Stays[i-1].StartsAt+p.Way.Stays[i-1].Lasts) {
				t.Errorf("the stops are not in the order of the trip: %+v", p.Way.Stays)
			}
		}
		return sum, passes
	}
	// At some departure, others pass a usual train, and even more a cheap one, which waits for longer then. There is not
	// always one in two days.
	p, slow, fast := plan(""), plan("goods"), plan("express")
	for isThere, days := false, 0; !isThere && days < 20; days += 2 {
		if days > 0 {
			w.waitUntil(v.Departures[len(v.Departures)-1])
			v = w.rail(w.ours)
		}
		for _, at := range v.Departures {
			departs = at
			p, slow, fast = plan(""), plan("goods"), plan("express")
			usual, n := waits(p)
			if cheap, more := waits(slow); p.Why == nil && slow.Why == nil && fast.Why == nil && n > 0 && more > n && cheap > usual {
				isThere = true
				break
			}
		}
	}
	usual, n := waits(p)
	cheap, more := waits(slow)
	if p.Way.Mode != "usual" || n == 0 || more <= n || len(p.Way.Options) != 3 || p.Way.Wind != nil || p.Why != nil || p.NextAt != nil {
		t.Fatalf("way = %+v, %v", p.Way, p.Why)
	}
	// On the second track, everybody passes an express train without any stop. Only the tracks of a terminal can all be
	// taken, and then it waits for one, too.
	atTerminal, passes := waits(fast)
	if slices.ContainsFunc(fast.Way.Stays, func(s StayView) bool { return s.By != nil && s.Kind != sim.StayTrack && s.Kind != sim.StaySignal }) {
		t.Errorf("an express train waits on its way: %+v", fast.Way.Stays)
	}
	if later := usual - atTerminal; passes != 0 || fast.Cost != p.Cost+110*sim.Euro || p.Way.option("express").Cost != fast.Cost || p.Way.option("express").ArrivesAt != fast.ArrivesAt || max(p.ArrivesAt-fast.ArrivesAt-later, fast.ArrivesAt+later-p.ArrivesAt) > 10 {
		t.Errorf("express = %+v, and the usual one waits for %d ms", fast.Way, usual)
	}
	if slow.Cost != p.Cost-40*sim.Euro || cheap <= usual || p.Way.option("goods").ArrivesAt != slow.ArrivesAt || asJSON(slow.Way.fixed()) != asJSON(p.Way.fixed()) ||
		p.Way.option("goods").More != -40*sim.Euro || slow.Way.option("usual").More != 40*sim.Euro || p.Way.option("usual").More != 0 {
		t.Errorf("goods = %+v", slow.Way)
	}
	if _, err := w.QuoteCarrier(ctx, w.ours, id, CarrierOrder{DepartsAt: &departs, Mode: "high"}); err == nil {
		t.Error("a train flies high")
	}
	w.luck = luckIs(strikes, 0.5)
	_, err = w.PlanCarrierTrip(ctx, w.ours, id, CarrierOrder{DepartsAt: &departs, Mode: "goods"}, slow.Cost, key(2))
	w.ok(err)
	w.again(LinesOn) // the plan counts, whatever the server thinks about the way then
	w.luck = luckIs(strikes, 0.5)
	w.waitUntil(departs)
	var last CarrierTripView
	for w.rail(w.ours).Carriers[0].Trip != nil {
		last = *w.rail(w.ours).Carriers[0].Trip
		w.wantParts(&last)
		w.waitUntil(w.clock.now().Add(5 * time.Minute).UnixMilli())
	}
	late := int64(0)
	if strikes {
		late = last.Emergency.DecideUntil - last.Emergency.At + w.Game.clock.Real(3*time.Hour).Milliseconds()
		if part := float64(last.Emergency.Meters) / float64(v.Meters); part < 0.2 || part > 0.8 {
			t.Errorf("the emergency is after %.2f of the way", part)
		}
	}
	// After an emergency, it finds its place among the others again, so it can wait for somebody else.
	if d := last.ArrivesAt - slow.ArrivesAt - late; last.Mode != "goods" || !strikes && d != 0 || d < -cheap-10 || d > (slow.ArrivesAt-slow.DepartsAt)/4 {
		t.Errorf("it arrives %d ms after the plan, want %d", last.ArrivesAt-slow.ArrivesAt, late)
	}
	stood, at := int64(0), []int64{}
	for _, x := range last.Parts {
		if x.Stay != nil {
			if stood += x.EndsAt - x.StartsAt; x.FromMeters != x.ToMeters {
				t.Errorf("it moves while it stands: %+v", x)
			}
			if at = append(at, x.FromMeters); x.Stay.Where == "" || x.Stay.Kind == sim.StayPassing && (x.Ground == nil || x.Stay.By == nil) {
				t.Errorf("a stop without a place: %+v", x)
			}
		}
	}
	if strikes {
		w.wantLinesFit(ctx)
		return
	}
	for i, s := range slow.Way.Stays {
		if i < len(at) && len(at) == len(slow.Way.Stays) && max(at[i]-s.Meters, s.Meters-at[i]) > 2 {
			t.Errorf("it stands at %d, want %d", at[i], s.Meters)
		}
	}
	if d := stood - slow.Way.stands(); d > 10 || d < -10 {
		t.Errorf("it stood for %d ms, want %d", stood, slow.Way.stands())
	}
	if got := w.count(`SELECT moved_ms FROM carrier_trip`); math.Abs(float64(got)-float64(slow.ArrivesAt-slow.DepartsAt-slow.Way.stands()-w.Game.clock.Real(time.Hour).Milliseconds())) > 20 {
		t.Errorf("it has moved for %d ms", got)
	}
	w.wantLinesFit(ctx)
}

// Everybody knows the works on a railway two days before, and they are in the quote.
func TestWorksOnTheRailway(t *testing.T) {
	w := newLines(t)
	w.again(LinesOn)
	w.real()
	l, err := w.line("rail")
	w.ok(err)
	today, seen := w.Game.clock.Day(w.clock.now()), 0
	for day := range 60 {
		if s := w.worksOn(l, today+day); s != nil {
			seen++
			if day <= 2 != slices.ContainsFunc(w.rail(w.ours).Works, func(x LineWorks) bool {
				return x.StartsAt == w.Game.clock.DayStart(today+day).UnixMilli() && x.Where == s.Spot.Name
			}) {
				t.Errorf("day %d is not as it should be in %+v", day, w.rail(w.ours).Works)
			}
		}
	}
	if seen < 6 || seen > 26 || len(w.river().Works) != 0 {
		t.Errorf("works on %d of 60 days", seen)
	}
}

// The wind helps in one direction as much as it hinders in the other. Each height has its own. At night, Vienna costs more.
func TestWindAndNightOfAPlane(t *testing.T) {
	w := newAir(t, LinesOn)
	w.real()
	for i := range w.Game.lines { // a plane that circles for others burns more, and one that waits for its slot leaves later
		w.Game.lines[i].kind.Way.HasOthers = false
	}
	ctx := t.Context()
	there, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "prague-airport", sim.Plane.Usual().Price, key(1))
	w.ok(err)
	back, err := w.BuyCarrier(ctx, w.ours, "air", "air_1", "vienna-airport", sim.Plane.Usual().Price, key(2))
	w.ok(err)
	w.exec(`UPDATE weather SET kind = 'rain', late_kind = 'rain', early_kind = 'rain', temperature = 12, late_temperature = 12, early_temperature = 12`)
	quote := func(id int64, o CarrierOrder) CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, o)
		w.ok(err)
		return p
	}
	day := w.Game.clock.Day(w.clock.now()) + 1
	noon := w.Game.clock.DayStart(day).Add(w.Game.clock.Real(12 * time.Hour)).UnixMilli()
	air := sim.AirDay{Kind: sim.Rain, Season: sim.DateOf(day).Season, Next: sim.Rain, Luck: w.airLuck(day)}.At(12*time.Hour + 30*time.Minute)
	l, err := w.Game.line("air")
	w.ok(err)
	way := course(l.position("prague-airport"), l.position("vienna-airport"))
	a, b := quote(there, CarrierOrder{DepartsAt: &noon}), quote(back, CarrierOrder{DepartsAt: &noon})
	for _, o := range a.Way.Options {
		m, _ := sim.Plane.Way.Mode(o.ID)
		want := air.Wind(m.High).Along(way)
		if got, other := *quote(there, CarrierOrder{DepartsAt: &noon, Mode: o.ID}).Way.Wind, *b.Way.option(o.ID).Wind; *o.High != int(m.High) || *o.Wind != got || math.Abs(float64(got)-want) > 2 || max(got+other, -got-other) > 1 {
			t.Errorf("at %d m, the wind is %d in the list, %d there and %d back, want about %.1f", *o.High, *o.Wind, got, other, want)
		}
	}
	flight := func(p CarrierPlan) int64 { return p.ArrivesAt - p.DepartsAt - p.Way.stands() }
	faster, slower := a, b
	if *a.Way.Wind < 0 {
		faster, slower = b, a
	}
	if flight(faster) >= flight(slower) || faster.Energy.Needs > slower.Energy.Needs { // with little wind, both are the same 10 kg
		t.Errorf("there %d ms and %d kg, back %d ms and %d kg", flight(a), a.Energy.Needs, flight(b), b.Energy.Needs)
	}

	// From 23 to 6 o'clock, it costs more there, in both directions, and everybody knows it before.
	at := func(hours, minutes int) int64 {
		return w.Game.clock.DayStart(w.Game.clock.Day(w.clock.now()) + 1).Add(w.Game.clock.Real(time.Duration(hours)*time.Hour + time.Duration(minutes)*time.Minute)).UnixMilli()
	}
	fee := sim.Plane.Air.NightFee
	for _, tc := range []struct {
		name string
		id   int64
		when int64
		want sim.Money
	}{
		{"from Prague at 23:30", there, at(23, 30), fee}, {"from Prague at 20:00", there, at(20, 0), 0}, {"from Prague at 4:00", there, at(4, 0), fee}, {"from Prague at 5:55", there, at(5, 55), 0}, // it lands after six
		{"from Vienna at 23:30", back, at(23, 30), fee}, {"from Vienna at 22:55", back, at(22, 55), 0}, {"from Vienna at 5:55", back, at(5, 55), fee}, {"from Vienna at 6:05", back, at(6, 5), 0},
	} {
		p := quote(tc.id, CarrierOrder{DepartsAt: &tc.when})
		// Now and then, others have taken all places at that moment, and then it says when the next one is.
		if p.Why != nil && p.NextAt == nil || p.Way.NightFee != tc.want || p.Cost != sim.Plane.PerTrip+p.Energy.Price+tc.want+p.Way.ice() || p.Way.option("usual").Cost != p.Cost {
			t.Errorf("%s: a fee of %d in %d, %s", tc.name, p.Way.NightFee, p.Cost, asJSON(p.Why))
		}
	}
	w.real() // with others again
	w.exec(`UPDATE weather SET kind = 'frost', temperature = -5, late_kind = 'frost', late_temperature = -5`)
	p := quote(back, CarrierOrder{})
	if p.Why != nil || p.Way.Stays[0].Kind != sim.StayIce || p.Way.Stays[0].Price != 180*sim.Euro || p.Cost != sim.Plane.PerTrip+180*sim.Euro+p.Energy.Price+p.Way.NightFee+p.Way.ice() {
		t.Errorf("in the frost = %+v for %d, %v", p.Way.Stays, p.Cost, p.Why)
	}
	p = quote(there, CarrierOrder{})
	// What the quote says is what one gets.
	w.takesOff(there, CarrierOrder{}, 3)
	if x := w.air().Carriers[0].Trip; x == nil || x.ArrivesAt != p.ArrivesAt || x.part(sim.StayIce).StartsAt != x.DepartsAt || x.part(sim.StayIce).Ground == nil {
		t.Errorf("trip = %+v, want it to arrive at %d", x, p.ArrivesAt)
	}
}

// A boat can go slowly and save diesel. It meets others by day, and with containers it does not fit under
// a bridge at high water.
func TestBendsAndBridges(t *testing.T) {
	w := newRiver(t, LinesOn)
	w.fuelSecret = []byte("somebody comes at the bends") // in some worlds, nobody would
	w.real()
	ctx := t.Context()
	id := w.buysBoat(dresden)
	o := w.bigOrder(dresden, 20, 24, 1)
	w.exec(`UPDATE line_order SET cargo = 'containers' WHERE id = $1`, o.ID)
	order := CarrierOrder{Loads: ids(o, "inStore")}
	quote := func(o CarrierOrder) CarrierPlan {
		t.Helper()
		p, err := w.QuoteCarrier(ctx, w.ours, id, o)
		w.ok(err)
		return p
	}
	has := func(p CarrierPlan, kind string) bool {
		return slices.ContainsFunc(p.Way.Stays, func(s StayView) bool { return s.Kind == kind })
	}
	w.exec(`UPDATE carrier SET tank = 3000`) // enough for all three, so that none of them has to buy anything
	p := quote(order)
	slow, fast := p.Way.option("slow"), p.Way.option("fast")
	if p.Why != nil || !has(p, sim.StayOncoming) || has(p, sim.StayBridge) || slow.Energy >= p.Energy.Needs || fast.Energy <= p.Energy.Needs || slow.ArrivesAt <= p.ArrivesAt || fast.ArrivesAt >= p.ArrivesAt || slow.Burns >= fast.Burns || slow.Cost != fast.Cost {
		t.Fatalf("way = %+v, needs %d, %v", p.Way, p.Energy.Needs, p.Why)
	}
	w.rain(-1, 1) // 340 cm today
	if p = quote(order); p.Water.Start.Cm != 340 || !has(p, sim.StayBridge) {
		t.Errorf("containers at %d cm: %+v", p.Water.Start.Cm, p.Way.Stays)
	}
	w.exec(`UPDATE line_order SET cargo = 'coal' WHERE id = $1`, o.ID)
	if p = quote(order); has(p, sim.StayBridge) {
		t.Errorf("coal under the bridge: %+v", p.Way.Stays)
	}
	w.exec(`UPDATE weather SET kind = 'fog' WHERE region = 'saxony'`)
	if foggy := quote(order); foggy.Way.Slower == nil || *foggy.Way.Slower != "fog" || foggy.ArrivesAt-foggy.DepartsAt < p.ArrivesAt-p.DepartsAt+w.Game.clock.Real(4*time.Hour).Milliseconds() {
		t.Errorf("in the fog: %+v", foggy.Way)
	}
	w.rain(-2, 1)
	if p = quote(order); p.Water.Start.Cm <= sim.DresdenMagdeburg.Stream.FloodCm || p.Why == nil || !strings.Contains(*p.Why, "too high") {
		t.Errorf("at %d cm: %v", p.Water.Start.Cm, p.Why)
	}
}

// The quote says how late a trip can get at most, also that of a boat that rests in the nights: a repair
// can push it into one more of them.
func TestNobodyIsLaterThanTheQuoteSays(t *testing.T) {
	for _, hour := range []int{2, 8, 11, 14, 17, 20, 23} {
		for _, part := range []float64{0, 0.5, 1} {
			t.Run(fmt.Sprintf("leaves at %d, trouble after %.1f", hour, part), func(t *testing.T) {
				w := newRiver(t, LinesOn)
				w.real()
				ctx := t.Context()
				id := w.buysBoat(dresden)
				o := w.bigOrder(dresden, 48, 22.5, 1) // 1,080 tonnes need 260 cm
				day := w.Game.clock.Day(w.clock.now()) + 1
				w.waitUntil(w.Game.clock.DayStart(day).UnixMilli())
				w.rain(-1, 0.55) // 267 cm today, and less on the next days
				w.rain(0, 0)
				departs := w.Game.clock.DayStart(day).Add(w.Game.clock.Real(time.Duration(hour) * time.Hour)).UnixMilli()
				order := CarrierOrder{Loads: ids(o, "inStore"), DepartsAt: &departs, AtAnchor: true}
				if hour == 2 {
					order.DepartsAt = nil
				}
				p, err := w.QuoteCarrier(ctx, w.ours, id, order)
				w.ok(err)
				if p.Why != nil {
					t.Fatalf("%s, %+v", *p.Why, p.Water)
				}
				most, cost := int64(0), sim.Money(0)
				for _, r := range p.Risks {
					if r.Kind != "lowWaterAtStart" {
						most, cost = most+r.LateAtMost, cost+r.CostsAtMost
					}
				}
				w.luck = luckIs(true, part)
				cash := w.cash()
				w.leavesAs(id, order, 11)
				x, hold := w.sails()
				if late := x.ArrivesAt - p.ArrivesAt; late > most+100 || x.Emergency == nil { // some ms are rounding
					t.Errorf("it is %.1f hours late, and the quote says at most %.1f (second boat %v)", float64(late)/float64(w.Game.clock.Real(time.Hour).Milliseconds()), float64(most)/float64(w.Game.clock.Real(time.Hour).Milliseconds()), hold != nil)
				}
				if paid := cash - w.cash() - p.Cost; paid > cost {
					t.Errorf("it has cost %d more, and the quote says at most %d", paid, cost)
				}
				if hold != nil && p.Risks[0].Chance == 0 {
					t.Error("the second boat came, and the quote says that it cannot")
				}
			})
		}
	}
}
