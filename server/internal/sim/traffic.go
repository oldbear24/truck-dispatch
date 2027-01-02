package sim

import (
	"fmt"
	"math"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"time"
)

// The traffic of others on a line: trains, planes and boats that belong to nobody. What somebody waits
// for is what everybody sees, so the same movements are drawn on the map and decide the waits in a quote.
//
// They follow from the line and the day, as the weather does. Nothing that a player does changes them, so
// nobody has to store them, and two servers always agree. The luck comes from outside.
//
// Time is cut into cells, and a cell of a place belongs to one carrier only. Those of the others count as
// taken, and the game stores those of the players, see lockTraffic there.

// Moment is a time of the game, counted from the midnight before a world began.
type Moment time.Duration

const day = Moment(gameDay)

// Moment returns the time of the game at a real moment.
func (c Clock) Moment(real time.Time) Moment {
	return Moment(c.Game(real).UTC().Sub(c.firstMidnight()))
}

// At is the first real millisecond that is not before a time of the game.
func (c Clock) At(m Moment) time.Time {
	real := c.Epoch.Add(c.Real(c.firstMidnight().Add(time.Duration(m)).Sub(c.Epoch)))
	if cut := real.Truncate(time.Millisecond); cut.Before(real) {
		return cut.Add(time.Millisecond)
	}
	return real
}

func (m Moment) Day() int                   { return int(floor(m, day)) }
func (m Moment) Hour() int                  { return int(floor(m, Moment(time.Hour)) - int64(m.Day())*24) }
func (m Moment) Add(d time.Duration) Moment { return m + Moment(d) }
func (m Moment) Sub(n Moment) time.Duration { return time.Duration(m - n) }

func floor(m, cell Moment) int64 {
	n := int64(m / cell)
	if m < 0 && m%cell != 0 {
		n--
	}
	return n
}

// rounded is more than what gets lost because real time is in whole milliseconds.
const rounded = Moment(time.Second)

// up is the beginning of the next cell, or this moment if a cell begins now.
func (m Moment) up(cell time.Duration) Moment {
	return Moment(floor(m-rounded+Moment(cell)-1, Moment(cell))) * Moment(cell)
}

// Space is a kind of place that only one carrier can have at a time.
type Space struct {
	Name  string
	Cell  time.Duration
	Count int // of them at each stop
}

var (
	Runway = Space{"runway", 2 * time.Minute, 1}
	Start  = Space{"start", 5 * time.Minute, 1} // of trains, one after the other
	Track  = Space{"track", 15 * time.Minute, 3}
	Berth  = Space{"berth", 30 * time.Minute, 2}
	Narrow = Space{"narrow", 2 * time.Minute, 1} // on a river
	// Chamber is one of the two of a lock. The cells are short, so that nobody waits for an empty one.
	Chamber = Space{"chamber", 5 * time.Minute, 2}
	Stand   = Space{"stand", 10 * time.Minute, 3} // of planes of companies
)

// Slot is a cell of a place.
type Slot struct {
	Place string
	Cell  int64
}

var spaces = []Space{Runway, Start, Track, Berth, Narrow, Chamber, Stand}

// Space is what the place of a cell is, with its stop and its number there. It is nothing for a name that nobody knows.
func (s Slot) Space() (space Space, stop string, n int) {
	name := strings.Fields(s.Place)
	if len(name) < 2 {
		return space, "", 0
	}
	i := slices.IndexFunc(spaces, func(x Space) bool { return x.Name == name[0] })
	if i < 0 || spaces[i].Count > 1 && len(name) < 3 {
		return space, "", 0
	}
	if space, n = spaces[i], 1; space.Count > 1 {
		n, _ = strconv.Atoi(name[2])
	}
	return space, name[1], n
}

func (s Slot) Starts() Moment {
	space, _, _ := s.Space()
	return Moment(s.Cell) * Moment(space.Cell)
}

// place is the name of one of them at a stop, counted from 1. No stop has a space in its name.
func (s Space) place(at string, n int) string {
	if s.Count == 1 {
		return s.Name + " " + at
	}
	return fmt.Sprintf("%s %s %d", s.Name, at, n)
}

// Slots are all cells of a place that some time touches.
func (s Space) Slots(at string, n int, from Moment, lasts time.Duration) (list []Slot) {
	place := s.place(at, n)
	for c := floor(from+rounded/2, Moment(s.Cell)); c <= floor(from.Add(lasts)-rounded/2, Moment(s.Cell)); c++ {
		list = append(list, Slot{place, c})
	}
	return list
}

// Until is when a cell ends.
func (s Space) until(c int64) Moment { return Moment(c+1) * Moment(s.Cell) }

// Who has a cell, and for whom somebody waits.
type Who struct {
	ID       string
	Kind     string // what one sees, such as "passenger"
	IsPlayer bool
	IsGoing  bool // it takes off, and does not land
	IsFirst  bool // it lands before all others, because of a fire on board

	IsDiverted bool // it only comes because another runway is closed
}

// Taken says who has a cell. Nil is free.
type Taken func(Slot) *Who

// free looks for a time from some moment on in which one of these places is free for so long. It returns the first
// one and its number, and for whom it waits. ok is false if there is none until the last moment.
func (s Space) free(taken Taken, at string, from, last Moment, lasts time.Duration) (when Moment, n int, by *Who, ok bool) {
	for when = from; when <= last+rounded; {
		next := Moment(math.MaxInt64)
		for n = 1; n <= s.Count; n++ {
			var who *Who
			var until Moment
			for _, x := range s.Slots(at, n, when, lasts) {
				if w := taken(x); w != nil {
					who, until = w, s.until(x.Cell)
				}
			}
			if who == nil {
				return when, n, by, true
			}
			if until < next {
				next, by = until, who
			}
		}
		when = next
	}
	return when, 0, by, false
}

// Other is something that moves on a line and belongs to nobody.
type Other struct {
	Who
	Look   int // a number for its colours
	IsBack bool
	Passes []Pass // the places that it comes to, in its order
	Slots  []Slot

	Course float64 // of a plane, from or to somewhere else, in degrees
}

// Pass is a place on a line. Between two of them, it moves with the same speed.
type Pass struct {
	Meters     int64
	At, Leaves Moment // the same, unless it has to stand there
	By         *Who   // for whom it stands there
}

// when is the moment in which it leaves a point of the line behind.
func (o Other) when(meters int64) Moment {
	for i := 1; i < len(o.Passes); i++ {
		a, b := o.Passes[i-1], o.Passes[i]
		if meters == b.Meters {
			return b.Leaves
		}
		if (meters-a.Meters)*(b.Meters-meters) >= 0 && a.Meters != b.Meters {
			return a.Leaves + Moment(float64(b.At-a.Leaves)*float64(meters-a.Meters)/float64(b.Meters-a.Meters))
		}
	}
	return o.Passes[len(o.Passes)-1].Leaves
}

// Starts and Ends are when it is there at all.
func (o Other) Starts() Moment { return o.Passes[0].At }
func (o Other) Ends() Moment   { return o.Passes[len(o.Passes)-1].Leaves }

func takes(meters int64, kmh float64) time.Duration {
	return time.Duration(float64(meters) / 1000 / kmh * float64(time.Hour))
}

const looks = 1000

// Trains.
const (
	passenger                = "passenger"
	passengerKmh, freightKmh = 140, 80

	passengerFrom, passengerTo = 5 * time.Hour, 22 * time.Hour // of the day
	passengerEvery             = 90 * time.Minute
	freightWindow              = 4 // hours. In most of these, one freight train leaves.
	freightOften               = 65

	// The others never take all tracks of a terminal. They leave from one and come to another one.
	leavesFrom, comesTo = 3, 2
)

// TrainsOn are the others that leave on a day. Freight trains load at the same terminals as ours.
func (w LineWay) TrainsOn(luck *rand.Rand, on int, meters int64, stops [2]string, loads, unloads time.Duration) (list []Other) {
	if !w.HasOthers {
		return nil
	}
	midnight := Moment(on) * day
	for way, isBack := range []bool{false, true} {
		from, to := int64(0), meters
		if isBack {
			from, to = to, from
		}
		run := func(name string, n int, start Moment, kmh float64) Other {
			return Other{Who: Who{ID: fmt.Sprintf("%s-%d-%d-%d", name, on, way, n), Kind: name}, Look: luck.IntN(looks), IsBack: isBack,
				Passes: []Pass{{Meters: from, At: start, Leaves: start}, {Meters: to, At: start.Add(takes(meters, kmh)), Leaves: start.Add(takes(meters, kmh))}}}
		}
		for n, at := 0, passengerFrom; at < passengerTo; n, at = n+1, at+passengerEvery {
			list = append(list, run(passenger, n, midnight.Add(at+time.Duration(luck.IntN(8))*5*time.Minute), passengerKmh))
		}
		for h := 0; h < 24; h += freightWindow {
			// So two of them are always 90 minutes apart, and the tracks are free again.
			start, does := midnight.Add(time.Duration(h)*time.Hour+time.Duration(luck.IntN(30))*5*time.Minute), luck.IntN(100) < freightOften
			if o := run("freight", h, start, freightKmh); does {
				end := o.Passes[1].At
				o.Slots = slices.Concat(Start.Slots(stops[way], 1, start, Start.Cell), Track.Slots(stops[way], leavesFrom, start.Add(-loads), loads), Track.Slots(stops[1-way], comesTo, end, unloads))
				list = append(list, o)
			}
		}
	}
	return list
}

// Planes.
func (m Movements) at(hour int) int {
	switch {
	case isRush(hour):
		return m.Busy
	case isNight(hour):
		return m.Night
	}
	return m.Quiet
}

func isRush(hour int) bool {
	return hour >= 6 && hour < 9 || hour >= 11 && hour < 13 || hour >= 16 && hour < 20
}
func isNight(hour int) bool { return hour >= 23 || hour < 5 }

// PlanesIn are the others that take off or land at an airport in an hour, counted from the first midnight. Those that
// are diverted only come while the other runway is closed. All the rest do not notice them.
func (w LineWay) PlanesIn(luck *rand.Rand, airport string, hour int64) (list []Other) {
	a, ok := w.Airports[airport]
	if !ok || !w.HasOthers {
		return nil
	}
	const cells = 30 // in an hour
	n, h := a.Usual.at(int(hour%24)), int(hour%24)
	all := luck.Perm(cells)
	usual, more := all[:n], all[n:n+a.Diverted.at(h)]
	slices.Sort(usual)
	for i, c := range append(slices.Clone(usual), more...) {
		at := Moment(hour)*Moment(time.Hour) + Moment(c)*Moment(Runway.Cell)
		list = append(list, Other{Who: Who{ID: fmt.Sprintf("plane-%s-%d-%d", airport, hour, c), Kind: "airliner", IsGoing: luck.IntN(2) == 0, IsDiverted: i >= n}, Look: luck.IntN(looks),
			Course: float64(luck.IntN(360)), Passes: []Pass{{At: at, Leaves: at.Add(Runway.Cell)}}, Slots: Runway.Slots(airport, 1, at, Runway.Cell)})
	}
	return list
}

// Boats.
const (
	downKmh, upKmh = 12, 9
	boatsFrom      = 5 // o'clock. Between these two hours, it is day for the boats.
	boatsTo        = 21
	boatCalls      = 8 // one of so many loads or unloads at the same quay as ours
	othersBerth    = 1

	// NarrowTakes is how long a boat has a narrow place for itself. That is 900 metres long, which takes 5 or 6
	// minutes. Whoever waits goes on soon after the other one has come out, or he would wait for nobody.
	NarrowTakes = 8 * time.Minute

	// The others never fill a narrow place for so long that nobody else gets through: after this time at most, there is
	// a gap. A boat that would close it does not sail.
	narrowBusy, narrowGap = 50 * time.Minute, 10 * time.Minute
	lockBusy, lockGap     = 60 * time.Minute, 45 * time.Minute // the same for the two chambers of a lock, where one of them is enough
)

func (w LineWay) narrow() time.Duration { return NarrowTakes / time.Duration(max(w.Quick, 1)) }
func (w LineWay) inLock() time.Duration { return lockTakes / time.Duration(max(w.Quick, 1)) }

// HasLocks reports whether all boats go through some.
func (w LineWay) HasLocks() bool { return w.InLocks() > 0 }

// InLocks is how long a boat is in all of them together, without any wait.
func (w LineWay) InLocks() (sum time.Duration) {
	for _, s := range w.Spots {
		if s.Gate != 0 {
			sum += w.inLock()
		}
	}
	return sum
}

// River has all other boats of a line. Those against the stream wait for those that come with it, and for
// each other. So each one depends on those before it, and all of them are worked out in their order from
// the first day on.
type River struct {
	way    LineWay
	meters int64
	stops  [2]string
	loads  time.Duration
	unload time.Duration
	luck   func(day, way int) *rand.Rand

	next   [2]int // the first day that is not known yet, with and against the stream
	boats  [2]map[int][]Other
	takenT map[Slot]*Who
}

func (w LineWay) River(meters int64, stops [2]string, loads, unload time.Duration, luck func(day, way int) *rand.Rand) *River {
	return &River{way: w, meters: meters, stops: stops, loads: loads, unload: unload, luck: luck, boats: [2]map[int][]Other{{}, {}}, takenT: map[Slot]*Who{}}
}

// riverDays is how long a boat is on its way at most, in days, and riverKept for how many the others are kept, back from
// the furthest day that anybody has asked about. Somebody can plan a ship two days ahead, which needs five more in the
// worst weather, and at the same time the others that left three days ago are still on the map.
const riverDays, riverKept = 3, 16

// On returns the boats that leave on a day.
func (r *River) On(day int) []Other {
	r.until(day)
	return slices.Concat(r.boats[0][day], r.boats[1][day])
}

// Taken says which of the others has a cell. All boats that leave until some day have to be known.
func (r *River) Taken(s Slot, day int) *Who {
	r.until(day)
	return r.takenT[s]
}

func (r *River) until(on int) {
	if !r.way.HasOthers {
		return
	}
	for ; r.next[0] <= on+riverDays; r.next[0]++ {
		r.boats[0][r.next[0]] = r.day(r.next[0], 0)
	}
	for ; r.next[1] <= on; r.next[1]++ {
		r.boats[1][r.next[1]] = r.day(r.next[1], 1)
		old := r.next[1] - riverKept
		delete(r.boats[0], old)
		delete(r.boats[1], old)
		if r.next[1]%riverKept == 0 {
			for s := range r.takenT {
				if s.Starts() < Moment(old)*day {
					delete(r.takenT, s)
				}
			}
		}
	}
}

func (r *River) day(on, way int) (list []Other) {
	luck, kmh, spots := r.luck(on, way), float64(downKmh), slices.Clone(r.way.Spots)
	from, to := int64(0), r.meters
	if way == 1 {
		kmh, from, to = upKmh, to, from
		slices.Reverse(spots)
	}
	kind := "barge"
	if r.way.Kmh[way] > 0 {
		kmh, kind = r.way.Kmh[way], "freighter"
	}
	list = r.ferry(on, way)
	virtual := from // where it would begin if the way had its old length
	if way == 1 {
		virtual += r.way.Shorter
	}
	kmh *= float64(max(r.way.Quick, 1))
	for h := range 48 {
		often := r.way.Boats.Night
		if h >= 2*boatsFrom && h < 2*boatsTo {
			often = r.way.Boats.Day
		}
		// Always 20 minutes apart, so those with the stream are never in each other's way.
		does, late, look, calls := luck.IntN(100) < often, luck.IntN(3), luck.IntN(looks), luck.IntN(boatCalls*boatCalls)
		if !does {
			continue
		}
		now := (Moment(on) * day).Add(time.Duration(h)*30*time.Minute + time.Duration(late)*5*time.Minute)
		o := Other{Who: Who{ID: fmt.Sprintf("boat-%d-%d-%d", on, way, h), Kind: kind}, Look: look, IsBack: way == 1}
		leaves := now.Add(takes(virtual-from, kmh))
		o.Passes = []Pass{{Meters: from, At: leaves, Leaves: leaves}}
		at := virtual
		for _, s := range spots {
			s = s.on(way == 1)
			now = now.Add(takes(max(s.Meters-at, at-s.Meters), kmh))
			at = s.Meters
			space, lasts := Narrow, r.way.narrow()
			if s.Gate != 0 {
				space, lasts = Chamber, takes(max(s.Gate-at, at-s.Gate), kmh)+r.way.inLock()
			}
			enters, n, by, _ := space.free(func(x Slot) *Who { return r.takenT[x] }, s.Name, now, math.MaxInt64/2, lasts)
			o.Passes = append(o.Passes, Pass{Meters: at, At: now, Leaves: enters, By: by})
			now = enters
			o.Slots = append(o.Slots, space.Slots(s.Name, n, now, lasts)...)
			if s.Gate != 0 { // it lies in the chamber until that opens on the other side
				in, out := now.Add(lasts-r.way.inLock()), now.Add(lasts)
				o.Passes, at, now = append(o.Passes, Pass{Meters: s.Gate, At: in, Leaves: out}), s.Gate, out
			}
		}
		now = now.Add(takes(max(to-at, at-to), kmh))
		o.Passes = append(o.Passes, Pass{Meters: to, At: now, Leaves: now})
		// Some of them load here or unload there, if the crane has time. All others only pass by.
		call := func(does bool, slots []Slot) {
			if does && !slices.ContainsFunc(slots, func(x Slot) bool { return r.takenT[x] != nil }) {
				o.Slots = append(o.Slots, slots...)
			}
		}
		call(calls%boatCalls == 0, Berth.Slots(r.stops[way], othersBerth, o.Passes[0].At.Add(-r.loads), r.loads))
		call(calls/boatCalls == 0, Berth.Slots(r.stops[1-way], othersBerth, now, r.unload))
		for _, x := range o.Slots {
			r.takenT[x] = &o.Who
		}
		if (way == 1 || r.way.HasLocks()) && !r.leavesGaps(o) {
			for _, x := range o.Slots {
				delete(r.takenT, x)
			}
			continue
		}
		list = append(list, o)
	}
	return list
}

// ferry is the one that goes the same way on a day, if there is one. It has a place of its own in both ports, but nobody
// else can be in the narrow water while it goes through.
func (r *River) ferry(on, way int) []Other {
	f, ok := FerryByID(r.way.Ferry)
	if !ok {
		return nil
	}
	sails := f.Sails[way]
	leaves := (Moment(on) * day).Add(sails.LeavesAt)
	o := Other{Who: Who{ID: fmt.Sprintf("ferry-%d-%d", on, way), Kind: "ferry"}, IsBack: way == 1}
	place := func(meters int64) Moment {
		part := float64(meters) / float64(r.meters)
		if way == 1 {
			part = 1 - part
		}
		return leaves.Add(time.Duration(part * float64(sails.Takes)))
	}
	for _, s := range r.way.Spots {
		now, n, by, _ := Narrow.free(func(x Slot) *Who { return r.takenT[x] }, s.Name, place(s.Meters), math.MaxInt64/2, r.way.narrow())
		o.Passes = append(o.Passes, Pass{Meters: s.Meters, At: place(s.Meters), Leaves: now, By: by})
		o.Slots = append(o.Slots, Narrow.Slots(s.Name, n, now, r.way.narrow())...)
	}
	for _, x := range o.Slots {
		r.takenT[x] = &o.Who
	}
	return []Other{o}
}

// leavesGaps reports whether own boats still get through everywhere where a boat has just taken its cells.
func (r *River) leavesGaps(o Other) bool {
	for _, s := range r.way.Spots {
		space, gap, most := Narrow, int64(narrowGap/Narrow.Cell), int64(narrowBusy/Narrow.Cell)
		if s.Gate != 0 {
			space, gap, most = Chamber, int64(lockGap/Chamber.Cell), int64(lockBusy/Chamber.Cell)
		}
		from, to := int64(math.MaxInt64), int64(0)
		for _, x := range o.Slots {
			if of, name, _ := x.Space(); of == space && name == s.Name {
				from, to = min(from, x.Cell), max(to, x.Cell)
			}
		}
		free, busy := make([]int64, space.Count), int64(0) // cells in a row in each of them, and since the last gap in any
		for c := from - most - gap; c <= to+most+gap; c++ {
			busy++
			for n := range free {
				if r.takenT[Slot{space.place(s.Name, n+1), c}] != nil {
					free[n] = 0
				} else if free[n]++; free[n] >= gap {
					busy = 0
				}
			}
			if busy > most+gap {
				return false
			}
		}
	}
	return true
}
