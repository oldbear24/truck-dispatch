// Package routing turns two places into a truck route on real roads.
package routing

import (
	"encoding/json"
	"fmt"
	"math"
	"time"
)

type LonLat struct{ Lon, Lat float64 }

// Point is a place on a route and the driving time needed to reach it.
type Point struct {
	LonLat
	Drive time.Duration
}

// Points are stored and sent as compact [lon, lat, ms] triples.
func (p Point) MarshalJSON() ([]byte, error) {
	return fmt.Appendf(nil, "[%.5f,%.5f,%d]", p.Lon, p.Lat, p.Drive.Milliseconds()), nil
}

func (p *Point) UnmarshalJSON(b []byte) error {
	var v [3]float64
	if err := json.Unmarshal(b, &v); err != nil {
		return err
	}
	*p = Point{LonLat{v[0], v[1]}, time.Duration(v[2]) * time.Millisecond}
	return nil
}

type Route struct {
	Meters int64
	Drive  time.Duration
	Points []Point
	Sea    *Sea // nil for nearly all

	HasFerry bool // the routing engine has taken a real one. Nobody stores that.
}

// Sea says where a road leads over the sea: with which ferry, from which of its two ports, and after how much driving
// time. Meters and driving time are only those on land.
type Sea struct {
	Ferry string `json:"ferry"`
	From  int    `json:"from"`
	AtMs  int64  `json:"atMs"`
}

// OnLand cuts a road where it leads over the sea. The driving time stands still there from one point to the next, for
// many kilometres. Nearly always, it returns the whole road.
func OnLand(points []Point) (parts [][]Point) {
	const far = 300 // metres. No vehicle gets there in a few moments.
	from := 0
	for i := 1; i < len(points); i++ {
		port, long := i-1, 0.0
		for ; i < len(points) && points[i].Drive-points[i-1].Drive <= time.Millisecond; i++ {
			long += Distance(points[i-1].LonLat, points[i].LonLat)
		}
		if long > far {
			if port > from {
				parts = append(parts, points[from:port+1])
			}
			from = i - 1 // the other port
		}
	}
	return append(parts, points[from:])
}

const earthRadius = 6_371_000.0

// Project maps to metres on a plane that is accurate over short distances.
func Project(p, origin LonLat) (x, y float64) {
	rad := math.Pi / 180
	return (p.Lon - origin.Lon) * rad * earthRadius * math.Cos(origin.Lat*rad), (p.Lat - origin.Lat) * rad * earthRadius
}

// Distance is in metres.
func Distance(a, b LonLat) float64 { return math.Hypot(Project(b, a)) }

// timed spreads a stretch's driving time over its shape by distance.
func timed(shape []LonLat, start, took time.Duration) []Point {
	out := make([]Point, len(shape))
	along := make([]float64, len(shape))
	for i := 1; i < len(shape); i++ {
		along[i] = along[i-1] + Distance(shape[i-1], shape[i])
	}
	total := along[len(along)-1]
	for i, p := range shape {
		share := 1.0
		if total > 0 {
			share = along[i] / total
		} else if i == 0 {
			share = 0
		}
		out[i] = Point{p, start + time.Duration(share*float64(took))}
	}
	return out
}

// Simplify drops points that lie within tolerance metres of the remaining line
// (Douglas-Peucker). The first and last points always stay.
func Simplify(pts []Point, tolerance float64) []Point {
	if len(pts) < 3 {
		return pts
	}
	keep := make([]bool, len(pts))
	keep[0], keep[len(pts)-1] = true, true
	stack := [][2]int{{0, len(pts) - 1}}
	for len(stack) > 0 {
		a, b := stack[len(stack)-1][0], stack[len(stack)-1][1]
		stack = stack[:len(stack)-1]
		worst, at := tolerance, -1
		for i := a + 1; i < b; i++ {
			if d := offLine(pts[i].LonLat, pts[a].LonLat, pts[b].LonLat); d > worst {
				worst, at = d, i
			}
		}
		if at >= 0 {
			keep[at] = true
			stack = append(stack, [2]int{a, at}, [2]int{at, b})
		}
	}
	out := pts[:0:0]
	for i, p := range pts {
		if keep[i] {
			out = append(out, p)
		}
	}
	return out
}

func offLine(p, a, b LonLat) float64 {
	px, py := Project(p, a)
	bx, by := Project(b, a)
	t := 0.0
	if l := bx*bx + by*by; l > 0 {
		t = max(0, min(1, (px*bx+py*by)/l))
	}
	return math.Hypot(px-t*bx, py-t*by)
}

// decodePolyline6 reads Valhalla's encoded shape (six decimal places).
func decodePolyline6(s string) ([]LonLat, error) {
	var out []LonLat
	var v [2]int64 // lat, lon
	for i := 0; i < len(s); {
		for k := range v {
			var n int64
			for shift := 0; ; shift += 5 {
				if i >= len(s) || shift > 60 || s[i] < 63 {
					return nil, fmt.Errorf("invalid route shape at byte %d", i)
				}
				c := int64(s[i]) - 63
				i++
				n |= (c & 31) << shift
				if c < 32 {
					break
				}
			}
			v[k] += (n >> 1) ^ -(n & 1)
		}
		out = append(out, LonLat{Lon: float64(v[1]) / 1e6, Lat: float64(v[0]) / 1e6})
	}
	return out, nil
}
