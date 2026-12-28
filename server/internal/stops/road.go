package stops

import (
	"cmp"
	"math"
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

const (
	// Metres from the road to the middle of a stop. The areas of services and rest
	// areas are large. A fuel station that far away is mostly on another road.
	atRoad      = 250
	atRoadSmall = 100
	nearRoad    = 3_000 // for a detour

	// A stop can be a point on the road itself. As the line is simplified, that
	// seems to be a bit to the left at times.
	onLine = 5

	// One stop in so much driving time is enough.
	dense = 4*time.Minute + 30*time.Second
	// Between two stops that are further apart, all are welcome.
	sparse = 15 * time.Minute
)

// ranks say which kind a driver likes best.
var ranks = map[string]int{"services": 0, "rest_area": 1, "parking": 2, "fuel": 3}

// Passed is a stop near a road.
type Passed struct {
	Stop
	At  time.Duration // driving time on the road where it is closest
	Off float64       // metres to the right of the road, in the direction of travel. Negative on the left.
}

// isAtRoad reports whether a vehicle can drive into it without leaving the road.
// People drive on the right, so a stop on the left is for the other direction.
func (p Passed) isAtRoad() bool {
	return p.Off >= -onLine && (p.Off <= atRoadSmall || p.Off <= atRoad && p.isLarge())
}

func (p Passed) isLarge() bool { return p.Kind == "services" || p.Kind == "rest_area" }

// AtRoad returns the stops that a vehicle on this road can drive into, in the
// order in which it passes them. Where there are many, it leaves out parking
// places and fuel stations, but never services and rest areas: whatever happens
// there concerns everybody who passes.
func AtRoad(points []routing.Point, trucks bool) []Passed { return load().atRoad(points, trucks) }

func (t table) atRoad(points []routing.Point, trucks bool) []Passed {
	all := slices.DeleteFunc(t.near(points, trucks, atRoad), func(p Passed) bool { return !p.isAtRoad() })
	if len(all) == 0 {
		return nil
	}
	slices.SortFunc(all, func(a, b Passed) int {
		return cmp.Or(cmp.Compare(ranks[a.Kind], ranks[b.Kind]), cmp.Compare(a.Off, b.Off), cmp.Compare(a.ID, b.ID))
	})
	var kept, left []Passed
	times := []time.Duration{0, points[len(points)-1].Drive} // the vehicle stands at both ends, too
	keep := func(p Passed) {
		kept = append(kept, p)
		i, _ := slices.BinarySearch(times, p.At)
		times = slices.Insert(times, i, p.At)
	}
	gap := func(at time.Duration) (before, after time.Duration) {
		i, found := slices.BinarySearch(times, at)
		if found {
			return 0, 0
		}
		return at - times[i-1], times[i] - at
	}
	for _, p := range all {
		if before, after := gap(p.At); p.isLarge() || min(before, after) >= dense {
			keep(p)
		} else {
			left = append(left, p)
		}
	}
	for _, p := range left {
		if before, after := gap(p.At); before+after > sparse {
			keep(p)
		}
	}
	slices.SortFunc(kept, byTime)
	return kept
}

// NearRoad returns the other stops on both sides, which a vehicle can only reach
// by a detour, in the order in which the road passes them.
func NearRoad(points []routing.Point, trucks bool) []Passed { return load().nearRoad(points, trucks) }

func (t table) nearRoad(points []routing.Point, trucks bool) []Passed {
	list := slices.DeleteFunc(t.near(points, trucks, nearRoad), Passed.isAtRoad)
	slices.SortFunc(list, byTime)
	return list
}

// Costs is a guess how much longer a detour to this stop takes, from trying it
// on real roads. Services and rest areas on the left belong to the other side of
// a motorway. To get there, one has to turn around at the next two junctions.
func (p Passed) Costs() time.Duration {
	if p.Off < 0 && p.Off > -atRoad && p.isLarge() {
		return 10 * time.Minute
	}
	return 2*time.Minute + time.Duration(math.Abs(p.Off)/1000*2.5*float64(time.Minute))
}

func byTime(a, b Passed) int { return cmp.Or(cmp.Compare(a.At, b.At), cmp.Compare(a.ID, b.ID)) }

// near finds the stops at most so many metres from a road, on both sides. It
// leaves out those before its beginning and behind its end.
func (t table) near(points []routing.Point, trucks bool, radius float64) (list []Passed) {
	type best struct {
		spot
		at time.Duration
	}
	found := map[int]best{}
	for i := 1; i < len(points); i++ {
		a, b := points[i-1], points[i]
		t.around(a.LonLat, b.LonLat, radius, func(stop int) {
			s := t.all[stop]
			if trucks && !s.Trucks {
				return
			}
			p := beside(a.LonLat, b.LonLat, routing.LonLat{Lon: s.Lon, Lat: s.Lat})
			if p.off > radius {
				return
			}
			// At a corner, both stretches are equally near. The one that it lies
			// beside, and not in front of or behind, knows the right side.
			if old, ok := found[stop]; ok && (old.off < p.off-0.01 || old.off < p.off+0.01 && old.sine >= p.sine) {
				return
			}
			found[stop] = best{p, a.Drive + time.Duration(p.share*float64(b.Drive-a.Drive))}
		})
	}
	for stop, p := range found {
		at := p.at.Truncate(time.Millisecond)
		if at <= 0 || p.at >= points[len(points)-1].Drive {
			continue
		}
		if p.isLeft {
			p.off = -p.off
		}
		list = append(list, Passed{t.all[stop], at, p.off})
	}
	return list
}

// spot is where a straight stretch of road is closest to a place.
type spot struct {
	share  float64 // of the stretch, from 0 to 1
	off    float64 // metres
	isLeft bool
	sine   float64 // of the angle between the road and the way to the place
}

func beside(a, b, place routing.LonLat) spot {
	ax, ay := routing.Project(a, place)
	bx, by := routing.Project(b, place)
	dx, dy := bx-ax, by-ay
	length := math.Hypot(dx, dy)
	if length == 0 {
		return spot{off: math.Hypot(ax, ay)}
	}
	s := spot{share: min(max(-(ax*dx+ay*dy)/(length*length), 0), 1)}
	x, y := ax+s.share*dx, ay+s.share*dy // of the road, seen from the place
	s.off = math.Hypot(x, y)
	cross := dy*x - dx*y
	s.isLeft = cross > 0
	if s.off > 0 {
		s.sine = math.Abs(cross) / (length * s.off)
	}
	return s
}

// The index has cells of about 2 by 2 km.
const cellLon, cellLat = 0.03, 0.02

type cell struct{ x, y int }

func cellOf(lon, lat float64) cell {
	return cell{int(math.Floor(lon / cellLon)), int(math.Floor(lat / cellLat))}
}

// around calls do for all stops at most so many metres from a straight stretch
// of road, and for others near by. It can do so more than once.
func (t table) around(a, b routing.LonLat, radius float64, do func(stop int)) {
	if math.Abs(a.Lon-b.Lon) > 4*cellLon || math.Abs(a.Lat-b.Lat) > 4*cellLat {
		half := routing.LonLat{Lon: (a.Lon + b.Lon) / 2, Lat: (a.Lat + b.Lat) / 2}
		t.around(a, half, radius, do)
		t.around(half, b, radius, do)
		return
	}
	east, north := routing.Project(routing.LonLat{Lon: a.Lon + 1, Lat: a.Lat + 1}, a) // metres in a degree
	lon, lat := 1.01*radius/east, 1.01*radius/north
	from := cellOf(min(a.Lon, b.Lon)-lon, min(a.Lat, b.Lat)-lat)
	to := cellOf(max(a.Lon, b.Lon)+lon, max(a.Lat, b.Lat)+lat)
	for x := from.x; x <= to.x; x++ {
		for y := from.y; y <= to.y; y++ {
			for _, i := range t.byCell[cell{x, y}] {
				do(i)
			}
		}
	}
}
