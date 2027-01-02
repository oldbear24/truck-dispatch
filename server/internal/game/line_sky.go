package game

import (
	"cmp"
	"context"
	"maps"
	"math"
	"slices"
	"time"

	"github.com/jackc/pgx/v5"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// The air along the way of a flight, as everybody can know it before the departure: the real weather of today, and the
// forecasts of the days after it. Nobody ever learns the real weather of a later day from a plan.

// AirPiece is a part of the way with one weather, for the side view of a flight.
type AirPiece struct {
	FromMeters  int64            `json:"fromMeters"` // from the start of the flight
	ToMeters    int64            `json:"toMeters"`
	At          int64            `json:"at"` // when the plane comes there
	Region      string           `json:"region"`
	Kind        sim.Sky          `json:"kind"`
	Temperature int              `json:"temperature"`
	Sure        string           `json:"sure"`      // now, tomorrow or later
	FreezesAt   int              `json:"freezesAt"` // metres, above that it is colder than 0. 0 on a cold day.
	Layers      []sim.CloudLayer `json:"layers"`
	Ground      sim.Wind         `json:"ground"`
	Middle      sim.Wind         `json:"middle"`
	High        sim.Wind         `json:"high"`
	Storm       bool             `json:"storm"` // it flies round one here
}

// IcePlan is the ice on a flight at the chosen height.
type IcePlan struct {
	Meters int64     `json:"meters"`
	Price  sim.Money `json:"price"` // a part of the cost
}

// BestHeight is what we would choose, with the reason.
type BestHeight struct {
	Mode string `json:"mode"`
	Why  string `json:"why"` // late, ice, wind, fuel, or same if the usual one is as good
}

const (
	airStep     = 5_000.0  // metres from one look at the map to the next
	shortestAir = 20_000.0 // a shorter piece joins the one before it

	sameHeight = 5 * sim.Euro // a better one that saves less is none
	windCounts = 5            // km/h
)

// stretch is a part of a way in one region of the weather.
type stretch struct {
	region   string
	from, to float64 // metres from the start of the flight
}

// stretches cuts the way of a flight by the regions of the cities next to it. Cities behind a closed border do not count.
func (g *Game) stretches(l line, from, to string, meters float64) (list []stretch) {
	type place struct {
		at     [2]float64
		region string
	}
	var near []place
	for _, id := range slices.Sorted(maps.Keys(g.atlas)) {
		if r := regionOf(id); r != "" && g.isOpen(id) {
			near = append(near, place{[2]float64{g.atlas[id].lon, g.atlas[id].lat}, r})
		}
	}
	a, b := l.position(from), l.position(to)
	at := func(m float64) [2]float64 {
		switch part := m / meters; {
		case from == l.stops[0] && to == l.stops[1]:
			return l.way.At(m)
		case from == l.stops[1] && to == l.stops[0]:
			return l.way.At(float64(l.way.Meters) - m)
		default:
			return [2]float64{a[0] + (b[0]-a[0])*part, a[1] + (b[1]-a[1])*part}
		}
	}
	for m := 0.0; m < meters && len(near) > 0; m += airStep {
		end := min(m+airStep, meters)
		here := at((m + end) / 2)
		narrow := math.Cos(here[1] * math.Pi / 180) // one degree to the east is shorter than one to the north
		far := func(p place) float64 { return math.Hypot((p.at[0]-here[0])*narrow, p.at[1]-here[1]) }
		x := slices.MinFunc(near, func(x, y place) int { return cmp.Compare(far(x), far(y)) })
		if n := len(list); n > 0 && list[n-1].region == x.region {
			list[n-1].to = end
		} else {
			list = append(list, stretch{x.region, m, end})
		}
	}
	for i := 0; i < len(list) && len(list) > 1; i++ {
		if list[i].to-list[i].from >= shortestAir {
			continue
		}
		if i == 0 {
			list[1].from = list[0].from
		} else {
			list[i-1].to = list[i].to
		}
		list = slices.Delete(list, i, i+1)
		i = -1 // two of the same region can lie beside each other now
		for k := 0; k+1 < len(list); k++ {
			if list[k].region == list[k+1].region {
				list[k].to = list[k+1].to
				list = slices.Delete(list, k+1, k+2)
				k--
			}
		}
	}
	return list
}

// knownSky is the weather of a day in a region as players know it.
type knownSky struct {
	Kind    sim.Sky
	Degrees int
}

// knownSkies reads what players know of some regions from a day on: that of today, and the forecasts after it.
func (g *Game) knownSkies(ctx context.Context, q querier, regions []string, from int) (map[string]map[int]knownSky, error) {
	today := g.clock.Day(g.now())
	rows, err := q.Query(ctx, `SELECT region, day, CASE day - $3::int WHEN 1 THEN late_kind WHEN 2 THEN early_kind ELSE kind END, CASE day - $3::int WHEN 1 THEN late_temperature WHEN 2 THEN early_temperature ELSE temperature END
		FROM weather WHERE region = ANY ($1) AND day >= $2 AND day <= $3::int + $4::int`, regions, min(from, today), today, forecastDays)
	if err != nil {
		return nil, err
	}
	known := map[string]map[int]knownSky{}
	var region string
	var day int
	var s knownSky
	_, err = pgx.ForEachRow(rows, []any{&region, &day, &s.Kind, &s.Degrees}, func() error {
		if known[region] == nil {
			known[region] = map[int]knownSky{}
		}
		known[region][day] = s
		return nil
	})
	return known, err
}

// airAlong is the air of a flight, for the rules and for the page.
func (g *Game) airAlong(ctx context.Context, q querier, p *CarrierPlan) (pieces []sim.AirPiece, views []AirPiece, err error) {
	if p.line.kind.Way.IsCalm {
		return nil, nil, nil
	}
	meters, a := p.meters(), p.line.kind.Air
	list := g.stretches(p.line, p.from, p.to, meters)
	var regions []string
	for _, x := range list {
		regions = append(regions, x.region)
	}
	known, err := g.knownSkies(ctx, q, regions, g.clock.Day(p.departs))
	if err != nil {
		return nil, nil, err
	}
	today := g.clock.Day(g.now())
	for i, x := range list {
		at := p.departs.Add(g.clock.Real(a.UpAndDown/2 + time.Duration(x.from/1000/a.Kmh*float64(time.Hour))))
		day := g.clock.Day(at)
		sky, ok := known[x.region][day]
		for back := day - 1; !ok && back >= today; back-- { // so far ahead, nobody knows more than that
			sky, ok = known[x.region][back]
		}
		if !ok {
			sky = knownSky{sim.Clear, 15} // the server is late
		}
		air := sim.AirDay{Kind: sky.Kind, Season: sim.DateOf(day).Season, Next: known[x.region][day+1].Kind, Luck: g.airLuck(day)}.
			At(g.clock.Game(at).Sub(g.clock.Game(g.clock.DayStart(day))))
		piece := sim.AirPiece{Meters: x.to - x.from, Air: air, Degrees: sky.Degrees, Ends: i == 0 || i == len(list)-1}
		pieces = append(pieces, piece)
		layers := air.Layers
		if layers == nil {
			layers = []sim.CloudLayer{}
		}
		views = append(views, AirPiece{FromMeters: int64(x.from), ToMeters: int64(x.to), At: at.UnixMilli(), Region: x.region, Kind: sky.Kind, Temperature: sky.Degrees,
			Sure: []string{"now", "tomorrow", "later"}[max(0, min(day-today, forecastDays))], FreezesAt: int(math.Round(piece.Freezes())), Layers: layers,
			Ground: short(air.Ground), Middle: short(air.Middle), High: short(air.High), Storm: piece.Storm() > 0})
	}
	return pieces, views, nil
}

// short leaves out what nobody can see.
func short(w sim.Wind) sim.Wind {
	return sim.Wind{From: math.Round(w.From*10) / 10, Kmh: math.Round(w.Kmh*10) / 10}
}

// total is what a plan costs the company in all: with the energy that is in the tank already, and with what customers
// take off for loads that come too late.
func (p CarrierPlan) total() sim.Money {
	sum := p.Cost - p.Energy.Price + p.line.kind.Machine.Energy.Costs(p.Energy.Needs, p.Energy.Per100)
	if p.Result != nil {
		sum += p.Result.LateCosts
	}
	return sum
}

// bestOf says which of the plans for the three heights is the best one, and why. Those that are not possible only count
// if none is.
func bestOf(plans []CarrierPlan) *BestHeight {
	list := slices.DeleteFunc(slices.Clone(plans), func(p CarrierPlan) bool { return p.Why != nil })
	if len(list) == 0 {
		list = slices.Clone(plans)
	}
	slices.SortStableFunc(list, func(a, b CarrierPlan) int { return cmp.Compare(a.total(), b.total()) })
	usual := slices.IndexFunc(list, func(p CarrierPlan) bool { return p.Way.Mode == sim.UsualMode })
	if usual > 0 && list[usual].total()-list[0].total() <= sameHeight && len(list[usual].Late) <= len(list[0].Late) {
		return &BestHeight{sim.UsualMode, "same"}
	}
	best := list[0]
	if len(list) == 1 {
		return &BestHeight{best.Way.Mode, "fuel"}
	}
	other := list[max(usual, 1)] // the usual one, or the next best one if that is the best itself
	ice := func(p CarrierPlan) sim.Money {
		if p.Way.Ice == nil {
			return 0
		}
		return p.Way.Ice.Price
	}
	why := "fuel"
	switch saves := other.total() - best.total(); {
	case len(best.Late) < len(other.Late):
		why = "late"
	case saves <= sameHeight:
		why = "same"
	case 2*(ice(other)-ice(best)) >= saves:
		why = "ice"
	case *best.Way.Wind-*other.Way.Wind >= windCounts:
		why = "wind"
	}
	return &BestHeight{best.Way.Mode, why}
}
