package api

import (
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"
)

// Whatever the game refuses, the player has to read why. An error that is not in the list of api.go is "something
// went wrong" for the page. So this goes through the sources and finds those that somebody has forgotten.
func TestPlayersReadEveryRefusal(t *testing.T) {
	// These never leave the server, or something else turns them into an answer.
	inside := map[string]bool{"errMovedOn": true, "errLess": true, "errNotRunning": true, "errPast": true, "errNoRoads": true}
	list, err := os.ReadFile("api.go")
	if err != nil {
		t.Fatal(err)
	}
	files, err := filepath.Glob("../game/*.go")
	if err != nil || len(files) < 50 {
		t.Fatalf("%d files of the game, %v", len(files), err)
	}
	found := 0
	refusal := regexp.MustCompile(`(?m)^(?:var)?\s*([Ee]rr[A-Z]\w*)\s*=\s*errors\.New\(`)
	for _, file := range files {
		if strings.HasSuffix(file, "_test.go") {
			continue
		}
		text, err := os.ReadFile(file)
		if err != nil {
			t.Fatal(err)
		}
		for _, m := range refusal.FindAllStringSubmatch(string(text), -1) {
			found++
			if !inside[m[1]] && !regexp.MustCompile(`game\.`+m[1]+`\b`).Match(list) {
				t.Errorf("%s in %s has no answer in api.go", m[1], filepath.Base(file))
			}
		}
	}
	if found < 100 {
		t.Errorf("only %d errors were found, so this looks at the wrong places", found)
	}
}
