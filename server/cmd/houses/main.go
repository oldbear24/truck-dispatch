// Command houses picks real houses for the homes of the players out of raw map files:
// houses for several families, near the places where yards can be. It writes
// server/internal/houses/houses.csv. Cities that are in that file already keep their
// houses, because players live there, so it only adds those of new cities. Run it by
// hand when the map grows, after the command sites:
//
//	go run ./cmd/houses -date "December 2026" ../data/osm/*.osm.pbf
package main

import (
	"bytes"
	"encoding/csv"
	"flag"
	"fmt"
	"log"
	"os"
	"slices"
	"strconv"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/houses"
)

func main() {
	date := flag.String("date", "", "month of the extracts, for the head of the file")
	out := flag.String("out", "internal/houses/houses.csv", "the list, which stays as it is for cities that it has already")
	flag.Parse()
	if *date == "" || flag.NArg() == 0 {
		flag.Usage()
		os.Exit(2)
	}
	old, err := os.ReadFile(*out)
	if err != nil && !os.IsNotExist(err) {
		log.Fatal(err)
	}
	var list []houses.House
	if len(old) > 0 {
		if list, err = houses.Parse(string(old)); err != nil {
			log.Fatal(err)
		}
	}
	var cities []string
	for _, c := range game.StartCities {
		if !slices.ContainsFunc(list, func(h houses.House) bool { return h.City == c.ID }) {
			cities = append(cities, c.ID)
		}
	}
	if len(cities) == 0 {
		log.Print("every city has houses already")
		return
	}
	m, err := read(flag.Args(), cities)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("read %d houses, %d addresses and %d parts of cities", len(m.houses), len(m.streets), len(m.parts))
	for _, c := range cities {
		found := m.choose(c)
		log.Printf("%s: %d houses", c, len(found))
		list = append(list, found...)
	}
	order := map[string]int{}
	for i, c := range game.StartCities {
		order[c.ID] = i
	}
	slices.SortStableFunc(list, func(a, b houses.House) int { return order[a.City] - order[b.City] })

	var text bytes.Buffer
	fmt.Fprintf(&text, head, *date)
	w := csv.NewWriter(&text)
	w.Write([]string{"id", "city", "name", "lon", "lat"})
	for _, h := range list {
		w.Write([]string{h.ID, h.City, h.Name, strconv.FormatFloat(h.Lon, 'f', 5, 64), strconv.FormatFloat(h.Lat, 'f', 5, 64)})
	}
	w.Flush()
	if err := os.WriteFile(*out, text.Bytes(), 0o644); err != nil {
		log.Fatal(err)
	}
	log.Printf("%d houses, in %d new cities", len(list), len(cities))
}

const head = `# Real houses for the homes of the players. Each one is for several families, and near a
# place where a yard can be. They have a street and no number, because real people live
# there. Made by server/cmd/houses. A released house never changes, because players live
# in it.
#
# Contains information from OpenStreetMap, © OpenStreetMap contributors, made
# available under the Open Database License (ODbL) 1.0, see
# https://www.openstreetmap.org/copyright. This file is a database derived from
# it and is offered under the same licence. Keep it apart from the game rules.
#
# Source: Geofabrik extracts of %s.
`
