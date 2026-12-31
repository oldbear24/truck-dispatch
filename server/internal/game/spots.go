package game

import (
	"context"
	"errors"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
	"github.com/oldbear24/truck-dispatch/server/internal/sim"
	"github.com/oldbear24/truck-dispatch/server/internal/stops"
)

// Trouble stands beside a stop, or somewhere on the road between two of them. Each road
// is a line of its own in the database, so the stops are how two roads know that they
// share a stretch: whoever passes the same two, one after the other and in about the same
// time, drives there.

// spot is a place on the road where trouble can stand.
type spot struct {
	stop     string
	next     string // after it on the road, empty if it stands right beside the first one
	share    float64
	between  time.Duration // driving time from one to the other
	lon, lat float64
	near     string // village or town
}

// aboutTheSame is how much longer or shorter the time between the two stops may be on
// another road. If it is more than that, the road leads another way between them.
const aboutTheSame = 0.1

// vansSave is how much less time a van needs on a motorway, where trucks may only drive
// 85 km/h. The time between two stops is that of trucks.
const vansSave = 0.25

// atStop is right beside a stop.
func atStop(id string) (spot, bool) {
	s, ok := stops.ByID(id)
	return spot{stop: id, lon: s.Lon, lat: s.Lat, near: s.Near}, ok
}

// on returns where the leg of a vehicle leads over a spot, in driving time.
func (s spot) on(l leg, v sim.VehicleType) (list []time.Duration) {
	least, most := 1-aboutTheSame, 1+aboutTheSame
	if v.ID == sim.Van.ID {
		least -= vansSave
	}
	for i, a := range l.Stops {
		if a.In != 0 || a.ID != s.stop {
			continue
		}
		if s.next == "" {
			list = append(list, ms(a.At))
			continue
		}
		for _, b := range l.Stops[i+1:] {
			if b.In != 0 || b.ID != s.next {
				continue
			}
			if part := float64(ms(b.At-a.At)) / float64(s.between); part >= least && part <= most {
				list = append(list, ms(a.At+int64(math.Round(s.share*float64(b.At-a.At)))))
			}
			break
		}
	}
	return list
}

// byChance takes any road with stops from route_cache, so that busy motorways have
// trouble and checks more often. It finds none if no road is known yet.
const byChance = ` FROM route_cache WHERE stop_ids <> '{}' AND vehicle_class = $1 AND from_place IS NOT NULL AND NOT is_replaced ORDER BY id
	OFFSET floor(random() * (SELECT count(*) FROM route_cache WHERE stop_ids <> '{}' AND vehicle_class = $1 AND from_place IS NOT NULL AND NOT is_replaced)) LIMIT 1`

// busySpot returns a place somewhere on some road. It is false if chance has found a road
// without one.
func (g *Game) busySpot(ctx context.Context, tx pgx.Tx) (s spot, ok bool, err error) {
	var road int64
	var list []roadStop
	err = tx.QueryRow(ctx, `SELECT id, stops`+byChance, routing.Artic40).Scan(&road, &list)
	if errors.Is(err, pgx.ErrNoRows) {
		return s, false, nil
	}
	if list = known(list); err != nil || len(list) == 0 {
		return s, false, err
	}
	s, err = g.spotOn(ctx, tx, road, list, g.rng.IntN(len(list)))
	return s, err == nil, err
}

// busyPlace returns a stop somewhere on some road, for a weight check. It is empty if
// chance has found a road without one.
func (g *Game) busyPlace(ctx context.Context, tx pgx.Tx) (string, error) {
	var ids []string
	err := tx.QueryRow(ctx, `SELECT stop_ids`+byChance, routing.Artic40).Scan(&ids)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", nil
	} else if err != nil {
		return "", err
	}
	if ids = slices.DeleteFunc(ids, func(id string) bool { return !canHaveTrouble(id) }); len(ids) == 0 {
		return "", nil
	}
	return ids[g.rng.IntN(len(ids))], nil
}

// known keeps the stops right at the road that every other road knows, too, if it leads
// past them.
func known(list []roadStop) []roadStop {
	return slices.DeleteFunc(slices.Clone(list), func(s roadStop) bool { return s.In != 0 || !canHaveTrouble(s.ID) })
}

// spotOn chooses a spot at the i-th known stop of a road. Two of three times, that is
// somewhere on the way to the next one, if there is one.
func (g *Game) spotOn(ctx context.Context, tx pgx.Tx, road int64, list []roadStop, i int) (spot, error) {
	s, _ := atStop(list[i].ID)
	if i+1 >= len(list) || list[i+1].At <= list[i].At || g.rng.Float64() >= sim.TroubleBetweenStops {
		return s, nil
	}
	points, err := pointsOf(ctx, tx, road)
	if err != nil || len(points) == 0 {
		return s, err
	}
	a, b := list[i], list[i+1]
	s.next, s.between = b.ID, ms(b.At-a.At)
	s.share = 0.1 + 0.8*g.rng.Float64() // not right beside one of them
	here := pointAt(points, ms(a.At+int64(math.Round(s.share*float64(b.At-a.At)))))
	s.lon, s.lat, s.near = here.Lon, here.Lat, g.nearPoint(here)
	return s, nil
}

// nearPoint names a village or town near a place.
func (g *Game) nearPoint(here routing.LonLat) string {
	near, least := "here", math.Inf(1)
	for _, s := range stops.All() {
		if g.IsStopBehind(s.ID) {
			continue
		}
		if d := routing.Distance(here, routing.LonLat{Lon: s.Lon, Lat: s.Lat}); d < least && s.Near != "" {
			near, least = s.Near, d
		}
	}
	return near
}

// leadsOver reports whether another road leads over a point of a road in about the same
// direction. The other side of a motorway is no problem, and a bridge over it neither.
func leadsOver(other []routing.Point, road []routing.Point, at time.Duration) bool {
	const wide = 30.0 // metres, for the lanes of one direction and what maps get wrong
	here := pointAt(road, at)
	east, north := routing.Project(pointAt(road, at+10*time.Second), pointAt(road, max(at-10*time.Second, 0)))
	ahead := math.Hypot(east, north)
	for i := 1; i < len(other); i++ {
		ax, ay := routing.Project(other[i-1].LonLat, here)
		bx, by := routing.Project(other[i].LonLat, here)
		dx, dy := bx-ax, by-ay
		length := math.Hypot(dx, dy)
		if length == 0 || ahead == 0 || (dx*east+dy*north)/length/ahead < math.Cos(math.Pi/4) {
			continue
		}
		way := max(0, min(1, -(ax*dx+ay*dy)/(length*length)))
		if math.Hypot(ax+way*dx, ay+way*dy) < wide {
			return true
		}
	}
	return false
}
