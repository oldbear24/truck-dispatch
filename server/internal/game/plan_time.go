package game

import (
	"time"

	"github.com/oldbear24/truck-dispatch/server/internal/sim"
)

// StepKind is what a truck does in one step of its plan.
type StepKind string

const (
	StepLoad  StepKind = "load"
	StepDrive StepKind = "drive" // empty
	StepRest  StepKind = "rest"  // only in a draft. In a plan, the step after it begins later.
)

// TimeView says how sure it is that a load arrives in time. All of it is real time.
type TimeView struct {
	SpareMs int64     `json:"spareMs"` // between the arrival and the deadline. Negative if it is late.
	Parts   TimeParts `json:"parts"`   // where the time from the departure to the arrival goes
	Reason  *Delay    `json:"reason"`  // null if it is in time
}

type TimeParts struct {
	EmptyMs    int64 `json:"emptyMs"`    // the drive to the load
	LoadingMs  int64 `json:"loadingMs"`  // and unloading
	DrivingMs  int64 `json:"drivingMs"`  // with the load
	BreaksMs   int64 `json:"breaksMs"`   // short ones of the driver
	RestsMs    int64 `json:"restsMs"`    // the nights of the driver on the way
	WorkshopMs int64 `json:"workshopMs"` // service, new parts and repairs
	OtherMs    int64 `json:"otherMs"`    // for example fuel, another trailer, or a jam
}

// Delay is what takes the most time of all that makes a load late.
type Delay struct {
	What DelayKind `json:"what"`
	Step *int      `json:"step"` // which one it is, counted from 0 in the whole plan with the draft at its end. Null for the trip on the road.
	Ms   int64     `json:"ms"`   // how long that takes
}

type DelayKind string

const (
	// The load would be in time if the truck could begin with it now.
	DelayTrip   DelayKind = "trip"   // the one that the truck is on
	DelayBefore DelayKind = "before" // an earlier step
	DelayPause  DelayKind = "pause"  // the rest that the player has put into the plan before a step

	// It would not.
	DelayEmpty    DelayKind = "empty"
	DelayLoading  DelayKind = "loading"
	DelayBreaks   DelayKind = "breaks"
	DelayRests    DelayKind = "rests"
	DelayWorkshop DelayKind = "workshop"
	DelayOther    DelayKind = "other"
	DelayRoad     DelayKind = "road" // it is simply too far
)

// partsOf says where the time of a trip goes.
func (g *Game) partsOf(p plan) (t TimeParts) {
	for _, s := range p.segments {
		took := g.clock.Real(s.End - s.Start).Milliseconds()
		switch s.Kind {
		case sim.Drive:
			if p.freight != nil && !p.legs[s.Leg].Loaded {
				t.EmptyMs += took
			} else {
				t.DrivingMs += took
			}
		case sim.Load, sim.Unload:
			t.LoadingMs += took
		case sim.Break:
			t.BreaksMs += took
		case sim.Rest:
			t.RestsMs += took
		case sim.Shop, sim.Service, sim.Repair:
			t.WorkshopMs += took
		default:
			t.OtherMs += took
		}
	}
	return t
}

// times looks at all loads of a plan. The truck is free for the first step at some time, and
// until then on a trip or without work.
func (g *Game) times(free time.Time, onTrip bool, plans []plan) []*TimeView {
	list := make([]*TimeView, len(plans))
	now := g.now()
	for i, p := range plans {
		if p.freight == nil {
			continue
		}
		arrives := p.arrives(g.clock)
		v := &TimeView{SpareMs: p.freight.dueAt.Sub(arrives).Milliseconds(), Parts: g.partsOf(p)}
		if list[i] = v; v.SpareMs >= 0 {
			continue
		}
		v.Reason = &Delay{What: DelayRoad, Step: &i, Ms: v.Parts.DrivingMs}
		if now.Add(arrives.Sub(p.departs)).After(p.freight.dueAt) {
			longest := int64(0)
			for _, x := range []struct {
				what DelayKind
				ms   int64
			}{{DelayEmpty, v.Parts.EmptyMs}, {DelayRests, v.Parts.RestsMs}, {DelayBreaks, v.Parts.BreaksMs}, {DelayWorkshop, v.Parts.WorkshopMs}, {DelayOther, v.Parts.OtherMs}, {DelayLoading, v.Parts.LoadingMs}} {
				if x.ms > longest {
					v.Reason.What, v.Reason.Ms, longest = x.what, x.ms, x.ms
				}
			}
			// Without all of that, the drive alone would be too long.
			if now.Add(time.Duration(v.Parts.DrivingMs) * time.Millisecond).After(p.freight.dueAt) {
				v.Reason.What, v.Reason.Ms = DelayRoad, v.Parts.DrivingMs
			}
			continue
		}
		v.Reason.Ms = 0
		longest := func(what DelayKind, step *int, took time.Duration) {
			if ms := took.Milliseconds(); ms > v.Reason.Ms {
				*v.Reason = Delay{what, step, ms}
			}
		}
		if onTrip {
			longest(DelayTrip, nil, free.Sub(now))
		}
		before := free
		if now.After(before) {
			before = now
		}
		for j, q := range plans[:i+1] {
			longest(DelayPause, &j, q.departs.Sub(before))
			if before = q.arrives(g.clock); j < i {
				longest(DelayBefore, &j, before.Sub(q.departs))
			}
		}
	}
	return list
}
