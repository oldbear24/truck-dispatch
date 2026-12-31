package sim_test

import (
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// changeMind lets a player give back the last next loads of one truck with one click, once on
// a real day. They return to their markets. The fee is not paid here, because it changes nothing
// that he does: the test counts it for every rule.
func (f *firm) changeMind() {
	day := int(f.now/(24*sim.DefaultSpeed*time.Hour)) + 1
	if f.givesBack == 0 || f.gaveBackOn == day {
		return
	}
	for _, a := range f.trucks {
		if len(a.trips)-1 < f.givesBack {
			continue
		}
		keep := len(a.trips) - f.givesBack
		for _, j := range a.trips[keep:] {
			if j.takes != nil {
				j.takes.isTaken = false
			}
			if j.Reward == 0 || j.offer.expires <= f.now {
				continue
			}
			home := ""
			for _, p := range places.All() {
				if p.ID == j.offer.at {
					home = p.City
				}
			}
			i := slices.IndexFunc(f.cities, func(c city) bool { return c.ID == home })
			f.open[i] = append(f.open[i], j.offer)
		}
		a.trips = a.trips[:keep]
		if f.gaveBackAt > 0 && f.now-f.gaveBackAt < 24*sim.DefaultSpeed*time.Hour {
			f.log.soon++
		}
		f.gaveBackOn, f.gaveBackAt = day, f.now
		f.log.clicks++
		return
	}
}

// TestHonestPlayerGivesBack: somebody plans the whole day and changes his mind once on a real
// day. What does that cost with each rule about the fee?
func TestHonestPlayerGivesBack(t *testing.T) {
	const worlds, days = 12, 20
	for _, tc := range []struct {
		player
		trucks int
	}{{seldom, 1}, {average, 1}, {average, 3}} {
		p := tc.player
		if tc.trucks > 1 {
			p.apart = 3
		}
		h := wise
		h.ahead, h.opens, h.drafts = sim.NextLoads, sim.MarketsAhead, 8
		h.isPunctual, h.isPatient = true, false
		plays := func(n int) outcome {
			return p.with(h).run(tc.trucks, worlds, days, func(f *firm) { f.givesBack = n })
		}
		never := plays(0)
		perCompany := never.perTruck * float64(tc.trucks)
		t.Logf("%-8s %d trucks, plans the day and gives nothing back: %.0f EUR for the company in a real day, %d companies", p.name, tc.trucks, perCompany, never.companies)
		for _, n := range []int{2, 3} {
			o := plays(n)
			change, sure := more(o, never)
			often := float64(o.clicks) / float64(o.companies*days)
			t.Logf("%-8s %d trucks, gives back %d loads with one click on %.0f%% of the days: %+.2f%% (+-%.2f) without any fee", p.name, tc.trucks, n, 100*often, change, sure)
			soon := float64(o.soon) / float64(o.clicks)
			t.Logf("    %.0f%% of these clicks come less than 24 real hours after the last one", 100*soon)
			for _, r := range []struct {
				name string
				fee  float64
			}{
				{"50 for each, as today", float64(50 * n)},
				{"50, then 75, in a calendar day", float64(50 + 75*(n-1))},
				{"50, then 75, in the last 24 h", float64(50+75*(n-1)) + 25*soon},
				{"one click as one time, 24 h", float64(50*n) + float64(25*n)*soon},
			} {
				t.Logf("    %-31s %4.0f EUR on average on such a day, which is %.2f%% of a day. With all that he does otherwise: %+.2f%%", r.name, r.fee, 100*r.fee/perCompany, change-100*often*r.fee/perCompany)
			}
		}
	}
}
