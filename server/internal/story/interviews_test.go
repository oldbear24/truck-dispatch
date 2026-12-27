package story

import (
	"math/rand/v2"
	"regexp"
	"slices"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// interview is how the game uses this package.
func interview(rng *rand.Rand) (people []Speaker, answers []string) {
	for _, a := range sim.Interview(rng) {
		people = append(people, Speaker{a.Traits, a.Age, "Plzeň"})
	}
	return people, Answers(rng, people)
}

func TestApplicantsRarelySayTheSame(t *testing.T) {
	rng := rand.New(rand.NewPCG(3, 4))
	broken := regexp.MustCompile(`[{}|<>]|  |^ | $|\.\.|[.!?],| [.!?]`)
	seen := map[string]int{}
	const adverts = 3000
	examples := 0
	longest := 0
	for range adverts {
		people, answers := interview(rng)
		for i, text := range answers {
			seen[text]++
			n := utf8.RuneCountInString(text)
			longest = max(longest, n)
			if broken.MatchString(text) || n < 40 || n > longestAnswer || !strings.ContainsAny(text[len(text)-1:], ".!?") {
				t.Fatalf("%q", text)
			}
			if examples < 12 {
				t.Logf("%d, %v: %s", people[i].Age, people[i].Tells, text)
				examples++
			}
		}
	}
	again := 0
	for _, n := range seen {
		again += n - 1
	}
	t.Logf("%d of %d answers were the same as an earlier one, and the longest has %d characters", again, adverts*sim.Applicants, longest)
	if again > adverts*sim.Applicants/50 {
		t.Error("too many people say the same")
	}
}

// What is no secret must be in the words, whatever else is too long for them.
func TestWordsTellTheTraits(t *testing.T) {
	rng := rand.New(rand.NewPCG(5, 6))
	pattern := func(piece string) *regexp.Regexp {
		text := regexp.QuoteMeta(piece)
		text = strings.NewReplacer(`\{`, `(?:`, `\}`, `)`, `\|`, `|`, `<home>`, `.+`, `<years>`, `\d+`).Replace(text)
		return regexp.MustCompile(text)
	}
	patterns := map[string][]*regexp.Regexp{}
	for _, trait := range sim.Traits {
		if len(told[trait.ID]) < sim.Applicants {
			t.Errorf("there are not enough words for %s", trait.ID)
		}
		for _, piece := range told[trait.ID] {
			patterns[trait.ID] = append(patterns[trait.ID], pattern(piece))
		}
	}
	if len(patterns) != len(told) {
		t.Errorf("words for %d traits, and there are %d", len(told), len(patterns))
	}
	for range 2000 {
		people, answers := interview(rng)
		for i, p := range people {
			for id, list := range patterns {
				isTold := slices.ContainsFunc(list, func(r *regexp.Regexp) bool { return r.MatchString(answers[i]) })
				if isTold != slices.Contains(p.Tells, id) {
					t.Fatalf("%v, and %s is told: %v, in %q", p.Tells, id, isTold, answers[i])
				}
			}
		}
	}
}

func TestPiecesAreSentences(t *testing.T) {
	rng := rand.New(rand.NewPCG(1, 1))
	pieces := slices.Concat(hellos, goodbyes)
	for _, list := range told {
		pieces = append(pieces, list...)
	}
	for _, p := range pieces {
		for range 200 {
			if text := choose(rng, p); !strings.ContainsAny(text[len(text)-1:], ".!?") || strings.ContainsAny(text, "{}|") {
				t.Fatalf("%q from %q", text, p)
			}
		}
	}
}

func TestNewPerson(t *testing.T) {
	rng := rand.New(rand.NewPCG(7, 8))
	all := slices.Concat(namesA, namesB)
	if slices.Sort(all); len(slices.Compact(slices.Clone(all))) != len(all) {
		t.Error("a name is there twice")
	}
	var taken []string
	for range len(all) - 1 {
		name, face := NewPerson(rng, taken)
		if slices.Contains(taken, name) && len(taken) < 30 || face < 0 || slices.Contains(namesB, name) != (face%2 == 1) {
			t.Fatalf("%s with face %d after %v", name, face, taken)
		}
		taken = append(taken, name)
	}
	if name, _ := NewPerson(rng, all); name == "" {
		t.Error("a huge company finds nobody")
	}
}

func TestYearsFitTheAge(t *testing.T) {
	rng := rand.New(rand.NewPCG(9, 9))
	for age := 18; age < 70; age++ {
		if years := yearsOnTheRoad(rng, age); years < 1 || years > max(age-20, 1) {
			t.Errorf("%d years on the road at the age of %d", years, age)
		}
	}
}
