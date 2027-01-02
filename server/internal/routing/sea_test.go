package routing

import (
	"testing"
	"time"
)

func TestOnLand(t *testing.T) {
	at := func(lon float64, ms int) Point { return Point{LonLat{lon, 54}, time.Duration(ms) * time.Millisecond} }
	road := []Point{at(10, 0), at(10.1, 300_000), at(10.1001, 300_000), at(10.2, 600_000)}
	if got := OnLand(road); len(got) != 1 || len(got[0]) != 4 {
		t.Errorf("a road on land = %v", got)
	}
	sea := append(append([]Point{}, road...), at(10.25, 600_000), at(15, 600_000), at(20, 600_001), at(20.1, 900_001))
	got := OnLand(sea)
	if len(got) != 2 || len(got[0]) != 4 || len(got[1]) != 2 || got[1][0] != at(20, 600_001) {
		t.Errorf("a road over the sea = %v", got)
	}
	// In a port, the points of a ship are near each other.
	sea = []Point{at(10, 0), at(10.001, 3_000)}
	for i := range 1_000 {
		sea = append(sea, at(10.001+0.002*float64(i+1), 3_000))
	}
	sea = append(sea, at(12.002, 3_001), at(12.003, 6_000))
	if got := OnLand(sea); len(got) != 2 || len(got[0]) != 2 || len(got[1]) != 2 || got[1][0] != at(12.002, 3_001) {
		t.Errorf("a way of a ship with many points = %v", got)
	}
	if got := OnLand(nil); len(got) != 1 || len(got[0]) != 0 {
		t.Errorf("no road = %v", got)
	}
}
