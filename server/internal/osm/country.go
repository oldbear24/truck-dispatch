package osm

import (
	"math"
	"slices"
	"strings"
)

const degree = 111.195 // km

// Region is a country or a part of one, such as Saxony, as it is on the map. The
// files have the whole border of the regions that they are made for, and pieces of
// those around them.
type Region struct {
	country string // such as "DE"
	isAll   bool   // of the country, and not only a part
	Ways    []int64
	border  [][2]Point
	isWhole bool // the whole border is there, so one can say what is inside

	low, high Point
}

type Point struct{ Lat, Lon float64 }

// RegionOf reads the country from the code that a region has on the map: "DE" for
// Germany and "DE-SN" for Saxony.
func RegionOf(r Relation) (Region, bool) {
	if r.Tags["boundary"] != "administrative" || len(r.Ways) == 0 {
		return Region{}, false
	}
	for _, key := range []string{"ISO3166-1", "ISO3166-1:alpha2", "ISO3166-2"} {
		if country, _, _ := strings.Cut(r.Tags[key], "-"); len(country) == 2 {
			return Region{country: country, isAll: key != "ISO3166-2", Ways: r.Ways}, true
		}
	}
	return Region{}, false
}

// Draw makes the border out of the ways that there are.
func (r *Region) Draw(ways map[int64][]int64, places map[int64]*Point) {
	r.isWhole = true
	r.low, r.high = Point{90, 180}, Point{-90, -180}
	for _, id := range r.Ways {
		nodes := ways[id]
		if len(nodes) == 0 {
			r.isWhole = false
		}
		for i := range nodes {
			b := *places[nodes[i]]
			if b == (Point{}) {
				r.isWhole = false
				continue
			}
			r.low, r.high = Point{min(r.low.Lat, b.Lat), min(r.low.Lon, b.Lon)}, Point{max(r.high.Lat, b.Lat), max(r.high.Lon, b.Lon)}
			if i > 0 && *places[nodes[i-1]] != (Point{}) {
				r.border = append(r.border, [2]Point{*places[nodes[i-1]], b})
			}
		}
	}
}

// has reports whether a point is inside: a line from there to the north crosses the
// border an odd number of times.
func (r *Region) has(p Point) (is bool) {
	if p.Lat < r.low.Lat || p.Lat > r.high.Lat || p.Lon < r.low.Lon || p.Lon > r.high.Lon {
		return false
	}
	for _, s := range r.border {
		a, b := s[0], s[1]
		if (a.Lon > p.Lon) != (b.Lon > p.Lon) && p.Lat < a.Lat+(p.Lon-a.Lon)/(b.Lon-a.Lon)*(b.Lat-a.Lat) {
			is = !is
		}
	}
	return is
}

// far is how many km a point is away from the border.
func (r *Region) far(p Point) float64 {
	least := math.Inf(1)
	shrink := math.Cos(p.Lat * math.Pi / 180)
	for _, s := range r.border {
		ax, ay := (s[0].Lon-p.Lon)*shrink, s[0].Lat-p.Lat
		dx, dy := (s[1].Lon-p.Lon)*shrink-ax, s[1].Lat-p.Lat-ay
		share := 0.0
		if length := dx*dx + dy*dy; length > 0 {
			share = min(max(-(ax*dx+ay*dy)/length, 0), 1)
		}
		least = min(least, math.Hypot(ax+share*dx, ay+share*dy))
	}
	return least * degree
}

// CountryOf says in which country a point is. The files end some kilometres behind
// the border of their region. There, it is the neighbour that is closest.
func CountryOf(regions []*Region, p Point) string {
	for _, r := range regions {
		if r.isWhole && r.has(p) {
			return r.country
		}
	}
	far := make([]float64, len(regions))
	border := map[string]float64{} // of each country
	for i, r := range regions {
		if far[i] = r.far(p); r.isAll {
			border[r.country] = far[i]
		}
	}
	// If the closest border of a region that ends before this point is also that of
	// its country, the point is in another one.
	var outside []string
	for i, r := range regions {
		if d, ok := border[r.country]; r.isWhole && (r.isAll || ok && math.Abs(far[i]-d) < 1e-9) {
			outside = append(outside, r.country)
		}
	}
	country, least := "", math.Inf(1)
	for i, r := range regions {
		if far[i] < least && !slices.Contains(outside, r.country) {
			country, least = r.country, far[i]
		}
	}
	return country
}
