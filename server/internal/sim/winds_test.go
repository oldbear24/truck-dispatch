package sim

import (
	"encoding/json"
	"math"
	"os"
	"slices"
	"testing"
	"time"
)

var skiesAll = []Sky{Clear, Clouds, Rain, Storm, Heat, Fog, Frost, Snow}

// The table comes from web/src/sky/sky.ts, and the page has a test with the same one. So a flight has the winds and the
// clouds that one sees.
func TestTheSkyOfThePage(t *testing.T) {
	data, err := os.ReadFile("testdata/winds.json")
	if err != nil {
		t.Fatal(err)
	}
	var rows []struct {
		Kind   Sky
		Season Season
		Next   Sky
		Luck   AirLuck
		Hour   float64
		Layers [][4]any

		Ground, Middle, High, Sea, At1500, At6500 [2]float64
	}
	if err := json.Unmarshal(data, &rows); err != nil || len(rows) < 8*7 {
		t.Fatalf("%d rows, %v", len(rows), err)
	}
	const nearly = 0.0001 // the table has four digits
	for _, r := range rows {
		a := AirDay{r.Kind, r.Season, r.Next, r.Luck}.At(time.Duration(r.Hour * float64(time.Hour)))
		for name, x := range map[string]struct {
			got  Wind
			want [2]float64
		}{"ground": {a.Ground, r.Ground}, "middle": {a.Middle, r.Middle}, "high": {a.High, r.High}, "sea": {a.Sea, r.Sea}, "1,500 m": {a.Wind(1_500), r.At1500}, "6,500 m": {a.Wind(6_500), r.At6500}} {
			if math.Abs(x.got.From-x.want[0]) > nearly || math.Abs(x.got.Kmh-x.want[1]) > nearly {
				t.Errorf("%s in %s at %v, %s: %+v, and the page has %v", r.Kind, r.Season, r.Hour, name, x.got, x.want)
			}
		}
		same := len(a.Layers) == len(r.Layers)
		for i := range min(len(a.Layers), len(r.Layers)) {
			l, want := a.Layers[i], r.Layers[i]
			same = same && string(l.Kind) == want[0] && math.Abs(l.Cover-want[1].(float64)) <= nearly && float64(l.Base) == want[2] && float64(l.Top) == want[3]
		}
		if !same {
			t.Errorf("%s in %s at %v: %+v, and the page has %v", r.Kind, r.Season, r.Hour, a.Layers, r.Layers)
		}
	}
}

func TestWinds(t *testing.T) {
	for _, kind := range skiesAll {
		for i := range 11 {
			luck := AirLuck{float64(i) / 10, 1 - float64(i)/10}
			d := AirDay{Kind: kind, Season: Autumn, Luck: luck}
			noon, night := d.At(12*time.Hour), d.At(0)
			if noon.Sea != night.Sea || noon.Sea != SeaWind(kind, luck) || noon.Middle != night.Middle || noon.High != night.High {
				t.Errorf("%s: only the wind at the ground changes in the day", kind)
			}
			if noon.Ground.Kmh >= noon.Sea.Kmh || noon.Sea.Kmh >= noon.Middle.Kmh || noon.Middle.Kmh >= noon.High.Kmh || noon.Ground.From != noon.Sea.From {
				t.Errorf("%s: %+v", kind, noon)
			}
			for _, w := range []Wind{noon.Ground, noon.Sea, noon.Middle, noon.High, noon.Wind(700), noon.Wind(12_000)} {
				if w.From < 0 || w.From >= 360 || w.Kmh < 0 || math.IsNaN(w.Kmh) {
					t.Errorf("%s: %+v", kind, w)
				}
			}
		}
	}
	// From the west, it helps to the east and comes from the right on the way to the south.
	west := Wind{270, 50}
	for course, want := range map[float64][2]float64{90: {50, 0}, 270: {-50, 0}, 0: {0, -50}, 180: {0, 50}, -90: {-50, 0}} {
		if a, b := west.Along(course), west.Across(course); math.Abs(a-want[0]) > 1e-9 || math.Abs(b-want[1]) > 1e-9 {
			t.Errorf("course %v: %v along and %v across, want %v", course, a, b, want)
		}
	}
	// Also over north, it turns the short way.
	if w := (Air{Ground: Wind{350, 10}, Middle: Wind{10, 20}}).Wind(1_500); math.Min(w.From, 360-w.From) > 1e-9 || w.Kmh != 15 {
		t.Errorf("between 350 and 10 degrees: %+v", w)
	}
}

// The wind of today's flights has the same strength at the usual height, and mostly comes from the same side.
func TestWindsAreAsStrongAsBefore(t *testing.T) {
	for _, kind := range skiesAll {
		for _, luck := range []float64{0, 0.5, 1} {
			if got, want := (AirDay{Kind: kind, Season: Summer, Luck: AirLuck{0.5, luck}}).At(12*time.Hour).Middle.Kmh, windOf[kind]*(0.7+0.6*luck); got != want {
				t.Errorf("%s: %v km/h, and it was %v", kind, got, want)
			}
		}
	}
}

func TestCloudsLieWhereTheyBelong(t *testing.T) {
	for _, kind := range skiesAll {
		for _, season := range Seasons {
			for m := 0; m < 24*60; m += 20 {
				a := AirDay{Kind: kind, Season: season}.At(time.Duration(m) * time.Minute)
				var kinds []CloudKind
				for _, l := range a.Layers {
					if l.Top <= l.Base || l.Cover <= 0 || l.Cover > 1 || slices.Contains(kinds, l.Kind) {
						t.Fatalf("%s in %s at %d minutes: %+v", kind, season, m, a.Layers)
					}
					kinds = append(kinds, l.Kind)
				}
				if slices.Contains(kinds, Cumulonimbus) != (kind == Storm) && kind != Heat {
					t.Fatalf("%s: a storm in %+v", kind, a.Layers)
				}
			}
		}
	}
}
