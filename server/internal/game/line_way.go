package game

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/binary"
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// What a train, a plane or a boat meets on its way. For each trip, the player has one choice out of three.
// All stops are known before, so they are a part of the time that a trip takes, and nothing has to happen
// when one of them comes. Only the place on the map knows that it stands there, see wayAt.

// tripStay is a stop on a trip, as it is stored.
type tripStay struct {
	Kind   string    `json:"kind"`
	Where  string    `json:"where"`
	Meters int64     `json:"meters"` // from the first stop of the line
	Part   float64   `json:"part"`   // of the way of this trip that is behind it then, from 0 to 1
	Ms     int64     `json:"ms"`     // real time
	Price  sim.Money `json:"price"`

	By     *StayBy `json:"by,omitempty"`     // for whom it waits
	Before int     `json:"before,omitempty"` // how many are in front of it
	Ups    []int64 `json:"ups,omitempty"`    // so many ms after its beginning, one of them has gone
}

// stands is how long a trip stops on its way as planned.
func (t carrierTrip) stands() (d time.Duration) {
	for _, s := range t.stays {
		d += ms(s.Ms)
	}
	return d
}

// plateaus calls a function for each stop, with the parts of the driving time between which the trip
// stands there.
func (t carrierTrip) plateaus(each func(s tripStay, from, to float64)) {
	moves, before := float64(t.drive-t.stands()), 0.0
	for _, s := range t.stays {
		from := s.Part*moves + before
		before += float64(ms(s.Ms))
		each(s, from/float64(t.drive), (from+float64(ms(s.Ms)))/float64(t.drive))
	}
}

// nearly is for parts that are the same but for the last digits.
const nearly = 1e-9

// wayAt returns how much of the way is behind a trip after some part of its driving time.
func (t carrierTrip) wayAt(part float64) float64 {
	if len(t.stays) == 0 {
		return part
	}
	moves, stood, at := float64(t.drive-t.stands()), 0.0, -1.0
	t.plateaus(func(s tripStay, from, to float64) {
		if part > from-nearly && part < to+nearly {
			at = s.Part
		} else if part >= to {
			stood += float64(ms(s.Ms))
		}
	})
	if at >= 0 {
		return at
	}
	return max(0, min((part*float64(t.drive)-stood)/moves, 1))
}

// partAt is the other way round: after which part of its driving time a trip has some of the way behind
// it, and the stops at that place, too.
func (t carrierTrip) partAt(way float64) float64 {
	if len(t.stays) == 0 {
		return way
	}
	at := way * float64(t.drive-t.stands())
	for _, s := range t.stays {
		if s.Part <= way {
			at += float64(ms(s.Ms))
		}
	}
	return min(at/float64(t.drive), 1)
}

// LineWorks are works on a railway.
type LineWorks struct {
	StartsAt int64  `json:"startsAt"` // the day
	Where    string `json:"where"`
	Meters   int64  `json:"meters"`
	Lasts    int64  `json:"lasts"` // that a train waits there
}

// StayView is a stop that the quote knows.
type StayView struct {
	Kind   string    `json:"kind"`
	Where  string    `json:"where"`
	Meters int64     `json:"meters"`
	Lasts  int64     `json:"lasts"`
	Price  sim.Money `json:"price"`

	StartsAt int64   `json:"startsAt"`
	By       *StayBy `json:"by"`     // for whom it waits, the same id as in the movements. Null for works, snow, ice and the bridge.
	Before   int     `json:"before"` // how many are in front of it in the queue
}

type WayPlan struct {
	Mode    string       `json:"mode"`
	Options []ModeOption `json:"options"`
	Stays   []StayView   `json:"stays"`
	Wind    *int         `json:"wind"`   // km/h, positive if it helps. Null for all but planes.
	Slower  *string      `json:"slower"` // fog, ice or waves, null for most

	NightFee sim.Money `json:"nightFee"` // a part of the cost, 0 for most

	// Only for a plane, null for all others.
	Best    *BestHeight `json:"best"`
	Ice     *IcePlan    `json:"ice"`     // null without any
	StormMs int64       `json:"stormMs"` // it flies round storms, a part of the flight in real time
	Air     []AirPiece  `json:"air"`     // from the start to the goal
}

// ModeOption is the same trip with one of the three choices.
type ModeOption struct {
	ID        string    `json:"id"`
	Cost      sim.Money `json:"cost"`
	ArrivesAt int64     `json:"arrivesAt"`
	Energy    int       `json:"energy"`
	Burns     sim.Money `json:"burns"` // what that energy is worth today, also if it is in the tank already

	More sim.Money `json:"more"` // what the trip costs more in all than with the chosen one, also because of late loads. Less than 0 if it is cheaper

	// Only for a plane, null or 0 for all others.
	High      *int  `json:"high"` // metres
	Wind      *int  `json:"wind"` // km/h, positive if it helps
	IceMeters int64 `json:"iceMeters"`
}

// dayLuck is the luck of a line on a day, which always is the same. It is no secret as such, but it
// comes from a secret number, so nobody can work out other days.
func (g *Game) dayLuck(l line, what string, at int64) *rand.Rand {
	h := hmac.New(sha256.New, g.fuelSecret)
	fmt.Fprintf(h, "way %s %s %d", l.id, what, at)
	sum := h.Sum(nil)
	return rand.New(rand.NewPCG(binary.BigEndian.Uint64(sum), binary.BigEndian.Uint64(sum[8:])))
}

// worksOn returns the works on a railway on a day of the game.
func (g *Game) worksOn(l line, day int) *sim.Stay {
	if l.kind.Every == 0 { // no railway
		return nil
	}
	if s, has := l.kind.Way.WorksOn(g.dayLuck(l, "works", int64(day))); has {
		return &s
	}
	return nil
}

func (g *Game) lineWorks(l line) []LineWorks {
	list, today := []LineWorks{}, g.clock.Day(g.now())
	for day := today; day <= today+forecastDays; day++ {
		if s := g.worksOn(l, day); s != nil {
			list = append(list, LineWorks{g.clock.DayStart(day).UnixMilli(), s.Spot.Name, s.Spot.Meters, g.clock.Real(s.Takes).Milliseconds()})
		}
	}
	return list
}

// hourOf is the hour of the game at a moment.
func (g *Game) hourOf(at time.Time) int { return g.clock.Game(at).UTC().Hour() }

// course is the direction from one point to another, in degrees from north.
func course(a, b [2]float64) float64 {
	return math.Atan2((b[0]-a[0])*math.Cos((a[1]+b[1])/2*math.Pi/180), b[1]-a[1]) * 180 / math.Pi
}

// planStays works out the stops of a trip, whose moving time is known already, and adds them to its price.
// It returns how much longer it takes because of them, in real time.
func (g *Game) planStays(ctx context.Context, q querier, p *CarrierPlan, m sim.WayMode, moves time.Duration, cargo []string) (sum time.Duration, err error) {
	if p.stays, err = g.staysOn(ctx, q, p, m, moves, cargo); err != nil {
		return 0, err
	}
	for _, x := range p.stays {
		p.Cost, sum = p.Cost+x.Price, sum+ms(x.Ms)
	}
	run := g.runs(carrierTrip{atAnchor: p.atAnchor}, tripLeg{At: p.departs.UnixMilli(), Ms: (g.clock.Real(moves) + sum).Milliseconds(), Stays: p.stays})
	stood := time.Duration(0)
	for _, x := range p.stays {
		starts := run.when(time.Duration(float64(run.moves())*x.Part) + stood)
		stood += ms(x.Ms)
		p.Way.Stays = append(p.Way.Stays, StayView{x.Kind, x.Where, x.Meters, x.Ms, x.Price, starts.UnixMilli(), x.By, x.Before})
	}
	return sum, nil
}

// staysOn is the same without changing the plan, but it keeps the places that the trip needs and whether there is one
// for it. They are for the last duration that somebody has asked for.
func (g *Game) staysOn(ctx context.Context, q querier, p *CarrierPlan, m sim.WayMode, moves time.Duration, cargo []string) (stays []tripStay, err error) {
	k, l := p.line.kind, p.line
	sky, err := g.outlook(ctx, q, l, p.from, p.departs)
	if err != nil {
		return nil, err
	}
	if p.taken == nil {
		if p.taken, err = g.takenOn(ctx, q, l, 0); err != nil {
			return nil, err
		}
	}
	taken := p.taken
	if k.Air != nil && len(runwaysAt(p.from)) < 2 { // from an airport whose only runway is closed, nobody takes off
		taken = func(s sim.Slot) *sim.Who {
			if space, stop, _ := s.Space(); space == sim.Runway && stop == p.from && g.closedNow().at(stop, g.clock.At(s.Starts())) != nil {
				return &sim.Who{Kind: "closed"}
			}
			return p.taken(s)
		}
	}
	if !k.Way.HasOthers {
		taken = func(sim.Slot) *sim.Who { return nil }
	}
	run := g.runOf(l, p.from, p.to, p.departs, moves, p.unload, p.atAnchor, p.cranes)
	run.Stands = p.stand
	var fixed fixedStops
	switch {
	case k.Air != nil:
		at := sim.WaySpot{Name: p.from}
		if run.IsBack {
			at.Meters = l.way.Meters
		}
		fixed.ice = k.Way.AirStays(sky.Kind, sky.degrees, at)
	case k.Water != nil:
		fixed.river = sim.RiverStops{Bridge: k.Water.NeedsWater(p.startCm, slices.Contains(cargo, "containers")), Lock: k.Water.NeedsLock(p.startCm)}
	case k.Sea != nil:
		run.Pace, fixed.river = p.pace, sim.RiverStops{Storms: p.storms}
	default:
		fixed.rail = k.Way.RailStays(g.worksOn(l, g.clock.Day(p.departs)), sky.Kind)
	}
	found := g.findPlace(l, run, m, fixed, taken)
	p.slots, p.isFull = found.Slots, !found.IsOk
	return l.staysOf(g, run, found), nil
}

// stopName is the name of a stop for people.
func (g *Game) stopName(l line, stop string) string {
	if l.alternate != nil && l.alternate.ID == stop {
		return l.alternate.Name
	}
	return g.placeOf(stop).Name
}

// isNightAt reports whether it is night at a stop where a take-off or a landing costs more then.
func (g *Game) isNightAt(l line, stop string, at time.Time) bool {
	h := g.hourOf(at)
	return stop == l.nightStop && (h >= nightFrom || h < nightTo)
}

const nightFrom, nightTo = 23, 6 // hours

// planCarrier works a trip out with the choice of the player, and shows the other two beside it.
func (g *Game) planCarrier(ctx context.Context, q querier, companyID, carrierID int64, order CarrierOrder) (CarrierPlan, error) {
	p, err := g.planOne(ctx, q, companyID, carrierID, order)
	if err != nil {
		return p, err
	}
	var plans []CarrierPlan
	for _, m := range p.line.kind.Way.Modes {
		other := p
		if m.ID != p.Way.Mode {
			order.Mode = m.ID
			if other, err = g.planOne(ctx, q, companyID, carrierID, order); err != nil {
				return p, err
			}
		}
		o := ModeOption{ID: m.ID, Cost: other.Cost, ArrivesAt: other.ArrivesAt, Energy: other.Energy.Needs, Burns: p.line.kind.Machine.Energy.Costs(other.Energy.Needs, other.Energy.Per100), More: other.total() - p.total()}
		if p.line.kind.Air != nil {
			if o.High, o.Wind = new(int(m.High)), other.Way.Wind; other.Way.Ice != nil {
				o.IceMeters = other.Way.Ice.Meters
			}
		}
		p.Way.Options, plans = append(p.Way.Options, o), append(plans, other)
	}
	if p.line.kind.Air != nil {
		p.Way.Best = bestOf(plans)
	}
	if p.Sea == nil || !p.Sea.IsStorm {
		return p, nil
	}
	order.Mode = p.Way.Mode
	for _, s := range sim.Storms {
		other := p
		if s != p.Sea.Storm {
			order.Storm = s
			if other, err = g.planOne(ctx, q, companyID, carrierID, order); err != nil {
				return p, err
			}
		}
		p.Sea.Options = append(p.Sea.Options, StormOption{s, other.DepartsAt, other.ArrivesAt, other.Cost, other.Why, other.Risks[0].Chance, other.Risks[0].CostsAtMost, other.Risks[0].LateAtMost})
	}
	return p, nil
}
