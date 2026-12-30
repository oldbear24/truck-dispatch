package main

import (
	"math"
	"slices"
	"sync"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/osm"
)

// land is what the maps say about the cities and what is around them.
type land struct {
	works     []area // where people work: industry and trade
	others    []area // where no yard can be: homes, water and railways
	roads     []road
	entrances []osm.Point // of motorways
	parts     []part
	countries []*osm.Region
}

type area struct {
	edges     [][2]osm.Point
	low, high osm.Point
	hectares  float64
	isTrade   bool // shops and offices, and not industry
}

type road struct {
	id     int64
	name   string
	points []osm.Point
}

// part is a part of a city, or a village.
type part struct {
	name string
	at   osm.Point
}

const degree = 111.195 // km

func distance(a, b osm.Point) float64 {
	return degree * math.Hypot((b.Lon-a.Lon)*math.Cos((a.Lat+b.Lat)/2*math.Pi/180), b.Lat-a.Lat)
}

func (a area) has(p osm.Point) (is bool) {
	if p.Lat < a.low.Lat || p.Lat > a.high.Lat || p.Lon < a.low.Lon || p.Lon > a.high.Lon {
		return false
	}
	for _, e := range a.edges { // a line to the north crosses the border an odd number of times
		if (e[0].Lon > p.Lon) != (e[1].Lon > p.Lon) && p.Lat < e[0].Lat+(p.Lon-e[0].Lon)/(e[1].Lon-e[0].Lon)*(e[1].Lat-e[0].Lat) {
			is = !is
		}
	}
	return is
}

// kindOf says what an area on the map is for a yard.
func kindOf(tags map[string]string) (isWork, isOther bool) {
	switch tags["landuse"] {
	case "industrial", "commercial":
		// Some of these are no place for trucks of others.
		return tags["industrial"] != "refinery" && tags["industrial"] != "wellsite" && tags["industrial"] != "mine" && tags["plant:source"] == "" && tags["power"] == "", false
	case "residential", "railway", "basin", "reservoir", "military", "cemetery", "allotments", "quarry", "landfill":
		return false, true
	}
	return false, tags["natural"] == "water" || tags["waterway"] == "riverbank" || tags["waterway"] == "dock" || tags["leisure"] == "park" || tags["amenity"] == "hospital"
}

// roadOf says whether a truck may stand at a road, and whether it is a public one.
func isYardRoad(tags map[string]string) bool {
	if !slices.Contains([]string{"residential", "unclassified", "tertiary", "secondary"}, tags["highway"]) {
		return false
	}
	for _, key := range []string{"access", "vehicle", "motor_vehicle", "hgv", "goods"} {
		if slices.Contains([]string{"private", "no", "customers", "permit", "delivery", "destination", "agricultural", "forestry"}, tags[key]) {
			return false
		}
	}
	is := func(key string) bool { return tags[key] != "" && tags[key] != "no" }
	return !is("bridge") && !is("tunnel") && tags["maxweight"] == "" && tags["area"] != "yes"
}

func isMotorway(tags map[string]string) bool {
	return tags["highway"] == "motorway" || tags["highway"] == "trunk" && tags["motorroad"] == "yes"
}

// read finds everything that the search needs, within reach of some cities. It reads
// all files twice: first the tags, and then where the nodes are that it has found.
func read(files []string, cities []game.StartCity) (*land, error) {
	type shape struct {
		isWork, isTrade bool
		ways            []int64 // for a relation
		nodes           []int64 // for a single way
	}
	var mu sync.Mutex
	var shapes []shape
	type rawRoad struct {
		id    int64
		name  string
		nodes []int64
	}
	var roads []rawRoad
	var links [][]int64
	motorway := map[int64]bool{} // nodes
	ordinary := map[int64]bool{} // nodes of other roads for cars, only those at an end of a way or a link
	rings := map[int64][]int64{} // nodes of the ways of relations
	regions := map[int64]*osm.Region{}
	seen := map[int64]bool{}
	var parts []part
	for _, file := range files {
		// Relations come last in a file, so their ways need another look.
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Relations(func(r osm.Relation) {
				region, isRegion := osm.RegionOf(r)
				isWork, isOther := kindOf(r.Tags)
				mu.Lock()
				defer mu.Unlock()
				if isRegion && regions[r.ID] == nil {
					regions[r.ID] = &region
					for _, id := range r.Ways {
						rings[id] = nil
					}
				}
				if (isWork || isOther) && r.Tags["type"] == "multipolygon" && !seen[-r.ID] {
					seen[-r.ID] = true
					shapes = append(shapes, shape{isWork: isWork, isTrade: r.Tags["landuse"] == "commercial", ways: r.Ways})
					for _, id := range r.Ways {
						rings[id] = nil
					}
				}
			})
			b.Nodes(func(n osm.Node) {
				if n.Tags["name"] == "" || !slices.Contains([]string{"suburb", "quarter", "neighbourhood", "village", "town"}, n.Tags["place"]) || !isNear(cities, osm.Point{Lat: n.Lat, Lon: n.Lon}, farther+5) {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				parts = append(parts, part{n.Tags["name"], osm.Point{Lat: n.Lat, Lon: n.Lon}})
			})
		}); err != nil {
			return nil, err
		}
	}
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Ways(func(w osm.Way) {
				isWork, isOther := kindOf(w.Tags)
				highway := w.Tags["highway"]
				mu.Lock()
				defer mu.Unlock()
				if _, ok := rings[w.ID]; ok {
					rings[w.ID] = w.Nodes
				}
				if seen[w.ID] || len(w.Nodes) < 2 { // on a border, two files have the same way
					return
				}
				switch {
				case (isWork || isOther) && w.Nodes[0] == w.Nodes[len(w.Nodes)-1]:
					shapes = append(shapes, shape{isWork: isWork, isTrade: w.Tags["landuse"] == "commercial", nodes: w.Nodes})
				case isMotorway(w.Tags):
					for _, id := range w.Nodes {
						motorway[id] = true
					}
				case highway == "motorway_link" || highway == "trunk_link":
					nodes := w.Nodes
					if w.Tags["oneway"] == "-1" {
						nodes = slices.Clone(nodes)
						slices.Reverse(nodes)
					}
					links = append(links, nodes)
				case isYardRoad(w.Tags):
					roads = append(roads, rawRoad{w.ID, w.Tags["name"], w.Nodes})
					fallthrough
				case slices.Contains([]string{"trunk", "primary", "secondary", "tertiary", "unclassified", "residential", "primary_link", "secondary_link", "tertiary_link"}, highway):
					for _, id := range w.Nodes {
						ordinary[id] = true
					}
				default:
					return
				}
				seen[w.ID] = true
			})
		}); err != nil {
			return nil, err
		}
	}
	// A way up to a motorway begins at an ordinary road and leads there over one link or
	// more.
	leads := map[int64]bool{}
	for changed := true; changed; {
		changed = false
		for _, l := range links {
			last := l[len(l)-1]
			if (motorway[last] || leads[last]) && !leads[l[0]] {
				for _, id := range l {
					leads[id] = true
				}
				changed = true
			}
		}
	}
	entrances := map[int64]bool{}
	for _, l := range links {
		if leads[l[0]] && ordinary[l[0]] {
			entrances[l[0]] = true
		}
	}
	clear(ordinary)
	clear(motorway)

	places := map[int64]*osm.Point{}
	want := func(ids []int64) {
		for _, id := range ids {
			if places[id] == nil {
				places[id] = new(osm.Point{})
			}
		}
	}
	for _, s := range shapes {
		want(s.nodes)
	}
	for _, nodes := range rings {
		want(nodes)
	}
	for _, r := range roads {
		want(r.nodes)
	}
	for id := range entrances {
		want([]int64{id})
	}
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Nodes(func(n osm.Node) {
				if at := places[n.ID]; at != nil { // the map itself does not change any more
					*at = osm.Point{Lat: n.Lat, Lon: n.Lon}
				}
			})
		}); err != nil {
			return nil, err
		}
	}

	l := &land{parts: parts}
	for _, r := range regions {
		r.Draw(rings, places)
		l.countries = append(l.countries, r)
	}
	for _, s := range shapes {
		a := area{isTrade: s.isTrade}
		if a.add(s.nodes, places); s.nodes == nil {
			for _, id := range s.ways {
				a.add(rings[id], places)
			}
		}
		if len(a.edges) < 3 || !isNear(cities, a.low, farther+5) && !isNear(cities, a.high, farther+5) {
			continue
		}
		if a.measure(); s.isWork {
			l.works = append(l.works, a)
		} else {
			l.others = append(l.others, a)
		}
	}
	for _, r := range roads {
		var points []osm.Point
		for _, id := range r.nodes {
			points = append(points, *places[id])
		}
		if isNear(cities, points[0], farther+1) {
			l.roads = append(l.roads, road{r.id, r.name, points})
		}
	}
	for id := range entrances {
		l.entrances = append(l.entrances, *places[id])
	}
	slices.SortFunc(l.roads, func(a, b road) int { return int(a.id - b.id) }) // the files come from several processors at once
	return l, nil
}

func (a *area) add(nodes []int64, places map[int64]*osm.Point) {
	for i, id := range nodes {
		p := *places[id]
		if p == (osm.Point{}) {
			continue
		}
		if len(a.edges) == 0 && i <= 1 {
			a.low, a.high = p, p
		}
		a.low = osm.Point{Lat: min(a.low.Lat, p.Lat), Lon: min(a.low.Lon, p.Lon)}
		a.high = osm.Point{Lat: max(a.high.Lat, p.Lat), Lon: max(a.high.Lon, p.Lon)}
		if i > 0 && *places[nodes[i-1]] != (osm.Point{}) {
			a.edges = append(a.edges, [2]osm.Point{*places[nodes[i-1]], p})
		}
	}
}

// measure estimates the size of an area. With a hole in it, that is a little too large.
func (a *area) measure() {
	east := math.Cos(a.low.Lat * math.Pi / 180)
	sum := 0.0
	for _, e := range a.edges {
		sum += (e[0].Lon-a.low.Lon)*(e[1].Lat-a.low.Lat) - (e[1].Lon-a.low.Lon)*(e[0].Lat-a.low.Lat)
	}
	a.hectares = math.Abs(sum) / 2 * east * degree * degree * 100
}

func isNear(cities []game.StartCity, p osm.Point, km float64) bool {
	for _, c := range cities {
		if math.Abs(p.Lat-c.Lat)*degree < km && distance(p, osm.Point{Lat: c.Lat, Lon: c.Lon}) < km {
			return true
		}
	}
	return false
}
