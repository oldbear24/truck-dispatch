package routing

import (
	"math"
	"slices"
)

// The grid says which roads are the same: two lines through the same square are. A square is
// about 1 km wide and high in the middle of the map. Stored numbers follow from this, so it
// never changes.
const (
	squareLon = 0.014
	squareLat = 0.009
)

// Cell is a part of a line within one square.
type Cell struct {
	Square int32
	Points []LonLat // also where the line comes in and goes out
	Meters float64
}

// Cells cuts a line at the borders of the squares. The cells follow each other, and the next
// one begins where the last one ends.
func Cells(line []LonLat) (cells []Cell) {
	for i := 1; i < len(line); i++ {
		a, b := line[i-1], line[i]
		if a == b {
			continue
		}
		cuts := append(borders(a.Lon/squareLon, b.Lon/squareLon), borders(a.Lat/squareLat, b.Lat/squareLat)...)
		cuts = append(cuts, 1)
		slices.Sort(cuts)
		between := func(share float64) LonLat {
			return LonLat{Lon: a.Lon + share*(b.Lon-a.Lon), Lat: a.Lat + share*(b.Lat-a.Lat)}
		}
		from, at := a, 0.0
		for _, cut := range cuts {
			if cut <= at {
				continue
			}
			to, middle := b, between((at+cut)/2)
			if cut < 1 {
				to = between(cut)
			}
			square := int32(math.Floor(middle.Lat/squareLat))<<16 | int32(math.Floor(middle.Lon/squareLon))
			if n := len(cells); n == 0 || cells[n-1].Square != square {
				cells = append(cells, Cell{Square: square, Points: []LonLat{from}})
			}
			c := &cells[len(cells)-1]
			c.Points, c.Meters = append(c.Points, to), c.Meters+Distance(from, to)
			from, at = to, cut
		}
	}
	return cells
}

// borders returns where the way from a to b crosses a whole number, as shares of it.
func borders(a, b float64) (shares []float64) {
	for k := math.Floor(min(a, b)) + 1; k < max(a, b); k++ {
		shares = append(shares, (k-a)/(b-a))
	}
	return shares
}

// SquareMiddle is a point in the middle of a square.
func SquareMiddle(square int32) LonLat {
	return LonLat{Lon: (float64(square&0xffff) + 0.5) * squareLon, Lat: (float64(square>>16) + 0.5) * squareLat}
}

// Encode writes a line as short text: Google's "encoded polyline" with five decimal places,
// which is about a metre.
func Encode(line []LonLat) string {
	var text []byte
	write := func(n int) {
		if n <<= 1; n < 0 {
			n = ^n
		}
		for ; n >= 32; n >>= 5 {
			text = append(text, byte(n&31|32)+63)
		}
		text = append(text, byte(n)+63)
	}
	var lon, lat int
	for _, p := range line {
		x, y := int(math.Round(p.Lon*1e5)), int(math.Round(p.Lat*1e5))
		write(y - lat)
		write(x - lon)
		lon, lat = x, y
	}
	return string(text)
}
