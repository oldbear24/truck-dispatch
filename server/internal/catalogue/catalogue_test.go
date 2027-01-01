package catalogue

import (
	"slices"
	"strings"
	"testing"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

func look(pairs ...string) Look {
	l := Look{Parts: map[string]*string{}}
	for i := 0; i < len(pairs); i += 2 {
		if pairs[i+1] == "" {
			l.Parts[pairs[i]] = nil
		} else {
			l.Parts[pairs[i]] = &pairs[i+1]
		}
	}
	return l
}

func TestFactoryModelsAreAllowed(t *testing.T) {
	if len(all.Models) < 6 || len(all.Parts) < 50 || len(all.Slots) < 20 {
		t.Fatalf("only %d models, %d parts and %d slots", len(all.Models), len(all.Parts), len(all.Slots))
	}
	for _, m := range all.Models {
		clean, err := m.Clean(Look{})
		if err != nil || len(clean.Parts)+len(clean.Paint) != 0 || clean.Parts == nil || clean.Paint == nil {
			t.Errorf("%s: %+v, %v", m.ID, clean, err)
		}
	}
}

// The same cases as in catalogue.test.ts.
func TestRules(t *testing.T) {
	for _, tc := range []struct {
		model string
		look  Look
		want  string // a part of the error, or empty
	}{
		{"flea", look("cab", "cab-day"), "does not fit"},
		{"regional", look("tank", "horns-twin"), "does not fit"},
		{"regional", look("tank", "gold"), "does not fit"},
		{"regional", look("wheels", ""), "needs something here: Wheels"},
		{"van", look("roof", "roof-fairing"), "does not fit"},
		{"van", look("roof", "mascot-dog"), "does not fit"},
		{"regional", look("roof", "roof-fairing", "cab", "cab-high"), "High cab and Roof spoiler"},
		{"regional", look("skirts", "skirts-truck", "tank", "tank-chrome"), "cannot be on the same vehicle"},
		{"bozena", look("sides", "side-fins"), "cannot be on the same vehicle"}, // her exhaust is in the way
		{"bozena", look("sides", "side-fins", "exhaust", "exhaust-low"), ""},
		{"regional", look("roof", "roof-fairing"), ""},
		{"regional", look("ejector-seat", "cab-day"), "no such place"},
		{"regional", look("ejector-seat", ""), "no such place"},
		{"regional", Look{Paint: map[string]string{"main": "red"}}, "colour"},
		{"regional", Look{Paint: map[string]string{"main": "#FFAB1A"}}, "colour"},
		{"regional", Look{Paint: map[string]string{"roof": "#ffab1a"}}, "colour"},
	} {
		_, err := ModelByID(tc.model).Clean(tc.look)
		if tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
			t.Errorf("%s with %v: %v, want %q", tc.model, tc.look, err, tc.want)
		}
	}
}

func TestOnlyDifferencesAreKept(t *testing.T) {
	m := ModelByID("bozena")
	l := look("exhaust", "exhaust-stack", "visor", "", "mascot", "mascot-dog", "horns", "")
	l.Paint = map[string]string{"main": m.Paint["main"], "rims": "#000000"}
	l.Sign = "Karel"
	clean, err := m.Clean(l)
	if err != nil {
		t.Fatal(err)
	}
	visor, isThere := clean.Parts["visor"]
	if len(clean.Parts) != 2 || !isThere || visor != nil || *clean.Parts["mascot"] != "mascot-dog" || len(clean.Paint) != 1 || clean.Paint["rims"] != "#000000" || clean.Sign != "Karel" {
		t.Errorf("clean = %+v", clean)
	}
	fitted := m.Fitted(clean)
	if _, isThere := fitted["visor"]; isThere || fitted["mascot"] != "mascot-dog" || fitted["exhaust"] != "exhaust-stack" {
		t.Errorf("fitted = %v", fitted)
	}
	if c := m.Colours(clean); c["rims"] != "#000000" || c["main"] != m.Paint["main"] || len(c) != 3 {
		t.Errorf("colours = %v", c)
	}
}

// Any single part that fits a model can be put on it, if whatever is in its way
// goes. It is how the page changes parts, see swap in rules.ts.
func TestEveryPartCanBeUsed(t *testing.T) {
	for _, m := range all.Models {
		for _, p := range all.Parts {
			if !slices.Contains(p.Fits, m.ID) {
				continue
			}
			for _, slot := range p.Slots {
				l := look(slot, p.ID)
				for other, id := range m.Standard {
					o, _ := partByID(id)
					if other != slot && (slices.Contains(p.Excludes, id) || slices.Contains(o.Excludes, p.ID)) {
						l.Parts[other] = nil
						if simple := map[string]string{"exhaust": "exhaust-low", "cab": "cab-day"}[other]; simple != "" {
							l.Parts[other] = &simple
						}
					}
				}
				if _, err := m.Clean(l); err != nil {
					t.Errorf("%s on %s: %v", p.ID, m.ID, err)
				}
			}
		}
	}
}

// The same rules as in web/src/yard/decor/rules.ts.
func TestYardLooks(t *testing.T) {
	small, all := []string{"small"}, []string{"small", "medium", "large"}
	for _, tc := range []struct {
		look   YardLook
		sizes  []string
		isHome bool
		want   string // a part of the error, or empty
	}{
		{YardLook{"wall": "wall-hedge", "tree-1": "tree-cherry", "large-1": "statue", "kennel": "kennel-villa"}, small, true, ""},
		{YardLook{"kennel": "kennel-villa"}, all, false, "no such place"},
		{YardLook{"moat": "wall-hedge"}, all, true, "no such place"},
		{YardLook{"large-2": "fountain"}, small, true, "only a larger yard has this place: Back left"},
		{YardLook{"large-4": "fountain"}, all[:2], true, "only a larger yard"},
		{YardLook{"large-4": "fountain"}, all, false, ""},
		{YardLook{"tree-1": "wall-hedge"}, all, true, "does not fit"},
		{YardLook{"tree-1": "tree-gold"}, all, true, "does not fit"},
		{YardLook{"tree-1": ""}, all, true, "does not fit"},
		{nil, small, true, ""},
	} {
		_, err := CleanYard(tc.look, tc.sizes, tc.isHome)
		if tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
			t.Errorf("%v: %v, want %q", tc.look, err, tc.want)
		}
	}
	clean, err := CleanYard(YardLook{"wall": "wall-brick", "gate": "gate-stone", "kennel": "kennel-old"}, small, true)
	if err != nil || len(clean) != 1 || clean["gate"] != "gate-stone" {
		t.Errorf("clean = %v, %v; want only what differs from the beginning", clean, err)
	}
}

func TestThingsForAYardAreBoughtOnce(t *testing.T) {
	look := YardLook{"tree-1": "tree-fir", "tree-2": "tree-fir", "sign": "sign-board"}
	euros, has := look.Buy(nil)
	if euros != 1_000 || has["tree-fir"] != 2 || has["sign-board"] != 1 {
		t.Errorf("it costs %d EUR, and then there are %v", euros, has)
	}
	owned := map[string]int{"tree-fir": 1, "tree-lime": 3}
	euros, has = look.Buy(owned)
	if euros != 700 || has["tree-fir"] != 2 || has["tree-lime"] != 3 || owned["tree-fir"] != 1 {
		t.Errorf("it costs %d EUR, and then there are %v", euros, has)
	}
	if euros, _ := look.Buy(has); euros != 0 {
		t.Errorf("the same again costs %d EUR", euros)
	}
}

// Every place can be filled, and what has to be there is there from the beginning.
func TestYardCatalogueMakesSense(t *testing.T) {
	if len(yard.Places) < 20 || len(yard.Items) < 25 {
		t.Fatalf("only %d places and %d things", len(yard.Places), len(yard.Items))
	}
	for _, p := range yard.Places {
		standard, fits := 0, 0
		for _, x := range yard.Items {
			if x.Kind == p.Kind {
				fits++
				if x.Price == 0 {
					standard++
				}
			}
		}
		if fits == 0 || p.IsNeeded != (standard == 1) || !slices.Contains([]string{"small", "medium", "large"}, p.From) {
			t.Errorf("%s: %d things fit there, and %d cost nothing", p.ID, fits, standard)
		}
	}
	for _, x := range yard.Items {
		if x.Price < 0 || x.Price > 4_000 {
			t.Errorf("%s costs %d EUR", x.ID, x.Price)
		}
	}
}

func TestHomeLooks(t *testing.T) {
	for _, tc := range []struct {
		look HomeLook
		want string // a part of the error, or empty
	}{
		{HomeLook{"bed": "bed-good", "walls-living": "walls-blue", "walls-bedroom": "walls-yellow", "plant-living": "plant-fig"}, ""},
		{HomeLook{"garage": "bed-good"}, "no such place"},
		{HomeLook{"bed": "desk-wood"}, "does not fit"},
		{HomeLook{"bed": "bed-gold"}, "does not fit"},
		{HomeLook{"desk": ""}, "does not fit"},
		{nil, ""},
	} {
		if _, err := CleanHome(tc.look); tc.want == "" && err != nil || tc.want != "" && (err == nil || !strings.Contains(err.Error(), tc.want)) {
			t.Errorf("%v: %v, want %q", tc.look, err, tc.want)
		}
	}
	clean, err := CleanHome(HomeLook{"bed": "bed-pallets", "walls-living": "walls-white", "desk": "desk-wood", "kitchen": "kitchen-large"})
	if err != nil || len(clean) != 2 {
		t.Fatalf("clean = %v, %v; want only what differs from the beginning", clean, err)
	}
	if h := clean.Help(); h != (sim.HomeHelp{Desk: 2, Kitchen: 3}) {
		t.Errorf("it helps with %+v", h)
	}
	if h := (HomeLook{}).Help(); h != (sim.HomeHelp{}) {
		t.Errorf("an empty flat helps with %+v", h)
	}
	euros, has := HomeLook{"walls-living": "walls-blue", "walls-bedroom": "walls-blue", "desk": "desk-wood"}.Buy(map[string]int{"walls-blue": 1})
	if walls, _ := homeThingByID("walls-blue"); euros != walls.Price+700 || has["walls-blue"] != 2 || has["desk-wood"] != 1 {
		t.Errorf("it costs %d EUR, and then there are %v", euros, has)
	}
}

func TestHomeCatalogueMakesSense(t *testing.T) {
	if len(home.Places) < 15 || len(home.Items) < 40 {
		t.Fatalf("only %d places and %d things", len(home.Places), len(home.Items))
	}
	ids := map[string]bool{}
	levels := map[string][]int{}
	for _, x := range home.Items {
		if x.Price < 0 || x.Price > 4_000 || ids[x.ID] || x.Name == "" {
			t.Errorf("%+v is strange", x)
		}
		if ids[x.ID] = true; x.Level > 0 {
			levels[x.Kind] = append(levels[x.Kind], x.Level)
		}
	}
	for _, kind := range []string{"bed", "desk", "kitchen"} {
		for level := 1; level <= 3; level++ {
			if !slices.Contains(levels[kind], level) {
				t.Errorf("no %s has level %d", kind, level)
			}
		}
		if slices.Max(levels[kind]) > 3 {
			t.Errorf("a %s has level %d", kind, slices.Max(levels[kind]))
		}
	}
	if len(levels) != 3 {
		t.Errorf("only three kinds have levels: %v", levels)
	}
	for _, p := range home.Places {
		free, fits := 0, 0
		for _, x := range home.Items {
			if x.Kind == p.Kind {
				if fits++; x.Price == 0 {
					free++
				}
			}
		}
		if fits == 0 || p.IsNeeded != (free > 0) {
			t.Errorf("%s: %d things fit there, and %d cost nothing", p.ID, fits, free)
		}
	}
}
