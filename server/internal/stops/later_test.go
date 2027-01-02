package stops

import "testing"

func TestLaterStopsExist(t *testing.T) {
	n := map[string]int{}
	for id, part := range Later() {
		if s, ok := ByID(id); !ok || s.Country != map[string]string{"eastern-poland": "PL", "finland": "FI"}[part] {
			t.Errorf("%s of %s is %+v", id, part, s)
		}
		n[part]++
	}
	if len(n) != 2 || n["eastern-poland"] != 6_241 || n["finland"] != 2_168 {
		t.Errorf("stops = %v", n)
	}
}
