package stops

import "testing"

func TestLaterStopsExist(t *testing.T) {
	n := map[string]int{}
	for id, part := range Later() {
		if s, ok := ByID(id); !ok || part == "eastern-poland" && s.Country != "PL" {
			t.Errorf("%s of %s is %+v", id, part, s)
		}
		n[part]++
	}
	if len(n) != 1 || n["eastern-poland"] != 6_241 {
		t.Errorf("stops = %v", n)
	}
}
