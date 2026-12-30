package main

import (
	"cmp"
	"context"
	"errors"
	"maps"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	"github.com/oldbear24/truck-dispatch/server/internal/game"
	"github.com/oldbear24/truck-dispatch/server/internal/osm"
	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/sites"
)

const (
	perCity  = 30   // sites
	least    = 20   // that every city should have
	enough   = 24   // with so many in industry, nobody needs one between shops and offices
	farthest = 15.0 // km from the middle of a city
	farther  = 19.0 // the same for a small city in the mountains that has not enough of them
	apart    = 0.32 // km between two sites, and from the places of the game. The test wants 300 m.
	smallest = 0.7  // hectares of an area for work
	beside   = 0.04 // km from the road to the middle of a yard
	sameArea = 1.0  // km. A road without a name is called after a street that is not farther away.

	// A truck may need this much longer than on a straight road, in km.
	detour, extra = 3.0, 15.0
)

type finder struct {
	land   *land
	router interface {
		Route(ctx context.Context, from, to routing.LonLat, class string) (routing.Route, error)
	}
}

// candidate is a point on a road, with an area for work beside it.
type candidate struct {
	at       osm.Point
	streets  []string // the own one, or the nearest ones for a road without a name
	hectares float64
	isTrade  bool
}

func lonLat(p osm.Point) routing.LonLat { return routing.LonLat{Lon: p.Lon, Lat: p.Lat} }

// candidates are all points around a city where a yard could be, those in large areas
// first.
func (f *finder) candidates(middle osm.Point, farthest float64) (list []candidate) {
	var works, others []area
	within := func(a area) bool {
		return middle.Lat > a.low.Lat-farthest/degree && middle.Lat < a.high.Lat+farthest/degree && math.Min(math.Abs(a.low.Lon-middle.Lon), math.Abs(a.high.Lon-middle.Lon))*70 < farthest+5
	}
	for _, a := range f.land.works {
		if a.hectares >= smallest && within(a) {
			works = append(works, a)
		}
	}
	for _, a := range f.land.others {
		if within(a) {
			others = append(others, a)
		}
	}
	var named []road
	for _, r := range f.land.roads {
		if r.name != "" && !isCompany.MatchString(r.name) && distance(r.points[0], middle) < farthest+2 {
			named = append(named, r)
		}
	}
	for _, r := range f.land.roads {
		if isCompany.MatchString(r.name) || distance(r.points[0], middle) > farthest+1 {
			continue
		}
		// The middle of the longest straight piece. There is most room beside it.
		longest, at := 0.03, osm.Point{}
		var sides [2]osm.Point
		for i := 1; i < len(r.points); i++ {
			a, b := r.points[i-1], r.points[i]
			if d := distance(a, b); d > longest {
				longest, at = d, osm.Point{Lat: (a.Lat + b.Lat) / 2, Lon: (a.Lon + b.Lon) / 2}
				east := math.Cos(at.Lat * math.Pi / 180)
				north, right := (b.Lat-a.Lat)/d*beside, (b.Lon-a.Lon)*east/d*beside
				sides = [2]osm.Point{{Lat: at.Lat + right, Lon: at.Lon - north/east}, {Lat: at.Lat - right, Lon: at.Lon + north/east}}
			}
		}
		if at == (osm.Point{}) || distance(at, middle) > farthest {
			continue
		}
		// Often the area ends at the road. The yard is on one side of it, and nobody may
		// live there or on the road itself.
		isTaken := func(p osm.Point) bool { return slices.ContainsFunc(others, func(a area) bool { return a.has(p) }) }
		size, isTrade := 0.0, true
		for _, side := range sides {
			for _, a := range works {
				if (!a.isTrade && isTrade || a.isTrade == isTrade && a.hectares > size) && a.has(side) && !isTaken(side) {
					size, isTrade = a.hectares, a.isTrade
				}
			}
		}
		if size == 0 || isTaken(at) {
			continue
		}
		streets := []string{r.name}
		if r.name == "" {
			streets = nearest(named, at)
		}
		list = append(list, candidate{at, streets, size, isTrade})
	}
	slices.SortStableFunc(list, func(a, b candidate) int { return cmp.Compare(b.hectares, a.hectares) })
	return list
}

// nearest returns the names of the streets around a point, the nearest first.
func nearest(roads []road, at osm.Point) (names []string) {
	far := map[string]float64{}
	for _, r := range roads {
		for _, p := range r.points {
			if d := distance(p, at); d < sameArea {
				if was, ok := far[r.name]; !ok || d < was {
					far[r.name] = d
				}
			}
		}
	}
	return slices.SortedFunc(maps.Keys(far), func(a, b string) int { return cmp.Or(cmp.Compare(far[a], far[b]), cmp.Compare(a, b)) })
}

// steps say where a city gets its sites. The first ones are in large areas of industry
// and far apart, so that they are in all parts of it, and then more and more come between
// them. Small areas and those for trade come last, because many of them are workshops and
// offices in the middle of a city.
var steps = []struct {
	hectares, between float64 // at least
	isTrade, isLast   bool
}{
	{10, 2.5, false, false}, {10, 1.5, false, false}, {10, 1, false, false}, {10, 0.6, false, false}, {4, 1.5, false, false}, {4, 0.6, false, false}, {10, apart, false, false},
	{2, 0.6, false, true}, {4, 1, true, true}, {2, apart, true, true}, {smallest, apart, true, true},
}

// around finds the sites of a city.
func (f *finder) around(ctx context.Context, c game.StartCity) (list []sites.Site, err error) {
	if list, err = f.within(ctx, c, farthest); err == nil && len(list) < least {
		return f.within(ctx, c, farther)
	}
	return list, err
}

func (f *finder) within(ctx context.Context, c game.StartCity, km float64) (list []sites.Site, err error) {
	middle := osm.Point{Lat: c.Lat, Lon: c.Lon}
	var taken []osm.Point
	var own []sim.Place
	position := map[string]osm.Point{}
	for _, p := range places.All() {
		at := osm.Point{Lat: p.Lat, Lon: p.Lon}
		taken = append(taken, at)
		if p.City == c.ID {
			own = append(own, sim.Place{ID: p.ID, Kind: sim.PlaceKind(p.Kind)})
			position[p.ID] = at
		}
	}
	slices.SortFunc(own, func(a, b sim.Place) int { return cmp.Compare(a.ID, b.ID) }) // as in the game
	home := position[c.Sort(own)[0].ID]
	all := f.candidates(middle, km)
	names, ids, bad := map[string]bool{}, map[string]bool{}, map[osm.Point]bool{}
	var chosen []osm.Point
	for _, step := range steps {
		for _, x := range all {
			if len(list) == perCity || step.isLast && len(list) >= enough {
				return list, nil
			}
			if x.isTrade && !step.isTrade || x.hectares < step.hectares {
				continue
			}
			tooNear := func(list []osm.Point, km float64) bool {
				return slices.ContainsFunc(list, func(p osm.Point) bool { return distance(p, x.at) < km })
			}
			if bad[x.at] || tooNear(chosen, step.between) || tooNear(taken, apart) {
				continue
			}
			bad[x.at] = true // whatever comes out, nobody has to look again
			name, street := f.nameFor(x, names, step.isLast && len(list) < least)
			id := c.ID + "-" + slug(street)
			if name == "" || osm.CountryOf(f.land.countries, x.at) != c.Country {
				continue
			}
			minutes, ok, err := f.check(ctx, x.at, home)
			if err != nil {
				return nil, err
			} else if !ok {
				continue
			}
			for n := 2; ids[id]; n++ {
				id = c.ID + "-" + slug(street) + "-" + strconv.Itoa(n)
			}
			names[name], ids[id] = true, true
			chosen = append(chosen, x.at)
			list = append(list, sites.Site{ID: id, City: c.ID, Name: name, Lon: x.at.Lon, Lat: x.at.Lat, MotorwayMinutes: minutes, Country: c.Country})
		}
	}
	return list, nil
}

// nameFor returns a name that no other site of the city has, such as "Industriezeile,
// Hafenviertel", and the street in it. It is empty if there is none, or a number stands
// behind it.
func (f *finder) nameFor(x candidate, used map[string]bool, canCount bool) (name, street string) {
	part := f.partAt(x.at)
	for _, s := range x.streets {
		if name = s; part != "" && !strings.Contains(s, part) {
			name += ", " + part
		}
		if !used[name] {
			return name, s
		}
	}
	if part != "" && !used[part] {
		return part, part
	}
	for n := 2; canCount && name != ""; n++ {
		if numbered := name + " " + strconv.Itoa(n); !used[numbered] {
			return numbered, x.streets[len(x.streets)-1]
		}
	}
	return "", ""
}

// check asks for the way of a truck to the site and back, and to the next motorway.
func (f *finder) check(ctx context.Context, at, home osm.Point) (minutes int, ok bool, err error) {
	for _, way := range [][2]osm.Point{{home, at}, {at, home}} {
		found, err := f.router.Route(ctx, lonLat(way[0]), lonLat(way[1]), routing.Artic40)
		if errors.Is(err, routing.ErrNoRoute) {
			return 0, false, nil
		} else if err != nil {
			return 0, false, err
		}
		first, last := found.Points[0].LonLat, found.Points[len(found.Points)-1].LonLat
		if float64(found.Meters)/1000 > detour*distance(home, at)+extra || routing.Distance(first, lonLat(way[0])) > 60 || routing.Distance(last, lonLat(way[1])) > 60 {
			return 0, false, nil
		}
	}
	next := slices.Clone(f.land.entrances)
	slices.SortFunc(next, func(a, b osm.Point) int { return cmp.Compare(distance(a, at), distance(b, at)) })
	least := math.Inf(1)
	for _, e := range next[:min(5, len(next))] {
		found, err := f.router.Route(ctx, lonLat(at), lonLat(e), routing.Artic40)
		if errors.Is(err, routing.ErrNoRoute) {
			continue
		} else if err != nil {
			return 0, false, err
		}
		least = min(least, found.Drive.Minutes())
	}
	if math.IsInf(least, 1) {
		return 0, false, nil
	}
	return max(int(math.Round(least)), 1), true, nil
}

// partAt returns the nearest part of the city, or nothing if there is none near.
func (f *finder) partAt(p osm.Point) (name string) {
	least := 2.5
	for _, x := range f.land.parts {
		if d := distance(p, x.at); d < least && !isCompany.MatchString(x.name) {
			name, least = x.name, d
		}
	}
	return name
}

// isCompany finds streets that have the name of a company, and not that of a person.
var isCompany = regexp.MustCompile(`(?i)voest|miele|\bspaten|hofbräu|löwenbräu|siemensallee|^lg$|horsch werk|liebherrstr|cafeastr|\bbmw\b|\bmini\b|audi\b|\bvw\b|volkswagen|škoda|\bopel|amazon|\bikea\b|\bdhl\b|\bups\b|\btesla|porsche-?werk|infineon|\baldi\b|\blidl\b|kaufland|bosch-?werk|magna\b|continental|\bbasf\b|linde\b|airbus|siemens(?:werk|city)|tatra\b|synthos|sokolovsk|gmbh|\bag\b|\bs\.r\.o|sp\. z`)

var letters = strings.NewReplacer("ä", "ae", "ö", "oe", "ü", "ue", "ß", "ss", "á", "a", "č", "c", "ď", "d", "é", "e", "ě", "e", "í", "i", "ĺ", "l", "ľ", "l", "ň", "n", "ó", "o", "ô", "o", "ř", "r", "ŕ", "r", "š", "s", "ť", "t", "ú", "u", "ů", "u", "ý", "y", "ž", "z",
	"ą", "a", "ć", "c", "ę", "e", "ł", "l", "ń", "n", "ś", "s", "ź", "z", "ż", "z")

var noLetters = regexp.MustCompile(`[^a-z0-9]+`)

func slug(name string) string {
	return strings.Trim(noLetters.ReplaceAllString(letters.Replace(strings.ToLower(name)), "-"), "-")
}
