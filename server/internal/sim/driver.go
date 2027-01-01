package sim

import (
	"math"
	"math/rand/v2"
	"slices"
	"time"
)

// Driver is what the rules know about somebody who drives for a company.
type Driver struct {
	Wage   int      // per hour, in percent of the usual wage
	Traits []string // all of them, also the one that nobody has noticed yet

	// Breakfast is how much less fuel and wear the trip needs, in tenths of a percent, because
	// it begins at the home of the player. See HomeHelp.
	Breakfast int
}

// Usual is a driver like the player, or the helper who comes with the van.
var Usual = Driver{Wage: 100}

const (
	// NoticedAfter is how many finished trips it takes until the player knows a
	// driver well.
	NoticedAfter = 5

	// SpareDrivers is how many more drivers than vehicles a company can have.
	SpareDrivers = 1

	// AdvertPrice is what a job advert costs. It brings some people at once.
	AdvertPrice = 200 * Euro
	Applicants  = 3
	// PatienceOfApplicants is how long they wait for an answer.
	PatienceOfApplicants = 24 * time.Hour

	lowestWage, highestWage = 85, 115 // percent
)

// Trait is a habit of a driver that changes a little what a trip costs. Players
// never see the numbers.
type Trait struct {
	ID   string // stored in the database, so it may never disappear
	Text string // for the player, who knows the driver by now
	Factors
	topics []string // nobody has two traits about the same thing
	isOpen bool     // an applicant would always tell, so it is never hidden
}

// Traits are all of them. About as many are good as bad, so what an applicant
// hides is a nice surprise as often as a bad one.
var Traits = []Trait{
	{"gentle", "Brakes gently, so tyres last longer.", Factors{1, 1, 0.90}, []string{"brakes"}, false},
	{"kerbs", "Meets a kerb now and then. The kerb always wins.", Factors{1, 1, 1.10}, []string{"brakes"}, false},
	{"light_foot", "Has a light foot, so the tank stays full for longer.", Factors{0.95, 1, 1}, []string{"foot"}, false},
	{"quick", "Likes to be quick, and that makes the engine thirsty.", Factors{1.06, 1, 1}, []string{"foot"}, false},
	{"rolls", "Sees a red light early and just rolls there.", Factors{0.97, 1, 0.94}, []string{"foot", "brakes"}, false},
	{"cosy", "Lets the engine run during breaks, because it is so cosy.", Factors{1.04, 1, 1}, []string{"breaks"}, false},
	{"quiet_breaks", "Turns the engine off at every stop, even at a long red light.", Factors{0.97, 1, 1}, []string{"breaks"}, false},
	{"handy", "Repairs small things before they become big ones.", Factors{1, 1, 0.90}, []string{"care"}, false},
	{"crumbs", "Eats while driving. There are crumbs in every button.", Factors{1, 1, 1.07}, []string{"care"}, false},
	{"tidy", "Washes the truck every week and finds problems early.", Factors{1, 1, 0.94}, []string{"care"}, false},
	{"papers", "Has all papers ready, so nobody is paid for waiting.", Factors{1, 0.96, 1}, []string{"ramp"}, false},
	{"chatty", "Talks to everybody at the ramp, and that takes time.", Factors{1, 1.05, 1}, []string{"ramp"}, false},
	{"helps", "Helps with loading, so the working day is a bit shorter.", Factors{1, 0.95, 1}, []string{"ramp"}, false},
	{"minutes", "Writes down every minute of work. Really every minute.", Factors{1, 1.04, 1}, []string{"ramp"}, false},
	{"wrong_turns", "Takes a wrong turn now and then, and finds something nice there.", Factors{1.05, 1, 1}, []string{"way"}, false},
	{"shortcuts", "Knows a shorter way to nearly every gate.", Factors{0.96, 1, 1}, []string{"way"}, false},
	{"experienced", "Has seen every motorway and every kind of weather.", Factors{0.97, 1, 0.94}, []string{"way", "career"}, true},
	{"beginner", "Is new in this job and learns something on every trip.", Factors{1.04, 1, 1.05}, []string{"foot", "career"}, true},
}

// TraitByID returns a trait that exists.
func TraitByID(id string) Trait {
	return Traits[slices.IndexFunc(Traits, func(t Trait) bool { return t.ID == id })]
}

func (t Trait) goesWith(others []string) bool {
	return !slices.ContainsFunc(others, func(id string) bool {
		return slices.ContainsFunc(TraitByID(id).topics, func(topic string) bool { return slices.Contains(t.topics, topic) })
	})
}

// habits is what all traits of a driver do together, and a good breakfast.
func (d Driver) habits() Factors {
	f := Factors{1, 1, 1}
	for _, id := range d.Traits {
		t := TraitByID(id)
		f = Factors{f.Fuel * t.Fuel, f.Wages * t.Wages, f.Upkeep * t.Upkeep}
	}
	if d.Breakfast != 0 {
		calm := 1 - float64(d.Breakfast)/1000
		f.Fuel, f.Upkeep = f.Fuel*calm, f.Upkeep*calm
	}
	return f
}

// WagePerHour returns what a driver gets when others get the usual wage. What
// differs from it is a round number, because nobody asks for 12.46 EUR.
func (d Driver) WagePerHour(usual Money) Money {
	const step = 10
	return usual + Money(math.Round(float64(usual)*float64(d.Wage-100)/100/step))*step
}

// Applicant is somebody who wants to drive for a company.
type Applicant struct {
	Age    int
	Wage   int      // see Driver
	Traits []string // that the words tell
	Hidden string   // another one. Neither the words nor the wage may depend on it.
}

// Driver returns what the applicant will be like at work.
func (a Applicant) Driver() Driver {
	return Driver{Wage: a.Wage, Traits: append(slices.Clone(a.Traits), a.Hidden)}
}

// Interview invents the people who answer a job advert. Each one has something
// else to tell, so that there is a choice.
func Interview(rng *rand.Rand) []Applicant {
	var told []string // by any of them
	list := make([]Applicant, Applicants)
	for i := range list {
		a := &list[i]
		for range 1 + rng.IntN(2) {
			if t, ok := pickTrait(rng, func(t Trait) bool { return !slices.Contains(told, t.ID) && t.goesWith(a.Traits) }); ok {
				a.Traits, told = append(a.Traits, t.ID), append(told, t.ID)
			}
		}
		a.Age = 21 + rng.IntN(43)
		if slices.Contains(a.Traits, "experienced") {
			a.Age = 42 + rng.IntN(22)
		}
		a.Wage = asks(a.Traits, rng.IntN(13)-6)
	}
	// Only now, so that nothing above can follow from it.
	for i := range list {
		t, _ := pickTrait(rng, func(t Trait) bool { return !t.isOpen && t.goesWith(list[i].Traits) })
		list[i].Hidden = t.ID
	}
	return list
}

func pickTrait(rng *rand.Rand, suits func(Trait) bool) (Trait, bool) {
	fits := slices.DeleteFunc(slices.Clone(Traits), func(t Trait) bool { return !suits(t) })
	if len(fits) == 0 {
		return Trait{}, false
	}
	return fits[rng.IntN(len(fits))], true
}

// asks returns the wage that somebody wants. Who saves money knows that and wants
// a part of it, and the rest is a matter of luck.
func asks(traits []string, luck int) int {
	const share = 0.6
	usual := Crew{Model: ModelByID("bozena"), Driver: Usual}.typical()
	saved := usual.Total() - Crew{Model: ModelByID("bozena"), Driver: Driver{Wage: 100, Traits: traits}}.typical().Total()
	wage := 100 + luck + int(math.Round(100*share*float64(saved)/float64(usual.Wages)))
	return min(max(wage, lowestWage), highestWage)
}

// typical returns the costs of a trip of average length.
func (c Crew) typical() TripCosts {
	segments, _ := PlanTrip(EURules, DriverHours{}, Leg{Load: time.Hour, Drive: 8 * time.Hour, Unload: time.Hour})
	return c.CostOf(StandardRates, 500_000, segments)
}

// TrainRide returns how long a driver needs to a vehicle in another city, as the
// crow flies, or in the same one. Only somebody who is already in the city is
// there much sooner than the other driver would have slept.
func TrainRide(meters float64) time.Duration {
	const shortest, longest, step = 2 * time.Hour, 8 * time.Hour, 15 * time.Minute
	ride := shortest + time.Duration(meters/100_000*float64(time.Hour))
	return min(ride, longest).Round(step)
}
