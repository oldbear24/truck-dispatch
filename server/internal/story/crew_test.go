package story

import (
	"math/rand/v2"
	"regexp"
	"testing"
	"unicode/utf8"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func TestCrewsHaveWordsForEverything(t *testing.T) {
	broken := regexp.MustCompile(`[{}|<>]|  |^ | $|\.\.|[.!?],| [.!?]`)
	rng := rand.New(rand.NewPCG(5, 6))
	for _, x := range sim.CrewTraits {
		if len(toldByCrew[x.ID]) < 2 {
			t.Errorf("nobody can tell about %s", x.ID)
		}
	}
	kinds := []string{"change", "night", "fog", "storm", "shallow", "arrived", "first", "licence", sim.Train.Emergency.Kind, sim.Plane.Emergency.Kind, sim.Boat.Emergency.Kind, sim.Ship.Emergency.Kind, sim.StaySeaStorm, sim.StayIcebreaker, sim.LooseLoad, sim.IllPerson, sim.SnowClear, sim.BrokenPlane}
	for _, k := range kinds {
		if len(fromTheLine[k]) < 2 {
			t.Errorf("no words for %s", k)
		}
		for range 200 {
			if s := FromTheLine(rng, k, "Dresden"); broken.MatchString(s) {
				t.Errorf("%s: %q", k, s)
			}
		}
	}
	if len(fromTheLine) != len(kinds) || len(toldByCrew) != len(sim.CrewTraits) {
		t.Errorf("words for something that does not exist")
	}
	for _, r := range sim.CrewRoles {
		for range 400 {
			list := sim.CrewInterview(rng, r)
			var people []Speaker
			for _, a := range list {
				people = append(people, Speaker{a.Traits, a.Age, "Plzeň"})
			}
			for _, s := range CrewAnswers(rng, people, "train") {
				if broken.MatchString(s) || utf8.RuneCountInString(s) > longestAnswer+10 {
					t.Errorf("%q", s)
				}
			}
		}
	}
}
