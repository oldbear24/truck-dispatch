package sim_test

import (
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestZZKinds(t *testing.T) {
	for _, s := range sim.Seasons {
		n, near := map[sim.TrailerKind]int{}, map[sim.TrailerKind]int{}
		cities := 0
		where := map[sim.TrailerKind]map[string]bool{}
		for seed := range uint64(60) {
			w := randomWorld(seed)
			cities = len(w)
			for i, open := range openMarket(w, seed, only(s)).open {
				for _, o := range open {
					n[o.trailer]++
					if where[o.trailer] == nil {
						where[o.trailer] = map[string]bool{}
					}
					where[o.trailer][w[i].ID] = true
					if w[o.to].sends(o.trailer, s) {
						near[o.trailer]++
					}
				}
			}
		}
		for _, k := range specialTrailers {
			t.Logf("KINDS %d cities %s %s: %.2f offers per city and world, %d cities send it, and %.0f%% of the loads end in a city with more", cities, s, k, float64(n[k])/60/float64(cities), len(where[k]), 100*float64(near[k])/float64(n[k]))
		}
	}
}
