package story

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

func TestFindWordsAreWordForWord(t *testing.T) {
	document, err := os.ReadFile("../../../docs/STORY.md")
	if err != nil {
		t.Fatal(err)
	}
	text := regexp.MustCompile(`\s*\n(> )?\s*`).ReplaceAllString(string(document), " ")
	for _, kind := range []string{"train", "plane", "boat"} {
		if want := "About a " + kind + ": " + FindWords(kind) + " "; len(FindWords(kind)) < 50 || !strings.Contains(text, want) {
			t.Errorf("not in docs/STORY.md: %s", want)
		}
	}
	for model, name := range FindNames {
		if !strings.Contains(text, "Everybody calls it "+name) {
			t.Errorf("%s: %s is not in docs/STORY.md", model, name)
		}
	}
}
