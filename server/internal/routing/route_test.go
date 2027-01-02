package routing

import (
	"encoding/json"
	"io"
	"math"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestDecodePolyline6(t *testing.T) {
	// Reference string from Google's format description, read with 6 decimals.
	got, err := decodePolyline6("_p~iF~ps|U_ulLnnqC_mqNvxq`@")
	want := []LonLat{{-12.02, 3.85}, {-12.095, 4.07}, {-12.6453, 4.3252}}
	if err != nil || len(got) != len(want) {
		t.Fatalf("got %v, %v", got, err)
	}
	for i := range want {
		if math.Abs(got[i].Lon-want[i].Lon) > 1e-9 || math.Abs(got[i].Lat-want[i].Lat) > 1e-9 {
			t.Errorf("point %d = %v, want %v", i, got[i], want[i])
		}
	}
	if _, err := decodePolyline6("_p~iF~ps|"); err == nil {
		t.Error("a truncated shape must be an error")
	}
}

func TestTimedAndSimplify(t *testing.T) {
	line := []LonLat{{14, 50}, {14.01, 50}, {14.02, 50}, {14.02, 50.01}}
	pts := timed(line, time.Hour, time.Minute)
	if pts[0].Drive != time.Hour || pts[3].Drive != time.Hour+time.Minute {
		t.Errorf("times run %v to %v", pts[0].Drive, pts[3].Drive)
	}
	got := Simplify(pts, 10)
	if len(got) != 3 || got[1] != pts[2] {
		t.Errorf("want only the corner kept, got %v", got)
	}
}

func TestPointJSON(t *testing.T) {
	in := Point{LonLat{14.43781, 50.07551}, 90 * time.Second}
	b, err := json.Marshal(in)
	if err != nil || string(b) != "[14.43781,50.07551,90000]" {
		t.Fatalf("got %s, %v", b, err)
	}
	var out Point
	if err := json.Unmarshal(b, &out); err != nil || out != in {
		t.Errorf("round trip gave %v, %v", out, err)
	}
}

func TestParseCapsTheSpeed(t *testing.T) {
	// Two stretches of the same shape: 100 km at 120 km/h and 10 km at 40 km/h.
	const topSpeed = 85
	r, err := parse([]byte(`{"trip":{"legs":[{"shape":"_p~iF~ps|U_ulLnnqC_mqNvxq`+"`"+`@","maneuvers":[
		{"time":3000,"length":100,"begin_shape_index":0,"end_shape_index":1},
		{"time":900,"length":10,"begin_shape_index":1,"end_shape_index":2},
		{"time":0,"length":0,"begin_shape_index":2,"end_shape_index":2}]}]}}`), topSpeed)
	if err != nil {
		t.Fatal(err)
	}
	hours := 100.0 / topSpeed
	motorway := time.Duration(hours * float64(time.Hour)).Truncate(time.Millisecond)
	if got := r.Points[1].Drive.Truncate(time.Millisecond); got != motorway {
		t.Errorf("motorway takes %v, want %v at %d km/h", got, motorway, topSpeed)
	}
	if got := r.Drive - motorway; got.Round(time.Second) != 15*time.Minute {
		t.Errorf("slow road takes %v, want 15 min", got)
	}
	if r.Meters != 110_000 {
		t.Errorf("length = %d m", r.Meters)
	}
}

// The map knows real ferries, and the game has its own ones.
func TestParseTellsOfAFerry(t *testing.T) {
	for _, has := range []bool{true, false} {
		r, err := parse([]byte(`{"trip":{"summary":{"has_ferry":`+strconv.FormatBool(has)+`},"legs":[{"shape":"_p~iF~ps|U_ulLnnqC_mqNvxq`+"`"+`@","maneuvers":[
			{"time":3000,"length":100,"begin_shape_index":0,"end_shape_index":2}]}]}}`), 85)
		if err != nil || r.HasFerry != has {
			t.Errorf("has a ferry: %v, %v, want %v", r.HasFerry, err, has)
		}
	}
}

// A van must not be planned like a truck, or it could not use the roads that
// are closed to trucks.
func TestEveryClassHasItsOwnProfile(t *testing.T) {
	var asked string
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		asked = string(body)
		w.Write([]byte(`{"trip":{"legs":[{"shape":"_p~iF~ps|U_ulLnnqC","maneuvers":[{"time":3000,"length":100,"begin_shape_index":0,"end_shape_index":1}]}]}}`)) // at 120 km/h
	}))
	defer engine.Close()
	v := &Valhalla{URL: engine.URL, Client: engine.Client()}
	for _, tc := range []struct {
		class     string
		want, not []string
		kmh       float64
	}{
		{Artic40, []string{`{"lat":50,"lon":14,"search_cutoff":1000}`, `"costing":"truck"`, `"weight":40`, `"height":4,`}, []string{"auto"}, 85},
		{Van35, []string{`"costing":"auto"`, `"auto":{"height":2.6,"width":2.1}`}, []string{"truck", "weight"}, 110},
	} {
		r, err := v.Route(t.Context(), LonLat{14, 50}, LonLat{14.1, 50}, tc.class)
		if err != nil {
			t.Fatal(err)
		}
		if got := 100 / r.Drive.Hours(); math.Abs(got-tc.kmh) > 0.01 {
			t.Errorf("%s drives %.1f km/h on the motorway, want %.0f", tc.class, got, tc.kmh)
		}
		for _, s := range tc.want {
			if !strings.Contains(asked, s) {
				t.Errorf("%s: the request %s does not contain %s", tc.class, asked, s)
			}
		}
		for _, s := range append(tc.not, "top_speed") {
			if strings.Contains(asked, s) {
				t.Errorf("%s: the request %s contains %s", tc.class, asked, s)
			}
		}
	}
	if _, err := v.Route(t.Context(), LonLat{14, 50}, LonLat{14.1, 50}, "tank"); err == nil {
		t.Error("an unknown class must be an error")
	}
}

func TestRouteAvoidsAPoint(t *testing.T) {
	var asked map[string]any
	engine := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		asked = nil
		if err := json.NewDecoder(r.Body).Decode(&asked); err != nil {
			t.Error(err)
		}
		w.Write([]byte(`{"trip":{"legs":[{"shape":"_p~iF~ps|U_ulLnnqC","maneuvers":[{"time":3000,"length":100,"begin_shape_index":0,"end_shape_index":1}]}]}}`))
	}))
	defer engine.Close()
	v := &Valhalla{URL: engine.URL, Client: engine.Client()}
	if _, err := v.Route(t.Context(), LonLat{14, 50}, LonLat{14.1, 50}, Artic40); err != nil || asked["exclude_polygons"] != nil {
		t.Errorf("a usual route avoids %v, %v", asked["exclude_polygons"], err)
	}
	usual := asked
	r, err := v.RouteAvoiding(t.Context(), LonLat{14, 50}, LonLat{14.1, 50}, LonLat{14.05, 50.01}, Artic40)
	rings, _ := asked["exclude_polygons"].([]any)
	if err != nil || r.Meters != 100_000 || len(rings) != 1 {
		t.Fatalf("route = %+v, %v, avoids %v", r, err, asked["exclude_polygons"])
	}
	ring := rings[0].([]any)
	for _, c := range ring {
		at := c.([]any)
		if d := Distance(LonLat{at[0].(float64), at[1].(float64)}, LonLat{14.05, 50.01}); math.Abs(d-avoided) > 5 {
			t.Errorf("a corner is %.0f m away from the point, want %d", d, avoided)
		}
	}
	if !reflect.DeepEqual(ring[0], ring[len(ring)-1]) {
		t.Errorf("the ring %v is open", ring)
	}
	delete(asked, "exclude_polygons")
	if !reflect.DeepEqual(asked, usual) {
		t.Errorf("everything else must be the same: %v and %v", asked, usual)
	}
}
