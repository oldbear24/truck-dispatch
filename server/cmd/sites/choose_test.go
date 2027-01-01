package main

import (
	"context"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/osm"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

// straight is a route planner whose roads are straight. Nothing leads to an island.
type straight struct{ island osm.Point }

func (s straight) Route(_ context.Context, from, to routing.LonLat, _ string) (routing.Route, error) {
	if routing.Distance(lonLat(s.island), from) < 1 || routing.Distance(lonLat(s.island), to) < 1 {
		return routing.Route{}, routing.ErrNoRoute
	}
	m := routing.Distance(from, to)
	return routing.Route{Meters: int64(m), Drive: time.Duration(m/1000) * time.Minute, Points: []routing.Point{{LonLat: from}, {LonLat: to}}}, nil
}

func square(low, high osm.Point) area {
	a := area{low: low, high: high}
	corners := []osm.Point{low, {Lat: low.Lat, Lon: high.Lon}, high, {Lat: high.Lat, Lon: low.Lon}, low}
	for i := 1; i < len(corners); i++ {
		a.edges = append(a.edges, [2]osm.Point{corners[i-1], corners[i]})
	}
	a.measure()
	return a
}

// Around Prague there is one large area for work with six roads from west to east, and
// homes in the middle of it.
func TestSitesAreBesideRoadsInAreasForWork(t *testing.T) {
	prague := game.StartCities[0]
	at := func(north, east float64) osm.Point {
		return osm.Point{Lat: prague.Lat + north, Lon: prague.Lon + 0.05 + east}
	}
	country := &osm.Region{Ways: []int64{1}}
	*country, _ = osm.RegionOf(osm.Relation{Tags: map[string]string{"boundary": "administrative", "ISO3166-1": "CZ"}, Ways: []int64{1}})
	corners := map[int64]*osm.Point{1: {Lat: 48, Lon: 12}, 2: {Lat: 48, Lon: 18}, 3: {Lat: 51, Lon: 18}, 4: {Lat: 51, Lon: 12}}
	country.Draw(map[int64][]int64{1: {1, 2, 3, 4, 1}}, corners)
	l := &land{works: []area{square(at(0, 0), at(0.06, 0.02))}, others: []area{square(at(0.019, 0), at(0.021, 0.02))},
		entrances: []osm.Point{at(0, 0.1)}, parts: []part{{"Nové Dílo", at(0.03, 0.01)}}, countries: []*osm.Region{country}}
	for i, name := range []string{"První", "Druhá", "BMW", "Čtvrtá", "", "Šestá"} {
		north := 0.01 * float64(i)
		l.roads = append(l.roads, road{int64(i), name, []osm.Point{at(north+0.0005, 0.002), at(north+0.0005, 0.018)}})
	}
	l.roads = append(l.roads, road{9, "Obytná", []osm.Point{at(0.02, 0.002), at(0.02, 0.018)}}, road{10, "Za vsí", []osm.Point{at(0.1, 0), at(0.1, 0.01)}},
		road{11, "U šestky", []osm.Point{at(0.0402, 0.015), at(0.0404, 0.0155)}})
	f := &finder{l, straight{island: at(0.0505, 0.01)}}
	list, err := f.around(t.Context(), prague)
	if err != nil {
		t.Fatal(err)
	}
	names := map[string]int{}
	for _, s := range list {
		names[s.Name] = s.MotorwayMinutes
		if s.City != "prague" || s.Country != "CZ" {
			t.Errorf("site = %+v", s)
		}
	}
	// Not the one of a company, nor the one that no truck reaches, nor where people live.
	// The road without a name is called after the street next to it, and that one after
	// the part of the city, which is too far away from the first road.
	if len(names) != 5 || names["První"] == 0 || names["Druhá, Nové Dílo"] == 0 || names["Čtvrtá, Nové Dílo"] == 0 || names["U šestky, Nové Dílo"] == 0 || names["Nové Dílo"] == 0 {
		t.Errorf("sites = %+v", list)
	}
}

func TestSlug(t *testing.T) {
	for name, want := range map[string]string{"Průmyslová": "prumyslova", "An der Lände 3": "an-der-laende-3", "Żwirki i Wigury": "zwirki-i-wigury", "Großer Weg": "grosser-weg"} {
		if got := osm.Slug(name); got != want {
			t.Errorf("%s becomes %s, want %s", name, got, want)
		}
	}
}

func TestWhereAYardCanBe(t *testing.T) {
	for _, tc := range []struct {
		tags            map[string]string
		isWork, isOther bool
	}{
		{map[string]string{"landuse": "industrial"}, true, false},
		{map[string]string{"landuse": "industrial", "industrial": "refinery"}, false, false},
		{map[string]string{"landuse": "commercial"}, true, false},
		{map[string]string{"landuse": "residential"}, false, true},
		{map[string]string{"landuse": "railway"}, false, true},
		{map[string]string{"natural": "water"}, false, true},
		{map[string]string{"landuse": "farmland"}, false, false},
	} {
		if isWork, isOther := kindOf(tc.tags); isWork != tc.isWork || isOther != tc.isOther {
			t.Errorf("%v: %v and %v", tc.tags, isWork, isOther)
		}
	}
	for _, tc := range []struct {
		tags map[string]string
		want bool
	}{
		{map[string]string{"highway": "unclassified"}, true},
		{map[string]string{"highway": "service"}, false},
		{map[string]string{"highway": "residential", "access": "private"}, false},
		{map[string]string{"highway": "tertiary", "bridge": "yes"}, false},
		{map[string]string{"highway": "tertiary", "hgv": "no"}, false},
		{map[string]string{"highway": "tertiary", "bridge": "no"}, true},
	} {
		if got := isYardRoad(tc.tags); got != tc.want {
			t.Errorf("%v: %v", tc.tags, got)
		}
	}
}
