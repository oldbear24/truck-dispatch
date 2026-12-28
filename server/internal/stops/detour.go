package stops

import (
	"math"
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

const (
	// Two roads are the same as long as they are not further apart, in metres.
	// Both lines are simplified, each by up to 10 m, but the other side of a
	// motorway is not much further away than this.
	sameRoad = 15

	// OnRoad is how far a place may be from the road next to it, in metres. The
	// routing engine moves it there.
	OnRoad = 60
)

// How sharply a vehicle turns from one road into another, as the cosine of the
// angle. The lanes of a fuel station on the other side can lead far back, but
// whatever is behind these limits is a U-turn or the other side of a motorway.
const (
	sharp  = -0.87 // 150 degrees, for an answer of the routing engine
	normal = -0.35 // 110 degrees, for a detour that belongs to another road
)

// Line is a stored road, prepared to find out where others leave and join it.
type Line struct {
	there, back track
	scale       float64 // the points are simplified, so the line is a bit shorter than the road
}

// track is a line in one direction.
type track struct {
	points []routing.Point
	along  []float64 // metres from the beginning
}

func NewLine(points []routing.Point, meters int64) Line {
	l := Line{there: track{points: points}, back: track{points: slices.Clone(points)}, scale: 1}
	slices.Reverse(l.back.points) // the times stay, and count down
	l.there.along, l.back.along = make([]float64, len(points)), make([]float64, len(points))
	for i := 1; i < len(points); i++ {
		l.there.along[i] = l.there.along[i-1] + routing.Distance(points[i-1].LonLat, points[i].LonLat)
	}
	// Not measured again: that gives slightly different metres, which add up.
	for i, metres := range l.there.along {
		l.back.along[len(points)-1-i] = l.there.along[len(points)-1] - metres
	}
	if length := l.there.along[len(points)-1]; length > 0 {
		l.scale = float64(meters) / length
	}
	return l
}

// Drive is how long the whole road takes.
func (l Line) Drive() time.Duration { return l.there.points[len(l.there.points)-1].Drive }

// Before returns a point of the road that a vehicle passes so early, or its
// beginning. It is one of the points that came from the routing engine, which
// therefore finds the same side of a motorway again.
func (l Line) Before(at time.Duration) routing.Point {
	i, found := slices.BinarySearchFunc(l.there.points, at, func(p routing.Point, at time.Duration) int { return int(p.Drive - at) })
	if !found {
		i = max(i-1, 0)
	}
	return l.there.points[i]
}

// After is the same for a point that comes so late, or the end.
func (l Line) After(at time.Duration) routing.Point {
	i, _ := slices.BinarySearchFunc(l.there.points, at, func(p routing.Point, at time.Duration) int { return int(p.Drive - at) })
	return l.there.points[min(i, len(l.there.points)-1)]
}

// Meters is the length of the road between two driving times.
func (l Line) Meters(from, to time.Duration) int64 {
	return int64(l.scale * (l.there.to(to) - l.there.to(from)))
}

// to is how far a vehicle gets in a driving time. Only for the direction in
// which the times count up.
func (t track) to(at time.Duration) float64 {
	i, _ := slices.BinarySearchFunc(t.points, at, func(p routing.Point, at time.Duration) int { return int(p.Drive - at) })
	if i == 0 {
		return 0
	}
	if i == len(t.points) {
		return t.along[i-1]
	}
	a, b := t.points[i-1], t.points[i]
	return t.along[i-1] + (t.along[i]-t.along[i-1])*float64(at-a.Drive)/float64(b.Drive-a.Drive)
}

// place is somewhere on a track.
type place struct {
	metres float64 // from the beginning
	at     time.Duration
	off    float64 // of another point, in metres
	i      int     // the stretch, which ends with this point
}

// closest finds where a track comes closest to a point, between so many metres
// from its beginning.
func (t track) closest(p routing.LonLat, from, to float64) place {
	best := place{off: math.Inf(1)}
	i, _ := slices.BinarySearch(t.along, from)
	for i = max(i, 1); i < len(t.points) && t.along[i-1] <= to; i++ {
		a, b, length := t.points[i-1], t.points[i], t.along[i]-t.along[i-1]
		share := 0.0
		if length > 0 {
			share = min(max(beside(a.LonLat, b.LonLat, p).share, (from-t.along[i-1])/length), (to-t.along[i-1])/length, 1)
		}
		here := routing.LonLat{Lon: a.Lon + share*(b.Lon-a.Lon), Lat: a.Lat + share*(b.Lat-a.Lat)}
		if off := routing.Distance(here, p); off < best.off {
			best = place{t.along[i-1] + share*length, a.Drive + time.Duration(share*float64(b.Drive-a.Drive)), off, i}
		}
	}
	return best
}

// together follows another road that begins on the track, as long as both are
// the same, and returns its last point there.
func (t track) together(road []routing.Point, start place) (last int, end place) {
	end = start
	for i := 1; i < len(road); i++ {
		step := routing.Distance(road[i-1].LonLat, road[i].LonLat)
		next := t.closest(road[i].LonLat, end.metres, end.metres+1.1*step+3*sameRoad)
		if next.off > sameRoad {
			break
		}
		last, end = i, next
	}
	return last, end
}

// turns reports whether a vehicle turns no sharper than a limit from this place
// of the track into a road that begins with these two points.
func (t track) turns(at place, a, b routing.LonLat, limit float64) bool {
	x, y := routing.Project(b, a)
	from, to := t.points[at.i-1].LonLat, t.points[at.i].LonLat
	dx, dy := routing.Project(to, from)
	return x*dx+y*dy >= limit*math.Hypot(x, y)*math.Hypot(dx, dy)
}

// Leave takes a route that begins on the line near a driving time and leads to
// a stop. It cuts off what is the same as the line and returns the rest, and the
// driving time where that begins. If nothing is left, the stop is right at the
// line. It fails if the route starts somewhere else or in the other direction.
func (l Line) Leave(r routing.Route, from time.Duration) (rest routing.Route, at time.Duration, ok bool) {
	metres := l.there.to(from)
	start := l.there.closest(r.Points[0].LonLat, metres-OnRoad, metres+OnRoad)
	if start.off > OnRoad {
		return rest, 0, false
	}
	last, end := l.there.together(r.Points, start)
	if last == len(r.Points)-1 {
		return rest, end.at, true
	}
	if !l.there.turns(end, r.Points[last].LonLat, r.Points[last+1].LonLat, sharp) {
		return rest, 0, false
	}
	return cut(r, last, len(r.Points)-1), end.at, true
}

// Join does the same for a route that leads back from a stop and ends on the
// line. What is left ends there at or after a driving time.
func (l Line) Join(r routing.Route, to, notBefore time.Duration) (rest routing.Route, at time.Duration, ok bool) {
	total := l.back.along[len(l.back.along)-1]
	metres, earliest := total-l.there.to(to), total-l.there.to(notBefore)
	road := slices.Clone(r.Points)
	slices.Reverse(road)
	start := l.back.closest(road[0].LonLat, metres-OnRoad, metres+OnRoad)
	if start.off > OnRoad || start.metres > earliest {
		return rest, 0, false
	}
	last, end := l.back.together(road, start)
	for last > 0 && end.metres > earliest { // it joins the line sooner, so follow both for a while
		last--
		end = l.back.closest(road[last].LonLat, start.metres, end.metres)
	}
	if last == len(road)-1 {
		return rest, end.at, true
	}
	if !l.back.turns(end, road[last].LonLat, road[last+1].LonLat, sharp) {
		return rest, 0, false
	}
	return cut(r, 0, len(road)-1-last), max(end.at, notBefore), true
}

// Leaves says where a road that is known already leaves the line, within some
// driving time of a moment. It begins with these two points.
func (l Line) Leaves(first, second routing.LonLat, from, to time.Duration) (at time.Duration, ok bool) {
	p := l.there.closest(first, l.there.to(from), l.there.to(to))
	if p.off > sameRoad || !l.there.turns(p, first, second, normal) {
		return 0, false
	}
	return p.at, true
}

// Joins is the same for a road that ends with these two points.
func (l Line) Joins(second, last routing.LonLat, from, to time.Duration) (at time.Duration, ok bool) {
	total := l.back.along[len(l.back.along)-1]
	p := l.back.closest(last, total-l.there.to(to), total-l.there.to(from))
	if p.off > sameRoad || !l.back.turns(p, last, second, normal) {
		return 0, false
	}
	return p.at, true
}

// Passes says when a vehicle on the line passes a point of the road, if it does
// between two driving times.
func (l Line) Passes(p routing.LonLat, from, to time.Duration) (at time.Duration, ok bool) {
	found := l.there.closest(p, l.there.to(from), l.there.to(to))
	return found.at, found.off <= sameRoad
}

// cut returns a part of a route, between two of its points.
func cut(r routing.Route, from, to int) routing.Route {
	length := func(points []routing.Point) (sum float64) {
		for i := 1; i < len(points); i++ {
			sum += routing.Distance(points[i-1].LonLat, points[i].LonLat)
		}
		return sum
	}
	points := slices.Clone(r.Points[from : to+1])
	begin := points[0].Drive
	for i := range points {
		points[i].Drive -= begin
	}
	c := routing.Route{Drive: points[len(points)-1].Drive, Points: points}
	if whole := length(r.Points); whole > 0 {
		c.Meters = int64(float64(r.Meters)*length(points)/whole + 0.5) // the line is a bit shorter than the road
	}
	return c
}
