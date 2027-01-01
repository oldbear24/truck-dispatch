package sim

import (
	"slices"
	"testing"
)

func TestWagons(t *testing.T) {
	seen := map[WagonKind]int{}
	for _, c := range trainGoods {
		kind := WagonFor(c)
		if _, ok := WagonByKind(kind); !ok {
			t.Errorf("%s needs a %s wagon, which there is not", c.ID, kind)
		}
		seen[kind]++
		if kind == CooledWagon != (c.Trailer == Reefer) || kind == ContainerWagon != (c.Trailer == Container) {
			t.Errorf("%s goes by %s on rails and by %s on the road", c.ID, kind, c.Trailer)
		}
	}
	for _, w := range Wagons {
		if seen[w.Kind] < 2 {
			t.Errorf("only %d goods need a %s wagon", seen[w.Kind], w.Kind)
		}
		if n := w.PaysAfter(); n < 150 || n > 250 {
			t.Errorf("a %s wagon pays for itself after %d trips", w.Kind, n)
		}
		if weeks := w.PaysWithin().Hours() / 24 / 7 / DefaultSpeed; weeks < 9 || weeks > 11 {
			t.Errorf("a %s wagon pays for itself after %.1f real weeks, want about ten", w.Kind, weeks)
		}
		if v := w.Value(w.Price, 0); v >= w.Price || v < w.Price/2 {
			t.Errorf("the dealer pays %d for a new one of %d", v, w.Price)
		}
		// A load costs its train much more than an own wagon can save.
		if each := Money(float64(Train.PerLoadKm) * 695); w.Saves*5 > each {
			t.Errorf("a %s wagon saves %d of %d", w.Kind, w.Saves, each)
		}
	}
	if len(trainGoods) != 18 || len(Cargoes) != 10 || slices.ContainsFunc(Cargoes, func(c Cargo) bool { return c.Trailer != Curtain }) {
		t.Errorf("%d goods by train, and %d normal ones", len(trainGoods), len(Cargoes))
	}
}
