// Command stops picks the places where trucks and vans can stop out of raw map
// files: rest areas, services, parking for trucks and fuel stations. It writes
// server/internal/stops/stops.csv. Run it by hand when the map grows, with the
// extracts that tools/mapdata downloads with KEEP_DOWNLOADS=1:
//
//	go run ./cmd/stops -date "December 2026" ../data/osm/*.osm.pbf >internal/stops/stops.csv
package main

import (
	"bufio"
	"encoding/csv"
	"flag"
	"fmt"
	"log"
	"maps"
	"os"
	"slices"
	"strconv"
	"sync"
)

func main() {
	date := flag.String("date", "", "month of the extracts, for the head of the file")
	flag.Parse()
	if *date == "" || flag.NArg() == 0 {
		flag.Usage()
		os.Exit(2)
	}
	found, towns, regions, err := search(flag.Args())
	if err != nil {
		log.Fatal(err)
	}
	list := choose(found, towns)
	var wg sync.WaitGroup
	for i := range list {
		wg.Go(func() { list[i].country = countryOf(regions, point{list[i].lat, list[i].lon}) })
	}
	wg.Wait()
	list = slices.DeleteFunc(list, func(s stop) bool { return isBehindTheMap(s.country) })
	out := bufio.NewWriter(os.Stdout)
	fmt.Fprintf(out, head, *date)
	w := csv.NewWriter(out)
	w.Write([]string{"id", "kind", "trucks", "fuel", "name", "near", "country", "lon", "lat"})
	count := map[string]int{}
	for _, s := range list {
		w.Write([]string{s.id, s.kind, yesNo(s.trucks), yesNo(s.fuel), s.name, s.near, s.country, strconv.FormatFloat(s.lon, 'f', 5, 64), strconv.FormatFloat(s.lat, 'f', 5, 64)})
		count[s.kind]++
		count[s.country]++
		if s.trucks {
			count["for trucks"]++
		}
	}
	w.Flush()
	if err := out.Flush(); err != nil {
		log.Fatal(err)
	}
	log.Printf("%d stops: %v", len(list), count)
}

const head = `# Where trucks and vans can stop: services, rest areas, parking for trucks and
# fuel stations. Made by server/cmd/stops, so do not change it by hand.
#
# Contains information from OpenStreetMap, © OpenStreetMap contributors, made
# available under the Open Database License (ODbL) 1.0, see
# https://www.openstreetmap.org/copyright. This file is a database derived from
# it and is offered under the same licence. Keep it apart from the game rules.
#
# Source: Geofabrik extracts of %s. Names are those of places, not of companies.
# An id is that of the node or way in OpenStreetMap.
`

func yesNo(b bool) string {
	if b {
		return "yes"
	}
	return "no"
}

// search reads all files three times: first the tags, then the ways that make the
// borders, and then where the nodes of all ways are that it has found.
func search(files []string) (found []stop, towns []town, regions []*region, err error) {
	var mu sync.Mutex
	regionOfID := map[int64]*region{} // several files have the same one
	corners := map[int64]*point{}     // of areas and borders
	var areas [][]int64
	var areaOf []int // index of the stop
	for _, file := range files {
		if err := readFile(file, func(b block) {
			b.nodes(func(n node) {
				if n.tags == nil {
					return
				}
				s, isStop := stopOf(n.tags)
				isTown := n.tags["name"] != "" && (n.tags["place"] == "city" || n.tags["place"] == "town" || n.tags["place"] == "village")
				if !isStop && !isTown {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				if isTown {
					towns = append(towns, town{n.tags["name"], n.lat, n.lon})
				}
				if isStop {
					s.id, s.lat, s.lon = fmt.Sprintf("n%d", n.id), n.lat, n.lon
					found = append(found, s)
				}
			})
			b.ways(func(w way) {
				s, isStop := stopOf(w.tags)
				if !isStop || len(w.nodes) == 0 {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				s.id = fmt.Sprintf("w%d", w.id)
				areas, areaOf = append(areas, w.nodes), append(areaOf, len(found))
				found = append(found, s)
				for _, id := range w.nodes {
					corners[id] = new(point{})
				}
			})
			b.relations(func(r relation) {
				if region, ok := regionOf(r); ok {
					mu.Lock()
					defer mu.Unlock()
					if regionOfID[r.id] == nil {
						regionOfID[r.id] = &region
					}
				}
			})
		}); err != nil {
			return nil, nil, nil, err
		}
	}
	borders := map[int64][]int64{} // nodes of each way
	for _, r := range regionOfID {
		for _, id := range r.ways {
			borders[id] = nil
		}
	}
	for _, file := range files {
		if err := readFile(file, func(b block) {
			b.ways(func(w way) {
				mu.Lock()
				defer mu.Unlock()
				if _, isBorder := borders[w.id]; !isBorder {
					return
				}
				borders[w.id] = w.nodes
				for _, id := range w.nodes {
					if corners[id] == nil {
						corners[id] = new(point{})
					}
				}
			})
		}); err != nil {
			return nil, nil, nil, err
		}
	}
	for _, file := range files {
		if err := readFile(file, func(b block) {
			b.nodes(func(n node) {
				// The map itself does not change any more, and a file has each node only
				// once. So this needs no lock.
				if at := corners[n.id]; at != nil {
					*at = point{n.lat, n.lon}
				}
			})
		}); err != nil {
			return nil, nil, nil, err
		}
	}
	for i, nodes := range areas {
		s, n := &found[areaOf[i]], 0.0
		for _, id := range nodes {
			if at := corners[id]; at.lat != 0 {
				s.lat, s.lon, n = s.lat+at.lat, s.lon+at.lon, n+1
			}
		}
		if n > 0 {
			s.lat, s.lon = s.lat/n, s.lon/n
		}
	}
	for _, id := range slices.Sorted(maps.Keys(regionOfID)) {
		r := regionOfID[id]
		r.draw(borders, corners)
		regions = append(regions, r)
	}
	return found, towns, regions, nil
}
