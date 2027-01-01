package sim

import "time"

// The own home of the player. The company pays him a wage of his own, which only the home
// can spend. He chooses it, and it is 0 at the beginning.

const (
	// WageStep and MostWage say which wages are possible with every bill, see YardBillDays.
	WageStep = 50 * Euro
	MostWage = 2_000 * Euro

	// WageKeeps is for how many game days a company keeps the money for everything that it
	// has to pay, and WageReserve is for fuel and the like. At the normal speed, that is
	// enough for a real month without any income, so nobody loses a vehicle soon because of
	// a wage.
	WageKeeps   = 120
	WageReserve = 2_000 * Euro
)

// WageWaits says whether a company needs its money more than the player his wage, when he looks in.
func WageWaits(cash, wage, due Money) bool { return cash-wage < due+WageReserve }

// HomeHelp is what the things in a home do, each with a level from 0 to 3.
type HomeHelp struct{ Bed, Desk, Kitchen int }

var (
	// BedRest is how long the player rests in the city of his home until he may drive for a
	// whole day again. The real rules allow 9 hours on some days.
	BedRest = [...]time.Duration{EURules.DailyRest, 10*time.Hour + 40*time.Minute, 10*time.Hour + 20*time.Minute, 10 * time.Hour}
	// DeskSaves is how much sooner a truck is loaded in that city, because all papers are
	// ready. A van has no papers. It never leaves the city, so that would bring it 5% more.
	DeskSaves = [...]time.Duration{0, 3 * time.Minute, 6 * time.Minute, 10 * time.Minute}
	// KitchenSaves is how much less fuel and wear a trip needs that begins in that city, in
	// tenths of a percent. Whoever had a good breakfast drives calmly.
	KitchenSaves = [...]int{0, 5, 10, 15}
)

// Rested are the rules for a driver who rests at home.
func (h HomeHelp) Rested(r HoursRules) HoursRules {
	r.DailyRest = min(r.DailyRest, BedRest[h.Bed])
	return r
}

// Papers is how much less time it takes to load a truck that needs so long without a desk.
func (h HomeHelp) Papers(handling time.Duration) time.Duration {
	return min(DeskSaves[h.Desk], handling/2)
}

// Breakfast is what the kitchen saves, in tenths of a percent, see Driver.
func (h HomeHelp) Breakfast() int { return KitchenSaves[h.Kitchen] }
