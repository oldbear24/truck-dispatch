package story

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// The owner has approved these texts, too.
func TestBarnWordsAreWordForWord(t *testing.T) {
	document, err := os.ReadFile("../../../docs/STORY.md")
	if err != nil {
		t.Fatal(err)
	}
	text := regexp.MustCompile(`\s*\n(> )?\s*`).ReplaceAllString(string(document), " ")
	for who, heading := range map[string]string{BarnDriver: "A driver:", BarnOther: "Another driver:", BarnLetter: "A letter:"} {
		if want := heading + " " + BarnWords(who) + " "; !strings.Contains(text, want) {
			t.Errorf("not in docs/STORY.md: %s", want)
		}
	}
	for model, name := range BarnNames {
		if !strings.Contains(text, name) {
			t.Errorf("nobody calls the %s %s", model, name)
		}
	}
}
