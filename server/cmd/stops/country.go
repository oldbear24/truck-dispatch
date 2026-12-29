package main

import (
	"math"
	"slices"
	"strings"
)

// region is a country or a part of one, such as Saxony, as it is on the map. The
// files have the whole border of the regions that they are made for, and pieces of
// those around them.
type region struct {
	country string // such as "DE"
	isAll   bool   // of the country, and not only a part
	ways    []int64
	border  [][2]point
	isWhole bool // the whole border is there, so one can say what is inside

	low, high point
}

type point struct{ lat, lon float64 }

// regionOf reads the country from the code that a region has on the map: "DE" for
// Germany and "DE-SN" for Saxony.
func regionOf(r relation) (region, bool) {
	if r.tags["boundary"] != "administrative" || len(r.ways) == 0 {
		return region{}, false
	}
	for _, key := range []string{"ISO3166-1", "ISO3166-1:alpha2", "ISO3166-2"} {
		if country, _, _ := strings.Cut(r.tags[key], "-"); len(country) == 2 {
			return region{country: country, isAll: key != "ISO3166-2", ways: r.ways}, true
		}
	}
	return region{}, false
}

// draw makes the border out of the ways that there are.
func (r *region) draw(ways map[int64][]int64, places map[int64]*point) {
	r.isWhole = true
	r.low, r.high = point{90, 180}, point{-90, -180}
	for _, id := range r.ways {
		nodes := ways[id]
		if len(nodes) == 0 {
			r.isWhole = false
		}
		for i := range nodes {
			b := *places[nodes[i]]
			if b == (point{}) {
				r.isWhole = false
				continue
			}
			r.low, r.high = point{min(r.low.lat, b.lat), min(r.low.lon, b.lon)}, point{max(r.high.lat, b.lat), max(r.high.lon, b.lon)}
			if i > 0 && *places[nodes[i-1]] != (point{}) {
				r.border = append(r.border, [2]point{*places[nodes[i-1]], b})
			}
		}
	}
}

// has reports whether a point is inside: a line from there to the north crosses the
// border an odd number of times.
func (r *region) has(p point) (is bool) {
	if p.lat < r.low.lat || p.lat > r.high.lat || p.lon < r.low.lon || p.lon > r.high.lon {
		return false
	}
	for _, s := range r.border {
		a, b := s[0], s[1]
		if (a.lon > p.lon) != (b.lon > p.lon) && p.lat < a.lat+(p.lon-a.lon)/(b.lon-a.lon)*(b.lat-a.lat) {
			is = !is
		}
	}
	return is
}

// far is how many km a point is away from the border.
func (r *region) far(p point) float64 {
	least := math.Inf(1)
	shrink := math.Cos(p.lat * math.Pi / 180)
	for _, s := range r.border {
		ax, ay := (s[0].lon-p.lon)*shrink, s[0].lat-p.lat
		dx, dy := (s[1].lon-p.lon)*shrink-ax, s[1].lat-p.lat-ay
		share := 0.0
		if length := dx*dx + dy*dy; length > 0 {
			share = min(max(-(ax*dx+ay*dy)/length, 0), 1)
		}
		least = min(least, math.Hypot(ax+share*dx, ay+share*dy))
	}
	return least * mapDegree
}

// isBehindTheMap reports whether the map ends at the border of a country. The files have
// a few of its stops, but no road of the game leads there. Those of Hungary, Denmark and
// the Netherlands were released before this rule, so they stay.
func isBehindTheMap(country string) bool {
	return slices.Contains([]string{"CH", "IT", "LI", "SI"}, country)
}

// countryOf says in which country a point is. The files end some kilometres behind
// the border of their region. There, it is the neighbour that is closest.
func countryOf(regions []*region, p point) string {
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
