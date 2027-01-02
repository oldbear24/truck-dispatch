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
	letsPass    = 30 * time.Minute // a cheap train also waits for everything that comes so soon,
	isPolite    = 30 * time.Minute // but at one place only for so long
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

	// The company has a crane of its own there, and with it a place that nobody else uses. So it takes none of the
	// others and waits for none.
	OwnFrom, OwnTo bool

	// Behind is how much of the way is behind it already, from 0 to 1. Such a trip is on its way: it has left its
	// start long ago, and it goes on however long it has to wait.
	Behind     float64
	IsUnderway bool

	// IsFirst is for a plane with a fire on board. All others make room for it, and only those of players keep their slots.
	IsFirst bool

	// Pace is how fast it goes on each part of its way, or of the rest of it. Nil is always as fast.
	Pace Pace

	// After is when it has moved and waited for so long, for a boat that rests in the nights. Nil goes on all the time.
	After func(start Moment, moved time.Duration) Moment
}

// placeAt says who is at the places for loading at a stop, which is nobody at an own one.
func (r Run) placeAt(stop string, taken Taken) Taken {
	if r.isOwn(stop) {
		return func(Slot) *Who { return nil }
	}
	return taken
}

// slotsAt leaves out what it does not need from others, because it has a place of its own there.
func (r Run) slotsAt(stop string, slots []Slot) []Slot {
	if r.isOwn(stop) {
		return nil
	}
	return slots
}

func (r Run) isOwn(stop string) bool { return stop == r.From && r.OwnFrom || stop == r.To && r.OwnTo }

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

// Somebody who stood still on his way has lost his places, so others can keep him waiting once more. That is the
// most, as the tests measure it. A train has a limit of its own, because others can pass it on the second track.
const (
	trackAgain = 30 * time.Minute // until there is a track at the terminal
	boatAgain  = 4 * time.Hour
	planeAgain = time.Hour

	FirstAgain = 20 * time.Minute // for a plane that lands first. Only the planes of other players are before it.
)

// WaitsAgain is how much later a trip comes at most because of others, after something has happened on its way.
func (k LineKind) WaitsAgain(moves, unload time.Duration, m WayMode) time.Duration {
	switch {
	case !k.Way.HasOthers:
		return 0
	case k.Air != nil:
		return planeAgain
	case k.Water != nil, k.Sea != nil:
		return boatAgain
	case m.Passes == 0:
		return trackAgain
	}
	return (moves+unload)*LongestWait/100 + trackAgain
}

// gone is how long it has moved when it comes to a place.
func (r Run) gone(meters int64) time.Duration {
	return time.Duration(float64(r.Moves) * r.Pace.TimeAt((r.Part(meters)-r.Behind)/max(1-r.Behind, 1e-9)))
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
		if s = s.on(r.IsBack); !r.IsUnderway || r.Part(s.Meters) > r.Behind || (s.Name == StaySeaStorm || s.Name == StayIcebreaker) && r.Part(s.Meters) > r.Behind-1e-9 {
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
	stations := slices.Concat(w.Spots, w.Sides)
	slices.SortFunc(stations, func(a, b WaySpot) int { return int(a.Meters - b.Meters) })
	spots := append([]WaySpot{first}, append(r.inOrder(stations), last)...)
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
		when, n, who, ok := Track.free(r.placeAt(r.From, taken), r.From, start.Add(-r.Loads), latest.Add(-r.Loads), r.Loads)
		if !ok {
			return f
		}
		if when > start.Add(-r.Loads) {
			by = who
			start = when.Add(r.Loads).up(Start.Cell).Add(-Start.Cell)
			continue
		}
		usual := m
		usual.Passes = min(m.Passes, 1) // a cheap train is only polite on its way
		if until, who, _ := usual.waits(trains, r, first, spots[1], start); who != nil && until > start {
			by = who
			start = max(start, until.up(Start.Cell).Add(-Start.Cell))
			continue
		}
		track = n
		break
	}
	if !r.IsUnderway {
		f.wait(StayTrack, first, r.Starts, start, by)
		f.Slots = append(Start.Slots(r.From, 1, start, Start.Cell), r.slotsAt(r.From, Track.Slots(r.From, track, start.Add(-r.Loads), r.Loads))...)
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
		for came, polite := now, m; f.waited <= r.most(); {
			if now.Sub(came) >= isPolite {
				polite.Passes = min(m.Passes, 1)
			}
			until, who, kind := polite.waits(trains, r, s, spots[i+2], now)
			if who == nil || r.IsUnderway && f.waited+until.Sub(now) > (r.Moves+r.Unload)*LongestWait/100 {
				break // or it has waited for long enough, and all others pass it on the second track
			}
			f.wait(kind, s, now, until, who)
			now = until
		}
	}
	when, n, who, ok := Track.free(r.placeAt(r.To, taken), r.To, now, now.Add(r.most()-f.waited), r.Unload)
	if !ok {
		return f
	}
	f.wait(StaySignal, last, now, when, who)
	f.Slots = append(f.Slots, r.slotsAt(r.To, Track.Slots(r.To, n, when, r.Unload))...)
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
		if o.IsBack != r.IsBack || m.Passes == 1 && o.Kind != passenger {
			continue // other freight trains pass a usual one on the second track, and the other way round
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
		there, land := ready.Add(r.Moves), taken
		if r.IsFirst {
			land = func(s Slot) *Who {
				if who := taken(s); who != nil && who.IsPlayer {
					return who
				}
				return nil
			}
		}
		in, _, who, _ := Runway.free(land, r.To, there.up(Runway.Cell), there.Add(forEver), Runway.Cell)
		f.wait(StayHolding, last, there, in, who)
		// On the ground, it waits beside the stand if that is not free yet. Nobody sends a plane away for that.
		at, n, _, _ := Stand.free(r.placeAt(r.To, taken), r.To, in, in.Add(forEver), r.Unload)
		f.Slots, f.IsOk = append(Runway.Slots(r.To, 1, in, Runway.Cell), r.slotsAt(r.To, Stand.Slots(r.To, n, at, r.Unload))...), true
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
		from, boards := r.Stands, start.Add(-r.Loads)
		if from == 0 || slices.ContainsFunc(Stand.Slots(r.From, from, start.Add(-r.Loads), r.Loads), func(s Slot) bool { return r.placeAt(r.From, taken)(s) != nil }) {
			var who *Who
			var ok bool
			if boards, from, who, ok = Stand.free(r.placeAt(r.From, taken), r.From, boards, boards, r.Loads); !ok {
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
		stands, to, whoStands, ok := Stand.free(r.placeAt(r.To, taken), r.To, in, in, r.Unload)
		if !ok {
			by = whoStands
			continue
		}
		f.wait(StayQueue, first, ready, start, by)
		if n := len(f.Stays); n > 0 && f.Stays[n-1].Kind == StayQueue {
			f.Stays[n-1].Before, f.Stays[n-1].Ups = before, ups
		}
		f.wait(StayHolding, last, there, in, who)
		f.Slots = slices.Concat(out, r.slotsAt(r.From, Stand.Slots(r.From, from, boards, r.Loads)), Runway.Slots(r.To, 1, in, Runway.Cell), r.slotsAt(r.To, Stand.Slots(r.To, to, stands, r.Unload)))
		f.IsOk = f.waited <= r.most()
		return f
	}
	return f
}

// RiverStops are those that follow from the water, and on the sea from the weather.
type RiverStops struct {
	Bridge, Lock bool
	Storms       []SeaStand // in a storm, until a midnight
}

// PlanRiver finds the way of a boat. Others can come towards it at the narrow places.
func (w LineWay) PlanRiver(r Run, needs RiverStops, taken Taken) (f Found) {
	first, last := r.ends()
	stood := time.Duration(0) // since the start
	// waits lets it stand somewhere until a place is free. A boat that rests in the nights does that while it waits,
	// too. So nobody knows at once until when it has to wait, and everything counts from the start. What it gets begins
	// at the moment that the search has found, which can be a bit later than now.
	waits := func(kind string, at WaySpot, gone time.Duration, isFree func(now Moment) (found Moment, by *Who, ok bool)) (found Moment, ok bool) {
		from := r.after(r.Starts, gone+stood)
		var by *Who
		for takes := time.Duration(0); f.waited+takes <= r.most(); takes += Narrow.Cell {
			found, who, free := isFree(r.after(r.Starts, gone+stood+takes))
			if free {
				if takes > 0 {
					f.wait(kind, at, from, from.Add(takes), by)
					stood += takes
				}
				return found, true
			}
			by = who
		}
		return found, false
	}
	if !r.IsUnderway {
		n := 0
		loads, ok := waits(StayBerth, first, 0, func(now Moment) (found Moment, by *Who, ok bool) {
			found, n, by, ok = Berth.free(r.placeAt(r.From, taken), r.From, now.Add(-r.Loads), now.Add(-r.Loads), r.Loads)
			return found, by, ok
		})
		if !ok {
			return f
		}
		f.Slots = r.slotsAt(r.From, Berth.Slots(r.From, n, loads, r.Loads))
	}
	stands := func(kind string, s WaySpot, takes time.Duration) {
		takes /= time.Duration(max(w.Quick, 1))
		f.Stays = append(f.Stays, Stay{Kind: kind, Spot: s, Takes: takes, At: r.after(r.Starts, r.gone(s.Meters)+stood)})
		stood += takes
	}
	spots := w.Spots
	if needs.Lock && w.Lock.Name != "" {
		spots = append(slices.Clone(spots), w.Lock)
	}
	if len(needs.Storms) > 0 {
		spots = slices.Clone(spots)
		for _, s := range needs.Storms {
			spots = append(spots, WaySpot{Name: s.Kind, Meters: s.Meters})
		}
		slices.SortStableFunc(spots, func(a, b WaySpot) int { return int(a.Meters - b.Meters) })
	}
	for _, s := range r.inOrder(spots) {
		if i := slices.IndexFunc(needs.Storms, func(x SeaStand) bool { return s.Name == x.Kind && x.Meters == s.Meters }); i >= 0 {
			stands(s.Name, s, needs.Storms[i].Takes*time.Duration(max(w.Quick, 1)))
			continue
		}
		if s.Name == w.Lock.Name && s.Name != "" {
			stands(StayLock, s, lockTakes)
			continue
		}
		if s.Gate != 0 {
			// The chamber is its own from the waiting place on.
			n, lasts := 0, r.gone(s.Gate)-r.gone(s.Meters)+w.inLock()
			now, ok := waits(StayLockQueue, s, r.gone(s.Meters), func(now Moment) (found Moment, by *Who, ok bool) {
				found, n, by, ok = Chamber.free(taken, s.Name, now, now, lasts)
				return found, by, ok
			})
			if !ok {
				return f
			}
			f.Slots = append(f.Slots, Chamber.Slots(s.Name, n, now, lasts)...)
			s.Meters = s.Gate
			stands(StayChamber, s, lockTakes)
			continue
		}
		if s.Name == w.Bridge && needs.Bridge {
			stands(StayBridge, s, bridgeTakes)
		}
		now, ok := waits(StayOncoming, s, r.gone(s.Meters), func(now Moment) (Moment, *Who, bool) {
			found, _, by, ok := Narrow.free(taken, s.Name, now, now, w.narrow())
			return found, by, ok
		})
		if !ok {
			return f
		}
		f.Slots = append(f.Slots, Narrow.Slots(s.Name, 1, now, w.narrow())...)
	}
	n := 0
	now, ok := waits(StayBerth, last, r.Moves, func(now Moment) (found Moment, by *Who, ok bool) {
		found, n, by, ok = Berth.free(r.placeAt(r.To, taken), r.To, now, now, r.Unload)
		return found, by, ok
	})
	if !ok {
		return f
	}
	f.Slots = append(f.Slots, r.slotsAt(r.To, Berth.Slots(r.To, n, now, r.Unload))...)
	f.IsOk = true
	return f
}
