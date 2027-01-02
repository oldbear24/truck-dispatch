package game

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"log/slog"
	"math"
	"slices"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"golang.org/x/text/collate"
	"golang.org/x/text/language"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// When the map gets a new part, some roads between the older cities become
// shorter, because they can lead through it. An existing world gets those, too.
// It never changes a road that it has: the better one is a new row, and only new
// offers, trips and bookings use it. Whatever has the old road keeps it.

// growth is one time when the map became larger.
type growth struct {
	// id is stored in closed_region, for a world in which this part is still closed.
	id string
	// cities are those that open with it.
	cities []string
	// inside are two places of the new part. Only a route planner that has this part
	// finds a road between them.
	inside [2]string
	// border is the line between the new part and the older map, with an error of at
	// most borderError. A part behind the sea has none, because no road becomes shorter through it.
	border []routing.LonLat
	// land is empty for a part that roads connect with the first map. Parts with another one lie
	// behind the sea.
	land string
}

// landOf returns the land of a city, which is empty on the mainland. Roads only connect cities of
// the same one. See town.land for the cities of a world.
func landOf(city string) string {
	for _, gr := range growths {
		if slices.Contains(gr.cities, city) {
			return gr.land
		}
	}
	return ""
}

// growths are all of them in their order. The level of a map is how many it has.
// A released one never changes, because the levels are stored with the roads.
var growths = []growth{
	{"western-poland", []string{"szczecin", "zielonagora", "wroclaw", "opole", "katowice"}, [2]string{"wroclaw-klecina", "wroclaw-muchobor"}, []routing.LonLat{ // western Poland
		{Lon: 14.23, Lat: 53.93}, {Lon: 14.44, Lat: 53.27}, {Lon: 14.35, Lat: 53.05}, {Lon: 14.15, Lat: 52.96}, {Lon: 14.12, Lat: 52.84}, {Lon: 14.38, Lat: 52.73},
		{Lon: 14.63, Lat: 52.50}, {Lon: 14.53, Lat: 52.40}, {Lon: 14.74, Lat: 52.07}, {Lon: 14.59, Lat: 51.84}, {Lon: 14.74, Lat: 51.53}, {Lon: 14.95, Lat: 51.47},
		{Lon: 15.04, Lat: 51.26}, {Lon: 14.82, Lat: 50.86}, {Lon: 14.99, Lat: 50.87}, {Lon: 14.98, Lat: 51.00}, {Lon: 15.17, Lat: 51.02}, {Lon: 15.37, Lat: 50.78},
		{Lon: 15.81, Lat: 50.76}, {Lon: 15.86, Lat: 50.67}, {Lon: 15.98, Lat: 50.69}, {Lon: 16.02, Lat: 50.60}, {Lon: 16.10, Lat: 50.66}, {Lon: 16.33, Lat: 50.66},
		{Lon: 16.44, Lat: 50.58}, {Lon: 16.20, Lat: 50.43}, {Lon: 16.36, Lat: 50.38}, {Lon: 16.69, Lat: 50.10}, {Lon: 16.84, Lat: 50.21}, {Lon: 17.02, Lat: 50.22},
		{Lon: 16.89, Lat: 50.44}, {Lon: 17.18, Lat: 50.39}, {Lon: 17.43, Lat: 50.26}, {Lon: 17.71, Lat: 50.32}, {Lon: 17.76, Lat: 50.21}, {Lon: 17.59, Lat: 50.16},
		{Lon: 17.77, Lat: 50.02}, {Lon: 17.91, Lat: 49.98}, {Lon: 18.04, Lat: 50.06}, {Lon: 18.31, Lat: 49.92}, {Lon: 18.56, Lat: 49.92}, {Lon: 18.63, Lat: 49.72},
		{Lon: 18.79, Lat: 49.68}, {Lon: 18.86, Lat: 49.52},
	}, ""},
	{"thuringia", []string{"erfurt", "jena", "gera"}, [2]string{"erfurt-vieselbach", "jena-loebstedt"}, []routing.LonLat{ // Thuringia, without its borders to parts that are not on the map
		{Lon: 9.92, Lat: 51.38}, {Lon: 10.29, Lat: 51.49}, {Lon: 10.37, Lat: 51.59}, {Lon: 10.66, Lat: 51.56}, {Lon: 10.68, Lat: 51.65}, {Lon: 10.86, Lat: 51.63},
		{Lon: 10.99, Lat: 51.42}, {Lon: 11.39, Lat: 51.38}, {Lon: 11.47, Lat: 51.30}, {Lon: 11.36, Lat: 51.22}, {Lon: 11.46, Lat: 51.19}, {Lon: 11.46, Lat: 51.11},
		{Lon: 11.65, Lat: 51.11}, {Lon: 12.21, Lat: 50.95}, {Lon: 12.35, Lat: 51.10}, {Lon: 12.48, Lat: 51.07}, {Lon: 12.65, Lat: 50.92}, {Lon: 12.24, Lat: 50.81},
		{Lon: 12.31, Lat: 50.67}, {Lon: 12.07, Lat: 50.55}, {Lon: 11.98, Lat: 50.62}, {Lon: 11.87, Lat: 50.54}, {Lon: 11.95, Lat: 50.48}, {Lon: 11.90, Lat: 50.42},
	}, ""},
	{"slovakia", []string{"bratislava", "zilina", "kosice", "banskabystrica", "poprad"}, [2]string{"kosice-saca", "kosice-valaliky"}, []routing.LonLat{ // Slovakia, with its borders to Czechia and Silesia
		{Lon: 16.95, Lat: 48.62}, {Lon: 17.20, Lat: 48.88}, {Lon: 17.36, Lat: 48.81}, {Lon: 17.46, Lat: 48.84}, {Lon: 17.53, Lat: 48.81}, {Lon: 17.78, Lat: 48.93},
		{Lon: 17.88, Lat: 48.93}, {Lon: 17.93, Lat: 49.02}, {Lon: 18.09, Lat: 49.06}, {Lon: 18.18, Lat: 49.29}, {Lon: 18.37, Lat: 49.32}, {Lon: 18.41, Lat: 49.38},
		{Lon: 18.37, Lat: 49.41}, {Lon: 18.45, Lat: 49.39}, {Lon: 18.56, Lat: 49.51}, {Lon: 18.94, Lat: 49.52}, {Lon: 18.97, Lat: 49.40}, {Lon: 19.02, Lat: 49.39},
		{Lon: 19.18, Lat: 49.41}, {Lon: 19.23, Lat: 49.51}, {Lon: 19.36, Lat: 49.54}, {Lon: 19.45, Lat: 49.61}, {Lon: 19.52, Lat: 49.57},
	}, ""},
	{"bavaria-austria", []string{"munich", "nuremberg", "regensburg", "augsburg", "wuerzburg", "passau", "vienna", "linz", "salzburg", "graz", "innsbruck", "klagenfurt"}, [2]string{"munich-riem", "salzburg-siezenheim"}, []routing.LonLat{ // Bavaria and Austria, with their borders to Thuringia, Saxony, Czechia and Slovakia
		{Lon: 10.04, Lat: 50.51}, {Lon: 10.20, Lat: 50.55}, {Lon: 10.72, Lat: 50.20}, {Lon: 10.73, Lat: 50.25}, {Lon: 10.85, Lat: 50.25}, {Lon: 10.71, Lat: 50.33},
		{Lon: 10.83, Lat: 50.39}, {Lon: 11.12, Lat: 50.37}, {Lon: 11.15, Lat: 50.29}, {Lon: 11.25, Lat: 50.27}, {Lon: 11.25, Lat: 50.48}, {Lon: 11.35, Lat: 50.52},
		{Lon: 11.43, Lat: 50.51}, {Lon: 11.52, Lat: 50.37}, {Lon: 11.93, Lat: 50.42}, {Lon: 12.13, Lat: 50.31}, {Lon: 12.09, Lat: 50.25}, {Lon: 12.26, Lat: 50.06},
		{Lon: 12.55, Lat: 49.92}, {Lon: 12.40, Lat: 49.75}, {Lon: 12.52, Lat: 49.69}, {Lon: 12.66, Lat: 49.43}, {Lon: 12.79, Lat: 49.35}, {Lon: 13.03, Lat: 49.30},
		{Lon: 13.43, Lat: 48.97}, {Lon: 13.58, Lat: 48.97}, {Lon: 13.74, Lat: 48.89}, {Lon: 13.81, Lat: 48.77}, {Lon: 14.06, Lat: 48.67}, {Lon: 14.07, Lat: 48.59},
		{Lon: 14.33, Lat: 48.55}, {Lon: 14.47, Lat: 48.65}, {Lon: 14.70, Lat: 48.58}, {Lon: 14.81, Lat: 48.78}, {Lon: 14.98, Lat: 48.77}, {Lon: 15.02, Lat: 49.02},
		{Lon: 15.16, Lat: 48.99}, {Lon: 15.16, Lat: 48.94}, {Lon: 15.28, Lat: 48.99}, {Lon: 15.69, Lat: 48.86}, {Lon: 15.84, Lat: 48.88}, {Lon: 16.09, Lat: 48.75},
		{Lon: 16.38, Lat: 48.73}, {Lon: 16.54, Lat: 48.81}, {Lon: 16.68, Lat: 48.73}, {Lon: 16.90, Lat: 48.72}, {Lon: 16.95, Lat: 48.54}, {Lon: 16.84, Lat: 48.35},
		{Lon: 17.09, Lat: 48.10}, {Lon: 17.07, Lat: 48.03}, {Lon: 17.16, Lat: 48.01},
	}, ""},
	{"eastern-poland", []string{"warsaw", "lodz", "poznan", "gdansk", "krakow", "bydgoszcz", "torun", "lublin", "rzeszow", "bialystok", "olsztyn"}, [2]string{"warsaw-mlociny", "lublin-tatary"}, []routing.LonLat{ // middle and eastern Poland, with its borders to western Poland and Slovakia
		{Lon: 16.70, Lat: 54.57}, {Lon: 16.86, Lat: 54.38}, {Lon: 16.87, Lat: 54.26}, {Lon: 16.71, Lat: 54.21}, {Lon: 16.79, Lat: 53.98}, {Lon: 16.98, Lat: 53.88},
		{Lon: 16.87, Lat: 53.87}, {Lon: 16.95, Lat: 53.81}, {Lon: 16.86, Lat: 53.75}, {Lon: 16.89, Lat: 53.66}, {Lon: 16.76, Lat: 53.62}, {Lon: 16.72, Lat: 53.52},
		{Lon: 16.44, Lat: 53.46}, {Lon: 16.48, Lat: 53.39}, {Lon: 16.71, Lat: 53.30}, {Lon: 16.64, Lat: 53.21}, {Lon: 16.40, Lat: 53.16}, {Lon: 16.32, Lat: 53.04},
		{Lon: 15.95, Lat: 53.03}, {Lon: 15.95, Lat: 52.73}, {Lon: 15.79, Lat: 52.71}, {Lon: 15.78, Lat: 52.64}, {Lon: 15.90, Lat: 52.45}, {Lon: 15.80, Lat: 52.44},
		{Lon: 15.90, Lat: 52.39}, {Lon: 15.83, Lat: 52.11}, {Lon: 16.00, Lat: 52.06}, {Lon: 16.01, Lat: 51.98}, {Lon: 16.12, Lat: 51.99}, {Lon: 16.10, Lat: 51.89},
		{Lon: 16.29, Lat: 51.90}, {Lon: 16.39, Lat: 51.79}, {Lon: 16.65, Lat: 51.74}, {Lon: 16.64, Lat: 51.66}, {Lon: 16.78, Lat: 51.64}, {Lon: 16.83, Lat: 51.57},
		{Lon: 17.21, Lat: 51.57}, {Lon: 17.22, Lat: 51.63}, {Lon: 17.32, Lat: 51.65}, {Lon: 17.52, Lat: 51.61}, {Lon: 17.54, Lat: 51.42}, {Lon: 17.76, Lat: 51.41},
		{Lon: 17.70, Lat: 51.37}, {Lon: 17.82, Lat: 51.12}, {Lon: 18.16, Lat: 51.17}, {Lon: 18.49, Lat: 51.09}, {Lon: 18.55, Lat: 51.14}, {Lon: 18.66, Lat: 51.05},
		{Lon: 18.92, Lat: 51.10}, {Lon: 19.20, Lat: 50.98}, {Lon: 19.32, Lat: 51.05}, {Lon: 19.47, Lat: 50.89}, {Lon: 19.82, Lat: 50.84}, {Lon: 19.71, Lat: 50.73},
		{Lon: 19.87, Lat: 50.69}, {Lon: 19.83, Lat: 50.65}, {Lon: 19.92, Lat: 50.63}, {Lon: 19.79, Lat: 50.55}, {Lon: 19.97, Lat: 50.48}, {Lon: 19.52, Lat: 50.42},
		{Lon: 19.48, Lat: 50.32}, {Lon: 19.32, Lat: 50.26}, {Lon: 19.44, Lat: 50.23}, {Lon: 19.08, Lat: 49.95}, {Lon: 19.19, Lat: 49.95}, {Lon: 19.17, Lat: 49.86},
		{Lon: 19.27, Lat: 49.86}, {Lon: 19.32, Lat: 49.78}, {Lon: 19.43, Lat: 49.76}, {Lon: 19.37, Lat: 49.69}, {Lon: 19.48, Lat: 49.66}, {Lon: 19.63, Lat: 49.41},
		{Lon: 19.79, Lat: 49.41}, {Lon: 19.76, Lat: 49.21}, {Lon: 19.93, Lat: 49.24}, {Lon: 20.09, Lat: 49.18}, {Lon: 20.15, Lat: 49.32}, {Lon: 20.43, Lat: 49.42},
		{Lon: 20.58, Lat: 49.38}, {Lon: 20.74, Lat: 49.42}, {Lon: 20.92, Lat: 49.30}, {Lon: 21.12, Lat: 49.44}, {Lon: 21.19, Lat: 49.40}, {Lon: 21.28, Lat: 49.46},
		{Lon: 21.43, Lat: 49.41}, {Lon: 21.63, Lat: 49.45}, {Lon: 21.78, Lat: 49.36}, {Lon: 21.84, Lat: 49.39}, {Lon: 21.96, Lat: 49.35}, {Lon: 22.06, Lat: 49.21},
		{Lon: 22.57, Lat: 49.09},
	}, ""},
	{"finland", []string{"helsinki", "turku", "tampere", "lahti", "jyvaskyla", "kuopio", "vaasa", "oulu", "rovaniemi"}, [2]string{"helsinki-savio", "tampere-sarankulma"}, nil, "finland"},
}

const (
	borderError = 5_000 // metres
	borderStep  = 2_000 // between the points of a border that count

	// worthIt is how much shorter a road has to be, in percent. The data of the map
	// also change a little all the time.
	worthIt = 1
	// metresPerMinute is how much shorter it has to be for each minute that it
	// takes longer. The route planner avoids tolls, so it would save six kilometres
	// between Dresden and Ostrava and lose ten minutes.
	metresPerMinute = 1_000

	// askMapAgain is the pause before another look at a route planner that has an
	// older map. A server can start before the new one.
	askMapAgain = 10 * time.Minute

	giveUpAfter  = 5 // failures one after the other, until the next call
	failurePause = time.Second
)

// borderWays knows how far places are from the border of a part. Thousands of roads begin at the same
// places, and working that out again for each of them took minutes.
type borderWays struct {
	points []routing.LonLat // along the whole border
	from   map[routing.LonLat][]float64
}

func (gr growth) ways() *borderWays {
	w := &borderWays{from: map[routing.LonLat][]float64{}}
	if len(gr.border) == 0 {
		return w
	}
	for i, to := range gr.border[1:] {
		from := gr.border[i]
		n := math.Ceil(routing.Distance(from, to) / borderStep)
		for k := range int(n) + 1 {
			w.points = append(w.points, routing.LonLat{Lon: from.Lon + float64(k)/n*(to.Lon-from.Lon), Lat: from.Lat + float64(k)/n*(to.Lat-from.Lat)})
		}
	}
	return w
}

func (w *borderWays) of(place routing.LonLat) []float64 {
	list, ok := w.from[place]
	if !ok {
		list = make([]float64, len(w.points))
		for i, p := range w.points {
			list[i] = asTheCrowFlies(place, p)
		}
		w.from[place] = list
	}
	return list
}

// shortest returns less than what any road from a to b through the new part can measure: as the crow
// flies to the border and on from there.
func (w *borderWays) shortest(a, b routing.LonLat) float64 {
	least, on := math.Inf(1), w.of(b)
	for i, to := range w.of(a) {
		least = min(least, to+on[i])
	}
	return least - 2*borderError - borderStep
}

// asTheCrowFlies is in metres. Unlike routing.Distance, it is also right for
// hundreds of kilometres.
func asTheCrowFlies(a, b routing.LonLat) float64 {
	const rad, earth = math.Pi / 180, 6_371_000
	north, east := math.Sin((b.Lat-a.Lat)*rad/2), math.Sin((b.Lon-a.Lon)*rad/2)
	return 2 * earth * math.Asin(math.Sqrt(north*north+math.Cos(a.Lat*rad)*math.Cos(b.Lat*rad)*east*east))
}

// mapOf asks the route planner how far its map reaches. A part that is closed in this world
// counts as one that is not there, and so does everything after it.
func (g *Game) mapOf(ctx context.Context) (level int, err error) {
	closed, err := g.closedRegions(ctx)
	if err != nil {
		return 0, err
	}
	isBehind := false
	defer func() {
		if err == nil {
			g.behindBorder.Store(isBehind)
		}
	}()
	for _, gr := range growths {
		a, okA := g.atlas.place(gr.inside[0])
		b, okB := g.atlas.place(gr.inside[1])
		if !okA || !okB {
			break // a world without these cities, which only tests have
		}
		_, err := g.ask(ctx, a.position(), b.position(), routing.Artic40)
		if errors.Is(err, routing.ErrNoRoute) {
			break
		} else if err != nil {
			return level, fmt.Errorf("ask for the map: %w", err)
		}
		if slices.Contains(closed, gr.id) {
			g.waits.Store(gr.id, true)
			isBehind = true
			break
		}
		level++
	}
	return level, nil
}

func (p Place) position() routing.LonLat { return routing.LonLat{Lon: p.Lon, Lat: p.Lat} }

func (a atlas) place(id string) (Place, bool) {
	for _, t := range a {
		if i := slices.IndexFunc(t.places, func(p Place) bool { return p.ID == id }); i >= 0 {
			return t.places[i], true
		}
	}
	return Place{}, false
}

// lookAtMap notes how far the map reaches, for all roads that come from now on. If
// it has grown since the last look, there can be roads that were missing.
func (g *Game) lookAtMap(ctx context.Context) (hasGrown bool, err error) {
	level, err := g.mapOf(ctx)
	if err != nil {
		return false, err
	}
	if hasGrown = int(g.mapLevel.Swap(int32(level))) < level; hasGrown {
		g.closed.Clear()
		g.notOpen.Clear()
		g.halves.Clear()
	}
	g.mapSeen.Store(true)
	return hasGrown, nil
}

// MapState says whether the route planner has the whole map that this version knows, at
// the last look. IsOld is null before the first one.
type MapState struct {
	IsOld   *bool
	NotOpen []string // names of the cities that wait for a newer map
	Closed  []string // names of the cities behind a border that is still closed
}

func (g *Game) MapState() MapState {
	s := MapState{NotOpen: []string{}, Closed: []string{}}
	if !g.mapSeen.Load() {
		return s
	}
	s.IsOld = new(int(g.mapLevel.Load()) < len(growths) && !g.behindBorder.Load())
	for _, c := range StartCities {
		if g.isOpen(c.ID) {
			continue
		}
		if g.behindBorder.Load() {
			s.Closed = append(s.Closed, c.Name)
		} else {
			s.NotOpen = append(s.NotOpen, c.Name)
		}
	}
	slices.SortFunc(s.Closed, collate.New(language.English).CompareString)
	slices.SortFunc(s.NotOpen, collate.New(language.English).CompareString)
	return s
}

var (
	ErrNotOpen     = errors.New("this city is not open yet, because the game still waits for its part of the map")
	ErrNotOpenHere = errors.New("the city where it stands is not open yet, because the game still waits for its part of the map")
	ErrBorder      = errors.New("this city is not open yet, because the border is still closed")
	ErrBorderHere  = errors.New("the city where it stands is not open yet, because the border is still closed")
)

// isOpen reports whether a city is on the map of the route planner and not behind a closed border. All of them count
// as open until the first look.
func (g *Game) isOpen(city string) bool {
	_, waits := g.notOpen.Load(city)
	return !waits && !g.isBehind(city)
}

// whyNoRoad tells more about a missing road if one of the cities is not on the map yet.
func (g *Game) whyNoRoad(err error, from, to string) error {
	if !errors.Is(err, routing.ErrNoRoute) {
		return err
	}
	switch {
	case g.isBehind(to):
		return errors.Join(ErrBorder, ErrNotOpen, err)
	case !g.isOpen(to):
		return errors.Join(ErrNotOpen, err)
	case g.isBehind(from):
		return errors.Join(ErrBorderHere, ErrNotOpenHere, err)
	case !g.isOpen(from):
		return errors.Join(ErrNotOpenHere, err)
	}
	return err
}

// MapRegion is a part of the map with the cities that open together.
type MapRegion struct {
	ID       string
	Cities   []string // ids
	IsClosed bool     // in this world. It does not say whether the route planner has it.
}

// MapRegions lists all parts that came after the first map, in their order.
func (g *Game) MapRegions(ctx context.Context) ([]MapRegion, error) {
	closed, err := g.closedRegions(ctx)
	if err != nil {
		return nil, err
	}
	var list []MapRegion
	for _, gr := range growths {
		list = append(list, MapRegion{gr.id, slices.Clone(gr.cities), slices.Contains(closed, gr.id)})
	}
	return list, nil
}

// closedRegions asks which parts of the map are still closed in this world. Everything that has
// to do with a border follows from this one answer: a closed part counts as one that the
// route planner does not have. Nobody can drive there or found a company, it gets no roads and
// no loads, and no old road becomes shorter through it. All parts after it are closed, too.
// It must be closed before its cities have a road, so never one that was open. After an
// opening, call lookAtBorders.
func (g *Game) closedRegions(ctx context.Context) ([]string, error) {
	closed, err := g.regions(ctx)
	if err != nil {
		return nil, err
	}
	return closed, g.setBehind(ctx, closed)
}

// lookAtBorders lets the work in the background look at the map at once, after an opening. Then
// this server learns the roads, and the first loads come after some minutes. Another server
// notices it within askMapAgain.
func (g *Game) lookAtBorders() {
	select {
	case g.borders <- struct{}{}:
	default: // it will look anyway
	}
}

// followMap does what a larger map makes possible. A server can run before its new
// map is there. Then the new cities get their roads and loads as soon as it comes,
// and nobody has to start the server again.
func (g *Game) followMap(ctx context.Context) error {
	hasGrown, err := g.lookAtMap(ctx)
	if err != nil {
		return err
	}
	if err := g.beginBorders(ctx); err != nil {
		return err
	}
	if hasGrown {
		// After an opening, the new cities have their markets and weather already. This is for
		// the case that something has gone wrong then.
		if err := errors.Join(g.openMarkets(ctx), g.startDays(ctx)); err != nil {
			return err
		}
		g.LearnRoads(ctx)
	}
	return g.renewRoads(ctx)
}

// leaveOut closes all roads of the cities that are not on the map yet, until it
// grows. Otherwise the plan would ask for every single one of them, and look for
// another road for the same cargo after each answer: with eight cities, that keeps
// a processor busy for many minutes.
func (g *Game) leaveOut(ctx context.Context) error {
	if int(g.mapLevel.Load()) == len(growths) {
		return nil
	}
	for city, t := range g.atlas {
		isThere, err := g.isOnMap(ctx, t)
		if isThere && g.behindBorder.Load() {
			isThere = !isClosedWith(int(g.mapLevel.Load()), city)
		}
		if err != nil {
			return err
		} else if isThere {
			continue
		}
		g.notOpen.Store(city, true)
		for other, o := range g.atlas {
			for _, a := range t.places {
				for _, b := range o.places {
					g.closed.Store(way{a.ID, b.ID, routing.Artic40}, true)
					g.closed.Store(way{b.ID, a.ID, routing.Artic40}, true)
					if other == city { // vans do not go to other cities
						g.closed.Store(way{a.ID, b.ID, routing.Van35}, true)
					}
				}
			}
		}
	}
	if s := g.MapState(); len(s.Closed) > 0 {
		slog.Info("some cities are behind a border that is still closed", "cities", strings.Join(s.Closed, ", "))
	} else if len(s.NotOpen) > 0 {
		slog.Warn("the route planner has an older map, and some cities wait for the new one", "cities", strings.Join(s.NotOpen, ", "))
	}
	return nil
}

// isClosedWith reports whether a city is in a part that the map with this level does not have.
func isClosedWith(level int, city string) bool {
	return slices.ContainsFunc(growths[level:], func(gr growth) bool { return slices.Contains(gr.cities, city) })
}

// isOnMap reports whether the route planner has a road between any two places of a
// city. One place without a road does not count.
func (g *Game) isOnMap(ctx context.Context, t *town) (bool, error) {
	places := t.placesFor(sim.Truck)
	for i, a := range places {
		for _, b := range places[i+1:] {
			if _, err := g.ask(ctx, a.position(), b.position(), routing.Artic40); !errors.Is(err, routing.ErrNoRoute) {
				return err == nil, err
			}
		}
	}
	return len(places) < 2, nil // nobody can tell
}

// oldRoad is one that may be longer than it needs to be.
type oldRoad struct {
	id     int64
	way    way
	meters int64
	drive  time.Duration
	level  int
	saving float64 // metres, at most
}

// renewRoads asks again for the roads that can have become shorter with a larger
// map, those with the largest possible saving first. It notes every road that is
// done, so it can end at any time. With an older map in the route planner it does
// nothing.
func (g *Game) renewRoads(ctx context.Context) error {
	if _, err := g.lookAtMap(ctx); err != nil {
		return err
	}
	level := int(g.mapLevel.Load())
	list, err := g.oldRoads(ctx, level)
	if err != nil || len(list) == 0 {
		return err
	}
	started, asked, shorter, inARow := time.Now(), 0, 0, 0
	var failure error
	for _, r := range list {
		isShorter, err := g.renew(ctx, r, level)
		if ctx.Err() != nil {
			return ctx.Err()
		}
		asked++
		if isShorter {
			shorter++
		}
		if inARow++; err == nil {
			inARow = 0
			continue
		}
		// One road that always fails must not hold up the others.
		if failure = fmt.Errorf("the road from %s to %s: %w", r.way.from, r.way.to, err); inARow == giveUpAfter {
			break
		}
		wait(ctx, failurePause)
	}
	slog.Info("looked for shorter roads on the larger map", "asked", asked, "of", len(list), "shorter", shorter, "took", time.Since(started).Round(time.Second))
	return failure
}

// oldRoads lists the roads to ask for. Those that cannot be shorter are done at
// once.
func (g *Game) oldRoads(ctx context.Context, level int) (list []oldRoad, err error) {
	var classes []string
	for _, c := range roadClass {
		classes = append(classes, c)
	}
	rows, err := g.db.Query(ctx, `SELECT id, from_place, to_place, vehicle_class, meters, drive_ms, map_level FROM route_cache
		WHERE NOT is_replaced AND from_place IS NOT NULL AND map_level < $1 AND vehicle_class = ANY ($2) ORDER BY id`, level, classes)
	if err != nil {
		return nil, err
	}
	all, err := pgx.CollectRows(rows, func(row pgx.CollectableRow) (r oldRoad, err error) {
		var drive int64
		err = row.Scan(&r.id, &r.way.from, &r.way.to, &r.way.class, &r.meters, &drive, &r.level)
		r.drive = ms(drive)
		return r, err
	})
	if err != nil {
		return nil, err
	}
	ways := map[string]*borderWays{}
	for _, gr := range growths[:level] {
		ways[gr.id] = gr.ways()
	}
	var same []int64
	for _, r := range all {
		a, _ := g.atlas.place(r.way.from)
		b, _ := g.atlas.place(r.way.to)
		for _, gr := range growths[r.level:level] {
			r.saving = max(r.saving, r.longest()-ways[gr.id].shortest(a.position(), b.position()))
		}
		if r.saving > 0 {
			list = append(list, r)
		} else {
			same = append(same, r.id)
		}
	}
	slices.SortStableFunc(list, func(a, b oldRoad) int { return cmp.Compare(b.saving, a.saving) })
	if len(same) == 0 {
		return list, nil
	}
	_, err = g.db.Exec(ctx, `UPDATE route_cache SET map_level = $2 WHERE id = ANY ($1)`, same, level)
	return list, err
}

// longest is how long a road may be that replaces this one.
func (r oldRoad) longest() float64 { return float64(r.meters) * (100 - worthIt) / 100 }

func (r oldRoad) isWorse(than routing.Route) bool {
	return float64(than.Meters) <= r.longest() && float64(r.meters-than.Meters) >= (than.Drive-r.drive).Minutes()*metresPerMinute
}

// renew asks for one road, and stores it if it is better.
func (g *Game) renew(ctx context.Context, r oldRoad, level int) (isShorter bool, err error) {
	a, _ := g.atlas.place(r.way.from)
	b, _ := g.atlas.place(r.way.to)
	found, err := g.askWay(ctx, r.way, a.position(), b.position())
	if err != nil && !errors.Is(err, routing.ErrNoRoute) {
		return false, err
	}
	if err != nil || !r.isWorse(found) {
		_, err = g.db.Exec(ctx, `UPDATE route_cache SET map_level = $2 WHERE id = $1`, r.id, level)
		return false, err
	}
	err = pgx.BeginFunc(ctx, g.db, func(tx pgx.Tx) error {
		tag, err := tx.Exec(ctx, `UPDATE route_cache SET is_replaced = true WHERE id = $1 AND NOT is_replaced`, r.id)
		if err != nil || tag.RowsAffected() == 0 { // another server was quicker
			return err
		}
		isShorter = true
		return g.storeRoad(ctx, tx, r.way, found)
	})
	return isShorter && err == nil, err
}

// giveOffersTheirRoads ties the offers of an older version to the roads for which
// they were made. It also does so for booked loads, which can return to the
// market. Later it finds nothing to do.
func giveOffersTheirRoads(ctx context.Context, tx pgx.Tx) error {
	if _, err := tx.Exec(ctx, `UPDATE freight f SET road_id = r.id FROM booking b JOIN route_cache r ON r.id = b.route_id
		WHERE b.freight_id = f.id AND b.state = 'waiting' AND f.road_id IS NULL AND r.from_place = f.from_place AND r.to_place = f.to_place`); err != nil {
		return err
	}
	_, err := tx.Exec(ctx, `UPDATE freight f SET road_id = r.id FROM route_cache r
		WHERE f.road_id IS NULL AND f.company_id IS NULL AND NOT r.is_replaced
			AND r.from_place = f.from_place AND r.to_place = f.to_place AND r.vehicle_class = $1::jsonb->>f.vehicle`, roadClass)
	return err
}
