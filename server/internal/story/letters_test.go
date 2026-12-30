package story

import (
	"os"
	"strings"
	"testing"
)

// headings are the sections of docs/STORY.md with the approved texts.
var headings = map[string]string{
	Start:     "Letter 1, when the game starts",
	FirstRest: "The dog, on the first daily rest",
	FirstCity: "The first trip to another city",
	FirstLoss: "The first trip that lost money",

	FirstBreakdown: "The first breakdown",
	SecondTruck:    "The second truck",
}

// approved reads a letter from the document, where every line of it starts with
// ">". It joins the lines of a paragraph.
func approved(document, heading string) (string, bool) {
	_, section, found := strings.Cut(document, "\n## "+heading+"\n")
	if !found {
		return "", false
	}
	var paragraphs []string
	inside := false
	for line := range strings.Lines(section) {
		line = strings.TrimSpace(line)
		if strings.HasPrefix(line, "#") {
			break
		}
		text, quoted := strings.CutPrefix(line, ">")
		text = strings.TrimSpace(text)
		switch {
		case !quoted || text == "":
			inside = false
		case inside:
			paragraphs[len(paragraphs)-1] += " " + text
		default:
			paragraphs, inside = append(paragraphs, text), true
		}
	}
	return strings.Join(paragraphs, "\n\n"), true
}

// Nobody may change a letter in the code only. A letter that the document does
// not have yet is reported, but it is no error: the document can come from
// another branch.
func TestLettersAreWordForWord(t *testing.T) {
	document, err := os.ReadFile("../../../docs/STORY.md")
	if err != nil {
		t.Fatal(err)
	}
	compared := 0
	for _, l := range Letters {
		want, found := approved(string(document), headings[l.ID])
		if !found {
			t.Logf("docs/STORY.md has no section %q yet", headings[l.ID])
			continue
		}
		compared++
		if l.Text != want {
			t.Errorf("%s is\n%s\n\nbut the owner approved\n%s", l.ID, l.Text, want)
		}
	}
	if compared < 2 {
		t.Errorf("only %d letters were compared", compared)
	}
}

func TestLettersAreComplete(t *testing.T) {
	ids := map[string]bool{}
	for _, l := range Letters {
		if ids[l.ID] || headings[l.ID] == "" || l.Title == "" || !strings.HasPrefix(l.Text, "My dear,\n\n") || !strings.Contains(l.Text, "\n\nYour grandfather") || strings.Contains(l.Text, "  ") {
			t.Errorf("letter %+v", l)
		}
		ids[l.ID] = true
	}
	if len(ids) != len(headings) {
		t.Errorf("%d letters, want %d", len(ids), len(headings))
	}
}
