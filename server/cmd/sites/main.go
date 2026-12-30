// Command sites picks real places for the yards of companies out of raw map files:
// points on public roads in industrial and commercial areas around each city, which a
// 40 t truck can reach. It writes server/internal/sites/sites.csv. Cities that are in
// that file already keep their sites, because yards stand there, so it only adds those
// of new cities. Run it by hand when the map grows, with the extracts that
// tools/mapdata downloads with KEEP_DOWNLOADS=1 and with a route planner for the new
// map:
//
//	go run ./cmd/sites -date "December 2026" -routes http://localhost:8002 ../data/osm/*.osm.pbf
package main

import (
	"bytes"
	"context"
	"encoding/csv"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"slices"
	"strconv"
	"sync"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

func main() {
	date := flag.String("date", "", "month of the extracts, for the head of the file")
	out := flag.String("out", "internal/sites/sites.csv", "the list, which stays as it is for cities that it has already")
	planner := flag.String("routes", "http://localhost:8002", "address of a route planner with the same map")
	atOnce := flag.Int("at-once", 2, "how many cities to work on at the same time")
	flag.Parse()
	if *date == "" || flag.NArg() == 0 {
		flag.Usage()
		os.Exit(2)
	}
	old, err := os.ReadFile(*out)
	if err != nil && !os.IsNotExist(err) {
		log.Fatal(err)
	}
	var list []sites.Site
	if len(old) > 0 {
		if list, err = sites.Parse(string(old)); err != nil {
			log.Fatal(err)
		}
	}
	has := map[string]bool{}
	for _, s := range list {
		has[s.City] = true
	}
	var cities []game.StartCity
	for _, c := range game.StartCities {
		if !has[c.ID] {
			cities = append(cities, c)
		}
	}
	if len(cities) == 0 {
		log.Print("every city has sites already")
		return
	}
	land, err := read(flag.Args(), cities)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("read %d areas for work, %d roads and %d entrances of motorways", len(land.works), len(land.roads), len(land.entrances))

	ask := &finder{land: land, router: &routing.Valhalla{URL: *planner, Client: &http.Client{Timeout: time.Minute}}}
	found := make([][]sites.Site, len(cities))
	var wg sync.WaitGroup
	turn := make(chan struct{}, *atOnce)
	for i, c := range cities {
		wg.Go(func() {
			turn <- struct{}{}
			defer func() { <-turn }()
			var err error
			if found[i], err = ask.around(context.Background(), c); err != nil {
				log.Fatalf("%s: %v", c.Name, err)
			}
			log.Printf("%s: %d sites", c.Name, len(found[i]))
		})
	}
	wg.Wait()
	for _, f := range found {
		list = append(list, f...)
	}
	order := map[string]int{}
	for i, c := range game.StartCities {
		order[c.ID] = i
	}
	slices.SortStableFunc(list, func(a, b sites.Site) int { return order[a.City] - order[b.City] })

	var text bytes.Buffer
	fmt.Fprintf(&text, head, *date)
	w := csv.NewWriter(&text)
	w.Write([]string{"id", "city", "name", "lon", "lat", "motorway_minutes", "country"})
	for _, s := range list {
		w.Write([]string{s.ID, s.City, s.Name, strconv.FormatFloat(s.Lon, 'f', 5, 64), strconv.FormatFloat(s.Lat, 'f', 5, 64), strconv.Itoa(s.MotorwayMinutes), s.Country})
	}
	w.Flush()
	if err := os.WriteFile(*out, text.Bytes(), 0o644); err != nil {
		log.Fatal(err)
	}
	log.Printf("%d sites in %d cities, %d of them new", len(list), len(game.StartCities), len(cities))
}

const head = `# Real places where companies have their yards: points on public roads in areas for
# work, which a 40 t truck can reach. Made by server/cmd/sites. A released site never
# moves, because yards stand there.
#
# Contains information from OpenStreetMap, © OpenStreetMap contributors, made
# available under the Open Database License (ODbL) 1.0, see
# https://www.openstreetmap.org/copyright. This file is a database derived from
# it and is offered under the same licence. Keep it apart from the game rules.
#
# Source: Geofabrik extracts of %s. Names are those of streets and areas, not of
# companies. The minutes are those of a truck to the next entrance of a motorway.
`
