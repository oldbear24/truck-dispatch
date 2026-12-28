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
	"os"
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
	found, towns, err := search(flag.Args())
	if err != nil {
		log.Fatal(err)
	}
	list := choose(found, towns)
	out := bufio.NewWriter(os.Stdout)
	fmt.Fprintf(out, head, *date)
	w := csv.NewWriter(out)
	w.Write([]string{"id", "kind", "trucks", "fuel", "name", "near", "lon", "lat"})
	count := map[string]int{}
	for _, s := range list {
		w.Write([]string{s.id, s.kind, yesNo(s.trucks), yesNo(s.fuel), s.name, s.near, strconv.FormatFloat(s.lon, 'f', 5, 64), strconv.FormatFloat(s.lat, 'f', 5, 64)})
		count[s.kind]++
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

// search reads all files twice: first the tags, and then where the nodes of the
// ways are that it has found.
func search(files []string) (found []stop, towns []town, err error) {
	var mu sync.Mutex
	corners := map[int64]*[2]float64{} // of areas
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
					corners[id] = new([2]float64{})
				}
			})
		}); err != nil {
			return nil, nil, err
		}
	}
	for _, file := range files {
		if err := readFile(file, func(b block) {
			b.nodes(func(n node) {
				// The map itself does not change any more, and a file has each node only
				// once. So this needs no lock.
				if at := corners[n.id]; at != nil {
					*at = [2]float64{n.lat, n.lon}
				}
			})
		}); err != nil {
			return nil, nil, err
		}
	}
	for i, nodes := range areas {
		s, n := &found[areaOf[i]], 0.0
		for _, id := range nodes {
			if at := corners[id]; at[0] != 0 {
				s.lat, s.lon, n = s.lat+at[0], s.lon+at[1], n+1
			}
		}
		if n > 0 {
			s.lat, s.lon = s.lat/n, s.lon/n
		}
	}
	return found, towns, nil
}
