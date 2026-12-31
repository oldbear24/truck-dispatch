package story

import (
	"fmt"
	"os"
	"regexp"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
)

// Nobody may change the words of a postcard, or of a load, in the code only.
func TestSightsAreWordForWord(t *testing.T) {
	document, err := os.ReadFile("../../../docs/STORY.md")
	if err != nil {
		t.Fatal(err)
	}
	text := regexp.MustCompile(`\s*\n(> )?\s*`).ReplaceAllString(string(document), " ") // lines are broken anywhere
	all := places.Sights()
	if len(all) != 11 || len(Sights) != len(all) {
		t.Fatalf("%d places and words for %d, want 11", len(all), len(Sights))
	}
	for i, p := range all {
		s := SightByID(p.ID)
		if want := fmt.Sprintf("**%s** (`%s`). The load: \"%s\" %s ", p.Name, p.ID, s.Load, s.Words); Sights[i].ID != p.ID || !strings.Contains(text, want) {
			t.Errorf("not in docs/STORY.md: %s", want)
		}
	}
}
