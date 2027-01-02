package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// The crews of trains, planes and boats. Each carrier has seats. In a seat sits somebody who works for
// the company, or a hired person comes for one trip. A company that does nothing has hired people
// only, and they are in the price of a trip already. These numbers are rough, like all others of the
// lines, and no simulation has seen them.

// CrewRole is a job on a carrier.
type CrewRole struct {
	ID string // stored in the database, so it may never disappear

	Wage      float64 // for each hour, compared with a truck driver
	HiredTrip Money   // what somebody costs who comes for one trip
	HiredHour Money   // and for each hour of it
	Advert    Money
	Ages      [2]int

	School      Money // for a truck driver who wants to learn it. 0 if that is not possible.
	SchoolTrips int   // as a pupil, before the licence
}

var CrewRoles = []CrewRole{
	{ID: "engineDriver", Wage: 1.25, HiredTrip: 50 * Euro, HiredHour: 32 * Euro, Advert: 250 * Euro, Ages: [2]int{22, 63}, School: 1_500 * Euro, SchoolTrips: 3},
	{ID: "captain", Wage: 2.7, HiredTrip: 120 * Euro, HiredHour: 70 * Euro, Advert: 400 * Euro, Ages: [2]int{32, 62}},
	{ID: "firstOfficer", Wage: 1.7, HiredTrip: 80 * Euro, HiredHour: 45 * Euro, Advert: 300 * Euro, Ages: [2]int{23, 48}},
	{ID: "skipper", Wage: 1.2, HiredTrip: 40 * Euro, HiredHour: 20 * Euro, Advert: 250 * Euro, Ages: [2]int{26, 65}, School: 900 * Euro, SchoolTrips: 2},
	{ID: "deckhand", Wage: 0.85, HiredTrip: 30 * Euro, HiredHour: 13 * Euro, Advert: 150 * Euro, Ages: [2]int{19, 58}},

	// On a ship. Each job belongs to one kind of line, so these have names of their own.
	{ID: "master", Wage: 1.8, HiredTrip: 90 * Euro, HiredHour: 28 * Euro, Advert: 400 * Euro, Ages: [2]int{32, 64}},
	{ID: "mate", Wage: 1.3, HiredTrip: 60 * Euro, HiredHour: 20 * Euro, Advert: 300 * Euro, Ages: [2]int{24, 52}},
	{ID: "shipEngineer", Wage: 1.3, HiredTrip: 60 * Euro, HiredHour: 20 * Euro, Advert: 300 * Euro, Ages: [2]int{24, 62}},
	{ID: "sailor", Wage: 0.8, HiredTrip: 35 * Euro, HiredHour: 12 * Euro, Advert: 150 * Euro, Ages: [2]int{19, 58}, School: 700 * Euro, SchoolTrips: 2},
}

// CrewRoleByID returns a role that exists.
func CrewRoleByID(id string) (CrewRole, bool) {
	i := slices.IndexFunc(CrewRoles, func(r CrewRole) bool { return r.ID == id })
	if i < 0 {
		return CrewRole{}, false
	}
	return CrewRoles[i], true
}

// WagePerHour is what somebody in this job gets when truck drivers get the usual wage. As for them, it
// is a round number.
func (r CrewRole) WagePerHour(usual Money, percent int) Money {
	const step = 10
	return Money(math.Round(float64(usual)*r.Wage*float64(percent)/100/step)) * step
}

// Hired is what somebody costs who comes for one trip.
func (r CrewRole) Hired(hours time.Duration) Money {
	return (r.HiredTrip + Money(hours.Hours()*float64(r.HiredHour)) + Euro/2) / Euro * Euro
}

// CrewSeat is a place for one person on a carrier.
type CrewSeat struct {
	ID   string // stored, too
	Role string
	Part float64 // how much of the work on the whole way this person does
}

// CrewRules are those for a kind of line.
type CrewRules struct {
	Seats  []CrewSeat
	Around time.Duration // the work before and after a trip

	// How long somebody may work before a rest. Zero for those who live on board: they have their free
	// time there.
	Most, Rest time.Duration

	HalfAtSea bool          // everybody works for half of the way, and somebody else does the rest
	Longest   time.Duration // a trip that takes longer counts as one of this length, 0 for none. The weather is nobody's fault.
}

// Pupil is the seat of somebody who still learns. It is there on every carrier, and does no work.
const Pupil = "pupil"

var crews = map[string]CrewRules{
	"train": {Seats: []CrewSeat{{"driver1", "engineDriver", 0.5}, {"driver2", "engineDriver", 0.5}}, Around: time.Hour, Most: 10 * time.Hour, Rest: 11 * time.Hour},
	"plane": {Seats: []CrewSeat{{"captain", "captain", 0.6}, {"firstOfficer", "firstOfficer", 0.4}}, Around: 90 * time.Minute, Most: 12 * time.Hour, Rest: 10 * time.Hour},
	"boat":  {Seats: []CrewSeat{{"skipper", "skipper", 0.35}, {"deckhand", "deckhand", 0.15}, {"skipper2", "skipper", 0.35}, {"deckhand2", "deckhand", 0.15}}},
	"ship":  {Seats: []CrewSeat{{"master", "master", 0.3}, {"mate", "mate", 0.3}, {"shipEngineer", "shipEngineer", 0.2}, {"sailor", "sailor", 0.1}, {"sailor2", "sailor", 0.1}}, HalfAtSea: true, Longest: 56 * time.Hour},
}

// Crew are the rules for the people on a kind of line.
func (k LineKind) Crew() CrewRules {
	c := crews[k.ID]
	if len(k.Models) == 1 && len(k.Models[0].without) > 0 { // a small one has fewer people
		c.Seats = slices.DeleteFunc(slices.Clone(c.Seats), func(s CrewSeat) bool { return slices.Contains(k.Models[0].without, s.ID) })
	}
	return c
}

// Seat returns one of them by its id.
func (c CrewRules) Seat(id string) (CrewSeat, bool) {
	i := slices.IndexFunc(c.Seats, func(s CrewSeat) bool { return s.ID == id })
	if i < 0 {
		return CrewSeat{}, false
	}
	return c.Seats[i], true
}

// Has reports whether somebody in this job has a seat there.
func (c CrewRules) Has(role string) bool {
	return slices.ContainsFunc(c.Seats, func(s CrewSeat) bool { return s.Role == role })
}

// isSecond reports whether a seat belongs to the second crew of a boat, which works while the first
// one sleeps.
func (s CrewSeat) isSecond() bool { return s.ID == "skipper2" || s.ID == "deckhand2" }

// Works reports whether anybody sits there on a trip. At anchor during the night, a boat needs no
// second crew.
func (s CrewSeat) Works(atAnchor bool) bool { return !atAnchor || !s.isSecond() }

// Hours is how long the person in a seat works on a trip that moves for so long.
func (c CrewRules) Hours(s CrewSeat, moves time.Duration, atAnchor bool) time.Duration {
	if c.Longest > 0 {
		moves = min(moves, c.Longest)
	}
	switch {
	case !s.Works(atAnchor):
		return 0
	case c.HalfAtSea || s.Role == "engineDriver" || (s.Role == "skipper" || s.Role == "deckhand") && !atAnchor:
		moves /= 2 // the other one does the rest
	}
	return c.Around + moves
}

// CrewDuty is how long somebody has worked since the last rest, in game time.
type CrewDuty struct {
	Worked time.Duration
	FreeAt time.Time
}

// At is what still counts of it at some moment. After a whole rest, that is nothing.
func (c CrewRules) At(d CrewDuty, at time.Time) time.Duration {
	if c.Most == 0 || at.Sub(d.FreeAt) >= c.Rest {
		return 0
	}
	return d.Worked
}

// CanWork reports whether somebody may still work for so long. A trip that is longer than the most
// that is allowed is possible for somebody who is rested, because nobody can leave on the way.
func (c CrewRules) CanWork(d CrewDuty, at time.Time, hours time.Duration) bool {
	worked := c.At(d, at)
	return worked == 0 || worked+hours <= c.Most
}

// CrewFactors is what habits change. 1 is as usual.
type CrewFactors struct {
	Energy float64 // current, kerosene or diesel
	Wear   float64 // of all parts
	Time   float64 // on the way
	Wages  float64 // for the same trip
}

var usualCrew = CrewFactors{1, 1, 1, 1}

func (f CrewFactors) with(o CrewFactors) CrewFactors {
	return CrewFactors{f.Energy * o.Energy, f.Wear * o.Wear, f.Time * o.Time, f.Wages * o.Wages}
}

// CrewTrait is a habit of somebody on a carrier, like Trait for a truck driver. Players never see the
// numbers.
type CrewTrait struct {
	ID   string // stored in the database, so it may never disappear
	Text string // for the player, who knows this person by now
	CrewFactors
	onlyNight bool     // it counts only for trips that begin in the night
	topics    []string // nobody has two traits about the same thing
	isOpen    bool     // an applicant would always tell, so it is never hidden
}

// CrewTraits are all of them. As for truck drivers, about as many are good as bad.
var CrewTraits = []CrewTrait{
	{"careful", "Is careful with everything, so parts last longer.", CrewFactors{1, 0.90, 1.01, 1}, false, []string{"hand"}, false},
	{"rough", "Stops hard now and then. All the cups know it.", CrewFactors{1, 1.10, 1, 1}, false, []string{"hand"}, false},
	{"saver", "Lets it roll whenever possible, and that saves energy.", CrewFactors{0.95, 1, 1.01, 1}, false, []string{"speed"}, false},
	{"quick", "Likes to be early, and that takes a little more energy.", CrewFactors{1.05, 1, 0.97, 1}, false, []string{"speed"}, false},
	{"night_owl", "Is wide awake at night, and everything runs better then.", CrewFactors{0.94, 0.97, 1, 1}, true, []string{"night"}, false},
	{"sleepy", "Gets sleepy after midnight, and everything takes more then.", CrewFactors{1.05, 1.04, 1, 1}, true, []string{"night"}, false},
	{"handy", "Repairs small things before they become big ones.", CrewFactors{1, 0.92, 1, 1}, false, []string{"care"}, false},
	{"silent", "Only talks about a strange noise when it has become a loud one.", CrewFactors{1, 1.08, 1, 1}, false, []string{"care"}, false},
	{"tidy", "Cleans everything after work and finds problems early.", CrewFactors{1, 0.95, 1, 1}, false, []string{"care"}, false},
	{"cosy", "Likes it very warm at work, also in May.", CrewFactors{1.04, 1, 1, 1}, false, []string{"warm"}, false},
	{"pullover", "Wears a thick pullover and turns the heating off.", CrewFactors{0.97, 1, 1, 1}, false, []string{"warm"}, false},
	{"papers", "Has all papers ready, so nobody is paid for waiting.", CrewFactors{1, 1, 1, 0.95}, false, []string{"papers"}, false},
	{"minutes", "Writes down every minute of work. Really every minute.", CrewFactors{1, 1, 1, 1.05}, false, []string{"papers"}, false},
	{"weather_eye", "Looks at the clouds and knows what comes.", CrewFactors{0.98, 1, 0.99, 1}, false, []string{"way"}, false},
	{"photos", "Goes slower for every nice view, and has photos of all of them.", CrewFactors{1, 1, 1.03, 1}, false, []string{"way"}, false},
	{"experienced", "Has done this for so long that hardly anything is new.", CrewFactors{0.97, 0.94, 1, 1}, false, []string{"way", "career"}, true},
	{"beginner", "Is new in this job and learns something on every trip.", CrewFactors{1.03, 1.05, 1, 1}, false, []string{"speed", "career"}, true},
}

// CrewTraitByID returns a trait that exists.
func CrewTraitByID(id string) CrewTrait {
	return CrewTraits[slices.IndexFunc(CrewTraits, func(t CrewTrait) bool { return t.ID == id })]
}

func (t CrewTrait) goesWith(others []string) bool {
	return !slices.ContainsFunc(others, func(id string) bool {
		return slices.ContainsFunc(CrewTraitByID(id).topics, func(topic string) bool { return slices.Contains(t.topics, topic) })
	})
}

const (
	// Somebody who has made KnownAfter trips with a carrier saves the most.
	KnownAfter = 20
	knownSaves = 0.04
)

// CrewPerson is what the rules know about somebody in a seat.
type CrewPerson struct {
	Wage   int      // for each hour, in percent of the usual one of the job
	Traits []string // all of them, also the one that nobody has noticed yet
	Knows  int      // trips with this carrier
}

// Factors is what this person changes on a trip.
func (p CrewPerson) Factors(atNight bool) CrewFactors {
	f := usualCrew
	for _, id := range p.Traits {
		if t := CrewTraitByID(id); !t.onlyNight || atNight {
			f = f.with(t.CrewFactors)
		}
	}
	known := 1 - knownSaves*float64(min(p.Knows, KnownAfter))/KnownAfter
	f.Energy, f.Wear = f.Energy*known, f.Wear*known
	return f
}

// Pays is the wage of a trip with so many hours of work.
func (p CrewPerson) Pays(r CrewRole, usual Money, hours time.Duration, atNight bool) Money {
	return Money(math.Round(float64(r.WagePerHour(usual, p.Wage)) * hours.Hours() * p.Factors(atNight).Wages))
}

// OfSeats is what a whole crew changes together. Each person counts as much as the work in the seat,
// and a hired one changes nothing. On a boat at anchor, the first crew does everything.
func (c CrewRules) OfSeats(people map[string]CrewPerson, atAnchor, atNight bool) CrewFactors {
	var f CrewFactors
	var all float64
	for _, s := range c.Seats {
		if !s.Works(atAnchor) {
			continue
		}
		one := usualCrew
		if p, ok := people[s.ID]; ok {
			one = p.Factors(atNight)
		}
		f.Energy, f.Wear, f.Time, all = f.Energy+s.Part*one.Energy, f.Wear+s.Part*one.Wear, f.Time+s.Part*one.Time, all+s.Part
	}
	if all == 0 {
		return usualCrew
	}
	return CrewFactors{f.Energy / all, f.Wear / all, f.Time / all, 1}
}

// IsNight reports whether a trip that begins at a moment of the game counts as one in the night.
func IsNight(at time.Time) bool { return at.UTC().Hour() >= 20 || at.UTC().Hour() < 5 }

// A boat without a second crew lies at anchor from this hour on, and for so long.
const (
	anchorFrom = 21
	AnchorFor  = 10 * time.Hour
)

// AtAnchor returns until when a boat rests at a moment of the game, and false if it can sail. How long
// the nights are is usually AnchorFor.
func AtAnchor(at time.Time, nights time.Duration) (until time.Time, is bool) {
	until = NextAnchor(at).AddDate(0, 0, -1).Add(nights)
	return until, at.Before(until)
}

// NextAnchor is the evening on which a boat stops that sails at a moment of the day.
func NextAnchor(at time.Time) time.Time {
	at = at.UTC()
	evening := time.Date(at.Year(), at.Month(), at.Day(), anchorFrom, 0, 0, 0, time.UTC)
	if !at.Before(evening) {
		evening = evening.AddDate(0, 0, 1)
	}
	return evening
}

// CrewApplicant is somebody who answers an advert.
type CrewApplicant struct {
	Age    int
	Wage   int      // in percent
	Traits []string // that the words tell
	Hidden string   // another one. Neither the words nor the wage may depend on it.
}

// CrewInterview invents them, like Interview for truck drivers.
func CrewInterview(rng *rand.Rand, r CrewRole) []CrewApplicant {
	var told []string // by any of them
	list := make([]CrewApplicant, Applicants)
	for i := range list {
		a := &list[i]
		for range 1 + rng.IntN(2) {
			if t, ok := pickCrewTrait(rng, func(t CrewTrait) bool { return !slices.Contains(told, t.ID) && t.goesWith(a.Traits) }); ok {
				a.Traits, told = append(a.Traits, t.ID), append(told, t.ID)
			}
		}
		least, most := r.Ages[0], r.Ages[1]
		if slices.Contains(a.Traits, "experienced") {
			least = max(least, 42)
		}
		a.Age = least + rng.IntN(max(most-least, 0)+1)
		a.Wage = crewAsks(a.Traits, rng.IntN(13)-6)
	}
	// Only now, so that nothing above can follow from it.
	for i := range list {
		t, _ := pickCrewTrait(rng, func(t CrewTrait) bool { return !t.isOpen && t.goesWith(list[i].Traits) })
		list[i].Hidden = t.ID
	}
	return list
}

func pickCrewTrait(rng *rand.Rand, suits func(CrewTrait) bool) (CrewTrait, bool) {
	fits := slices.DeleteFunc(slices.Clone(CrewTraits), func(t CrewTrait) bool { return !suits(t) })
	if len(fits) == 0 {
		return CrewTrait{}, false
	}
	return fits[rng.IntN(len(fits))], true
}

// crewAsks returns the wage that somebody wants. As for truck drivers, good habits cost a part of what
// they save, and the rest is a matter of luck.
func crewAsks(traits []string, luck int) int {
	f := CrewPerson{Traits: traits}.Factors(false)
	saves := 1.2*(1-f.Energy) + 0.6*(1-f.Wear) + 0.6*(1-f.Time) + 0.6*(1-f.Wages)
	return min(max(100+luck+int(math.Round(100*saves)), lowestWage), highestWage)
}

// crewTraitOf says which habit of a truck driver one still notices on a carrier.
var crewTraitOf = map[string]string{
	"gentle": "careful", "kerbs": "rough", "light_foot": "saver", "quick": "quick", "rolls": "saver", "cosy": "cosy", "quiet_breaks": "pullover", "handy": "handy",
	"crumbs": "silent", "tidy": "tidy", "papers": "papers", "chatty": "photos", "minutes": "minutes", "wrong_turns": "photos", "shortcuts": "weather_eye",
}

// Learns returns what somebody brings along from driving trucks. The secret of a truck driver stays one,
// unless it does not fit to anything here.
func (d Driver) Learns(hidden *string) (traits []string, secret *string) {
	traits = []string{}
	add := func(id string) (string, bool) {
		to, ok := crewTraitOf[id]
		return to, ok && CrewTraitByID(to).goesWith(traits)
	}
	for _, id := range d.Traits {
		if to, ok := add(id); ok {
			traits = append(traits, to)
		}
	}
	if hidden != nil {
		if to, ok := add(*hidden); ok {
			secret = &to
		}
	}
	return traits, secret
}
