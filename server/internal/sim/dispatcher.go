package sim

import (
	"slices"
	"time"
)

const (
	// NextLoads is how many loads a vehicle can have besides the one that it is
	// on. The others are for a night or a day without the player. Whoever always
	// uses them earns less, because loads that are booked long before often
	// arrive late. A third one brings nothing more, but one sees the whole plan. A
	// fourth one would be in time for one load in 300. The dispatcher books only
	// one.
	NextLoads = 3

	// MarketsAhead is how many of them open the market where they end. Otherwise,
	// a longer plan would be a way to look into more markets.
	MarketsAhead = 2

	// NextSteps is how many next steps there can be together with empty drives.
	NextSteps = 6

	// CancelFee is what the customer wants when a company gives a next load back.
	// A next load opens the market of the city where it ends. Without the fee, a
	// player could look into every market for nothing: book, look and cancel. The
	// simulation in the tests shows that this would pay.
	CancelFee = 50 * Euro

	// LaterCancelFee is that for each load if the company does it again, until it has given nothing
	// back for CancelFeeFalls of real time. Loads that go back together count as one time. With 62
	// cities, the first fee alone is too little.
	LaterCancelFee = 75 * Euro
	CancelFeeFalls = 24 * time.Hour
)

// What a dispatcher costs. A part of it depends on the work, because a wage
// alone would hardly matter in a company with ten trucks. The simulation in the
// tests shows that a player who thinks earns more with any rules.
const (
	DispatcherWage     = 400 * Euro
	DispatcherWageDays = 7         // game days from one wage to the next
	DispatcherPerLoad  = 50 * Euro // for each load that the dispatcher booked, on arrival

	// DispatcherWaits is how long a dispatcher works without seeing the player, in
	// real time. Otherwise the trucks of everybody who ever played would take the
	// loads away from those who still do.
	DispatcherWaits = 7 * 24 * time.Hour

	// HandsOff is how long the dispatcher leaves a truck alone after the player has
	// cancelled a load of it, in game time.
	HandsOff = 4 * time.Hour
)

// DispatchRules are what a player tells the dispatcher.
type DispatchRules struct {
	MinPerKm   Money `json:"minPerKm"`   // that a customer pays, for all km of the trip
	MaxEmptyKm int64 `json:"maxEmptyKm"` // to a load in another city

	OverSea bool `json:"overSea"` // also takes loads over the sea, but never drives there empty
}

// UsualRules are those of a new dispatcher.
var UsualRules = DispatchRules{MinPerKm: 110, MaxEmptyKm: 100}

// The highest rules that make any sense.
const (
	HighestMinPerKm   Money = 300
	HighestMaxEmptyKm int64 = 500
)

// Candidate is a trip with a load that the dispatcher could book, worked out as
// if a player had asked for it.
type Candidate struct {
	Income Money // after the penalty for a late delivery
	Costs  Money
	Meters int64 // of all roads
	Empty  int64 // meters to the load, or 0 if it waits in the same city

	Hours   float64 // of the whole trip, in game time
	SeaPays Money   // the part of the income that is for the ferry and the time on it, 0 on land
}

// perKm does not count what a customer pays for the sea, or any load would be a good one there.
func (c Candidate) perKm() float64 { return float64(c.Income-c.SeaPays) / float64(c.Meters) * 1000 }

func (c Candidate) perHour() float64 { return float64(c.Income-c.Costs) / max(c.Hours, 1) }

func (r DispatchRules) allows(c Candidate) bool {
	return c.Empty <= r.MaxEmptyKm*1000 && c.perKm() >= float64(r.MinPerKm) && c.Income > c.Costs
}

// Choose returns the index of the trip that a dispatcher books, or -1 if none
// fits the rules. It is the one with the best pay per km. Where the truck ends
// up is something that only a player thinks about. If some of them lead over the sea, he looks at
// what is left for each hour, because days on a ferry are no kilometres.
func (r DispatchRules) Choose(list []Candidate) int {
	worth := Candidate.perKm
	if slices.ContainsFunc(list, func(c Candidate) bool { return c.SeaPays > 0 && r.allows(c) }) {
		worth = Candidate.perHour
	}
	best := -1
	for i, c := range list {
		if r.allows(c) && (best < 0 || worth(c) > worth(list[best])) {
			best = i
		}
	}
	return best
}
