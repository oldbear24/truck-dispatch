package game

import (
	"reflect"
	"slices"
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/places"
	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

func (w *world) greatRoads(company int64) []GreatRoadBadge {
	w.t.Helper()
	w.draws()
	list, err := w.GreatRoads(w.t.Context(), company)
	must(w.t, err)
	return list
}

func names(list []GreatRoadBadge) (ids []string) {
	for _, b := range list {
		ids = append(ids, b.ID)
	}
	slices.Sort(ids)
	return ids
}

// over lets the road from Prague to Hamburg lead along some great roads, one after the other in
// equal times. The truck is on them between a quarter and three quarters of the way.
func (w *world) over(list ...places.GreatRoad) {
	w.t.Helper()
	points := []routing.Point{{LonLat: w.position(w.main("prague"))}}
	n := 0
	for _, r := range list {
		n += len(r.Through)
	}
	i := 0
	for _, r := range list {
		for _, p := range r.Through {
			points = append(points, routing.Point{LonLat: routing.LonLat{Lon: p.Lon, Lat: p.Lat}, Drive: drive/4 + drive/2*time.Duration(i)/time.Duration(n-1)})
			i++
		}
	}
	points = append(points, routing.Point{LonLat: w.position(w.main("hamburg")), Drive: drive})
	w.exec(`UPDATE route_cache SET points = $1, great_roads = 0 WHERE from_place = $2 AND to_place = $3`, points, w.main("prague"), w.main("hamburg"))
}

func TestGreatRoadsGiveABadge(t *testing.T) {
	w := newWorld(t)
	w.quiet()
	a, b := places.GreatRoads()[0], places.GreatRoads()[1]
	slices.Reverse(b.Through) // in the other direction
	w.over(a, b)
	if list := w.greatRoads(w.ours); list == nil || len(list) != 0 {
		t.Fatalf("before the first trip: %#v", list)
	}
	w.dispatch(keyA)
	w.steps(8 * time.Hour)
	if list := w.greatRoads(w.ours); len(list) != 0 {
		t.Errorf("the trip is not over: %+v", list)
	}
	w.arrive()
	first := w.greatRoads(w.ours)
	want := []string{a.ID, b.ID}
	slices.Sort(want)
	k := w.truck()
	if !slices.Equal(names(first), want) || first[0].Truck != (BadgeTruck{1, k.Name}) || first[0].Driver == nil || *first[0].Driver != k.Driver.Name || first[0].At > w.clock.now().UnixMilli() || first[0].At < w.clock.now().Add(-time.Minute).UnixMilli() {
		t.Fatalf("badges = %+v", first)
	}
	if list := w.greatRoads(w.rival); len(list) != 0 {
		t.Errorf("the rival has %+v", list)
	}
	// Once for ever, also with another truck.
	other := w.has(w.ours, "regional", "prague")
	must(t, w.Dispatch(t.Context(), w.ours, Order{TruckID: other, To: "hamburg"}, key(1)))
	w.clock.advance(tripTime + time.Hour)
	w.events()
	if list := w.greatRoads(w.ours); !reflect.DeepEqual(list, first) {
		t.Errorf("after another truck: %+v", list)
	}
	if v := w.life(w.ours, 1); len(v.GreatRoads) != 2 || v.GreatRoads[0].At != first[0].At {
		t.Errorf("diary: %+v", v.GreatRoads)
	}
	if v := w.life(w.ours, other); v.GreatRoads == nil || len(v.GreatRoads) != 0 {
		t.Errorf("diary of the other truck: %#v", v.GreatRoads)
	}
	// Trips from before count when the list gets longer or a world is older than the list. The
	// first trip gets the badge, in whatever order the server looks at them.
	w.exec(`DELETE FROM great_road`)
	w.exec(`DELETE FROM great_road_way`)
	w.exec(`UPDATE route_cache SET great_roads = 0`)
	w.exec(`UPDATE trip SET great_roads = 0 WHERE truck_id = $1`, other)
	if list := w.greatRoads(w.ours); len(list) != 2 || list[0].Truck.ID != other {
		t.Errorf("after the other trip: %+v", list)
	}
	w.exec(`UPDATE trip SET great_roads = 0 WHERE truck_id = 1`)
	if list := w.greatRoads(w.ours); !reflect.DeepEqual(list, first) {
		t.Errorf("after all of them: %+v", list)
	}
}

// Whoever turns around or stops before the end has not been there.
func TestAStoppedTripHasOnlyWhatItHasDriven(t *testing.T) {
	w, _ := newRoad(t, 25*time.Minute)
	a, b := places.GreatRoads()[0], places.GreatRoads()[1]
	w.over(a, b) // the first one ends in the middle of the way, less a tenth
	w.dispatch(keyA)
	w.steps(5 * time.Hour)
	q := w.stop(stopHere, 1)
	w.untilThere(q)
	w.wantAtStop(q.Stop.ID)
	if list := names(w.greatRoads(w.ours)); !slices.Equal(list, []string{a.ID}) {
		t.Errorf("badges = %v, want only %s", list, a.ID)
	}
}

func TestAlongAGreatRoad(t *testing.T) {
	r := places.GreatRoad{Through: []places.Point{{Lon: 13, Lat: 50}, {Lon: 13.02, Lat: 50}, {Lon: 13.04, Lat: 50}}}
	const meter = 1 / 111_195.0 // degrees of latitude
	line := func(points ...float64) (list []routing.Point) {
		for i := 0; i < len(points); i += 2 {
			list = append(list, routing.Point{LonLat: routing.LonLat{Lon: points[i], Lat: points[i+1]}, Drive: time.Duration(i) * time.Minute})
		}
		return list
	}
	for name, x := range map[string]struct {
		line []routing.Point
		want bool
	}{
		"the road":                   {line(12, 50, 14, 50), true},
		"the other way":              {line(14, 50, 12, 50), true},
		"the other side":             {line(12, 50+100*meter, 14, 50+100*meter), true},
		"a parallel road":            {line(12, 50+400*meter, 14, 50+400*meter), false},
		"it ends in the middle":      {line(12, 50, 13.03, 50), false},
		"it crosses the road":        {line(13.02, 49, 13.02, 51), false},
		"around the middle":          {line(12, 50, 13, 50, 13.02, 50.01, 13.04, 50, 14, 50), false},
		"both ends in another order": {line(13.02, 50, 13, 50, 13, 50.1, 13.04, 50.1, 13.04, 50), false},
		"a point":                    {line(13, 50), false},
		"nothing":                    {nil, false},
	} {
		if _, _, ok := along(x.line, r); ok != x.want {
			t.Errorf("%s: %v", name, ok)
		}
	}
	if from, to, _ := along(line(12, 50, 14, 50), r); from != time.Minute || to.Round(time.Millisecond) != 62400*time.Millisecond {
		t.Errorf("from %v to %v", from, to)
	}
}

// roadOf is a road that leads only from one end of a great one to the other.
func roadOf(r places.GreatRoad, took time.Duration) (points []routing.Point) {
	for i, p := range r.Through {
		points = append(points, routing.Point{LonLat: routing.LonLat{Lon: p.Lon, Lat: p.Lat}, Drive: took * time.Duration(i) / time.Duration(len(r.Through)-1)})
	}
	return points
}
