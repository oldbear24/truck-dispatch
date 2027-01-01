package sim

import (
	"math"
	"slices"
	"time"
)

// How an own carrier finds its place among the others. Each function here works out when it can leave, where
// it waits on its way and for whom, and which cells it needs for that.

// The kinds of stops for others. StayPassing, StayQueue and StayOncoming are among them, too.
const (
	StayTrack   = "track"   // all tracks of the terminal are taken before the departure
	StayAhead   = "ahead"   // a slower train is in front
	StaySignal  = "signal"  // all tracks at the goal are taken
	StayHolding = "holding" // the runway at the goal is taken, so a plane flies in circles
	StayBerth   = "berth"   // another boat is at the crane, before the departure or at the goal
)

const (
	// LongestWait is the most that others can make a trip longer, in percent.
	LongestWait = 25

	headway     = 4 * time.Minute  // between two trains
	letsPass    = 40 * time.Minute // a cheap train also waits for everything that comes so soon
	longHolding = 8 * time.Minute  // in the air. Everything else is waited on the ground.
)

// Run is a trip that looks for its place.
type Run struct {
	Starts Moment        // when it could leave
	Moves  time.Duration // for the whole way, or for the rest of it, without any stop
	IsBack bool          // from the second stop to the first one
	Meters int64
	From   string // stops
	To     string
	Loads  time.Duration // before the departure
	Unload time.Duration

	Stands int // the stand of a plane, which is the best one. 0 for none.

	// Behind is how much of the way is behind it already, from 0 to 1. Such a trip is on its way: it has left its
	// start long ago, and it goes on however long it has to wait.
	Behind     float64
	IsUnderway bool

	// After is when it has moved and waited for so long, for a boat that rests in the nights. Nil goes on all the time.
	After func(start Moment, moved time.Duration) Moment
}

func (r Run) after(start Moment, moved time.Duration) Moment {
	if r.After == nil {
		return start.Add(moved)
	}
	return r.After(start, moved)
}

const forEver = 30 * 24 * time.Hour

// most is how long others may keep it waiting.
func (r Run) most() time.Duration {
	if r.IsUnderway {
		return forEver
	}
	return (r.Moves + r.Unload) * LongestWait / 100
}

// gone is how long it has moved when it comes to a place.
func (r Run) gone(meters int64) time.Duration {
	return time.Duration(float64(r.Moves) * (r.Part(meters) - r.Behind) / max(1-r.Behind, 1e-9))
}

// Part is how much of the way is behind it at a place.
func (r Run) Part(meters int64) float64 {
	if r.IsBack {
		meters = r.Meters - meters
	}
	return max(0, min(float64(meters)/float64(r.Meters), 1))
}

// inOrder are the places that it still comes to.
func (r Run) inOrder(spots []WaySpot) []WaySpot {
	list := make([]WaySpot, 0, len(spots))
	for _, s := range spots {
		if s = s.on(r.IsBack); !r.IsUnderway || r.Part(s.Meters) > r.Behind {
			list = append(list, s)
		}
	}
	if spots = list; r.IsBack {
		slices.Reverse(spots)
	}
	return spots
}

func (r Run) ends() (start, goal WaySpot) {
	if r.IsBack {
		return WaySpot{Name: r.From, Meters: r.Meters}, WaySpot{Name: r.To, Meters: 0}
	}
	return WaySpot{Name: r.From, Meters: 0}, WaySpot{Name: r.To, Meters: r.Meters}
}

// Found is the place of a trip among the others.
type Found struct {
	Stays []Stay // in the order of the trip, with the fixed ones
	Slots []Slot
	IsOk  bool // it does not have to wait for too long

	waited time.Duration
}

func (f *Found) wait(kind string, at WaySpot, from, until Moment, by *Who) {
	if d := until.Sub(from); d > time.Duration(rounded) {
		f.Stays = append(f.Stays, Stay{Kind: kind, Spot: at, Takes: d, At: from, By: by})
		f.waited += d
	}
}

// PlanRail finds the way of a train. The fixed stops are works and snow.
func (w LineWay) PlanRail(r Run, trains []Other, m WayMode, fixed []Stay, taken Taken) (f Found) {
	first, last := r.ends()
	latest := r.Starts.Add(r.most())
	spots := append([]WaySpot{first}, append(r.inOrder(w.Spots), last)...)
	var by *Who
	start, track := r.Starts.up(Start.Cell), 0
	if r.IsUnderway {
		start = r.Starts
		if r.IsBack {
			spots[0].Meters = int64(float64(r.Meters) * (1 - r.Behind))
		} else {
			spots[0].Meters = int64(float64(r.Meters) * r.Behind)
		}
	}
	for ; !r.IsUnderway; start = start.Add(Start.Cell) {
		if start > latest+rounded {
			return f
		}
		if who := taken(Start.Slots(r.From, 1, start, Start.Cell)[0]); who != nil {
			by = who
			continue
		}
		when, n, who, ok := Track.free(taken, r.From, start.Add(-r.Loads), latest.Add(-r.Loads), r.Loads)
		if !ok {
			return f
		}
		if when > start.Add(-r.Loads) {
			by = who
			start = when.Add(r.Loads).up(Start.Cell).Add(-Start.Cell)
			continue
		}
		if until, who, _ := m.waits(trains, r, first, spots[1], start); who != nil && until > start {
			by = who
			start = max(start, until.up(Start.Cell).Add(-Start.Cell))
			continue
		}
		track = n
		break
	}
	if !r.IsUnderway {
		f.wait(StayTrack, first, r.Starts, start, by)
		f.Slots = append(Start.Slots(r.From, 1, start, Start.Cell), Track.Slots(r.From, track, start.Add(-r.Loads), r.Loads)...)
	}
	now := start
	for i, s := range spots[1:] {
		now = now.Add(r.gone(s.Meters) - r.gone(spots[i].Meters))
		if i == len(spots)-2 {
			break
		}
		for _, x := range fixed {
			if x.Spot.Name == s.Name {
				x.Spot, x.At = s, now
				f.Stays, now = append(f.Stays, x), now.Add(x.Takes)
			}
		}
		for f.waited <= r.most() {
			until, who, kind := m.waits(trains, r, s, spots[i+2], now)
			if who == nil {
				break
			}
			f.wait(kind, s, now, until, who)
			now = until
		}
	}
	when, n, who, ok := Track.free(taken, r.To, now, now.Add(r.most()-f.waited), r.Unload)
	if !ok {
		return f
	}
	f.wait(StaySignal, last, now, when, who)
	f.Slots = append(f.Slots, Track.Slots(r.To, n, when, r.Unload)...)
	f.IsOk = f.waited <= r.most()
	return f
}

// waits says until when a train has to wait at a place before it can go on to the next one, and for whom.
// Nobody waits for the trains of other players, because those can pass on the second track.
func (m WayMode) waits(trains []Other, r Run, at, next WaySpot, now Moment) (until Moment, by *Who, kind string) {
	if m.Passes == 0 {
		return now, nil, "" // everything passes it on the second track
	}
	there := now.Add(r.gone(next.Meters) - r.gone(at.Meters))
	until = math.MaxInt64
	for i, o := range trains {
		if o.IsBack != r.IsBack {
			continue
		}
		here, goal := o.when(at.Meters), o.when(next.Meters)
		x, what := Moment(0), StayPassing
		switch {
		case here > now-rounded && goal < there.Add(headway): // it would catch this one before the next place
			x = here.Add(headway)
		case here > now-rounded && m.Passes > 1 && here < now.Add(letsPass):
			x = here.Add(headway)
		case here <= now-rounded && now < here.Add(headway)-rounded: // it has just left
			x = here.Add(headway)
		case here <= now-rounded && there < goal.Add(headway)-rounded: // and this one would catch that
			x, what = now.Add(goal.Add(headway).Sub(there)), StayAhead
		}
		if x > now+rounded && x < until {
			until, by, kind = x, &trains[i].Who, what
		}
	}
	return until, by, kind
}

// PlanAir finds the slots of a plane for its take-off and its landing. It waits on the ground if its goal has none, and
// flies in circles only for a short time.
func (w LineWay) PlanAir(r Run, ice *Stay, taken Taken) (f Found) {
	first, last := r.ends()
	ready := r.Starts
	if r.IsUnderway {
		there := ready.Add(r.Moves)
		in, _, who, _ := Runway.free(taken, r.To, there.up(Runway.Cell), there.Add(forEver), Runway.Cell)
		f.wait(StayHolding, last, there, in, who)
		// On the ground, it waits beside the stand if that is not free yet. Nobody sends a plane away for that.
		at, n, _, _ := Stand.free(taken, r.To, in, in.Add(forEver), r.Unload)
		f.Slots, f.IsOk = append(Runway.Slots(r.To, 1, in, Runway.Cell), Stand.Slots(r.To, n, at, r.Unload)...), true
		return f
	}
	if ice != nil {
		ice.At = ready
		f.Stays, ready = append(f.Stays, *ice), ready.Add(ice.Takes)
	}
	before, ups := 0, []time.Duration(nil)
	var by *Who
	for start := ready.up(Runway.Cell); start <= ready.Add(r.most())+rounded; start = start.Add(Runway.Cell) {
		out := Runway.Slots(r.From, 1, start, Runway.Cell)
		if who := taken(out[0]); who != nil {
			if by = who; who.IsGoing {
				before, ups = before+1, append(ups, start.Add(Runway.Cell).Sub(ready))
			}
			continue
		}
		from := r.Stands
		if from == 0 || slices.ContainsFunc(Stand.Slots(r.From, from, start.Add(-r.Loads), r.Loads), func(s Slot) bool { return taken(s) != nil }) {
			var who *Who
			var ok bool
			if _, from, who, ok = Stand.free(taken, r.From, start.Add(-r.Loads), start.Add(-r.Loads), r.Loads); !ok {
				by = who
				continue
			}
		}
		there := start.Add(r.Moves)
		in, _, who, ok := Runway.free(taken, r.To, there.up(Runway.Cell), there.Add(longHolding), Runway.Cell)
		if !ok {
			by = who // there is no place at the goal either
			continue
		}
		_, to, whoStands, ok := Stand.free(taken, r.To, in, in, r.Unload)
		if !ok {
			by = whoStands
			continue
		}
		f.wait(StayQueue, first, ready, start, by)
		if n := len(f.Stays); n > 0 && f.Stays[n-1].Kind == StayQueue {
			f.Stays[n-1].Before, f.Stays[n-1].Ups = before, ups
		}
		f.wait(StayHolding, last, there, in, who)
		f.Slots = slices.Concat(out, Stand.Slots(r.From, from, start.Add(-r.Loads), r.Loads), Runway.Slots(r.To, 1, in, Runway.Cell), Stand.Slots(r.To, to, in, r.Unload))
		f.IsOk = f.waited <= r.most()
		return f
	}
	return f
}

// PlanRiver finds the way of a boat. Others can come towards it at the narrow places.
func (w LineWay) PlanRiver(r Run, needsBridge bool, taken Taken) (f Found) {
	first, last := r.ends()
	start := r.Starts
	if !r.IsUnderway {
		loading, n, by, ok := Berth.free(taken, r.From, r.Starts.Add(-r.Loads), r.Starts.Add(r.most()-r.Loads), r.Loads)
		if !ok {
			return f
		}
		start = loading.Add(r.Loads)
		f.wait(StayBerth, first, r.Starts, start, by)
		f.Slots = Berth.Slots(r.From, n, loading, r.Loads)
	}
	stood := time.Duration(0) // since the start
	for _, s := range r.inOrder(w.Spots) {
		now := r.after(start, r.gone(s.Meters)+stood)
		if s.Name == bridgeAt && needsBridge {
			takes := bridgeTakes / time.Duration(max(w.Quick, 1))
			f.Stays, stood = append(f.Stays, Stay{Kind: StayBridge, Spot: s, Takes: takes, At: now}), stood+takes
			now = r.after(start, r.gone(s.Meters)+stood)
		}
		// It can have to rest while it waits, so one cannot know at once until when.
		from, waits := now, time.Duration(0)
		var by *Who
		for {
			_, _, who, free := Narrow.free(taken, s.Name, now, now, w.narrow())
			if free {
				break
			}
			by, waits = who, waits+Narrow.Cell
			if f.waited+waits > r.most() {
				return f
			}
			now = r.after(start, r.gone(s.Meters)+stood+waits)
		}
		if f.wait(StayOncoming, s, from, from.Add(waits), by); waits > 0 {
			stood += waits
		}
		f.Slots = append(f.Slots, Narrow.Slots(s.Name, 1, now, w.narrow())...)
	}
	now := r.after(start, r.Moves+stood)
	when, n, by, ok := Berth.free(taken, r.To, now, now.Add(r.most()-f.waited), r.Unload)
	if !ok {
		return f
	}
	f.wait(StayBerth, last, now, when, by)
	f.Slots = append(f.Slots, Berth.Slots(r.To, n, when, r.Unload)...)
	f.IsOk = f.waited <= r.most()
	return f
}
