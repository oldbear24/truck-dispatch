package routing

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"time"
)

var (
	ErrNoRoute     = errors.New("no truck route between these places")
	ErrUnavailable = errors.New("the route planner is not ready, try again in a few minutes")
)

// Artic40 is a standard European articulated truck: 40 t, 16.5 m.
const Artic40 = "artic40"

// topSpeed is what a loaded truck drives on a free motorway, in km/h. It must
// not go to Valhalla as top_speed, which also avoids every faster road.
const topSpeed = 85

var truckOptions = map[string]map[string]any{
	Artic40: {
		"height": 4.0, "width": 2.55, "length": 16.5, "weight": 40.0,
		"axle_load": 11.5, "axle_count": 5, "hazmat": false,
		"use_tolls": 0.5,
	},
}

// simplifyTolerance keeps the line on the road at every zoom the game shows.
const simplifyTolerance = 10 // metres

type Valhalla struct {
	URL    string
	Client *http.Client
}

func (v *Valhalla) Route(ctx context.Context, from, to LonLat, class string) (Route, error) {
	options, ok := truckOptions[class]
	if !ok {
		return Route{}, fmt.Errorf("unknown vehicle class %q", class)
	}
	body, err := json.Marshal(map[string]any{
		"locations":       []map[string]float64{{"lon": from.Lon, "lat": from.Lat}, {"lon": to.Lon, "lat": to.Lat}},
		"costing":         "truck",
		"costing_options": map[string]any{"truck": options},
		"units":           "kilometers",
	})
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
	return parse(data)
}

func parse(data []byte) (Route, error) {
	var reply struct {
		Trip struct {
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
	var r Route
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
			pts := simplify(timed(shape[m.Begin:m.End+1], r.Drive, took), simplifyTolerance)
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
