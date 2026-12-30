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

	"github.com/oldbear24/truck-dispatch/server/internal/osm"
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
		wg.Go(func() { list[i].country = osm.CountryOf(regions, osm.Point{Lat: list[i].lat, Lon: list[i].lon}) })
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
func search(files []string) (found []stop, towns []town, regions []*osm.Region, err error) {
	var mu sync.Mutex
	regionOfID := map[int64]*osm.Region{} // several files have the same one
	corners := map[int64]*osm.Point{}     // of areas and borders
	var areas [][]int64
	var areaOf []int // index of the stop
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Nodes(func(n osm.Node) {
				if n.Tags == nil {
					return
				}
				s, isStop := stopOf(n.Tags)
				isTown := n.Tags["name"] != "" && (n.Tags["place"] == "city" || n.Tags["place"] == "town" || n.Tags["place"] == "village")
				if !isStop && !isTown {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				if isTown {
					towns = append(towns, town{n.Tags["name"], n.Lat, n.Lon})
				}
				if isStop {
					s.id, s.lat, s.lon = fmt.Sprintf("n%d", n.ID), n.Lat, n.Lon
					found = append(found, s)
				}
			})
			b.Ways(func(w osm.Way) {
				s, isStop := stopOf(w.Tags)
				if !isStop || len(w.Nodes) == 0 {
					return
				}
				mu.Lock()
				defer mu.Unlock()
				s.id = fmt.Sprintf("w%d", w.ID)
				areas, areaOf = append(areas, w.Nodes), append(areaOf, len(found))
				found = append(found, s)
				for _, id := range w.Nodes {
					corners[id] = new(osm.Point{})
				}
			})
			b.Relations(func(r osm.Relation) {
				if region, ok := osm.RegionOf(r); ok {
					mu.Lock()
					defer mu.Unlock()
					if regionOfID[r.ID] == nil {
						regionOfID[r.ID] = &region
					}
				}
			})
		}); err != nil {
			return nil, nil, nil, err
		}
	}
	borders := map[int64][]int64{} // nodes of each way
	for _, r := range regionOfID {
		for _, id := range r.Ways {
			borders[id] = nil
		}
	}
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Ways(func(w osm.Way) {
				mu.Lock()
				defer mu.Unlock()
				if _, isBorder := borders[w.ID]; !isBorder {
					return
				}
				borders[w.ID] = w.Nodes
				for _, id := range w.Nodes {
					if corners[id] == nil {
						corners[id] = new(osm.Point{})
					}
				}
			})
		}); err != nil {
			return nil, nil, nil, err
		}
	}
	for _, file := range files {
		if err := osm.ReadFile(file, func(b osm.Block) {
			b.Nodes(func(n osm.Node) {
				// The map itself does not change any more, and a file has each node only
				// once. So this needs no lock.
				if at := corners[n.ID]; at != nil {
					*at = osm.Point{Lat: n.Lat, Lon: n.Lon}
				}
			})
		}); err != nil {
			return nil, nil, nil, err
		}
	}
	for i, nodes := range areas {
		s, n := &found[areaOf[i]], 0.0
		for _, id := range nodes {
			if at := corners[id]; at.Lat != 0 {
				s.lat, s.lon, n = s.lat+at.Lat, s.lon+at.Lon, n+1
			}
		}
		if n > 0 {
			s.lat, s.lon = s.lat/n, s.lon/n
		}
	}
	for _, id := range slices.Sorted(maps.Keys(regionOfID)) {
		r := regionOfID[id]
		r.Draw(borders, corners)
		regions = append(regions, r)
	}
	return found, towns, regions, nil
}
