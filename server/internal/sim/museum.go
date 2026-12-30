package sim

import (
	"cmp"
	"fmt"
	"slices"
	"strconv"
)

// A museum is a building for the vehicles that a company does not want to sell. They do not
// drive any more, and visitors pay to see them. It pays for itself about as slowly as an
// office, and the largest one with only rare vehicles brings no more than the largest
// warehouse.

const (
	// MuseumEntrance is what every visitor pays to come in, if there is anything to see.
	MuseumEntrance = 2 * Euro

	mostAdds = 180 // cents, for one vehicle
	isRare   = 90  // cents. Two of them bring one more visitor, but only up to mostMore.
	mostMore = 2
)

// Exhibit is what visitors know about a vehicle.
type Exhibit struct {
	Model   Model
	IsFirst bool  // it came with the company
	Meters  int64 // for the company
	Years   int   // of its life before, 0 for most
}

// badgeAdds is what a visitor pays for the distance of a vehicle, for each of BadgesAt.
var badgeAdds = []Money{10, 20, 30, 40, 60, 100}

// Adds is what every visitor pays to see it, on top of the entrance, and why. The most
// important reason comes first.
func (e Exhibit) Adds() (Money, []string) {
	type reason struct {
		adds Money
		text string
	}
	var list []reason
	switch {
	case e.IsFirst && e.Model.Type.ID == Van.ID:
		list = append(list, reason{90, "The first van of your company"})
	case e.IsFirst:
		list = append(list, reason{180, "The first truck of your company"})
	case e.Model.IsOld:
		list = append(list, reason{150, "Only a few are left, and you have repaired it"})
	}
	if e.Years >= 20 {
		list = append(list, reason{60, fmt.Sprintf("It is more than %d years old", e.Years/10*10)})
	}
	for i := len(BadgesAt) - 1; i >= 0; i-- {
		if km := BadgesAt[i]; e.Meters >= km*1000 {
			list = append(list, reason{badgeAdds[i], "It has driven " + thousands(km) + " km for you"})
			break
		}
	}
	if len(list) == 0 {
		return 10, []string{"One sees many of them on the road"}
	}
	slices.SortStableFunc(list, func(a, b reason) int { return cmp.Compare(b.adds, a.adds) })
	sum, because := Money(0), make([]string, len(list))
	for i, r := range list {
		sum, because[i] = sum+r.adds, r.text
	}
	return min(sum, mostAdds), because
}

func thousands(n int64) string {
	digits := strconv.FormatInt(n, 10)
	for i := len(digits) - 3; i > 0; i -= 3 {
		digits = digits[:i] + "," + digits[i:]
	}
	return digits
}

// VisitorsFor is how many people come in a game day, with what each vehicle adds. More come
// for rare ones.
func (l BuildingLevel) VisitorsFor(adds []Money) int {
	rare := 0
	for _, a := range adds {
		if a >= isRare {
			rare++
		}
	}
	return l.Visitors + min(rare/2, mostMore)
}

// Tickets is what visitors pay between two bills. Nobody pays to see empty stands.
func (l BuildingLevel) Tickets(adds []Money) Money {
	if len(adds) == 0 {
		return 0
	}
	ticket := MuseumEntrance
	for _, a := range adds {
		ticket += a
	}
	return ticket * Money(l.VisitorsFor(adds)) * YardBillDays
}
