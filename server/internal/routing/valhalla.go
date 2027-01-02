package routing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"maps"
	"math"
	"net/http"
	"time"
)

var (
	ErrNoRoute     = errors.New("there is no road between these places for this vehicle")
	ErrUnavailable = errors.New("the route planner is not ready, try again in a few minutes")
)

// Vehicle classes, which are stored with every road.
const (
	Artic40 = "artic40" // a standard European articulated truck: 40 t, 16.5 m
	Van35   = "van35"   // an old van with a high roof: 3.5 t
)

// profile says how Valhalla plans for a class.
type profile struct {
	costing string
	options map[string]any
	// topSpeed is what the vehicle drives on a free motorway, in km/h. It must
	// not go to Valhalla as top_speed, which also avoids every faster road.
	topSpeed float64
}

var profiles = map[string]profile{
	Artic40: {"truck", map[string]any{
		"height": 4.0, "width": 2.55, "length": 16.5, "weight": 40.0,
		"axle_load": 11.5, "axle_count": 5, "hazmat": false,
		"use_tolls": 0.5,
	}, 85},
	// For vans up to 3.5 t the rules of cars apply, so they may use roads that
	// are closed to trucks.
	Van35: {"auto", map[string]any{"height": 2.6, "width": 2.1}, 110},
}

// simplifyTolerance keeps the line on the road at every zoom the game shows.
const simplifyTolerance = 10 // metres

type Valhalla struct {
	URL    string
	Client *http.Client
}

func (v *Valhalla) Route(ctx context.Context, from, to LonLat, class string) (Route, error) {
	return v.route(ctx, from, to, class, nil)
}

// avoided is how far around a point RouteAvoiding uses no road, in metres. With
// only the road itself closed, most ways would lead through the rest area next to
// it and back.
const avoided = 700

// RouteAvoiding finds the best way that uses no road near a point.
func (v *Valhalla) RouteAvoiding(ctx context.Context, from, to, avoid LonLat, class string) (Route, error) {
	const corners = 12
	ring := make([][2]float64, corners+1) // the last one is the first one again
	for i := range ring {
		turn := 2 * math.Pi * float64(i%corners) / corners
		north, east := avoided*math.Cos(turn), avoided*math.Sin(turn)
		ring[i] = [2]float64{avoid.Lon + east/(earthRadius*math.Cos(avoid.Lat*math.Pi/180))*180/math.Pi, avoid.Lat + north/earthRadius*180/math.Pi}
	}
	return v.route(ctx, from, to, class, map[string]any{"exclude_polygons": [][][2]float64{ring}})
}

// farthestRoad is how far a point may lie from the next road, in metres. Without
// it, Valhalla looks for one within 35 km: for a city that its map does not have
// yet, it would answer with a road from the end of the map, and the game keeps
// its roads.
const farthestRoad = 1000

func location(p LonLat) map[string]float64 {
	return map[string]float64{"lon": p.Lon, "lat": p.Lat, "search_cutoff": farthestRoad}
}

func (v *Valhalla) route(ctx context.Context, from, to LonLat, class string, more map[string]any) (Route, error) {
	p, ok := profiles[class]
	if !ok {
		return Route{}, fmt.Errorf("unknown vehicle class %q", class)
	}
	question := map[string]any{
		"locations":       []map[string]float64{location(from), location(to)},
		"costing":         p.costing,
		"costing_options": map[string]any{p.costing: p.options},
		"units":           "kilometers",
	}
	maps.Copy(question, more)
	body, err := json.Marshal(question)
	if err != nil {
		return Route{}, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, v.URL+"/route", bytes.NewReader(body))
	if err != nil {
		return Route{}, err
	}
	req.Header.Set("Content-Type", "application/json")
	res, err := v.Client.Do(req)
	if err != nil {
		return Route{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 64<<20))
	if err != nil {
		return Route{}, fmt.Errorf("%w: %v", ErrUnavailable, err)
	}
	if res.StatusCode == http.StatusBadRequest {
		return Route{}, fmt.Errorf("%w: %.300s", ErrNoRoute, data)
	}
	if res.StatusCode != http.StatusOK {
		return Route{}, fmt.Errorf("%w: status %d: %.300s", ErrUnavailable, res.StatusCode, data)
	}
	return parse(data, p.topSpeed)
}

func parse(data []byte, topSpeed float64) (Route, error) {
	var reply struct {
		Trip struct {
			Summary struct {
				HasFerry bool `json:"has_ferry"`
			}
			Legs []struct {
				Shape     string
				Maneuvers []struct {
					Time   float64 // seconds
					Length float64 // kilometres
					Begin  int     `json:"begin_shape_index"`
					End    int     `json:"end_shape_index"`
				}
			}
		}
	}
	if err := json.Unmarshal(data, &reply); err != nil {
		return Route{}, fmt.Errorf("read route: %w", err)
	}
	r := Route{HasFerry: reply.Trip.Summary.HasFerry}
	var km float64
	for _, leg := range reply.Trip.Legs {
		shape, err := decodePolyline6(leg.Shape)
		if err != nil {
			return Route{}, err
		}
		for _, m := range leg.Maneuvers {
			if m.Begin < 0 || m.End < m.Begin || m.End >= len(shape) {
				return Route{}, fmt.Errorf("read route: maneuver %d-%d outside shape of %d", m.Begin, m.End, len(shape))
			}
			if m.End == m.Begin {
				continue // the arrival itself
			}
			took := time.Duration(max(m.Time, m.Length/topSpeed*3600) * float64(time.Second))
			// Per maneuver, so that speed changes survive simplification.
			pts := Simplify(timed(shape[m.Begin:m.End+1], r.Drive, took), simplifyTolerance)
			if len(r.Points) > 0 {
				pts = pts[1:]
			}
			r.Points = append(r.Points, pts...)
			r.Drive += took
			km += m.Length
		}
	}
	if len(r.Points) < 2 || r.Drive <= 0 {
		return Route{}, ErrNoRoute
	}
	r.Drive = r.Drive.Truncate(time.Millisecond)
	r.Meters = int64(km*1000 + 0.5)
	return r, nil
}
