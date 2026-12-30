package sim_test

import (
	"slices"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestWhatVisitorsPay(t *testing.T) {
	bozena, flea, murmel, ox := sim.ModelByID("bozena"), sim.ModelByID("flea"), sim.ModelByID("murmel"), sim.ModelByID("heavy")
	for _, tc := range []struct {
		sim.Exhibit
		adds    sim.Money
		because []string
	}{
		{sim.Exhibit{Model: ox}, 10, []string{"One sees many of them on the road"}},
		{sim.Exhibit{Model: ox, Meters: 9_999_999}, 10, []string{"One sees many of them on the road"}},
		{sim.Exhibit{Model: ox, Meters: 250_000_000}, 40, []string{"It has driven 250,000 km for you"}},
		{sim.Exhibit{Model: ox, Meters: 1_000_000_000}, 100, []string{"It has driven 1,000,000 km for you"}},
		{sim.Exhibit{Model: ox, Meters: 10_000_000, Years: 30}, 70, []string{"It is more than 30 years old", "It has driven 10,000 km for you"}},
		{sim.Exhibit{Model: flea, IsFirst: true}, 90, []string{"The first van of your company"}},
		{sim.Exhibit{Model: murmel, Meters: 50_000_000}, 170, []string{"Only a few are left, and you have repaired it", "It has driven 50,000 km for you"}},
		{sim.Exhibit{Model: bozena, IsFirst: true, Meters: 100_000_000}, 180, []string{"The first truck of your company", "It has driven 100,000 km for you"}},
	} {
		if adds, because := tc.Adds(); adds != tc.adds || !slices.Equal(because, tc.because) {
			t.Errorf("%s: %d, %q, want %d, %q", tc.Model.ID, adds, because, tc.adds, tc.because)
		}
	}
}

// A museum brings about as much for its price as an office, and never more than the largest
// warehouse.
func TestAMuseumIsNoGoldMine(t *testing.T) {
	const bills = 7 * sim.DefaultSpeed / sim.YardBillDays // in a real week
	first, van, old, usual := sim.Money(180), sim.Money(90), sim.Money(150), sim.Money(20)
	for n, tc := range []struct{ good, plain []sim.Money }{
		{[]sim.Money{first}, []sim.Money{usual}},
		{[]sim.Money{first, old, old}, []sim.Money{first, usual, usual}},
		{[]sim.Money{first, old, old, old, old, van}, []sim.Money{first, old, van, usual, usual, usual}},
	} {
		l, price := sim.Museum.Level(n+1), sim.Money(0)
		for i := range n + 1 {
			price += sim.Museum.Level(i + 1).Price
		}
		if len(tc.good) != l.Stands {
			t.Fatalf("level %d has %d stands", n+1, l.Stands)
		}
		good, plain := l.Tickets(tc.good)-l.Costs, l.Tickets(tc.plain)-l.Costs
		t.Logf("level %d: with rare vehicles %d EUR between two bills from %d visitors in a day, after %.0f real weeks it has paid for itself. With others %d EUR, %.0f weeks",
			n+1, good/sim.Euro, l.VisitorsFor(tc.good), float64(price)/float64(good)/bills, plain/sim.Euro, float64(price)/float64(plain)/bills)
		if w := float64(price) / float64(good) / bills; w < 8 || w > 20 {
			t.Errorf("level %d pays for itself in %.1f real weeks", n+1, w)
		}
		if n := l.VisitorsFor(tc.good); n < 5 || n > 12 {
			t.Errorf("%d visitors", n)
		}
		if l.Tickets(nil) != 0 {
			t.Error("somebody pays for empty stands")
		}
	}
	best := sim.Museum.Level(3).Tickets([]sim.Money{180, 150, 150, 150, 150, 90})
	if most := sim.Depot.Level(3).Earns; best > most {
		t.Errorf("a museum brings %d, and the largest warehouse %d", best, most)
	}
}
