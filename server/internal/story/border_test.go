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
	for _, o := range []Opening{Border, Sea} {
		for _, want := range []string{o.Soon, o.Begins, o.Opened, o.OpenedAlone, o.SignTitle, o.Sign, o.SignAlone} {
			if want == "" || !strings.Contains(text, " "+want+" ") {
				t.Errorf("not in docs/STORY.md: %s", want)
			}
		}
	}
	titles := map[string]string{"eastern-poland": "The rest of Poland", "finland": "Finland"}
	for part, p := range PartsOfTheMap {
		_, text, _ = strings.Cut(string(document), "## "+titles[part]+"\n")
		text = regexp.MustCompile(`\s*\n(> )?\s*`).ReplaceAllString(text, " ")
		text = strings.TrimPrefix(text, " **The owner has not read these texts yet.**")
		if want := "Some days before: " + p.Before + " On the day: " + p.OnTheDay + " #"; titles[part] == "" || p.Before == "" || !strings.HasPrefix(strings.TrimSpace(text), want) {
			t.Errorf("not in docs/STORY.md: %s", want)
		}
	}
	if got := AtBorder("{towns} to {region}", "the moon", []string{"A", "B", "C"}); got != "A, B and C to the moon" {
		t.Errorf("got %q", got)
	}
}
