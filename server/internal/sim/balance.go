package sim

import (
	"cmp"
	"math"
	"slices"
)

// The loads of a plane stand one behind the other. If too much weight is in the front or in the back, the
// tail has to work against it, and that burns more fuel. Nobody has to care: without an order of the player,
// the loads stand where they are best.

const (
	balanceFree = 0.05 // so much out of balance changes nothing
	balanceMost = 0.08 // more fuel with all of the weight at one end
)

// Balance is how the loads of a plane stand.
type Balance struct {
	Shift float64 // from -1, all of it in the back, to 1, all of it in the front
	More  float64 // fuel, as a share, compared with the best order of the same loads
}

// arm is how far from the middle a load stands, from 1 in the front to -1 in the back. The loads are in the
// middle of the hold, without gaps.
func arm(i, n, places int) float64 {
	if places < 2 {
		return 0
	}
	return (float64(n-1)/2 - float64(i)) / (float64(places-1) / 2)
}

// BalanceOf is that of loads with some tonnes, from the front to the back, in a hold with some places. It is
// measured against the worst that the plane could do: all that it can take, half of it at one end.
func BalanceOf(tonnes []float64, places int, most float64) Balance {
	if most <= 0 {
		return Balance{}
	}
	shift := func(load func(i int) float64) float64 {
		sum := 0.0
		for i := range tonnes {
			sum += load(i) * arm(i, len(tonnes), places)
		}
		return max(-1, min(math.Round(200*sum/most)/100, 1))
	}
	burns := func(shift float64) float64 {
		return balanceMost * max(math.Abs(shift)-balanceFree, 0) / (1 - balanceFree)
	}
	best := BestPlaces(tonnes)
	b := Balance{Shift: shift(func(i int) float64 { return tonnes[i] })}
	// Two loads of different weight in a small hold are never quite in balance, and nobody can do anything
	// about it.
	b.More = max(burns(b.Shift)-burns(shift(func(i int) float64 { return tonnes[best[i]] })), 0)
	return b
}

// BestPlaces returns the order from the front to the back in which loads are in balance, as their numbers in
// the list. The heavy ones stand in the middle.
func BestPlaces(tonnes []float64) []int {
	n := len(tonnes)
	heavy := make([]int, n)
	for i := range heavy {
		heavy[i] = i
	}
	slices.SortStableFunc(heavy, func(a, b int) int { return cmp.Compare(tonnes[b], tonnes[a]) })
	// From the middle to the ends, and always on the side that has less until now.
	at, front, back, sum := make([]int, n), (n-1)/2, (n-1)/2+1, 0.0
	for _, x := range heavy {
		i := front
		if front < 0 || back < n && sum > 0 {
			i = back
		}
		if i == front {
			front--
		} else {
			back++
		}
		at[i], sum = x, sum+tonnes[x]*arm(i, n, max(n, 2))
	}
	return at
}
