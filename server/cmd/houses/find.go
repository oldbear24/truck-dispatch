package main

import (
	"cmp"
	"math"
	"slices"
	"strconv"
	"strings"
	"sync"

	"github.com/oldbear24/truck-dispatch/server/internal/houses"
	"github.com/oldbear24/truck-dispatch/server/internal/osm"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

const (
	perSite = 2    // houses beside each place for a yard
	reach   = 8.0  // km from there
	apart   = 0.15 // km between two houses
	beside  = 0.06 // km from a house to an address that tells its street
	degree  = 111.195
)

type named struct {
	name string
	at   osm.Point
}

type maps struct {
	houses  []named // the name is that of the street, if the house itself has one
	streets map[[2]int][]named
	parts   []named
}

func distance(a, b osm.Point) float64 {
	return degree * math.Hypot((b.Lon-a.Lon)*math.Cos((a.Lat+b.Lat)/2*math.Pi/180), b.Lat-a.Lat)
}

// isHome says whether several families live in a house. A hotel or a house that is not finished has another tag.
func isHome(tags map[string]string) bool {
	return tags["building"] == "apartments" && tags["abandoned"] == "" && tags["disused"] == "" && tags["ruins"] == "" && tags["amenity"] == "" && tags["tourism"] == ""
}

// field is a square of about 100 m, to find what is near.
func field(p osm.Point) [2]int { return [2]int{int(p.Lat * 1000), int(p.Lon * 700)} }

// read finds all houses near the places for yards in some cities, and what tells their
// names. It reads all files twice: first the tags, and then where the corners are.
func read(files []string, cities []string) (*maps, error) {
	near := map[[2]int]bool{} // squares of about 1 km around each place for a yard
	coarse := func(p osm.Point) [2]int { return [2]int{int(p.Lat * 100), int(p.Lon * 70)} }
	for _, c := range cities {
		for _, s := range sites.In(c) {
			at := coarse(osm.Point{Lat: s.Lat, Lon: s.Lon})
			for y := -9; y <= 9; y++ {
				for x := -11; x <= 11; x++ {
					near[[2]int{at[0] + y, at[1] + x}] = true
				}
			}
		}
	}
	type raw struct {
		id     int64
		street string
		nodes  []int64
	}
	var mu sync.Mutex
	m := &maps{streets: map[[2]int][]named{}}
	var ways []raw
	seen := map[int64]bool{}
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Nodes(func(n osm.Node) {
				at, street := osm.Point{Lat: n.Lat, Lon: n.Lon}, n.Tags["addr:street"]
				isPart := n.Tags["name"] != "" && slices.Contains([]string{"suburb", "quarter", "neighbourhood", "village", "town"}, n.Tags["place"])
				if street == "" && !isPart || !near[coarse(at)] {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				if isPart {
					m.parts = append(m.parts, named{n.Tags["name"], at})
				} else {
					m.streets[field(at)] = append(m.streets[field(at)], named{street, at})
				}
			})
			b.Ways(func(w osm.Way) {
				if !isHome(w.Tags) || len(w.Nodes) < 4 {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				if !seen[w.ID] { // on a border, two files have the same way
					seen[w.ID] = true
					ways = append(ways, raw{w.ID, w.Tags["addr:street"], w.Nodes})
				}
			})
		}); err != nil {
			return nil, err
		}
	}
	corners := map[int64]osm.Point{}
	for _, w := range ways {
		for _, id := range w.nodes {
			corners[id] = osm.Point{}
		}
	}
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Nodes(func(n osm.Node) {
				mu.Lock()
				defer mu.Unlock()
				if _, ok := corners[n.ID]; ok {
					corners[n.ID] = osm.Point{Lat: n.Lat, Lon: n.Lon}
				}
			})
		}); err != nil {
			return nil, err
		}
	}
	slices.SortFunc(ways, func(a, b raw) int { return cmp.Compare(a.id, b.id) }) // the files come from several processors at once
	for _, w := range ways {
		low, high := corners[w.nodes[0]], corners[w.nodes[0]]
		for _, id := range w.nodes {
			p := corners[id]
			low = osm.Point{Lat: min(low.Lat, p.Lat), Lon: min(low.Lon, p.Lon)}
			high = osm.Point{Lat: max(high.Lat, p.Lat), Lon: max(high.Lon, p.Lon)}
		}
		at := osm.Point{Lat: (low.Lat + high.Lat) / 2, Lon: (low.Lon + high.Lon) / 2}
		if low.Lat == 0 || !near[coarse(at)] || distance(low, high) > 0.2 {
			continue
		}
		m.houses = append(m.houses, named{w.street, at})
	}
	slices.SortFunc(m.parts, func(a, b named) int { return cmp.Or(cmp.Compare(a.at.Lat, b.at.Lat), cmp.Compare(a.at.Lon, b.at.Lon)) })
	return m, nil
}

// choose returns the houses of a city: the nearest ones to each place for a yard, and not
// two of them next to each other.
func (m *maps) choose(city string) (list []houses.House) {
	ids, names := map[string]bool{}, map[string]bool{}
	var taken []osm.Point
	for range perSite {
		for _, s := range sites.In(city) {
			from := osm.Point{Lat: s.Lat, Lon: s.Lon}
			var best named
			least := reach
			for _, h := range m.houses {
				d := distance(from, h.at)
				if d >= least || slices.ContainsFunc(taken, func(p osm.Point) bool { return distance(p, h.at) < apart }) {
					continue
				}
				if h.name = m.streetOf(h); h.name == "" || osm.IsCompany(h.name) || names[m.nameOf(h)] {
					continue
				}
				best, least = h, d
			}
			if best.name == "" {
				continue
			}
			taken = append(taken, best.at)
			name := m.nameOf(best)
			id := city + "-" + osm.Slug(best.name)
			for n := 2; ids[id]; n++ {
				id = city + "-" + osm.Slug(best.name) + "-" + strconv.Itoa(n)
			}
			ids[id], names[name] = true, true
			list = append(list, houses.House{ID: id, City: city, Name: name, Lon: best.at.Lon, Lat: best.at.Lat})
		}
	}
	return list
}

// streetOf returns the street of a house: its own, or that of the next address. In some
// countries the addresses are points of their own.
func (m *maps) streetOf(h named) string {
	if h.name != "" {
		return h.name
	}
	name, least := "", beside
	at := field(h.at)
	for y := at[0] - 1; y <= at[0]+1; y++ {
		for x := at[1] - 1; x <= at[1]+1; x++ {
			for _, a := range m.streets[[2]int{y, x}] {
				if d := distance(a.at, h.at); d < least || d == least && a.name < name {
					name, least = a.name, d
				}
			}
		}
	}
	return name
}

// nameOf adds the part of the city, such as "Dlouhá, Židenice".
func (m *maps) nameOf(h named) string {
	part, least := "", 2.5
	for _, p := range m.parts {
		if d := distance(p.at, h.at); d < least && !osm.IsCompany(p.name) {
			part, least = p.name, d
		}
	}
	if part == "" || strings.Contains(h.name, part) {
		return h.name
	}
	return h.name + ", " + part
}
