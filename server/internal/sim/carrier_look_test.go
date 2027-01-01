package sim

import (
	"math/rand/v2"
	"regexp"
	"testing"
)

func TestSigns(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 2))
	for _, tc := range []struct {
		kind    LineKind
		country string
		want    string
	}{{Train, "CZ", `^299 \d{3}$`}, {Train, "DE", `^299 \d{3}$`}, {Plane, "CZ", `^OK-[A-Z]{3}$`}, {Plane, "AT", `^OE-[A-Z]{3}$`}, {Boat, "DE", `^099\d{5}$`}} {
		seen := map[string]bool{}
		for range 100 {
			s := tc.kind.Sign(rng, tc.country)
			if seen[s] = true; !regexp.MustCompile(tc.want).MatchString(s) {
				t.Errorf("%s in %s: %q", tc.kind.ID, tc.country, s)
			}
		}
		if len(seen) < 80 {
			t.Errorf("%s has only %d different ones", tc.kind.ID, len(seen))
		}
	}
}

func TestPriceOfACarrierLook(t *testing.T) {
	r := Train.Look
	usual := r.Usual
	with := func(change func(*CarrierLook)) CarrierLook { l := usual; change(&l); return l }
	full := with(func(l *CarrierLook) { l.Extras = []string{"lamps-long", "flags"} })
	for _, tc := range []struct {
		name          string
		before, after CarrierLook
		want          Money
	}{
		{"nothing", usual, usual, 0},
		{"another colour", usual, with(func(l *CarrierLook) { l.Main = "#000000" }), 1_500 * Euro},
		{"all of the paint at once", usual, CarrierLook{"#000000", "#111111", "wave", nil}, 1_500 * Euro},
		{"two extras", usual, full, 490 * Euro},
		{"one of them off", full, with(func(l *CarrierLook) { l.Extras = []string{"flags"} }), 0},
	} {
		if got := r.Price(tc.before, tc.after); got != tc.want {
			t.Errorf("%s: %d, want %d", tc.name, got, tc.want)
		}
	}
}
