package routing

import (
	"math"
	"math/rand/v2"
	"testing"
)

func TestEncode(t *testing.T) {
	// The example of the people who have invented it.
	if got := Encode([]LonLat{{-120.2, 38.5}, {-120.95, 40.7}, {-126.453, 43.252}}); got != "_p~iF~ps|U_ulLnnqC_mqNvxq`@" {
		t.Errorf("got %q", got)
	}
}

func TestCellsFollowTheLine(t *testing.T) {
	rng := rand.New(rand.NewPCG(32, 1))
	for range 200 {
		line := []LonLat{{8 + 12*rng.Float64(), 46 + 9*rng.Float64()}}
		var length float64
		for i := range 1 + rng.IntN(30) {
			far := math.Pow(10, -4+3.5*rng.Float64())
			next := LonLat{line[i].Lon + far*(rng.Float64()-0.5), line[i].Lat + far*(rng.Float64()-0.5)}
			length += Distance(line[i], next)
			line = append(line, next)
		}
		cells := Cells(line)
		var sum float64
		for i, c := range cells {
			sum += c.Meters
			if i > 0 && (c.Points[0] != cells[i-1].Points[len(cells[i-1].Points)-1] || c.Square == cells[i-1].Square) {
				t.Fatalf("cell %d does not follow: %+v after %+v", i, c, cells[i-1])
			}
			middle := SquareMiddle(c.Square)
			for _, p := range c.Points {
				if math.Abs(p.Lon-middle.Lon) > squareLon/2+1e-9 || math.Abs(p.Lat-middle.Lat) > squareLat/2+1e-9 {
					t.Fatalf("%+v is not in the square around %+v", p, middle)
				}
			}
		}
		if last := cells[len(cells)-1].Points; cells[0].Points[0] != line[0] || last[len(last)-1] != line[len(line)-1] || math.Abs(sum-length) > length/1000 {
			t.Fatalf("the cells are %.0f m long, and the line is %.0f m", sum, length)
		}
	}
	if n := len(Cells(nil)) + len(Cells([]LonLat{{10, 50}})) + len(Cells([]LonLat{{10, 50}, {10, 50}})); n != 0 {
		t.Errorf("%d cells without a line", n)
	}
}
