package sim_test

import (
	"cmp"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// Stops that close for the test companies, and what their drivers hear on the radio.

// closings are the closed stops on the road of one load, in game time from the
// departure. Everybody knows the ones that are closed then. The others close while the
// truck is on its way.
type closings struct{ known, later []sim.Shut }

var allStops = func() (n struct{ stops, withFuel int }) {
	for _, s := range stops.All() {
		if s.Trucks {
			if n.stops++; s.Fuel {
				n.withFuel++
			}
		}
	}
	return n
}()

// close decides which stops of a road are closed. It is nil for none.
func (m *market) close(r road) *closings {
	if m.isPlain || m.noTanks || m.isOpen || m.isQuiet || r.pumps == nil {
		return nil
	}
	c := closings{}
	list := r.work.Stops
	horizon := 3*r.work.Drive + 24*time.Hour // longer than any trip on this road
	hasFuel := make([]bool, len(list)+1)
	for _, p := range r.pumps() {
		hasFuel[p.stop] = true
	}
	for _, why := range sim.Closings {
		often := why.Closes(allStops.stops, allStops.withFuel) // for one stop in an hour
		lasts := func() time.Duration {
			return time.Duration(why.Hours[0]+m.closings.IntN(why.Hours[1]-why.Hours[0]+1)) * time.Hour
		}
		for i := range list {
			if why.OnlyFuel && !hasFuel[i+1] {
				continue
			}
			x := sim.Shut{Stop: i + 1, OnlyFuel: why.OnlyFuel}
			if m.closings.Float64() < often*why.Lasts() {
				d := lasts()
				x.From = -time.Duration(m.closings.Int64N(int64(d)))
				x.Until = x.From + d
				c.known = append(c.known, x)
			} else if at := time.Duration(m.closings.ExpFloat64() / often * float64(time.Hour)); at < horizon {
				x.From, x.Heard = max(at, 1), max(at, 1)
				x.Until = x.From + lasts()
				c.later = append(c.later, x)
			}
		}
	}
	// Chance never takes the last place away.
	isAlone := func(x sim.Shut) bool {
		before, after := time.Duration(0), r.work.Drive
		if x.Stop > 1 {
			before = list[x.Stop-2].At
		}
		if x.Stop < len(list) {
			after = list[x.Stop].At
		}
		return !x.OnlyFuel && after-before > sim.WithoutPlace
	}
	c.known, c.later = slices.DeleteFunc(c.known, isAlone), slices.DeleteFunc(c.later, isAlone)
	if len(c.known)+len(c.later) == 0 {
		return nil
	}
	return &c
}

// atDeparture is what the driver knows then.
func (f fate) atDeparture() fate {
	if f.closed == nil || len(f.closed.known) == 0 {
		return fate{}
	}
	return fate{closed: &closings{known: f.closed.known}}
}

// isShut reports whether there is no fuel at a stop at some time after the departure, as
// far as the driver knows at another one.
func isShut(l sim.Leg, stop int, at, known time.Duration) bool {
	return slices.ContainsFunc(l.Shut, func(x sim.Shut) bool { return x.Stop == stop && x.Heard <= known && x.From <= at && at < x.Until })
}

// comesTo is when a truck comes to a point of a leg.
func comesTo(trip []sim.Segment, leg int, at time.Duration) (time.Duration, bool) {
	for _, s := range trip {
		if s.Leg == leg && s.Kind == sim.Drive && s.Way == sim.Main && s.DriveFrom <= at && at < s.DriveTo {
			return s.Start + at - s.DriveFrom, true
		}
	}
	return 0, false
}

// movePumps works out a trip on which stations close on the way. As in the game, the
// driver takes the next open one that he reaches, or else the last one before it.
func (m *market) movePumps(t tour, f filling, fuel sim.Fuel, segments []sim.Segment, after sim.DriverHours) ([]sim.Segment, sim.DriverHours, filling) {
	last := len(t.legs) - 1
	l := t.legs[last]
	if f.fill == nil || f.station.Stop == 0 || f.station.Leg != last {
		return segments, after, f
	}
	pumps := []sim.Pump{{Stop: f.station.Stop, For: t.Model.Type.Refuel}}
	news := slices.Clone(l.Shut)
	slices.SortStableFunc(news, func(a, b sim.Shut) int { return cmp.Compare(a.Heard, b.Heard) })
	for _, x := range news {
		if x.Heard <= 0 || x.Stop != f.station.Stop {
			continue
		}
		i := slices.IndexFunc(segments, func(s sim.Segment) bool { return s.Kind == sim.Refuel })
		at, comes := comesTo(segments, last, f.station.At)
		if i >= 0 && segments[i].Start < x.Heard || i < 0 && !comes || !isShut(l, x.Stop, at, x.Heard) {
			continue // it was there already, or it is open again when the truck comes
		}
		next := filling{}
		for _, s := range m.stations(t)[1:] {
			at, ok := comesTo(segments, last, s.At)
			if !ok || at <= x.Heard || !fuel.Reaches(s.Before) || isShut(l, s.Stop, at, x.Heard) {
				continue
			}
			if y := fillAt(fuel, s, f.needed, t.Model.Type.Reserve); y.fill != nil {
				if next = y; s.At > f.station.At {
					break
				}
			}
		}
		m.moved++
		if next.fill == nil {
			f = filling{}
			break // there is no other one, so the driver has to buy something on the way
		}
		f = next
		pumps[len(pumps)-1].Until = x.Heard
		pumps = append(pumps, sim.Pump{Stop: f.station.Stop, For: t.Model.Type.Refuel, From: x.Heard})
		legs := slices.Clone(t.legs)
		legs[last].Pumps = pumps
		segments, after = sim.PlanTrip(sim.EURules, t.hours, legs...)
	}
	return segments, after, f
}

// Closed stops can be seen, but hardly felt: a company earns as much as if every stop was
// always open.
func TestClosedStopsAreNoCost(t *testing.T) {
	const worlds, days = 32, 28
	for _, tc := range []struct {
		player
		trucks int
	}{{average, 1}, {average.with(wise), 1}, {average.with(wise).planning(), 3}} {
		p := tc.player
		p.apart = 4
		open := p
		open.isOpen = true
		before, after := open.run(tc.trucks, worlds, days, nothing), p.run(tc.trucks, worlds, days, nothing)
		loss := 100 * (1 - after.perTruck/before.perTruck)
		t.Logf("wise %-5v, plans fuel %-5v, %d trucks: %.0f EUR in a real day, and %.0f EUR if no stop ever closes. That is %.2f%% less. %.2f%% arrive late, and not %.2f%%. Of %d trips, %.1f%% have another plan because of it, %.1f%% fill up somewhere else, and %.2f%% find no other station",
			p.points != nil, p.plansFuel, tc.trucks, after.perTruck, before.perTruck, loss, after.share(after.late), before.share(before.late), after.trips, after.share(after.closed), after.share(after.moved), after.share(after.stranded))
		if loss > 1 || loss < -0.7 { // luck decides about 0.5%
			t.Error("closed stops must be a small nuisance and no cost")
		}
		if after.share(after.closed) < 1 || after.share(after.closed) > 10 {
			t.Error("closed stops must be seen, and not on every trip")
		}
		if after.share(after.stranded) > 0.1 || after.emergencies+before.emergencies+before.stranded > 0 {
			t.Errorf("%d tanks were empty because of a closed station, and %d without a reason", after.stranded, after.emergencies)
		}
	}
}

// As many stops of the invented roads are closed as in the game.
func TestStopsCloseAsOftenAsInTheGame(t *testing.T) {
	m := openMarket(randomWorld(1), 1, calendar{season: wholeYear})
	var n, closed, onlyFuel, later float64
	for i, id := range longRoads() {
		if i%5 > 0 {
			continue
		}
		r := between[id]
		n += float64(len(r.work.Stops))
		if c := m.close(r); c != nil {
			for _, x := range c.known {
				if x.OnlyFuel {
					onlyFuel++
				} else {
					closed++
				}
			}
			later += float64(len(c.later))
		}
	}
	t.Logf("%.2f%% of %.0f stops are closed and %.2f%% have no fuel. While a truck can be on the way, %.2f%% close", 100*closed/n, n, 100*onlyFuel/n, 100*later/n)
	// Fewer of the invented stops have fuel, and some closed ones would leave a gap.
	if share := (closed + onlyFuel) / n; share < 0.008 || share > 0.017 {
		t.Errorf("%.2f%% are closed", 100*share)
	}
}

// Radio in the test worlds.

// passed is how a truck of a company went over the long road of a trip.
type passed struct {
	from, to       places.Place
	begins, starts time.Duration // the trip, and the drive with the load
	ends           time.Duration
}

// share is how far along the road a point is, between 0 and 1, if the road leads past it
// in about the same direction as another one. Real roads that go the same way share their
// motorways.
func (p passed) share(lon, lat, east, north float64) (float64, bool) {
	const degree, near = 111.2, 15.0 // km
	flat := math.Cos(lat * math.Pi / 180)
	x, y := (p.to.Lon-p.from.Lon)*flat*degree, (p.to.Lat-p.from.Lat)*degree
	px, py := (lon-p.from.Lon)*flat*degree, (lat-p.from.Lat)*degree
	length := math.Hypot(x, y)
	if length == 0 || (x*east+y*north)/length < math.Cos(math.Pi/4) {
		return 0, false
	}
	along, aside := (px*x+py*y)/length, math.Abs(px*y-py*x)/length
	return along / length, along > 0 && along < length && aside < near
}

// hasWarned reports whether the driver of a truck that will be weighed at some point has
// heard of it on the radio, because another truck of the company was there before, when he
// was on the way already. Other companies warn him sometimes, too.
func (f *firm) hasWarned(a *asset, j *journey, trip []sim.Segment, departs time.Duration) bool {
	if f.radio == nil {
		return false
	}
	if f.closings.Float64() < f.radio.others {
		return true
	}
	last := len(j.tour.legs) - 1
	way := j.fate.weighed - driveOf(j.tour.legs[:last])
	at := departs
	for _, s := range trip {
		if s.Kind == sim.Check && s.Leg == last {
			at += s.Start
			break
		}
	}
	warns := warnsAt(f.closings, placeByID(j.offer.at), placeByID(j.offer.end), float64(way)/float64(j.tour.legs[last].Drive), departs, at)
	if slices.ContainsFunc(f.radio.history, warns) {
		return true
	}
	for _, other := range f.trucks {
		if other == a {
			continue
		}
		begins := other.stands.free
		for _, x := range other.trips {
			if x.Reward > 0 && warns(passedOn(x, max(begins, x.booked))) {
				return true
			}
			begins = x.ends.free
		}
	}
	return false
}

// warnsAt returns who warns the driver of a truck that will be weighed at some time, that
// far along its road: whoever was there before, while the police was there already and he
// was on his way.
func warnsAt(rng *rand.Rand, from, to places.Place, share float64, departs, at time.Duration) func(passed) bool {
	lon, lat := from.Lon+share*(to.Lon-from.Lon), from.Lat+share*(to.Lat-from.Lat)
	flat := math.Cos(lat * math.Pi / 180)
	east, north := (to.Lon-from.Lon)*flat, to.Lat-from.Lat
	length := math.Hypot(east, north)
	hours := float64(sim.CheckHours[0]) + rng.Float64()*float64(sim.CheckHours[1]-sim.CheckHours[0])
	since := max(departs, at-time.Duration(rng.Float64()*hours*float64(time.Hour)))
	return func(p passed) bool {
		share, ok := p.share(lon, lat, east/length, north/length)
		if !ok {
			return false
		}
		was := p.starts + time.Duration(share*float64(p.ends-p.starts))
		return was > since && was < at
	}
}

func passedOn(j journey, begins time.Duration) passed {
	p := passed{from: placeByID(j.offer.at), to: placeByID(j.offer.end), begins: begins, ends: j.ends.free}
	empty := driveOf(j.tour.legs[:len(j.tour.legs)-1])
	p.starts = begins + time.Duration(float64(p.ends-begins)*float64(empty)/float64(max(driveOf(j.tour.legs), 1)))
	return p
}

var placeByID = func() func(string) places.Place {
	all := map[string]places.Place{}
	for _, p := range places.All() {
		all[p.ID] = p
	}
	return func(id string) places.Place { return all[id] }
}()

// radio is what a company can hear.
type radio struct {
	others   float64 // how often some other company has warned in time
	history  []passed
	keepsAll bool // and not only the last ones
}

// around is how a truck leaves the road for a check: 28 minutes of it, for a road that
// takes this much longer. The ways that the real route planner finds take longer than
// that in more than half of all cases, so the test is kind to those who are too heavy.
const around = 15 * time.Minute

func withRadio(p player, others float64) player {
	p.hasRadio, p.others = true, others
	return p
}

func (p player) radio() *radio {
	if !p.hasRadio {
		return nil
	}
	return &radio{others: p.others}
}

// With the radio, some trucks that are too heavy get past the police. Always being too
// heavy is still never the best plan, neither for one truck nor for many behind each
// other. Others warn less often than here, see TestHowOftenTheRadioWarns. Only if somebody
// warned in 7 of 10 cases, it would be as good as no heavy load for a player who takes
// the best pay and never thinks, and he earns 40% less than others anyway.
func TestTheRadioMakesNoHeavyTruckTheBest(t *testing.T) {
	const days = 28
	for _, tc := range []struct {
		player
		trucks, worlds int
		others         float64
	}{
		{average.with(wise), 1, 12, 0.5}, {average.with(wise), 1, 12, 1}, {average, 1, 20, 0.5}, {average.with(wise), 3, 8, 0}, {average.with(wise), 10, 6, 0.5},
	} {
		p := withRadio(tc.player, tc.others)
		p.apart = 4
		play := func(a attitude) outcome {
			p.weight = a
			return p.run(tc.trucks, tc.worlds, days, nothing)
		}
		never, simple, always := play(neverHeavy), play(blind), play(alwaysHeavy)
		more := func(o outcome) float64 { return 100 * (o.perTruck/never.perTruck - 1) }
		share := func(o outcome) float64 { return 100 * float64(o.warned) / float64(max(o.warned+o.fined, 1)) }
		line := fmt.Sprintf("wise %-5v, %2d trucks, others warn in %3.0f%%: %.0f EUR for a truck in a real day without heavy loads, %+.1f%% for somebody who never thinks of the risk, and %+.1f%% if every load is heavy that can be. The radio helps %.0f%% and %.0f%% of those that the police would stop",
			p.points != nil, tc.trucks, 100*tc.others, never.perTruck, more(simple), more(always), share(simple), share(always))
		if p.points != nil {
			line += fmt.Sprintf(". With a look at the risk, it is %+.1f%%", more(play(careful)))
		}
		t.Log(line)
		if more(always) > -1 || more(always) > more(simple) {
			t.Error("it is a good plan to be always too heavy")
		}
	}
}

// How often somebody has warned in time depends on how many trucks there are. Even in a
// world that is full, that is far less than what would make heavy loads the best plan.
func TestHowOftenTheRadioWarns(t *testing.T) {
	for _, tc := range []struct {
		companies int
		most      float64 // percent
	}{{1, 2}, {20, 15}, {60, 30}, {150, 50}} {
		var all [][]passed
		for seed := range uint64(2) {
			var history []passed
			for _, f := range (crowd{game.StartCities, tc.companies, lookingAhead}).play(seed, func(f *firm) { f.radio = &radio{keepsAll: true} }) {
				history = append(history, f.radio.history...)
			}
			all = append(all, history)
		}
		rng := rand.New(rand.NewPCG(1, 2))
		warned, n := 0, 0
		for _, history := range all {
			for range 2_000 {
				p, share := history[rng.IntN(len(history))], rng.Float64()
				at := p.starts + time.Duration(share*float64(p.ends-p.starts))
				if n++; slices.ContainsFunc(history, warnsAt(rng, p.from, p.to, share, p.begins, at)) {
					warned++
				}
			}
		}
		share := 100 * float64(warned) / float64(n)
		t.Logf("with %d companies, somebody has warned in time in %.1f%% of all cases", tc.companies, share)
		if share > tc.most {
			t.Errorf("that is more than %.0f%%", tc.most)
		}
	}
}
