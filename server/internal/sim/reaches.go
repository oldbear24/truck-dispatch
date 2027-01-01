package sim

import (
	"slices"
	"time"
)

// Reach is a stretch of a river. The level of a day counts at the shallow place, and everywhere else there is more.
type Reach struct {
	From, To int64 // metres of the line
	More     int   // cm more than at the shallow place
	Held     int   // a lock keeps the level from falling below that, 0 for none
}

// Depth is how much water there is with a level.
func (r Reach) Depth(cm int) int { return max(cm, r.Held) + r.More }

// Above a lock, the river is a long lake that gets deeper towards it.
var pool = [3]int{30, 80, 140}

// Reaches cuts a river into stretches from its beginning to its end.
func (w LineWay) Reaches(meters int64) (list []Reach) {
	from := int64(0)
	for _, s := range w.Spots {
		if s.Gate == 0 {
			continue
		}
		for i, more := range pool {
			to := from + (s.Gate-from)*int64(i+1)/int64(len(pool))
			list = append(list, Reach{From: from + (s.Gate-from)*int64(i)/int64(len(pool)), To: to, More: more})
		}
		from = s.Gate
	}
	for i, b := range w.Beds {
		to := meters
		if i+1 < len(w.Beds) {
			to = w.Beds[i+1].From
		}
		if to > from {
			list = append(list, Reach{From: max(b.From, from), To: to, More: b.More})
		}
	}
	if w.Lock.Name != "" && w.Stream != nil { // it holds the water back on the way to the port behind it
		i := slices.IndexFunc(list, func(r Reach) bool { return r.From < w.Lock.Meters && w.Lock.Meters < r.To })
		behind := list[i]
		behind.From, behind.Held = w.Lock.Meters, w.Stream.LockCm
		list[i].To = w.Lock.Meters
		list = slices.Insert(list, i+1, behind)
	}
	return list
}

// LockTakes is how long a boat is in one chamber.
func (w LineWay) LockTakes() time.Duration { return w.inLock() }

// LockWait is how long a boat waits for a chamber that comes to a lock at a moment.
func (w LineWay) LockWait(taken Taken, s WaySpot, at Moment) time.Duration {
	when, _, _, _ := Chamber.free(taken, s.Name, at, at.Add(6*time.Hour), w.inLock())
	return when.Sub(at)
}
