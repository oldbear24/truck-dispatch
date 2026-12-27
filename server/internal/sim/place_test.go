package sim

import (
	"fmt"
	"slices"
	"testing"
)

func TestCargoSuitsItsPlaces(t *testing.T) {
	for _, tc := range []struct {
		cargo string
		kinds []PlaceKind // and no others
	}{
		{"containers", []PlaceKind{Port, Rail}},
		{"steel", []PlaceKind{Industrial}},
		{"parcels", []PlaceKind{Warehouse}},
	} {
		for _, k := range PlaceKinds {
			if got, want := CargoByID(tc.cargo).Suits(k), slices.Contains(tc.kinds, k); got != want {
				t.Errorf("%s at a place of the kind %s: %v, want %v", tc.cargo, k, got, want)
			}
		}
	}
	// What the comment at the list promises.
	for _, c := range Truck.Cargoes {
		for _, terminal := range []PlaceKind{Port, Rail} {
			if !c.Suits(terminal) && !c.Suits(Industrial) && !c.Suits(Warehouse) {
				t.Errorf("a city with a %s, an industrial area and a warehouse district has no place for %s", terminal, c.ID)
			}
		}
	}
}

func TestMostFreightStartsAtTheFirstPlace(t *testing.T) {
	places := []Place{{"market", Market}, {"works", Industrial}, {"port", Port}, {"depot", Warehouse}, {"rail", Rail}}
	for _, tc := range []struct {
		sends []string
		want  string
	}{
		{[]string{"steel", "machinery"}, "[works port market depot rail]"}, // 2 for the works, and 1 for both
		{[]string{"containers", "food", "parcels"}, "[depot port rail market works]"},
		{[]string{"parcels"}, "[depot market works port rail]"}, // the others keep their order
	} {
		var got []string
		for _, p := range (Flavour{Sends: tc.sends}).Sort(places) {
			got = append(got, p.ID)
		}
		if fmt.Sprint(got) != tc.want {
			t.Errorf("a city that sends %v: %v, want %s", tc.sends, got, tc.want)
		}
	}
	if places[0].ID != "market" {
		t.Error("the list of the caller has changed")
	}
}
