package sim

import (
	"cmp"
	"math/rand/v2"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/lines"
)

func TestCrewRulesFitTogether(t *testing.T) {
	for _, k := range []LineKind{Train, Plane, Boat, Ship} {
		c, sum := k.Crew(), 0.0
		if len(c.Seats) == 0 || (c.Most == 0) != (c.Rest == 0) {
			t.Fatalf("%s: %+v", k.ID, c)
		}
		for _, s := range c.Seats {
			sum += s.Part
			r, ok := CrewRoleByID(s.Role)
			if same, is := c.Seat(s.ID); !ok || !is || same != s || !c.Has(s.Role) {
				t.Errorf("%s: seat %+v", k.ID, s)
			}
			// Somebody with the usual wage costs less than a hired person, for any trip that exists.
			for _, h := range []time.Duration{time.Hour, 3 * time.Hour, 12 * time.Hour, 36 * time.Hour} {
				if own, hired := (CrewPerson{Wage: 100}).Pays(r, StandardRates.WagePerHour, h, false), r.Hired(h); own*10 > hired*9 {
					t.Errorf("%s for %v: %d, and hired %d", r.ID, h, own, hired)
				}
			}
		}
		// The price of a trip has these people in it, with as little as possible on board.
		moves := 1_640 * time.Minute // 287 km at 10.5 km/h
		if k.Sea != nil {
			moves = 56 * time.Hour
		} else if k.Water == nil {
			moves = 463 * time.Minute // 695 km at 90 km/h
		}
		var hired Money
		for _, s := range c.Seats {
			r, _ := CrewRoleByID(s.Role)
			hired += r.Hired(c.Hours(s, moves, false))
		}
		if meters := map[string]int64{"train": 695_000, "boat": 287_000, "ship": 1_157_000}[k.ID]; k.Air == nil && hired > k.Cost(meters, 0) {
			t.Errorf("%s: the crew costs %d, and the whole trip %d", k.ID, hired, k.Cost(meters, 0))
		}
		// The same for each model, with its own speed. Otherwise own people would save more than the whole trip
		// costs, and a flight of the small plane cost EUR 44 then.
		for _, m := range append(slices.Clone(k.Models), k.Old()) {
			if m.ID == "" { // nobody finds an old ship
				continue
			}
			own, meters := k.With(m.ID), map[string]int64{"train": 694_523, "plane": 291_047, "boat": 275_561, "ship": 1_157_037}[k.ID]
			took := time.Duration(float64(meters) / 1000 / float64(m.Fast) * float64(time.Hour))
			if own.Air != nil {
				took = own.Air.Flight(float64(meters))
			} else if own.Water != nil {
				took = time.Duration(float64(meters) / 1000 / own.Water.Kmh * float64(time.Hour))
			}
			var crew Money
			for _, s := range own.Crew().Seats {
				r, _ := CrewRoleByID(s.Role)
				crew += r.Hired(c.Hours(s, took, false))
			}
			t.Logf("%-9s its crew costs %d of %d", m.ID, crew/Euro, own.Cost(meters, 0)/Euro)
			if crew > own.Cost(meters, 0)+5*Euro {
				t.Errorf("%s: the crew costs %d, and the whole trip %d", m.ID, crew/Euro, own.Cost(meters, 0)/Euro)
			}
		}
		if sum < 0.999 || sum > 1.001 {
			t.Errorf("%s: the seats do %.2f of the work", k.ID, sum)
		}
	}
	h := time.Hour
	for name, x := range map[string]struct {
		k        LineKind
		seat     string
		atAnchor bool
		want     time.Duration
	}{
		"each engine driver has one half": {Train, "driver1", false, 6 * h}, "everybody is there for the whole flight": {Plane, "firstOfficer", false, 11*h + 30*time.Minute},
		"two crews": {Boat, "skipper2", false, 5 * h}, "one crew": {Boat, "skipper", true, 10 * h}, "and the other one is not there": {Boat, "deckhand2", true, 0},
	} {
		s, _ := x.k.Crew().Seat(x.seat)
		if got := x.k.Crew().Hours(s, 10*h, x.atAnchor); got != x.want {
			t.Errorf("%s: %v, want %v", name, got, x.want)
		}
	}
}

// One trip fits the hours of everybody on board, on each line and also with everything that a model can take. There and
// back fits only on a shorter line, so own engine drivers from Rostock rest in Brno. Only the old locomotive from the shed
// is so slow there that both of them work for more than 11 hours, when it is full.
func TestEachLineFitsTheCrew(t *testing.T) {
	for id, k := range map[string]LineKind{"rail": Train.On(PragueHamburg), "rail-2": Train.On(NurembergVienna), "rail-3": Train.On(RostockBrno), "rail-4": Train.On(HelsinkiOulu), "air-4": Plane.On(HelsinkiRovaniemi), "air": Plane.On(PragueVienna), "air-2": Plane.On(BerlinMunich), "air-3": Plane.On(LeipzigBratislava)} {
		meters := float64(lines.WayOf(id).Meters)
		for _, m := range k.Models {
			moves := time.Duration(meters / 1000 / m.Speed(m.MaxTonnes) * float64(time.Hour))
			if own := k.With(m.ID); own.Air != nil {
				moves = own.Air.Flight(meters)
			}
			for _, s := range k.Crew().Seats {
				if h := k.Crew().Hours(s, moves, false); h > k.Crew().Most {
					t.Errorf("%s: %s works %v on %s, and may work %v", id, s.ID, h, m.ID, k.Crew().Most)
				}
			}
		}
	}
}

func TestTiredCrews(t *testing.T) {
	at, h := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC), time.Hour
	d := CrewDuty{Worked: 6 * h, FreeAt: at}
	c := Train.Crew()
	if !c.CanWork(d, at.Add(h), 4*h) || c.CanWork(d, at.Add(h), 5*h) || c.CanWork(d, at.Add(c.Rest-time.Second), 5*h) || !c.CanWork(d, at.Add(c.Rest), 5*h) {
		t.Error("10 hours are the most, and 11 hours of rest are enough")
	}
	if !c.CanWork(CrewDuty{}, at, 30*h) {
		t.Error("somebody who is rested can always begin, because nobody can leave a train on the way")
	}
	if !Boat.Crew().CanWork(CrewDuty{Worked: 400 * h, FreeAt: at}, at, 40*h) {
		t.Error("on a boat, nobody gets tired")
	}
}

func TestCrewHabits(t *testing.T) {
	seen := map[string]bool{}
	all := CrewFactors{1, 1, 1, 1}
	for _, x := range CrewTraits {
		if x.ID == "" || x.Text == "" || seen[x.ID] || len(x.topics) == 0 {
			t.Errorf("trait %+v", x)
		}
		seen[x.ID] = true
		all = all.with(x.CrewFactors)
		for _, f := range []float64{x.Energy, x.Wear, x.Time, x.Wages} {
			if f < 0.9 || f > 1.1 {
				t.Errorf("%s changes too much: %+v", x.ID, x.CrewFactors)
			}
		}
	}
	// As a whole, a hidden habit is as often a nice surprise as a bad one.
	for _, f := range []float64{all.Energy, all.Wear, all.Time, all.Wages} {
		if f < 0.9 || f > 1.1 {
			t.Errorf("all traits together change %+v", all)
		}
	}
	p := CrewPerson{Wage: 100, Traits: []string{"night_owl"}}
	if p.Factors(false) != usualCrew || p.Factors(true).Energy >= 1 {
		t.Error("the night owl only helps in the night")
	}
	if f := (CrewPerson{Knows: 400}).Factors(false); f.Energy != 1-knownSaves || f.Wear != 1-knownSaves || f.Time != 1 {
		t.Errorf("somebody who knows the carrier well: %+v", f)
	}
	for from, to := range crewTraitOf {
		TraitByID(from)
		CrewTraitByID(to)
	}
	secret := "gentle"
	traits, hidden := Driver{Traits: []string{"light_foot", "experienced"}}.Learns(&secret)
	if !slices.Equal(traits, []string{"saver"}) || hidden == nil || *hidden != "careful" {
		t.Errorf("a truck driver brings %v and %v", traits, hidden)
	}
	secret = "rolls" // the same habit as the one that everybody knows
	if _, hidden := (Driver{Traits: []string{"light_foot"}}).Learns(&secret); hidden != nil {
		t.Errorf("it hides %s", *hidden)
	}
}

func TestOfSeatsCountsWhoIsThere(t *testing.T) {
	c := Boat.Crew()
	saver := CrewPerson{Wage: 100, Traits: []string{"saver"}}
	if c.OfSeats(nil, false, false) != usualCrew {
		t.Error("hired people change nothing")
	}
	one, two := c.OfSeats(map[string]CrewPerson{"skipper": saver}, false, false), c.OfSeats(map[string]CrewPerson{"skipper": saver}, true, false)
	if one.Energy >= 1 || two.Energy >= one.Energy {
		t.Errorf("at anchor, the first skipper does everything: %+v and %+v", one, two)
	}
}

// Neither the words nor the wage of an applicant may follow from what is hidden.
func TestCrewInterviewKeepsTheSecret(t *testing.T) {
	r, _ := CrewRoleByID("captain")
	wages := map[string][]int{}
	rng := rand.New(rand.NewPCG(1, 2))
	for range 20_000 {
		list := CrewInterview(rng, r)
		if len(list) != Applicants {
			t.Fatal(len(list))
		}
		var told []string
		for _, a := range list {
			if x := CrewTraitByID(a.Hidden); x.isOpen || !x.goesWith(a.Traits) || a.Wage < lowestWage || a.Wage > highestWage || a.Age < r.Ages[0] || a.Age > r.Ages[1] {
				t.Fatalf("applicant %+v", a)
			}
			for _, id := range a.Traits {
				if slices.Contains(told, id) {
					t.Fatalf("two people tell the same: %+v", list)
				}
			}
			told = append(told, a.Traits...)
			if slices.Equal(a.Traits, []string{"papers"}) {
				wages[a.Hidden] = append(wages[a.Hidden], a.Wage)
			}
		}
	}
	for id, list := range wages {
		sum := 0
		for _, w := range list {
			sum += w
		}
		if mean := float64(sum) / float64(len(list)); len(list) > 60 && (mean < 102 || mean > 104.5) {
			t.Errorf("with %s hidden, the same person wants %.1f", id, mean)
		}
	}
}

func TestNightsAtAnchor(t *testing.T) {
	day := func(d, h, m int) time.Time { return time.Date(2027, 1, d, h, m, 0, 0, time.UTC) }
	for _, x := range []struct {
		at, until, next time.Time
		is              bool
	}{
		{day(4, 12, 0), time.Time{}, day(4, 21, 0), false}, {day(4, 21, 0), day(5, 7, 0), day(5, 21, 0), true}, {day(5, 3, 0), day(5, 7, 0), day(5, 21, 0), true}, {day(5, 7, 0), time.Time{}, day(5, 21, 0), false},
	} {
		if until, is := AtAnchor(x.at, AnchorFor); is != x.is || is && !until.Equal(x.until) || !NextAnchor(x.at).Equal(x.next) {
			t.Errorf("at %v: %v, %v, and then %v", x.at, until, is, NextAnchor(x.at))
		}
	}
}

// Somebody careful, somebody normal and somebody careless find their people and make the same 100 trips
// with them, each one as soon as possible. Whoever is too tired stays in the seat, and a hired person
// does the work. Nobody has less than a company with hired people only, and good people are worth it.
func TestThreePlayersAndTheirCrews(t *testing.T) {
	const trips, companies = 100, 150
	usual := StandardRates.WagePerHour
	for _, tc := range []struct {
		kind    LineKind
		meters  int64
		loads   float64
		tonnes  float64 // of each, with what comes along
		care    Money   // for the parts, with each trip
		between time.Duration
	}{
		{Train, 694_523, 12, 34, 441 * Euro, 3 * time.Hour}, {Plane, 291_047, 3.5, 0.75, 491 * Euro, 90 * time.Minute}, {Boat, 275_561, 30, 25, 371 * Euro, 8 * time.Hour},
	} {
		rules, m := tc.kind.Crew(), tc.kind.Machine
		tonnes := tc.loads * tc.tonnes
		var moves time.Duration
		if a := tc.kind.Air; a != nil {
			moves = a.Flight(float64(tc.meters))
		} else {
			kmh := tc.kind.Usual().Speed(tonnes)
			if w := tc.kind.Water; w != nil {
				kmh = w.Kmh
			}
			moves = time.Duration(float64(tc.meters) / 1000 / kmh * float64(time.Hour))
		}
		energy := func(f float64) Money {
			if a := tc.kind.Air; a != nil {
				return m.Energy.Costs(int(float64(a.kg(moves))*f), m.Energy.Price)
			}
			return m.Energy.Costs(m.Energy.Needs(tc.meters, tonnes, moves, f), m.Energy.Price)
		}
		// worth is what a player can know about an applicant.
		worth := func(r CrewRole, s CrewSeat, a CrewApplicant) float64 {
			p := CrewPerson{Wage: a.Wage, Traits: a.Traits}
			f := p.Factors(false)
			return -float64(p.Pays(r, usual, rules.Hours(s, moves, false), false)) - s.Part*((f.Energy-1)*float64(energy(1))+(f.Wear-1)*float64(tc.care))
		}
		var saves [3]float64
		names := []string{"careful", "normal", "careless"}
		ownShare := 0.0
		for who := range names {
			rng := rand.New(rand.NewPCG(7, 8))
			for range companies {
				people, duty := map[string]CrewPerson{}, map[string]CrewDuty{}
				var spent Money
				hire := func() {
					for _, s := range rules.Seats {
						r, _ := CrewRoleByID(s.Role)
						list := CrewInterview(rng, r)
						spent += r.Advert
						best := list[0]
						if who == 1 && list[1].Wage < best.Wage { // only looks at the wage of two of them
							best = list[1]
						}
						if who == 0 {
							best = slices.MaxFunc(list, func(a, b CrewApplicant) int { return cmp.Compare(worth(r, s, a), worth(r, s, b)) })
							if worth(r, s, best) < worth(r, s, CrewApplicant{Wage: 100}) { // nobody of them is good, so it needs another advert
								again := CrewInterview(rng, r)
								spent += r.Advert
								best = slices.MaxFunc(append(again, best), func(a, b CrewApplicant) int { return cmp.Compare(worth(r, s, a), worth(r, s, b)) })
							}
						}
						people[s.ID], duty[s.ID] = CrewPerson{Wage: best.Wage, Traits: append(best.Traits, best.Hidden)}, CrewDuty{}
					}
				}
				hire()
				at := time.Date(2027, 1, 4, 12, 0, 0, 0, time.UTC)
				for i := range trips {
					if who == 2 && i > 0 && i%25 == 0 { // all of them have to go, for no reason
						hire()
					}
					if tc.kind.Every > 0 {
						at = at.Add(tc.kind.Every - time.Nanosecond).Truncate(tc.kind.Every)
					}
					there := map[string]CrewPerson{}
					for _, s := range rules.Seats {
						r, _ := CrewRoleByID(s.Role)
						hours := rules.Hours(s, moves, false)
						spent -= r.Hired(hours) // that is in the price of every trip
						p := people[s.ID]
						if !rules.CanWork(duty[s.ID], at, hours) {
							spent += r.Hired(hours)
							continue
						}
						spent += p.Pays(r, usual, hours, IsNight(at))
						there[s.ID] = p
						if rules.Most > 0 {
							duty[s.ID] = CrewDuty{rules.At(duty[s.ID], at) + hours, at.Add(moves + tc.kind.Unload)}
						}
						p.Knows++
						people[s.ID] = p
						ownShare += 1 / float64(len(names)*companies*trips*len(rules.Seats))
					}
					f := rules.OfSeats(there, false, IsNight(at))
					spent += energy(f.Energy) - energy(1) + Money((f.Wear-1)*float64(tc.care))
					at = at.Add(moves + tc.kind.Unload + tc.between)
				}
				saves[who] -= float64(spent) / 100 / trips / companies
			}
		}
		t.Logf("%s: own people sit in %.0f%% of the seats. Less than with hired people, for each trip: careful EUR %.0f, normal EUR %.0f, careless EUR %.0f", tc.kind.ID, 100*ownShare, saves[0], saves[1], saves[2])
		if saves[0] <= saves[1] || saves[1] <= saves[2] || saves[2] <= 0 {
			t.Errorf("%s: %v", tc.kind.ID, saves)
		}
	}
}

const leastOfCrew = 3.0 // the same as in wantCrewFits

// A boat's trip costs the same for any length, but its people are paid by the hour. So the longest trip that
// exists costs less than its crew: against the stream of the highest water on which a boat may leave, in fog,
// slowly, with worn parts and with as many waits for others as there can be. The random worlds check every
// trip against the same share, see wantCrewFits.
func TestTheLongestTripOfABoat(t *testing.T) {
	for _, m := range append(slices.Clone(Boat.Models), Boat.Old()) {
		k := Boat.With(m.ID)
		crew := func(hours time.Duration, atAnchor bool) (sum Money) {
			for _, s := range k.Crew().Seats {
				if s.Works(atAnchor) {
					r, _ := CrewRoleByID(s.Role)
					sum += r.Hired(k.Crew().Hours(s, hours, atAnchor))
				}
			}
			return sum
		}
		fog, _ := RiverSlower(Fog)
		slow := 1.0
		for _, x := range k.Way.Modes {
			slow = min(slow, x.Speed)
		}
		took := func(kmh, more float64) time.Duration { return time.Duration(275.561 / kmh * more * float64(time.Hour)) }
		usual, longest := took(k.Water.Kmh, 1), took(k.Water.Speed(elbe.FloodCm, true)*fog*slow*(1-worstSlower), 1.25)
		if up := took(k.Water.Speed(elbe.FloodCm, false)*fog*slow*(1-worstSlower), 1.25); up > longest {
			longest = up
		}
		// At anchor in the nights, the second crew stays at home, and a full tank needs no energy.
		costs := k.Cost(275_561, 0) + crew(longest, true) - crew(longest, false)
		share := float64(costs) / float64(crew(longest, true))
		t.Logf("%-9s usual %.0f h, crew %d of %d. Longest %.0f h, crew %d of %d, %.0f%%", m.ID, usual.Hours(), crew(usual, false)/Euro, k.Cost(275_561, 0)/Euro, longest.Hours(), crew(longest, true)/Euro, costs/Euro, 100*share)
		if share <= 1.0/leastOfCrew {
			t.Errorf("%s: the longest trip costs %d, and its crew %d", m.ID, costs/Euro, crew(longest, true)/Euro)
		}
	}
}
