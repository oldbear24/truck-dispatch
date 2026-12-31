package sim_test

import (
	"math"
	"os"
	"strconv"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// more compares companies one by one: how many percent they earn more, and how sure that is.
func more(with, without outcome) (percent, plusMinus float64) {
	sum, squares, all := 0.0, 0.0, 0.0
	for i := range with.each {
		d := with.each[i] - without.each[i]
		sum, squares, all = sum+d, squares+d*d, all+without.each[i]
	}
	n := float64(len(with.each))
	return 100 * sum / all, 100 * 2 * math.Sqrt((squares/n-sum/n*sum/n)/n) / (all / n)
}

// TestMeasurePlans only shows numbers. PLANS chooses players and numbers of trucks, such as
// "seldom 1,average 3".
func TestMeasurePlans(t *testing.T) {
	if os.Getenv("PLANS") == "" {
		t.Skip("only by hand")
	}
	players := map[string]player{"seldom": seldom, "average": average, "always": always}
	for _, what := range strings.Split(os.Getenv("PLANS"), ",") {
		words := strings.Fields(what)
		p := players[words[0]]
		trucks, err := strconv.Atoi(words[1])
		if err != nil {
			t.Fatal(err)
		}
		worlds, days := 4, 20
		if trucks >= 3 {
			worlds, p.apart = 6, 2
		}
		if trucks >= 10 {
			worlds, p.apart = 4, 4
		}
		if w := os.Getenv("WORLDS"); w != "" {
			worlds, _ = strconv.Atoi(w)
		}
		plays := func(h habits) outcome { return p.with(h).run(trucks, worlds, days, func(*firm) {}) }
		today := plays(wise)
		show := func(name string, h habits) {
			o := plays(h)
			percent, sure := more(o, today)
			t.Logf("%-8s %2d trucks, %-52s %5.0f EUR, %+5.1f%% (+-%.1f), %4.1f%% late, %4.1f%% third or later", p.name, trucks, name, o.perTruck, percent, sure, o.share(o.late), o.share(o.farAhead))
		}
		t.Logf("%-8s %2d trucks, %-52s %5.0f EUR, in %d companies, %4.1f%% late", p.name, trucks, "2 next loads, as today", today.perTruck, today.companies, today.share(today.late))
		for n := 2; n <= 4; n++ {
			h := wise
			h.isPunctual, h.ahead, h.opens = true, n, 2
			show(strconv.Itoa(n)+" next loads, until the next visit, if in time", h)
			h.drafts = 8
			show(strconv.Itoa(n)+" next loads, the same with pairs in a draft", h)
		}
		if os.Getenv("SHORT") != "" {
			continue
		}
		for n := 1; n <= 5; n++ {
			for _, opens := range []int{0, 2} {
				if (n == 1 || n == 2) != (opens == 0) && n != 3 && n != 4 && n != 5 {
					continue
				}
				h := wise
				h.ahead, h.opens = n, opens
				name := strconv.Itoa(n) + " next loads, " + map[int]string{0: "all open a market", 2: "two open a market"}[opens]
				if n != 2 {
					show(name, h)
				}
				h.isPatient, h.isPunctual = false, true
				show(name+", full if in time", h)
				if n == 2 || n == 4 && opens == 2 {
					h.isPunctual = false
					show(name+", always full", h)
				}
			}
		}
		h := wise
		h.drafts = 8
		show("2 next loads, compares pairs in a draft", h)
		h.ahead, h.opens = 4, 2
		show("4 next loads, two open, and pairs", h)
		h.isPatient, h.isPunctual = false, true
		show("4 next loads, two open, pairs, full if in time", h)
		h = wise
		h.peeks, h.fee = 2, sim.CancelFee
		show("2 next loads, books only to look", h)
		h.peeks = 3
		show("2 next loads, books two only to look", h)
	}
}
