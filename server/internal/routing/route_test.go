package routing

import (
	"encoding/json"
	"math"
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
	got := simplify(pts, 10)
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
	r, err := parse([]byte(`{"trip":{"legs":[{"shape":"_p~iF~ps|U_ulLnnqC_mqNvxq` + "`" + `@","maneuvers":[
		{"time":3000,"length":100,"begin_shape_index":0,"end_shape_index":1},
		{"time":900,"length":10,"begin_shape_index":1,"end_shape_index":2},
		{"time":0,"length":0,"begin_shape_index":2,"end_shape_index":2}]}]}}`))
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
