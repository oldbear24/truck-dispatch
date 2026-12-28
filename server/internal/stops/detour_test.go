package stops

import (
	"testing"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/routing"
)

func route(places ...routing.LonLat) routing.Route {
	r := routing.Route{Points: drive(places...)}
	r.Drive = r.Points[len(r.Points)-1].Drive
	r.Meters = int64(r.Drive.Seconds() * 20)
	return r
}

// A motorway to the east with a junction at 20 km, 5 km before a stop that lies
// 1 km beside it. The other side of the motorway is 20 m to the north.
var (
	motorway = []routing.LonLat{at(0, 0), at(10_000, 0), at(20_000, 0), at(30_000, 0), at(40_000, 0), at(60_000, 0)}
	place1   = at(25_000, 1_000)
	toStop   = route(at(10_000, 0), at(20_000, 0), at(20_200, 200), at(20_200, 1_000), place1)
	toRoad   = route(place1, at(20_300, 1_000), at(20_300, 100), at(20_600, 0), at(30_000, 0), at(40_000, 0))
)

func seconds(s float64) time.Duration { return time.Duration(s * float64(time.Second)) }

func TestDetourLeavesAndJoinsTheRoad(t *testing.T) {
	line := NewLine(drive(motorway...), 61_000)
	if line.Drive() != line.there.points[5].Drive || line.Meters(0, line.Drive()) != 61_000 || line.Meters(seconds(500), seconds(1000)) != 10_166 {
		t.Errorf("the road takes %v and has %d m, %d m in the middle", line.Drive(), line.Meters(0, line.Drive()), line.Meters(seconds(500), seconds(1000)))
	}
	from, to := line.Before(seconds(1250-8*60)), line.After(seconds(1250+8*60))
	if from.Drive.Round(time.Second) != 500*time.Second || to.Drive.Round(time.Second) != 2000*time.Second {
		t.Errorf("the questions are about %v and %v, want corners of the line", from.Drive, to.Drive)
	}
	in, left, ok := line.Leave(toStop, from.Drive)
	if !ok || left.Round(time.Second) != 1000*time.Second || len(in.Points) != 4 || in.Points[0].Drive != 0 || in.Points[0].LonLat != motorway[2] || in.Drive != in.Points[3].Drive {
		t.Fatalf("the way to the stop leaves the road at %v (%v): %+v", left, ok, in)
	}
	if in.Meters < 5_800 || in.Meters > 5_900 { // 283 + 800 + 4,800
		t.Errorf("it has %d m", in.Meters)
	}
	out, back, ok := line.Join(toRoad, to.Drive, left)
	if !ok || back.Round(time.Second) != 1030*time.Second || len(out.Points) != 4 || out.Points[3].LonLat != at(20_600, 0) || out.Points[0].LonLat != place1 {
		t.Fatalf("the way back joins the road at %v (%v): %+v", back, ok, out)
	}

	// Another road can use both, if it passes the same places in this direction.
	leaves := func(points []routing.Point) (l, j time.Duration, ok bool) {
		line := NewLine(points, 1)
		l, first := line.Leaves(in.Points[0].LonLat, in.Points[1].LonLat, 0, line.Drive())
		j, second := line.Joins(out.Points[2].LonLat, out.Points[3].LonLat, l, line.Drive())
		return l, j, first && second
	}
	if l, j, ok := leaves(drive(at(15_000, 3_000), at(15_000, 0), at(20_000, 5), at(30_000, 0), at(30_000, 9_000))); !ok || l.Round(time.Second) != 400*time.Second || j <= l {
		t.Errorf("a road that shares this part leaves at %v and joins at %v (%v)", l, j, ok)
	}
	for name, points := range map[string][]routing.Point{
		"other side of the motorway": drive(at(60_000, 12), at(0, 12)),
		"road over a bridge":         drive(at(20_000, -9_000), at(20_000, 9_000)),
		"road that begins later":     drive(at(20_300, 0), at(60_000, 0)),
	} {
		if l, j, ok := leaves(points); ok {
			t.Errorf("a %s uses the detour from %v to %v", name, l, j)
		}
	}
}

func TestRefusedDetours(t *testing.T) {
	line := NewLine(drive(motorway...), 60_000)
	for name, r := range map[string]routing.Route{
		"begins elsewhere":      route(at(10_000, 100), at(20_000, 100), place1),
		"turns around at once":  route(at(10_000, 0), at(5_000, 0), at(5_000, 1_000), place1),
		"on the other side":     route(at(10_000, 20), at(1_000, 20), at(1_000, 1_000), place1),
		"U-turn on the way":     route(at(10_000, 0), at(20_000, 0), at(15_000, 0), at(15_000, 1_000), place1),
		"U-turn to other lanes": route(at(10_000, 0), at(20_000, 0), at(15_000, 20), at(15_000, 1_000), place1),
	} {
		if rest, left, ok := line.Leave(r, seconds(500)); ok {
			t.Errorf("a way to a stop that %s is fine: leaves at %v, %+v", name, left, rest)
		}
	}
	for name, r := range map[string]routing.Route{
		"ends elsewhere":           route(place1, at(30_000, 1_000), at(40_000, 100)),
		"comes from the wrong way": route(place1, at(50_000, 1_000), at(50_000, 0), at(40_000, 0)),
	} {
		if rest, back, ok := line.Join(r, seconds(2000), seconds(1000)); ok {
			t.Errorf("a way back that %s is fine: joins at %v, %+v", name, back, rest)
		}
	}
	if _, back, ok := line.Join(toRoad, seconds(2000), seconds(2100)); ok {
		t.Errorf("a way back that ends before the vehicle has left is fine: %v", back)
	}
}

// A rest area on the other side: the driver turns around at the next junction,
// and again at the one before the stop. He must not drive a part of the road
// twice in the plan, so the way back ends where he has left it.
func TestStopOnTheOtherSide(t *testing.T) {
	line := NewLine(drive(motorway...), 60_000)
	place := at(25_000, 80)
	in, left, ok := line.Leave(route(at(10_000, 0), at(20_000, 0), at(30_000, 0), at(30_200, -200), at(30_300, 20), at(26_000, 20), place), seconds(500))
	if !ok || left.Round(time.Second) != 1500*time.Second {
		t.Fatalf("leaves at %v (%v)", left, ok)
	}
	out, back, ok := line.Join(route(place, at(24_000, 20), at(19_000, 20), at(18_900, -200), at(19_300, 0), at(30_000, 0), at(35_000, 0), at(40_000, 0)), seconds(2000), left)
	if !ok || back < left || back > left+seconds(300) {
		t.Errorf("joins at %v (%v), want at or soon after %v", back, ok, left)
	}
	if extra := in.Drive + out.Drive - (back - left); extra < 15*time.Minute || extra > 20*time.Minute { // 5 km back, 6 km back, 11 km there again
		t.Errorf("that takes %v longer", extra)
	}
}

// On an ordinary road, a driver can also turn into a stop on the left.
func TestStopRightAtTheLine(t *testing.T) {
	line := NewLine(drive(motorway...), 60_000)
	in, left, ok := line.Leave(route(at(10_000, 0), at(20_000, 0), at(25_000, 5)), seconds(500))
	if !ok || in.Points != nil || in.Drive != 0 || left.Round(time.Second) != 1250*time.Second {
		t.Errorf("leaves at %v (%v) with %+v, want no way at all", left, ok, in)
	}
	// Its lanes can lead back a bit.
	if _, _, ok := line.Leave(route(at(10_000, 0), at(25_000, 0), at(24_970, 30)), seconds(500)); !ok {
		t.Error("a sharp turn into a fuel station is refused")
	}
}

// A degree of longitude has fewer metres in the north, so the length of a line
// depends a bit on the direction. On a long road that adds up, and it must
// not matter at its far end.
func TestDetourAtTheEndOfALongRoad(t *testing.T) {
	move := func(p routing.LonLat) routing.LonLat { return routing.LonLat{Lon: p.Lon + 6, Lat: p.Lat + 3} }
	points := []routing.LonLat{at(0, 0)}
	for _, p := range motorway {
		points = append(points, move(p))
	}
	line := NewLine(drive(points...), 700_000)
	moved := func(r routing.Route) routing.Route {
		for i := range r.Points {
			r.Points[i].LonLat = move(r.Points[i].LonLat)
		}
		return r
	}
	begin := line.there.points[2].Drive
	in, left, ok := line.Leave(moved(route(at(10_000, 0), at(20_000, 0), at(20_200, 200), place1)), begin)
	if !ok || len(in.Points) != 3 {
		t.Fatalf("leaves at %v (%v)", left, ok)
	}
	if out, back, ok := line.Join(moved(route(place1, at(20_300, 100), at(20_600, 0), at(30_000, 0), at(40_000, 0))), line.there.points[5].Drive, left); !ok || back < left || len(out.Points) != 3 {
		t.Errorf("joins at %v (%v)", back, ok)
	}
}
