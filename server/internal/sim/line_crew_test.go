package sim

import (
	"math/rand/v2"
	"slices"
	"testing"
	"time"
)

func TestCrewRulesFitTogether(t *testing.T) {
	for _, k := range []LineKind{Train, Plane, Boat} {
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
			// Somebody with the usual wage costs clearly less than a hired person, for any trip that exists.
			for _, h := range []time.Duration{time.Hour, 3 * time.Hour, 12 * time.Hour, 36 * time.Hour} {
				if own, hired := (CrewPerson{Wage: 100}).Pays(r, StandardRates.WagePerHour, h, false), r.Hired(h); own*4 > hired*3 {
					t.Errorf("%s for %v: %d, and hired %d", r.ID, h, own, hired)
				}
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
