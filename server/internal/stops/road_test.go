package stops

import (
	"fmt"
	"math"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// at is a place so many metres east and north of a point in the middle of the map.
func at(east, north float64) routing.LonLat {
	x, y := routing.Project(routing.LonLat{Lon: 11, Lat: 53}, routing.LonLat{Lon: 10, Lat: 52})
	return routing.LonLat{Lon: 10 + east/x, Lat: 52 + north/y}
}

// drive makes a road out of places, for a vehicle that drives 20 m in a second.
func drive(places ...routing.LonLat) (points []routing.Point) {
	for i, p := range places {
		took := time.Duration(0)
		if i > 0 {
			took = points[i-1].Drive + time.Duration(routing.Distance(places[i-1], p)/20*float64(time.Second))
		}
		points = append(points, routing.Point{LonLat: p, Drive: took})
	}
	return points
}

func stopAt(id, kind string, trucks bool, p routing.LonLat) Stop {
	return Stop{ID: id, Kind: kind, Trucks: trucks, Lon: p.Lon, Lat: p.Lat}
}

func names(list []Passed) string {
	var ids []string
	for _, p := range list {
		ids = append(ids, p.ID)
	}
	return strings.Join(ids, " ")
}

func TestRightSide(t *testing.T) {
	list := tableOf([]Stop{
		stopAt("right", "rest_area", true, at(6_000, -60)), stopAt("left", "rest_area", true, at(6_000, 60)),
		stopAt("far-right", "services", true, at(14_000, -240)), stopAt("far-left", "services", true, at(14_000, 240)),
		stopAt("too-far", "services", true, at(22_000, -260)),
		stopAt("on-the-line", "parking", true, at(30_000, 3)), // the road is simplified
		stopAt("on-another-road", "fuel", true, at(38_000, -150)),
		stopAt("for-vans", "fuel", false, at(46_000, -30)),
		stopAt("before", "services", true, at(-10, -10)), stopAt("behind", "services", true, at(60_010, -10)),
	})
	there, back := drive(at(0, 0), at(20_000, 0), at(60_000, 0)), drive(at(60_000, 0), at(20_000, 0), at(0, 0))
	for _, tc := range []struct {
		name   string
		points []routing.Point
		trucks bool
		want   string
	}{
		{"truck", there, true, "right far-right on-the-line"},
		{"van", there, false, "right far-right on-the-line for-vans"},
		{"other direction", back, true, "on-the-line far-left left"},
		{"nowhere", nil, true, ""},
		{"not moving", drive(at(6_000, 0)), true, ""},
	} {
		if got := names(list.atRoad(tc.points, tc.trucks)); got != tc.want {
			t.Errorf("%s: %q, want %q", tc.name, got, tc.want)
		}
	}
	if got := list.atRoad(there, true)[0]; got.At.Round(time.Second) != 5*time.Minute || math.Abs(got.Off-60) > 1 {
		t.Errorf("the first one is passed after %v and %.0f m to the right, want 5 min and 60 m", got.At, got.Off)
	}
	// All the others are candidates for a detour.
	if got := names(list.nearRoad(there, true)); got != "left far-left too-far on-another-road" {
		t.Errorf("near the road are %q", got)
	}
}

// In a bend, the stretch that a stop lies in front of must not decide its side.
func TestSideInABend(t *testing.T) {
	bend := drive(at(0, 0), at(5_000, 0), at(5_500, 5_000), at(5_500, 9_000)) // to the left
	list := tableOf([]Stop{
		stopAt("outside", "rest_area", true, at(5_080, -60)), stopAt("inside", "rest_area", true, at(4_940, 50)),
	})
	if got := names(list.atRoad(bend, true)); got != "outside" {
		t.Errorf("stops at the road are %q, want the one outside of a bend to the left", got)
	}
	slices.Reverse(bend)
	if got := names(list.atRoad(drive(bend[0].LonLat, bend[1].LonLat, bend[2].LonLat, bend[3].LonLat), true)); got != "inside" {
		t.Errorf("on the way back they are %q", got)
	}
}

// The index must not miss a stop, however long a stretch of road is.
func TestIndexFindsEverything(t *testing.T) {
	var all []Stop
	for i := range 40 {
		x := 5_000 + 5_000*float64(i)
		all = append(all, stopAt(fmt.Sprint("r", i), "services", true, at(x, x/2-200)), stopAt(fmt.Sprint("l", i), "services", true, at(x, x/2+3_200)))
	}
	line := drive(at(0, 0), at(210_000, 105_000))
	if got := tableOf(all).atRoad(line, true); len(got) != 40 {
		t.Errorf("%d stops at the road, want 40", len(got))
	}
	if got := tableOf(all).nearRoad(line, true); len(got) != 40 {
		t.Errorf("%d stops near the road, want 40", len(got))
	}
}

func TestThinning(t *testing.T) {
	const minute = 1_200 // metres
	place := func(id, kind string, when float64) Stop { return stopAt(id, kind, true, at(when*minute, -50)) }
	road := drive(at(0, 0), at(60*minute, 0))
	for _, tc := range []struct {
		name string
		all  []Stop
		want string
	}{
		{"services and rest areas all stay", []Stop{place("a", "services", 10), place("b", "rest_area", 11), place("c", "services", 11.5), place("d", "rest_area", 12)}, "a b c d"},
		{"the others give way", []Stop{place("a", "fuel", 8), place("b", "rest_area", 10), place("c", "parking", 13), place("d", "fuel", 16)}, "b d"},
		{"but not where the next one is far away", []Stop{place("a", "fuel", 27), place("b", "parking", 30), place("c", "fuel", 33)}, "a b c"},
		{"in a row", []Stop{place("a", "fuel", 5), place("b", "parking", 6), place("c", "fuel", 11), place("d", "parking", 12), place("e", "fuel", 13), place("f", "fuel", 18), place("g", "fuel", 24)}, "b d f g"},
		{"at both ends", []Stop{place("a", "fuel", 2), place("b", "fuel", 7), place("c", "fuel", 16), place("d", "fuel", 25), place("e", "fuel", 34), place("f", "fuel", 43), place("g", "fuel", 52), place("h", "fuel", 58)}, "b c d e f g"},
	} {
		if got := names(tableOf(tc.all).atRoad(road, true)); got != tc.want {
			t.Errorf("%s: %q stay, want %q", tc.name, got, tc.want)
		}
	}
}

// Whatever is left out, a driver never has to go much further for a stop.
func TestThinningKeepsGapsShort(t *testing.T) {
	kinds := []string{"services", "rest_area", "parking", "fuel", "fuel", "fuel"}
	road := drive(at(0, 0), at(300_000, 0))
	for seed := range 50 {
		var all []Stop
		x := 0.0
		for i := 0; ; i++ {
			x += float64((i*7919+seed*104729)%9_000 + 200)
			if x > 299_000 {
				break
			}
			all = append(all, stopAt(fmt.Sprint(i), kinds[(i*31+seed)%len(kinds)], true, at(x, -50)))
		}
		list := tableOf(all)
		longest := func(stops []Passed) (gap time.Duration) {
			last := time.Duration(0)
			for _, s := range stops {
				gap, last = max(gap, s.At-last), s.At
			}
			return max(gap, road[1].Drive-last)
		}
		kept := list.atRoad(road, true)
		every := list.near(road, true, atRoad)
		slices.SortFunc(every, byTime)
		if was, is := longest(every), longest(kept); is > max(was, sparse)+time.Second {
			t.Errorf("seed %d: the longest gap grows from %v to %v", seed, was, is)
		}
		for i, s := range kept {
			if i > 0 && !s.isLarge() && !kept[i-1].isLarge() && i+1 < len(kept) && kept[i+1].At-kept[i-1].At < dense {
				t.Errorf("seed %d: too many stops around %v", seed, s.At)
			}
		}
	}
}
