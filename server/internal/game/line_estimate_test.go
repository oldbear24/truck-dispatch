package game

import (
	"math"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What the page says about the time until a building has paid for itself has to fit to the measured table, for the
// usual carrier of each line as it earns in the real game: nowhere more than a third away from it, for somebody who
// thinks about what he does. The weeks are real ones, and a real week has four bills.
func TestLandEstimateFitsToTheTable(t *testing.T) {
	const euro = 100.0
	for _, tc := range []struct {
		kind                            sim.LineKind
		trips, care, trucks, net, units float64
		prices                          []float64 // of 100 units, for one trip after the other
		weeks                           map[sim.LandKind][3]float64
	}{
		{sim.Train, 10.2, 6_780, 83_000, 335, 12_000, []float64{574, 897, 718, 897}, map[sim.LandKind][3]float64{
			sim.Crane: {7.7, 7.6, 7.6}, sim.GoodsShed: {5.5, 5.8, 5.7}, sim.Works: {5.5, 6.5, 7.1}, sim.LineOffice: {4.2, 4.4, 4.7}, sim.EnergyStore: {7.8, 7.0, 6.3}}},
		{sim.Plane, 16.8, 12_100, 9_100, 657, 350, []float64{4_200}, map[sim.LandKind][3]float64{
			sim.Crane: {7.7, 7.9, 7.9}, sim.GoodsShed: {9.9, 8.1, 9.0}, sim.Works: {4.0, 5.2, 6.0}, sim.LineOffice: {10.2, 9.6, 9.4}, sim.EnergyStore: {9.6, 9.5, 9.5}}},
		{sim.Boat, 7, 2_740, 35_200, 141, 900, []float64{2_975}, map[sim.LandKind][3]float64{
			sim.Crane: {8, 8, 8}, sim.GoodsShed: {6.6, 6.7, 5.8}, sim.Works: {7.4, 8.0, 8.2}, sim.LineOffice: {6.7, 6.7, 6.9}, sim.EnergyStore: {9.3, 9.7, 9.6}}},
	} {
		h := landHabits{trips: tc.trips / 4, care: tc.care * euro / 4, trucks: tc.trucks * euro / 4, net: tc.net * euro, bills: 4}
		for i := range int(tc.trips) {
			h.energy = append(h.energy, oneTank{tc.units, tc.prices[i%len(tc.prices)]})
		}
		day := sim.Money(722) // only a train asks for it
		for kind, want := range tc.weeks {
			for i, weeks := range want {
				got := h.landPaysBack(tc.kind, kind, i+1, day, yardLevels{prices: 100, costs: 100, earnings: 100})
				if got == nil {
					t.Errorf("%s, level %d of the %s never pays for itself", tc.kind.ID, i+1, kind)
					continue
				}
				x := float64(*got) / 28
				t.Logf("%s, %s %d: %.1f weeks, and the table has %.1f", tc.kind.ID, kind, i+1, x, weeks)
				if math.Abs(x/weeks-1) > 1.0/3 {
					t.Errorf("%s, level %d of the %s pays for itself after %.1f weeks, and the table has %.1f", tc.kind.ID, i+1, kind, x, weeks)
				}
			}
		}
	}
}
