package story

import (
	"os"
	"regexp"
	"strings"
	"testing"
)

// Nobody may change the words about a border in the code only.
func TestBorderIsWordForWord(t *testing.T) {
	document, err := os.ReadFile("../../../docs/STORY.md")
	if err != nil {
		t.Fatal(err)
	}
	_, text, _ := strings.Cut(string(document), "## Opening a border")
	text = regexp.MustCompile(`\s*\n(> )?\s*`).ReplaceAllString(text, " ") // lines are broken anywhere
	for _, want := range []string{Border.Soon, Border.Begins, Border.Opened, Border.OpenedAlone, Border.SignTitle, Border.Sign, Border.SignAlone} {
		if want == "" || !strings.Contains(text, " "+want+" ") {
			t.Errorf("not in docs/STORY.md: %s", want)
		}
	}
	if got := AtBorder("{towns} to {region}", "the moon", []string{"A", "B", "C"}); got != "A, B and C to the moon" {
		t.Errorf("got %q", got)
	}
}
