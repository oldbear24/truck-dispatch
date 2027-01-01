package story

import (
	"fmt"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
)

var toneHeadings = map[string]string{"calm": "Calm", "proud": "Proud", "hurried": "In a hurry", "exact": "Exact", "cheerful": "Cheerful"}

// Nobody may change the words of a seller, or of the mechanic, in the code only.
func TestSellersAreWordForWord(t *testing.T) {
	document, err := os.ReadFile("../../../docs/STORY.md")
	if err != nil {
		t.Fatal(err)
	}
	text := regexp.MustCompile(`\s*\n(> )?\s*`).ReplaceAllString(string(document), " ") // lines are broken anywhere
	for _, s := range slices.Concat(Sellers, CarrierSellers) {
		who := s.Name
		if s.Age > 0 {
			who += fmt.Sprintf(", %d", s.Age)
		}
		manner := strings.ToLower(toneHeadings[s.Tone])
		want := fmt.Sprintf(`**%s: "%s"** (%s) %s Not said: `, who, s.Headline, manner, s.Text)
		_, rest, found := strings.Cut(text, want)
		if !found {
			t.Errorf("not in docs/STORY.md: %s", want)
			continue
		}
		rest, _, _ = strings.Cut(rest, "**")
		if !strings.Contains(rest, `The mechanic writes: "`+s.Mechanic+`"`) {
			t.Errorf("%s: the mechanic writes something else than %q", s.ID, s.Mechanic)
		}
	}
	for id, x := range tones {
		_, section, _ := strings.Cut(text, "**"+toneHeadings[id]+"**")
		section, _, _ = strings.Cut(section, "**")
		for what, words := range map[string]string{"Begins": x.begins, "Agrees": x.agrees, "Names another price": x.names[0], `Or`: x.names[1], "Stays at the price": x.stays, "Ends the talk": x.ends} {
			if !strings.Contains(section, what+`: "`+words+`"`) {
				t.Errorf("%s, %s: %q is not in docs/STORY.md", id, what, words)
			}
		}
	}
	if !strings.Contains(text, `The mechanic writes then, for all of them: "`+RepairedBefore+`"`) {
		t.Errorf("%q is not in docs/STORY.md", RepairedBefore)
	}
	if len(Sellers) != 15 || len(CarrierSellers) != 12 || len(tones) != 5 {
		t.Errorf("%d and %d sellers, and %d tones", len(Sellers), len(CarrierSellers), len(tones))
	}
}

func TestSellersTalk(t *testing.T) {
	faces, ids := map[int]bool{}, map[string]bool{}
	for _, s := range slices.Concat(Sellers, CarrierSellers) {
		if faces[s.Face] || ids[s.ID] || tones[s.Tone].begins == "" {
			t.Errorf("seller %+v", s)
		}
		faces[s.Face], ids[s.ID] = true, true
		if w := s.Words("van"); strings.Contains(w, "<") {
			t.Errorf("%s says %q", s.ID, w)
		}
		for before := range 3 {
			for _, answer := range []string{"takes", "counters", "stays", "ends"} {
				if w := s.Says(answer, "€14,900", "€13,000", before); w == "" || strings.Contains(w, "<") || strings.Contains(w, "€14,900") != (answer == "counters" || answer == "stays") || strings.Contains(w, "€13,000") != (answer == "takes") {
					t.Errorf("%s, %s: %q", s.ID, answer, w)
				}
			}
		}
	}
}
